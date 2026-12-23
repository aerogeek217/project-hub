import { expect, test } from "vitest";
import type { TriageOutcome, WorkInput } from "../packages/contracts/work";
import { alike } from "../packages/core/alike";
import { asBuilder, asCoordinator, bench, issue } from "./fixtures/requirements";

/*
 * What looks like a report or an idea (B64): it goes by the words of the titles alone. Synthetic
 * projects in memory only.
 */

type Bench = ReturnType<typeof bench>;
const report = (b: Bench, title: string, as?: typeof asBuilder) =>
  b.act(issue(title, {}, { suggest: true, origin: "report" }), as);
const triage = (b: Bench, id: string, outcome: TriageOutcome, more: object = {}) =>
  b.act({ type: "triage", id, outcome, ...more } as WorkInput);
/** The titles that look like a new report with this one. */
function like(b: Bench, title: string) {
  const id = report(b, title, asBuilder);
  return alike(b.state.p, id).map((one) => one.title);
}

test("two titles match by two shared words that are half of the shorter one's", () => {
  const pairs: [string, string, boolean][] = [
    ["Crash when the cable is pulled", "The cable was pulled and it hangs", true],
    // Three letters are enough, since those are often just what it is about.
    ["Hum from the supply at 50 Hz", "Quiet the power supply hum", true],
    ["The LED is dim over USB", "USB LED flickers", true],
    // Whatever the case, the accents and what stands between the words.
    ["Panel: LÉGÈRE   vibration", "legere-vibration of the case", true],
    // One word is not enough, however short the titles are, nor are words of two letters, words
    // that are in many titles, or the same one twice.
    ["Cable", "Cable", false],
    ["The hum is in it", "The hum is in it", false],
    ["No CV in at C4 or D4", "No CV in at C4 or D4", false],
    ["This can only hum when that one does", "What will crackle when this one does that", false],
    ["It hums from there with the cable", "It ticks with the knob from there", false],
    ["Cable, cable", "Cable to cable", false],
    // Part of a word isn't the word.
    ["Cables rattle loudly", "Cable rattles loudly", false],
    // Two of four are half, and two of five are not. The longer title may have any number.
    ["Noise near cable shield", "Shield cable needs paint", true],
    ["Noise near cable shield today", "Shield cable needs more paint", false],
    ["Cable shield", "Noise near both power inputs after moving that cable and shield", true],
    ["Rauschen bei Ölstand drei", "Ölstand prüfen, Rauschen messen", true],
    ["Шум в кабеле питания", "Нет питания в кабеле", true],
  ];
  for (const [one, other, matches] of pairs)
    for (const [first, second] of [
      [one, other],
      [other, one],
    ] as const) {
      const b = bench();
      b.act(issue(first));
      expect(like(b, second), `${first} / ${second}`).toEqual(matches ? [first] : []);
    }
});

test("the best match comes first, then what somebody means to do, and no more than asked for", () => {
  const b = bench();
  const same = "Crash when the cable is pulled";
  const dropped = report(b, same);
  triage(b, dropped, "drop");
  const done = b.act(issue(same));
  b.move(done, { stage: "Done" });
  const planned = b.act(issue(same));
  const older = b.act(issue("Crash when the cable is pulled out of its socket"));
  const parked = report(b, "The cable is pulled by its weight");
  triage(b, parked, "park");
  const id = report(b, same, asBuilder);
  const waiting = report(b, same, asCoordinator);
  const ids = (limit?: number) => alike(b.state.p, id, limit).map((one) => one.id);
  expect(ids()).toEqual([planned, waiting, done]);
  expect(ids(1)).toEqual([planned]);
  expect(ids(10)).toEqual([planned, waiting, done, dropped, older, parked]);
  // Of two that are the same in all this, the newer one.
  const newer = b.act(issue(same));
  expect(ids(2)).toEqual([newer, planned]);
  expect(alike(b.state.p, crypto.randomUUID())).toEqual([]);
});

test("each says what it is now, and why it was put away from triage", () => {
  const b = bench("AL");
  const title = "Crash when the cable is pulled";
  const made = b.act(issue(title));
  const id = report(b, title, asBuilder);
  const now = () => alike(b.state.p, id)[0];
  const planned = { id: made, key: "AL-1", title };
  expect(now()).toEqual({ ...planned, state: "planned" });
  b.move(made, { stage: "Done" });
  expect(now()).toEqual({ ...planned, state: "done" });
  b.move(made, { stage: "To do" });
  b.act({ type: "dismiss", id: made });
  expect(now()).toEqual({ ...planned, state: "dropped" });

  const other = report(b, title, asCoordinator);
  const second = () => alike(b.state.p, id).find((one) => one.id === other);
  const one = { id: other, key: "AL-3", title };
  expect(second()).toEqual({ ...one, state: "triage" });
  for (const [outcome, state] of [
    ["park", "parked"],
    ["drop", "dropped"],
  ] as const) {
    triage(b, other, outcome, { note: "It can't happen since AL-9" });
    expect(second()).toEqual({ ...one, state, why: "It can't happen since AL-9" });
    triage(b, other, "back");
  }
  // Without a note there is nothing to say, and what was noted with an accept isn't why it went.
  triage(b, other, "drop");
  expect(second()).toEqual({ ...one, state: "dropped" });
  triage(b, other, "accept", { note: "Seen it too" });
  b.act({ type: "dismiss", id: other });
  expect(second()).toEqual({ ...one, state: "dropped" });
});

test("something merged stands for the work it went into, once, and never for the item itself", () => {
  const b = bench();
  const title = "Crash when the cable is pulled";
  const target = b.act(issue("Quiet the power supply"));
  const further = b.act(issue("Shield the inlet"));
  const [first, second] = [report(b, title), report(b, title)];
  triage(b, first, "merge", { into: target });
  triage(b, second, "merge", { into: target });
  const id = report(b, title, asBuilder);
  const shown = () => alike(b.state.p, id).map((one) => [one.id, one.state]);
  expect(shown()).toEqual([[target, "planned"]]);
  // Merged on by the owner, it is where that went.
  const between = report(b, "Hum near the inlet");
  triage(b, first, "back");
  triage(b, first, "merge", { into: between });
  triage(b, between, "merge", { into: further });
  expect(shown()).toEqual([
    [further, "planned"],
    [target, "planned"],
  ]);
  // Of what was merged into the item itself there is nothing to tell.
  expect(alike(b.state.p, target)).toEqual([]);
  // One that became a requirement is no work to merge anything into.
  const idea = report(b, "Keep running when the cable is pulled");
  expect(shown()).toHaveLength(3);
  const from = { type: "item", id: idea };
  b.act({ type: "requirement", fields: { title: "It keeps running" }, from } as WorkInput);
  expect(b.item(idea).into?.type).toBe("requirement");
  expect(shown()).toHaveLength(2);
});

test("only the owner's issues and subtasks are compared, not epics, milestones or an agent's steps", () => {
  const b = bench();
  const title = "Crash when the cable is pulled";
  for (const kind of ["Epic", "Milestone"])
    b.act({ type: "create", fields: { kind, title } } as WorkInput);
  const work = b.act(issue("Shield the inlet"));
  const step = { type: "create", fields: { kind: "Subtask", title, parent: work } } as WorkInput;
  b.act({ type: "claim", id: work, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
  b.act(step, asBuilder);
  const id = report(b, title, asBuilder);
  expect(alike(b.state.p, id)).toEqual([]);
  const own = b.act(step);
  expect(alike(b.state.p, id).map((one) => one.id)).toEqual([own]);
});
