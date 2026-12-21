import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, expect, test, vi } from "vitest";
import { type Project, project } from "../packages/contracts";
import {
  type PullChecks,
  pullChecks,
  pullLimits,
  pullRow,
  pullsFile,
  pullsRequest,
  pullsResult,
  type SavedPull,
  type SavedPulls,
  savedPull,
} from "../packages/contracts/pulls";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { recordRemote } from "../packages/core/discovery";
import {
  checkLine,
  checkVerdict,
  checkWords,
  itemNamer,
  linkedRepo,
  plainLine,
  problemWords,
  pullAddress,
  pullLinks,
  pullRows,
  readChecks,
  readPull,
} from "../packages/core/pulls";
import { agentMayClose } from "../packages/core/requests";
import { applyWork, workspace } from "../packages/core/work";
import { metadata } from "../packages/platform/github";
import { type PullsOptions, readPulls } from "../packages/platform/pulls";
import { apiPull, fakeGitHub, run, shaOf } from "./fixtures/github";

/* B67: synthetic projects and a fake GitHub. Nothing here reaches the network: a call to the real
   fetch fails its test. */
beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw Error("A test reached for the network");
  });
});

const noon = Date.parse("2026-12-21T12:00:00Z");
const minute = 60_000;
const hour = 60 * minute;
const repo = "demo/sample";
type As = { client: string; agent?: string };
const owner: As = { client: "owner" };
const asBuilder: As = { client: "g/one", agent: "Builder" };
const asCoordinator: As = { client: "c/one", agent: "Coordinator" };
const issue = (title: string, more: object = {}) =>
  ({ type: "create", fields: { kind: "Issue", title, ...more } }) as WorkInput;

/** A project with key PS, linked to demo/sample, on a clock the test moves. */
function bench(link: string | null = repo) {
  const fields = { title: "Presets", key: "PS" };
  const start = project.parse({
    ...fields,
    id: crypto.randomUUID(),
    revision: 1,
    history: [
      {
        before: null,
        after: fields,
        revision: 1,
        actor: "Owner",
        at: new Date(noon).toISOString(),
      },
    ],
  });
  const state = { p: start, now: noon };
  const relink = (name: string | null) => {
    const at = new Date(state.now).toISOString();
    const remote = name ? { repo: name, branch: "main", stars: 0, issues: 0, at } : null;
    state.p = recordRemote(state.p, state.p.revision, remote, at);
  };
  if (link) relink(link);
  const act = (action: WorkInput, as: As = owner) => {
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: state.p.revision,
      action,
    });
    state.p = applyWork(state.p, cmd, as.client, new Date(state.now), as.agent);
    return cmd.requestId;
  };
  /** Files an issue and gives its ID. Its key is PS and its place in line. */
  const file = (title = "Find items", more: object = {}, as: As = owner) => {
    const before = new Set(workspace(state.p).items.keys());
    act(issue(title, more), as);
    return [...workspace(state.p).items.keys()].find((id) => !before.has(id)) as string;
  };
  const claim = (id: string, as: As = asBuilder) =>
    act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
  /** An agent claims the item and sends it to review with this evidence. */
  const deliver = (id: string, evidence: string, more: object = {}, as: As = asBuilder) => {
    claim(id, as);
    act(
      { type: "review", id, note: "Done", release: true, verify: { evidence }, ...more } as never,
      as,
    );
  };
  return { state, act, file, claim, deliver, relink };
}
const link = (number: number, name = repo) => `https://github.com/${name}/pull/${number}`;

/** A bench with a fake GitHub, and a read that keeps what the last one gave. */
function reading(name = repo) {
  const b = bench(name);
  const hub = fakeGitHub(name);
  hub.resetsAt = noon + hour;
  let saved: SavedPulls | undefined;
  const read = async (
    itemIds: string[],
    more: { refresh?: boolean; options?: PullsOptions } = {},
  ) => {
    hub.calls.length = 0;
    const got = await readPulls(
      { project: b.state.p, itemIds, saved, ...(more.refresh ? { refresh: true } : {}) },
      { request: hub.request, now: () => b.state.now, ...more.options },
    );
    saved = got.saved;
    return { ...got, ...pullRows(b.state.p, itemIds, saved), calls: [...hub.calls] };
  };
  return { ...b, hub, read };
}
const listed = "/pulls?state=all&sort=updated&direction=desc&per_page=30";
const checksOf = (sha: string) => [
  `/commits/${sha}/check-runs?per_page=100`,
  `/commits/${sha}/status?per_page=100`,
];

/* Links agents write */

test("a link gives a number only when it names the linked repository in full", () => {
  const numbers = (text: string) => pullLinks(text, repo).numbers;
  for (const text of [
    link(41),
    `Evidence: ${link(41)}.`,
    `[the pull request](${link(41)})`,
    `<${link(41)}>, merged`,
    `**${link(41)}**`,
    `${link(41)}/files`,
    `${link(41)}#issuecomment-9`,
    `PR:${link(41)}`,
    `PR=${link(41)}`,
    `Built (pull-request=${link(41)})`,
    `${link(41)}:done`,
    `${link(41)}, then the notes`,
    // GitHub's names ignore case, and the number is all that is taken.
    link(41, "Demo/Sample"),
  ])
    expect(numbers(text), text).toEqual([41]);
  expect(numbers(`${link(41)},${link(42)}`)).toEqual([41, 42]);
  for (const text of [
    "https://github.com.evil.invalid/demo/sample/pull/41",
    "https://github.com@evil.invalid/demo/sample/pull/41",
    "https://evil.invalid/https://github.com/demo/sample/pull/41",
    "https://evil.invalid/?to=https://github.com/demo/sample/pull/41",
    "https://evil.invalid/?a=b&to=https://github.com/demo/sample/pull/41",
    "https://evil.invalid/to=https://github.com/demo/sample/pull/41",
    "?to=https://github.com/demo/sample/pull/41",
    "=https://github.com/demo/sample/pull/41",
    "https://xn--gthub-n4a.com/demo/sample/pull/41",
    "https://gıthub.com/demo/sample/pull/41",
    "https://www.github.com/demo/sample/pull/41",
    "http://github.com/demo/sample/pull/41",
    "https://api.github.com/repos/demo/sample/pulls/41",
    "https://github.com/demo/sample/issues/41",
    "https://github.com/demo/sample/pull/",
    "https://github.com/demo/sample/pull/0",
    "https://github.com/demo/sample/pull/041",
    "https://github.com/demo/sample/pull/-41",
    "https://github.com/demo/sample/pull/41x",
    "https://github.com/demo/sample/pull/41%2F..%2F42",
    "https://github.com/demo/sample/pull/4.1",
    "https://github.com/demo/sample/pull/41,000",
    "https://github.com/demo/sample/pull/41:42",
    "https://github.com/demo/sample/pull/41_2",
    "https://github.com/demo/sample/pull/41__2",
    "https://github.com/demo/sample/pull/41\u200b2",
    "https://github.com/demo/sample/pull/41\u28002",
    "https://github.com/demo/sample/pull/1234567890",
    "https://github.com/demo/sample/../other/pull/41",
    "https://github.com/demo/ſample/pull/41",
    "demo/sample#41",
    "pull request 41",
  ])
    expect(numbers(text), text).toEqual([]);
});

test("a link to another repository is noticed, and gives no number", () => {
  expect(pullLinks(link(7, "demo/sample2"), repo)).toEqual({ numbers: [], elsewhere: true });
  expect(pullLinks(link(7, "other/sample"), repo)).toEqual({ numbers: [], elsewhere: true });
  expect(pullLinks(`${link(41)} and ${link(7, "other/tool")}`, repo)).toEqual({
    numbers: [41],
    elsewhere: true,
  });
  // With no repository linked, any link is elsewhere.
  expect(pullLinks(link(41), undefined)).toEqual({ numbers: [], elsewhere: true });
  expect(pullLinks("No links here", repo)).toEqual({ numbers: [], elsewhere: false });
  const many = Array.from({ length: 40 }, (_, i) => link(i + 1)).join(" ");
  expect(pullLinks(many, repo).numbers).toHaveLength(pullLimits.links);
});

/* What a pull request names */

test("a key matches as a whole token in a title, branch or description", () => {
  const { state, act, file } = bench();
  const ids = Array.from({ length: 12 }, (_, i) => file(`Issue ${i + 1}`));
  const names = (more: { title?: string; branch?: string; body?: string }) =>
    itemNamer(state.p)({ title: "", branch: "", body: "", ...more });
  const [one, , , , , , , , , , , twelve] = ids;
  expect(names({ title: "PS-1: find items" })).toEqual([one]);
  expect(names({ title: "Find items (PS-12)." })).toEqual([twelve]);
  expect(names({ branch: "claude/ps-12-find-items" })).toEqual([twelve]);
  expect(names({ branch: "PS_x/ps-1_fix" })).toEqual([one]);
  expect(names({ body: "Closes PS-12\r\nand PS-1, see PS-1" })).toEqual([twelve, one]);
  // Only a branch may write a key in small letters.
  expect(names({ title: "ps-1", body: "ps-1" })).toEqual([]);
  for (const text of [
    "PS-13",
    "PS-120",
    "NPS-1",
    "PS-1.2",
    "PS-1a",
    "UTF-8",
    "ps1",
    "PS-0",
    "éPS-1",
  ])
    expect(names({ title: text, branch: text, body: text }), text).toEqual([]);
  // A title matches as the owner reads it, once hidden characters are gone.
  expect(names({ title: "PS-1\u200b2" })).toEqual([twelve]);
  // The full ID, in any case, and never a part of one.
  expect(names({ body: `Work item ${one}` })).toEqual([one]);
  expect(names({ branch: `claude/${one?.toUpperCase()}` })).toEqual([one]);
  expect(names({ body: `${one}0 ${one?.slice(0, 8)} ${crypto.randomUUID()}` })).toEqual([]);
  act({ type: "comment", id: one as string, note: "x" });
  expect(names({ title: "PS-1" })).toEqual([one]);
});

test("a retired prefix still matches, and at most 20 items count", () => {
  const { state, file } = bench();
  const ids = Array.from({ length: 25 }, (_, i) => file(`Issue ${i + 1}`));
  const last = state.p.history.at(-1);
  const after = { ...last?.after, key: "PRE" };
  state.p = project.parse({
    ...state.p,
    key: "PRE",
    revision: state.p.revision + 1,
    history: [
      ...state.p.history,
      { ...last, work: undefined, before: last?.after, after, revision: state.p.revision + 1 },
    ],
  });
  const names = itemNamer(state.p);
  expect(names({ title: "PS-2 and PRE-3", branch: "pre-4", body: "" })).toEqual(ids.slice(1, 4));
  const all = ids.map((_, i) => `PRE-${i + 1}`).join(" ");
  expect(names({ title: "", branch: "", body: all })).toEqual(ids.slice(0, pullLimits.names));
});

test("a long hostile description is matched quickly", () => {
  const { state, file } = bench();
  const id = file();
  const names = itemNamer(state.p);
  const started = performance.now();
  for (const piece of ["PS-", "A1-1", "0000-", " ", "-", "PS-1.", "https://github.com/"]) {
    const body = piece.repeat(Math.ceil(1_000_000 / piece.length));
    names({ title: "", branch: "", body });
    pullLinks(body, repo);
  }
  expect(names({ title: "", branch: "", body: `${"PS-".repeat(300_000)} PS-1` })).toEqual([id]);
  expect(performance.now() - started).toBeLessThan(3000);
});

/* What GitHub's answers mean */

test("a pull request keeps only plain, short facts, and its description is dropped", () => {
  const { state, file } = bench();
  const id = file();
  const names = itemNamer(state.p);
  const read = (more: Parameters<typeof apiPull>[1]) =>
    readPull(apiPull(41, more), repo, names, noon);
  const plain = read({ title: "Find items", body: `UNIQUE-BODY-TEXT PS-1` });
  expect(plain).toEqual({
    number: 41,
    title: "Find items",
    author: "octo-builder",
    branch: "claude/change-41",
    state: "open",
    sha: shaOf(41),
    items: [id],
    at: noon,
  });
  expect(read({ state: "draft" })).toMatchObject({ state: "draft" });
  expect(read({ state: "merged" })).toMatchObject({
    state: "merged",
    closedAt: Date.parse("2026-12-21T09:00:00Z"),
  });
  expect(read({ state: "closed" })).toMatchObject({ state: "closed" });
  const hostile = read({
    title: `\u202eGood\u2066 <b>x</b>\r\n\u200bnews\u0000\u{E0041}\u3164 ${"y".repeat(400)}`,
    branch: "a\u202eb\ud800",
    author: null,
    body: null,
  }) as SavedPull;
  expect(hostile.title.startsWith("Good <b>x</b> news yyy")).toBe(true);
  expect(hostile.title).toHaveLength(pullLimits.title);
  expect(hostile.title.endsWith("…")).toBe(true);
  expect(hostile).toMatchObject({ branch: "ab" });
  expect(hostile).not.toHaveProperty("author");
  expect(savedPull.safeParse(hostile).success).toBe(true);
  expect(read({ title: "\u200b\u202e" })).toMatchObject({ title: "No title" });
  expect(plainLine("a\u200b \u2028 b", 9)).toBe("a b");
});

test("text that draws nothing, or piles marks on Hub's own, is cut down", () => {
  // A blank braille cell looks like a space and is none.
  expect(plainLine("a\u2800b \u2800", 99)).toBe("ab");
  expect(plainLine("\u2800", 99)).toBe("");
  const marks = "\u0301";
  expect(plainLine(`e${marks.repeat(300)}f${marks}`, 200)).toBe(`e${marks.repeat(4)}f${marks}`);
  // A hidden character does not start a new run, and no mark lands on what stands before the text.
  expect(plainLine(`e${`${marks}\u200b`.repeat(9)}`, 200)).toBe(`e${marks.repeat(4)}`);
  expect(plainLine(` ${marks} ${marks}ok`, 200)).toBe("ok");
  // Words that need several marks on one letter are left alone.
  for (const word of ["Tiê\u0301\u0323ng", "שָׁ֑לוֹם", "क्षि", "ที่"])
    expect(plainLine(word, 99)).toBe(word);
});

test("a result holding hidden text is refused, whoever wrote it", () => {
  const holds = (text: string) => savedPull.safeParse(pull(41, { title: text })).success;
  expect(holds("Find 漢字 — “items” 😀")).toBe(true);
  for (const bad of [
    "a\nb",
    "a\u202eb",
    "a\u2028b",
    "a\u2029b",
    "\u3164",
    "a\u2800b",
    "a\u034fb",
    "a\ud800b",
    "a\u{E0002}b",
  ])
    expect(holds(bad), JSON.stringify(bad)).toBe(false);
});

test("a pull request of another or a private repository is refused, and an odd one is not read", () => {
  const names = itemNamer(bench().state.p);
  const read = (data: unknown) => readPull(data, repo, names, noon);
  expect(read(apiPull(1, { repo: "other/sample" }))).toBe("denied");
  expect(read(apiPull(1, { private: true }))).toBe("denied");
  const good = apiPull(1);
  for (const odd of [
    null,
    [],
    { ...good, number: -1 },
    { ...good, number: "1" },
    { ...good, state: "vanished" },
    { ...good, head: { ...good.head, sha: `${shaOf(1).slice(0, 38)}/x` } },
    { ...good, base: { ...good.base, repo: null } },
  ])
    expect(read(odd)).toBeUndefined();
});

test("a fork naming a key matches nothing, nor does one whose repository is gone", () => {
  const { state, file } = bench();
  const id = file();
  const names = itemNamer(state.p);
  for (const from of ["stranger/sample", null])
    expect(
      readPull(apiPull(9, { from, title: "PS-1", branch: "ps-1", body: id }), repo, names, noon),
    ).toMatchObject({ fork: true, items: [] });
});

const sha = shaOf(5);
/** GitHub's overall state for these statuses, as documented. */
const overall = (states: string[]) => {
  if (states.some((state) => state === "failure" || state === "error")) return "failure";
  return states.length && states.every((state) => state === "success") ? "success" : "pending";
};
const summary = (runs: ReturnType<typeof run>[], states: [string, string][] = [], more = {}) =>
  readChecks(
    sha,
    {
      runs: { total_count: runs.length, check_runs: runs.map((r) => ({ ...r, head_sha: sha })) },
      status: {
        sha,
        state: overall(states.map(([, state]) => state)),
        total_count: states.length,
        statuses: states.map(([context, state]) => ({ context, state })),
      },
      ...more,
    },
    noon,
  );
const told = checkLine;

test("the checks read as passed only when every one is read, ended and passed", () => {
  expect(told(summary([run("a"), run("b")]))).toBe("Checks passed (2)");
  expect(told(summary([run("a")], [["ci", "success"]]))).toBe("Checks passed (2)");
  expect(told(summary([run("a"), run("b", "skipped")]))).toBe("Checks passed (1), 1 skipped");
  expect(told(summary([run("a"), run("b", "neutral")]))).toBe("Checks passed (1), 1 neutral");
  expect(told(summary([run("a", "skipped")]))).toBe("No check passed, 1 skipped");
  // GitHub calls a commit with no statuses pending.
  expect(told(summary([]))).toBe("No checks");
  expect(told(undefined)).toBe("Checks not read");
  const good = [run("one"), run("two")];
  for (const [conclusion, how] of [
    ["failure", "failed"],
    ["cancelled", "cancelled"],
    ["timed_out", "timed out"],
    ["action_required", "needs action"],
    ["stale", "stale"],
    ["startup_failure", "failed"],
  ] as const) {
    const checks = summary([...good, run("verify", conclusion)]);
    expect(checkVerdict(checks)).toBe("failed");
    expect(checks).toMatchObject({ passed: 2, failed: 1, failing: [{ name: "verify", how }] });
  }
  expect(told(summary([...good, run("verify (windows-latest)", "failure")]))).toBe(
    "Checks failed (1): “verify (windows-latest)”",
  );
  expect(told(summary([...good, run("verify", "timed_out")]))).toBe(
    "Checks did not pass (1): “verify” timed out",
  );
  for (const status of ["queued", "in_progress", "waiting", "requested", "pending", "expected"])
    expect(told(summary([...good, run("verify", null, status)]))).toBe("Checks still running");
  expect(told(summary(good, [["ci", "pending"]]))).toBe("Checks still running");
  for (const state of ["error", "failure"])
    expect(told(summary(good, [["ci", state]]))).toBe("Checks failed (1): “ci”");
  // GitHub may add words of its own. One Hub does not know is not a pass.
  for (const odd of [
    run("verify", "splendid"),
    run("verify", null),
    run("verify", "success", "paused"),
    run("verify", "success", "success"),
  ])
    expect(told(summary([...good, odd]))).toBe("Some checks not read");
  expect(told(summary(good, [["ci", "excellent"]]))).toBe("Some checks not read");
});

test("a list of checks that is cut off or half read never says passed", () => {
  const runs = { total_count: 101, check_runs: [{ ...run("a"), head_sha: sha }] };
  const status = { sha, state: "pending", total_count: 0, statuses: [] };
  expect(told(readChecks(sha, { runs, status }, noon))).toBe("Some checks not read");
  const whole = { ...runs, total_count: 1 };
  expect(told(readChecks(sha, { runs: whole, status }, noon))).toBe("Checks passed (1)");
  expect(told(readChecks(sha, { runs: whole }, noon))).toBe("Some checks not read");
  expect(told(readChecks(sha, { status }, noon))).toBe("Some checks not read");
  const ci = { ...status, state: "success", statuses: [{ context: "ci", state: "success" }] };
  const over = { ...ci, total_count: 150 };
  expect(told(readChecks(sha, { runs: whole, status: over }, noon))).toBe("Some checks not read");
  // One still running doesn't hide that others were not read.
  const going = { total_count: 101, check_runs: [{ ...run("a", null, "queued"), head_sha: sha }] };
  expect(told(readChecks(sha, { runs: going, status }, noon))).toBe("Some checks not read");
  // Another commit's answer counts as none.
  expect(readChecks(shaOf(6), { runs: whole, status }, noon)).toBeUndefined();
  expect(readChecks(sha, {}, noon)).toBeUndefined();
  expect(readChecks(sha, { runs: "x", status: null }, noon)).toBeUndefined();
  // A failure is told even when the rest was not read.
  const bad = { total_count: 500, check_runs: [{ ...run("a", "failure"), head_sha: sha }] };
  expect(told(readChecks(sha, { runs: bad }, noon))).toBe("Checks failed (1): “a”");
});

test("GitHub's overall state can take a pass away, and never gives one", () => {
  const runs = { total_count: 1, check_runs: [{ ...run("a"), head_sha: sha }] };
  const say = (state: string | undefined, ...states: string[]) => {
    const statuses = states.map((one, i) => ({ context: `ci ${i}`, state: one }));
    const status = { sha, state, total_count: statuses.length, statuses };
    return told(readChecks(sha, { runs, status }, noon));
  };
  expect(say("pending")).toBe("Checks passed (1)");
  expect(say("success", "success")).toBe("Checks passed (2)");
  for (const state of ["failure", "error", "splendid", undefined]) {
    expect(say(state), state).toBe("Some checks not read");
    expect(say(state, "success"), state).toBe("Some checks not read");
  }
  expect(say("pending", "success")).toBe("Some checks not read");
  // What is listed still counts, whatever the overall state says.
  expect(say("success", "failure")).toBe("Checks failed (1): “ci 0”");
  expect(say("success", "pending")).toBe("Checks still running");
});

test("failed checks are named, plain and few, and a check named to mislead stays a name", () => {
  const runs = [
    run("slow", "cancelled"),
    ...Array.from({ length: 8 }, (_, i) => run(`test ${i}`, "failure")),
    run("\u202eChecks passed (9)\n", "failure"),
    run("x".repeat(300), "failure"),
    run("\u200b", "failure"),
  ];
  const checks = summary(runs) as PullChecks;
  expect(pullChecks.parse(checks)).toEqual(checks);
  expect(checks.failed).toBe(12);
  // Those that failed outright come before the cancelled one.
  expect(checks.failing.map((f) => f.name)).toEqual([
    "test 0",
    "test 1",
    "test 2",
    "test 3",
    "test 4",
  ]);
  const odd = summary(runs.slice(-3)) as PullChecks;
  expect(odd.failing.map((f) => f.name)).toEqual([
    "Checks passed (9)",
    `${"x".repeat(99)}…`,
    "No name",
  ]);
  expect(checkWords(odd).text).toBe("Checks failed (3)");
  // The name and Hub's own word for how it ended stay apart, and one line quotes the name.
  const pair = summary([run("verify, cancelled", "failure"), run("verify", "cancelled")]);
  expect(checkWords(pair)).toEqual({
    text: "Checks failed (2)",
    failing: [
      { name: "verify, cancelled", how: "failed" },
      { name: "verify", how: "cancelled" },
    ],
  });
  expect(checkLine(pair)).toBe("Checks failed (2): “verify, cancelled”, “verify” cancelled");
  // So a name can't end its own quote, with any kind of quotation mark.
  const quoted = summary([run('a”, “b" cancelled, «c', "failure")]);
  expect(checkLine(quoted)).toBe("Checks failed (1): “a', 'b' cancelled, 'c”");
  // The same check failing twice, as on a push and a pull request, is named once.
  expect(summary([run("a", "failure"), run("a", "failure")])).toMatchObject({
    failed: 2,
    failing: [{ name: "a" }],
  });
});

/* Which rows show */

const pull = (number: number, more: Partial<SavedPull> = {}): SavedPull => ({
  number,
  title: `Change ${number}`,
  author: "octo-builder",
  branch: `claude/change-${number}`,
  state: "open",
  sha: shaOf(number),
  items: [],
  at: noon,
  ...more,
});
const kept = (pulls: SavedPull[], more: Partial<SavedPulls> = {}): SavedPulls => ({
  repo,
  at: noon,
  pulls,
  missing: [],
  ...more,
});
const numbersOf = ({ rows }: { rows: { number: number }[] }) => rows.map((r) => r.number);

test("linked pull requests come first, then the newest that name the item, three in all", () => {
  const { state, file, deliver } = bench();
  const id = file();
  const other = file("Another");
  deliver(id, `See ${link(41)}`);
  const pulls = [
    ...[38, 44, 45, 46].map((n) => pull(n, { items: [id] })),
    pull(41, { items: [id] }),
    pull(50, { items: [other] }),
    pull(51),
  ];
  const got = pullRows(state.p, [id], kept(pulls));
  expect(numbersOf(got)).toEqual([41, 46, 45]);
  expect(got).toMatchObject({ more: 2, linked: true, elsewhere: false });
  expect(got.rows[0]).toMatchObject({ linked: { by: "Builder" } });
  expect(got.rows[1]).not.toHaveProperty("linked");
  for (const row of got.rows) expect(pullRow.safeParse(row).success).toBe(true);
  // Several items at once, as a requirement will ask for, each pull request once.
  expect(numbersOf(pullRows(state.p, [id, other], kept(pulls)))).toEqual([41, 50, 46]);
  expect(pullRows(state.p, [other], kept(pulls))).toMatchObject({ linked: false, more: 0 });
  expect(pullRows(state.p, [crypto.randomUUID()], kept(pulls)).rows).toEqual([]);
});

test("only the linked repository's saved results show, and unlinking hides them", () => {
  const { state, file, deliver, relink } = bench();
  const id = file();
  deliver(id, link(41));
  const saved = kept([pull(41), pull(42, { items: [id] })]);
  expect(numbersOf(pullRows(state.p, [id], saved))).toEqual([41, 42]);
  relink("demo/other");
  expect(pullRows(state.p, [id], saved)).toMatchObject({
    rows: [],
    linked: false,
    elsewhere: true,
  });
  relink(null);
  expect(linkedRepo(state.p)).toBeUndefined();
  // Hub can't tell which repository is meant, but a check can offer to link one.
  expect(pullRows(state.p, [id], saved)).toMatchObject({
    rows: [],
    linked: true,
    elsewhere: false,
  });
});

test("a linked pull request shows before it is read, and last when GitHub has none", () => {
  const { state, file, deliver } = bench();
  const id = file();
  deliver(id, `${link(41)} ${link(999)}`);
  expect(pullRows(state.p, [id]).rows).toEqual([
    { number: 999, linked: { by: "Builder" } },
    { number: 41, linked: { by: "Builder" } },
  ]);
  const got = pullRows(state.p, [id], kept([pull(7, { items: [id] })], { missing: [999] }));
  expect(numbersOf(got)).toEqual([41, 7, 999]);
  expect(got.rows[2]).toEqual({ number: 999, linked: { by: "Builder" }, missing: true });
});

test("a fork shows only when an agent links it, and is marked", () => {
  const { state, file, deliver } = bench();
  const id = file();
  const saved = kept([pull(9, { fork: true })]);
  expect(pullRows(state.p, [id], saved).rows).toEqual([]);
  deliver(id, link(9));
  expect(pullRows(state.p, [id], saved).rows).toMatchObject([{ number: 9, pull: { fork: true } }]);
  expect(savedPull.safeParse(pull(9, { fork: true, items: [id] })).success).toBe(false);
});

test("a pull request naming an agent's task shows on the owner's work above it", () => {
  const { state, file, claim } = bench();
  const id = file();
  claim(id);
  const task = file("Index the keys", { kind: "Subtask", parent: id }, asBuilder);
  const names = itemNamer(state.p);
  const read = readPull(apiPull(60, { title: "PS-2: index" }), repo, names, noon) as SavedPull;
  expect(read.items).toEqual([task]);
  expect(numbersOf(pullRows(state.p, [id], kept([read])))).toEqual([60]);
  expect(numbersOf(pullRows(state.p, [task], kept([read])))).toEqual([60]);
  // The owner's own subtask is their work, and shows on itself alone.
  const mine = file("Try it", { kind: "Subtask", parent: id });
  const own = pull(61, { items: [mine] });
  expect(numbersOf(pullRows(state.p, [id], kept([own])))).toEqual([]);
  expect(numbersOf(pullRows(state.p, [mine], kept([own])))).toEqual([61]);
});

test("the links are the latest review's, from its fields and its note", () => {
  const { state, act, file, deliver } = bench();
  const id = file();
  deliver(id, link(41), { note: `Follows ${link(38)}` });
  expect(numbersOf(pullRows(state.p, [id]))).toEqual([41, 38]);
  act({ type: "comment", id, note: `Not evidence: ${link(1)}` });
  expect(numbersOf(pullRows(state.p, [id]))).toEqual([41, 38]);
  act({ type: "return", id, note: `See ${link(2)}` });
  deliver(id, link(43), {}, { client: "h/one", agent: "Fixer" });
  expect(pullRows(state.p, [id]).rows).toEqual([{ number: 43, linked: { by: "Fixer" } }]);
  // An agent's name may hold characters that draw nothing. Here it can't.
  act({ type: "return", id, note: "Again" });
  const sly = { client: "i/one", agent: `Buil\u3164der${"\u0301".repeat(9)}\u{E0002}` };
  deliver(id, link(44), {}, sly);
  const { rows } = pullRows(state.p, [id]);
  expect(rows).toEqual([{ number: 44, linked: { by: `Builder${"\u0301".repeat(4)}` } }]);
  expect(pullRow.safeParse(rows[0]).success).toBe(true);
});

test("a commit other than the delivered one is noted, and a candidate that is no commit is not", () => {
  const changed = (
    candidate: string | undefined,
    saved = kept([pull(41)]),
    evidence = link(41),
  ) => {
    const { state, file, deliver } = bench();
    const id = file();
    deliver(id, evidence, candidate ? { candidate } : {});
    const with_ = {
      ...saved,
      pulls: saved.pulls.map((p) => (p.items.length ? { ...p, items: [id] } : p)),
    };
    return pullRows(state.p, [id], with_)
      .rows.filter((r) => r.changed)
      .map((r) => r.number);
  };
  expect(changed(shaOf(41))).toEqual([]);
  expect(changed(shaOf(41).toUpperCase())).toEqual([]);
  expect(changed(shaOf(7))).toEqual([41]);
  for (const word of [undefined, "v1.4.0", "sha256:abc", "20261221", shaOf(7).slice(0, 12)])
    expect(changed(word), word).toEqual([]);
  // The commit tells which of two links it belongs to. When it is neither's, both say so.
  const two = kept([pull(41), pull(38)]);
  expect(changed(shaOf(38), two, `${link(41)} ${link(38)}`)).toEqual([]);
  expect(changed(shaOf(7), two, `${link(41)} ${link(38)}`)).toEqual([41, 38]);
  // Without a link it is compared with the newest that names the item, not with older ones.
  const mark = [crypto.randomUUID()];
  const named = kept([pull(30, { items: mark }), pull(41, { items: mark })]);
  expect(changed(shaOf(7), named, "No link")).toEqual([41]);
  expect(changed(shaOf(41), named, "No link")).toEqual([]);
  // Merged before the review was sent, so nothing changed since: it names the merge commit.
  expect(changed(shaOf(7), kept([pull(41, { state: "merged", closedAt: noon - 1 })]))).toEqual([]);
  // Its time is GitHub's, so two minutes either way say nothing.
  const merged = (closedAt: number) => kept([pull(41, { state: "merged", closedAt })]);
  expect(changed(shaOf(7), merged(noon + 2 * minute))).toEqual([]);
  expect(changed(shaOf(7), merged(noon + 2 * minute + 1))).toEqual([41]);
});

test("work sent back says nothing about later commits until it is delivered again", () => {
  const { state, act, file, deliver } = bench();
  const id = file();
  const row = () => pullRows(state.p, [id], kept([pull(41)])).rows[0];
  deliver(id, link(41), { candidate: shaOf(7) });
  expect(row()).toHaveProperty("changed");
  act({ type: "return", id, note: "Not yet" });
  expect(row()).toMatchObject({ number: 41 });
  expect(row()).not.toHaveProperty("changed");
  deliver(id, link(41), { candidate: shaOf(41) });
  expect(row()).not.toHaveProperty("changed");
  act({ type: "close", id });
  expect(pullRows(state.p, [id], kept([pull(41, { sha: shaOf(8) })])).rows[0]).toHaveProperty(
    "changed",
  );
});

/* Reading from GitHub. The fake fails a test on any request outside the rules. */

test("a read asks for the list, then a linked one it leaves out, then their checks", async () => {
  const { state, file, deliver, hub, read } = reading();
  const id = file();
  deliver(id, `${link(12)}`);
  hub.pulls = [
    ...Array.from({ length: 30 }, (_, i) => apiPull(200 - i)),
    apiPull(12, { state: "merged" }),
  ];
  hub.pulls[3] = apiPull(197, { title: "PS-1: find items" });
  hub.runs.set(shaOf(12), [run("verify"), run("lint"), run("e2e", "skipped")]);
  hub.runs.set(shaOf(197), [run("verify", "failure")]);
  hub.statuses.set(shaOf(12), [{ context: "outside", state: "success" }]);
  const got = await read([id]);
  expect(got.calls).toEqual([listed, "/pulls/12", ...checksOf(shaOf(12)), ...checksOf(shaOf(197))]);
  expect(hub.together).toBe(1);
  expect(got.rows).toMatchObject([
    { number: 12, linked: { by: "Builder" }, pull: { state: "merged", at: noon } },
    { number: 197, pull: { title: "PS-1: find items" } },
  ]);
  expect(told(got.rows[0]?.pull?.checks)).toBe("Checks passed (3), 1 skipped");
  expect(told(got.rows[1]?.pull?.checks)).toBe("Checks failed (1): “verify”");
  expect(got.saved.problem).toBeUndefined();
  expect(got.quota).toEqual({ left: 54, resetsAt: noon + hour });
  // Only the facts are kept: no description, check output or address, and nothing of the person.
  const text = JSON.stringify(got.saved);
  for (const gone of ["UNIQUE-BODY-TEXT", "UNIQUE-OUTPUT-TEXT", "http", "example.invalid"])
    expect(text).not.toContain(gone);
  expect(
    pullsFile.parse({
      version: 1,
      projects: { [state.p.id]: { repo, allowedAt: noon, saved: got.saved } },
    }),
  ).toBeTruthy();
});

test("agent text never adds a request, a host, a path or a repository", async () => {
  const { act, file, deliver, hub, read } = reading();
  const id = file();
  deliver(
    id,
    [
      link(7, "other/tool"),
      "https://github.com.evil.invalid/demo/sample/pull/41",
      "https://github.com/demo/sample/pull/41%2F..%2F..%2Fother",
      "https://github.com/demo/sample/pull/99999999999",
      "https://github.com/demo/sample/../../user/pull/1",
      "https://api.github.com/user",
    ].join("\n"),
  );
  const got = await read([id]);
  expect(got.calls).toEqual([listed]);
  expect(got).toMatchObject({ rows: [], elsewhere: true });
  // However many it links, at most three are read alone, and one read sends at most ten requests.
  act({ type: "return", id, note: "Again" });
  deliver(id, Array.from({ length: 40 }, (_, i) => link(i + 1)).join(" "));
  hub.pulls = Array.from({ length: 30 }, (_, i) => apiPull(100 + i, { title: "PS-1" }));
  hub.trouble.set(listed, "malformed");
  hub.pulls.push(...[10, 9, 8].map((n) => apiPull(n)));
  const most = await read([id], { refresh: true });
  expect(most.calls).toHaveLength(10);
  expect(most.calls.slice(1, 4)).toEqual(["/pulls/10", "/pulls/9", "/pulls/8"]);
  expect(most.more).toBe(7);
});

test("the owner's link chooses the repository, and without one nothing is sent", async () => {
  const other = reading("Other-Org/tool.kit");
  const id = other.file();
  // The fake refuses any repository but this one.
  other.hub.pulls = [apiPull(3, { repo: "Other-Org/tool.kit", title: "PS-1" })];
  expect(numbersOf(await other.read([id]))).toEqual([3]);
  const none = bench(null);
  const hub = fakeGitHub();
  const input = { project: none.state.p, itemIds: [none.file()] };
  await expect(readPulls(input, { request: hub.request })).rejects.toThrow();
  none.relink(repo);
  none.relink(null);
  await expect(
    readPulls({ ...input, project: none.state.p }, { request: hub.request }),
  ).rejects.toThrow();
  expect(hub.calls).toEqual([]);
});

test("another repository's saved results are dropped, not carried over", async () => {
  const { state, file, relink } = bench();
  const id = file();
  relink("demo/moved");
  const hub = fakeGitHub("demo/moved");
  const got = await readPulls(
    { project: state.p, itemIds: [id], saved: kept([pull(41, { items: [id] })]) },
    { request: hub.request, now: () => noon },
  );
  expect(got.saved).toMatchObject({ repo: "demo/moved", pulls: [] });
});

test("a linked number GitHub does not have is noted, and asked for again with the list", async () => {
  const { state, file, deliver, hub, read } = reading();
  const id = file();
  deliver(id, link(500));
  const got = await read([id]);
  expect(got.calls).toEqual([listed, "/pulls/500"]);
  expect(got.rows).toEqual([{ number: 500, linked: { by: "Builder" }, missing: true }]);
  expect(got.saved.problem).toBeUndefined();
  expect((await read([id])).calls).toEqual([]);
  state.now += 3 * minute;
  hub.pulls = [apiPull(500)];
  expect((await read([id])).rows).toMatchObject([{ number: 500, pull: { state: "open" } }]);
});

test("a missing number is asked for again when the list can't be read, and on Refresh", async () => {
  const { state, file, deliver, hub, read } = reading();
  const id = file();
  deliver(id, link(500));
  hub.trouble.set(listed, "malformed");
  expect((await read([id])).rows).toMatchObject([{ number: 500, missing: true }]);
  hub.pulls = [apiPull(500)];
  state.now += hour;
  hub.resetsAt = state.now + hour;
  // The list still makes no sense. The read goes on, and finds it.
  expect((await read([id])).rows).toMatchObject([{ number: 500, pull: { state: "open" } }]);
  // A list that ends the read leaves what was known, except on Refresh.
  const other = reading();
  const item = other.file();
  other.deliver(item, link(500));
  expect((await other.read([item])).rows).toMatchObject([{ missing: true }]);
  other.state.now += 3 * minute;
  other.hub.trouble.set(listed, "offline");
  expect((await other.read([item])).rows).toMatchObject([{ missing: true }]);
  const fresh = await other.read([item], { refresh: true });
  expect(fresh.rows).toEqual([{ number: 500, linked: { by: "Builder" } }]);
});

test("one GitHub no longer shows keeps its last result, and says why", async () => {
  const { state, file, deliver, hub, read } = reading();
  const id = file();
  deliver(id, link(41));
  const others = Array.from({ length: 30 }, (_, i) => apiPull(100 + i));
  others[0] = apiPull(100, { title: "PS-1" });
  hub.pulls = [...others, apiPull(41)];
  hub.runs.set(shaOf(41), [run("verify")]);
  hub.runs.set(shaOf(100), [run("lint")]);
  const before = await read([id]);
  expect(numbersOf(before)).toEqual([41, 100]);
  state.now += hour;
  hub.resetsAt = state.now + hour;
  hub.trouble.set("/pulls/41", { status: 404 });
  hub.trouble.set(shaOf(41), { status: 404 });
  const got = await read([id]);
  expect(got.rows[0]).toEqual(before.rows[0]);
  expect(got.saved).toMatchObject({ missing: [], problem: { reason: "denied", at: state.now } });
  // The others are still read.
  expect(got.rows[1]).toMatchObject({ number: 100, pull: { checks: { at: state.now } } });
});

test("made-up numbers cost three requests at most, and another number's answer is not kept", async () => {
  const { act, file, deliver, hub, read } = reading();
  const id = file();
  deliver(id, Array.from({ length: 10 }, (_, i) => link(900 + i)).join(" "));
  const got = await read([id]);
  expect(got.calls).toEqual([listed, "/pulls/909", "/pulls/908", "/pulls/907"]);
  expect(got).toMatchObject({ rows: [{ number: 906 }, { number: 905 }, { number: 904 }], more: 7 });
  act({ type: "return", id, note: "Again" });
  deliver(id, link(41));
  hub.trouble.set("/pulls/41", { status: 200, body: apiPull(42) });
  const wrong = await read([id]);
  expect(wrong.rows).toEqual([{ number: 41, linked: { by: "Builder" } }]);
  expect(wrong.saved).toMatchObject({ pulls: [], problem: { reason: "unreadable" } });
});

test("what is fresh is not read again, and Refresh reads it all", async () => {
  const { state, file, hub, read } = reading();
  const id = file();
  const other = file("Another");
  const [a, b] = [apiPull(41, { title: "PS-1" }), apiPull(42, { title: "PS-2" })];
  hub.pulls = [a, b];
  const every = [listed, ...checksOf(shaOf(41))];
  expect((await read([id])).calls).toEqual(every);
  state.now += minute;
  expect((await read([id])).calls).toEqual([]);
  // The list serves every item. Only the other one's checks are missing.
  expect((await read([other])).calls).toEqual(checksOf(shaOf(42)));
  expect((await read([id], { refresh: true })).calls).toEqual(every);
  state.now += pullLimits.freshMs + 1;
  expect((await read([id])).calls).toEqual(every);
  // A clock set back makes a result from the future stale, not fresh for ever.
  state.now -= hour;
  expect((await read([id])).calls).toEqual(every);
});

test("checks that ended on a merged pull request are read again only on Refresh", async () => {
  const { state, file, hub, read } = reading();
  const id = file();
  hub.pulls = [apiPull(41, { title: "PS-1", state: "merged" })];
  hub.runs.set(shaOf(41), [run("verify", null, "in_progress")]);
  const every = [listed, ...checksOf(shaOf(41))];
  expect((await read([id])).calls).toEqual(every);
  state.now += 3 * minute;
  hub.runs.set(shaOf(41), [run("verify")]);
  expect((await read([id])).calls).toEqual(every);
  state.now += 3 * minute;
  const later = await read([id]);
  expect(later.calls).toEqual([listed]);
  expect(told(later.rows[0]?.pull?.checks)).toBe("Checks passed (1)");
  expect(later.rows[0]?.pull?.checks?.at).toBe(noon + 3 * minute);
  expect((await read([id], { refresh: true })).calls).toEqual(every);
});

test.each([
  ["a pass", [run("lint")], [run("lint"), run("e2e", "failure")], "Checks failed (1): “e2e”"],
  ["no checks yet", [], [run("lint", "failure")], "Checks failed (1): “lint”"],
  [
    "a failure with one still running",
    [run("lint", "failure"), run("e2e", null, "in_progress")],
    [run("lint"), run("e2e")],
    "Checks passed (2)",
  ],
])("%s read just after merging is read again", async (_, first, then, words) => {
  const { state, file, hub, read } = reading();
  const id = file();
  const endedAt = new Date(noon - minute).toISOString();
  hub.pulls = [apiPull(41, { title: "PS-1", state: "merged", endedAt })];
  hub.runs.set(shaOf(41), first);
  await read([id]);
  hub.runs.set(shaOf(41), then);
  state.now += 24 * hour;
  hub.resetsAt = state.now + hour;
  expect(told((await read([id])).rows[0]?.pull?.checks)).toBe(words);
});

test("a merged pull request's checks settle only an hour after merging, whole and ended", async () => {
  const again = async (
    more: Parameters<typeof apiPull>[1],
    runs: ReturnType<typeof run>[],
    trouble?: string,
  ) => {
    const { state, file, hub, read } = reading();
    const id = file();
    hub.pulls = [apiPull(41, { title: "PS-1", state: "merged", ...more })];
    hub.runs.set(shaOf(41), runs);
    if (trouble) hub.trouble.set(trouble, "malformed");
    await read([id]);
    hub.trouble.clear();
    state.now += 3 * minute;
    return (await read([id])).calls.length > 1;
  };
  const since = (ms: number) => ({ endedAt: new Date(noon - ms).toISOString() });
  expect(await again(since(hour), [run("verify")])).toBe(false);
  expect(await again(since(hour), [run("verify", "failure")])).toBe(false);
  expect(await again(since(hour), [run("verify", "skipped")])).toBe(false);
  expect(await again(since(hour - 1), [run("verify")])).toBe(true);
  expect(await again({ endedAt: "no time" }, [run("verify")])).toBe(true);
  expect(await again(since(hour), [])).toBe(true);
  expect(await again(since(hour), [run("a"), run("b", null, "queued")])).toBe(true);
  expect(await again(since(hour), [run("a", "failure"), run("b", null, "queued")])).toBe(true);
  expect(await again(since(hour), [run("a", "failure")], "/status")).toBe(true);
  // A closed one can be opened again, so it never settles.
  expect(await again({ ...since(hour), state: "closed" }, [run("verify")])).toBe(true);
});

test("a closed pull request opened again is noticed, even when the list leaves it out", async () => {
  const { state, file, deliver, hub, read } = reading();
  const id = file();
  deliver(id, link(41));
  hub.pulls = [apiPull(41, { state: "closed" })];
  hub.runs.set(shaOf(41), [run("lint")]);
  expect((await read([id])).rows).toMatchObject([{ pull: { state: "closed" } }]);
  hub.pulls = [
    ...Array.from({ length: 30 }, (_, i) => apiPull(100 + i)),
    apiPull(41, { sha: shaOf(77) }),
  ];
  hub.runs.set(shaOf(77), [run("lint", "failure")]);
  state.now += 24 * hour;
  hub.resetsAt = state.now + hour;
  const got = await read([id]);
  expect(got.rows).toMatchObject([{ pull: { state: "open", sha: shaOf(77) } }]);
  expect(told(got.rows[0]?.pull?.checks)).toBe("Checks failed (1): “lint”");
});

test("a new commit drops the old one's checks", async () => {
  const { state, file, hub, read } = reading();
  const id = file();
  hub.pulls = [apiPull(41, { title: "PS-1" })];
  hub.runs.set(shaOf(41), [run("verify")]);
  expect(told((await read([id])).rows[0]?.pull?.checks)).toBe("Checks passed (1)");
  state.now += 3 * minute;
  hub.pulls = [apiPull(41, { title: "PS-1", sha: shaOf(77) })];
  hub.trouble.set("/commits/", "offline");
  const got = await read([id]);
  expect(got.rows[0]?.pull).toMatchObject({ sha: shaOf(77) });
  expect(told(got.rows[0]?.pull?.checks)).toBe("Checks not read");
  expect(got.saved.problem).toMatchObject({ reason: "offline" });
});

test.each([
  ["offline", "offline"],
  ["cut", "offline"],
  ["slow", "slow"],
  ["slow body", "slow"],
  ["oversized", "unreadable"],
  ["malformed", "unreadable"],
  ["broken gzip", "unreadable"],
  ["redirect", "denied"],
  [{ status: 404 }, "denied"],
  [{ status: 403 }, "denied"],
  [{ status: 403, stalls: true }, "slow"],
  [{ status: 451 }, "denied"],
  [{ status: 503 }, "offline"],
  [{ status: 410 }, "unreadable"],
  [{ status: 200, body: { message: "not a list" } }, "unreadable"],
  [{ status: 200, body: [{ number: 1 }] }, "unreadable"],
  [{ status: 200, body: [apiPull(41, { private: true })] }, "denied"],
  [{ status: 429 }, "limited"],
] as const)("when GitHub answers with %j the dated result stays", async (trouble, reason) => {
  const { state, file, hub, read } = reading();
  const id = file();
  hub.pulls = [apiPull(41, { title: "PS-1" })];
  hub.runs.set(shaOf(41), [run("verify")]);
  const before = await read([id]);
  hub.trouble.set("/pulls", trouble);
  hub.trouble.set("/commits", trouble);
  state.now += 3 * hour;
  hub.resetsAt = state.now + hour;
  const slow = reason === "slow";
  const got = await read([id], slow ? { options: { limits: { requestMs: 40 } } } : {});
  expect(got.saved.problem).toMatchObject({ reason, at: state.now });
  expect(problemWords[reason]).toMatch(/\.$/);
  expect(got.rows).toMatchObject([{ number: 41, pull: { title: "PS-1", at: noon } }]);
  expect(got.rows[0]?.pull?.checks).toEqual(before.rows[0]?.pull?.checks);
  // After no answer, no time or a limit it stops at once.
  if (["offline", "slow", "limited", "denied"].includes(reason)) expect(got.calls).toHaveLength(1);
  // The next good read clears the problem.
  hub.trouble.clear();
  const after = await read([id]);
  expect(after.saved.problem).toBeUndefined();
  expect(after.rows).toMatchObject([{ pull: { at: state.now } }]);
});

test("an answer over its limit is given up early, and a linked one is still read", async () => {
  const { file, deliver, hub, read } = reading();
  const id = file();
  deliver(id, link(41));
  hub.pulls = [apiPull(41)];
  hub.trouble.set(listed, "oversized");
  const got = await read([id]);
  // Chunks of 256 KiB: the 4 MiB limit, and the few a stream reads ahead.
  expect(hub.chunks).toBeLessThan(20);
  expect(got.rows).toMatchObject([{ number: 41, pull: { state: "open" } }]);
  expect(got.saved).toMatchObject({ problem: { reason: "unreadable" } });
  expect(got.saved).not.toHaveProperty("at");
  // The first reader's own limit has not moved.
  await expect(metadata(new Response(`"${"x".repeat(131070)}"`))).resolves.toHaveLength(131070);
  await expect(metadata(new Response(`"${"x".repeat(131071)}"`))).rejects.toThrow("Oversized");
});

test("a list that can't be unpacked does not stop a linked one", async () => {
  const { file, deliver, hub, read } = reading();
  const id = file();
  deliver(id, link(41));
  hub.pulls = [apiPull(41)];
  hub.trouble.set(listed, "broken gzip");
  const got = await read([id]);
  expect(got.rows).toMatchObject([{ number: 41, pull: { state: "open" } }]);
  expect(got.saved.problem).toMatchObject({ reason: "unreadable" });
});

test("a check list that fails leaves the rest, and never reads as passed", async () => {
  const { file, hub, read } = reading();
  const id = file();
  hub.pulls = [apiPull(41, { title: "PS-1" }), apiPull(40, { title: "PS-1" })];
  hub.runs.set(shaOf(41), [run("verify")]);
  hub.runs.set(shaOf(40), [run("verify")]);
  hub.trouble.set(`${shaOf(41)}/status`, "malformed");
  const got = await read([id]);
  expect(got.calls).toHaveLength(5);
  expect(told(got.rows[0]?.pull?.checks)).toBe("Some checks not read");
  expect(told(got.rows[1]?.pull?.checks)).toBe("Checks passed (1)");
  expect(got.saved.problem).toMatchObject({ reason: "unreadable" });
  hub.trouble.set("/commits", { status: 404 });
  const again = await read([id], { refresh: true });
  // Both answers failed, so the last ones stay, with their own time.
  expect(told(again.rows[1]?.pull?.checks)).toBe("Checks passed (1)");
  expect(again.saved.problem).toMatchObject({ reason: "unreadable" });
});

test("over a hundred checks reads as some not read", async () => {
  const { file, hub, read } = reading();
  const id = file();
  hub.pulls = [apiPull(41, { title: "PS-1" })];
  hub.runs.set(
    shaOf(41),
    Array.from({ length: 101 }, (_, i) => run(`check ${i}`)),
  );
  expect(told((await read([id])).rows[0]?.pull?.checks)).toBe("Some checks not read");
});

test("GitHub's limit stops the read and says when to ask again, at most an hour away", async () => {
  const { state, file, hub, read } = reading();
  const id = file();
  hub.pulls = [apiPull(41, { title: "PS-1" })];
  // The list takes the last request, so its checks are not asked for.
  hub.left = 1;
  hub.resetsAt = noon + 20 * minute;
  const spent = await read([id]);
  expect(spent.calls).toEqual([listed]);
  expect(spent.saved.problem).toEqual({ reason: "limited", at: noon, until: noon + 20 * minute });
  expect(spent.quota).toEqual({ left: 0, resetsAt: noon + 20 * minute });
  expect(spent.rows).toMatchObject([{ number: 41 }]);
  expect(told(spent.rows[0]?.pull?.checks)).toBe("Checks not read");
  // A limit met after an answer that made no sense is the one told, with its time.
  hub.left = 30;
  hub.trouble.set(listed, "malformed");
  hub.trouble.set("/commits", { status: 429, headers: { "retry-after": "300" } });
  expect((await read([id], { refresh: true })).saved.problem).toEqual({
    reason: "limited",
    at: noon,
    until: noon + 5 * minute,
  });
  hub.trouble.clear();
  const until = async (status: number, headers: Record<string, string>, body?: unknown) => {
    state.now += hour;
    hub.left = 30;
    hub.resetsAt = state.now + 5 * minute;
    hub.trouble.set("", { status, headers, body });
    const { saved } = await read([id]);
    expect(saved.problem?.reason).toBe("limited");
    return (saved.problem?.until ?? 0) - state.now;
  };
  expect(await until(403, { "x-ratelimit-remaining": "0" })).toBe(5 * minute);
  expect(await until(403, { "retry-after": "600" })).toBe(10 * minute);
  expect(await until(429, { "retry-after": "1" })).toBe(minute);
  expect(await until(429, { "retry-after": "999999" })).toBe(hour);
  expect(await until(429, {})).toBe(minute);
  // GitHub's second limit can say so only in its message.
  const message = "You have exceeded a secondary rate limit. Please wait.";
  expect(await until(403, {}, { message })).toBe(minute);
});

test("a read has one time limit for everything it sends", async () => {
  const { file, hub, read } = reading();
  const id = file();
  hub.pulls = [apiPull(41, { title: "PS-1" })];
  hub.trouble.set("/check-runs", "slow");
  const got = await read([id], { options: { limits: { readMs: 300 } } });
  expect(got.calls).toHaveLength(2);
  expect(got.saved.problem).toMatchObject({ reason: "slow" });
  expect(got.rows).toMatchObject([{ number: 41 }]);
});

test("a stopped read rejects, so nothing of it is kept", async () => {
  const { file, hub, read } = reading();
  const id = file();
  hub.pulls = [apiPull(41, { title: "PS-1" })];
  hub.trouble.set("/check-runs", "slow");
  const stop = new AbortController();
  const reads = read([id], { options: { signal: stop.signal } });
  setTimeout(() => stop.abort(Error("Window closed")), 20);
  await expect(reads).rejects.toThrow("Window closed");
  await expect(read([id], { options: { signal: stop.signal } })).rejects.toThrow("Window closed");
  expect(hub.calls).toEqual([]);
  // Even when the last answer had already come.
  hub.trouble.clear();
  const late = new AbortController();
  const request: typeof fetch = async (input, init) => {
    const response = await hub.request(input, init);
    if (String(input).includes("/status?")) late.abort(Error("Window closed"));
    return response;
  };
  await expect(read([id], { options: { request, signal: late.signal } })).rejects.toThrow(
    "Window closed",
  );
});

test("what is kept stays small, with the ones on screen first to stay", async () => {
  const { state, file, hub, read } = reading();
  const id = file();
  const wide = "\u6f22".repeat(400);
  const page = (from: number) =>
    Array.from({ length: 30 }, (_, i) =>
      apiPull(from + i, { title: wide, branch: wide, author: wide }),
    );
  hub.pulls = [apiPull(5, { title: "PS-1", state: "merged" })];
  hub.runs.set(shaOf(5), [run("verify")]);
  await read([id]);
  for (const from of [100, 200, 300]) {
    state.now += hour;
    hub.resetsAt = state.now + hour;
    hub.left = 60;
    hub.pulls = page(from);
    const got = await read([id]);
    expect(numbersOf(got)).toEqual([5]);
    expect(got.saved.pulls.length).toBeLessThanOrEqual(pullLimits.kept);
    expect(Buffer.byteLength(JSON.stringify(got.saved))).toBeLessThan(256 * 1024);
  }
});

/* What it can't do */

test("a read changes nothing in the project, and no result lets an agent close work", async () => {
  const { state, file, deliver, hub, read } = reading();
  const id = file();
  deliver(id, link(41), { concerns: ["failed-tests"] });
  hub.pulls = [apiPull(41, { title: "PS-1", state: "merged" })];
  hub.runs.set(shaOf(41), [run("verify")]);
  const freeze = (value: unknown): void => {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
    Object.freeze(value);
    for (const one of Object.values(value)) freeze(one);
  };
  const before = JSON.stringify(state.p);
  freeze(state.p);
  const may = (p: Project) => {
    const item = workspace(p).items.get(id);
    if (!item) throw Error("No item");
    return { may: agentMayClose(p, item, asCoordinator.agent as string, "c/one"), item };
  };
  const was = may(state.p);
  const got = await read([id]);
  expect(told(got.rows[0]?.pull?.checks)).toBe("Checks passed (1)");
  expect(JSON.stringify(state.p)).toBe(before);
  expect(may(state.p)).toEqual(was);
  expect(was.may.ok).toBe(false);
  // Nothing that writes, decides or answers agents reads this evidence.
  const from = (folder: string) =>
    readdirSync(folder, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".ts") && !name.endsWith("pulls.ts"))
      .map((name) => `${folder}/${name}`);
  const readers = ["packages/core", "packages/sqlite", "apps/service"]
    .flatMap(from)
    .filter((name) => /from "[^"]*\/pulls"/.test(readFileSync(name, "utf8")));
  expect(readers).toEqual([]);
});

test("the window can name items and nothing else", () => {
  const projectId = "sample";
  const itemIds = [crypto.randomUUID()];
  for (const type of ["status", "check"])
    expect(pullsRequest.safeParse({ type, projectId, itemIds }).success).toBe(true);
  for (const type of ["allow", "forget"])
    expect(pullsRequest.safeParse({ type, projectId }).success).toBe(true);
  for (const bad of [
    { type: "check", projectId, itemIds, repo },
    { type: "check", projectId, itemIds, number: 41 },
    { type: "check", projectId, itemIds, url: link(41) },
    { type: "allow", projectId, repo },
    { type: "status", projectId, itemIds, refresh: true },
    { type: "check", projectId, itemIds: [] },
    { type: "check", projectId, itemIds: ["PS-1"] },
    { type: "check", projectId, itemIds: Array.from({ length: 51 }, () => crypto.randomUUID()) },
    { type: "merge", projectId, itemIds },
  ])
    expect(pullsRequest.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  const none = { rows: [], more: 0 };
  expect(pullsResult.safeParse({ access: "unlinked", ...none, linked: true }).success).toBe(true);
  expect(pullsResult.safeParse({ access: "off", repo, ...none }).success).toBe(true);
  expect(pullsResult.safeParse({ access: "off", ...none }).success).toBe(false);
  const rows = [{ number: 41, pull: pull(41) }];
  expect(pullsResult.safeParse({ access: "on", repo, rows, more: 0 }).success).toBe(true);
  expect(pullsResult.safeParse({ access: "off", repo, rows, more: 0 }).success).toBe(false);
  expect(pullAddress(repo, 41)).toBe(link(41));
});

/** A request within every rule. Each case below breaks one. */
const lawful = {
  method: "GET",
  redirect: "error",
  credentials: "omit",
  cache: "no-store",
  headers: {
    Accept: "application/vnd.github+json",
    "User-Agent": "Project-Hub",
    "X-GitHub-Api-Version": "2026-03-10",
  },
} as const;
const { headers } = lawful;
const { "X-GitHub-Api-Version": _version, ...unversioned } = headers;
const one = "https://api.github.com/repos/demo/sample/pulls/1";
const ask = async (url: string, more: object) => {
  const init = { ...lawful, signal: AbortSignal.timeout(1000), ...more } as RequestInit;
  const response = await fakeGitHub()
    .request(url, init)
    .catch(() => undefined);
  return response;
};
test("the fake answers a request within the rules", async () => {
  const response = await ask(one, {});
  expect(response?.status).toBe(404);
  await response?.body?.cancel();
});
test.fails.each([
  ["another method", one, { method: "POST" }],
  ["a body", one, { body: "x" }],
  ["another host", "https://evil.invalid/repos/demo/sample/pulls/1", {}],
  ["another repository", "https://api.github.com/repos/demo/other/pulls/1", {}],
  ["another path", `${one}/merge`, {}],
  ["a redirect", one, { redirect: "follow" }],
  ["credentials", one, { credentials: "include" }],
  ["a cached answer", one, { cache: undefined }],
  ["no time limit", one, { signal: undefined }],
  ["another header", one, { headers: { ...headers, Cookie: "a=b" } }],
  ["no API version", one, { headers: unversioned }],
  ["another API version", one, { headers: { ...headers, "X-GitHub-Api-Version": "2022-11-28" } }],
  ["another program's name", one, { headers: { ...headers, "User-Agent": "Project-Hub (me)" } }],
])("the fake fails a test that sends %s, even one that ignores it", async (_, url, more) => {
  await (await ask(url, more))?.body?.cancel();
});
test.fails("the fake fails a test that leaves an answer open", async () => {
  await ask(one, {});
});
