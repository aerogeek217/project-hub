import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { commitsSource, keptMs, restMs } from "../apps/desktop/commits";
import type { Project } from "../packages/contracts";
import { release, toolsLevel } from "../packages/contracts/clients";
import {
  type CommitRow,
  type CommitsResult,
  type CommitsTask,
  type FolderFacts,
  standing,
  unsure,
} from "../packages/contracts/commits";
import { location } from "../packages/contracts/locations";
import {
  commitIn,
  finishedIssues,
  type Named,
  namedCommits,
  unclearCommit,
} from "../packages/core/commitNames";
import {
  commitRow,
  commitsOf,
  type Pulled,
  rowKind,
  shownBranch,
  unmerged,
} from "../packages/core/merged";
import {
  commitWords,
  folderWords,
  groupWords,
  lookedWords,
  noRemote,
  ownWords,
  shortWords,
  sourceWords,
  unclearWords,
} from "../packages/core/mergedWords";
import { callOwner } from "../packages/platform/channel";
import { readCommits } from "../packages/platform/commits";
import { inspectLocation } from "../packages/platform/locations";
import { openCatalog } from "../packages/sqlite";
import { bench, noon } from "./fixtures/pulls";
import { clearRooms, gitIn, room } from "./fixtures/repo";

/* B164: which commit a finished issue delivered, what Hub says of it, and who hears it. */

afterEach(clearRooms, 60_000);
const sha = (letter: string) => letter.repeat(40);
const a = `1${sha("a").slice(1)}`;

describe("the commit a hand-in names", () => {
  test.each([
    ["1a2b3c4", "1a2b3c4"],
    [a, a],
    [`Commit ${a.toUpperCase()} on work/keys`, a],
    ["work/keys@1a2b3c4d5e", "1a2b3c4d5e"],
    ["ph-12, commit 1a2b3c4", "1a2b3c4"],
    ["1a2b3c4 (main)", "1a2b3c4"],
    // One in thirty has no letter in it.
    ["1234567", "1234567"],
    ["`1a2b3c4` on branch keys", "1a2b3c4"],
    ["fix/1234abc-login at 1a2b3c4", "1a2b3c4"],
    [`https://github.com/demo/sample/commit/${a}`, a],
    [`https://github.com/demo/sample/pull/12/commits/${a}`, a],
    [`[1aaaaaa](https://example.com/demo/sample/-/commit/${a})`, a],
  ])("is all that the field for it holds: %s", (text, commit) => {
    expect(commitIn(text, true)).toBe(commit);
  });
  test.each([
    "v0.4.1",
    "the green build",
    "1a2b3c",
    `sha256:${"1a".repeat(32)}`,
    "1a2b3c4d-1a2b-4a2b-8a2b-1a2b3c4d5e6f",
    // A date and a word.
    "20261224",
    "2026122401",
    "defaced",
    // Parts of other names.
    "fix/1234abc-login",
    "demo:7c9f8b6d5",
    "build-1a2b3c4",
    "v0.4.1-12-g1a2b3c4",
    "v1.2.0+1a2b3c4",
    // Two of them, a range or a step back.
    "1a2b3c4..2b3c4d5",
    "1a2b3c4~2",
    "1a2b3c4^",
    `${sha("a")} and ${sha("b")}`,
    `[2bbbbbb](https://github.com/demo/sample/commit/${a})`,
    // Something more than one commit, or another one.
    "1a2b3c4-dirty",
    "main 1a2b3c4 + uncommitted changes",
    "1a2b3c4 (main), not committed",
    "working tree on 1a2b3c4",
    "patch against 1a2b3c4",
    "1a2b3c4 is main, changes in stash",
    "based on 1a2b3c4",
    "base 1a2b3c4",
    "ph-12 (base 1a2b3c4)",
    "1a2b3c4 on hold",
  ])("isn't in a field that holds anything else: %s", (text) => {
    expect(commitIn(text, true)).toBeUndefined();
  });
  test.each([
    `Commit ${a} on local branch ph-1-a4-tuning`,
    `Commit ${a} on ph-1-a4-tuning`,
    `Commit ${a} on branch ph-1-notes in the repo at /some/folder.v2. Before the fix the new test failed.`,
    `Commit ${a}`,
    `Commit: ${a}`,
    `**Commit:** \`${a}\``,
    `- **Commit**: \`${a}\` on \`work/keys\``,
    `1. Committed as ${a} on main. The working tree is clean.`,
    `Committed in ${a}; 214 tests pass`,
    `* Delivered in commit ${a} (work/keys).`,
    `Commit: https://github.com/demo/sample/commit/${a}`,
    `All tests pass.\r\n\r\ncommit: ${a}\r\nNo uncommitted changes.`,
    `Pull request #12, commit ${a}`,
    `Pull request https://github.com/demo/sample/pull/12 (commit ${a}).`,
    // The same one twice, and the longer ID counts.
    `Commit 1aaaaaa\nCommitted as ${a}.`,
  ])("stands at the start of a line of a longer text: %s", (text) => {
    expect(commitIn(text, false)).toBe(a);
  });
  test.each([
    "1a2b3c4",
    "All 1234567 tests pass, see 1a2b3c4",
    "The commit is 1a2b3c4",
    "Fixed in commit 1a2b3c4",
    "Root cause: commit 1a2b3c4",
    "Commit 1a2b3c4 broke this",
    "Commit 1a2b3c4 on main",
    "Commit 1a2b3c4, on top of 2b3c4d5",
    "Commit: 1a2b3c4 and what is in the stash",
    "Commit: 1a2b3c4\nCommit: 2b3c4d5",
    "Commit: 20261224",
    "Base commit: 1a2b3c4",
    "> Commit: 1a2b3c4",
    "PH-12: commit 1a2b3c4",
    "Pull request #12, commit 1a2b3c4, brought the bug",
    // What a program printed.
    `\`\`\`\ncommit ${a}\n\`\`\``,
    `commit ${a}\nAuthor: Test`,
    // Something isn't committed, or it was taken back.
    "Commit: 1a2b3c4\nThe tests aren't committed yet.",
    "Commit: 1a2b3c4\nThe tests are not yet committed.",
    "Commit: 1a2b3c4\nThe working tree is dirty.",
    "Commit: 1a2b3c4\nTwo uncommitted files are left.",
    "Changes are uncommitted, on commit 1a2b3c4",
    "Commit: 1a2b3c4\nReverted, since the tests failed.",
  ])("isn't taken out of a sentence, or beside doubt: %s", (text) => {
    expect(commitIn(text, false)).toBeUndefined();
  });
  test("is quick with a long text made to keep it busy", () => {
    const started = performance.now();
    for (const part of [
      "commit ",
      "1a2b3c4 ",
      "““((**",
      "a-1-g",
      "a/",
      "no uncommitted ",
      "\n- ",
    ]) {
      commitIn(part.repeat(20_000 / part.length), false);
      commitIn(`commit 1a2b3c4 on ${part.repeat(900 / part.length)}!`, false);
      commitIn(`${part.repeat(900 / part.length)}!`, true);
    }
    expect(performance.now() - started).toBeLessThan(1500);
  });
  test("comes from the field, when nothing in the text speaks against it", () => {
    const b = bench();
    const names = (candidate: string | undefined, text: string) => {
      const id = b.file("Find items");
      b.deliver(id, text, candidate === undefined ? {} : { candidate });
      return namedCommits(b.state.p, id)[0]?.commit ?? unclearCommit(b.state.p, id);
    };
    expect(names(a, "It works, see 2b3c4d5 for the first try. That one was reverted.")).toBe(a);
    expect(names(a, `Commit ${a} on ph-1-notes`)).toBe(a);
    expect(names(undefined, "Commit: 1a2b3c4")).toBe("1a2b3c4");
    // It says so when something looks like a commit and isn't clear, and nothing without one.
    expect(names(a, "Commit: 2b3c4d5")).toBe("loose");
    expect(names(a, "1aaaaaa was reverted, since the tests failed.")).toBe("loose");
    expect(names("main at 1a2b3c4 and more", "It works")).toBe("loose");
    expect(names(undefined, "The bug came in with 1a2b3c4.")).toBe("loose");
    expect(names(a, "Notes aren't committed.")).toBe("open");
    expect(names("1a2b3c4-dirty", "It works")).toBe("open");
    expect(names(a, "All of it is there, without any uncommitted files.")).toBe(a);
    expect(unclearWords("open")).toBe(
      "The hand-in mentions something that isn't committed, so Hub can't tell which commit has all of the work. Tell the agent to commit its work and hand it in again.",
    );
    // Once it's done nobody hands it in again.
    expect(unclearWords("open", false)).not.toContain("Tell");
    expect(names("v2", "It works, but nothing is committed.")).toBeUndefined();
    expect(names("1234567", "It works")).toBe("1234567");
    expect(names("v2", "All 1234567 rows are there.")).toBeUndefined();
  });
});

test("goes by the last hand-in of what is in Review or Done", () => {
  const b = bench();
  const [one, two, three, four] = ["One", "Two", "Three", "Four"].map((title) => b.file(title));
  if (!one || !two || !three || !four) throw Error("No issues");
  b.deliver(one, "It works", { candidate: "1a2b3c4" });
  b.state.now += 60_000;
  b.deliver(two, "Committed as 2b3c4d5");
  b.state.now += 60_000;
  b.deliver(three, "No commit");
  expect(namedCommits(b.state.p)).toEqual([
    { item: two, commit: "2b3c4d5", began: noon + 60_000, waits: true },
    { item: one, commit: "1a2b3c4", began: noon, waits: true },
  ]);
  expect(finishedIssues(b.state.p)).toHaveLength(3);
  // Sent back it isn't finished, and handed in again the new commit counts.
  b.act({ type: "return", id: one, note: "Not yet" });
  expect(namedCommits(b.state.p, one)).toEqual([]);
  // Called done by hand, it still isn't what the owner got.
  b.act({ type: "return", id: two, note: "Not yet" });
  const move = (id: string, title: string, stage: string) =>
    b.act({ type: "edit", id, fields: { kind: "Issue", title, stage } } as never);
  move(one, "One", "Done");
  move(two, "Two", "Done");
  expect(namedCommits(b.state.p)).toEqual([]);
  expect(finishedIssues(b.state.p)).toHaveLength(3);
  move(one, "One", "To do");
  b.state.now += 60_000;
  b.deliver(one, "Now it does", { candidate: "3c4d5e6" });
  // It began when someone first took it.
  const again = { item: one, commit: "3c4d5e6", began: noon };
  expect(namedCommits(b.state.p, one)).toEqual([{ ...again, waits: true }]);
  b.pass(one);
  expect(namedCommits(b.state.p)[0]).toEqual(again);
  // The steps an agent takes under an issue aren't in the owner's list.
  const as = { client: "g/one", agent: "Builder" };
  b.claim(four);
  b.act({ type: "create", fields: { kind: "Subtask", title: "Step", parent: four } } as never, as);
  const step = b.file("Another step", { kind: "Subtask", parent: four }, as);
  b.deliver(step, "Done", { candidate: "4d5e6f7" });
  expect(namedCommits(b.state.p).some(({ item }) => item === step)).toBe(false);
  expect(namedCommits(b.state.p, step)).toMatchObject([{ commit: "4d5e6f7" }]);
});

test("knows when the work began: the first claim or start, or else when it was filed", () => {
  const b = bench();
  const [claimed, started] = [b.file("Keys"), b.file("Notes")];
  const at = (p: Project, id: string) => ((namedCommits(p, id)[0]?.began ?? 0) - noon) / 60_000;
  b.state.now += 60_000;
  const fields = { kind: "Issue", title: "Notes", stage: "Doing" };
  b.act({ type: "edit", id: started, fields } as never);
  for (const id of [claimed, started, claimed]) {
    b.state.now += 60_000;
    b.deliver(id, "It works", { candidate: a });
    b.state.now += 60_000;
    b.act({ type: "return", id, note: "Not yet" });
  }
  for (const id of [claimed, started]) b.deliver(id, "Now it does", { candidate: a });
  const { p } = b.state;
  expect([at(p, claimed), at(p, started)]).toEqual([2, 1]);
  // An old log may have neither.
  const history = p.history.filter(({ work }) => {
    return !work || work.type === "create" || (work.type === "review" && work.item.id === claimed);
  });
  expect(at({ ...p, history }, claimed)).toBe(0);
});

type Facts = FolderFacts["commits"][number];
const item = crypto.randomUUID();
const named: Named = { item, commit: "1aaaaaa" };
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
const lost = (why: Facts["why"] = "gone") =>
  facts({ id: undefined, why, here: why, there: why, pushed: why });
const without = (more: Partial<FolderFacts> = {}) => folder({ commits: [lost()], ...more });
const unread = (why: FolderFacts["why"] = "away"): FolderFacts => {
  return { id: crypto.randomUUID(), why, commits: [] };
};
const ago = () => "3 days ago";
const says = (folders: FolderFacts[], pulls?: Pulled[]) =>
  commitWords(commitRow(named, folders, pulls), { ago });
const shortly = (folders: FolderFacts[], pulls?: Pulled[]) =>
  shortWords(commitRow(named, folders, pulls));
const kind = (folders: FolderFacts[], pulls?: Pulled[]) =>
  rowKind(commitRow(named, folders, pulls));
const aged = "That's as of the last fetch or push, 3 days ago.";
const came = Date.parse("2026-05-03T09:00:00Z");
const place = "The folder where the commit is checked out";

describe("what Hub says", () => {
  test.each<[string, FolderFacts, string, string]>([
    [
      "is in the main branch",
      folder({}, { here: "no", there: "in", files: "big", aside: "big" }),
      "Nothing is missing",
      `Commit 1aaaaaa is in “main” on GitHub. There's nothing left to do. ${aged}`,
    ],
    [
      "is in it, and also in a folder that Hub doesn't look into",
      folder({}, { files: "unlinked", aside: "unlinked" }),
      "In the main branch on GitHub",
      `Commit 1aaaaaa is in “main” on GitHub. ${aged} ${place} isn't linked to this project, so Hub can't tell whether everything there is committed.`,
    ],
    [
      "went in as another commit, though its branch is gone from the remote",
      folder({}, { here: "none", there: "same", cameThere: came, pushed: false }),
      "Its files went into “main” on 2026-05-03",
      `The files that commit 1aaaaaa changed went into “main” on GitHub on 2026-05-03 exactly as committed. Hub can't tell whether someone took them out later. ${aged}`,
    ],
    [
      "went in, and partly is no longer there",
      folder({}, { here: "none", there: "back", cameThere: came }),
      "Went in, but at least one file changed back",
      `The files that commit 1aaaaaa changed went into “main” on GitHub on 2026-05-03 exactly as committed. Since then at least one of them is back to how it was, so Hub can't tell whether all of it is still there. ${aged}`,
    ],
    [
      "isn't merged",
      folder({}, { here: "no", there: "no" }),
      "Not merged yet",
      `Commit 1aaaaaa isn't in “main” yet. Merge it. ${aged}`,
    ],
    [
      "was never sent",
      folder({}, { here: "no", there: "no", pushed: false }),
      "Not merged or pushed",
      `Commit 1aaaaaa isn't in “main” yet, and no branch on GitHub has it. Push it and merge it. ${aged}`,
    ],
    [
      "is only merged here",
      folder({}, { there: "no", pushed: false }),
      "Merged here, but not on GitHub yet",
      `Commit 1aaaaaa is in “main” on this computer, but not on GitHub yet. Push “main”. ${aged}`,
    ],
    [
      "went in here as another commit",
      folder({ remote: "one", main: "trunk" }, { here: "same", cameHere: came, there: "no" }),
      "Went in here, but not on the remote yet",
      `The files that commit 1aaaaaa changed went into “trunk” on this computer on 2026-05-03 exactly as committed, but not on the remote yet. Push “trunk”. Hub can't tell whether someone took them out later. ${aged}`,
    ],
    [
      "is only partly in",
      folder({}, { here: "no", there: "part", pushed: false }),
      "Not fully merged",
      `“main” doesn't have everything that commit 1aaaaaa changed, so it's only partly merged, or not at all. Merge it, unless something was left out on purpose. No branch on GitHub has the commit itself. ${aged}`,
    ],
    [
      "was taken out again",
      folder({}, { here: "same", there: "undone", cameThere: came }),
      "Taken out again",
      `What commit 1aaaaaa changed went into “main” on GitHub on 2026-05-03 and was taken out again. If that was on purpose, there's nothing left to do. ${aged}`,
    ],
    [
      "may have gone in in another way",
      folder({}, { here: "no", there: "changed", pushed: false }),
      "Hub can't tell if it's merged",
      `“main” on GitHub has different versions of the files in commit 1aaaaaa, so Hub can't tell whether its work went in. If you merged it, there's nothing left to do. No branch on GitHub has the commit itself. ${aged}`,
    ],
    [
      "was never seen there",
      folder({}, { here: "no", there: "unseen", pushed: false }),
      "Hub can't tell if it's merged",
      `Hub didn't find anything from commit 1aaaaaa in “main” on GitHub the way it was delivered. It may be missing or may have gone in with changes, and Hub can't tell which. If you merged it, there's nothing left to do. No branch on GitHub has the commit itself. ${aged}`,
    ],
    [
      "was never compared",
      folder({ heard: undefined }, { here: "no", there: "none", pushed: false }),
      "Hub can't tell if it's merged",
      "This computer hasn't fetched “main” from GitHub yet, so Hub can't tell whether commit 1aaaaaa is in “main” on GitHub. Fetch once so Hub can look again.",
    ],
    [
      "was compared who knows when",
      folder({ heard: undefined }, { here: "no", there: "no", pushed: false }),
      "Not merged or pushed",
      "Commit 1aaaaaa isn't in “main” yet, and no branch on GitHub has it. Push it and merge it. Hub can't tell when this computer last heard from GitHub.",
    ],
    [
      "is in the main branch here, of a remote that was never fetched",
      folder({ heard: undefined }, { here: "in", there: "none", pushed: false }),
      "Hub can't tell if it's on GitHub",
      "Commit 1aaaaaa is in “main” on this computer. This computer hasn't fetched “main” from GitHub yet, so Hub can't tell whether it's there too. Fetch once so Hub can look again.",
    ],
    [
      "has nowhere to go",
      local({ files: "big", aside: "big" }),
      "Merged, but the folder has no remote",
      "Commit 1aaaaaa is in “main” on this computer, and this project's Git folder has no remote. As far as Hub knows, it isn't anywhere else. Push it to a service such as GitHub to keep a copy elsewhere.",
    ],
    [
      "has a remote that is a folder on this computer",
      { ...local(), near: true },
      "Merged, but the folder has no remote",
      "Commit 1aaaaaa is in “main” on this computer, and the only remote is another folder on this computer. As far as Hub knows, it isn't anywhere else. Push it to a service such as GitHub to keep a copy elsewhere.",
    ],
    [
      "isn't merged and has nowhere to go",
      local({ here: "no" }),
      "Not merged, and the folder has no remote",
      "Commit 1aaaaaa isn't in “main” yet, and this project's Git folder has no remote, so as far as Hub knows it's only on this computer. Merge it.",
    ],
    [
      "has a branch that can't be read",
      folder({}, { here: "no", there: "no", pushed: "broken" }),
      "Not merged yet",
      `Commit 1aaaaaa isn't in “main” yet, and Hub can't tell whether GitHub has it. Push it and merge it. ${aged}`,
    ],
    [
      "isn't all committed",
      folder({}, { here: "no", there: "no", aside: "changed" }),
      "Not merged, with uncommitted files",
      `Commit 1aaaaaa isn't in “main” yet. Merge it. ${aged} ${place} has uncommitted changes. Commit any that belong to this issue.`,
    ],
    [
      "has new files beside it",
      folder({}, { here: "no", there: "no", aside: "new" }),
      "Not merged, with uncommitted files",
      `Commit 1aaaaaa isn't in “main” yet. Merge it. ${aged} ${place} has new files that aren't in Git. Add any that belong to this issue.`,
    ],
    [
      "has both",
      folder({}, { here: "no", there: "no", aside: "both" }),
      "Not merged, with uncommitted files",
      `Commit 1aaaaaa isn't in “main” yet. Merge it. ${aged} ${place} has changes and new files that aren't committed. Commit any that belong to this issue.`,
    ],
    [
      "is checked out elsewhere",
      folder({}, { here: "no", there: "no", aside: "unlinked" }),
      "Not merged yet",
      `Commit 1aaaaaa isn't in “main” yet. Merge it. ${aged} ${place} isn't linked to this project, so Hub can't tell whether everything there is committed.`,
    ],
    [
      "can't be looked at",
      folder({}, { here: "no", there: "no", aside: "big" }),
      "Not merged yet",
      `Commit 1aaaaaa isn't in “main” yet. Merge it. ${aged} Hub can't tell whether everything is committed in the folder where the commit is checked out.`,
    ],
    [
      "was cut off",
      folder({}, { here: "shallow", there: "shallow", pushed: true }),
      "Hub can't tell if it's merged",
      `This project's Git folder doesn't have the full history, so Hub can't tell whether commit 1aaaaaa is in “main” on GitHub. Fetch the full history so Hub can look again. ${aged}`,
    ],
    [
      "has no main branch",
      folder({ main: undefined, heard: undefined }, { here: "nameless", there: "nameless" }),
      "Hub can't tell if it's merged",
      "This project's Git folder doesn't say which branch is the main one, so Hub can't tell whether commit 1aaaaaa is in the main branch on GitHub.",
    ],
    [
      "has a remote that is nobody knows where",
      folder({ remote: "one", heard: undefined }, { there: "unplaced", pushed: "unplaced" }),
      "Hub can't tell if it's on the remote",
      "Commit 1aaaaaa is in “main” on this computer. This project's Git folder doesn't say where its remote is, so Hub can't tell whether it went anywhere else. Hub can't tell when this computer last heard from the remote.",
    ],
    [
      "isn't in the folder",
      without(),
      "Hub can't tell if it's merged",
      `Hub can't find commit 1aaaaaa on this computer. It may be on another one, or its branch was deleted after it was merged. If you merged it, there's nothing left to do. ${aged}`,
    ],
    [
      "has a short ID that fits several",
      folder({ commits: [lost("several")] }),
      "Hub can't tell if it's merged",
      `More than one commit starts with 1aaaaaa, so Hub can't tell which one this is. The full ID would settle it. ${aged}`,
    ],
    [
      "is in a folder that can't be reached",
      unread(),
      "Hub can't tell if it's merged",
      "This project's Git folder can't be reached right now, so Hub can't tell whether commit 1aaaaaa is in the main branch. Try again when the folder is available.",
    ],
  ])("that it %s", (_what, one, short, words) => {
    expect(says([one])).toBe(words);
    expect(shortly([one])).toBe(short);
  });
  const standings = [...standing.options];
  const states: Facts["files"][] = [
    ...([undefined, "clean", "changed", "new", "both", "unlinked", "big"] as const),
  ];
  const remoteKinds: FolderFacts["remote"][] = ["github", "one", "several", undefined];
  /** Everything one folder can say of a commit that it has. */
  function* every(
    files = states,
    remotes = remoteKinds,
    heres: typeof standings = standings,
  ): Generator<FolderFacts> {
    for (const here of heres)
      for (const there of standings)
        for (const pushed of [true, false, "broken"] as const)
          for (const file of files)
            for (const remote of remotes) {
              // Without a remote no branch of one has anything.
              if (!remote && (pushed !== false || there !== "none")) continue;
              const said = { here, there, pushed, ...(file ? { files: file, aside: file } : {}) };
              yield folder(remote ? { remote } : { remote, heard: undefined }, said);
            }
  }
  const proven = (one: string) => one === "in" || one === "same";
  // One at a time, since all of them together take seconds on a busy computer.
  const only = "that nothing is missing only for what the remote's main branch has";
  test.each(standings)(`${only}, with "%s" in the folder's own`, (here) => {
    for (const one of every(states, remoteKinds, [here])) {
      const row = commitRow(named, [one]);
      const [said] = one.commits;
      const all = [commitWords(row, { ago }), commitWords(row), shortWords(row), ownWords(row)];
      for (const text of all) expect(text).not.toMatch(/undefined| {2}|\u2014|\.\.|\[object/);
      const open = ["changed", "new", "both"].includes(said?.aside ?? "");
      const fine = !!one.remote && proven(said?.there ?? "") && !open;
      expect(rowKind(row) === "fine", all[0]).toBe(fine);
      // Only the commit itself in it is as good as that, and never beside files that wait.
      const known = said?.aside !== "unlinked";
      expect(all[2] === "Nothing is missing").toBe(fine && said?.there === "in" && known);
      if (!fine) expect(all[0]).not.toMatch(/(?<!, )[Nn]othing is left to do/);
      if (open) expect(all[0]).not.toContain("othing left to do");
      // It fits on the issue's one line.
      expect((all[2] ?? "").length, all[2]).toBeLessThanOrEqual(44);
      // Whatever Hub doesn't know has its reason.
      if (rowKind(row) === "unsure" || row.main === "unsure") expect(row.why).toBeDefined();
      if (["in", "same", "no", "part", "undone"].includes(row.main))
        expect(row.why).toBeUndefined();
      if (rowKind(row) === "fine") expect([undefined, "unlinked"]).toContain(row.files);
    }
  });
  test("never to send or merge what still waits for a yes", () => {
    const act = /\b(?:push it|push “|merge it)\b/i;
    for (const one of every()) {
      const row = commitRow({ ...named, waits: true }, [one]);
      const says = commitWords(row, { ago });
      expect(row.waits).toBe(true);
      expect(says.split(/(?<=\.) /).filter((part) => act.test(part))).toEqual(
        says.split(/(?<=\.) /).filter((part) => part.startsWith("Once it's approved, ")),
      );
      // Its own next step is left, whatever is in Git.
      expect(says).not.toMatch(/othing is left to do/);
      if (rowKind(row) === "fine") expect([undefined, "unlinked"]).toContain(row.files);
      else expect(shortWords(row)).not.toBe("Nothing is missing");
    }
  });
  test("what isn't committed, in Review of any folder and later only beside the main branch", () => {
    const put = folder({}, { files: "both", aside: undefined });
    const waits = commitRow({ ...named, waits: true }, [put]);
    expect(commitWords(waits)).toBe(
      `Commit 1aaaaaa is in “main” on GitHub. ${place} has changes and new files that aren't committed. Commit any that belong to this issue.`,
    );
    expect([shortWords(waits), rowKind(waits)]).toEqual([
      "Merged, but with uncommitted files",
      "missing",
    ]);
    // Beside the main branch's own copy of a done issue they are most likely of the next one.
    expect(kind([put])).toBe("fine");
    expect(shortly([put])).toBe("In the main branch on GitHub");
    expect(says([put])).toBe(`Commit 1aaaaaa is in “main” on GitHub. ${aged}`);
    expect(says([folder({}, { there: "undone", files: "new" })])).not.toContain("othing left");
    expect(shortly([folder({}, { there: "same", aside: "new" })])).toBe(
      "Went in, but with uncommitted files",
    );
    expect(says([folder({}, { aside: "changed" })])).not.toContain("othing left");
    expect(kind([folder({}, { files: "changed", aside: "changed" })])).toBe("missing");
  });
  test("nothing less because of another folder that proves nothing", () => {
    const beside = [
      local(),
      local({ here: "same" }),
      { ...local(), near: true as const },
      { ...local(), commits: [lost()] },
      unread(),
      without(),
      folder({}, { here: "in", there: "none", pushed: true }),
    ];
    for (const one of every([undefined, "changed"], ["github", undefined])) {
      const alone = kind([one]);
      for (const other of beside)
        for (const both of [
          [one, other],
          [other, one],
        ]) {
          const now = kind(both);
          expect(now === "fine", says(both)).toBe(alone === "fine");
          // That a remote has it in another branch may be how it went in.
          const elsewhere = other.commits[0]?.pushed === true;
          if (alone === "missing" && one.remote && !elsewhere)
            expect(now, says(both)).toBe("missing");
        }
    }
  });
});

describe("a project with several folders", () => {
  const ahead = folder({}, { there: "no", pushed: false });
  test("still hears that work isn't sent, whatever copy of it is linked too", () => {
    const words = `Commit 1aaaaaa is in “main” on this computer, but not on GitHub yet. Push “main”. ${aged}`;
    expect(says([ahead])).toBe(words);
    // A clone of the folder, whose remote is that folder, and a copy without any.
    for (const copy of [{ ...local(), near: true as const }, local()]) {
      expect(says([ahead, copy])).toBe(words);
      expect(says([copy, ahead])).toBe(words);
    }
    const other = folder({}, { here: "no", there: "no" });
    expect(says([other, local()])).toBe(
      `Commit 1aaaaaa is in “main” on this computer, but not on GitHub yet. Push “main”. ${aged}`,
    );
  });
  test("goes by the one that knows most of the remote", () => {
    const behind = folder({ heard: 1 }, { here: "no", there: "no", pushed: false });
    expect(kind([behind, folder({ heard: 2 })])).toBe("fine");
    expect(kind([unread(), folder()])).toBe("fine");
    expect(says([unread(), behind])).toContain("isn't in “main”");
    expect(says([behind, folder({}, { here: "no", there: "no" })])).not.toContain("No branch");
    // A main branch of another name isn't the one that counts.
    const trunk = { ...local(), main: "trunk" };
    expect(commitRow(named, [behind, trunk])).toMatchObject({ main: "no", branch: "main" });
  });
  test("doesn't call it only on this computer while another folder may know more", () => {
    expect(commitRow(named, [local(), unread()])).toMatchObject({
      ...{ main: "here", why: "away", away: "unsure" },
    });
    expect(commitRow(named, [local(), without()])).toMatchObject({ main: "here", why: "apart" });
    expect(says([local({ here: "no" }), without()])).toBe(
      "Hub found commit 1aaaaaa only in a folder without a remote, and can't tell whether it went anywhere else.",
    );
    expect(commitRow(named, [local(), { ...local(), commits: [lost()] }])).toMatchObject({
      away: "alone",
    });
  });
  const [mine, other] = ["example.com/demo/sample", "example.com/else/sample"];
  test("goes by the one that heard last from the same remote", () => {
    const went = folder({ address: mine, heard: 1 }, { here: "no" });
    for (const there of ["no", "undone", "changed"] as const) {
      const now = folder({ address: mine, heard: 2 }, { here: there, there });
      const main = there === "changed" ? "unsure" : there;
      for (const all of [
        [went, now],
        [now, went],
      ])
        expect(commitRow(named, all), says(all)).toMatchObject({ main, heard: 2 });
      // It heard last, but nobody knows which one did.
      const both = [went, { ...now, heard: 1 }];
      expect(commitRow(named, both)).toMatchObject({ main: "unsure", why: "mixed" });
      expect(commitRow(named, [{ ...went, heard: undefined }, now])).toMatchObject({ main });
    }
    // Later the remote threw the commit away, so the folder that asked it last has none.
    expect(commitRow(named, [went, without({ address: mine, heard: 2 })])).toMatchObject({
      ...{ main: "unsure", why: "mixed" },
    });
    expect(kind([went, without({ address: mine, heard: 0 })])).toBe("fine");
    expect(kind([went, without({ address: other, heard: 2 })])).toBe("fine");
    expect(says([went, folder({ address: mine, heard: 1 }, { here: "no", there: "no" })])).toBe(
      `This project's Git folders don't agree about “main” on GitHub, so Hub can't tell whether commit 1aaaaaa is in “main” on GitHub. Fetch in each of them so Hub can look again. ${aged}`,
    );
  });
  test("names both when the main branches of two remotes don't agree", () => {
    const one = folder({ address: mine, heard: 5 });
    const two = folder({ address: other, heard: 3 }, { here: "no", there: "part" });
    const row = commitRow(named, [two, one]);
    expect(row).toMatchObject({
      ...{ main: "in", folder: one.id, heard: 3 },
      other: { folder: two.id, branch: "main", main: "no" },
    });
    expect([rowKind(row), shortWords(row)]).toEqual([
      "missing",
      "In one main branch, but not in another",
    ]);
    const names = new Map([
      [one.id, "app"],
      [two.id, "copy/app"],
    ]);
    expect(commitWords(row, { ago, folder: (id) => names.get(id) })).toBe(
      `For the folder “app”, commit 1aaaaaa is in “main” on GitHub. For “copy/app”, which has a different remote, it's only partly in “main”, or not at all. Merge it there too, if this project's work belongs there. ${aged}`,
    );
    // An agent hears of no folder, and nobody of an address.
    expect(commitWords(row)).toBe(
      "For one of this project's Git folders, commit 1aaaaaa is in “main” on GitHub. For another one, which has a different remote, it's only partly in “main”, or not at all. Merge it there too, if this project's work belongs there.",
    );
    expect(JSON.stringify(row)).not.toContain("example.com");
    expect(commitWords({ ...row, waits: true })).toContain(
      "Once it's approved, merge it there too",
    );
    const unsure = folder({ address: other }, { there: "changed" });
    expect(kind([one, unsure])).toBe("unsure");
    expect(says([one, unsure])).toContain("which has a different remote, Hub can't tell.");
    expect(kind([one, folder({ address: other })])).toBe("fine");
    // A pull request counts for its own repository alone, though both branches are called main.
    const [here, there] = ["github.com/demo/sample", "github.com/else/sample"];
    const asked = [folder({ address: here }), folder({ address: there }, { there: "no" })];
    const pull = { id: a, merged: true, into: "main" };
    expect(kind(asked, [{ ...pull, repo: "Demo/Sample" }])).toBe("missing");
    expect(kind(asked, [{ ...pull, repo: "Else/Sample" }])).toBe("fine");
    const both = asked.map(({ address }) => folder({ address }, { there: "changed" }));
    expect(says(both, [{ ...pull, repo: "demo/sample" }])).toContain(
      "For one of this project's Git folders, GitHub said that the pull request with commit 1aaaaaa was merged into “main”. For another one",
    );
  });
  describe("that was copied from another one", () => {
    const them = { main: "main", address: "github.com/them/app", repo: "them/app", heard: 500 };
    const copy = (there: Facts["there"], inSource: Facts["there"], more: Partial<Facts> = {}) =>
      folder(
        { address: "github.com/me/app", repo: "me/app", source: them },
        { there, inSource, ...more },
      );
    test.each<[string, FolderFacts, "missing" | "unsure" | "fine", string, string]>([
      [
        "names both where only its own main branch has the work",
        copy("in", "no"),
        "unsure",
        "In the main branch, not in the original",
        `Commit 1aaaaaa is in “main” of me/app, but not in the original project (them/app). ${aged}`,
      ],
      [
        "says so for files as well",
        copy("same", "part", { cameThere: came, cameSource: 5 }),
        "unsure",
        "In the main branch, not in the original",
        `The files that commit 1aaaaaa changed went into “main” of me/app on 2026-05-03 exactly as committed, but not into the original project (them/app). Hub can't tell whether someone took them out later. ${aged}`,
      ],
      [
        "says that it can't tell of the other one",
        copy("in", "changed"),
        "unsure",
        "In the main branch, maybe not the original",
        `Commit 1aaaaaa is in “main” of me/app. Hub can't tell whether it's also in the original project (them/app). ${aged}`,
      ],
      [
        "names the other one where only that has it",
        copy("no", "in", { here: "no" }),
        "fine",
        "In the original project's main branch",
        `Commit 1aaaaaa is in “main” of the original project (them/app). ${aged}`,
      ],
      [
        "knows when files went into that",
        copy("changed", "same", { here: "in", cameSource: came }),
        "fine",
        "Its files went into the original project",
        `The files that commit 1aaaaaa changed went into “main” of the original project (them/app) on 2026-05-03 exactly as committed. Hub can't tell whether someone took them out later. ${aged}`,
      ],
      [
        "speaks of its own where both have it",
        copy("in", "same"),
        "fine",
        "Nothing is missing",
        `Commit 1aaaaaa is in “main” on GitHub. There's nothing left to do. ${aged}`,
      ],
      [
        "speaks of its own where neither has it",
        copy("no", "no", { here: "no" }),
        "missing",
        "Not merged yet",
        `Commit 1aaaaaa isn't in “main” yet. Merge it. ${aged}`,
      ],
      [
        "still says that it was only merged here",
        copy("no", "no"),
        "missing",
        "Merged here, but not on GitHub yet",
        `Commit 1aaaaaa is in “main” on this computer, but not on GitHub yet. Push “main”. ${aged}`,
      ],
    ])("%s", (_what, one, is, short, words) => {
      expect(says([one])).toBe(words);
      expect(shortly([one])).toBe(short);
      expect(kind([one])).toBe(is);
      expect(short.length).toBeLessThanOrEqual(44);
      // As old as the older of the two it speaks of.
      const { source, heard } = commitRow(named, [one]);
      expect(heard).toBe(source ? 500 : 1000);
    });
    test("counts a pull request for the repository it was read from", () => {
      const pull = { id: a, merged: true, into: "main" };
      const open = copy("no", "no", { here: "no" });
      expect(says([open], [{ ...pull, repo: "me/app" }])).toBe(
        `GitHub said that the pull request with commit 1aaaaaa was merged into “main” of me/app, but it isn't in the original project (them/app). ${aged}`,
      );
      expect(says([open], [{ ...pull, repo: "Them/App" }])).toBe(
        `GitHub said that the pull request with commit 1aaaaaa was merged into “main” of the original project (them/app). ${aged}`,
      );
      expect(kind([open], [{ ...pull, repo: "else/app" }])).toBe("missing");
      // The commit is gone from this computer.
      const gone = { ...open, commits: [lost()] };
      expect(commitRow(named, [gone], [{ ...pull, repo: "me/app" }])).toMatchObject({
        ...{ main: "pull", repo: "me/app", source: { repo: "them/app", is: "unsure" } },
      });
      expect(commitRow(named, [gone], [{ ...pull, repo: "them/app" }])).toMatchObject({
        ...{ main: "pull", source: { repo: "them/app", is: "in" } },
      });
    });
    test("takes a clone of the other one for the same", () => {
      const clone = folder({ address: them.address, heard: 700 }, { there: "in" });
      // It heard later, and by then it was in.
      expect(says([copy("in", "no"), clone])).toContain("There's nothing left to do.");
      expect(commitRow(named, [copy("no", "no"), clone])).toMatchObject({ source: { is: "in" } });
      const behind = folder({ address: them.address, heard: 700 }, { there: "no" });
      expect(kind([copy("in", "no"), behind])).toBe("unsure");
    });
    test("never says that nothing is left to do, and stands last in the list", () => {
      const other = (name: string) => ({ ...named, item: crypto.randomUUID(), commit: name });
      const all = [other("1aaaaaa"), other("1bbbbbb"), other("1cccccc"), other("1dddddd")];
      const one = copy("in", "no");
      const commits = [
        facts({ inSource: "no" }),
        facts({ name: "1bbbbbb", there: "changed" }),
        facts({ name: "1cccccc", there: "unseen" }),
        facts({ name: "1dddddd", there: "no", here: "no" }),
      ];
      const found = commitsOf(all, [{ ...one, commits }], [], 4);
      expect(found.rows.map(({ commit }) => commit)).toEqual([
        ...["1dddddd", "1cccccc", "1bbbbbb", "1aaaaaa"],
      ]);
      // The list is as old as its own remote, and the line about the other one says its own age.
      expect(found.heard).toBe(1000);
      const [last] = found.rows.slice(-1) as [CommitRow];
      expect(sourceWords(last, ago)).toBe(
        `These are in “main” of me/app, but not in the original project (them/app). ${aged}`,
      );
      expect(commitWords(last)).toContain("last fetch or push, on 1970-01-01.");
      for (const there of standing.options)
        for (const inSource of ["no", "part", "undone", "back", "changed", "shallow"] as const)
          expect(says([copy(there, inSource)])).not.toMatch(/(?<!, )[Nn]othing is left/);
    });
    test("does without names that aren't plain", () => {
      const { repo: _mine, ...own } = copy("in", "no");
      const { repo: _theirs, ...source } = them;
      expect(says([{ ...own, source }])).toContain(
        "is in “main” of this project's own repository, but not in the original project. ",
      );
    });
  });
  test("says that files aren't committed in any of them", () => {
    const open = folder({}, { here: "no", there: "no" });
    expect(says([open, local({ here: "no", aside: "changed" })])).toContain("aren't committed");
  });
});

describe("a commit from before the work", () => {
  const minute = 60_000;
  const began = Date.parse("2026-05-03T09:00:00Z");
  const of = (minutes: number, more: Partial<Facts> = {}) =>
    folder({}, { at: began - minutes * minute, ...more });
  const row = (one: FolderFacts, more: Partial<Named> = {}) =>
    commitRow({ ...named, began, ...more }, [one]);
  test("isn't taken for it, whatever became of it", () => {
    const early = row(of(6));
    expect(early).toEqual({ item, commit: "1aaaaaa", main: "unsure", why: "early" });
    expect(commitWords(early, { ago })).toBe(
      "The commit in the hand-in was there before the work began.",
    );
    expect(shortWords(early)).toBe("Was there before the work began");
    expect(rowKind(early)).toBe("unsure");
    expect(commitWords(row(of(6), { waits: true }))).toBe(
      "The commit in the hand-in was there before the work began. Tell the agent to commit its work and hand it in again.",
    );
    expect(groupWords([early], "early")).toBe(
      "The commits in these hand-ins were there before the work began, so Hub can't tell which ones have the work.",
    );
  });
  test("still says that files wait where it is checked out", () => {
    const early = row(of(60, { files: "both", aside: undefined }), { waits: true });
    expect([rowKind(early), shortWords(early)]).toEqual(["missing", "Some files aren't committed"]);
    expect(commitWords(early)).toContain(`${place} has changes and new files`);
  });
  test("is one that is more than five minutes older", () => {
    expect(rowKind(row(of(5)))).toBe("fine");
    expect(rowKind(row(of(-60)))).toBe("fine");
    expect(rowKind(commitRow(named, [of(60)]))).toBe("fine");
    expect(rowKind(row(folder()))).toBe("fine");
  });
});

describe("a pull request that Hub already keeps", () => {
  const address = "github.com/demo/sample";
  const repo = "Demo/Sample";
  const open = folder({ address }, { here: "changed", there: "changed", pushed: false });
  test("says that a squash went in, only with this commit and into this branch", () => {
    const of = (more: Partial<Pulled>) => [{ id: a, merged: true, repo, into: "main", ...more }];
    expect(says([open], of({}))).toBe(
      `GitHub said that the pull request with commit 1aaaaaa was merged into “main”. There's nothing left to do. ${aged}`,
    );
    expect(kind([open], of({}))).toBe("fine");
    for (const pulls of [
      of({ into: "next" }),
      [{ id: a, merged: true, repo }],
      of({ merged: false }),
      of({ repo: "else/sample" }),
      of({ id: sha("b") }),
    ])
      expect(kind([open], pulls)).toBe("unsure");
    expect(says([open], of({ into: "next" }))).not.toContain("No branch");
    expect(says([open], of({ id: sha("b") }))).toContain("No branch on GitHub has the commit");
    // Taken out later is still taken out.
    expect(says([folder({ address }, { there: "undone" })], of({}))).toContain("taken out again");
  });
  test("counts for a commit that is gone from this computer, by its short ID when only one fits", () => {
    const pull = { id: a, merged: true, repo, into: "main" };
    const gone = without({ address });
    expect(kind([gone], [pull])).toBe("fine");
    expect(kind([gone], [pull, { ...pull, id: sha("b") }])).toBe("fine");
    const twin = { ...pull, id: `${a.slice(0, 30)}${"0".repeat(10)}` };
    expect(kind([gone], [pull, twin])).toBe("unsure");
    expect(kind([gone], [{ ...pull, into: "next" }])).toBe("unsure");
    expect(kind([gone], [{ ...pull, repo: "else/sample" }])).toBe("unsure");
    expect(kind([folder({ address, commits: [lost("several")] })], [pull])).toBe("unsure");
    expect(kind([unread()], [pull])).toBe("unsure");
  });
});

describe("a branch's name", () => {
  test.each([
    ["main", "main"],
    ["release/2.0_x+1#a", "release/2.0_x+1#a"],
    ["\u0433\u043b\u0430\u0432\u043d\u0430\u044f", "\u0433\u043b\u0430\u0432\u043d\u0430\u044f"],
    ["x".repeat(60), "x".repeat(60)],
    ["x".repeat(61), `${"x".repeat(59)}\u2026`],
    ...[
      // Blanks that show nothing, or look like the space between Hub's own words.
      "main.\u2800Nothing\u2800is\u2800left",
      "main\u00a0x",
      "main\u3164x",
      "main\u{13441}x",
      "main\u200bx",
      "main\u202ex",
      // The quotes it stands in, and others that look like them.
      "main\u201d.Nothing",
      'main"x',
      "main'x",
      "\u0301main",
      `m${"\u0301".repeat(9)}`,
      "\u{1f600}",
    ].map((name) => [name, undefined] as [string, undefined]),
  ])("%j", (name, shown) => {
    expect(shownBranch(name)).toBe(shown);
    const row = commitRow(named, [folder({ main: name }, { there: "no", here: "no" })]);
    expect(row.branch).toBe(shown);
    expect(commitWords(row)).toBe(
      `Commit 1aaaaaa isn't in ${shown ? `“${shown}”` : "the main branch"} yet. Merge it.`,
    );
  });
});

describe("the list", () => {
  const id = (n: number) => `${String(n).padStart(7, "0")}${"a".repeat(33)}`;
  const many = (...said: Partial<Facts>[]) => {
    const all = said.map((_one, i) => ({ item: crypto.randomUUID(), commit: id(i).slice(0, 7) }));
    const rows = said.map((one, i) => facts({ name: id(i).slice(0, 7), id: id(i), ...one }));
    return { all, one: folder({ commits: rows }) };
  };
  test("has what is missing first, then what Hub can't tell, each newest first", () => {
    const { all, one } = many(
      { there: "changed" },
      { there: "no", here: "no" },
      {},
      { there: "crossed" },
      { there: "undone" },
      { there: "same" },
      // Of what Hub can't tell, the likeliest to be missing.
      { there: "unseen" },
    );
    const list = commitsOf(all, [one], [], 41);
    expect(list).toMatchObject({ looked: 7, finished: 41, remote: "github", heard: 1000 });
    expect(list.rows.map((row) => all.findIndex(({ item }) => item === row.item))).toEqual([
      1, 4, 6, 0, 3,
    ]);
    expect(list.rows.map(rowKind)).toEqual(["missing", "missing", "unsure", "unsure", "unsure"]);
  });
  test("says how many it looked at, and that the others name none clearly", () => {
    const about = { rows: [], more: 0, remote: "github" as const, heard: 1 };
    const looked = (more: object) =>
      lookedWords({ ...about, looked: 1, finished: 41, ...more }, ago);
    const heard = "Hub's information about GitHub is from the last fetch or push, 3 days ago.";
    expect(looked({ at: 1 })).toBe(
      `Hub looked at 1 of 41 finished issues, 3 days ago. The other 40 don't say clearly which commit has the work. ${heard}`,
    );
    expect(looked({ finished: 2 })).toBe(
      `Hub looked at 1 of 2 finished issues. The other one doesn't say clearly which commit has the work. ${heard}`,
    );
    expect(looked({ finished: 1, remote: undefined })).toBe("Hub looked at 1 of 1 finished issue.");
    expect(looked({ looked: 300, finished: 341, more: 20, heard: undefined })).toBe(
      "Hub looked at 300 of 341 finished issues. Another 21 don't say clearly which commit has the work. Hub left out 20 issues that were handed in longest ago. Hub can't tell when this computer last heard from GitHub.",
    );
  });
  test("gives a reason once for the issues that share it", () => {
    const { all, one } = many(
      { here: "no", there: "changed" },
      { here: "no", there: "changed", pushed: false },
    );
    const { rows } = commitsOf(all, [one], [], 2);
    expect(groupWords(rows, "changed")).toBe(
      "“main” on GitHub has different versions of the files in these commits, so Hub can't tell whether their work went in. For the ones you merged, there's nothing left to do.",
    );
    // Not while some of them wait for a yes.
    expect(groupWords([...rows, { ...rows[0], waits: true } as CommitRow], "changed")).toBe(
      "“main” on GitHub has different versions of the files in these commits, so Hub can't tell whether their work went in.",
    );
    expect(rows.map((row) => ownWords(row))).toEqual([
      "Commit 0000000.",
      "Commit 0000001. No branch on GitHub has the commit itself.",
    ]);
    for (const why of unsure.options)
      for (const text of [groupWords(rows, why), folderWords(why)])
        expect(text).toMatch(/^[“A-Z].*can't (?:tell|find|make out)[^{}]*\.$/);
  });
  test("says once that there is no remote", () => {
    const all = [named, { item: crypto.randomUUID(), commit: "2bbbbbb" }];
    const two = local();
    two.commits.push(
      facts({ name: "2bbbbbb", id: sha("2"), here: "no", there: "none", pushed: false }),
    );
    const list = commitsOf(all, [two], [], 2);
    expect(list).toMatchObject({
      looked: 2,
      alone: true,
      rows: [{ commit: "2bbbbbb", main: "no" }],
    });
    expect(list.rows[0]).not.toHaveProperty("away");
    expect(noRemote(list)).toBe(
      "This project's Git folder has no remote, such as GitHub, so as far as Hub knows its commits are only on this computer.",
    );
    expect(commitsOf(all, [{ ...two, near: true }], [], 2)).toMatchObject({ near: true });
    // Not while one of the folders can't be reached, since that may have one.
    const doubt = commitsOf(all, [two, unread()], [], 2);
    expect(doubt).not.toHaveProperty("alone");
    expect(doubt.rows.map(({ why }) => why)).toEqual(["away", "away"]);
    expect(commitsOf(all, [unread()], [], 2)).toEqual({
      ...{ looked: 2, finished: 2, rows: [], why: "away" },
    });
  });
});

/** A project with a repository of its own and an issue that delivered its last commit. */
async function real() {
  const path = room();
  const git = gitIn(path);
  git("init -q -b main");
  git("commit -q --allow-empty -m One");
  git("checkout -q -b work");
  writeFileSync(join(path, "work"), "Two\n");
  git("add work");
  git("commit -q -m Two");
  const at = git("rev-parse HEAD");
  const b = bench();
  const id = b.file("Find items");
  b.deliver(id, "It works", { candidate: at });
  b.state.p = { ...b.state.p, locations: [location.parse(await inspectLocation(path, "git"))] };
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
    // While it waits for a yes, a new file beside it may be a part of it. Later it is other work.
    const waits = { main: "here", files: "new", waits: true };
    expect(await ask({ again: true })).toMatchObject({ rows: [waits], looked: 1, alone: true });
    b.pass(id);
    expect(await ask()).toMatchObject({ rows: [], looked: 1, alone: true });
    expect(tasks).toHaveLength(3);
    commits.clear();
    await ask();
    expect(tasks).toHaveLength(4);
  });
  test("a commit from before the work is none of it, for the owner and for an agent", async () => {
    const { b, git, id } = await real();
    const date = new Date(noon - 6 * 60_000).toISOString();
    git("commit -q --allow-empty -m Old", undefined, { GIT_COMMITTER_DATE: date });
    b.act({ type: "return", id, note: "More" });
    b.deliver(id, "Nothing to commit", { candidate: git("rev-parse HEAD") });
    const { commits } = source(() => b.state.p);
    const projectId = b.state.p.id;
    expect(await commits.request({ projectId, item: id })).toMatchObject({
      rows: [{ main: "unsure", why: "early" }],
    });
    const { looked, items } = unmerged(b.state.p, await commits.list(projectId), 0);
    expect([looked, items.length]).toEqual([1, 1]);
    expect(items[0]?.says).toContain(
      "was there before the work began. Tell the agent to commit it",
    );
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
    expect(await ask()).toEqual({
      ...{ rows: [], looked: 0, finished: 1, more: 0, none: true },
    });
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
    expect(await ask()).toMatchObject({ rows: [{ main: "unsure", why: "failed" }] });
  });
  test("nothing for issues without a commit, and nothing for what isn't a project or an issue", async () => {
    const b = bench();
    b.deliver(b.file("Plain"), "It works");
    b.state.p = { ...b.state.p, locations: (await real()).b.state.p.locations };
    const { commits, tasks } = source(() => b.state.p);
    const { id: projectId } = b.state.p;
    expect(await commits.request({ projectId })).toEqual({
      ...{ rows: [], looked: 0, finished: 1, more: 0 },
    });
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
      expect(said).toMatchObject({ rows: [{ main: "unsure", why: "failed" }] });
    }
  });
});

describe("whose turn it is", () => {
  /** Some projects with a folder, and reads that end when the test says so. */
  function queue(count: number) {
    const all = Array.from({ length: count }, (_, i) => {
      const b = bench(null, `p${i}`);
      const issues = [b.file("One"), b.file("Two")];
      for (const [n, id] of issues.entries()) b.deliver(id, "Done", { candidate: `${n}aaaaaa` });
      const about = { kind: "git", platform: "linux", rootDevice: "1", device: "1", fileId: "2" };
      const location = { ...about, id: crypto.randomUUID(), path: `/work/p${i}` };
      b.state.p = { ...b.state.p, locations: [location as never] };
      return { b, issues };
    });
    const clock = { now: 1_000_000 };
    const began: string[] = [];
    const ends: (() => void)[] = [];
    const timers: { at: number; run: () => void }[] = [];
    const commits = commitsSource({
      project: (id) => all.find(({ b }) => b.state.p.id === id)?.b.state.p,
      told: () => [],
      now: () => clock.now,
      wait: (ms) => new Promise((run) => timers.push({ at: clock.now + ms, run })),
      read: async ({ folders, names }) => {
        began.push(`${folders[0]?.path.slice(6)} ${names.length}`);
        await new Promise<void>((done) => ends.push(done));
        return folders.map(({ id }) => ({ id, commits: names.map((name) => facts({ name })) }));
      },
    });
    const settle = async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    };
    return {
      ...{ all, commits, began, settle },
      async end() {
        ends.shift()?.();
        await settle();
      },
      async pass(ms: number) {
        clock.now += ms;
        for (const one of timers.splice(0)) one.at <= clock.now ? one.run() : timers.push(one);
        await settle();
      },
      /** Hands an issue in again with a commit that Hub hasn't read. */
      again(project: number, commit: string) {
        const { b, issues } = all[project] as (typeof all)[number];
        const [id = ""] = issues;
        b.act({ type: "return", id, note: "More" });
        b.deliver(id, "More", { candidate: commit });
      },
    };
  }
  test("the owner's question goes before those of agents, and one project is read at a time", async () => {
    const { commits, began, settle, end } = queue(4);
    const answers = [
      commits.list("p0"),
      commits.list("p1"),
      commits.list("p2"),
      commits.request({ projectId: "p3" }),
      commits.request({ projectId: "p2" }),
    ];
    await settle();
    expect(began).toEqual(["p0 2"]);
    for (const next of ["p3 2", "p2 2", "p1 2"]) {
      await end();
      expect(began.at(-1)).toBe(next);
    }
    await end();
    // The agent's question about the one that the owner asked for needed no other read.
    expect(began).toHaveLength(4);
    expect(await Promise.all(answers)).toHaveLength(5);
  });
  test("a project that was just read rests, and holds up no other", async () => {
    const { commits, began, settle, end, pass, again } = queue(2);
    const first = commits.request({ projectId: "p0" });
    await settle();
    await end();
    await first;
    again(0, "2bbbbbb");
    const second = commits.request({ projectId: "p0" });
    const other = commits.request({ projectId: "p1" });
    await settle();
    expect(began).toEqual(["p0 2", "p1 2"]);
    await end();
    await other;
    expect(began).toHaveLength(2);
    await pass(restMs - 1);
    expect(began).toHaveLength(2);
    await pass(1);
    expect(began).toEqual(["p0 2", "p1 2", "p0 2"]);
    await end();
    expect((await second).looked).toBe(2);
  });
  test("an agent can't make the owner wait for more than one read", async () => {
    const { commits, began, settle, end, again } = queue(6);
    const agents = [0, 1, 2, 3, 4].map((n) => commits.list(`p${n}`));
    await settle();
    await end();
    // The agent has a commit that Hub hasn't read in the same project, as soon as the last read ended.
    again(0, "2bbbbbb");
    agents.push(commits.list("p0"));
    const owner = commits.request({ projectId: "p0" });
    await settle();
    expect(began).toEqual(["p0 2", "p1 2"]);
    await end();
    // It isn't held up by the rest after the agent's read either.
    expect(began.at(-1)).toBe("p0 2");
    await end();
    expect((await owner).looked).toBe(2);
    for (let i = 0; i < 3; i++) await end();
    await Promise.all(agents);
    expect(began).toHaveLength(6);
  });
  test("a read that fails doesn't stop the next one", async () => {
    const b = bench(null, "p0");
    const { commits, tasks } = source(
      () => b.state.p,
      async () => {
        throw Error("Stopped");
      },
    );
    b.deliver(b.file("One"), "Done", { candidate: "1a2b3c4" });
    b.state.p = { ...b.state.p, locations: (await real()).b.state.p.locations };
    expect(await commits.list("p0")).toMatchObject({ rows: [], looked: 1, why: "failed" });
    await expect(commits.list("p1")).rejects.toThrow("Unknown project");
    // It rests as after any other, so an agent can't start it over and over.
    expect(await commits.list("p0")).toMatchObject({ why: "failed" });
    expect(tasks).toHaveLength(1);
  });
});

describe("an agent that asks for the list", () => {
  type Reply = Record<string, unknown> & { items?: Record<string, unknown>[] };
  const row: CommitRow = {
    ...{ item, commit: "1aaaaaa", main: "no", branch: "main", remote: "github" },
    away: "remote",
  };
  /** A catalog with two projects, and what agents ask Git's folders through Hub. */
  async function hub(during: (found: CommitsResult) => void = () => {}) {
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
    const heard = Date.parse("2026-12-20T09:00:00Z");
    const found: CommitsResult = {
      ...{ rows: [{ ...row, item: id, heard }], looked: 1, finished: 41, more: 0 },
      ...{ remote: "github", heard },
    };
    const list = async (projectId: string) => {
      read.push(projectId);
      during(found);
      return found;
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
        ...{ looked: 1, finished: 41, remoteAsOf: "2026-12-20T09:00:00.000Z" },
        items: [
          {
            ...{ id: h.id, key: "PS-1", title: "Find items" },
            says: "Commit 1aaaaaa isn't in “main” yet, and no branch on GitHub has it. Push it and merge it.",
          },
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
  test("hears how many issues it is about, and why when nothing could be read", async () => {
    const held = { why: undefined as CommitsResult["why"] };
    const h = await hub((found) => {
      found.rows = [];
      if (held.why) found.why = held.why;
      if (held.why === "big") throw Error("Stopped");
    });
    try {
      const { secret } = await h.sessions.open(grant(h.mine.id));
      const ask = () => h.over(secret)({ unmerged: true });
      const empty = await ask();
      expect(empty).toMatchObject({ ok: true, looked: 1, finished: 41, items: [] });
      expect(empty).not.toHaveProperty("note");
      held.why = "failed";
      expect(await ask()).toMatchObject({
        ...{ ok: true, items: [] },
        note: "Hub couldn't read this project's Git folder just now, so Hub can't tell whether these commits are in the main branch. Try again later.",
      });
      held.why = "big";
      expect(await ask()).toMatchObject({
        ...{ ok: false, reason: "unavailable" },
        why: "Hub couldn't look into this project's Git folders just now. Ask again later.",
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
  expect(first).toMatchObject({
    ...{ next: 25, looked: 31, finished: 31, note: expect.stringContaining("no remote") },
  });
  // What is missing comes first, whoever handed in last.
  expect(first.items[0]).toMatchObject({ id });
  const rest = unmerged(b.state.p, found, 25);
  expect(rest).toMatchObject({ next: null });
  const all = [...first.items, ...rest.items];
  expect(new Set(all.map((row) => row.id))).toEqual(new Set([id, ...more]));
  expect(all.find((row) => row.id === id)).toMatchObject({
    key: "PS-1",
    title: "Find items",
    stage: "Review",
    says: expect.stringMatching(
      /^Commit [a-f0-9]{7} isn't in “main” yet\. Once it's approved, merge it\.$/,
    ),
  });
  expect(JSON.stringify([first, rest])).not.toContain(path);
});
