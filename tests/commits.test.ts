import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { commitsSource, keptMs, restMs } from "../apps/desktop/commits";
import type { Project } from "../packages/contracts";
import { release, toolsLevel } from "../packages/contracts/clients";
import type { CommitRow, CommitsTask, FolderFacts } from "../packages/contracts/commits";
import {
  commitIn,
  commitRow,
  commitsOf,
  commitWords,
  type Named,
  namedCommits,
  type Pulled,
  surelyMissing,
  unmerged,
} from "../packages/core/merged";
import { callOwner } from "../packages/platform/channel";
import { readCommits } from "../packages/platform/commits";
import { inspectLocation } from "../packages/platform/locations";
import { openCatalog } from "../packages/sqlite";
import { bench } from "./fixtures/pulls";
import { clearRooms, gitIn, room } from "./fixtures/repo";

/* B164: which commit a finished issue delivered, what Hub says of it, and who hears it. */

afterEach(clearRooms, 60_000);
const sha = (letter: string) => letter.repeat(40);
const a = `1${sha("a").slice(1)}`;

describe("the commit a hand-in names", () => {
  test.each([
    ["1a2b3c4", "1a2b3c4", true],
    [a, a, true],
    [`Commit ${a.toUpperCase()} on work/keys`, a, true],
    ["work/keys@1a2b3c4d5e", "1a2b3c4d5e", true],
    ["v0.4.1-12-g1a2b3c4", "1a2b3c4", true],
    [`1aaaaaa (${a})`, a, true],
    [`https://github.com/demo/sample/commit/${a}`, a, true],
    // These may be a commit, and Hub only says so when it finds one.
    ["20261224", "20261224", false],
    ["defaced", "defaced", false],
    ["build 20261224 of 1a2b3c4", "1a2b3c4", true],
  ])("finds one in %s", (text, commit, sure) => {
    expect(commitIn(text, true)).toEqual({ commit, sure });
  });
  test.each([
    "v0.4.1",
    "the green build",
    "1a2b3c",
    `sha256:${"1a".repeat(32)}`,
    "sha256:1a2b3c4d5e6f",
    "MD5 1a2b3c4d5e6f1a2b3c4d5e6f1a2b3c4d",
    "1a2b3c4d-1a2b-4a2b-8a2b-1a2b3c4d5e6f",
    // Two of them don't say which was delivered.
    "1a2b3c4..2b3c4d5",
    `${sha("a")} and ${sha("b")}`,
    "20261224 20261225",
  ])("finds none in %s", (text) => {
    expect(commitIn(text, true)).toBeUndefined();
  });
  test("takes only what says that it is a commit from a longer text", () => {
    expect(commitIn("All 1234567 tests pass, see 1a2b3c4", false)).toBeUndefined();
    expect(commitIn("Pushed as commit `1a2b3c4`, all 1234567 tests pass", false)).toMatchObject({
      commit: "1a2b3c4",
    });
    expect(commitIn("commits 1a2b3c4 and commit 2b3c4d5", false)).toBeUndefined();
  });
});

test("goes by the last hand-in of what is in Review or Done", () => {
  const b = bench();
  const [one, two, three, four] = ["One", "Two", "Three", "Four"].map((title) => b.file(title));
  if (!one || !two || !three || !four) throw Error("No issues");
  b.deliver(one, "It works", { candidate: "1a2b3c4" });
  b.state.now += 60_000;
  b.deliver(two, "Pushed as commit 2b3c4d5");
  b.state.now += 60_000;
  b.deliver(three, "No commit");
  expect(namedCommits(b.state.p)).toEqual([
    { item: two, commit: "2b3c4d5", sure: true },
    { item: one, commit: "1a2b3c4", sure: true },
  ]);
  // Sent back it isn't finished, and handed in again the new commit counts.
  b.act({ type: "return", id: one, note: "Not yet" });
  expect(namedCommits(b.state.p, one)).toEqual([]);
  b.state.now += 60_000;
  b.deliver(one, "Now it does", { candidate: "3c4d5e6" });
  expect(namedCommits(b.state.p, one)).toEqual([{ item: one, commit: "3c4d5e6", sure: true }]);
  b.pass(one);
  expect(namedCommits(b.state.p)[0]).toMatchObject({ item: one, commit: "3c4d5e6" });
  // The steps an agent takes under an issue aren't in the owner's list.
  const as = { client: "g/one", agent: "Builder" };
  b.claim(four);
  b.act({ type: "create", fields: { kind: "Subtask", title: "Step", parent: four } } as never, as);
  const step = b.file("Another step", { kind: "Subtask", parent: four }, as);
  b.deliver(step, "Done", { candidate: "4d5e6f7" });
  expect(namedCommits(b.state.p).some(({ item }) => item === step)).toBe(false);
  expect(namedCommits(b.state.p, step)).toMatchObject([{ commit: "4d5e6f7" }]);
});

type Facts = FolderFacts["commits"][number];
const item = crypto.randomUUID();
const named: Named = { item, commit: "1aaaaaa", sure: true };
const facts = (more: Partial<Facts> = {}): Facts => {
  return { name: "1aaaaaa", id: a, here: "in", there: "in", pushed: true, ...more };
};
const folder = (more: Partial<FolderFacts> = {}, commit: Partial<Facts> = {}): FolderFacts => {
  const about = { id: crypto.randomUUID(), main: "main", remote: "github" as const, heard: 1000 };
  return { ...about, commits: [facts(commit)], ...more };
};
const local = (commit: Partial<Facts> = {}): FolderFacts => {
  const {
    remote: _remote,
    heard: _heard,
    ...rest
  } = folder({}, { there: "none", pushed: false, ...commit });
  return rest;
};
const ago = () => "3 days ago";
const says = (folders: FolderFacts[], pulls?: Pulled[]) => {
  const row = commitRow(named, folders, pulls);
  return row && commitWords(row, ago);
};
const aged = "That's as of the last fetch or push, 3 days ago.";
const squash = "If it went in by a squash or a rebase, Hub can't tell.";

describe("what Hub says", () => {
  test("nothing when all is well", () => {
    expect(says([folder()])).toBeUndefined();
    expect(says([folder({}, { files: "clean" })])).toBeUndefined();
    expect(says([folder({}, { here: "no", there: "in" })])).toBeUndefined();
    // A squash that left the same files, though the branch itself is gone from the remote.
    expect(says([folder({}, { here: "none", there: "same", pushed: false })])).toBeUndefined();
  });
  test.each<[string, FolderFacts, string]>([
    [
      "isn't merged",
      folder({}, { here: "no", there: "no" }),
      `Commit 1aaaaaa isn't in main. ${aged}`,
    ],
    [
      "may have been squashed",
      folder({}, { here: "moved", there: "moved" }),
      `Commit 1aaaaaa isn't in main. ${squash} ${aged}`,
    ],
    [
      "was never sent",
      folder({}, { here: "no", there: "no", pushed: false }),
      `Commit 1aaaaaa isn't in main. No branch on GitHub has it. ${aged}`,
    ],
    [
      "is only merged here",
      folder({}, { there: "no", pushed: false }),
      `Commit 1aaaaaa is in main on this computer, but not on GitHub yet. ${aged}`,
    ],
    [
      "is merged here and on another branch there",
      folder({ remote: "one", main: "trunk" }, { there: "no" }),
      `Commit 1aaaaaa is in trunk on this computer, but not in trunk on the remote yet. ${aged}`,
    ],
    [
      "was never compared",
      folder({ heard: undefined }, { here: "no", there: "none", pushed: false }),
      "This Git folder doesn't have main as it is on GitHub, so Hub can't tell whether commit 1aaaaaa is in it.",
    ],
    [
      "was compared who knows when",
      folder({ heard: undefined }, { here: "no", there: "no", pushed: false }),
      "Commit 1aaaaaa isn't in main. No branch on GitHub has it. Hub can't tell when this computer last heard from GitHub.",
    ],
    [
      "is in the main branch here, of a remote that was never fetched",
      folder({ heard: undefined }, { here: "in", there: "none", pushed: false }),
      "This Git folder doesn't have main as it is on GitHub, so Hub can't tell whether commit 1aaaaaa is in it.",
    ],
    [
      "has nowhere to go",
      local(),
      "This Git folder has no remote, so as far as Hub knows commit 1aaaaaa is only on this computer.",
    ],
    [
      "isn't merged and has nowhere to go",
      local({ here: "no" }),
      "Commit 1aaaaaa isn't in main. This Git folder has no remote, so as far as Hub knows it is only on this computer.",
    ],
    [
      "has a branch that can't be read",
      folder({}, { here: "no", there: "no", pushed: "broken" }),
      `Commit 1aaaaaa isn't in main. Hub can't tell whether GitHub has it. ${aged}`,
    ],
    [
      "isn't all committed",
      folder({}, { files: "changed" }),
      "The folder where commit 1aaaaaa is checked out has changes that aren't committed.",
    ],
    [
      "has new files beside it",
      folder({}, { here: "no", there: "no", files: "new" }),
      `Commit 1aaaaaa isn't in main. ${aged} The folder where it is checked out has new files that aren't in Git.`,
    ],
    [
      "has both",
      folder({}, { files: "both" }),
      "The folder where commit 1aaaaaa is checked out has changes that aren't committed, and new files that aren't in Git.",
    ],
    [
      "is checked out elsewhere",
      folder({}, { files: "unlinked" }),
      "The folder where commit 1aaaaaa is checked out isn't linked to this project, so Hub can't tell whether everything there is committed.",
    ],
    [
      "can't be looked at",
      folder({}, { files: "big" }),
      "Hub can't tell whether everything is committed in the folder where commit 1aaaaaa is checked out.",
    ],
    [
      "was cut off",
      folder({}, { here: "shallow", there: "shallow", pushed: true }),
      `This Git folder doesn't have the whole history, so Hub can't tell whether commit 1aaaaaa is in main. ${aged}`,
    ],
    [
      "has no main branch",
      folder({ main: undefined, heard: undefined }, { here: "nameless", there: "nameless" }),
      "This Git folder doesn't say which branch is the main one, so Hub can't tell whether commit 1aaaaaa is in the main branch.",
    ],
  ])("that it %s", (_what, one, words) => {
    expect(says([one])).toBe(words);
  });
  test("that it can't find the commit, or can't read the folder", () => {
    const gone = facts({ id: undefined, why: "gone", here: "gone", there: "gone", pushed: "gone" });
    expect(says([folder({ commits: [gone] })])).toBe(
      "Hub can't find commit 1aaaaaa in this project's Git folder, so it can't tell whether it was merged.",
    );
    const several = { ...gone, why: "several" as const };
    expect(says([folder({ commits: [several] })])).toBe(
      "More than one commit starts with 1aaaaaa, so Hub can't tell which one this is.",
    );
    const away: FolderFacts = { id: crypto.randomUUID(), why: "away", commits: [] };
    expect(says([away])).toBe(
      "This project's Git folder can't be reached now, so Hub can't tell whether commit 1aaaaaa is in the main branch.",
    );
    // What may be no commit at all is left alone.
    expect(commitRow({ ...named, sure: false }, [folder({ commits: [gone] })])).toBeUndefined();
    expect(commitRow({ ...named, sure: false }, [away])).toBeUndefined();
  });
  test("never that something is merged", () => {
    const standings = ["in", "same", "no", "moved", "none", "broken", "shallow"] as const;
    const files = [undefined, "clean", "changed", "new", "both", "unlinked", "big"] as const;
    for (const here of standings)
      for (const there of standings)
        for (const pushed of [true, false, "broken"] as const)
          for (const file of files)
            for (const remote of ["github", "one", "several", undefined] as const) {
              // Without a remote no branch of one has anything.
              if (!remote && pushed !== false) continue;
              const one = folder(
                { remote },
                { here, there, pushed, ...(file ? { files: file } : {}) },
              );
              const row = commitRow(named, [one]);
              const text = row ? commitWords(row, ago) : "";
              expect(text).not.toMatch(/\bmerged\b(?!\.$)|undefined| {2}/);
              // Silence is only for a commit that is in the main branch there, or here when there is no other.
              const isIn = (one: string) => one === "in" || one === "same";
              if (!row) expect(isIn(there)).toBe(true);
              if (row && !row.main && remote) expect(isIn(there)).toBe(true);
            }
  });
});

describe("a pull request that Hub already keeps", () => {
  const open = folder({}, { here: "moved", there: "moved", pushed: false });
  test("says that a squash went in, only with this commit and into this branch", () => {
    expect(says([open], [{ id: a, merged: true, into: "main" }])).toBeUndefined();
    expect(says([open], [{ id: a, merged: true, into: "next" }])).toBe(
      `Commit 1aaaaaa isn't in main. ${squash} ${aged}`,
    );
    expect(says([open], [{ id: a, merged: true }])).toBe(
      `Commit 1aaaaaa isn't in main. ${squash} ${aged}`,
    );
    expect(says([open], [{ id: a, merged: false, into: "main" }])).toContain("isn't in main");
    expect(says([open], [{ id: sha("b"), merged: true, into: "main" }])).toContain(
      "No branch on GitHub has it",
    );
  });
  test("counts for a commit that is gone from this computer only by its full ID", () => {
    const gone = (name: string) =>
      folder({ commits: [facts({ name, id: undefined, why: "gone" })] });
    const pull = [{ id: a, merged: true, into: "main" }];
    expect(commitRow({ ...named, commit: a }, [gone(a)], pull)).toBeUndefined();
    expect(commitRow(named, [gone("1aaaaaa")], pull)).toMatchObject({ why: "gone" });
  });
});

test("the folder that knows most speaks for a project with several", () => {
  const behind = folder({ heard: 1 }, { here: "no", there: "no", pushed: false });
  const ahead = folder({ heard: 2 });
  expect(says([behind, ahead])).toBeUndefined();
  const away: FolderFacts = { id: crypto.randomUUID(), why: "away", commits: [] };
  expect(says([away, ahead])).toBeUndefined();
  expect(says([away, behind])).toContain("isn't in main");
  // Work in one of them counts whatever the other says.
  expect(says([ahead, folder({}, { files: "changed" })])).toContain("aren't committed");
  expect(says([behind, folder({}, { here: "no", there: "no" })])).not.toContain("No branch");
});

test("the list says once what holds for all of it", () => {
  const all = [named, { item: crypto.randomUUID(), commit: "2bbbbbb", sure: true }];
  const two = local();
  two.commits.push(
    facts({ name: "2bbbbbb", id: sha("2"), here: "no", there: "none", pushed: false }),
  );
  const list = commitsOf(all, [two], [], true);
  expect(list).toMatchObject({ looked: 2, alone: true, rows: [{ commit: "2bbbbbb", main: "no" }] });
  expect(list.rows[0]).not.toHaveProperty("away");
  expect(commitsOf([named], [two], [], false).rows).toMatchObject([{ away: "alone" }]);
  const away: FolderFacts = { id: crypto.randomUUID(), why: "away", commits: [] };
  expect(commitsOf(all, [away], [], true)).toEqual({ looked: 2, rows: [], why: "away" });
});

test("tells what is missing from what Hub can't tell", () => {
  const row = (more: Partial<CommitRow>) => surelyMissing({ item, commit: "1aaaaaa", ...more });
  expect(row({ main: "no" })).toBe(true);
  expect(row({ main: "here", maybe: true })).toBe(true);
  expect(row({ files: "new" })).toBe(true);
  expect(row({ main: "no", maybe: true, away: "remote" })).toBe(false);
  expect(row({ main: "unsure", why: "gone" })).toBe(false);
  expect(row({ files: "unlinked" })).toBe(false);
});

/** A project with a repository of its own and an issue that delivered its last commit. */
async function real() {
  const path = room();
  const git = gitIn(path);
  git("init -q -b main");
  git("commit -q --allow-empty -m One");
  git("checkout -q -b work");
  git("commit -q --allow-empty -m Two");
  const at = git("rev-parse HEAD");
  const b = bench();
  const id = b.file("Find items");
  b.deliver(id, "It works", { candidate: at });
  b.state.p = { ...b.state.p, locations: [await inspectLocation(path, "git")] };
  return { b, id, path, git, at };
}
/** The source on a clock the test moves, with every read it makes. */
function source(
  project: () => Project | undefined,
  read = (task: CommitsTask) => readCommits(task),
) {
  const clock = { now: 1_000_000, waited: 0 };
  const tasks: CommitsTask[] = [];
  const told: Pulled[] = [];
  const commits = commitsSource({
    project: (id) => (id === project()?.id ? project() : undefined),
    told: () => told,
    now: () => clock.now,
    wait: async (ms) => {
      clock.waited += ms;
      clock.now += ms;
    },
    read: async (task) => {
      tasks.push(task);
      return read(task);
    },
  });
  return { clock, tasks, told, commits };
}

describe("when Hub reads", () => {
  test("only when asked, and not again for a while", async () => {
    const { b, id, path, git, at } = await real();
    const { commits, tasks, clock } = source(() => b.state.p);
    const ask = (more = {}) => commits.request({ projectId: b.state.p.id, ...more });
    expect(tasks).toHaveLength(0);
    const first = await ask({ item: id });
    expect(first).toMatchObject({
      rows: [{ item: id, commit: at.slice(0, 7), main: "no", away: "alone" }],
    });
    expect(await ask()).toMatchObject({ looked: 1, alone: true, rows: [{ main: "no" }] });
    expect(tasks).toHaveLength(1);
    writeFileSync(join(path, "more"), "x");
    clock.now += keptMs - 1;
    expect((await ask({ item: id })).rows[0]).not.toHaveProperty("files");
    clock.now += 1;
    expect((await ask({ item: id })).rows[0]).toMatchObject({ files: "new" });
    expect(tasks).toHaveLength(2);
    // Asking for it again reads again, but not more often than every few seconds.
    git("checkout -q main");
    git("merge -q --ff-only work");
    await ask({ again: true });
    expect(tasks).toHaveLength(2);
    clock.now += restMs;
    expect((await ask({ again: true })).rows).toMatchObject([{ files: "new" }]);
    expect(tasks).toHaveLength(3);
    commits.clear();
    await ask();
    expect(tasks).toHaveLength(4);
  });
  test("a new commit or folder is read sooner, after a short rest", async () => {
    const { b, git, id } = await real();
    const { commits, tasks, clock } = source(() => b.state.p);
    const ask = () => commits.request({ projectId: b.state.p.id });
    await ask();
    git("commit -q --allow-empty -m Three");
    b.act({ type: "return", id, note: "More" });
    b.deliver(id, "More", { candidate: git("rev-parse HEAD") });
    expect(await ask()).toMatchObject({ rows: [{ commit: git("rev-parse HEAD").slice(0, 7) }] });
    expect(tasks).toHaveLength(2);
    expect(clock.waited).toBe(restMs);
    b.state.p = { ...b.state.p, locations: [] };
    expect(await ask()).toEqual({ rows: [], looked: 0, more: 0, none: true });
    expect(tasks).toHaveLength(2);
  });
  test("a slow folder rests longer, and one that fails says so", async () => {
    const { b, id } = await real();
    const held = { error: undefined as Error | undefined };
    const { commits, tasks, clock } = source(
      () => b.state.p,
      async (task) => {
        clock.now += 10_000;
        if (held.error) throw held.error;
        return readCommits(task);
      },
    );
    const ask = () => commits.request({ projectId: b.state.p.id, item: id });
    await ask();
    clock.now += 60_000;
    await ask();
    expect(tasks).toHaveLength(1);
    clock.now += 40_000;
    held.error = Error("Timeout");
    expect(await ask()).toMatchObject({ rows: [{ main: "unsure", why: "big" }] });
    expect(tasks).toHaveLength(2);
    held.error = Error("Stopped");
    clock.now += 100_000;
    expect(await ask()).toMatchObject({ rows: [{ main: "unsure", why: "broken" }] });
  });
  test("nothing for issues without a commit, and nothing for what isn't a project or an issue", async () => {
    const b = bench();
    b.deliver(b.file("Plain"), "It works");
    b.state.p = { ...b.state.p, locations: (await real()).b.state.p.locations };
    const { commits, tasks } = source(() => b.state.p);
    const { id: projectId } = b.state.p;
    expect(await commits.request({ projectId })).toEqual({ rows: [], looked: 0, more: 0 });
    expect(await commits.request({ projectId, item: crypto.randomUUID() })).toMatchObject({
      rows: [],
    });
    expect(tasks).toHaveLength(0);
    for (const bad of [
      { projectId: "other" },
      { projectId, path: "/" },
      {},
      null,
      { projectId, item: "x" },
    ])
      await expect(commits.request(bad)).rejects.toThrow();
  });
  test("takes no answer for other folders than it asked about", async () => {
    const { b, id } = await real();
    const other = { id: crypto.randomUUID(), main: "main", commits: [facts({ files: undefined })] };
    for (const answer of [null, [], [other], "x", [{ ...other, path: "/secret" }]]) {
      const { commits } = source(
        () => b.state.p,
        async () => answer as never,
      );
      const said = await commits.request({ projectId: b.state.p.id, item: id });
      expect(said).toMatchObject({ rows: [{ main: "unsure", why: "broken" }] });
    }
  });
});

describe("an agent that asks for the list", () => {
  type Reply = Record<string, unknown> & { items?: Record<string, unknown>[] };
  const row: CommitRow = { item, commit: "1aaaaaa", main: "no", branch: "main", remote: "github" };
  /** A catalog with two projects, and what agents ask Git's folders through Hub. */
  async function hub(during: () => void = () => {}) {
    const store = await openCatalog(":memory:");
    const make = (title: string, key: string) =>
      store.save({
        version: 2,
        requestId: crypto.randomUUID(),
        expectedRevision: 0,
        fields: { title, key },
      });
    const [mine, other] = [make("Presets", "PS"), make("Lamp", "LA")];
    const id = crypto.randomUUID();
    const action = { type: "create", fields: { kind: "Issue", title: "Find items" } };
    store.work({ projectId: mine.id, requestId: id, expectedRevision: 1, action }, "owner");
    const read: string[] = [];
    const list = async (projectId: string) => {
      read.push(projectId);
      during();
      const heard = Date.parse("2026-12-20T09:00:00Z");
      const about = { remote: "github" as const, heard };
      return { rows: [{ ...row, item: id, heard }], looked: 1, more: 0, ...about };
    };
    const bare = new Sessions(store, () => ({}));
    const none = undefined;
    const sessions = new Sessions(
      ...([store, () => ({}), Date.now] as const),
      ...([none, none, none, none, none, none] as const),
      { list },
    );
    const over =
      (secret: string, level = toolsLevel) =>
      (payload: object) =>
        callOwner(secret, {
          schemaVersion: 1,
          requestId: crypto.randomUUID(),
          operation: "list",
          payload,
          client: { version: release, tools: level },
        }) as Promise<Reply>;
    const close = () => {
      sessions.close();
      bare.close();
      store.close();
    };
    return { store, mine, other, id, read, sessions, bare, over, close };
  }
  const grant = (projectId: string) =>
    ({ type: "grant", name: "Reader", projectId, write: false }) as const;
  test("gets it for a project it may read, and for no other", async () => {
    const h = await hub();
    try {
      const reader = h.over((await h.sessions.open(grant(h.mine.id))).secret);
      expect(await reader({ unmerged: true })).toMatchObject({
        ok: true,
        title: "Presets",
        remoteAsOf: "2026-12-20T09:00:00.000Z",
        items: [
          { id: h.id, key: "PS-1", title: "Find items", says: "Commit 1aaaaaa isn't in main." },
        ],
        next: null,
      });
      // The other filters narrow this one too, so nothing else than what was asked for is in it.
      const fields = { kind: "Issue", title: "Find items", stage: "Done" };
      h.store.work(
        {
          ...{ projectId: h.mine.id, requestId: crypto.randomUUID(), expectedRevision: 2 },
          action: { type: "edit", id: h.id, fields },
        },
        "owner",
      );
      for (const [filter, there] of [
        [{ who: "nobody" }, 1],
        [{ who: "me" }, 0],
        [{ stage: "Doing" }, 0],
        [{ ready: true }, 0],
      ] as const)
        expect((await reader({ unmerged: true, ...filter })).items).toHaveLength(there);
      expect(await reader({ unmerged: true, epic: "PS-1" })).toMatchObject({
        reason: "unavailable",
        why: "PS-1 is no epic. There are no epics here.",
      });
      expect(await reader({ unmerged: true, projectId: h.other.id })).toMatchObject({
        reason: "forbidden",
      });
      expect(await reader({ unmerged: true, offset: -1 })).toMatchObject({ reason: "invalid" });
      expect(await reader({ unmerged: true, path: "/etc" })).toMatchObject({ reason: "invalid" });
      expect(new Set(h.read)).toEqual(new Set([h.mine.id]));
      const full = h.over((await h.sessions.open({ type: "session", name: "Lead" })).secret);
      expect(await full({ unmerged: true, projectId: h.mine.id })).toMatchObject({ ok: true });
      expect(await full({ unmerged: true, projectId: "none" })).toMatchObject({
        reason: "unavailable",
      });
      expect(new Set(h.read)).toEqual(new Set([h.mine.id]));
    } finally {
      h.close();
    }
  });
  test("still gets the plain list, which reads no folder", async () => {
    const h = await hub();
    try {
      const { secret } = await h.sessions.open(grant(h.mine.id));
      for (const level of [toolsLevel, 29, 28, 20])
        for (const payload of [{}, { offset: 0 }, { unmerged: false }])
          expect(await h.over(secret, level)(payload)).toMatchObject({
            ok: true,
            items: [{ key: "PS-1", stage: "To do", dependencies: [] }],
          });
      expect(h.read).toEqual([]);
      // Where Hub can't read folders it says so and doesn't take the whole list for this one.
      const without = h.over((await h.bare.open(grant(h.mine.id))).secret);
      expect(await without({ unmerged: true })).toMatchObject({
        reason: "unavailable",
        why: "This Hub can't look into Git folders.",
      });
    } finally {
      h.close();
    }
  });
  test("hears that a project is gone when the owner took it out while Hub read", async () => {
    const h = await hub(() => {
      throw Error("Unknown project");
    });
    try {
      const { secret } = await h.sessions.open(grant(h.mine.id));
      expect(await h.over(secret)({ unmerged: true })).toMatchObject({ reason: "unavailable" });
    } finally {
      h.close();
    }
  });
  test("gets nothing when its access ended while Hub read", async () => {
    const held: { end?: () => void } = {};
    const h = await hub(() => held.end?.());
    try {
      const { secret } = await h.sessions.open(grant(h.mine.id));
      held.end = () => h.sessions.close();
      expect(await h.over(secret)({ unmerged: true })).toMatchObject({ ok: false });
      expect(h.read).toEqual([h.mine.id]);
    } finally {
      h.close();
    }
  });
});

test("an agent's list has the same issues, a few at a time and without a path", async () => {
  const { b, id, path } = await real();
  const more = Array.from({ length: 30 }, (_, i) => {
    const one = b.file(`Issue ${i}`);
    b.deliver(one, "Done", { candidate: `${String(i).padStart(2, "0")}abcde` });
    return one;
  });
  const { commits } = source(() => b.state.p);
  const found = await commits.list(b.state.p.id);
  const first = unmerged(b.state.p, found, 0);
  expect(first.items).toHaveLength(25);
  expect(first).toMatchObject({ next: 25, note: expect.stringContaining("no remote") });
  const rest = unmerged(b.state.p, found, 25);
  expect(rest).toMatchObject({ next: null });
  const all = [...first.items, ...rest.items];
  expect(new Set(all.map((row) => row.id))).toEqual(new Set([id, ...more]));
  expect(all.find((row) => row.id === id)).toMatchObject({
    key: "PS-1",
    title: "Find items",
    stage: "Review",
    says: expect.stringMatching(/^Commit [a-f0-9]{7} isn't in main\.$/),
  });
  expect(JSON.stringify([first, rest])).not.toContain(path);
});
