import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { contextFolder } from "../apps/desktop/context";
import { githubKeys, type KeyVault } from "../apps/desktop/githubKeys";
import { type Confirm, pauseMs, pullsFileName, pullsSource } from "../apps/desktop/pulls";
import {
  githubKeysRequest,
  githubKeysResult,
  type PullChecks,
  pullChecks,
  pullLimits,
  pullsRequest,
  pullsResult,
  type SavedPulls,
} from "../packages/contracts/pulls";
import type { WorkInput } from "../packages/contracts/work";
import { dispatch } from "../packages/core/clients";
import {
  accountOf,
  allowPrompt,
  keyAddress,
  keyNotes,
  keySteps,
  keyWords,
  linkPrompt,
  type Prompt,
  removePrompt,
  savePrompt,
  stopWords,
} from "../packages/core/githubKey";
import { list } from "../packages/core/index";
import {
  checkLine,
  checkVerdict,
  checkWords,
  problemWords,
  pullWords,
  readActions,
  repositoryLink,
} from "../packages/core/pulls";
import {
  mostRequests,
  type PullsOptions,
  readPulls,
  readRepository,
} from "../packages/platform/pulls";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { saveBackup } from "../packages/sqlite/recovery";
import { apiPull, fakeGitHub, fakeKey, run, shaOf, workflowRun } from "./fixtures/github";
import { bench, hour, link, minute, noon, pocket, repo } from "./fixtures/pulls";

/* B67, step 6: private repositories, read with the owner's key. Synthetic keys, a fake GitHub that
   fails a test unless every request carries exactly the right key, and temporary profiles only. */
beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw Error("A test reached for the network");
  });
});
const folders: string[] = [];
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true });
});
function temp() {
  const folder = mkdtempSync(join(tmpdir(), "hub-key-"));
  folders.push(folder);
  return folder;
}
const day = 24 * hour;
const secret = fakeKey();
const key = { account: "demo", secret };
const yes = async () => true;
const no = async () => false;
/** A pull request of a private repository. */
const hidden = (number: number, more: Parameters<typeof apiPull>[1] = {}) =>
  apiPull(number, { private: true, ...more });

/* What Actions come to */

const sha = shaOf(5);
type Runs = ReturnType<typeof workflowRun>[];
const actions = (runs: Runs, more: { jobs?: Map<number, unknown>; total?: number } = {}) =>
  readActions(
    sha,
    {
      runs: {
        total_count: more.total ?? runs.length,
        workflow_runs: runs.map((one) => ({ ...one, head_sha: sha })),
      },
      ...(more.jobs ? { jobs: more.jobs } : {}),
      status: { sha, state: "pending", total_count: 0, statuses: [] },
    },
    noon,
  );

test("only a run that ended in success counts as passed, by its own word", () => {
  const good = [workflowRun(1), workflowRun(2)];
  expect(checkLine(actions(good))).toBe("Actions passed (2)");
  expect(checkLine(actions([...good, workflowRun(3, "skipped")]))).toBe(
    "Actions passed (2), 1 skipped",
  );
  expect(checkLine(actions([workflowRun(1, "neutral")]))).toBe("Nothing passed, 1 neutral");
  expect(checkLine(actions([]))).toBe("No Actions runs");
  for (const [word, how] of [
    ["failure", "failed"],
    ["startup_failure", "failed"],
    ["cancelled", "cancelled"],
    ["timed_out", "timed out"],
    ["action_required", "needs action"],
    ["stale", "stale"],
  ] as const) {
    const checks = actions([...good, workflowRun(3, word)]);
    expect(checkVerdict(checks), word).toBe("failed");
    expect(checks).toMatchObject({ passed: 2, failing: [{ name: "Workflow 3", how }] });
  }
  for (const status of ["queued", "in_progress", "waiting", "requested", "pending"])
    expect(checkLine(actions([...good, workflowRun(3, null, { status })]))).toBe(
      "Actions still running",
    );
  // A word Hub does not know, or none at all.
  for (const odd of [
    workflowRun(3, "splendid"),
    workflowRun(3, null, { status: "completed" }),
    workflowRun(3, "success", { status: "paused" }),
    workflowRun(3, "success", { status: "success" }),
    { ...workflowRun(3), status: null as never },
  ])
    expect(checkLine(actions([...good, odd]))).toBe("Some checks not read");
});

test("a newer run of a workflow replaces an older one, and nothing else is hidden", () => {
  const ci = (id: number, conclusion: string | null, more: object = {}) =>
    workflowRun(id, conclusion, { workflow_id: 7, name: "CI", run_number: id, ...more });
  const both = (a: Runs[number], b: Runs[number]) => {
    const lines = [actions([a, b]), actions([b, a])].map(checkLine);
    // In whichever order GitHub lists them.
    expect(lines[0]).toBe(lines[1]);
    return lines[0];
  };
  expect(both(ci(1, "failure"), ci(2, "success"))).toBe("Actions passed (1)");
  expect(both(ci(1, "success"), ci(2, "failure"))).toBe("Actions failed (1): “CI”");
  expect(both(ci(1, "success"), ci(2, null))).toBe("Actions still running");
  expect(both(ci(1, "success"), ci(2, "splendid"))).toBe("Some checks not read");
  // Several attempts at one run: the highest is the one that counts.
  const attempt = (n: number, conclusion: string | null) => ci(4, conclusion, { run_attempt: n });
  expect(both(attempt(1, "failure"), attempt(2, "success"))).toBe("Actions passed (1)");
  expect(both(attempt(1, "success"), attempt(2, null))).toBe("Actions still running");
  expect(both(attempt(2, "failure"), attempt(1, "success"))).toBe("Actions failed (1): “CI”");
  // A later number wins over more attempts at an earlier one.
  expect(both(ci(1, "success", { run_attempt: 9 }), ci(2, "failure"))).toBe(
    "Actions failed (1): “CI”",
  );
  // The same workflow started by another event, and another workflow, are their own.
  expect(both(ci(1, "failure"), ci(2, "success", { event: "push" }))).toBe(
    "Actions failed (1): “CI”",
  );
  expect(both(ci(1, "failure"), ci(2, "success", { workflow_id: 8 }))).toBe(
    "Actions failed (1): “CI”",
  );
});

test("a failed run takes the name of the job that failed, and counts once", () => {
  const failed = workflowRun(3, "failure", { name: "Verify" });
  const jobs = (...each: object[]) =>
    new Map([
      [
        3,
        { total_count: each.length, jobs: each.map((j) => ({ run_id: 3, head_sha: sha, ...j })) },
      ],
    ]);
  const line = (map: Map<number, unknown>) =>
    checkLine(actions([workflowRun(1), failed], { jobs: map }));
  expect(line(jobs(run("lint"), run("verify (macos-latest)", "failure")))).toBe(
    "Actions failed (1): “verify (macos-latest)”",
  );
  // One that failed outright explains more than one stopped because of it.
  expect(line(jobs(run("e2e", "cancelled"), run("unit", "failure")))).toBe(
    "Actions failed (1): “unit”",
  );
  expect(line(jobs(run("a", "failure"), run("b", "failure")))).toBe("Actions failed (1): “a”");
  // The run's own word stands, whatever its jobs say. GitHub calls such a run failed.
  expect(line(jobs(run("e2e", "cancelled")))).toBe("Actions did not pass (1): “e2e” cancelled");
  for (const map of [
    jobs(run("lint")),
    jobs(),
    jobs({ ...run("other", "failure"), run_id: 4 }),
    jobs({ ...run("other", "failure"), head_sha: shaOf(6) }),
    new Map([[3, "nonsense"]]),
    new Map(),
  ])
    expect(line(map)).toBe("Actions failed (1): “Verify”");
  // Jobs never make a failed run pass, nor a passed one fail.
  const passed = new Map([[1, { jobs: [{ run_id: 1, head_sha: sha, ...run("x", "failure") }] }]]);
  expect(checkLine(actions([workflowRun(1)], { jobs: passed }))).toBe("Actions passed (1)");
  expect(checkLine(actions([{ ...failed, name: null as never }]))).toBe(
    "Actions failed (1): “No name”",
  );
});

test("half of what a key can read never says passed, and never says Checks passed", () => {
  const runs = { total_count: 1, workflow_runs: [{ ...workflowRun(1), head_sha: sha }] };
  const status = {
    sha,
    state: "success",
    total_count: 1,
    statuses: [{ context: "ci", state: "success" }],
  };
  const say = (answers: object) => checkLine(readActions(sha, answers, noon));
  expect(say({ runs, status })).toBe("Actions and commit statuses passed (2)");
  for (const half of [
    { runs },
    { status },
    { runs: "nonsense", status },
    { runs, status: "nonsense" },
    // A list longer than one answer.
    { runs: { ...runs, total_count: 51 }, status },
    { runs, status: { ...status, total_count: 101 } },
    { runs, status: { ...status, state: "failure" } },
    // Another commit's.
    { runs: { ...runs, workflow_runs: [{ ...workflowRun(1), head_sha: shaOf(6) }] }, status },
    { runs, status: { ...status, sha: shaOf(6) } },
  ])
    expect(say(half), JSON.stringify(half)).toBe("Some checks not read");
  expect(readActions(sha, {}, noon)).toBeUndefined();
  const none = { ...runs, total_count: 0, workflow_runs: [] };
  expect(say({ runs: none, status })).toBe("Commit statuses passed (1)");
  // A failure is told even when the rest was not read.
  const bad = { ...runs, workflow_runs: [{ ...workflowRun(1, "failure"), head_sha: sha }] };
  expect(say({ runs: bad })).toBe("Actions failed (1): “Workflow 1”");
  // Whatever GitHub answers, a result read with a key never claims all the checks.
  const words = ["success", "failure", "skipped", "neutral", "cancelled", "odd", null];
  for (const a of words)
    for (const b of words) {
      const checks = actions([workflowRun(1, a), workflowRun(2, b)]) as PullChecks;
      expect(pullChecks.parse(checks)).toEqual(checks);
      expect(checkWords(checks).text).not.toMatch(/^Checks/);
      expect(/ passed \(2\)$/.test(checkLine(checks))).toBe(a === "success" && b === "success");
      if (a !== "success" && b !== "success") expect(checkVerdict(checks)).not.toBe("passed");
    }
  expect(pullWords.others).toBe("Checks from other apps aren't shown for a private repository.");
});

/* Reading with a key. The fake fails a test on any request without exactly this key. */

function reading() {
  const b = bench();
  const hub = fakeGitHub(repo, secret);
  hub.left = 5000;
  hub.resetsAt = noon + hour;
  let saved: SavedPulls | undefined;
  const read = async (itemIds: string[], refresh = false, options: PullsOptions = {}) => {
    hub.calls.length = 0;
    const got = await readPulls(
      { project: b.state.p, itemIds, refresh, ...(saved ? { saved } : {}) },
      { request: hub.request, now: () => b.state.now, key, ...options },
    );
    saved = got.saved;
    return {
      ...got,
      calls: [...hub.calls],
      lines: got.saved.pulls.map((p) => checkLine(p.checks)),
    };
  };
  return { ...b, hub, read };
}
const listed = "/pulls?state=all&sort=updated&direction=desc&per_page=30";
const runsOf = (n: number) =>
  `/actions/runs?head_sha=${shaOf(n)}&per_page=50&exclude_pull_requests=true`;
const statusOf = (n: number) => `/commits/${shaOf(n)}/status?per_page=100`;
const jobsOf = (id: number) => `/actions/runs/${id}/jobs?filter=latest&per_page=100`;

test("a private repository is read with its key, from Actions and statuses", async () => {
  const { file, hub, read } = reading();
  const id = file();
  hub.pulls = [hidden(41, { title: "PS-1" })];
  hub.actions.set(shaOf(41), [workflowRun(9, "failure"), workflowRun(8), workflowRun(7)]);
  hub.jobs.set(9, [run("verify (ubuntu-latest)"), run("verify (macos-latest)", "failure")]);
  hub.about = { "github-authentication-token-expiration": "2027-03-22 09:00:00 UTC" };
  const got = await read([id]);
  expect(got.calls).toEqual([listed, runsOf(41), statusOf(41), jobsOf(9)]);
  expect(hub.together).toBe(1);
  expect(got.lines).toEqual(["Actions failed (1): “verify (macos-latest)”"]);
  expect(got.saved.pulls[0]?.checks?.actions).toEqual({ runs: 3, statuses: 0 });
  expect(got.quota?.left).toBe(4996);
  expect(got.key).toEqual({ taken: true, endsAt: Date.parse("2027-03-22T09:00:00Z") });
  const text = JSON.stringify(got);
  for (const gone of [secret, "github_pat_", "UNIQUE-STEP-TEXT", "UNIQUE-BODY-TEXT", "http"])
    expect(text).not.toContain(gone);
});

test("one read with a key sends at most thirteen requests", async () => {
  const { file, deliver, hub, read } = reading();
  const id = file();
  deliver(id, [1, 2, 3].map((n) => link(n)).join(" "));
  hub.pulls = [
    ...Array.from({ length: 30 }, (_, i) => hidden(100 + i)),
    ...[1, 2, 3].map((n) => hidden(n)),
  ];
  // Two failed runs for each, six in all: three of them are asked for their jobs.
  for (const n of [1, 2, 3])
    hub.actions.set(shaOf(n), [workflowRun(10 * n, "failure"), workflowRun(10 * n + 1, "failure")]);
  const got = await read([id]);
  expect(got.calls).toHaveLength(13);
  expect(mostRequests(true)).toBe(13);
  expect(mostRequests(false)).toBe(10);
  expect(got.calls.filter((path) => path.endsWith("filter=latest&per_page=100"))).toEqual([
    jobsOf(30),
    jobsOf(31),
    jobsOf(20),
  ]);
  // Those not asked for keep the workflow's name.
  expect(got.lines.slice(0, 3)).toEqual([
    "Actions failed (2): “Workflow 30”, “Workflow 31”",
    "Actions failed (2): “Workflow 20”, “Workflow 21”",
    "Actions failed (2): “Workflow 10”, “Workflow 11”",
  ]);
});

test("each half of the checks can fail alone, and then nothing says passed", async () => {
  for (const [part, trouble, reason] of [
    ["/actions/runs?", { status: 403 }, "reach"],
    ["/actions/runs?", { status: 404 }, "reach"],
    ["/actions/runs?", "malformed", "unreadable"],
    ["/actions/runs?", "oversized", "unreadable"],
    ["/status", { status: 403 }, "reach"],
    ["/status", "malformed", "unreadable"],
  ] as const) {
    const { file, hub, read } = reading();
    const id = file();
    hub.pulls = [hidden(41, { title: "PS-1" })];
    hub.actions.set(shaOf(41), [workflowRun(8)]);
    hub.statuses.set(shaOf(41), [{ context: "ci", state: "success" }]);
    hub.trouble.set(part, trouble);
    const got = await read([id]);
    expect(got.lines, part).toEqual(["Some checks not read"]);
    expect(got.saved.problem).toMatchObject({ reason });
    // The key itself was taken, so it is not marked as refused.
    expect(got.key).toEqual({ taken: true });
  }
  // More runs than one answer holds.
  const { file, hub, read } = reading();
  const id = file();
  hub.pulls = [hidden(41, { title: "PS-1" })];
  hub.actions.set(
    shaOf(41),
    Array.from({ length: 51 }, (_, i) => workflowRun(i + 1)),
  );
  expect((await read([id])).lines).toEqual(["Some checks not read"]);
});

test("a failed run whose jobs can't be read keeps its workflow's name, and no problem", async () => {
  for (const trouble of [{ status: 403 }, { status: 404 }, "malformed"] as const) {
    const { file, hub, read } = reading();
    const id = file();
    hub.pulls = [hidden(41, { title: "PS-1" })];
    hub.actions.set(shaOf(41), [workflowRun(9, "failure", { name: "Verify" })]);
    hub.trouble.set("/jobs", trouble);
    const got = await read([id]);
    expect(got.lines).toEqual(["Actions failed (1): “Verify”"]);
    expect(got.saved.problem).toBeUndefined();
  }
});

test.each([
  [{ status: 401 }, "refused"],
  [{ status: 403 }, "reach"],
  [{ status: 404 }, "reach"],
  [{ status: 403, headers: { "x-oauth-scopes": "repo, user" } }, "classic"],
  [{ status: 200, headers: { "x-oauth-scopes": "repo" }, body: [] }, "classic"],
  [{ status: 429 }, "limited"],
  ["redirect", "denied"],
  ["offline", "offline"],
  [{ status: 200, body: [apiPull(41)] }, "public"],
  [{ status: 200, body: [hidden(41, { repo: "demo/other" })] }, "denied"],
] as const)(
  "with a key, %j ends the read at once and keeps the dated result",
  async (trouble, reason) => {
    const { state, file, hub, read } = reading();
    const id = file();
    hub.pulls = [hidden(41, { title: "PS-1" })];
    hub.actions.set(shaOf(41), [workflowRun(8)]);
    const before = await read([id]);
    expect(before.lines).toEqual(["Actions passed (1)"]);
    state.now += 3 * hour;
    hub.resetsAt = state.now + hour;
    hub.trouble.set("", trouble);
    const got = await read([id]);
    expect(got.calls).toEqual([listed]);
    expect(got.saved.problem).toMatchObject({ reason, at: state.now });
    expect(got.saved.pulls).toEqual(before.saved.pulls);
    expect(!!got.key?.refused).toBe(reason === "refused" || reason === "classic");
    expect(problemWords[reason]).toMatch(/\.$/);
  },
);

test("a key refused halfway ends the read there", async () => {
  for (const trouble of [{ status: 401 }, { status: 200, headers: { "x-oauth-scopes": "repo" } }]) {
    const { file, hub, read } = reading();
    const id = file();
    hub.pulls = [hidden(41, { title: "PS-1" }), hidden(40, { title: "PS-1" })];
    hub.trouble.set("/actions/runs?", trouble);
    const got = await read([id]);
    expect(got.calls).toEqual([listed, runsOf(41)]);
    expect(got.key).toMatchObject({ refused: true });
    expect(got.lines).toEqual(["Checks not read", "Checks not read"]);
  }
});

test("a key is sent for its own account's repository and no other", async () => {
  const { file, state } = bench("other/sample");
  const itemIds = [file()];
  // The fake would take this key: the reader refuses before it is asked.
  const hub = fakeGitHub("other/sample", secret);
  const options = { request: hub.request, now: () => noon, key };
  await expect(readPulls({ project: state.p, itemIds }, options)).rejects.toThrow(
    "another account",
  );
  await expect(readRepository("other/sample", options)).rejects.toThrow("another account");
  await expect(readRepository("demo.evil/sample", options)).rejects.toThrow();
  await expect(readRepository("demo-two/sample", options)).rejects.toThrow("another account");
  expect(hub.calls).toEqual([]);
  expect(accountOf("Demo/Sample")).toBe("demo");
});

test("the end of a key is read in each form GitHub might send, and nonsense is ignored", async () => {
  const at = Date.parse("2027-03-22T09:00:00Z");
  for (const [said, endsAt] of [
    ["2027-03-22 09:00:00 UTC", at],
    ["2027-03-22 11:00:00 +0200", at],
    ["2027-03-22 04:00:00 -0500", at],
    ["soon", undefined],
    ["2027-99-99 09:00:00 UTC", undefined],
    ["", undefined],
  ] as const) {
    const hub = fakeGitHub(repo, secret);
    hub.left = 9;
    hub.about = { "github-authentication-token-expiration": said };
    const got = await readRepository(repo, { request: hub.request, now: () => noon, key });
    expect(got.key?.endsAt, said).toBe(endsAt);
  }
});

test("a private repository's facts are read once, with nothing else GitHub sends", async () => {
  const hub = fakeGitHub(repo, secret);
  hub.left = 9;
  hub.resetsAt = noon + hour;
  const read = () => readRepository(repo, { request: hub.request, now: () => noon, key });
  const got = await read();
  expect(hub.calls).toEqual([""]);
  const at = new Date(noon).toISOString();
  expect(got.remote).toEqual({ repo, branch: "main", issues: 2, stars: 1, at });
  expect(JSON.stringify(got)).not.toMatch(/UNIQUE-CLONE-TOKEN|github_pat_|push/);
  for (const [repository, reason] of [
    [{ private: false }, "public"],
    [{ full_name: "demo/renamed", private: true }, "reach"],
    [{ private: "yes" }, "unreadable"],
    [{ default_branch: "", private: true }, "unreadable"],
  ] as const) {
    hub.repository = { full_name: repo, ...repository };
    const other = await read();
    expect(other.problem?.reason, JSON.stringify(repository)).toBe(reason);
    expect(other.remote).toBeUndefined();
  }
  hub.takes = false;
  expect(await read()).toMatchObject({ problem: { reason: "refused" }, key: { refused: true } });
});

/* The key at rest, and when it is used */

/** A desk with a real catalog, one fake GitHub for each repository, and keys. */
async function desk() {
  const profile = temp();
  const store = await openCatalog(join(profile, "catalog.sqlite"));
  closers.push(() => store.close());
  const clock = { now: noon };
  const { held, keys } = pocket(profile, () => clock.now);
  const hubs = new Map<string, ReturnType<typeof fakeGitHub>>();
  /** A repository on the fake GitHub: private and opened by this key, or public. */
  const hub = (name: string, opens?: string) => {
    const one = fakeGitHub(name, opens);
    one.left = opens ? 5000 : 60;
    one.resetsAt = noon + hour;
    one.pulls = [apiPull(41, { title: "PS-1 PT-1", repo: name, private: !!opens })];
    one.actions.set(shaOf(41), [workflowRun(8)]);
    one.runs.set(shaOf(41), [run("verify")]);
    hubs.set(name.toLowerCase(), one);
    return one;
  };
  const strays: string[] = [];
  const at = {
    request: (async (input, init) => {
      const name = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/?]+)/.exec(String(input))?.[1];
      const one = hubs.get(name?.toLowerCase() ?? "");
      if (!one) {
        strays.push(String(input));
        throw Error("Nowhere");
      }
      return one.request(input, init);
    }) as typeof fetch,
  };
  closers.push(() => expect(strays).toEqual([]));
  const asked: Prompt[] = [];
  const source = pullsSource({
    profile,
    keys,
    project: store.get,
    record: store.recordRemote,
    request: (input, init) => at.request(input, init),
    now: () => clock.now,
  });
  const prompt =
    (confirm: Confirm): Confirm =>
    (one) => {
      asked.push(one);
      return confirm(one);
    };
  /** A project with one issue: its ID and the issue's. */
  const project = (prefix: string) => {
    const p = store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: `Project ${prefix}`, key: prefix },
    });
    const action = { type: "create", fields: { kind: "Issue", title: "Find items" } } as WorkInput;
    const next = store.work(
      { projectId: p.id, requestId: crypto.randomUUID(), expectedRevision: 1, action },
      "owner",
    );
    const created = next.history[1]?.work;
    return { projectId: p.id, itemIds: created?.type === "create" ? [created.item.id] : [] };
  };
  const revision = (projectId: string) => store.get(projectId)?.revision as number;
  const ask = (input: object, confirm: Confirm = no) => source.request(input, prompt(confirm));
  const keyAsk = (input: object, confirm: Confirm = no) => source.keys(input, prompt(confirm));
  const saveKey = (text = secret, account = "demo") => {
    held.text = text;
    return keyAsk({ type: "save", account }, yes);
  };
  const linkTo = (projectId: string, name = repo, confirm: Confirm = yes) =>
    ask({ type: "link", projectId, revision: revision(projectId), repo: name }, confirm);
  const calls = () => [...hubs.values()].flatMap((one) => one.calls.splice(0));
  const keyFile = join(profile, "github-demo.sealed.json");
  /** Every hub's hour moves with the clock. */
  const pass = (ms: number) => {
    clock.now += ms;
    for (const one of hubs.values()) one.resetsAt = clock.now + hour;
  };
  return {
    ...{ profile, store, clock, held, keys, hub, at, asked, source, project, revision },
    ...{ ask, keyAsk, saveKey, linkTo, calls, keyFile, pass },
  };
}
/** A desk whose first project reads a private repository. */
async function allowed() {
  const d = await desk();
  const hub = d.hub(repo, secret);
  const { projectId, itemIds } = d.project("PS");
  await d.saveKey();
  expect(await d.linkTo(projectId)).toMatchObject({ access: "off", repo, key: { state: "saved" } });
  expect(await d.ask({ type: "allow", projectId }, yes)).toMatchObject({ access: "on" });
  d.calls();
  const check = (refresh = false) => d.ask({ type: "check", projectId, itemIds, refresh });
  const status = () => d.ask({ type: "status", projectId, itemIds });
  const forget = () => d.ask({ type: "forget", projectId });
  return { ...d, github: hub, projectId, itemIds, check, status, forget };
}
const every = [listed, runsOf(41), statusOf(41)];

test("saving takes the key from the clipboard, clears it there and seals it", async () => {
  const { saveKey, keyAsk, held, keyFile, profile, asked, calls } = await desk();
  held.text = secret;
  expect(await keyAsk({ type: "save", account: "demo" }, no)).toEqual({
    secure: true,
    keys: [],
    stopped: "cancelled",
  });
  // Nothing was taken before a yes.
  expect(held).toMatchObject({ text: secret, cleared: 0 });
  expect(await saveKey(`  ${secret}\n`, "Demo")).toEqual({
    secure: true,
    keys: [{ account: "demo", state: "saved" }],
  });
  expect(held).toMatchObject({ text: "", cleared: 1 });
  const text = readFileSync(keyFile, "utf8");
  expect(text).not.toContain(secret);
  expect(Buffer.from(JSON.parse(text).sealed, "base64").toString()).not.toContain(secret);
  if (process.platform !== "win32") expect(statSync(keyFile).mode & 0o777).toBe(0o600);
  expect(readdirSync(profile).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  // The prompt says what can't be known, and saving sends nothing.
  expect(asked[0]).toEqual(savePrompt("demo"));
  expect(asked[0]?.detail).toMatch(/can't tell whether a key can also change things/);
  expect(calls()).toEqual([]);
  // One for each account.
  await saveKey(fakeKey("OTHER"), "other-org");
  expect(await keyAsk({ type: "list" })).toMatchObject({
    keys: [{ account: "demo" }, { account: "other-org" }],
  });
});

test("only a fine-grained key is taken, and anything else stays on the clipboard", async () => {
  const { saveKey, held, profile } = await desk();
  const files = readdirSync(profile);
  for (const [text, stopped] of [
    [`ghp_${"A".repeat(36)}`, "classic"],
    [`gho_${"A".repeat(36)}`, "classic"],
    [`ghs_${"A".repeat(36)}`, "classic"],
    ["a".repeat(40), "classic"],
    ["", "nokey"],
    ["just some words", "nokey"],
    ["github_pat_short", "nokey"],
    [`${secret}\nX-Other: 1`, "nokey"],
    [`${secret} `.repeat(2), "nokey"],
    [`sk-${"a".repeat(40)}`, "nokey"],
  ] as const) {
    expect(await saveKey(text), text).toMatchObject({ keys: [], stopped });
    expect(held.text).toBe(text);
  }
  expect(readdirSync(profile)).toEqual(files);
});

test("where the computer can't seal, nothing is asked, taken or written", async () => {
  const { saveKey, held, profile, asked } = await desk();
  const files = readdirSync(profile);
  held.sealing = false;
  expect(await saveKey()).toEqual({ secure: false, keys: [], stopped: "unsealed" });
  expect(asked).toEqual([]);
  expect(held).toMatchObject({ text: secret, cleared: 0 });
  // A vault that gives the text back unsealed, loses it or fails is no vault.
  const plain: KeyVault = {
    encrypt: async (text) => Buffer.from(`sealed:${text}`),
    decrypt: async (bytes) => bytes.toString().slice(7),
  };
  const lossy: KeyVault = {
    encrypt: async () => Buffer.from("sealed"),
    decrypt: async () => "something else",
  };
  const broken: KeyVault = {
    encrypt: async (text) => Promise.reject(Error(`Can't seal ${text}`)),
    decrypt: async () => secret,
  };
  const empty: KeyVault = { encrypt: async () => Buffer.alloc(0), decrypt: async () => secret };
  for (const vault of [plain, lossy, broken, empty]) {
    const clipboard = { read: async () => secret, clear: async () => {} };
    const keys = githubKeys({ profile, vault: () => vault, clipboard });
    expect(await keys.take("demo", () => {})).toBe("unsealed");
  }
  expect(readdirSync(profile)).toEqual(files);
});

test("a damaged, foreign or oversized key file is no key", async () => {
  const { keys, keyFile, saveKey, keyAsk } = await desk();
  await saveKey();
  const good = JSON.parse(readFileSync(keyFile, "utf8"));
  for (const text of [
    "{",
    JSON.stringify({ ...good, version: 2 }),
    JSON.stringify({ ...good, account: "other" }),
    JSON.stringify({ ...good, plain: secret }),
    JSON.stringify({ ...good, sealed: "not base64!" }),
    `${JSON.stringify(good)}${" ".repeat(32768)}`,
  ]) {
    writeFileSync(keyFile, text);
    expect(keys.state("demo"), text.slice(0, 80)).toEqual({ account: "demo", state: "missing" });
    expect(await keyAsk({ type: "list" })).toMatchObject({ keys: [] });
  }
  writeFileSync(keyFile, JSON.stringify(good));
  expect(keys.state("demo")).toMatchObject({ state: "saved" });
});

test("a private repository is linked after a yes, once, with the account's key", async () => {
  const d = await desk();
  const hub = d.hub(repo, secret);
  const { projectId, itemIds } = d.project("PS");
  expect(await d.linkTo(projectId)).toMatchObject({ access: "unlinked", stopped: "missing" });
  expect(d.asked).toEqual([]);
  await d.saveKey();
  d.asked.length = 0;
  expect(await d.linkTo(projectId, repo, no)).toMatchObject({ stopped: "cancelled" });
  expect(d.asked).toEqual([linkPrompt(repo, "Project PS")]);
  expect(d.calls()).toEqual([]);
  const linked = await d.linkTo(projectId);
  expect(linked).toEqual({
    access: "off",
    repo,
    key: { account: "demo", state: "saved" },
    rows: [],
    more: 0,
  });
  expect(d.calls()).toEqual([""]);
  expect(repositoryLink(d.store.get(projectId) as never)).toMatchObject({ repo });
  // Linking is not yet the permission to read.
  expect(await d.ask({ type: "check", projectId, itemIds, refresh: true })).toMatchObject({
    access: "off",
  });
  expect(d.calls()).toEqual([]);
  // A project that has changed since the window looked, or while the owner is asked.
  const stale = { type: "link", projectId, revision: 1, repo };
  const before = d.asked.length;
  expect(await d.ask(stale, yes)).toMatchObject({ stopped: "changed" });
  expect(d.asked).toHaveLength(before);
  const change = async () => {
    d.store.recordRemote(projectId, d.revision(projectId), null);
    return true;
  };
  expect(await d.linkTo(projectId, repo, change)).toMatchObject({ stopped: "changed" });
  expect(d.calls()).toEqual([]);
  // What GitHub refuses links nothing.
  hub.trouble.set("", { status: 404 });
  expect(await d.linkTo(projectId)).toMatchObject({ access: "unlinked", stopped: "reach" });
  hub.trouble.clear();
  hub.repository = { full_name: repo, private: false };
  expect(await d.linkTo(projectId)).toMatchObject({ access: "unlinked", stopped: "public" });
  expect(repositoryLink(d.store.get(projectId) as never)).toBeUndefined();
});

test("a private repository is read with the key once allowed, and says whose it is", async () => {
  const { check, github, calls, projectId, asked, store } = await allowed();
  expect(asked.at(-1)).toEqual(allowPrompt(repo, "Project PS", true));
  expect(asked.at(-1)?.detail).toMatch(/private, so Hub sends your saved GitHub key for demo/);
  github.about = { "github-authentication-token-expiration": "2027-03-22 09:00:00 UTC" };
  const revision = store.get(projectId)?.revision;
  const got = await check();
  expect(calls()).toEqual(every);
  expect(got).toMatchObject({
    access: "on",
    key: { account: "demo", state: "saved", endsAt: Date.parse("2027-03-22T09:00:00Z") },
    rows: [{ number: 41, pull: { checks: { passed: 1, actions: { runs: 1, statuses: 0 } } } }],
  });
  expect(store.get(projectId)?.revision).toBe(revision);
});

test("a yes without a key never covers one with it, nor the other way round", async () => {
  const d = await desk();
  d.hub(repo);
  const { projectId, itemIds } = d.project("PS");
  const at = new Date(noon).toISOString();
  const facts = { repo, branch: "main", stars: 0, issues: 0, at };
  d.store.recordRemote(projectId, d.revision(projectId), facts);
  expect(await d.ask({ type: "allow", projectId }, yes)).toMatchObject({ access: "on" });
  expect(d.asked.at(-1)).toEqual(allowPrompt(repo, "Project PS", false));
  const check = () => d.ask({ type: "check", projectId, itemIds, refresh: true });
  // A saved key changes nothing for a public repository: this fake fails a test that sends one.
  await d.saveKey();
  expect(await check()).toMatchObject({ access: "on", rows: [{ number: 41 }] });
  expect(d.calls()).toContain(`/commits/${shaOf(41)}/check-runs?per_page=100`);
  // It turns private, and is linked again with the key.
  d.hub(repo, secret);
  expect(await d.linkTo(projectId)).toMatchObject({ access: "off", key: { state: "saved" } });
  d.calls();
  d.clock.now += minute;
  expect(await check()).toMatchObject({ access: "off", rows: [] });
  expect(d.calls()).toEqual([]);
  expect(await d.ask({ type: "allow", projectId }, yes)).toMatchObject({ access: "on" });
  expect(d.asked.at(-1)).toEqual(allowPrompt(repo, "Project PS", true));
  expect(await check()).toMatchObject({ access: "on", rows: [{ number: 41 }] });
  // It turns public again, which the next read with the key finds out.
  const open = d.hub(repo, secret);
  open.pulls = [apiPull(41, { title: "PS-1" })];
  d.clock.now += minute;
  const last = await check();
  expect(last).toMatchObject({ access: "off", rows: [], stopped: "public" });
  expect(last).not.toHaveProperty("key");
  d.hub(repo);
  expect(await check()).toMatchObject({ access: "off" });
  expect(await d.ask({ type: "allow", projectId }, yes)).toMatchObject({ access: "on" });
  expect(d.asked.at(-1)).toEqual(allowPrompt(repo, "Project PS", false));
});

test("a repository linked again without a key is public, and ends the key's permission", async () => {
  const { source, store, projectId, status, revision } = await allowed();
  const facts = { repo, branch: "main", stars: 0, issues: 0, at: new Date(noon).toISOString() };
  source.tidy();
  expect(await status()).toMatchObject({ access: "on", key: { state: "saved" } });
  source.tidy(store.recordRemote(projectId, revision(projectId), facts));
  const after = await status();
  expect(after).toMatchObject({ access: "off", repo });
  expect(after).not.toHaveProperty("key");
});

test("were the file lost, nothing is read until the repository is linked again", async () => {
  const { profile, check, calls, linkTo, projectId, hub, ask } = await allowed();
  rmSync(join(profile, pullsFileName));
  expect(await check(true)).toMatchObject({ access: "off" });
  expect(calls()).toEqual([]);
  // Hub no longer knows it is private, so it asks without the key, and GitHub shows nothing.
  hub(repo).trouble.set("", { status: 404 });
  await ask({ type: "allow", projectId }, yes);
  expect(await check(true)).toMatchObject({ problem: { reason: "denied" }, rows: [] });
  hub(repo, secret);
  expect(await linkTo(projectId)).toMatchObject({ access: "off", key: { state: "saved" } });
});

test("without a saved key a private repository is not asked about", async () => {
  const { keyFile, check, calls, projectId, ask, asked, forget } = await allowed();
  rmSync(keyFile);
  expect(await check(true)).toMatchObject({ access: "on", key: { state: "missing" } });
  expect(calls()).toEqual([]);
  await forget();
  asked.length = 0;
  expect(await ask({ type: "allow", projectId }, yes)).toMatchObject({
    access: "off",
    key: { state: "missing" },
    stopped: "missing",
  });
  expect(asked).toEqual([]);
});

test("a key near its end says so, and one past it is not sent by itself", async () => {
  const { check, status, calls, clock, github, pass } = await allowed();
  github.about = { "github-authentication-token-expiration": "2027-01-01 12:00:00 UTC" };
  const endsAt = Date.parse("2027-01-01T12:00:00Z");
  expect(await check()).toMatchObject({ key: { state: "saved", endsAt } });
  clock.now = endsAt - pullLimits.soonMs - 1;
  expect(await status()).toMatchObject({ key: { state: "saved" } });
  clock.now += 1;
  const soon = await status();
  expect(soon).toMatchObject({ key: { state: "soon", endsAt } });
  expect(keyWords(soon.key as never)).toBe(
    "Your GitHub key for demo ends on 1 January 2027. Make a new one and save it.",
  );
  clock.now = endsAt;
  pass(0);
  calls();
  const ended = await check();
  expect(calls()).toEqual([]);
  // The last result stays, with its own date.
  expect(ended).toMatchObject({ key: { state: "ended" }, at: noon, rows: [{ number: 41 }] });
  expect(keyWords(ended.key as never)).toMatch(/^Your GitHub key for demo has ended\./);
  // This computer's clock may be wrong, so Refresh still tries.
  await check(true);
  expect(calls()).toEqual(every);
});

test("a refused key says so once, keeps the last result, and is tried only by Refresh", async () => {
  const { check, status, calls, github, clock, pass, linkTo, projectId } = await allowed();
  await check();
  pass(hour);
  calls();
  github.takes = false;
  const refused = await check();
  expect(calls()).toEqual([listed]);
  expect(refused).toMatchObject({
    access: "on",
    key: { state: "refused" },
    problem: { reason: "refused", at: clock.now },
    at: noon,
    rows: [{ number: 41, pull: { at: noon, checks: { passed: 1 } } }],
  });
  expect(keyWords(refused.key as never)).toMatch(/^GitHub refused your key for demo\./);
  // Not by opening, however long it takes, nor by linking or an early Refresh.
  const since = clock.now;
  pass(pauseMs - 1);
  await check(true);
  expect(await linkTo(projectId)).toMatchObject({ stopped: "refused" });
  pass(day);
  await check();
  expect(calls()).toEqual([]);
  clock.now = since + pauseMs;
  pass(0);
  await check(true);
  expect(calls()).toEqual([listed]);
  // A try that never reached GitHub says nothing new of the key.
  pass(pauseMs);
  github.trouble.set("", "offline");
  github.takes = true;
  await check(true);
  expect(await status()).toMatchObject({ key: { state: "refused" } });
  github.trouble.clear();
  pass(pauseMs);
  calls();
  expect(await check(true)).toMatchObject({ key: { state: "saved" } });
  expect(calls()).toEqual(every);
});

test("a new key replaces a refused one and reads at once", async () => {
  const { check, saveKey, github, hub, calls, pass, status } = await allowed();
  await check();
  pass(hour);
  github.takes = false;
  await check();
  const next = fakeKey("RENEWED");
  hub(repo, next);
  expect(await saveKey(next)).toMatchObject({ keys: [{ account: "demo", state: "saved" }] });
  expect(await status()).not.toHaveProperty("problem");
  calls();
  // This fake fails the test if the old key is sent.
  expect(await check()).toMatchObject({ access: "on", key: { state: "saved" } });
  expect(calls()).toEqual(every);
});

test("a key that can't be unsealed is said to be locked, and nothing is sent", async () => {
  const { check, held, calls, linkTo, projectId } = await allowed();
  held.opening = false;
  const got = await check();
  expect(got).toMatchObject({ access: "on", problem: { reason: "locked" }, rows: [] });
  expect(await linkTo(projectId)).toMatchObject({ stopped: "locked" });
  expect(calls()).toEqual([]);
  expect(JSON.stringify(got)).not.toContain("github_pat_");
});

test("removing a key ends what it was for, and only that", async () => {
  const d = await allowed();
  const other = d.project("PT");
  d.hub("team/open");
  const at = new Date(noon).toISOString();
  const facts = { repo: "team/open", branch: "main", stars: 0, issues: 0, at };
  d.store.recordRemote(other.projectId, d.revision(other.projectId), facts);
  await d.ask({ type: "allow", projectId: other.projectId }, yes);
  await d.check();
  await d.ask({ type: "check", ...other });
  d.calls();
  expect(await d.keyAsk({ type: "remove", account: "demo" }, no)).toMatchObject({
    keys: [{ account: "demo" }],
    stopped: "cancelled",
  });
  expect(d.asked.at(-1)).toEqual(removePrompt("demo"));
  expect(await d.keyAsk({ type: "remove", account: "demo" }, yes)).toEqual({
    secure: true,
    keys: [],
  });
  expect(existsSync(d.keyFile)).toBe(false);
  expect(await d.check(true)).toMatchObject({ access: "off", key: { state: "missing" }, rows: [] });
  expect(d.calls()).toEqual([]);
  // A project that needs no key goes on.
  expect(await d.ask({ type: "status", ...other })).toMatchObject({
    access: "on",
    rows: [{ number: 41 }],
  });
  // Saved again, it needs a new yes.
  await d.saveKey();
  expect(await d.check(true)).toMatchObject({ access: "off", key: { state: "saved" } });
  expect(d.calls()).toEqual([]);
});

test("GitHub's limit for a key and for this address are apart", async () => {
  const d = await allowed();
  const other = d.project("PT");
  const open = d.hub("team/open");
  const facts = {
    repo: "team/open",
    branch: "main",
    stars: 0,
    issues: 0,
    at: new Date().toISOString(),
  };
  d.store.recordRemote(other.projectId, d.revision(other.projectId), facts);
  await d.ask({ type: "allow", projectId: other.projectId }, yes);
  const checkOther = () => d.ask({ type: "check", ...other, refresh: true });
  d.github.trouble.set("", { status: 429, headers: { "retry-after": "1200" } });
  expect(await d.check(true)).toMatchObject({ problem: { reason: "limited" } });
  expect(await checkOther()).toMatchObject({ rows: [{ number: 41 }] });
  expect(await checkOther()).not.toHaveProperty("problem");
  // And the other way round, once the key's wait is over.
  d.pass(hour);
  d.github.trouble.clear();
  open.trouble.set("", { status: 429, headers: { "retry-after": "1200" } });
  expect(await checkOther()).toMatchObject({ problem: { reason: "limited" } });
  d.calls();
  const mine = await d.check(true);
  expect(mine).not.toHaveProperty("problem");
  expect(d.calls()).toEqual(every);
  // Below what one read may send with a key, only Refresh reads.
  d.pass(3 * minute);
  d.github.left = mostRequests(true) + every.length - 1;
  await d.check(true);
  d.pass(3 * minute);
  d.calls();
  await d.check();
  expect(d.calls()).toEqual([]);
});

/* The key goes nowhere else */

test.each([
  ["the key is removed", (d) => d.keyAsk({ type: "remove", account: "demo" }, yes)],
  ["the key file is deleted", async (d) => rmSync(d.keyFile)],
  ["another key is saved", (d) => d.saveKey(fakeKey("RENEWED"))],
  ["the permission is turned off", (d) => d.forget()],
  [
    "the repository is unlinked",
    async (d) => d.store.recordRemote(d.projectId, d.revision(d.projectId), null),
  ],
  ["the page crashes", async (d) => d.source.cancel()],
] satisfies [string, (d: Awaited<ReturnType<typeof allowed>>) => Promise<unknown>][])(
  "once %s, a read under way sends nothing more and keeps nothing",
  async (_, act) => {
    const d = await allowed();
    const real = d.at.request;
    let sent = 0;
    d.at.request = async (input, init) => {
      const response = await real(input, init);
      if (++sent === 1) await act(d);
      return response;
    };
    const got = await d.check();
    expect(sent).toBe(1);
    expect(got.rows).toEqual([]);
    const file = join(d.profile, pullsFileName);
    expect(existsSync(file) ? readFileSync(file, "utf8") : "").not.toContain("saved");
  },
);

test("a key removed while it is being unsealed, or the window closed, is never sent", async () => {
  for (const act of ["remove", "stop", "stop, locked"] as const) {
    const d = await allowed();
    const open = d.keys.open;
    d.keys.open = async (file) => {
      const text = await open(file);
      if (act === "remove") await d.keyAsk({ type: "remove", account: "demo" }, yes);
      else d.source.stop();
      return act === "stop, locked" ? undefined : text;
    };
    const read = d.check();
    if (act === "remove") expect(await read).toMatchObject({ access: "off", rows: [] });
    else await expect(read).rejects.toThrow("closed");
    expect(d.calls()).toEqual([]);
    // Nor is anything written once the window has closed.
    const file = join(d.profile, pullsFileName);
    expect(existsSync(file) ? readFileSync(file, "utf8") : "").not.toContain("saved");
  }
  // Nor does linking go on, or say anything, once the window has closed.
  const late = await allowed();
  late.keys.open = async () => {
    late.source.stop();
    return undefined;
  };
  await expect(late.linkTo(late.projectId)).rejects.toThrow("closed");
  // A link asked for while the key goes.
  const d = await allowed();
  const gone = async () => {
    rmSync(d.keyFile);
    return true;
  };
  expect(await d.linkTo(d.projectId, repo, gone)).toMatchObject({ stopped: "missing" });
  expect(d.calls()).toEqual([]);
});

test("removing or replacing a key cuts off a request that carries it", async () => {
  for (const act of ["remove", "replace"] as const) {
    const d = await allowed();
    d.github.trouble.set("/actions/runs?", "slow");
    const read = d.check();
    await vi.waitFor(() => expect(d.github.calls).toHaveLength(2));
    if (act === "remove") await d.keyAsk({ type: "remove", account: "demo" }, yes);
    else await d.saveKey(fakeKey("RENEWED"));
    // At once, not after the ten seconds a request may take.
    expect(await read).toMatchObject({ rows: [] });
    expect(d.calls()).toHaveLength(2);
  }
  // A repository being linked has no permission to end, and stops all the same.
  const d = await allowed();
  await d.forget();
  d.github.trouble.set("", "slow");
  const linking = d.linkTo(d.projectId);
  await vi.waitFor(() => expect(d.github.calls).toHaveLength(1));
  await d.keyAsk({ type: "remove", account: "demo" }, yes);
  expect(await linking).toMatchObject({ stopped: "changed" });
});

test("a redirect is never followed, so the key stays with GitHub", async () => {
  const d = await allowed();
  const seen: RequestInit[] = [];
  const real = d.at.request;
  d.at.request = (input, init) => {
    seen.push(init ?? {});
    return real(input, init);
  };
  d.github.trouble.set("", "redirect");
  expect(await d.check()).toMatchObject({ problem: { reason: "denied" }, rows: [] });
  expect(seen).toHaveLength(1);
  // Refused by fetch itself, before anything goes to the new address.
  expect(seen[0]).toMatchObject({ redirect: "error", credentials: "omit", method: "GET" });
});

test("the key is in nothing Hub shows, stores, logs, throws or hands to an agent", async () => {
  const logs = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
    vi.spyOn(console, name).mockImplementation(() => {}),
  );
  const d = await allowed();
  const heard: unknown[] = [];
  const hear = async (one: Promise<unknown>) => {
    heard.push(await one.catch((error) => inspect(error, { depth: 9, showHidden: true })));
  };
  const plain = [secret, secret.slice(0, 40)];
  const real = d.at.request;
  // Every way an answer goes wrong, with errors that quote what was sent, as a library might.
  for (const trouble of [
    undefined,
    "offline",
    "malformed",
    "cut",
    "broken gzip",
    { status: 401, body: { message: `Bad credentials: ${secret}` } },
    { status: 403, body: { message: `No: ${secret}` } },
    { status: 500, body: secret },
  ] as const) {
    if (trouble) d.github.trouble.set("", trouble);
    d.pass(day);
    await hear(d.check(true));
    await hear(d.linkTo(d.projectId));
    await hear(d.status());
    await hear(d.keyAsk({ type: "list" }));
    d.github.trouble.clear();
  }
  d.at.request = async (_, init) => {
    throw Error(`Invalid header ${JSON.stringify(init?.headers)}`, { cause: init });
  };
  d.pass(day);
  await hear(d.check(true));
  await hear(d.linkTo(d.projectId));
  d.at.request = real;
  // GitHub's own text can hold it too, whole or cut short.
  for (const title of [`PS-1 ${secret}`, `PS-1 ${"x".repeat(150)}${secret}`]) {
    d.github.pulls = [hidden(41, { title })];
    d.pass(day);
    await hear(d.check(true));
    expect(heard.at(-1)).toMatchObject({ problem: { reason: "unreadable" } });
  }
  d.github.repository = { full_name: repo, private: true, default_branch: secret };
  await hear(d.linkTo(d.projectId));
  // A disk that takes no more, and a vault that fails out loud.
  mkdirSync(`${d.keyFile}.tmp`);
  await hear(d.saveKey());
  d.held.opening = false;
  d.pass(day);
  await hear(d.check(true));
  await hear(d.saveKey());
  d.held.opening = true;
  await d.saveKey();
  heard.push(d.asked, d.store.get(d.projectId), list(d.store));
  // An agent with every right.
  const grant = { projectId: d.projectId, client: "g/one", write: true, name: "Builder" };
  for (const [operation, payload] of [
    ["list", {}],
    ["inspect", { id: "PS-1" }],
    ["requests", {}],
  ] as const)
    heard.push(
      dispatch(d.store, grant as never, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation,
        payload,
      }),
    );
  for (const log of logs) heard.push(log.mock.calls);
  expect(heard.length).toBeGreaterThan(40);
  for (const text of plain)
    expect(
      heard.map((one) => JSON.stringify(one) ?? "").filter((one) => one.includes(text)),
    ).toEqual([]);
  // Backups, exports, the context folder, and every file of the profile.
  const places = [d.profile, await saveBackup(join(d.profile, "catalog.sqlite"))];
  const out = join(temp(), "export");
  await exportCatalog(d.profile, out);
  const pages = temp();
  const context = contextFolder({
    profile: d.profile,
    home: temp(),
    projects: () => list(d.store).projects,
    fingerprint: () => "1",
  });
  await context.request({ type: "configure", enabled: true, folder: pages });
  context.stop();
  await context.sync(true);
  let files = 0;
  for (const folder of [...places, out, pages])
    for (const name of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
      const path = join(folder, name);
      if (!statSync(path).isFile()) continue;
      files++;
      const held = readFileSync(path, "latin1");
      for (const text of plain) expect(held.includes(text), path).toBe(false);
      if (folder !== d.profile) expect(name).not.toMatch(/sealed|pulls-v1/);
    }
  expect(files).toBeGreaterThan(10);
});

test("a smoke run finds no key, saves none and opens none", async () => {
  const { profile, keyFile } = await allowed();
  const before = readFileSync(keyFile, "utf8");
  const vault: KeyVault = {
    encrypt: async (text) => Buffer.from(text).map((byte) => byte ^ 1) as Buffer,
    decrypt: async () => secret,
  };
  const clipboard = { read: async () => secret, clear: async () => {} };
  const keys = githubKeys({ profile, readOnly: true, vault: () => vault, clipboard });
  // The same vault would do outside a smoke run. A smoke run's profile may not even exist.
  const real = githubKeys({ profile: temp(), vault: () => vault, clipboard });
  expect(await real.take("demo", () => {})).toBeUndefined();
  const nowhere = join(profile, "nowhere");
  expect(
    githubKeys({ profile: nowhere, readOnly: true, vault: () => vault, clipboard }).list(),
  ).toEqual([]);
  expect(keys.secure()).toBe(false);
  expect(keys.list()).toEqual([]);
  expect(keys.held("demo")).toBeUndefined();
  expect(await keys.take("demo", () => {})).toBe("unsealed");
  keys.remove("demo");
  expect(readFileSync(keyFile, "utf8")).toBe(before);
});

/* The channel and the words */

test("the window can't send a key, an address or an account of its own making", async () => {
  const { keyAsk, ask, asked, calls, projectId, revision } = await allowed();
  asked.length = 0;
  for (const bad of [
    undefined,
    { type: "save" },
    { type: "save", account: "demo", key: secret },
    { type: "save", account: "../demo" },
    { type: "save", account: "demo/sample" },
    { type: "remove", account: "" },
    { type: "show", account: "demo" },
    { type: "list", account: "demo" },
  ]) {
    expect(githubKeysRequest.safeParse(bad).success).toBe(false);
    await expect(keyAsk(bad as never, yes)).rejects.toThrow("Invalid request");
  }
  const at = { type: "link", projectId, revision: revision(projectId) };
  for (const bad of [
    at,
    { ...at, repo: "https://github.com/demo/sample" },
    { ...at, repo: "demo/.." },
    { ...at, repo, key: secret },
    { ...at, repo, revision: 0 },
  ]) {
    expect(pullsRequest.safeParse(bad).success).toBe(false);
    await expect(ask(bad as never, yes)).rejects.toThrow("Invalid request");
  }
  expect(asked).toEqual([]);
  expect(calls()).toEqual([]);
  // Nor has a reply a place for one.
  const reply = { access: "off", repo, rows: [], more: 0 };
  const state = { account: "demo", state: "saved" };
  expect(pullsResult.safeParse({ ...reply, key: state }).success).toBe(true);
  expect(pullsResult.safeParse({ ...reply, key: { ...state, secret } }).success).toBe(false);
  expect(
    githubKeysResult.safeParse({ secure: true, keys: [{ ...state, sealed: "x" }] }).success,
  ).toBe(false);
});

test("the owner's words are short, plain and hold no key", () => {
  const url = new URL(keyAddress("demo-org"));
  expect(`${url.origin}${url.pathname}`).toBe(
    "https://github.com/settings/personal-access-tokens/new",
  );
  // Reading, and nothing else.
  expect(Object.fromEntries(url.searchParams)).toEqual({
    name: "Project Hub",
    description: "Lets Project Hub show pull requests and their checks",
    target_name: "demo-org",
    expires_in: "90",
    pull_requests: "read",
    actions: "read",
    statuses: "read",
  });
  expect(keySteps("demo-org").join(" ")).toContain("demo-org");
  const lines = [...keySteps("demo-org"), ...keyNotes, ...Object.values(stopWords)];
  for (const line of lines) {
    expect(line.length, line).toBeLessThan(180);
    expect(line).toMatch(/[.?]$/);
    // Apart from the name on GitHub's own button.
    expect(line.replace("“Generate token”", "")).not.toMatch(/token|OAuth|scope|API|header/);
  }
  const title = "Radio\u202e";
  for (const prompt of [
    allowPrompt(repo, title, true),
    allowPrompt(repo, title, false),
    linkPrompt(repo, title),
    savePrompt("demo"),
    removePrompt("demo"),
  ]) {
    expect(prompt.message.length).toBeLessThan(80);
    expect(prompt.detail.length).toBeLessThan(700);
    expect(`${prompt.message}${prompt.detail}`).not.toMatch(/[\p{Cf}]/u);
  }
});
