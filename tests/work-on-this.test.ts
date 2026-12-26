import { expect, test } from "vitest";
import { defaults } from "../packages/contracts/preferences";
import { callOf } from "../packages/core/becomes";
import { placeThen, plannedWork, rankBy } from "../packages/core/next";
import { answered, type TriageCall, triageWords } from "../packages/core/triage";
import { entryNext, nth } from "../packages/core/whatNext";
import { type WorkError, workspace } from "../packages/core/work";
import { TriageDesk } from "./fixtures/triage-desk";

/* The one step for a new bug or an idea (B153): what a yes writes, and where it says it will stand. */
const at = new Date("2026-12-24T12:00:00Z");
const rank = rankBy(defaults().priorities);
const now = at.getTime();
const itemOf = (d: TriageDesk, id: string) => {
  const item = workspace(d.p).items.get(id);
  if (!item) throw Error("missing");
  return item;
};
const order = (d: TriageDesk) => plannedWork(d.p, rank, now).map(({ id }) => id);

test("the owner's yes gives a priority in the same write, and no agent can", () => {
  const d = new TriageDesk(at);
  const [sound, id] = [d.issue("Sound", { kind: "Epic", lane: "Next" }), d.idea("A second voice")];
  const from = d.p.history.length;
  d.decide(id, { ...callOf(d.p, id, { to: "issue", epic: sound, priority: "High" }) }, -5, "");
  expect(d.p.history).toHaveLength(from + 1);
  expect(itemOf(d, id)).toMatchObject({
    ...{ kind: "Issue", parent: sound, priority: "High", suggestion: "accepted" },
  });
  // Undo puts back what it was and where it was. The priority stays with the idea.
  d.decide(id, { outcome: "back" }, -4, "");
  expect(itemOf(d, id)).toMatchObject({ suggestion: "open", parent: null, priority: "High" });

  const other = d.idea("Tape echo");
  const why = (call: TriageCall, agent?: string) => {
    try {
      d.decide(other, call, -3, agent);
    } catch (error) {
      return (error as WorkError).why;
    }
    return "It went through";
  };
  for (const outcome of ["accept", "park"] as const)
    expect(why({ outcome, priority: "High", note: "Soon" })).toBe(triageWords.ownersKind);
  // Nor does a priority go with any other answer of the owner's.
  expect(why({ outcome: "park", priority: "High" }, "")).toBe(triageWords.asOnly);
  expect(itemOf(d, other).suggestion).toBe("open");
});

/** A project with work of each priority, an epic under Now, one under Later, and an idea. */
function plan() {
  const d = new TriageDesk(at);
  const sound = d.issue("Sound", { kind: "Epic", lane: "Now" });
  const power = d.issue("Power", { kind: "Epic", lane: "Later" });
  d.issue("Order parts", { priority: "High" });
  const first = d.issue("Draw the case");
  const id = d.idea("A second voice", "", { minutes: -30 });
  d.issue("Print the case");
  d.issue("Sand the case", { priority: "Low" });
  d.issue("Wind a coil", { parent: power, priority: "High" });
  return { d, sound, power, first, id };
}
test("a yes says where it will be in the backlog, and there it is", () => {
  for (const [epic, priority, place] of [
    // It's as old as when somebody had it, so it goes before what was added after it.
    [undefined, undefined, 3],
    [undefined, "High", 2],
    [undefined, "Low", 4],
    ["sound", undefined, 2],
    ["sound", "High", 1],
    ["power", "High", undefined],
  ] as const) {
    const { d, id, ...epics } = plan();
    const call = callOf(d.p, id, {
      to: "issue",
      epic: epic ? epics[epic] : null,
      ...(priority ? { priority } : {}),
    });
    const then = answered(d.p, itemOf(d, id), call);
    expect(placeThen(d.p, then, rank, now)).toBe(place);
    const said = entryNext(d.p, itemOf(d, id), call, undefined, rank, at).text;
    if (place === undefined) expect(said).toMatch(/^SY-2 is under Later, so agents leave this/);
    else expect(said).toMatch(new RegExp(`^It'll be ${nth(place)} in the backlog\\.`));
    d.decide(id, call, 1, "");
    expect(order(d).indexOf(id)).toBe(place === undefined ? -1 : place - 1);
  }
  // An order the owner set by hand stands, and what is new comes after it.
  const { d, first, id } = plan();
  d.act({ type: "order", ids: [first] }, 2);
  const high = answered(d.p, itemOf(d, id), { outcome: "accept", priority: "High" });
  expect(placeThen(d.p, high, rank, now)).toBe(3);
  expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 111].map(nth)).toEqual(
    "first 2nd 3rd 4th 11th 12th 13th 21st 22nd 111th".split(" "),
  );
});

test("what is where it was stays as it was, and what leaves an issue stands by itself", () => {
  const d = new TriageDesk(at);
  const [sound, voice] = [d.issue("Sound", { kind: "Epic" }), d.issue("One voice")];
  const under = d.idea("A second voice", "", { fields: { parent: voice, kind: "Subtask" } });
  const call = (epic: string | null) => callOf(d.p, under, { to: "issue", epic });
  expect(call(voice)).toEqual({ outcome: "accept" });
  expect(call(null)).toEqual({ outcome: "accept", kind: "Issue" });
  expect(call(sound)).toEqual({ outcome: "accept", kind: "Issue", under: sound });
  // Only an idea can be an epic, and nobody works on one that is empty.
  const epic = callOf(d.p, under, { to: "epic", lane: "Now" });
  expect(entryNext(d.p, itemOf(d, under), epic, undefined, rank, at).text).toBe(
    "Nobody works on it until it has issues.",
  );
  const bug = d.bug("Loud hum");
  expect(entryNext(d.p, itemOf(d, bug), epic, undefined, rank, at).text).toBe(triageWords.epicIdea);
  // It went on hold since the owner opened it (B181).
  const read = itemOf(d, bug);
  d.act({ type: "hold", id: bug, reason: "Wait for the vendor" }, 1);
  expect(
    entryNext(d.p, read, callOf(d.p, bug, { to: "issue", epic: null }), undefined, rank, at).text,
  ).toMatch(/Nobody starts on it while it's on hold\.$/);
});
