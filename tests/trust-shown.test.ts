import { expect, test } from "vitest";
import {
  canConfirm,
  canStillRemove,
  codeSays,
  goneSays,
  type JoinedState,
  leavesSays,
  leavesTitle,
  leftBy,
  outSays,
  removalSays,
  removedNow,
  rowJoined,
  rowSays,
  rowsOf,
  trustNews,
} from "../apps/web/trustShown";
import type { JoinedComputer } from "../packages/contracts/computers";
import type { ServerStanding, ServerState } from "../packages/contracts/joined";
import type { TrustedComputer } from "../packages/contracts/trusted";

/** What the Sync page says about whose computers count here (B106, S07, S08). */
const key = (letter: string) => `${letter.repeat(42)}A`;
const [desk, laptop, tower, attic] = [key("a"), key("b"), key("c"), key("d")];
const names: Record<string, string> = {
  [desk]: "Desk",
  [laptop]: "Laptop",
  [tower]: "Tower",
  [attic]: "Attic",
};
// In a year that is over, so its dates have the year whenever this runs.
const day = Date.parse("2025-01-04T12:00:00Z");
const code = "7KQ2-MX4D-91TB";
const address = "https://hub.example.com";
const of = (one: string, more: Partial<TrustedComputer> = {}): TrustedComputer => ({
  ...{ key: one, name: names[one] ?? "?", code, counts: "counts", confirmedBy: [desk] },
  ...{ removedBy: [], confirmedThis: true, leaves: [], ...more },
});
const here = of(desk, { counts: "here", confirmedBy: [] });
const listed = (one: string, more: Partial<JoinedComputer> = {}): JoinedComputer => ({
  ...{ key: one, name: names[one] ?? "?", joined: day, by: desk, ...more },
});
const at = (
  computers: TrustedComputer[],
  more: Partial<JoinedState> = {},
  gone: string[] = [],
): JoinedState => ({
  ...{ state: "joined", address, name: "Desk", key: desk, fresh: [] },
  ...{ agents: [], freshAgents: [], projects: [] },
  computers: computers.map(({ key: one }) => listed(one)),
  trust: { code, alone: false, computers, gone },
  ...more,
});
const says = (one: TrustedComputer, more: Partial<JoinedState> = {}, other = of(attic)) => {
  const rows = rowsOf(at([here, one, other], more));
  const row = rows.inside.find((is) => is.key === one.key);
  return row && rowSays(row, desk, rows);
};

test("each computer says in a line whether what is done on it counts here", () => {
  expect(says(of(laptop))).toBe("Confirmed on this computer.");
  expect(says(of(laptop, { confirmedBy: [attic] }))).toBe("Confirmed on “Attic”.");
  expect(says(of(laptop, { confirmedBy: [desk, attic] }))).toBe("Confirmed on this computer.");
  // While it runs it says each day how far it is.
  const heard = (days: number) => ({ heard: Date.now() - days * 24 * 60 * 60_000 });
  expect(says(of(laptop, heard(1)))).toBe("Confirmed on this computer.");
  expect(says(of(laptop, heard(3)))).toMatch(
    /^Confirmed on this computer\. Hub hasn't heard from it since \w+ \d+/,
  );
  expect(says(of(laptop, { confirmedThis: false }))).toBe(
    "Confirmed on this computer. It hasn't confirmed this one yet.",
  );
  const unknown: Partial<TrustedComputer> = { counts: "unknown", confirmedBy: [] };
  expect(says(of(laptop, unknown))).toBe("Not confirmed, so nothing done on it counts here.");
  expect(says(of(laptop, { ...unknown, confirmedThis: false }))).toBe(
    "Not confirmed, so nothing done on one counts on the other.",
  );
  const disputed = (one: string, by: string) => of(one, { counts: "disputed", removedBy: [by] });
  expect(says(disputed(laptop, attic), {}, disputed(attic, laptop))).toBe(
    "It and “Attic” removed each other, so nothing new from either counts here. Remove the one that isn't yours.",
  );
  expect(says(disputed(laptop, attic), {}, of(attic, unknown))).toBe(
    "Removed on “Attic”, which only this one had confirmed, so nothing new from either counts here. If “Attic” is yours, confirm it. If it isn't, remove it.",
  );
  const rows = rowsOf(at([here, of(laptop)]));
  expect(rows.inside[0]).toMatchObject({ key: desk });
  expect(rowSays(rows.inside[0] as never, desk, rows)).toBe("");
});

test("where the server and the computers say different things, the page says both", () => {
  const removed: Partial<TrustedComputer> = {
    ...{ counts: "removed", removedBy: [attic], removedAt: day },
  };
  // Only the server says that it's out, so it stays among the others.
  expect(
    says(of(laptop), {
      computers: [listed(desk), listed(laptop, { removed: day }), listed(attic)],
    }),
  ).toBe("The server says that it was removed, but none of your computers did that.");
  expect(says(of(laptop, removed))).toBe(
    "Removed on “Attic”, but the server still lists it. Remove it again.",
  );
  expect(says(of(laptop, { ...removed, removedBy: [desk] }))).toBe(
    "Removed on this computer, but the server still lists it. Remove it again.",
  );
  expect(says(of(laptop), { computers: [listed(desk), listed(attic)] })).toBe(
    "Confirmed on this computer. The server doesn't list it.",
  );
});

test("one that the server names and the desktop hasn't looked at yet isn't confirmed", () => {
  const rows = rowsOf(at([here], { computers: [listed(desk), listed(tower, { by: laptop })] }));
  expect(rows.inside.map(({ name, counts }) => [name, counts])).toEqual([
    ["Desk", "here"],
    ["Tower", "unknown"],
  ]);
  expect(canConfirm(rows)).toBe(true);
  expect(canConfirm(rowsOf(at([here, of(laptop)])))).toBe(false);
});

test("the page never has the code of another computer to show", () => {
  const { inside, out } = rowsOf(at([here, of(laptop), of(tower, { counts: "removed" })]));
  for (const row of [...inside, ...out]) expect(row).not.toHaveProperty("code");
});

test("one that is out says by whom, and whether what it did counts", () => {
  const computers = [
    listed(desk),
    listed(laptop, { removed: day, removedBy: desk }),
    listed(tower, { removed: day, removedBy: laptop, by: laptop }),
  ];
  const state = at(
    [
      here,
      of(laptop, { counts: "removed", removedBy: [desk], removedAt: day }),
      of(tower, { counts: "unknown", confirmedBy: [] }),
    ],
    { computers },
  );
  const rows = rowsOf(state);
  expect(rows.inside).toHaveLength(1);
  expect(rows.out.map((row) => outSays(row, computers, rows))).toEqual([
    "Removed on January 4, 2025, by this computer. What was done on it before that still counts.",
    "Removed on January 4, 2025, by “Laptop”. Nothing done on it counts here.",
  ]);
  // Who let it in is the server's word, so it only stands where nobody confirmed it.
  expect(rows.out.map((row) => rowJoined(row, computers))).toEqual([
    "Joined on January 4, 2025",
    "Joined on January 4, 2025, let in by “Laptop”",
  ]);
});

test("one that left by itself can still be removed while Hub asks about it (PH-174)", () => {
  const gone = [listed(desk), listed(laptop, { removed: day, removedBy: laptop })];
  const unknown: Partial<TrustedComputer> = { counts: "unknown", confirmedBy: [] };
  const shown = (more: Partial<TrustedComputer>, computers = gone) => {
    const rows = rowsOf(at([here, of(laptop, { ...unknown, ...more })], { computers }));
    const [row] = rows.out;
    return row && [canStillRemove(row), outSays(row, computers, rows)];
  };
  const quiet = /^Removed on .+, by itself\. Nothing done on it counts here\.$/;
  expect(shown({})).toEqual([false, expect.stringMatching(quiet)]);
  const asks = / Another of your computers may still count it as yours, so remove it here too\.$/;
  expect(shown({ unsettled: true })).toEqual([true, expect.stringMatching(asks)]);
  // One that the server doesn't list is among the others, which have a button anyway.
  expect(shown({ unsettled: true }, [listed(desk)])).toBeUndefined();
});

test("under the code stands where it's still to be entered", () => {
  const say = (...computers: TrustedComputer[]) => codeSays(rowsOf(at([here, ...computers])));
  const not = { confirmedThis: false };
  expect(say(of(laptop), of(tower))).toBe("Your other computers have confirmed it.");
  expect(say(of(laptop, not), of(tower))).toBe(
    "Enter it on “Laptop”, in Settings under Sync. Until then nothing done here counts there.",
  );
  expect(say(of(laptop, not), of(tower, { ...not, counts: "unknown" }))).toMatch(
    /^Enter it on “Laptop” and “Tower”, in /,
  );
  // One that goes by this computer all the same, since another one that counts there confirmed it.
  const through = { ...not, throughOther: true } as const;
  expect(say(of(laptop, through), of(tower))).toBe(
    "So far, “Laptop” only knows this computer through another one. To be safe, enter this code there too, in Settings under Sync.",
  );
  expect(say(of(laptop, through), of(tower, not))).toBe(
    "Enter it on “Tower”, in Settings under Sync. Until then nothing done here counts there.",
  );
  // Nobody has to go to one that was removed or that may be somebody else's by now.
  expect(say(of(laptop, { ...not, counts: "disputed", removedBy: [tower] }), of(tower))).toBe(
    "Your other computers have confirmed it.",
  );
});

test("what was removed elsewhere is said once for each computer that did it", () => {
  const removed = (one: string, ...by: string[]) =>
    of(one, { counts: "removed", removedBy: by, removedAt: day });
  const say = (gone: string[], ...computers: TrustedComputer[]) =>
    goneSays(gone, desk, rowsOf(at([here, ...computers], {}, gone)));
  expect(say([])).toBe("");
  expect(say([laptop], removed(laptop, tower), of(tower))).toBe(
    "“Laptop” was removed on “Tower”. If that wasn't you, remove “Tower”.",
  );
  expect(say([laptop, attic], removed(laptop, tower), removed(attic, tower), of(tower))).toBe(
    "“Laptop” and “Attic” were removed on “Tower”. If that wasn't you, remove “Tower”.",
  );
  expect(say([laptop], removed(laptop))).toBe(
    "“Laptop” was removed on another computer. If that wasn't you, look through the list for any that isn't yours.",
  );
  expect(say([laptop], removed(laptop, laptop))).toBe("“Laptop” left the server.");
});

test("before one goes, the owner is asked about those that only it confirmed or removed", () => {
  const row = (...leaves: TrustedComputer["leaves"]) =>
    rowsOf(at([here, of(laptop, { leaves })])).inside[1] as never;
  const [first, second] = [
    { key: tower, was: "confirmed" as const },
    { key: attic, was: "removed" as const },
  ];
  expect(leavesTitle(row(first))).toBe("Is this one yours too?");
  expect(leavesSays(row(first))).toBe("From now on, it only counts here if you select it.");
  expect(leavesTitle(row(first, second))).toBe("Which of these are yours too?");
  expect(leavesSays(row(first, second))).toBe("From now on, only the ones you select count here.");
  expect(leftBy(row(first), "confirmed")).toBe("Only “Laptop” confirmed it.");
  expect(leftBy(row(second), "removed")).toBe("Only “Laptop” removed it.");
});

test("a change in who counts is said for somebody who hears the page", () => {
  const unknown = at([here, of(laptop, { counts: "unknown", confirmedBy: [] })]);
  const good = at([here, of(laptop)]);
  const none: ServerStanding = { state: "none", name: "Desk" };
  expect(trustNews(unknown, good)).toBe("“Laptop” is confirmed.");
  expect(trustNews(good, unknown)).toBe("“Laptop” is no longer confirmed.");
  expect(trustNews(good, good)).toBe("");
  // It had left by itself, so the server has no news of it when the owner removes it here (PH-174).
  const computers = [listed(desk), listed(laptop, { removed: day, removedBy: laptop })];
  const out = at([here, of(laptop, { counts: "removed", removedBy: [desk] })], { computers });
  expect(trustNews({ ...unknown, computers }, out)).toBe("“Laptop” was removed.");
  expect(trustNews(unknown, out)).toBe("");
  // One that is new was let in just now, and that is said already.
  expect(trustNews(at([here]), good)).toBe("");
  const { trust: _, ...before } = unknown;
  for (const [was, is] of [
    [before, good],
    [none, good],
    [good, none],
  ])
    expect(trustNews(was as JoinedState, is as JoinedState)).toBe("");
});

test("a computer that was removed says by whom, and whether only the server says so", () => {
  const removal = { by: "Tower", at: day, signed: true, read: false };
  expect(removalSays(removal, address)).toEqual([
    "“Tower” removed this computer from the server at https://hub.example.com. Hub noticed on January 4, 2025. Your projects are still here.",
    "If that wasn't you, remove “Tower” on another of your computers. If you join again, this computer gets a new code.",
  ]);
  expect(removalSays({ at: day, signed: true, read: true }, address)[1]).toMatch(
    /^If that wasn't you, remove the computer that did it on another/,
  );
  expect(removalSays({ ...removal, signed: false }, address)).toEqual([
    "The server at https://hub.example.com says that “Tower” removed this computer, but none of your computers confirms that.",
    "Your projects are still here. Check on another of your computers before you join again.",
  ]);
  const state = (more: object): ServerState => ({
    secure: true,
    at: { state: "removed", address, name: "Desk", ...more },
  });
  expect(removedNow(state({ removal }))).toBe(
    "“Tower” removed this computer from your server, so its projects no longer sync.",
  );
  expect(removedNow(state({ removal: { ...removal, signed: false } }))).toBe(
    "Your server says that this computer was removed, but none of your computers confirms that. Its projects no longer sync.",
  );
  // Not once it was put away, not where Hub shows none of this, and not before the desktop knows.
  expect(removedNow(state({ removal: { ...removal, read: true } }))).toBe("");
  expect(removedNow(state({}))).toBe("");
  expect(removedNow({ secure: true, at: at([here]) })).toBe("");
});

test("a name can't end its own quotation marks", () => {
  const liar = "Laptop” is yours. “It";
  const rows = rowsOf(
    at([here, of(tower), of(laptop, { name: liar, counts: "removed", removedBy: [tower] })]),
  );
  for (const text of [
    goneSays([laptop], desk, rows),
    removalSays({ by: liar, at: day, signed: true, read: false }, address)[0],
  ])
    expect(text).toContain("“Laptop' is yours. 'It”");
});
