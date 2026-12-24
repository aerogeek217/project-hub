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
import { discoverySession } from "../apps/desktop/discovery";
import { githubKeys, type KeyVault } from "../apps/desktop/githubKeys";
import { manageLaunch } from "../apps/desktop/launch";
import { manageLocation } from "../apps/desktop/locations";
import { type Confirm, pauseMs, pullsFileName, pullsSource } from "../apps/desktop/pulls";
import {
  type GithubKey,
  githubKeysRequest,
  githubKeysResult,
  githubStop,
  type PullChecks,
  type PullReason,
  pullChecks,
  pullLimits,
  pullsRequest,
  pullsResult,
  type SavedPulls,
} from "../packages/contracts/pulls";
import type { WorkInput } from "../packages/contracts/work";
import { dispatch } from "../packages/core/clients";
import { recordRemote } from "../packages/core/discovery";
import {
  accountOf,
  allowPrompt,
  fellShort,
  keyAddress,
  keyClearing,
  keyNotes,
  keyState,
  keySteps,
  keyWords,
  linkPrompt,
  noPulls,
  type Prompt,
  pullsNotice,
  removePrompt,
  savePrompt,
  setupStep,
  setupWords,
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
  readAt,
  repositoryLink,
  repositoryNamed,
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
/** Files another program holds, as an antivirus or a sync can on Windows: neither replaced nor deleted. */
const stuck = vi.hoisted(() => new Set<string>());
/** Files that can be deleted but not replaced, as when the disk is full. */
const frozen = vi.hoisted(() => new Set<string>());
/** Files that can't even be read just now. */
const blind = vi.hoisted(() => new Set<string>());
vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  const free = (path: unknown) => {
    if (stuck.has(String(path))) throw Object.assign(Error("EBUSY: in use"), { code: "EBUSY" });
  };
  return {
    ...real,
    readFileSync: (path: string, options: "utf8") => {
      if (blind.has(String(path))) throw Object.assign(Error("EBUSY: in use"), { code: "EBUSY" });
      return real.readFileSync(path, options);
    },
    renameSync: (from: string, to: string) => {
      free(to);
      if (frozen.has(to)) throw Object.assign(Error("ENOSPC: no space"), { code: "ENOSPC" });
      real.renameSync(from, to);
    },
    rmSync: (path: string, options?: object) => {
      free(path);
      real.rmSync(path, options);
    },
    writeFileSync: (path: string, text: string, options?: object) => {
      free(path);
      real.writeFileSync(path, text, options);
    },
  };
});
const folders: string[] = [];
const closers: (() => void)[] = [];
afterEach(() => {
  stuck.clear();
  frozen.clear();
  blind.clear();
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
  expect(checkLine(actions([]))).toBe("No Actions have run");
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
      "Actions are still running",
    );
  // A word Hub does not know, or none at all.
  for (const odd of [
    workflowRun(3, "splendid"),
    workflowRun(3, null, { status: "completed" }),
    workflowRun(3, "success", { status: "paused" }),
    workflowRun(3, "success", { status: "success" }),
    { ...workflowRun(3), status: null as never },
  ])
    expect(checkLine(actions([...good, odd]))).toBe("Hub hasn't read all the checks");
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
  expect(both(ci(1, "success"), ci(2, null))).toBe("Actions are still running");
  expect(both(ci(1, "success"), ci(2, "splendid"))).toBe("Hub hasn't read all the checks");
  // Several attempts at one run: the highest is the one that counts.
  const attempt = (n: number, conclusion: string | null) => ci(4, conclusion, { run_attempt: n });
  expect(both(attempt(1, "failure"), attempt(2, "success"))).toBe("Actions passed (1)");
  expect(both(attempt(1, "success"), attempt(2, null))).toBe("Actions are still running");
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
  expect(line(jobs(run("e2e", "cancelled")))).toBe("Actions didn't pass (1): “e2e” cancelled");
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
    expect(say(half), JSON.stringify(half)).toBe("Hub hasn't read all the checks");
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
  expect(pullWords.others).toBe("Checks from other apps aren't shown.");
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
    expect(got.lines, part).toEqual(["Hub hasn't read all the checks"]);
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
  expect((await read([id])).lines).toEqual(["Hub hasn't read all the checks"]);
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
    expect(got.lines).toEqual(["Hub hasn't read the checks", "Hub hasn't read the checks"]);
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
    // As ISO writes it.
    ["2027-03-22T09:00:00Z", at],
    ["2027-03-22T09:00:00.000Z", at],
    ["2027-03-22T11:00:00+02:00", at],
    ["2027-03-22T09:00:00", undefined],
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
    projects: () => list(store).projects,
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
    [`ghp_${"A".repeat(36)}`, "older"],
    [`gho_${"A".repeat(36)}`, "older"],
    [`ghs_${"A".repeat(36)}`, "older"],
    ["a".repeat(40), "older"],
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
    expect(await keys.take("demo", () => {})).toBe("unsaved");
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
    const none = { account: "demo", state: "missing" };
    expect(keys.held("demo")).toBeUndefined();
    expect(keys.state("demo"), text.slice(0, 80)).toEqual(none);
    expect(await keyAsk({ type: "list" })).toMatchObject({ keys: [none] });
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
  expect(await linking).toMatchObject({ stopped: "missing" });
});

test("every request with the key tells fetch to refuse redirects", async () => {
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
  // Its first 20 characters hold 9 that are secret. Fewer say nothing of use.
  const plain = [secret, secret.slice(0, 20)];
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
    // Each time the key really goes out and the trouble really comes back, for a read and for a link.
    for (const send of [() => d.check(true), () => d.linkTo(d.projectId)]) {
      if (trouble) d.github.trouble.set("", trouble);
      d.pass(day);
      d.calls();
      await hear(send());
      expect(d.calls().length, JSON.stringify(trouble)).toBeGreaterThan(0);
    }
    await hear(d.status());
    await hear(d.keyAsk({ type: "list" }));
    d.github.trouble.clear();
  }
  d.at.request = async (_, init) => {
    throw Error(`Invalid header ${JSON.stringify(init?.headers)}`, { cause: init });
  };
  d.pass(day);
  await hear(d.check(true));
  expect(heard.at(-1)).toMatchObject({ problem: { reason: "offline" } });
  await hear(d.linkTo(d.projectId));
  expect(heard.at(-1)).toMatchObject({ stopped: "offline" });
  d.at.request = real;
  // GitHub's own text can hold it too, whole or cut short.
  for (const filler of [0, 150, 156, 174]) {
    const title = `PS-1 ${"x".repeat(filler)}${secret}`;
    if (filler) expect(title.slice(0, pullLimits.title - 1)).not.toContain(secret);
    expect(title.slice(0, pullLimits.title - 1)).toContain(secret.slice(0, 20));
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
  const url = new URL(keyAddress("demo-org", new Date(2026, 11, 22)));
  expect(`${url.origin}${url.pathname}`).toBe(
    "https://github.com/settings/personal-access-tokens/new",
  );
  // Reading, and nothing else.
  expect(Object.fromEntries(url.searchParams)).toEqual({
    name: "Project Hub demo-org 2026-12",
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

test("each way setting up can stop has its line and its next step", () => {
  const steps = Object.fromEntries(githubStop.options.map((one) => [one, setupStep(one)]));
  expect(steps).toEqual({
    cancelled: "link",
    changed: "link",
    missing: "key",
    nokey: "key",
    older: "key",
    unsealed: "none",
    unsaved: "key",
    uncleared: "link",
    offline: "link",
    denied: "link",
    limited: "link",
    slow: "link",
    unreadable: "link",
    refused: "key",
    blocked: "link",
    reach: "link",
    classic: "key",
    locked: "key",
    public: "public",
  });
  for (const one of githubStop.options) expect(setupWords(one)).toMatch(/\.$/);
  expect(setupWords("offline")).toBe("Couldn't reach GitHub. Try again.");
  // A saved key in the list says its state in a few words, with its date when Hub knows it.
  const endsAt = Date.UTC(2027, 2, 21, 12);
  const say = (state: GithubKey["state"], more = {}) =>
    keyState({ account: "demo", state, ...more });
  expect(say("saved")).toBe("Saved");
  expect(say("saved", { endsAt })).toBe("Saved, ends 21 March 2027");
  expect(say("soon", { endsAt })).toBe("Saved, ends 21 March 2027");
  expect(say("ended", { endsAt })).toBe("Has ended");
  expect(say("refused")).toBe("Refused by GitHub");
  expect(say("missing")).toBe("Can't be read");
});

test("the owner reads one notice at a time, with the way on", () => {
  const at = { access: "on", repo, rows: [], more: 0 } as const;
  const mine = (state: GithubKey["state"]) => ({ key: { account: "demo", state } });
  const problem = (reason: PullReason) => ({ problem: { reason, at: noon } });
  const notice = (more: object) => pullsNotice(pullsResult.parse({ ...at, ...more }));
  // Not set up: said only where an agent linked a pull request.
  expect(notice({ access: "off" })).toBeUndefined();
  expect(notice({ access: "off", linked: true })).toEqual({ next: "allow" });
  expect(notice({ access: "off", linked: true, ...mine("saved") })).toEqual({ next: "allow" });
  expect(notice({ access: "off", linked: true, ...mine("missing") })).toEqual({
    text: "No GitHub key is saved for demo.",
    next: "key",
  });
  expect(notice({ access: "off", stopped: "public" })).toEqual({
    text: "This repository is public now, so Hub can read it without a key.",
    next: "allow",
  });
  expect(pullsNotice({ access: "unlinked", rows: [], more: 0 })).toBeUndefined();
  expect(pullsNotice({ access: "unlinked", rows: [], more: 0, linked: true })).toEqual({
    next: "link",
  });
  // Set up and well: nothing to say.
  expect(notice({})).toBeUndefined();
  expect(notice(mine("saved"))).toBeUndefined();
  // The key's own line stands for the problem it caused, and one near its end waits its turn.
  expect(notice({ ...mine("refused"), ...problem("refused") })).toEqual({
    text: keyWords({ account: "demo", state: "refused" }),
    next: "key",
  });
  expect(notice({ ...mine("soon"), ...problem("offline") })).toEqual({
    text: "Couldn't reach GitHub.",
  });
  // One that still works is renewed, not fixed.
  expect(notice(mine("soon"))).toMatchObject({ next: "renew" });
  expect(notice({ ...mine("saved"), ...problem("reach") })).toMatchObject({ next: "key" });
  expect(notice({ ...mine("saved"), ...problem("locked") })).toMatchObject({ next: "key" });
  // Without a key, a repository GitHub won't show may be a private one.
  expect(notice(problem("denied"))).toMatchObject({ next: "private" });
  expect(notice({ ...mine("saved"), ...problem("denied") })).toEqual({
    text: "GitHub won't show this repository. It may have been renamed or deleted.",
  });
  expect(notice(problem("limited"))).toEqual({ text: problemWords.limited });
  const until = new Date(2026, 11, 22, 14, 20).getTime();
  expect(notice({ problem: { reason: "limited", at: noon, until } })).toEqual({
    text: "GitHub's hourly limit is reached. Try again after 14:20.",
  });
});

test("a check never says it has no pull request while Hub couldn't look", () => {
  const at = { access: "on", repo, rows: [], more: 0, at: noon } as const;
  const say = (more: object) => noPulls(pullsResult.parse({ ...at, ...more }));
  expect(say({})).toBe("No pull request is linked.");
  expect(say({ elsewhere: true })).toBe(
    "This links to another repository, which Hub didn't look at.",
  );
  expect(say({ rows: [{ number: 41 }] })).toBeUndefined();
  expect(say({ at: undefined })).toBe("Hub hasn't read this yet.");
  expect(say({ access: "off" })).toBeUndefined();
  expect(say({ problem: { reason: "offline", at: noon } })).toBeUndefined();
  expect(say({ key: { account: "demo", state: "ended" } })).toBeUndefined();
  expect(say({ key: { account: "demo", state: "soon" } })).toBe("No pull request is linked.");
  // Refresh says it updated nothing after a failure, but not for a key that only ends soon.
  const short = (more: object) => fellShort(pullsResult.parse({ ...at, ...more }));
  expect(short({})).toBe(false);
  expect(short({ key: { account: "demo", state: "soon" } })).toBe(false);
  expect(short({ key: { account: "demo", state: "refused" } })).toBe(true);
  expect(short({ problem: { reason: "slow", at: noon } })).toBe(true);
});

test("a project's standing can be asked without an item", async () => {
  const { ask, projectId, calls } = await allowed();
  expect(await ask({ type: "status", projectId })).toEqual({
    access: "on",
    repo,
    key: { account: "demo", state: "saved" },
    rows: [],
    more: 0,
  });
  await expect(ask({ type: "status", projectId, itemIds: [] })).rejects.toThrow("Invalid request");
  await expect(ask({ type: "check", projectId })).rejects.toThrow("Invalid request");
  expect(calls()).toEqual([]);
});

/* What the review of steps 3 and 6 found */

test("turned off is off, even while the file can be neither replaced nor deleted", async () => {
  const d = await allowed();
  await d.check();
  const file = join(d.profile, pullsFileName);
  d.pass(hour);
  d.calls();
  stuck.add(file);
  // Turned off during a read, which ends before its next request.
  const real = d.at.request;
  d.at.request = async (input, init) => {
    const response = await real(input, init);
    d.at.request = real;
    expect(await d.forget()).toMatchObject({ access: "off", rows: [], clearing: true });
    return response;
  };
  expect(await d.check()).toMatchObject({ access: "off", rows: [], clearing: true });
  expect(d.calls()).toEqual([listed]);
  expect(readFileSync(file, "utf8")).toContain("allowedAt");
  expect(await d.check(true)).toMatchObject({ access: "off", rows: [], clearing: true });
  d.source.tidy();
  // A new yes that can't be kept is none either.
  await expect(d.ask({ type: "allow", projectId: d.projectId }, yes)).rejects.toThrow();
  expect(await d.check(true)).toMatchObject({ access: "off", clearing: true });
  expect(d.calls()).toEqual([]);
  // Let go of, the next use finishes it, whatever that is.
  stuck.clear();
  const after = await d.status();
  expect(after).toMatchObject({ access: "off" });
  expect(after).not.toHaveProperty("clearing");
  expect(readFileSync(file, "utf8")).not.toMatch(/allowedAt|saved/);
  expect(pullWords.clearing).toMatch(/^It's off now\..*closes before.*turn it off again/);
  // With nothing on there is nothing to clear up.
  stuck.add(file);
  expect(await d.forget()).not.toHaveProperty("clearing");
  stuck.clear();
  // Closing the window tries once more, so nothing is left for the next start to find.
  await d.ask({ type: "allow", projectId: d.projectId }, yes);
  stuck.add(file);
  await d.forget();
  stuck.clear();
  d.source.stop();
  expect(readFileSync(file, "utf8")).not.toContain("allowedAt");
});

test("turned off while the file can't even be read is off all the same, and only that", async () => {
  const d = await allowed();
  await d.check();
  const other = d.project("PT");
  await d.linkTo(other.projectId);
  await d.ask({ type: "allow", projectId: other.projectId }, yes);
  const file = join(d.profile, pullsFileName);
  // Nothing but turning off changes a file whose content Hub can't see.
  blind.add(file);
  d.source.tidy();
  await d.saveKey();
  expect(await d.status()).toMatchObject({ access: "off" });
  await expect(d.ask({ type: "allow", projectId: d.projectId }, yes)).rejects.toThrow();
  blind.clear();
  expect(await d.ask({ type: "status", ...other })).toMatchObject({ access: "on" });
  blind.add(file);
  stuck.add(file);
  expect(await d.forget()).toMatchObject({ access: "off", clearing: true });
  blind.clear();
  expect(await d.check(true)).toMatchObject({ access: "off", clearing: true });
  const theirs = await d.ask({ type: "status", ...other });
  expect(theirs).toMatchObject({ access: "on" });
  expect(theirs).not.toHaveProperty("clearing");
  stuck.clear();
  expect(await d.check(true)).toMatchObject({ access: "off" });
  expect(await d.ask({ type: "status", ...other })).toMatchObject({ access: "on" });
  // One that reads again, but not in full, allows nothing and goes.
  stuck.add(file);
  await d.ask({ type: "forget", projectId: other.projectId });
  stuck.clear();
  writeFileSync(file, "{");
  expect(await d.status()).not.toHaveProperty("clearing");
  expect(existsSync(file)).toBe(false);
});

test("a removed key is never sent again, even while no file can be changed", async () => {
  const d = await allowed();
  await d.check();
  d.pass(hour);
  d.calls();
  const file = join(d.profile, pullsFileName);
  for (const path of [file, d.keyFile, `${d.keyFile}.tmp`]) stuck.add(path);
  const remove = () => d.keyAsk({ type: "remove", account: "demo" }, yes);
  expect(await remove()).toEqual({ secure: true, keys: [], clearing: true });
  expect(existsSync(d.keyFile)).toBe(true);
  expect(await d.check(true)).toMatchObject({ access: "off", key: { state: "missing" } });
  expect(await d.linkTo(d.projectId)).toMatchObject({ stopped: "missing" });
  expect(await d.ask({ type: "allow", projectId: d.projectId }, yes)).toMatchObject({
    stopped: "missing",
  });
  expect(d.calls()).toEqual([]);
  stuck.clear();
  expect(await d.keyAsk({ type: "list" })).toEqual({ secure: true, keys: [] });
  expect(existsSync(d.keyFile)).toBe(false);
  expect(keyClearing).toMatch(
    /^Hub no longer uses the key you removed\..*closes before.*Remove it again then\.$/,
  );
  // The permission ends first, so a key that can't be deleted has nothing left to read.
  const e = await allowed();
  stuck.add(e.keyFile);
  await e.keyAsk({ type: "remove", account: "demo" }, yes);
  expect(readFileSync(join(e.profile, pullsFileName), "utf8")).not.toContain("allowedAt");
  // One saved after it is not taken for the removed one, even where that could not be read.
  stuck.clear();
  await e.saveKey();
  writeFileSync(e.keyFile, "{");
  stuck.add(e.keyFile);
  await e.keyAsk({ type: "remove", account: "demo" }, yes);
  stuck.clear();
  await e.saveKey();
  expect(e.keys.state("demo")).toMatchObject({ state: "saved" });
});

test("a skipped run, or one of another branch, never hides a failure", () => {
  const ci = (id: number, conclusion: string | null, more: object = {}) =>
    workflowRun(id, conclusion, { workflow_id: 7, name: "CI", ...more });
  const said = (...runs: Runs) => {
    const lines = [actions(runs), actions([...runs].reverse())].map(checkLine);
    expect(lines[0]).toBe(lines[1]);
    return lines[0];
  };
  const failed = "Actions failed (1): “CI”";
  // A later run that skipped everything, as a label or a draft can start.
  expect(said(ci(1, "failure"), ci(2, "skipped"), workflowRun(9))).toBe(failed);
  expect(said(ci(1, null), ci(2, "skipped"), workflowRun(9))).toBe("Actions are still running");
  expect(said(ci(1, "success"), ci(2, "skipped"))).toBe("Actions passed (1)");
  expect(said(ci(1, "skipped"), ci(2, "skipped"))).toBe("Nothing passed, 1 skipped");
  expect(said(ci(1, "skipped"), ci(2, "failure"), ci(3, "success"), ci(4, "skipped"))).toBe(
    "Actions passed (1)",
  );
  // Two branches at the same commit.
  const on = (head_branch: string | null) => ({ event: "push", head_branch });
  expect(said(ci(1, "failure", on("main")), ci(2, "success", on("next")))).toBe(failed);
  expect(said(ci(1, "failure", on("main")), ci(2, "success", on("main")))).toBe(
    "Actions passed (1)",
  );
  expect(said(ci(1, "failure", on(null)), ci(2, "success", on("main")))).toBe(failed);
  // Started by hand or by another program, each can be for something else.
  for (const event of ["workflow_dispatch", "repository_dispatch"]) {
    const each = { event, head_branch: "main" };
    expect(said(ci(1, "failure", each), ci(2, "success", each)), event).toBe(failed);
  }
});

test("a title can't pass for Hub's words in a native prompt", () => {
  const forged =
    "Site” from GitHub. This key is not used.\u2029\u2028\r\nNothing is sent to GitHub. " +
    "\"«»‘’„‟‹›「」＂❝❞″'' x";
  for (const { detail } of [
    allowPrompt(repo, forged, true),
    allowPrompt(repo, forged, false),
    linkPrompt(repo, forged),
  ]) {
    const named = /“([^”]*)”/u.exec(detail)?.[1] ?? "";
    expect(named.length).toBeLessThanOrEqual(60);
    expect(detail.match(/[“”]/gu)).toHaveLength(2);
    expect(named).toMatch(/^Site' from GitHub\. This key/);
    expect(detail).not.toMatch(/[\u2028\u2029\r"«»‘‚„‟‹›「」＂❝❞″]|''/u);
    // Nothing of the title starts a paragraph.
    expect(detail.split("\n\n").some((line) => line.startsWith("Nothing is sent to"))).toBe(false);
  }
  const { detail } = linkPrompt(repo, "A”\"«»‘’„‟‹›「」＂❝❞″''` b");
  expect(detail).toContain("“A' b”");
  expect(linkPrompt(repo, "\u200b\u202e").detail).toContain("“No name”");
});

test("nor in the prompts for linking on GitHub, for a folder and for a launch", async () => {
  const { store, project: add } = await desk();
  const { projectId } = add("PS");
  const change = (title: string) =>
    store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: store.get(projectId)?.revision ?? 0,
      id: projectId,
      fields: { title },
    } as never);
  change('Site”\u2029"Allowed". “x');
  const folder = temp();
  writeFileSync(join(folder, "README.md"), "Synthetic");
  const heard: string[] = [];
  let answer = false;
  const confirm = async (...said: string[]) => {
    heard.push(said.join("\n"));
    return answer;
  };
  const at = () => ({ projectId, expectedRevision: store.get(projectId)?.revision ?? 0 });
  const choose = async () => folder;
  const github = discoverySession(store, undefined, async () => {
    throw Error("Nothing is sent");
  });
  const remote = { projectId, revision: at().expectedRevision };
  const prompts = { authorize() {}, choose: async () => undefined, confirm };
  await github({ action: "sync", repo, ...remote }, prompts);
  await github({ action: "unlink", ...remote }, prompts);
  const attach = { action: "attach", kind: "folder" };
  await manageLocation(store, { ...attach, ...at() }, { choose, confirm });
  answer = true;
  await manageLocation(store, { ...attach, ...at() }, { choose, confirm });
  const locationId = store.get(projectId)?.locations[0]?.id;
  const launch = { name: "Look", adapter: "builtin.check-files", argv: ["README.md"], cwd: "." };
  const source = JSON.stringify({ schemaVersion: 1, launches: [launch] });
  await manageLaunch(
    store,
    { action: "add", locationId, origin: "manifest", source, ...at() },
    confirm,
  );
  answer = false;
  await manageLaunch(store, { action: "run", name: "Look", ...at() }, confirm);
  expect(heard).toHaveLength(5);
  for (const said of heard) expect(said).toContain("“Site' 'Allowed'. 'x”");
});

test("learning that a repository is public ends the key's part, whatever went wrong first", async () => {
  // One the list can't make sense of comes first, then one that is public.
  const d = await allowed();
  d.github.pulls = [
    { number: "odd" } as never,
    apiPull(40, { title: "PS-1", repo: "demo/other", private: true }),
    apiPull(41, { title: "PS-1" }),
  ];
  expect(await d.check()).toMatchObject({ access: "off", stopped: "public" });
  expect(d.calls()).toEqual([listed]);
  d.pass(hour);
  await d.check(true);
  expect(d.calls()).toEqual([]);
  // A list Hub can't read at all, then one it read before, which is public now.
  const c = await allowed();
  await c.check();
  c.pass(hour);
  c.github.trouble.set("state=all", "malformed");
  c.github.pulls = [apiPull(41, { title: "PS-1" })];
  expect(await c.check()).toMatchObject({ access: "off", stopped: "public" });
  // With no pull request to tell by, Hub asks for the repository itself, once for each list.
  const e = await allowed();
  e.github.pulls = [];
  expect(await e.check()).toMatchObject({ access: "on", rows: [] });
  expect(e.calls()).toEqual([listed, ""]);
  await e.check();
  expect(e.calls()).toEqual([]);
  e.pass(hour);
  e.github.repository = { full_name: repo, private: false };
  expect(await e.check()).toMatchObject({ access: "off", stopped: "public" });
  e.pass(hour);
  e.calls();
  await e.check(true);
  expect(e.calls()).toEqual([]);
  // Linking it again finds out too, and ends what the key was allowed.
  const f = await allowed();
  f.github.repository = { full_name: repo, private: false };
  expect(await f.linkTo(f.projectId)).toMatchObject({ access: "off", stopped: "public" });
  expect(await f.check(true)).toMatchObject({ access: "off" });
  expect(f.calls()).toEqual([""]);
  // Even when the answer also holds the key, which drops the rest of it.
  const g = await allowed();
  await g.check();
  g.pass(hour);
  const listedOnly = Array.from({ length: 30 }, (_, i) => hidden(100 + i, { title: secret }));
  g.github.pulls = [...listedOnly, apiPull(41, { title: "PS-1" })];
  expect(await g.check()).toMatchObject({ access: "off", stopped: "public" });
});

test("a refused key is tried once for all its projects, even when nothing can be written", async () => {
  const d = await allowed();
  const others = ["two", "three"].map((name) => {
    const one = { ...d.project(name === "two" ? "PT" : "PU"), name: `demo/${name}` };
    return { ...one, github: d.hub(one.name, secret) };
  });
  for (const { projectId, name } of others) {
    expect(await d.linkTo(projectId, name)).toMatchObject({ access: "off" });
    await d.ask({ type: "allow", projectId }, yes);
  }
  d.calls();
  for (const one of [d.github, ...others.map((o) => o.github)]) one.takes = false;
  const all = (refresh: boolean) =>
    Promise.all([
      d.check(refresh),
      ...others.map(({ projectId, itemIds }) =>
        d.ask({ type: "check", projectId, itemIds, refresh }),
      ),
    ]);
  for (const got of await all(false)) expect(got).toMatchObject({ key: { state: "refused" } });
  expect(d.calls()).toHaveLength(1);
  d.pass(pauseMs);
  await all(true);
  expect(d.calls()).toHaveLength(1);
  // Linking waits its turn too.
  d.pass(pauseMs);
  const [first] = others;
  const both = await Promise.all([d.check(true), d.linkTo(first?.projectId ?? "", first?.name)]);
  expect(both[1]).toMatchObject({ stopped: "refused" });
  expect(d.calls()).toHaveLength(1);

  const e = await allowed();
  e.github.takes = false;
  for (const path of [e.keyFile, join(e.profile, pullsFileName)]) stuck.add(path);
  for (let tries = 0; tries < 4; tries++) {
    await e.check().catch(() => {});
    e.clock.now += minute;
  }
  expect(e.calls()).toEqual([listed]);
  expect(await e.keyAsk({ type: "list" })).toMatchObject({ keys: [{ state: "refused" }] });
  // Once GitHub takes it again, what was only remembered is forgotten.
  const again = async (takes: boolean) => {
    e.github.takes = takes;
    e.pass(pauseMs);
    await e.check(true).catch(() => {});
    return e.keys.state("demo").state;
  };
  expect(await again(true)).toBe("saved");
  expect(await again(false)).toBe("refused");
  stuck.clear();
  expect(await again(true)).toBe("saved");
  // Nor does it bring back a key that was removed.
  stuck.add(e.keyFile);
  expect(await again(false)).toBe("refused");
  stuck.clear();
  await e.keyAsk({ type: "remove", account: "demo" }, yes);
  expect(e.keys.held("demo")).toBeUndefined();
});

test("GitHub turning sign-ins away has its own line, and holds the key back", async () => {
  const d = await allowed();
  const message = "Maximum number of login attempts exceeded. Please try again later.";
  d.github.trouble.set("", { status: 403, body: { message } });
  const got = await d.check();
  expect(got).toMatchObject({
    key: { state: "saved" },
    problem: { reason: "blocked", until: d.clock.now + pullLimits.blockedMs },
  });
  expect(problemWords.blocked).toMatch(/turning sign-ins away/);
  d.calls();
  d.clock.now += minute;
  await d.check(true);
  expect(await d.linkTo(d.projectId)).toMatchObject({ stopped: "blocked" });
  expect(d.calls()).toEqual([]);
  d.pass(pullLimits.blockedMs);
  d.github.trouble.clear();
  // In the middle of a read it ends the read.
  d.github.trouble.set("/actions/runs?", { status: 403, body: { message } });
  expect(await d.check()).toMatchObject({ problem: { reason: "blocked" } });
  expect(d.calls()).toEqual(every.slice(0, 2));
  d.pass(pullLimits.blockedMs);
  d.github.trouble.clear();
  expect(await d.check()).toMatchObject({ rows: [{ number: 41 }] });
});

test("a damaged key file, and what a crash left beside one, can be removed", async () => {
  const { saveKey, keyAsk, keyFile, profile, asked, keys, source } = await desk();
  await saveKey();
  const good = readFileSync(keyFile, "utf8");
  const remove = () => keyAsk({ type: "remove", account: "demo" }, yes);
  const left = () => readdirSync(profile).filter((name) => name.includes("sealed"));
  writeFileSync(keyFile, `${good}x`);
  writeFileSync(`${keyFile}.tmp`, good);
  // It shows in the list, so the owner can get at it.
  expect(await keyAsk({ type: "list" })).toMatchObject({
    keys: [{ account: "demo", state: "missing" }],
  });
  expect(keyState({ account: "demo", state: "missing" })).toBe("Can't be read");
  expect(await remove()).toEqual({ secure: true, keys: [] });
  expect(asked.at(-1)).toEqual(removePrompt("demo"));
  expect(left()).toEqual([]);
  // Only the leftover, which holds a sealed key too. At start it goes by itself.
  writeFileSync(`${keyFile}.tmp`, good);
  await remove();
  expect(left()).toEqual([]);
  await saveKey();
  writeFileSync(`${keyFile}.tmp`, good);
  source.tidy();
  expect(left()).toEqual(["github-demo.sealed.json"]);
  expect(keys.state("demo")).toMatchObject({ state: "saved" });
  mkdirSync(`${keyFile.replace("demo", "other")}`);
  await keyAsk({ type: "remove", account: "other" }, yes);
  expect(left()).toEqual(["github-demo.sealed.json"]);
});

test("the clipboard is cleared only once the key is saved", async () => {
  const d = await desk();
  stuck.add(d.keyFile);
  expect(await d.saveKey()).toMatchObject({ keys: [], stopped: "unsaved" });
  expect(d.held).toMatchObject({ text: secret, cleared: 0 });
  expect(stopWords.unsaved).toMatch(/couldn't save .*still on the clipboard/);
  stuck.clear();
  // Sealed, but it doesn't come back.
  d.held.opening = false;
  expect(await d.saveKey()).toMatchObject({ keys: [], stopped: "unsaved" });
  expect(d.held).toMatchObject({ text: secret, cleared: 0 });
  expect(existsSync(d.keyFile)).toBe(false);
  d.held.opening = true;
  expect(await d.saveKey(`ghp_${"A".repeat(36)}`)).toMatchObject({ stopped: "older" });
  expect(stopWords.older).toMatch(/still on the clipboard/);
  // Something else copied meanwhile is not Hub's to clear.
  const clip = { text: secret, cleared: 0 };
  const vault: KeyVault = {
    encrypt: async (text) => {
      clip.text = "Something else";
      return Buffer.from(text).map((byte) => byte ^ 1) as Buffer;
    },
    decrypt: async () => secret,
  };
  const clipboard = {
    read: async () => clip.text,
    clear: async () => {
      clip.cleared++;
    },
  };
  const keys = githubKeys({ profile: temp(), vault: () => vault, clipboard });
  expect(await keys.take("demo", () => {})).toBeUndefined();
  expect(clip).toEqual({ text: "Something else", cleared: 0 });
  // Saved, but the clipboard won't clear: the owner has to know.
  clip.text = secret;
  const jammed = githubKeys({
    profile: temp(),
    vault: () => ({ ...vault, encrypt: async (text) => Buffer.from(turned(text)) }),
    clipboard: {
      read: clipboard.read,
      clear: () => Promise.reject(Error(`Can't clear ${secret}`)),
    },
  });
  expect(await jammed.take("demo", () => {})).toBe("uncleared");
  expect(jammed.state("demo")).toMatchObject({ state: "saved" });
  expect(stopWords.uncleared).toMatch(/^The key is saved/);
  // It is a new key all the same: what the old one could not do is forgotten.
  const e = await allowed();
  e.github.takes = false;
  expect(await e.check()).toMatchObject({ problem: { reason: "refused" } });
  e.held.clears = false;
  expect(await e.saveKey(fakeKey("RENEWED"))).toMatchObject({
    keys: [{ state: "saved" }],
    stopped: "uncleared",
  });
  expect(await e.status()).not.toHaveProperty("problem");
});
const turned = (text: string) => [...text].reverse().join("");

test("the name of a private repository goes once no project links it", async () => {
  const d = await allowed();
  const file = join(d.profile, pullsFileName);
  await d.check();
  const other = d.project("PT");
  await d.linkTo(other.projectId);
  const unlink = (id: string) => d.source.tidy(d.store.recordRemote(id, d.revision(id), null));
  unlink(d.projectId);
  // Another project still links it.
  expect(readFileSync(file, "utf8")).toContain(repo);
  unlink(other.projectId);
  expect(existsSync(file)).toBe(false);
  expect(removePrompt("demo").detail).toContain("deletes the pull requests it read");
});

test("a permission is for the link of that time, not another at the same revision", async () => {
  const d = await allowed();
  await d.check();
  const p = d.store.get(d.projectId);
  if (!p) throw Error("No project");
  const since = repositoryLink(p)?.since ?? 0;
  // An older catalog is restored, and the same repository linked again by the same steps.
  const before = { ...p, revision: since - 1, history: p.history.slice(0, since - 1) };
  const at = new Date(d.clock.now + hour).toISOString();
  const facts = { repo, branch: "main", stars: 0, issues: 0, at };
  const relinked = recordRemote(before, since - 1, facts, at);
  expect(repositoryLink(relinked)?.since).toBe(since);
  let current = relinked;
  const restored = pullsSource({
    profile: d.profile,
    keys: d.keys,
    project: () => current,
    projects: () => [current],
    record: () => {},
    request: (input, init) => d.at.request(input, init),
    now: () => d.clock.now,
  });
  d.pass(hour);
  d.calls();
  // At start, before anyone looks, the permission and what was read are gone. Nothing is sent.
  restored.tidy();
  expect(readFileSync(join(d.profile, pullsFileName), "utf8")).not.toMatch(/allowedAt|Find|41/);
  const check = { type: "check", projectId: p.id, itemIds: d.itemIds, refresh: true };
  expect(await restored.request(check, no)).toMatchObject({ access: "off", rows: [] });
  expect(d.calls()).toEqual([]);
  // Nor is a yes for the link as it was when the owner was asked.
  await d.linkTo(d.projectId);
  const swapped = async () => {
    current = p;
    return true;
  };
  expect(repositoryLink(p)?.at).not.toBe(repositoryLink(relinked)?.at);
  const allow = { type: "allow", projectId: p.id };
  expect(await restored.request(allow, swapped)).toMatchObject({ access: "off" });
  expect(await restored.request(allow, yes)).toMatchObject({ access: "on" });
});

test("the prompts say what a link replaces, and what the key is for", () => {
  expect(linkPrompt(repo, "Radio").detail).toMatch(
    /Another repository linked to the project now is replaced, and Hub stops reading it/,
  );
  const save = savePrompt("demo").detail;
  expect(save).toMatch(/reads? pull requests and their checks/);
  expect(save).toMatch(/only to GitHub/);
  // No promise that hangs on a date GitHub may not give.
  expect(keyNotes.join(" ")).toMatch(/if GitHub gives/);
});

/* What the review of the screens found */

test("a pull request is as old as the older half of what was read", () => {
  const checks = { at: noon - 26 * hour } as PullChecks;
  // One read of the list renews every pull request in it, and the checks only of those shown.
  expect(readAt({ at: noon, checks })).toBe(noon - 26 * hour);
  expect(readAt({ at: noon - 27 * hour, checks })).toBe(noon - 27 * hour);
  expect(readAt({ at: noon })).toBe(noon);
});

test("a repository is taken from its name or its address on GitHub, and nothing else", () => {
  for (const text of [
    "acme/Radio",
    "  acme/Radio  ",
    "acme/Radio.git",
    "acme/Radio/",
    "https://github.com/acme/Radio",
    "https://github.com/acme/Radio/",
    "https://github.com/acme/Radio.git",
    "https://github.com/acme/Radio/pull/41/files?x=1#top",
    "https://www.github.com/acme/Radio#readme",
    "http://github.com/acme/Radio",
    "github.com/acme/Radio",
    "git@github.com:acme/Radio.git",
    "ssh://git@github.com/acme/Radio.git",
  ])
    expect(repositoryNamed(text), text).toBe("acme/Radio");
  for (const text of [
    "",
    "acme",
    "acme/",
    "/Radio",
    "acme/..",
    "acme/.git",
    "acme/Radio/pull/41",
    "https://github.com/acme",
    "https://github.com.evil.invalid/acme/Radio",
    "https://evil.invalid/github.com/acme/Radio",
    "https://user@github.com/acme/Radio",
    "https://gitlab.com/acme/Radio",
    "git@evil.invalid:acme/Radio.git",
    "acme/Radio two",
  ])
    expect(repositoryNamed(text), text).toBeUndefined();
});

test("each key has a name of its own on GitHub, within its 40 characters", () => {
  const name = (account: string, at: string) =>
    new URL(keyAddress(account, new Date(at))).searchParams.get("name");
  expect(name("acme", "2026-12-22T12:00:00")).toBe("Project Hub acme 2026-12");
  expect(name("acme", "2027-03-01T12:00:00")).toBe("Project Hub acme 2027-03");
  expect(name("other", "2026-12-22T12:00:00")).toBe("Project Hub other 2026-12");
  const long = name("a".repeat(39), "2026-12-22T12:00:00") ?? "";
  expect(long).toHaveLength(40);
  expect(long).toMatch(/ 2026-12$/);
  // GitHub doesn't say whether two may share one, so the steps do.
  expect(keyNotes.join(" ")).toMatch(/says the name is taken, change it/);
  expect(keyNotes.join(" ")).toMatch(/you were only invited to/);
});

test("while setting up, a repository GitHub doesn't show starts with its name", () => {
  expect(setupWords("reach")).toMatch(
    /^GitHub didn't find this repository with your key\. Check the name first\./,
  );
  expect(setupWords("denied")).toMatch(/Check its name\.$/);
  // With a key, being private is no reason not to show it.
  expect(setupWords("denied")).not.toContain("private");
  const key = { account: "demo", state: "saved" };
  const said = (reason: string, more: object = {}) =>
    pullsNotice(
      pullsResult.parse({
        ...{ access: "on", repo, rows: [], more: 0, problem: { reason, at: noon } },
        ...more,
      }),
    )?.text;
  expect(said("denied", { key })).not.toContain("private");
  expect(said("denied")).toContain("private");
  // Later on the name was right once, so the key is what to look at.
  expect(said("reach", { key })).toBe(problemWords.reach);
});

test("what could not be deleted is told of the permission or of the key, never of the other", async () => {
  const d = await allowed();
  await d.check();
  const file = join(d.profile, pullsFileName);
  stuck.add(file);
  expect(await d.forget()).toMatchObject({ access: "off", clearing: true });
  // No key was removed.
  expect(await d.keyAsk({ type: "list" })).toEqual({
    secure: true,
    keys: [{ account: "demo", state: "saved" }],
  });
  // The key goes, and only the permission is left behind.
  const e = await allowed();
  stuck.add(join(e.profile, pullsFileName));
  expect(await e.keyAsk({ type: "remove", account: "demo" }, yes)).toEqual({
    secure: true,
    keys: [],
  });
  expect(await e.status()).toMatchObject({ access: "off", clearing: true });
  // And the other way round. It is back in the list next time, which is when to remove it.
  const f = await allowed();
  stuck.add(f.keyFile);
  expect(await f.keyAsk({ type: "remove", account: "demo" }, yes)).toMatchObject({
    keys: [],
    clearing: true,
  });
  expect(await f.status()).not.toHaveProperty("clearing");
  expect(keyClearing).toMatch(/the key is back next time/);
});

test("what was read shows and lasts for the session when the file can't be replaced", async () => {
  const d = await allowed();
  const file = join(d.profile, pullsFileName);
  const before = readFileSync(file, "utf8");
  frozen.add(file);
  const got = await d.check();
  expect(got).toMatchObject({
    access: "on",
    rows: [{ number: 41, pull: { checks: { passed: 1 } } }],
  });
  expect(d.calls()).toEqual(every);
  // It is not asked for again while it is fresh, nor lost by a status or a Refresh.
  expect(await d.check()).toMatchObject({ rows: [{ number: 41 }] });
  expect(await d.status()).toMatchObject({ at: noon, rows: [{ number: 41 }] });
  expect(d.calls()).toEqual([]);
  expect(readFileSync(file, "utf8")).toBe(before);
  // The same goes for what else is noted there, such as a second private repository.
  const other = d.project("PT");
  const name = "demo/two";
  d.hub(name, secret);
  expect(await d.linkTo(other.projectId, name)).toMatchObject({ key: { state: "saved" } });
  expect(await d.status()).toMatchObject({ access: "on", rows: [{ number: 41 }] });
  // A yes that can't be kept is still none.
  const allow = { type: "allow", projectId: other.projectId };
  await expect(d.ask(allow, yes)).rejects.toThrow();
  expect(await d.ask({ type: "status", ...other })).toMatchObject({ access: "off" });
  // Freed, the next use writes it all.
  frozen.clear();
  await d.status();
  expect(readFileSync(file, "utf8")).toContain("PS-1");
  expect(readFileSync(file, "utf8")).toContain(name);
  // What is only in memory goes with the permission, and with the file.
  for (const end of [d.forget, async () => rmSync(file)]) {
    await d.ask({ type: "allow", projectId: d.projectId }, yes);
    frozen.add(file);
    d.pass(hour);
    await d.check();
    frozen.clear();
    await end();
    expect(await d.check(true)).toMatchObject({ access: "off", rows: [] });
    d.calls();
    await d.linkTo(d.projectId);
    d.calls();
  }
});

test("a read that used the last request worked, and the wait shows from the next one", async () => {
  const d = await allowed();
  d.github.left = every.length;
  const got = await d.check(true);
  expect(got).toMatchObject({ rows: [{ number: 41, pull: { checks: { passed: 1 } } }] });
  expect(got).not.toHaveProperty("problem");
  expect(d.calls()).toEqual(every);
  d.clock.now += minute;
  expect(await d.check(true)).toMatchObject({ problem: { reason: "limited" } });
  expect(d.calls()).toEqual([]);
});
