import { expect, test } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import { type AnswerInput, acceptAction } from "../packages/core/answers";
import { closingHandoff } from "../packages/core/closing";
import { ownersNow } from "../packages/core/coordinatorPage";
import { type DetailsFrom, detailsPlaces } from "../packages/core/detailsPage";
import { focus } from "../packages/core/focus";
import { inboxRows } from "../packages/core/inboxPage";
import { checksLabel } from "../packages/core/levelPage";
import { needsYou } from "../packages/core/now";
import { openOn } from "../packages/core/requests";
import {
  endedLately,
  resultWords,
  type SessionResult,
  sessionResult,
  stillWords,
} from "../packages/core/sessionWork";
import { cameWhy, ownersWhy } from "../packages/core/whatNext";
import {
  type Bench,
  close,
  during,
  epic,
  here,
  later,
  led,
  planner,
  send,
  session,
  third,
} from "./fixtures/led";
import { asBuilder, bench, issue, owner } from "./fixtures/requirements";

/*
 * What the owner reads of work that was an agent's to check and is theirs by now, and of a session
 * that is over (B138, W25). Synthetic projects in memory only.
 */
const at = ({ state: { standard, there, now } }: Bench) => ({ standard, there, now: +now });
const owners = (b: Bench) => ownersNow([b.state.p], at(b));
const says = (b: Bench) =>
  owners(b).map((r) => {
    const { note, says: line } = ownersWhy(r, { review: b.state.standard, now: +b.state.now });
    return { note, says: line.text };
  });
const needs = (b: Bench) =>
  needsYou({ projects: [b.state.p], owners: owners(b), now: +b.state.now });
const result = (b: Bench) => sessionResult(b.state.p, needs(b), b.state.now);
const settle = (b: Bench, id: string) =>
  close(b, id, planner, { request: openOn(b.state.p, id)[0]?.id });

test("the Inbox says why work that was an agent's to check is the owner's by now", () => {
  const b = led();
  const scout = { reviewer: { kind: "Agent", name: "Scout" } };
  const [own = "", asked = "", waits = ""] = [
    b.act(issue("Trim the oscillator", scout)),
    b.act(issue("Solder the board", scout)),
    b.act(issue("Paint the case")),
  ];
  b.state.there = here("Planner", "Scout");
  send(b, own, planner);
  for (const id of [asked, waits]) send(b, id);
  expect(says(b)).toEqual([]);
  // Planner may settle what Scout never came for, but not what Planner did.
  b.state.there = here("Planner");
  expect(says(b)).toEqual([
    {
      note: "Scout isn't connected",
      says: "It comes to you because Scout isn't connected.",
    },
  ]);
  // Nothing is said of who is there while Hub doesn't know.
  b.state.there = undefined;
  expect(says(b)).toEqual([]);
  b.state.there = here("Planner", "Scout");
  expect(says(b)).toEqual([]);
  // The owner checks everything from here on.
  b.act({ type: "level", level: "hands-on" });
  expect(says(b)).toEqual([
    {
      note: "Yours to check",
      says: "Only you can finish issues here.",
    },
  ]);
  b.act({ type: "level", level: "delegated" });
  b.state.there = here("Third");
  expect(new Set(says(b).map(({ note }) => note))).toEqual(
    new Set(["Planner isn't connected", "Scout isn't connected"]),
  );
  // The owner answers it where it stands, whoever it was to be checked by.
  for (const id of [asked, waits]) {
    const [request] = openOn(b.state.p, id);
    if (!request) throw Error("Nothing is open");
    b.act(acceptAction(request) as AnswerInput as WorkInput);
    expect(b.item(id).stage).toBe("Done");
  }
});

test("a check that was the owner's from the start says so where they chose who finishes work", () => {
  const b = led();
  const came = (id: string) => {
    const { p, standard, now, there } = b.state;
    const [r] = openOn(p, id);
    const why =
      r && cameWhy(p, b.item(id), r, { standard: { review: standard, now: +now }, there });
    return why && { note: why.note, says: why.says.text };
  };
  const ids = Array.from({ length: 4 }, (_, i) => b.act(issue(`Piece ${i}`)));
  const [own = "", away = "", bad = "", mine = ""] = ids;
  send(b, own, planner);
  b.state.there = here("Third");
  send(b, away);
  send(b, bad, asBuilder, { concerns: ["failed-tests"] });
  b.act({ type: "ownerCheck", id: mine, on: true });
  send(b, mine);
  const did = {
    note: "Planner did this itself",
    says: "It comes to you because Planner did it itself.",
  };
  const gone = {
    note: "Planner isn't connected",
    says: "It comes to you because Planner isn't connected.",
  };
  // The last two come to them whoever is there.
  expect(ids.map(came)).toEqual([did, gone, undefined, undefined]);
  for (const there of [here("Planner"), undefined]) {
    b.state.there = there;
    expect(ids.map(came)).toEqual([did, undefined, undefined, undefined]);
  }
  // Where the owner chose nobody, or checks everything, nothing is said of it.
  b.state.there = [];
  b.act({ type: "level", level: "hands-on" });
  expect(ids.map(came)).toEqual([undefined, undefined, undefined, undefined]);
  b.act({ type: "level", level: "delegated", coordinator: null });
  expect(ids.map(came)).toEqual([undefined, undefined, undefined, undefined]);
});

test("an epic with everything done says so, and whose it is", () => {
  const b = led();
  const whole = b.act(epic("Checkout redesign"));
  const piece = b.act(issue("Cart", { parent: whole }));
  send(b, piece, planner);
  const [request] = openOn(b.state.p, piece);
  b.act({ type: "close", id: piece, ...(request ? { request: request.id } : {}) } as WorkInput);
  expect(says(b)).toEqual([
    {
      note: "Planner did this itself",
      says: "It comes to you because Planner did the work in it itself.",
    },
  ]);
  const other = b.act(epic("Search"));
  const some = b.act(issue("Index", { parent: other }));
  send(b, some);
  settle(b, some);
  expect(says(b)).toHaveLength(1);
  b.state.there = here("Third");
  expect(says(b).at(-1)).toEqual({
    note: "Planner isn't connected",
    says: "It comes to you because Planner isn't connected.",
  });
  // It is one row in the Inbox, and counts.
  const rows = inboxRows({ projects: [b.state.p], now: +b.state.now, owners: owners(b) });
  expect(rows.filter(({ look }) => !look).map(({ title }) => title)).toContain("Search");
});

/** Planner coordinates four hours on an epic with these issues, in a project the owner checks. */
function away(n = 4) {
  const b = bench();
  b.state.coordinator = true;
  b.state.there = here("Planner", "Third");
  const whole = b.act(epic("Checkout redesign"));
  const ids = Array.from({ length: n }, (_, i) => b.act(issue(`Piece ${i}`, { parent: whole })));
  const outside = b.act(issue("Elsewhere"));
  const start = () => b.act(session([whole], "delegated", "Planner"));
  return { b, whole, ids, outside, start };
}

test("once a session ends, one place says what the coordinator finished and what waits", () => {
  const { b, whole, ids, outside, start } = away();
  const [one = "", two = "", own = "", open = ""] = ids;
  expect(result(b)).toBeUndefined();
  const id = start();
  for (const each of [one, two]) {
    send(b, each);
    settle(b, each);
  }
  // This one is the owner's from the start, and that one was to be checked by Planner.
  send(b, own, planner);
  send(b, open);
  send(b, outside, third);
  expect(result(b)).toBeUndefined();
  expect(says(b)).toEqual([]);
  b.state.now = later(5);
  const said = result(b) as SessionResult;
  expect(said).toMatchObject({ session: id, name: "Checkout redesign", coordinator: "Planner" });
  expect(said.finished.map(({ title }) => title)).toEqual(["Piece 0", "Piece 1"]);
  // What waits elsewhere in the project isn't from this session.
  expect(said.waits.map(({ itemId }) => itemId)).toEqual([own, open]);
  expect(needs(b).length).toBe(3);
  expect(resultWords(said)).toBe("Planner finished 2 issues, and 2 things wait for you.");
  // Those two are the ones that are still open, so they aren't told of twice.
  expect(stillWords(said)).toBe("Nothing else in it is open.");
  expect(says(b)).toEqual([
    {
      note: "The work session ended",
      says: "It comes to you because the work session with Planner has ended.",
    },
  ]);

  // It goes by what stands now: one goes back, and the owner finishes the rest.
  b.act({
    type: "edit",
    id: one,
    fields: { kind: "Issue", title: "Piece 0", parent: whole, stage: "To do" },
  } as never);
  expect(resultWords(result(b) as SessionResult)).toContain("Planner finished 1 issue, and");
  for (const each of [own, open]) {
    const [request] = openOn(b.state.p, each);
    b.act({ type: "close", id: each, request: request?.id } as WorkInput);
  }
  const now = result(b) as SessionResult;
  expect(resultWords(now)).toBe("Planner finished 1 issue, and nothing from it waits for you.");
  expect(now.finished.map(({ title }) => title)).toEqual(["Piece 1"]);
  // The Inbox tells of it for a week, and no longer once there is a newer one.
  const lately = (hours: number) => endedLately([b.state.p], needs(b), +later(hours)).length;
  expect([lately(5), lately(4 + 7 * 24 - 1), lately(4 + 7 * 24 + 1)]).toEqual([1, 1, 0]);
  start();
  expect(result(b)).toBeUndefined();
});

test("what is on hold is told of, and what is left is counted besides all that", () => {
  const { b, whole, ids, start } = away(5);
  const [one = "", own = "", open = ""] = ids;
  start();
  send(b, one);
  settle(b, one);
  // Planner did this itself, so it is the owner's, and nobody has to look while it is on hold.
  send(b, own, planner);
  const hold = (id: string, by = planner) =>
    b.act({ type: "hold", id, reason: "Wait for the shop" } as WorkInput, by);
  hold(own);
  b.state.now = later(5);
  const both = () => {
    const now = result(b) as SessionResult;
    return `${resultWords(now)} ${stillWords(now)}`;
  };
  expect(both()).toBe(
    "Planner finished 1 issue, and 1 issue is on hold. 3 open issues are left besides that.",
  );
  expect((result(b) as SessionResult).held.map(({ id }) => id)).toEqual([own]);
  send(b, open);
  b.act({ type: "ownerCheck", id: open, on: true } as WorkInput);
  expect(both()).toBe(
    "Planner finished 1 issue, 1 thing waits for you, and 1 issue is on hold. 2 open issues are left besides those.",
  );
  hold(whole, owner);
  expect(both()).toContain(", 1 thing waits for you, and 1 issue and 1 epic are on hold.");
  // Once it isn't on hold any more, it waits for the owner again.
  for (const id of [own, whole]) b.act({ type: "unhold", id } as WorkInput);
  expect(both()).toBe(
    "Planner finished 1 issue, and 2 things wait for you. 2 open issues are left besides those.",
  );
});

test("the Details move only for what shows of it, and say what the session has of its own", () => {
  const { b, ids, start } = away();
  const label = () => checksLabel(b.state.p, b.state.standard, +b.state.now);
  const seen = (more: Partial<DetailsFrom> = {}, sessions = true) =>
    detailsPlaces(
      {
        ...{ project: b.state.p, data: focus(b.state.p, () => 0, b.state.now, []), waits: 0 },
        ...{ needs: needs(b), now: +b.state.now, ...more },
      },
      { view: undefined, requirements: false, sessions },
      b.state.standard,
    );
  expect(label()).toBe("You check finished work");
  start();
  expect(label()).toBe("You check finished work, except in the work session");
  b.act({ type: "level", level: "hands-on", capability: b.act(epic("Search")) });
  expect(label()).toBe("You check finished work, except in 1 epic and in the work session");
  // It is no exception where the project says the same.
  b.act({ type: "level", level: "delegated" });
  expect(label()).toBe("Your coordinator checks finished work, except in 1 epic");
  b.act({ type: "level", level: null });
  send(b, ids[0] ?? "");
  b.state.now = later(5);
  expect(label()).toBe("You check finished work, except in 1 epic");
  // What waits is part of what the open fold shows, and of nothing while it is folded.
  expect(seen()).not.toBe(seen({ needs: [] }));
  expect(seen({}, false)).toBe(seen({ needs: [] }, false));
});

test("a session the owner finished early, or with nothing done, says that", () => {
  const { b, whole, ids, start } = away(1);
  const [one = ""] = ids;
  const id = start();
  b.act(during({ type: "finish", id }));
  const nothing = result(b) as SessionResult;
  expect(resultWords(nothing)).toBe(
    "Planner didn't finish anything, and nothing from it waits for you.",
  );
  expect(stillWords(nothing)).toBe("1 open issue is left.");
  const second = start();
  send(b, one);
  settle(b, one);
  close(b, whole, planner);
  b.act(during({ type: "finish", id: second }));
  const all = result(b) as SessionResult;
  expect(resultWords(all)).toBe(
    "Planner finished 1 issue and 1 epic, and nothing from it waits for you.",
  );
  expect(stillWords(all)).toBe("Everything in it is done.");
  // One without work of its own has nothing of the kind to say.
  b.act({
    type: "session",
    action: {
      ...{ type: "start", objectives: ["Look around"], timeZone: "America/New_York" },
      coordinator: { kind: "Agent", name: "Planner" },
      length: { type: "minutes", minutes: 60 },
    },
  } as WorkInput);
  b.state.now = later(5);
  expect(result(b)).toBeUndefined();
});

test("many reports count for the session only where they are about its work", () => {
  const { b, whole, start } = away();
  start();
  const report = (title: string, more: object = {}) =>
    b.act({ ...issue(title, more), suggest: true } as WorkInput, asBuilder);
  for (let i = 0; i < 3; i++) report(`Hum ${i}`, { parent: whole });
  for (let i = 0; i < 2; i++) report(`Buzz ${i}`);
  b.state.now = later(5);
  b.act({ type: "level", level: "hands-on" }, owner);
  const found = result(b) as SessionResult;
  const inside = found.waits.filter(({ kind }) => kind === "triage");
  expect(needs(b).find(({ kind }) => kind === "triage")).toMatchObject({ many: 5 });
  expect(inside).toMatchObject([{ many: 3 }]);
  expect(resultWords(found)).toBe("Planner didn't finish anything, and 3 things wait for you.");
});

test("the handoff is worked out when two pieces changed places in the session", () => {
  const b = bench();
  const step = (title: string, parent: string) =>
    b.act({ type: "create", fields: { kind: "Subtask", title, parent } } as WorkInput);
  const top = b.act(issue("Checkout"));
  const cart = step("Cart", top);
  const form = step("Form", cart);
  const id = b.act({
    type: "session",
    action: {
      ...{ type: "start", objectives: ["Finish it"], timeZone: "America/New_York" },
      ...{ coordinator: null, length: { type: "minutes", minutes: 60 } },
    },
  } as WorkInput);
  b.act({ type: "claim", id: cart, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
  b.act({ type: "progress", id: cart, note: "Half of it" } as WorkInput, asBuilder);
  b.act({ type: "comment", id: form, note: "Later" } as WorkInput);
  b.act({ type: "release", id: cart } as WorkInput, asBuilder);
  b.move(form, { parent: top });
  b.move(cart, { parent: form });
  b.act(during({ type: "finish", id }));
  const rows = closingHandoff(b.state.p, id, b.state.now)?.rows;
  expect(
    rows?.map(({ item, outcome, worker }) => [item.title, outcome, worker?.last.type]),
  ).toEqual([["Cart", "released", "release"]]);
});
