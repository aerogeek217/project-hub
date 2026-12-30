import { expect, test } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import { entriesOn, entrySaid } from "../packages/core/activity";
import {
  adviceAsks,
  adviceIn,
  adviceMark,
  advices,
  besideAdvice,
  withAdvice,
} from "../packages/core/advice";
import { openOn } from "../packages/core/requests";
import { doneAsks } from "../packages/core/statusMoves";
import { type Bench, back, choose, here, send, third } from "./fixtures/led";
import { type As, bench, issue, owner, refusal } from "./fixtures/requirements";

/* A reviewer advises the owner against approving some work (B216, PH-80). Synthetic projects only. */

const scout: As = { client: "s/scout", agent: "Scout", full: true };
const flight: As = { client: "f/flight", agent: "Flight", full: true };
const asks = (name: string) => ({ reviewer: { kind: "Agent", name } });
const reason = "Two of the tests fail.";
/** The owner approves everything, and Scout looks first. */
function looked(more: object = {}) {
  const b = bench();
  b.act(choose(undefined, "checkpoints"));
  b.state.there = here("Scout", "Flight", "Third");
  const id = b.act(issue("Wire the jack", asks("Scout")));
  send(b, id);
  return {
    b,
    id,
    pass: (as = scout, extra: object = { against: reason, ...more }) => hand(b, id, as, extra),
  };
}
const checkFor = (b: Bench, id: string, as: As) =>
  openOn(b.state.p, id).find((r) => r.for?.kind === "Agent" && r.for.name === as.agent)?.id ?? "";
const hand = (b: Bench, id: string, as: As, more: object) =>
  b.act(
    { type: "answer", id, request: checkFor(b, id, as), outcome: "approved", ...more } as WorkInput,
    as,
  );
const history = (b: Bench, id: string) =>
  entriesOn(b.state.p, id).map((one) =>
    "back" in one ? "back" : entrySaid(one, () => "", "this", b.state.p).text,
  );
const approve = (b: Bench, id: string) => {
  const request = openOn(b.state.p, id).find((r) => r.kind === "verify")?.id;
  b.act({ type: "close", id, request } as WorkInput);
};

test("the reason stands first in the note, and is found there again", () => {
  expect(adviceIn(withAdvice(reason))).toEqual({ reason });
  expect(adviceIn(withAdvice(reason, "Tried it.\n\nTwice."))).toEqual({
    reason,
    rest: "Tried it.\n\nTwice.",
  });
  expect(besideAdvice(withAdvice(reason, "Tried it."))).toBe("Tried it.");
  expect(besideAdvice(withAdvice(reason))).toBeUndefined();
  for (const plain of [undefined, "", "Tried it.", `I say: ${adviceMark} no`, adviceMark]) {
    expect(adviceIn(plain)).toBeUndefined();
    expect(besideAdvice(plain)).toBe(plain);
  }
});

test("a reviewer's advice goes along to the owner, who can approve it all the same", () => {
  const { b, id, pass } = looked({ note: "The left channel is silent." });
  pass();
  expect(advices(b.state.p, id)).toEqual([{ by: "Scout", reason }]);
  expect(openOn(b.state.p, id).map((r) => r.kind)).toEqual(["verify"]);
  expect(history(b, id).at(-1)).toBe("Scout reviewed this and advised against approving it");
  approve(b, id);
  expect(b.item(id).stage).toBe("Done");
  expect(history(b, id).at(-1)).toBe("You approved this, though Scout advised against it");
  // What is written on it later says nothing of that again.
  b.act({ type: "comment", id, note: "Thanks" } as WorkInput);
  expect(history(b, id).at(-1)).toBe("You commented on this");
  expect(history(b, id).filter((text) => text.includes("against it"))).toHaveLength(1);
});

test("without advice nothing changes", () => {
  const { b, id, pass } = looked();
  pass(scout, { note: "Tried it." });
  expect(advices(b.state.p, id)).toEqual([]);
  expect(history(b, id).at(-1)).toBe("Scout reviewed this and said it looks good");
  approve(b, id);
  expect(history(b, id).at(-1)).toBe("You approved this");
  expect(doneAsks(b.state.p, [id]).more).toBeUndefined();
});

test("a newer hand-in ends the advice, and the history keeps it", () => {
  const { b, id, pass } = looked();
  pass();
  back(b, id, owner);
  // Sent back, it is still about what was handed in last.
  expect(advices(b.state.p, id)).toHaveLength(1);
  send(b, id);
  expect(advices(b.state.p, id)).toEqual([]);
  expect(history(b, id)).toContain("Scout reviewed this and advised against approving it");
  const again = openOn(b.state.p, id)[0];
  if (again?.kind === "review") hand(b, id, scout, { note: "Both pass now." });
  expect(advices(b.state.p, id)).toEqual([]);
  approve(b, id);
  expect(history(b, id).at(-1)).toBe("You approved this");
});

test("each of several reviewers has a last word of their own", () => {
  const { b, id, pass } = looked();
  b.act({ type: "ask", id, kind: "review", for: "Flight" } as WorkInput, third);
  pass();
  // The other one is still to look, and has nothing against it.
  expect(advices(b.state.p, id)).toEqual([{ by: "Scout", reason }]);
  hand(b, id, flight, { note: "Fine by me." });
  expect(advices(b.state.p, id)).toEqual([{ by: "Scout", reason }]);

  const two = looked();
  two.b.act({ type: "ask", id: two.id, kind: "review", for: "Flight" } as WorkInput, third);
  two.pass();
  hand(two.b, two.id, flight, { against: "It hums." });
  const both = advices(two.b.state.p, two.id);
  expect(both).toEqual([
    { by: "Scout", reason },
    { by: "Flight", reason: "It hums." },
  ]);
  expect(adviceAsks([{ all: both }])).toEqual({
    text: "Scout and Flight advise against approving this. Approve it anyway?",
    more: [`Scout: ${reason}`, "Flight: It hums."],
  });
  approve(two.b, two.id);
  expect(history(two.b, two.id).at(-1)).toBe(
    "You approved this, though Scout and Flight advised against it",
  );
});

test("only who looked at the work of another gives advice, in one line that shows something", () => {
  const { b, id, pass } = looked();
  const request = checkFor(b, id, scout);
  const say = (against: string, as?: As) => () =>
    b.act({ type: "answer", id, request, outcome: "approved", against } as WorkInput, as);
  // The owner needs no advice of theirs.
  expect(refusal(say(reason)).reason).toBe("invalid");
  for (const bad of ["", "One\nTwo", "a\u202eb", "\u3164", "x".repeat(201)])
    expect(say(bad, scout), JSON.stringify(bad)).toThrow();
  pass();

  // Left to the owner by the one that did the work it is no verdict, so there's no advice either.
  const own = bench();
  own.act(choose(undefined, "delegated"));
  own.state.coordinator = true;
  own.state.there = here("Third", "Scout");
  const did = own.act(issue("Trim it"));
  send(own, did, scout);
  const check = openOn(own.state.p, did)[0]?.id;
  const over = { type: "answer", id: did, request: check, outcome: "approved" };
  expect(refusal(() => own.act({ ...over, against: reason } as WorkInput, scout)).why).toContain(
    "This is your own work",
  );
  own.act({ ...over, note: "I can't hear it" } as WorkInput, scout);
  expect(advices(own.state.p, did)).toEqual([]);
});

test("a coordinator's advice counts as a reviewer's, and stays when one closes it", () => {
  const b = bench();
  b.act(choose(undefined, "delegated"));
  b.state.coordinator = true;
  b.state.there = here("Third", "Scout");
  const id = b.act(issue("Trim it"));
  send(b, id);
  const request = openOn(b.state.p, id)[0]?.id;
  b.act({ type: "answer", id, request, outcome: "approved", against: reason } as WorkInput, scout);
  expect(advices(b.state.p, id)).toEqual([{ by: "Scout", reason }]);
  expect(openOn(b.state.p, id)[0]?.kind).toBe("verify");
});

test("marking it as done from a list says the same, for one and for several", () => {
  const one = looked();
  one.pass();
  const { b, id } = one;
  const plain = b.act(issue("Label it"));
  // It left review since, so no check of it is open.
  b.act({ type: "return", id, note: "Later" } as WorkInput);
  expect(doneAsks(b.state.p, [id])).toEqual({
    text: "Scout advises against approving PS-1. Mark it as done anyway?",
    more: [reason],
  });
  expect(doneAsks(b.state.p, [id, plain])).toEqual({
    text: "Nobody has approved these 2 issues yet, and reviewers advise against approving 1 of them. Mark them all as done anyway?",
    more: [`PS-1: Scout says “${reason}”`],
  });
  expect(doneAsks(b.state.p, [plain])).toEqual({
    text: "Nobody has reviewed PS-2 yet. Mark it as done anyway?",
  });
  b.move(id, { stage: "Done" });
  expect(history(b, id).at(-1)).toBe("You marked this as done, though Scout advised against it");
  b.move(id, { priority: "High" });
  expect(history(b, id).at(-1)).toBe("You changed this");
});
