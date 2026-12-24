import { expect, test } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import { type AnswerInput, acceptAction } from "../packages/core/answers";
import { ownersNow } from "../packages/core/coordinatorPage";
import { inboxRows } from "../packages/core/inboxPage";
import { cameWords, ownersWords } from "../packages/core/levelPage";
import { needsYou } from "../packages/core/now";
import { openOn } from "../packages/core/requests";
import {
  endedLately,
  resultWords,
  type SessionResult,
  sessionResult,
  stillWords,
} from "../packages/core/sessionWork";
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
  owners(b).map((r) => ownersWords(r, { review: b.state.standard, now: +b.state.now }));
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
      says: "Scout isn't connected, so this is yours to check. Approve it or send it back.",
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
      says: "Only you can finish issues here. Approve it or send it back.",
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
    return r && cameWords(p, b.item(id), r, { review: standard, now: +now }, there);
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
    says: "Planner did this, so only you can finish it.",
  };
  const gone = {
    note: "Planner isn't connected",
    says: "Planner isn't connected, so this came to you.",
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
      says: "Everything in this epic is done. Planner did the work itself, so only you can finish it. Open it, and set it to done if it's right.",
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
    says: "Everything in this epic is done. Planner isn't connected, so this is yours to check. Open it, and set it to done if it's right.",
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
  expect(stillWords(said)).toBe("2 open issues are left.");
  expect(says(b)).toEqual([
    {
      note: "The work session ended",
      says: "The work session with Planner has ended, so this is yours to check. Approve it or send it back.",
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
