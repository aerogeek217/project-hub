import { expect, test } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import { leftWaiting, ownersNow } from "../packages/core/coordinatorPage";
import { agentSays, leadSays, saysTo, waitsSays } from "../packages/core/coordinators";
import { feedNow } from "../packages/core/feed";
import { inboxRows, inboxView } from "../packages/core/inboxPage";
import { amount, needsYou } from "../packages/core/now";
import { openOn } from "../packages/core/requests";
import type { There } from "../packages/core/trail";
import {
  ownersWhy,
  reviewerNext,
  reviewerNote,
  whatItIs,
  wholeSelf,
} from "../packages/core/whatNext";
import { workspace } from "../packages/core/work";
import {
  type Bench,
  back,
  choose,
  close,
  epic,
  here,
  later,
  led,
  openFor,
  pass,
  planner,
  row,
  send,
  session,
  silent,
  third,
  why,
} from "./fixtures/led";
import { type As, asBuilder, bench, builder, issue } from "./fixtures/requirements";

/*
 * Finished work is always someone's, and counted once when it is the owner's (B89, B138, W25): work
 * whose check an agent was asked for or that was moved to Review by hand, and epics that other work
 * comes before. Synthetic projects in memory only.
 */
/** What the Inbox has of some work, how many things wait for the owner, and whether it says why. */
function inbox(b: Bench, id: string) {
  const projects = [b.state.p];
  const { there, standard: review } = b.state;
  const now = +b.state.now;
  const input = {
    projects,
    now,
    standard: review,
    there,
    owners: ownersNow(projects, { standard: review, there, now }),
    left: leftWaiting(projects, { standard: review, coordinator: true, now }),
  };
  const rows = inboxRows(input);
  const waits = needsYou(input);
  // The rows and every count of them are the same.
  expect(rows.filter((r) => !r.look).map((r) => r.id)).toEqual(waits.map((r) => r.id));
  const goes = { standard: { review, now }, there };
  return {
    count: amount(waits),
    rows: rows
      .filter(({ itemId }) => itemId === id)
      .map(({ opens, look }) => {
        const says = whatItIs(opens, goes).text;
        const { pane } = opens;
        if (opens.pane === "review" && opens.row.item && opens.row.waits) {
          const { item, waits } = opens.row;
          const of = { ...opens.row, item, waits, reviewer: "" };
          return { pane, look, says, note: ownersWhy(of, goes.standard).note };
        }
        if (opens.pane !== "agents") return { pane, look, says };
        const { row: r, waits } = opens;
        const note = waits
          ? ownersWhy({ ...r, waits }, goes.standard).note
          : reviewerNote(r.reviewer);
        return { pane, look, says, note };
      }),
  };
}
const asks = (name: string) => ({ reviewer: { kind: "Agent", name } });
const says = (b: Bench, id: string, as: As) => {
  const review = row(b, id, as)?.review;
  return review && "says" in review ? review.says : undefined;
};
/** What `inspect` tells an agent about some work. */
const inspected = (b: Bench, id: string, { agent = "", client }: As) =>
  agentSays(
    b.state.p,
    b.item(id),
    workspace(b.state.p).items,
    { review: b.state.standard, now: +b.state.now },
    { agent, client, full: true, now: +b.state.now, there: b.state.there },
  );
/** A piece of an epic that one agent did and Planner, or the owner, closed. */
function piece(b: Bench, parent: string, by: As = asBuilder) {
  const id = b.act(issue("Piece", { parent }));
  send(b, id, by);
  b.act({ type: "close", id, request: openOn(b.state.p, id)[0]?.id } as WorkInput);
  return id;
}
/** An agent moves work to Review that names another to check it, and asks nobody. */
const byHand = (b: Bench, id: string, reviewer: string, by: As = asBuilder) => {
  b.move(id, asks(reviewer));
  b.move(id, { stage: "Review", worker: builder }, by);
};

test("a finished epic that was moved to Review is one row and counted once, with the reason", () => {
  const b = led();
  const [own = "", other = ""] = ["Sound", "Case"].map((title) => b.act(epic(title)));
  piece(b, own, planner);
  piece(b, other);
  const itself =
    "Everything in this epic is done. It comes to you because Planner did the work in it itself.";
  expect(inbox(b, own)).toMatchObject({ count: 1, rows: [{ pane: "agents", says: itself }] });
  for (const id of [own, other]) b.move(id, { stage: "Review" });
  expect(inbox(b, own).rows).toEqual([
    { pane: "review", look: undefined, says: itself, note: "Planner did this itself" },
  ]);
  // Planner may still close the other one, which was the owner's to look at before as well.
  expect(inbox(b, own).count).toBe(2);
  b.state.there = here("Third");
  expect(inbox(b, other)).toEqual({
    count: 2,
    rows: [
      {
        ...{ pane: "review", look: undefined, note: "Planner isn't connected" },
        says: "Everything in this epic is done. It comes to you because Planner isn't connected.",
      },
    ],
  });
  b.act({ type: "close", id: own } as WorkInput);
  expect(inbox(b, own)).toEqual({ count: 1, rows: [] });
});

test("a finished epic that waits for other work is nobody's until that is done", () => {
  const b = led();
  const first = b.act(issue("Order the parts"));
  const [did = "", left = ""] = ["Sound", "Case"].map((title) => b.act(epic(title)));
  piece(b, did, planner);
  piece(b, left);
  for (const id of [did, left]) b.move(id, { dependencies: [first] });
  const waiting = {
    count: 0,
    rows: [
      {
        ...{ pane: "agents", look: true, note: "Blocked by PS-1" },
        says: "Everything in this epic is done. It can't be finished before PS-1 is.",
      },
    ],
  };
  expect([inbox(b, did), inbox(b, left)]).toEqual([waiting, waiting]);
  // It is so for the owner as well.
  expect(() => b.act({ type: "close", id: did } as WorkInput)).toThrow();
  expect(wholeSelf(b.state.p, did, true).text).toBe(
    "Nobody has to do anything about PS-2 until then.",
  );
  // Planner hears it both ways, for the one it may close.
  const told =
    "Everything under PS-3 is done, but it waits for PS-1. Close it once that is done, and do nothing about it until then.";
  expect(says(b, left, planner)).toBe(told);
  expect(inspected(b, left, planner)).toBe(told);
  expect(says(b, did, planner)).toBeUndefined();
  expect(() => close(b, left, planner)).toThrow();
  // Nor is it the owner's once someone has moved it to Review, or while Planner is away.
  b.move(first, { stage: "Done" });
  b.move(did, { stage: "Review" });
  expect(inbox(b, did)).toMatchObject({ count: 1, rows: [{ pane: "review" }] });
  b.move(first, { stage: "Doing" });
  expect(inbox(b, did)).toEqual(waiting);
  b.state.there = here("Third");
  expect(inbox(b, left)).toEqual(waiting);
  const second = b.act(issue("Pay for them"));
  b.move(left, { dependencies: [first, second] });
  expect(inbox(b, left).rows).toMatchObject([
    {
      note: "Blocked by PS-1 and PS-6",
      says: "Everything in this epic is done. It can't be finished before PS-1 and PS-6 are.",
    },
  ]);
  const more = ["Unpack", "Sort"].map((title) => b.act(issue(title)));
  b.move(left, { dependencies: [first, second, ...more] });
  expect(inbox(b, left).rows).toMatchObject([{ note: "Blocked by 4 other issues" }]);
  b.move(left, { dependencies: [first] });

  b.state.there = here("Planner");
  b.move(first, { stage: "Done" });
  expect(inbox(b, did)).toMatchObject({ count: 1, rows: [{ note: "Planner did this itself" }] });
  expect(inbox(b, left).rows).toEqual([]);
  expect(says(b, left, planner)).toMatch(/^Everything under PS-3 is done\. Review it as a whole/);
  close(b, left, planner);
  expect(b.item(left).stage).toBe("Done");
});

test("where nobody was chosen, an epic that waits for other work stays as it was", () => {
  const b = bench();
  const first = b.act(issue("Order the parts"));
  const whole = b.act(epic("Sound"));
  piece(b, whole);
  b.move(whole, { dependencies: [first] });
  expect(inbox(b, whole)).toEqual({ count: 0, rows: [] });
  b.move(first, { stage: "Done" });
  b.move(whole, { stage: "Review" });
  b.move(first, { stage: "Doing" });
  expect(inbox(b, whole)).toMatchObject({ count: 1, rows: [{ pane: "review" }] });
});

test("work moved to Review by hand is the coordinator's while it is there", () => {
  const b = led();
  b.state.there = here("Planner", "Flight");
  const id = b.act(issue("Wire the jack"));
  byHand(b, id, "Flight");
  expect(openOn(b.state.p, id)).toEqual([]);
  expect(inbox(b, id)).toEqual({
    count: 0,
    rows: [
      {
        ...{ pane: "agents", look: true, note: "Waiting for Planner to review it" },
        says: "Finished work from Builder. Planner will review it.",
      },
    ],
  });
  expect(reviewerNext(b.state.p, id, "Planner").text).toBe(
    "Open PS-1 if you want to approve it or send it back yourself.",
  );
  const flight: As = { client: "f/fly", agent: "Flight", full: true };
  expect(says(b, id, planner)).toBe(waitsSays.unasked);
  expect(inspected(b, id, planner)).toBe(waitsSays.unasked);
  expect(says(b, id, flight)).toBeUndefined();
  // What it is told works.
  const { p } = b.state;
  b.state.p = { ...p, id: crypto.randomUUID() };
  back(b, id, planner);
  expect(b.item(id).stage).toBe("Doing");
  b.state.p = { ...p, id: crypto.randomUUID() };
  close(b, id, planner);
  expect(b.item(id).stage).toBe("Done");
  b.state.p = p;

  // Without Planner it is Flight's, which can only pass it on.
  b.state.there = here("Flight");
  expect(says(b, id, flight)).toBe(waitsSays.named);
  expect(inbox(b, id)).toEqual({
    count: 0,
    rows: [
      {
        ...{ pane: "agents", look: true, note: "Waiting for Flight to review it" },
        says: "Finished work from Builder. Flight will review it, and then it comes to you.",
      },
    ],
  });
  expect(why(() => close(b, id, flight))).toMatch(/Planner/);
  b.move(id, { reviewer: null }, flight);
  expect(inbox(b, id)).toMatchObject({ count: 1, rows: [{ pane: "review" }] });
});

test("work moved to Review by hand for an agent that isn't there is the owner's, and counted", () => {
  const b = led("checkpoints");
  b.act(choose(null, "checkpoints"));
  const id = b.act(issue("Wire the jack"));
  byHand(b, id, "Flight");
  const away = {
    count: 1,
    rows: [
      {
        ...{ pane: "review", look: undefined, note: "Flight isn't connected" },
        says: "Finished work from Builder to review. It comes to you because Flight isn't connected.",
      },
    ],
  };
  expect(inbox(b, id)).toEqual(away);
  expect([planner, third].map((as) => says(b, id, as))).toEqual([undefined, undefined]);
  // The same where the owner chose who looks first, once Planner is away or did it.
  for (const level of ["checkpoints", "delegated"] as const) {
    b.act(choose("Planner", level));
    b.state.there = here("Planner", "Third");
    expect(inbox(b, id)).toMatchObject({
      count: 0,
      rows: [{ note: "Waiting for Planner to review it" }],
    });
    b.state.there = here("Third");
    expect(inbox(b, id)).toEqual(away);
  }
  b.state.there = here("Planner", "Third");
  const own = b.act(issue("Trim the oscillator"));
  b.move(own, asks("Planner"));
  b.act({ type: "claim", id: own, worker: { kind: "Agent", name: "Planner" } }, planner);
  b.move(own, { stage: "Review" }, planner);
  b.act({ type: "release", id: own } as WorkInput, planner);
  expect(inbox(b, own)).toEqual({
    count: 1,
    rows: [
      {
        ...{ pane: "review", look: undefined, note: "Planner did this itself" },
        says: "Finished work from Planner to review. It comes to you because Planner did it itself.",
      },
    ],
  });
  // What Planner filed and nobody has worked on it can't close either, and it says so.
  const filed = b.act(issue("Paint the case"), planner);
  b.move(filed, { stage: "Review", ...asks("Planner") });
  expect(inbox(b, filed).rows).toMatchObject([
    {
      note: "Planner filed this itself",
      says: "Finished work to review. It comes to you because Planner filed it itself and no other agent has worked on it.",
    },
  ]);
});

test("without a chosen coordinator, another agent that may finish it has it, or else the owner", () => {
  const b = bench();
  const flight: As = { client: "f/fly", agent: "Flight", full: true };
  b.act(choose(undefined, "delegated"));
  b.state.there = here("Flight", "Third");
  const id = b.act(issue("Wire the jack"));
  byHand(b, id, "Flight");
  const checking = {
    count: 0,
    rows: [
      {
        ...{ pane: "agents", look: true, note: "Waiting for Flight to review it" },
        says: "Finished work from Builder. You can look, but you don't have to.",
      },
    ],
  };
  expect(inbox(b, id)).toEqual(checking);
  expect([flight, third].map((as) => says(b, id, as))).toEqual([waitsSays.unasked, undefined]);
  // Nobody is called away while Hub doesn't know who is there.
  b.state.there = undefined;
  expect(inbox(b, id)).toEqual(checking);
  b.state.there = here("Third");
  expect(inbox(b, id)).toMatchObject({
    count: 0,
    rows: [{ note: "Waiting for another agent to review it" }],
  });
  // The owner chose who checks it, so Third leaves its name there (B155).
  expect(says(b, id, third)).toBe(waitsSays.unaskedTheirs);
  // The one that did it has nothing to check.
  b.state.there = here("Builder");
  expect(says(b, id, { ...asBuilder, full: true })).toBeUndefined();
  const away = { note: "Flight isn't connected" };
  expect(inbox(b, id)).toMatchObject({ count: 1, rows: [away] });
  // Where the owner checks more, no other agent finishes it.
  b.act(choose(undefined, "checkpoints"));
  b.state.there = here("Third");
  expect(inbox(b, id)).toMatchObject({ count: 1, rows: [away] });
  expect(says(b, id, third)).toBeUndefined();
  // And on hold it waits for that, as before.
  b.act({ type: "hold", id, reason: "Wait for the part" } as WorkInput);
  expect(inbox(b, id)).toMatchObject({ count: 0, rows: [{ look: true }] });
});

test("what a session left with the owner stays theirs, also when it was moved by hand", () => {
  const b = bench();
  b.state.coordinator = true;
  const id = b.act(issue("Wire the jack"));
  b.act(session([id], "checkpoints", "Planner"));
  b.state.there = here("Planner");
  byHand(b, id, "Flight");
  expect(inbox(b, id)).toMatchObject({
    count: 0,
    rows: [{ note: "Waiting for Planner to review it" }],
  });
  b.state.there = here("Third");
  expect(inbox(b, id)).toMatchObject({ count: 1, rows: [{ note: "Flight isn't connected" }] });
  b.state.now = later(5);
  b.act(choose("Third", "delegated"));
  b.state.there = here("Third");
  expect(inbox(b, id)).toEqual({
    count: 1,
    rows: [
      {
        ...{ pane: "review", look: undefined, note: "The work session ended" },
        says: "Finished work from Builder to review. It comes to you because the work session with Planner has ended.",
      },
    ],
  });
  expect(says(b, id, third)).toBeUndefined();
});

const flight: As = { client: "f/fly", agent: "Flight", full: true };
const scout: As = { client: "s/scout", agent: "Scout", full: true };
const kim: As = { ...asBuilder, full: true };
/** The checks that are open on some work, by whom they are for. */
const checksOn = (b: Bench, id: string) =>
  new Map(openOn(b.state.p, id).map((r) => [r.for?.kind === "Agent" ? r.for.name : "", r.id]));
/** Whom the feed says that the check of some work waits for: null is any that coordinates. */
const waitsFeed = (b: Bench, id: string) =>
  feedNow(b.state.p, { review: b.state.standard, now: +b.state.now }, b.state.there)
    .filter((e) => e.about === id && e.kind === "review" && e.state === "waiting")
    .map(({ to }) => to);
/** Tries a write and leaves the project as it was: why it is refused, or undefined when it isn't. */
function tries(b: Bench, run: () => unknown) {
  const { p } = b.state;
  b.state.p = { ...p, id: crypto.randomUUID() };
  try {
    run();
    return undefined;
  } catch (e) {
    return (e as { why?: string }).why ?? String(e);
  } finally {
    b.state.p = p;
  }
}

test("a review by an agent that isn't there goes to another that may finish the work (B89)", () => {
  const b = bench();
  b.act(choose(undefined, "delegated"));
  b.state.there = here("Flight", "Third");
  const id = b.act(issue("Wire the jack", asks("Flight")));
  send(b, id);
  const request = checksOn(b, id).get("Flight") ?? "";
  const third2 = () => close(b, id, third, { request });
  const checking = { count: 0, rows: [{ look: true, note: "Waiting for Flight to review it" }] };
  const flights = () => {
    expect(inbox(b, id)).toMatchObject(checking);
    expect(row(b, id, flight)?.review).toMatchObject({ request });
    expect(says(b, id, third)).toBeUndefined();
    expect(why(third2)).toBeUndefined();
    expect(why(() => close(b, id, third))).toBe("A review by Flight is still open.");
    expect(waitsFeed(b, id)).toEqual(["Flight"]);
  };
  flights();
  // Nobody is called away while Hub doesn't know who is there.
  b.state.there = undefined;
  flights();

  // Its access has ended, Hub hasn't heard from it for hours, or it has access to one project: it
  // isn't there, and what Third reads says why.
  for (const [there, why] of [
    [[...here("Third"), ...silent(later(-5), "Flight")], "Hub hasn't heard from it lately"],
    [[...here("Third"), { name: "Flight", limited: true }], "it doesn't have full access"],
    [here("Third"), "it isn't connected"],
  ] as [There, string][]) {
    b.state.there = there;
    const told = `${saysTo("close", request)} ${leadSays.instead(["Flight"], there)}`;
    expect(says(b, id, third)).toBe(told);
    expect(inspected(b, id, third)).toBe(told);
    expect(told).toContain(`Flight was asked to review this, but ${why}.`);
  }
  expect(waitsFeed(b, id)).toEqual([null]);
  expect(inbox(b, id)).toMatchObject({
    count: 0,
    rows: [{ look: true, note: "Waiting for another agent to review it" }],
  });
  // The one that did the work has nothing to check, whatever it says.
  expect(says(b, id, kim)).toBeUndefined();
  for (const more of [{ request }, { request, doneBy: "Helper" }, {}])
    expect(tries(b, () => close(b, id, kim, more))).toBeDefined();
  // What Third is told works, and without the ID it hears how.
  expect(why(() => close(b, id, third))).toBe(
    `A review by Flight is still open. You needn't wait for it: close this with close, passing that review's ID as request: ${request}.`,
  );
  expect(tries(b, () => back(b, id, third, { request }))).toBeUndefined();
  expect(
    tries(b, () => {
      pass(b, id, request, third);
      expect(openFor(b, id)).toBe("owner");
    }),
  ).toBeUndefined();
  const before = b.state.p;
  b.state.p = { ...before, id: crypto.randomUUID() };
  third2();
  expect(b.item(id).stage).toBe("Done");
  expect(b.request(request).resolution).toMatchObject({
    outcome: "approved",
    by: { agent: "Third" },
  });
  // Flight comes too late then, and is told who was first.
  b.state.there = here("Flight", "Third");
  expect(tries(b, () => close(b, id, flight, { request }))).toBeDefined();
  // Else it still comes first once it is back.
  b.state.p = before;
  flights();
  close(b, id, flight, { request });
  expect(b.item(id).stage).toBe("Done");
  expect(why(() => close(b, id, third, { request }))).toBe(
    "Flight has already closed this, so there is nothing left to review.",
  );
});

test("a review by an agent that isn't there is the owner's when no other may finish the work (B89)", () => {
  const away = {
    count: 1,
    rows: [
      {
        ...{ pane: "agents", look: undefined, note: "Flight isn't connected" },
        says: "Finished work from Builder to review. It comes to you because Flight isn't connected.",
      },
    ],
  };
  const sent = (level: "delegated" | "checkpoints", name: string | null, more: object = {}) => {
    const b = bench();
    b.act(choose(name, level));
    b.state.coordinator = true;
    b.state.there = here("Flight", "Third", ...(name ? [name] : []));
    const id = b.act(issue("Wire the jack", asks("Flight")));
    send(b, id, asBuilder, more);
    const request = checksOn(b, id).get("Flight") ?? "";
    expect(inbox(b, id)).toMatchObject({ count: 0, rows: [{ look: true }] });
    return { b, id, request };
  };
  // Nobody is there, or only the one that did it.
  const { b, id, request } = sent("delegated", null);
  for (const names of [[], ["Builder"]]) {
    b.state.there = here(...names);
    expect(inbox(b, id)).toEqual(away);
    expect(waitsFeed(b, id)).toEqual(["owner"]);
  }
  b.act({ type: "hold", id, reason: "Not yet" } as WorkInput);
  expect(inbox(b, id)).toMatchObject({ count: 0, rows: [{ look: true }] });
  b.act({ type: "unhold", id } as WorkInput);
  // A reported problem is the owner's, whoever is there.
  const bad = sent("delegated", null, { concerns: ["failed-tests"] });
  bad.b.state.there = here("Third");
  expect(inbox(bad.b, bad.id)).toEqual(away);
  expect(says(bad.b, bad.id, third)).toBeUndefined();
  expect(tries(bad.b, () => close(bad.b, bad.id, third, { request: bad.request }))).toBeDefined();
  // Where the owner checks more, no other agent takes it but the one they chose, and the reason is
  // the same.
  for (const name of [null, "Planner"]) {
    const one = sent("checkpoints", name);
    one.b.state.there = here("Third", "Planner");
    if (name) {
      expect(inbox(one.b, one.id)).toMatchObject({
        rows: [{ note: "Waiting for Planner to review it" }],
      });
      expect(says(one.b, one.id, planner)).toContain(waitsSays.small);
      one.b.state.there = here("Third");
      expect(inbox(one.b, one.id)).toMatchObject({
        ...{ count: 1, rows: [{ note: "Planner isn't connected" }] },
      });
    } else expect(inbox(one.b, one.id)).toEqual(away);
    expect(says(one.b, one.id, third)).toBeUndefined();
    expect(tries(one.b, () => close(one.b, one.id, third, { request: one.request }))).toBeDefined();
    one.b.act(choose(undefined, "hands-on"));
    expect(inbox(one.b, one.id)).toEqual(away);
  }
  // The owner answers it there, over a claim that is still open, and it is theirs no more.
  b.act({ type: "return", id, request, note: "It hums" } as WorkInput);
  b.act({ type: "claim", id, worker: builder }, asBuilder);
  const next = b.act({ type: "review", id, note: "Ready" } as WorkInput, asBuilder);
  expect(b.item(id).lease).not.toBeNull();
  b.act({ type: "close", id, request: next } as WorkInput);
  expect(b.item(id).stage).toBe("Done");
  expect(b.request(next).resolution).toMatchObject({ outcome: "approved" });
  expect(inbox(b, id)).toEqual({ count: 0, rows: [] });
});

test("one of several reviewers that isn't there keeps the work from nobody (B89)", () => {
  const b = bench();
  b.act(choose(undefined, "delegated"));
  b.state.there = here("Flight", "Scout", "Third");
  const id = b.act(issue("Wire the jack", asks("Flight")));
  send(b, id);
  b.act({ type: "ask", id, kind: "review", for: "Scout" } as WorkInput, third);
  const [first = "", second = ""] = checksOn(b, id).values();
  // While one of them is there it waits for that one, which then doesn't wait for the other.
  b.state.there = here("Scout", "Third");
  expect(says(b, id, third)).toBeUndefined();
  expect(inbox(b, id).count).toBe(0);
  expect(tries(b, () => close(b, id, third, { request: first }))).toBe(
    "A review by Scout is still open.",
  );
  expect(tries(b, () => close(b, id, scout, { request: second }))).toBeUndefined();
  // With neither there it is anybody's that didn't ask for the review it settles.
  b.state.there = here("Third");
  expect(says(b, id, third)).toContain(leadSays.instead(["Flight", "Scout"]));
  expect(says(b, id, third)).toContain(first);
  expect(tries(b, () => close(b, id, third, { request: second }))).toBeDefined();
  b.state.there = here("Coordinator");
  const other: As = { client: "c/lead", agent: "Coordinator", full: true };
  close(b, id, other, { request: first });
  expect(b.item(id).stage).toBe("Done");
  expect(b.request(second).resolution).toMatchObject({ outcome: "ended", why: "closed" });
});

test("whoever is there, finished work has one place, and only who has it can finish it (B89)", () => {
  const agents = { Builder: kim, Third: third, Flight: flight, Scout: scout };
  const names = Object.keys(agents) as (keyof typeof agents)[];
  const seen = { named: 0, others: 0, owner: 0 };
  for (const level of ["delegated", "checkpoints", "hands-on"] as const)
    for (const problem of [false, true])
      for (const marked of [false, true])
        for (const two of [false, true])
          for (let mask = 0; mask < 16; mask++) {
            const there = names.filter((_, i) => mask & (1 << i));
            const b = bench();
            b.act(choose(undefined, "delegated"));
            const id = b.act(issue("Wire the jack", asks("Flight")));
            if (marked) b.act({ type: "ownerCheck", id, on: true } as WorkInput);
            send(b, id, asBuilder, problem ? { concerns: ["failed-tests"] } : {});
            if (two) b.act({ type: "ask", id, kind: "review", for: "Scout" } as WorkInput, planner);
            if (level !== "delegated") b.act(choose(undefined, level));
            b.state.there = here(...there);
            const at = JSON.stringify({ level, problem, marked, two, there });
            const has = there.filter((name) => row(b, id, agents[name])?.review);
            const asked = two ? ["Flight", "Scout"] : ["Flight"];
            const first = there.filter((name) => asked.includes(name));
            const { count, rows } = inbox(b, id);
            // One row, or one for each agent that was asked and looks at it.
            expect(rows.length, at).toBe(first.length ? asked.length : 1);
            // It is someone's: an agent's that is there, or the owner's, and never both.
            expect(count, at).toBe(has.length ? 0 : 1);
            if (first.length) expect(has, at).toEqual(first);
            seen[!has.length ? "owner" : first.length ? "named" : "others"]++;
            // What the owner checks themselves is theirs whoever is there, and says so (B181).
            const why = marked ? "Yours to review" : "Flight isn't connected";
            if (!has.length) expect(rows[0]?.note, at).toBe(why);
            // It is the same whether the others have no access, or have it and aren't there.
            const all = () => [
              ...[inbox(b, id).count, inbox(b, id).rows.map(({ pane, look }) => [pane, look])],
              names.filter((name) => row(b, id, agents[name])?.review),
              waitsFeed(b, id),
            ];
            const same = all();
            const away = names.filter((name) => !there.includes(name));
            for (const more of [
              silent(later(-5), ...away),
              away.map((name) => ({ name, limited: true }) as const),
            ]) {
              b.state.there = [...here(...there), ...more];
              expect(all(), at).toEqual(same);
            }
            b.state.there = here(...there);
            // Nobody finishes it that doesn't have it, and in the place of another only where agents may.
            const free = level === "delegated" && !problem && !marked;
            for (const name of there)
              for (const request of checksOn(b, id).values()) {
                const done = !tries(b, () => close(b, id, agents[name], { request }));
                if (done) expect(has, at).toContain(name);
                if (done && !asked.includes(name)) expect([free, first], at).toEqual([true, []]);
                if (name === "Builder") expect(done, at).toBe(false);
              }
            if (!first.length && has.length)
              for (const name of has) {
                const { request = "" } = row(b, id, agents[name])?.review ?? {};
                expect(
                  tries(b, () => close(b, id, agents[name], { request })),
                  at,
                ).toBeUndefined();
              }
          }
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(5);
}, 30_000);

test("forty old reviews by an agent that left stand under Can wait, each with its reason (B89)", () => {
  const benches = [bench(), bench()];
  const holds = benches.map((b) => {
    b.act(choose(undefined, "checkpoints"));
    for (let n = 0; n < 20; n++) {
      b.state.now = later(n / 10);
      const id = b.act(issue(`Old work ${n}`, asks("Flight")));
      send(b, id);
    }
    b.state.now = later(30 * 24);
    // What came today and holds up planned work.
    const id = b.act(issue("Wire the jack"));
    send(b, id);
    b.act(issue("Play it", { lane: "Now", dependencies: [id] }));
    return id;
  });
  const [one, two] = benches as [Bench, Bench];
  const projects = [one.state.p, { ...two.state.p, id: crypto.randomUUID() }];
  const now = +later(30 * 24);
  const there = here("Third");
  const owners = ownersNow(projects, { standard: undefined, there, now });
  const input = { projects, now, standard: undefined, there, owners };
  const rows = inboxRows(input);
  const { groups, count } = inboxView(rows);
  expect(groups.map(({ id, count: n }) => [id, n])).toEqual([
    ["stops", 2],
    ["waits", 40],
  ]);
  expect(count).toBe(42);
  expect(amount(needsYou(input))).toBe(42);
  expect(groups[0]?.rows.map(({ itemId }) => itemId).sort()).toEqual([...holds].sort());
  for (const { opens } of groups[1]?.rows ?? []) {
    if (opens.pane !== "agents" || !opens.waits) throw Error("No reason");
    const goes = { review: undefined, now };
    expect(ownersWhy({ ...opens.row, waits: opens.waits }, goes).note).toBe(
      "Flight isn't connected",
    );
  }
  // One project at a time has its own, and all of them go once Flight is back.
  const [first] = projects;
  expect(inboxView(rows, { projects: [first?.id ?? ""] })).toMatchObject({
    count: 21,
    outside: { projects: 21 },
  });
  const back = ownersNow(projects, { standard: undefined, there: here("Flight"), now });
  expect(back).toEqual([]);
});
