import { describe, expect, it } from "vitest";
import type { Item, WorkInput } from "../packages/contracts/work";
import { fieldsOf } from "../packages/core/control";
import { leftWaiting, ownersNow, whoHasIt } from "../packages/core/coordinatorPage";
import { inboxRows } from "../packages/core/inboxPage";
import {
  besides,
  heldRow,
  issueStands,
  lastReport,
  rowsOf,
  withHeld,
} from "../packages/core/issueStands";
import { issueRows, noteOf } from "../packages/core/issuesPage";
import { planAsk } from "../packages/core/plans";
import { triageRows } from "../packages/core/triagePage";
import { workspace } from "../packages/core/work";
import {
  type Bench,
  back,
  builder,
  choose,
  claim,
  epic,
  here,
  later,
  led,
  planner,
  send,
  silent,
} from "./fixtures/led";
import { asBuilder, bench, issue, texts } from "./fixtures/requirements";

/* Where an issue stands, in one sentence with a color, for the panel and the Inbox (B181, W30). */

function rowsNow({ state: { p, there, now: at, coordinator } }: Bench) {
  const now = +at;
  const review = { level: "checkpoints" } as const;
  const standard = { review, now };
  return inboxRows({
    projects: [p],
    triage: triageRows([p], { standard, there }),
    left: leftWaiting([p], { standard: review, coordinator, now }),
    owners: ownersNow([p], { standard: review, there, now }),
    discussions: [],
    standard: review,
    there,
    now,
  });
}
const itemOf = (b: Bench, id: string) => workspace(b.state.p).items.get(id) as Item;
function stands(b: Bench, id: string) {
  const { p, there, now: at } = b.state;
  const standard = { review: { level: "checkpoints" } as const, now: +at };
  const [row] = rowsOf(rowsNow(b), id);
  const { tone, turn, says, more, act, about } = issueStands(
    p,
    itemOf(b, id),
    { standard, there },
    row,
  );
  return {
    ...{ tone, turn, says: says.text },
    ...(more ? { more: more.text } : {}),
    ...(act ? { act } : {}),
    ...(about ? { about } : {}),
  };
}
const make = (b: Bench, title = "Warn before frost", more: object = {}) =>
  b.act(issue(title, more));
/** The owner changes something in Edit. */
const edit = (b: Bench, id: string, more: object) =>
  b.act({ type: "edit", id, fields: { ...fieldsOf(itemOf(b, id)), ...more } } as WorkInput);
const hold = (id: string, reason: string) => ({ type: "hold", id, reason }) as WorkInput;

describe("what waits for the owner", () => {
  it("says that they put it in Review themselves where nobody handed it in (B189)", () => {
    const b = bench();
    const id = make(b);
    claim(b, id, builder);
    b.act({ type: "release", id, note: "Half of it" } as WorkInput, builder);
    edit(b, id, { stage: "Review" });
    const mine = "You put this up for review, and you have to review it.";
    expect(stands(b, id).says).toBe(mine);
    edit(b, id, { title: "Warn before the frost" });
    expect(stands(b, id).says).toBe(mine);
    b.act(hold(id, "Rain"));
    expect(stands(b, id).says).toBe(
      "You put this up for review, but it's on hold, so nobody will review it until you take it off hold.",
    );
  });
  it("doesn't call it finished either when an agent is to review what they put there (B189)", () => {
    const b = led();
    const id = make(b, "Label the sensors", { reviewer: { kind: "Agent", name: "Planner" } });
    claim(b, id, builder);
    b.act({ type: "release", id, note: "Half of it" } as WorkInput, builder);
    edit(b, id, { stage: "Review" });
    expect(stands(b, id).says).toBe("Planner will review this, so there's nothing for you to do.");
    const other = make(b, "Label the pumps", { reviewer: { kind: "Agent", name: "Planner" } });
    send(b, other);
    expect(stands(b, other).says).toBe(
      "Planner will review what Builder finished, so there's nothing for you to do.",
    );
  });
  it("still says who finished it when the owner puts it back from Done (B189)", () => {
    const b = bench();
    const id = make(b);
    send(b, id);
    const { says } = stands(b, id);
    expect(says).toBe("Builder finished this, and you have to review it.");
    edit(b, id, { stage: "Done" });
    edit(b, id, { stage: "Review" });
    expect(stands(b, id).says).toBe(says);
  });
  it("says who finished something and that they have to check it", () => {
    const b = bench();
    const id = make(b);
    send(b, id);
    expect(stands(b, id)).toEqual({
      ...{ tone: "you", turn: "Your turn" },
      says: "Builder finished this, and you have to review it.",
    });
  });
  it("names the agent that isn't there, but not for work they check themselves (PH-86)", () => {
    const b = led();
    b.state.there = silent(later(-30), "Planner");
    const id = make(b);
    send(b, id);
    expect(stands(b, id)).toMatchObject({
      tone: "you",
      more: expect.stringMatching(/^It comes to you because Planner/),
    });
    const own = make(b, "Label the sensors", { reviewer: { kind: "Agent", name: "Planner" } });
    b.act({ type: "ownerCheck", id: own, on: true });
    send(b, own);
    const says = stands(b, own);
    expect(says.tone).toBe("you");
    expect(says.more ?? "").not.toContain("Planner");
  });
  it("says whose bug or idea it is, and that they decide", () => {
    const b = bench();
    const found = { suggest: true, origin: "report" };
    const bug = b.act(issue("Rain counts twice", { kind: "Issue" }, found), asBuilder);
    expect(stands(b, bug)).toEqual({
      ...{ tone: "you", turn: "Your turn" },
      says: "Builder found this bug, and you decide whether agents fix it.",
    });
    const own = b.act(issue("Show the moon", {}, { suggest: true, origin: "idea" }));
    b.act({ type: "triage", id: own, outcome: "park" });
    expect(stands(b, own)).toMatchObject({ tone: "idle", turn: "Not started" });
  });
  it("leaves an agent's idea to the coordinator first", () => {
    const b = led();
    const idea = b.act(issue("Show the moon", {}, { suggest: true, origin: "idea" }), asBuilder);
    expect(stands(b, idea)).toEqual({
      ...{ tone: "agent", turn: "With your coordinator" },
      says: "Builder had this idea, your coordinator will decide on it first, so there's nothing for you to do.",
      more: "You can also decide yourself.",
    });
  });
});

describe("what agents have", () => {
  it("says who works on it, that nobody has to act, and when they went quiet", () => {
    const b = bench();
    const id = make(b);
    expect(stands(b, id)).toEqual({
      ...{ tone: "idle", turn: "Not started" },
      says: "Nobody has started on this yet, so there's nothing for you to do.",
    });
    claim(b, id, builder);
    expect(stands(b, id)).toEqual({
      ...{ tone: "agent", turn: "With Builder" },
      says: "Builder is working on this, so there's nothing for you to do.",
    });
    b.state.now = later(2);
    expect(stands(b, id)).toEqual({
      ...{ tone: "stuck", turn: "Stuck", act: "takeOver", about: "claim" },
      says: "Builder went quiet 2 hours ago, so you can reassign this.",
    });
  });
  it("says who checks it, with a way to do that themselves", () => {
    const b = led();
    const id = make(b);
    send(b, id);
    expect(stands(b, id)).toEqual({
      ...{ tone: "agent", turn: "With Planner", act: "checkSelf" },
      says: "Planner will review what Builder finished, so there's nothing for you to do.",
    });
  });
  it("says that any other agent has to review it, and why not the one that did it (PH-118)", () => {
    const b = led("delegated");
    b.act(choose(null, "delegated"));
    const id = make(b);
    send(b, id);
    const now = stands(b, id);
    expect(now).toEqual({
      ...{ tone: "agent", turn: "With another agent", act: "checkSelf" },
      says: "Another agent will review what Builder finished, so there's nothing for you to do.",
      more: "Builder can't review its own work.",
    });
    const row = issueRows(b.state.p).get(id);
    const at = { standard: { review: undefined, now: +b.state.now }, there: b.state.there };
    expect(row && noteOf(row, at)).toEqual({ text: "Waiting for another agent to review it" });
  });
  it("says in the list who really has a review by now, as the page does (PH-118)", () => {
    const gone = (b: Bench) => {
      b.state.there = here("Third");
    };
    const late = (b: Bench) => {
      b.state.now = later(30);
    };
    const none = (b: Bench) => {
      b.state.coordinator = false;
      b.state.there = [];
    };
    const scout = { reviewer: { kind: "Agent", name: "Scout" } };
    type Case = { chosen?: true; after?: (b: Bench) => void; more?: object; note: object };
    const cases: Record<string, Case> = {
      "another agent": { note: { text: "Waiting for another agent to review it" } },
      "none connected": {
        after: none,
        note: { text: "No agent has picked up the review", stuck: true },
      },
      "nobody for a day": {
        after: late,
        note: { text: "No agent has picked up the review", stuck: true },
      },
      "the chosen one": { chosen: true, note: { text: "Waiting for Planner to review it" } },
      "the chosen one for a day": {
        ...{ chosen: true, after: late },
        note: { text: "Planner has had this for over a day", stuck: true },
      },
      "the chosen one gone": {
        ...{ chosen: true, after: gone },
        note: { text: "Waiting for you", wait: true },
      },
      "a named one gone": {
        ...{ chosen: true, after: gone, more: scout },
        note: { text: "Waiting for you", wait: true },
      },
    };
    for (const [name, { chosen, after, more = {}, note }] of Object.entries(cases)) {
      const b = led("delegated");
      const id = make(b, "Warn before frost", more);
      if (!chosen) b.act(choose(null, "delegated"));
      send(b, id);
      after?.(b);
      const { p, there, now } = b.state;
      const row = issueRows(p).get(id);
      const at = { standard: { review: undefined, now: +now }, there };
      expect(row && noteOf(row, at), name).toEqual(note);
      const { tone } = stands(b, id);
      expect(tone, name).toBe("stuck" in note ? "stuck" : "wait" in note ? "you" : "agent");
    }
  });
  it("says in the list and on the board as well that an agent went quiet (PH-118)", () => {
    const b = bench();
    const id = make(b);
    claim(b, id, builder);
    const note = () => {
      const row = issueRows(b.state.p).get(id);
      const at = { standard: { review: undefined, now: +b.state.now }, there: b.state.there };
      return row && noteOf(row, at);
    };
    expect(note()).toBeUndefined();
    b.state.now = later(2);
    expect(note()).toEqual({ text: "Builder went quiet 2 hours ago", stuck: true });
    expect(stands(b, id).says).toContain("Builder went quiet 2 hours ago");
  });
  it("says who sent it back, until that agent starts again", () => {
    const b = bench();
    const id = make(b);
    send(b, id);
    b.act({ type: "return", id, note: "It hums" });
    expect(stands(b, id)).toMatchObject({
      about: "back",
      says: expect.stringMatching(/^You sent this back for Builder to fix, /),
    });
    claim(b, id, builder);
    expect(stands(b, id)).toEqual({
      ...{ tone: "agent", turn: "With Builder", about: "back" },
      says: "Builder is fixing what you sent back, so there's nothing for you to do.",
    });
    const l = led();
    const other = make(l);
    send(l, other);
    back(l, other, planner);
    expect(stands(l, other).says).toMatch(/^Planner sent this back for Builder to fix, /);
  });
});

describe("what nobody has to act on", () => {
  it("says who closed it and when", () => {
    const b = bench();
    const id = make(b);
    send(b, id);
    b.act({ type: "close", id });
    expect(stands(b, id)).toMatchObject({
      ...{ tone: "done", turn: "Finished" },
      says: expect.stringMatching(/^You approved this at .+, so there's nothing left to do\.$/),
    });
  });
  it("says what it waits for, and never leaves out that the owner can end a hold", () => {
    const b = bench();
    const first = make(b, "Read the wind sensor");
    const second = make(b, "Show gusts", { dependencies: [first] });
    expect(stands(b, second)).toEqual({
      ...{ tone: "idle", turn: "Not started", about: "blocked" },
      says: "This can start when PS-1 is done, so there's nothing for you to do.",
    });
    b.act(hold(second, "The new mast comes in March"));
    expect(stands(b, second)).toEqual({
      ...{ tone: "idle", turn: "On hold", act: "unhold", about: "hold" },
      says: "This is on hold, so nobody will work on it until you take it off hold.",
      more: "Why: The new mast comes in March",
    });
  });
  it("says that agents wait for its epic to be planned", () => {
    const b = led();
    const under = b.act(epic("Winter"));
    b.act({
      type: "edit",
      id: under,
      fields: { kind: "Epic", title: "Winter", lane: "Later" },
    } as never);
    const id = make(b, "Heat the sensor", { parent: under });
    expect(stands(b, id)).toMatchObject({
      tone: "idle",
      says: expect.stringMatching(/until you move /),
    });
  });
});

describe("what the tester found that wasn't so (B181)", () => {
  const plan = (b: Bench, id: string) =>
    b.act(
      {
        type: "ask",
        id,
        kind: "decide",
        decide: planAsk("Show gusts?", "One more dial"),
      } as WorkInput,
      asBuilder,
    );
  const change = (b: Bench, id: string, fields: object) =>
    b.act({
      type: "edit",
      id,
      fields: { ...fieldsOf(itemOf(b, id)), ...fields },
    } as WorkInput);
  const says = (b: Bench, id: string) => stands(b, id).says;
  it("asks nobody for a plan of the owner's own work, and names what rests first", () => {
    const b = bench();
    b.act({ type: "level", level: "hands-on" } as WorkInput);
    const id = make(b);
    expect(says(b, id)).toMatch(/^An agent has to send you a plan/);
    change(b, id, { assignee: { kind: "Human", name: "Owner" } });
    expect(stands(b, id)).toEqual({
      ...{ tone: "you", turn: "Your turn" },
      says: "This is yours, but you haven't started yet.",
    });
    const other = make(b, "Heat the sensor");
    b.state.p = { ...b.state.p, status: "Paused" };
    const inactive = new Map([["Paused", "Paused"]]);
    const now = { standard: { review: undefined, now: +b.state.now }, there: undefined, inactive };
    expect(issueStands(b.state.p, itemOf(b, other), now).says.text).toBe(
      "Agents leave this project alone while it's Paused.",
    );
    expect(issueStands(b.state.p, itemOf(b, id), now).tone).toBe("you");
  });
  it("doesn't say that work starts with the plan while something else holds it", () => {
    const b = bench();
    b.act({ type: "level", level: "hands-on" } as WorkInput);
    const first = make(b, "Read the wind sensor");
    const id = make(b, "Show gusts", { dependencies: [first] });
    plan(b, id);
    expect(says(b, id)).toBe("Builder sent you a plan, and it's waiting for your answer.");
    plan(b, first);
    expect(says(b, first)).toBe("Builder sent you a plan, and work can start once you approve it.");
  });
  it("says who stopped working on it, the owner as well", () => {
    const b = bench();
    const id = make(b);
    b.act({ type: "claim", id, worker: { kind: "Human", name: "Owner" } } as WorkInput);
    expect(says(b, id)).toMatch(/^You're working on this until /);
    b.act({ type: "release", id });
    expect(says(b, id)).toBe(
      "You stopped working on this, so an agent can pick it up. There's nothing for you to do.",
    );
  });
  it("says that work comes to the owner after an agent that may not close it (PH-86)", () => {
    const b = bench();
    b.act(choose(undefined, "hands-on"));
    b.state.there = here("Checker");
    const named = { kind: "Agent", name: "Checker" };
    const id = make(b, "Warn before frost", { reviewer: named });
    const decide = planAsk("How it warns", "A line in red");
    const plan = b.act({ type: "ask", id, kind: "decide", decide } as WorkInput, asBuilder);
    b.act({ type: "answer", id, request: plan, outcome: "answered", choice: 0 } as WorkInput);
    send(b, id);
    expect(stands(b, id)).toEqual({
      ...{ tone: "agent", turn: "With Checker", act: "checkSelf" },
      says: "Checker will review what Builder finished, so there's nothing for you to do.",
      more: "After that it comes to you.",
    });
  });
  it("doesn't say that they have nothing to do beside something else that waits (PH-86)", () => {
    const b = bench();
    const id = make(b);
    claim(b, id, builder);
    const now = { standard: { review: undefined, now: +b.state.now }, there: undefined };
    const is = issueStands(b.state.p, itemOf(b, id), now);
    expect(is.says.text).toBe("Builder is working on this, so there's nothing for you to do.");
    expect(besides(is).says.text).toBe("Builder is working on this.");
  });
  it("keeps the note of who gave it on, also once someone else goes on with it", () => {
    const b = bench();
    const id = make(b);
    claim(b, id, builder);
    const worker = { kind: "Human", name: "Owner" };
    b.act({ type: "handoff", id, worker, note: "Needs a saw" } as WorkInput, builder);
    b.act({ type: "claim", id, worker } as WorkInput);
    expect(lastReport(b.state.p, id)).toMatchObject({ by: "Builder", note: "Needs a saw" });
  });
  it("keeps what is on hold readable by the row it had, for an agent's check too", () => {
    // The owner checks it, their coordinator does, and the owner instead of the agent it names.
    const named = { reviewer: { kind: "Agent", name: "Checker" } };
    for (const [b, more, pane] of [
      [bench(), {}, "verify"],
      [led(), {}, "agents"],
      [led(), named, "agents"],
    ] as const) {
      const id = make(b, "Warn before frost", more);
      if (more === named) b.act({ type: "ownerCheck", id, on: true } as WorkInput);
      const heldNow = () => heldRow(b.state.p, itemOf(b, id));
      expect(heldNow()).toBeUndefined();
      send(b, id);
      const [had] = rowsOf(rowsNow(b), id);
      expect(heldNow()).toBeUndefined();
      b.act(hold(id, "Parts are late"));
      const held = heldNow();
      expect(held?.id).toBe(had?.id);
      expect(held?.opens.pane).toBe(pane);
      // It is about this issue alone, and the page says that it is on hold.
      expect(rowsOf(held ? [held] : [], id)).toEqual([held]);
      const now = { standard: { review: undefined, now: +b.state.now }, there: undefined };
      expect(issueStands(b.state.p, itemOf(b, id), now, held).turn).toBe("On hold");
    }
  });
  it("shows finished work on hold after what waits, also what was moved to Review by hand", () => {
    const b = bench();
    const id = make(b);
    change(b, id, { stage: "Review" });
    const [had] = rowsOf(rowsNow(b), id);
    expect(had?.opens.pane).toBe("review");
    b.act(hold(id, "Parts are late"));
    const held = heldRow(b.state.p, itemOf(b, id));
    expect([held?.id, held?.opens.pane, held?.look]).toEqual([had?.id, "review", true]);
    // A question on it waits for the owner, and what was done stays there to be opened.
    const decide = { question: "Metal or wood?", options: [], fallback: "Wood" };
    b.act({ type: "ask", id, kind: "decide", decide } as WorkInput, asBuilder);
    const waiting = rowsOf(rowsNow(b), id);
    expect(waiting).toHaveLength(1);
    expect(withHeld(waiting, b.state.p, itemOf(b, id)).map((row) => row.id)).toEqual([
      waiting[0]?.id,
      held?.id,
    ]);
    b.act({ type: "unhold", id } as WorkInput);
    const back = rowsOf(rowsNow(b), id);
    expect(withHeld(back, b.state.p, itemOf(b, id))).toBe(back);
  });
  it("says that a check any coordinator had is the owner's once they take it", () => {
    for (const take of [
      (id: string) => ({ type: "ownerCheck", id, on: true }),
      () => ({ type: "level", level: "hands-on" }),
    ]) {
      const b = bench();
      b.state.coordinator = true;
      b.state.there = here("Third");
      b.act({ type: "level", level: "delegated" } as WorkInput);
      const id = make(b);
      send(b, id);
      const has = () => {
        const standard = { review: undefined, now: +b.state.now };
        return whoHasIt(b.state.p, itemOf(b, id), { standard, there: b.state.there });
      };
      expect(stands(b, id)).toMatchObject({ tone: "agent", act: "checkSelf" });
      expect(has()).toEqual({ mine: false, name: "another agent" });
      b.act(take(id) as WorkInput);
      expect(has().mine).toBe(true);
      expect(stands(b, id)).toEqual({
        ...{ tone: "you", turn: "Your turn" },
        says: "Builder finished this, and you have to review it.",
        more: expect.stringMatching(/^(You said you'd review|Only you can finish)/),
      });
    }
  });
  it("says of a merged one what became of the other, to the end", () => {
    const b = bench();
    const into = (id: string, item: string) =>
      b.act({ type: "triage", id, outcome: "merge", into: item } as WorkInput);
    const found = (title: string) =>
      b.act(issue(title, {}, { suggest: true, origin: "report" }), asBuilder);
    const first = make(b, "Read the wind sensor");
    const same = found("The wind sensor reads nothing");
    into(same, first);
    expect(says(b, same)).toBe("This was merged into PS-1, and the work continues there.");
    change(b, first, { stage: "Done" });
    expect(says(b, same)).toBe("This was merged into PS-1, and that is done.");
    const other = found("Gusts are missing");
    const twice = found("No gusts");
    into(twice, other);
    expect(says(b, twice)).toBe("This was merged into PS-3, which nobody has decided on yet.");
    b.act({ type: "triage", id: other, outcome: "drop" } as WorkInput);
    expect(says(b, twice)).toBe("This was merged into PS-3, which won't be done.");
    b.act({ type: "triage", id: other, outcome: "back" } as WorkInput);
    into(other, make(b, "Show gusts"));
    expect(says(b, twice)).toBe(
      "This was merged into PS-3, which was merged into PS-5, and the work continues there.",
    );
  });
  it("says that finished work is finished, also while it is on hold", () => {
    for (const mine of [true, false]) {
      const b = mine ? bench() : led();
      const id = make(b);
      send(b, id);
      b.act(hold(id, "Parts are late"));
      expect(stands(b, id)).toEqual({
        ...{ tone: "idle", turn: "On hold", about: "hold", act: "unhold" },
        says: "Builder finished this, but it's on hold, so nobody will review it until you take it off hold.",
        more: "Why: Parts are late",
      });
    }
  });
  it("says until when the owner has it, and when that ended", () => {
    const b = bench();
    const id = make(b);
    b.act({ type: "claim", id, worker: { kind: "Human", name: "Owner" } });
    expect(stands(b, id)).toEqual({
      ...{ tone: "you", turn: "Your turn", act: "stop" },
      says: expect.stringMatching(
        /^You're working on this until \d+:\d+ [AP]M, so agents will leave it alone\.$/,
      ),
    });
    b.state.now = later(1);
    expect(stands(b, id)).toMatchObject({
      act: "goOn",
      says: expect.stringMatching(/^Your 30 minutes on this ran out at .+, but you can continue/),
    });
  });
  it("says that something was opened again, and that all of a milestone is done", () => {
    const b = bench();
    const under = b.act({
      type: "create",
      fields: { kind: "Milestone", title: "May" },
    } as WorkInput);
    const id = make(b, "Warn before frost", { parent: under });
    change(b, id, { stage: "Done" });
    expect(says(b, under)).toBe(
      "Everything in this milestone is done, so you can mark it as done.",
    );
    change(b, id, { stage: "To do" });
    expect(says(b, id)).toMatch(
      /^You reopened this at .+, and nobody has started on it since\. There's nothing for you to do\.$/,
    );
    expect(says(b, under)).toBe(
      "Nobody has started on this yet, so there's nothing for you to do.",
    );
    claim(b, id, builder);
    b.act({ type: "release", id }, builder);
    expect(says(b, id)).toBe(
      "Builder stopped working on this, so another agent can pick it up. There's nothing for you to do.",
    );
  });
  it("names what is on hold above an agent's own part of it (B59)", () => {
    const b = bench();
    const id = make(b, "Warn before frost");
    claim(b, id, builder);
    const fields = { title: "Read the forecast", kind: "Subtask", parent: id };
    const part = b.act({ type: "create", fields } as WorkInput, builder);
    b.act({ type: "release", id }, builder);
    expect(says(b, part)).toBe("Nobody has started on this yet, so there's nothing for you to do.");
    b.act(hold(id, "Parts are late"));
    expect(says(b, part)).toMatch(/^This can start once you take \S+ off hold\.$/);
    expect(stands(b, part).tone).toBe("idle");
  });
});

describe("the rows of one issue", () => {
  it("takes one piece out of whole requirements, with a check of its own", () => {
    const b = bench();
    const need = b.need("Warn in time", { criteria: texts("Before 6 PM", "Once a night") });
    const ids = ["Frost", "Storm"].map((title) => make(b, title, {}));
    for (const id of ids) {
      b.cite(id, [need]);
      send(b, id);
    }
    const [whole] = rowsNow(b);
    const [one, ...more] = rowsOf(rowsNow(b), ids[1] ?? "");
    expect(more).toEqual([]);
    expect(one?.opens.pane).toBe("verify");
    if (one?.opens.pane !== "verify" || whole?.opens.pane !== "verify") return;
    expect(whole.opens.row.check?.requirements).toHaveLength(1);
    expect(one.opens.row.check).toMatchObject({ requirements: [], closes: [] });
    expect(one.opens.row.check?.requests.map((r) => r.on)).toEqual([ids[1]]);
    expect(one.opens.row.item?.id).toBe(ids[1]);
  });
  it("has nothing for an issue that asks nothing", () => {
    const b = led();
    b.act(choose("Planner"));
    b.state.there = here("Planner");
    expect(rowsOf(rowsNow(b), make(b))).toEqual([]);
  });
});
