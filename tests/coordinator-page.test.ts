import { expect, test } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import { closedUnchecked } from "../packages/core/agentsPage";
import {
  type AnswerInput,
  acceptAction,
  answerAbout,
  answerWords,
  carriedFrom,
  failAction,
  Outbox,
  passAction,
  returnAction,
  showsIn,
} from "../packages/core/answers";
import {
  agentReviews,
  bugsLeft,
  type Check,
  checksOf,
  checkText,
  helperLine,
  settledWords,
  sinceWords,
  wentWords,
} from "../packages/core/checks";
import { closingHandoff } from "../packages/core/closing";
import { handedWords } from "../packages/core/coordinatorPage";
import { Drafts } from "../packages/core/drafts";
import { openOn, spotOn } from "../packages/core/requests";
import { facts } from "../packages/core/rollup";
import { checkNext } from "../packages/core/whatNext";
import { changesSince, doneBefore, partsOf, readOf } from "../packages/core/wholeCheck";
import {
  type As,
  asBuilder,
  asCoordinator,
  bench,
  issue,
  now,
  owner,
} from "./fixtures/requirements";
import { RequirementDesk } from "./fixtures/requirements-desk";
import { said } from "./fixtures/said";

/*
 * What the owner's screens say of work a coordinator has, and what happens when they settle it
 * themselves (B63). What Hub lets agents do is in coordinators.test.ts, and the lines about
 * levels are in level-page.test.ts.
 */

const third: As = { client: "d/one", agent: "Third" };
const helper = { doneBy: "Builder" };
const says = "Coordinator says “Builder” did the work";
/** A project left to agents, with one connected that could check. */
function delegated() {
  const b = bench();
  b.state.coordinator = true;
  b.act({ type: "level", level: "delegated" });
  const send = (more: object = {}, extra: object = {}, as: As = asBuilder) => {
    const id = b.act(issue("Trim the oscillator", more, extra));
    return { id, request: b.deliver(id, as) };
  };
  const close = (id: string, more: object = {}, as: As = asCoordinator) =>
    b.act({ type: "close", id, note: "Played it for an hour", ...more } as WorkInput, as);
  const alone = (request: string): Check => ({
    requests: [b.request(request)],
    requirements: [],
    closes: [],
  });
  const went = (request: string) => wentWords(b.state.p, b.request(request), true);
  return { b, send, close, alone, went };
}

/** The bar over a project: what it says of an answer while that waits, and once it was sent. */
function bar({ state, act }: ReturnType<typeof bench>) {
  const drafts = new Drafts();
  const outbox = new Outbox({
    send: async (_p, action, requestId) => {
      try {
        act(action, owner, requestId);
        return { ok: true, project: state.p };
      } catch (e) {
        return { ok: false, reason: (e as { reason: "held" }).reason };
      }
    },
    project: () => state.p,
    reload: async () => {},
    saved: () => {},
    changed: () => {},
    leave: () => {},
  });
  const give = async (request: string, action: AnswerInput, between = () => {}) => {
    outbox.post(state.p, { id: crypto.randomUUID(), request, action });
    const words = () => {
      const e = outbox.list().find((one) => one.request === request);
      if (!e) throw Error("Not in the bar");
      return { about: answerAbout(e, state.p).said, ...answerWords(e, state.p) };
    };
    const { about, text: before } = words();
    between();
    await outbox.flush();
    const { text: after, open } = words();
    return { about, before, after, ...(open ? { open } : {}) };
  };
  return { drafts, give };
}

/* Who did it */

test("everywhere Hub says who closed something, a helper is told as that agent's word (B63)", () => {
  const { b, send, close, alone, went } = delegated();
  const { id, request } = send({}, {}, asCoordinator);
  const read = readOf(b.state.p, alone(request));
  close(id, { request, ...helper });
  const closed = `Closed by Coordinator, not reviewed by you. ${says}`;
  // On the settled line it comes after who asked, so it starts small there.
  expect(settledWords(b.request(request))).toBe(closed.replace("Closed", "closed"));
  expect(went(request)).toEqual({ text: `${closed}.` });
  expect(changesSince(b.state.p, read).map((one) => one.text)).toEqual([
    `Coordinator closed PS-1 before you reviewed it. ${says}.`,
  ]);
  const later = now.getTime() + 60_000;
  expect(closedUnchecked([b.state.p], later)[0]).toMatchObject({
    unchecked: "Coordinator",
    ...helper,
  });
  // One that names nobody says nothing of it.
  const other = send();
  close(other.id, { request: other.request });
  expect(settledWords(b.request(other.request))).toBe("closed by Coordinator, not reviewed by you");
  const row = closedUnchecked([b.state.p], later).find((one) => one.item.id === other.id);
  expect(row).toBeDefined();
  expect(row).not.toHaveProperty("doneBy");
});

test("a spot check tells who did it, and so does work that was closed before a whole check (B63)", () => {
  const { b, close, went } = delegated();
  const need = b.need("Stay in tune");
  const piece = () => {
    const id = b.act(issue("Trim the oscillator", {}, { cites: [need] }));
    return { id, request: "" };
  };
  const [one, two] = [piece(), piece()];
  // Two are open, so neither is the last one while the first is closed.
  b.state.pick = true;
  one.request = b.deliver(one.id, asCoordinator);
  close(one.id, { request: one.request, ...helper });
  b.state.pick = false;
  const spot = spotOn(b.state.p, one.id);
  if (!spot) throw Error("Not picked");
  expect(checkText(b.state.p, spot).closed).toMatchObject({ by: "Coordinator", ...helper });
  expect(helperLine("Builder", "Coordinator")).toBe(`${says}.`);
  expect(went(one.request)).toEqual({
    text: `Closed by Coordinator, not reviewed by you. ${says}.`,
    next: spot.id,
  });
  // The last piece is the owner's, whose check of the whole names the one before it.
  b.deliver(two.id);
  const check = checksOf(b.state.p).find((one) => one.requirements.length);
  if (!check) throw Error("No whole check");
  expect(doneBefore(b.state.p, check).map((d) => d.unchecked)).toEqual([
    `Closed by Coordinator, not reviewed by you. ${says}`,
  ]);
  b.verify(
    [need],
    check.requests.map((r) => r.id),
  );
  const closed = facts(b.state.p).closed.get(one.id);
  if (!closed) throw Error("Not closed");
  expect(sinceWords(b.state.p, closed)).toBe(
    `Closed by Coordinator. ${says}. You reviewed PS-R1 since.`,
  );
});

test("a session's summary keeps who did it, until the work is out of Done (B63)", () => {
  const at = new Date(2026, 11, 22, 12);
  const d = new RequirementDesk(at);
  d.judged = { ...d.judged, coordinator: true };
  d.act({ type: "level", level: "delegated" }, -200);
  const start = {
    type: "start" as const,
    objectives: ["Ship it"],
    coordinator: null,
    timeZone: "Europe/Berlin",
    length: { type: "minutes" as const, minutes: 120 },
  };
  const session = d.act({ type: "session", action: start }, -100);
  const made = ["Tune the filter", "Label the jack"].map((title) => {
    const id = d.issue(title);
    const worker = { kind: "Agent", name: "Coordinator" };
    d.act({ type: "claim", id, worker } as WorkInput, -90, "Coordinator");
    const review = { type: "review", id, note: "Ready", release: true } as WorkInput;
    const request = d.act(review, -80, "Coordinator");
    const close = { type: "close", id, request, note: "Tried it", ...helper } as WorkInput;
    d.act(close, -70, "Coordinator");
    return id;
  });
  d.move(made[1] ?? "", "To do", -60);
  const rows = closingHandoff(d.p, session, new Date(at.getTime() + 60 * 60_000))?.rows ?? [];
  expect(made.map((id) => rows.find((row) => row.item.id === id)?.doneBy)).toEqual([
    "Builder",
    null,
  ]);
});

/* Where it goes */

test("a check a coordinator left to the owner leads there, and says how it came (B63)", () => {
  const { b, send, went } = delegated();
  const { id, request } = send();
  const hand = { type: "answer", id, request, outcome: "approved" } as const;
  b.act({ ...hand, note: "I can't hear the difference" }, asCoordinator);
  const [verify] = openOn(b.state.p, id);
  if (!verify) throw Error("No check");
  expect(settledWords(b.request(request))).toBe("left to you by Coordinator");
  const looked = "Coordinator looked at this and left it to you.";
  expect(went(request)).toEqual({ text: looked, next: verify.id });
  // From the one that did it, it is no look at all, and history doesn't call it one.
  const own = send({}, {}, asCoordinator);
  b.act({ type: "answer", id: own.id, request: own.request, outcome: "approved" }, asCoordinator);
  const [next] = openOn(b.state.p, own.id);
  const by = "Coordinator did this and left the review to you. No other agent has looked at it.";
  expect(went(own.request)).toEqual({ text: by, next: next?.id });
  expect(said(b.state.p)).toBe("Coordinator left the review of this to you");
  // Sent again since, the way leads to the check that is open now, which nobody left to them.
  b.move(id, { stage: "Doing" }, third);
  const again = b.deliver(id);
  expect(went(request)).toEqual({ text: looked, next: again });
  expect(handedWords(b.state.p, b.request(again))).toBeUndefined();
});

test("work that comes back to a coordinator leads the owner to its new check (B63)", () => {
  const { b, send, went } = delegated();
  const { id, request } = send();
  const again = b.deliver(id);
  expect(b.request(again).for).toEqual({ kind: "Coordinator" });
  expect(went(request)).toEqual({ text: "Builder finished PS-1 again.", next: again });
  b.act({ type: "return", id, request: again, note: "It hums" }, asCoordinator);
  expect(went(again)).toEqual({ text: "Coordinator sent PS-1 back." });
  expect(agentReviews([b.state.p])).toEqual([]);
});

/* The owner settles it */

test("the owner accepts or returns what waits for a coordinator in one write (B63)", () => {
  const { b, send } = delegated();
  const one = send();
  expect(acceptAction(b.request(one.request))).toEqual({
    type: "close",
    id: one.id,
    request: one.request,
  });
  b.act(acceptAction(b.request(one.request)));
  expect(b.item(one.id).stage).toBe("Done");
  // What the button said, here and wherever it is told later.
  expect(settledWords(b.request(one.request))).toBe("approved by you");
  expect(closedUnchecked([b.state.p], now.getTime() + 60_000)).toEqual([]);
  const two = send();
  const back = returnAction(b.request(two.request), "  It hums\n");
  expect(back).toEqual({ type: "return", id: two.id, request: two.request, note: "It hums" });
  b.act(back);
  expect(b.item(two.id).stage).not.toBe("Review");
  expect(settledWords(b.request(two.request))).toBe("sent back by you");
});

test("bugs under the work are named before the owner accepts it, and stay open (B63)", () => {
  const { b, send } = delegated();
  const { id, request: first } = send();
  // The owner took this one over, and failed it with a bug.
  b.act({ type: "answer", id, request: first, outcome: "approved" });
  const mine = openOn(b.state.p, id)[0]?.id ?? "";
  const bug = crypto.randomUUID();
  b.act({
    type: "return",
    id,
    request: mine,
    note: "It clicks",
    bug: { id: bug, title: "It clicks" },
  });
  const request = b.deliver(id);
  const bugs = () => bugsLeft(b.state.p, b.request(request));
  expect(bugs()).toMatchObject({ open: [], stays: [{ item: { id: bug }, why: "stays open" }] });
  b.act(acceptAction(b.request(request)));
  expect([b.item(id).stage, b.item(bug).stage]).toEqual(["Done", "To do"]);
});

test("the bar says that the owner accepted it, or what came between (B63)", async () => {
  const { b, send, close } = delegated();
  const { give } = bar(b);
  const one = send();
  expect(await give(one.request, acceptAction(b.request(one.request)))).toEqual({
    about: "Approve",
    before: "You approved PS-1. Hub saves this in 5 seconds.",
    after: "You approved PS-1. It's closed now.",
  });
  const two = send();
  const back = await give(two.request, returnAction(b.request(two.request), "It hums"));
  expect(back.about).toBe("Send back");
  expect(back.before).toBe("You sent PS-2 back. Hub saves this in 5 seconds.");
  expect(back.after).toBe("You sent PS-2 back. It's back with Builder.");
  // A hold comes first, and is told in the same words.
  const three = send();
  const held = await give(three.request, acceptAction(b.request(three.request)), () => {
    b.act({ type: "hold", id: three.id, reason: "Wait for the case" });
  });
  expect(held.after).toBe(
    "Your answer wasn't saved, because PS-3 is on hold. Take it off hold first.",
  );
  // A coordinator was faster, and what the owner wrote isn't lost without a word.
  const four = send();
  const late = await give(four.request, returnAction(b.request(four.request), "It hums"), () => {
    close(four.id, { request: four.request });
  });
  expect(late.after).toBe(
    "Closed by Coordinator, not reviewed by you, so your answer wasn't saved. Your note is kept.",
  );
  const five = send({}, {}, asCoordinator);
  const helped = await give(five.request, acceptAction(b.request(five.request)), () => {
    close(five.id, { request: five.request, ...helper });
  });
  expect(helped.after).toBe(
    `Closed by Coordinator, not reviewed by you. ${says}. So your answer wasn't saved.`,
  );
});

test("what the owner had begun to write goes to their own check, and to the next one (B63)", () => {
  const { b, send, alone } = delegated();
  const drafts = new Drafts();
  const said = { form: "fail" as const, wrong: "It drifts" };
  const { id, request } = send();
  drafts.keep(request, said);
  // Sent again, it waits for a coordinator again, and what they wrote is there.
  const again = b.deliver(id);
  expect(drafts.of(b.state.p, alone(again))).toEqual(said);
  b.act({ type: "answer", id, request: again, outcome: "approved" }, asCoordinator);
  const [verify] = openOn(b.state.p, id);
  if (!verify) throw Error("No check");
  expect(carriedFrom(b.state.p, verify, (one) => one === again)).toBe(again);
  expect(drafts.of(b.state.p, alone(verify.id))).toEqual(said);
  // Sent back by an agent, it was answered, so what they wrote stays with that one.
  const other = send();
  drafts.keep(other.request, said);
  b.act({ type: "return", id: other.id, request: other.request, note: "No" }, asCoordinator);
  const next = b.deliver(other.id);
  expect(drafts.of(b.state.p, alone(next))).toEqual({});
  expect(drafts.peek(other.request)).toEqual(said);
});

/* The last issue of a requirement */

/** Pieces of one User requirement in a project left to agents, sent one by one. */
function pieces(titles = ["Trim the oscillator", "Tune the filter"]) {
  const d = delegated();
  const { b } = d;
  const need = b.need("Stay in tune");
  const ids = titles.map((title) => b.act(issue(title, {}, { cites: [need] })));
  const [first = "", second = ""] = ids;
  /** Something finished the other piece, so the first is the last one. */
  const finish = (id = second) => b.move(id, { stage: "Done" });
  return { ...d, need, first, second, finish };
}

test("accepting the last piece says that its requirement still needs a check, and leads there (B63)", async () => {
  const { b, need, first, finish, alone } = pieces();
  const request = b.deliver(first);
  expect(b.request(request).for).toEqual({ kind: "Coordinator" });
  // With another piece open there is nothing to say, but for what it is part of.
  const part = () => partsOf(b.state.p, alone(request)).map((one) => one.text);
  expect(checkNext(b.state.p, first).text).toBe("If you approve, PS-1 is done.");
  expect(part()).toEqual(["Part of PS-R1, 0 of 2 issues built"]);
  finish();
  expect(part()).toEqual(["Part of PS-R1, 1 of 2 issues built"]);
  expect(checkNext(b.state.p, first).text).toBe(
    "If you approve, PS-1 is done. PS-R1 still needs your review after that.",
  );
  const saved = await bar(b).give(request, acceptAction(b.request(request)));
  expect(saved.after).toBe("You approved PS-1. It's closed now. PS-R1 still needs your review.");
  expect(saved.open).toEqual({ requirement: need, label: "Review" });
  // That is so: all of it is done, and nobody has checked it.
  expect(b.item(first).stage).toBe("Done");
  expect(b.view(need)).toMatchObject({ status: "delivered", unchecked: true });
});

test("passing the last piece by itself says the same, and leads there too (B63)", async () => {
  const { b, need, first, finish } = pieces();
  // Nobody else could check it, so it came to the owner while there was more to do.
  b.state.coordinator = false;
  const request = b.deliver(first);
  expect(b.request(request).kind).toBe("verify");
  finish();
  const saved = await bar(b).give(request, passAction(b.request(request), [], []));
  expect(saved.after).toBe("You approved PS-1. It's closed now. PS-R1 still needs your review.");
  expect(saved.open).toEqual({ requirement: need, label: "Review" });
  expect(b.view(need)).toMatchObject({ status: "delivered", unchecked: true });
  // One of several says nothing of it.
  const more = pieces();
  more.b.state.coordinator = false;
  const one = more.b.deliver(more.first);
  const part = await bar(more.b).give(one, passAction(more.b.request(one), [], []));
  expect(part.after).toBe("You approved PS-1. It's closed now.");
  expect(part).not.toHaveProperty("open");
});

test("a piece that became the last one while the answer waited is told so too (B63)", async () => {
  const { b, need, first, finish } = pieces();
  const request = b.deliver(first);
  const { give } = bar(b);
  const saved = await give(request, acceptAction(b.request(request)), () => finish());
  expect(saved.before).toBe("You approved PS-1. Hub saves this in 5 seconds.");
  expect(saved.after).toBe("You approved PS-1. It's closed now. PS-R1 still needs your review.");
  expect(saved.open).toEqual({ requirement: need, label: "Review" });
  // Accepted while there is more to do, it is one of several, and so is one that goes back.
  const other = pieces();
  const [one, two] = [other.b.deliver(other.first), other.b.deliver(other.second)];
  const next = bar(other.b);
  const more = await next.give(one, acceptAction(other.b.request(one)));
  expect(more.after).toBe("You approved PS-1. It's closed now.");
  expect(more).not.toHaveProperty("open");
  // By now the second is the last, and returning it leaves nothing to check.
  expect(checkNext(other.b.state.p, other.second).text).toMatch(/PS-R1 still needs your review/);
  const back = await next.give(two, returnAction(other.b.request(two), "It hums"));
  expect(back.after).toBe("You sent PS-2 back. It's back with Builder.");
});

test("work an agent added keeps a requirement open, and one checked before stays so (B63)", async () => {
  const { b, need, first, finish } = pieces();
  const request = b.deliver(first);
  finish();
  // An agent links another piece, which may never have been part of it.
  const extra = b.act(issue("Log the drift"));
  b.cite(extra, [need], asCoordinator);
  expect(b.view(need).byAgent).toEqual([extra]);
  expect(checkNext(b.state.p, first).text).toMatch(/PS-R1 still needs your review/);
  const saved = await bar(b).give(request, acceptAction(b.request(request)));
  expect(saved.after).toBe(
    "You approved PS-1. It's closed now. PS-R1 isn't met yet, because PS-3 isn't done.",
  );
  expect(saved.open).toEqual({ requirement: need, label: "Open it" });

  // Two requirements at once: both are named, and the first one is where it leads.
  const two = delegated();
  const needs = ["Stay in tune", "Keep time"].map((title) => two.b.need(title));
  const [both = "", rest = ""] = ["Trim it", "Tune it"].map((title) =>
    two.b.act(issue(title, {}, { cites: needs })),
  );
  const sent = two.b.deliver(both);
  two.b.move(rest, { stage: "Done" });
  expect(checkNext(two.b.state.p, both).text).toBe(
    "If you approve, PS-1 is done. PS-R1 and PS-R2 still need your review after that.",
  );
  const done = await bar(two.b).give(sent, acceptAction(two.b.request(sent)));
  expect(done.after).toBe(
    "You approved PS-1. It's closed now. PS-R1 and PS-R2 still need your review.",
  );
  expect(done.open).toEqual({ requirement: needs[0], label: "Review the first" });

  // The owner has checked this one. More work for it doesn't undo that, so nothing is left to do.
  const past = delegated();
  const old = past.b.need("Stay in tune");
  const was = past.b.act(issue("Trim it", {}, { cites: [old] }));
  past.b.move(was, { stage: "Done" });
  past.b.verify([old]);
  const [late = "", later = ""] = ["Tune it", "Log it"].map((title) =>
    past.b.act(issue(title, {}, { cites: [old] })),
  );
  const last = past.b.deliver(late);
  past.b.move(later, { stage: "Done" });
  expect(past.b.status(old)).toBe("verified");
  expect(checkNext(past.b.state.p, late).text).toBe("If you approve, PS-2 is done.");
  const quiet = await bar(past.b).give(last, acceptAction(past.b.request(last)));
  expect(quiet.after).toBe("You approved PS-2. It's closed now.");
  expect(quiet).not.toHaveProperty("open");

  // Nor does a technical one ask for the owner's check.
  const inside = delegated();
  const technical = inside.b.need("Log every note", { for: "technical" });
  const only = inside.b.act(issue("Trim it", {}, { cites: [technical] }));
  const waits = inside.b.deliver(only);
  expect(checkNext(inside.b.state.p, only).text).toBe("If you approve, PS-1 is done.");
  const closed = await bar(inside.b).give(waits, acceptAction(inside.b.request(waits)));
  expect(closed.after).toBe("You approved PS-1. It's closed now.");
});

/* The owner's own check goes on to a coordinator */

/**
 * Work that came to the owner while nobody else could check it, and then someone connected. What
 * they haven't answered stays with them, but in another window they took it back or failed it,
 * so that what `again` sends is a coordinator's to check first.
 */
function mine() {
  const { b, alone, went } = delegated();
  b.state.coordinator = false;
  const id = b.act(issue("Trim the oscillator"));
  const verify = b.deliver(id);
  b.state.coordinator = true;
  expect(b.request(verify).kind).toBe("verify");
  const bug = { id: crypto.randomUUID(), title: "It clicks" };
  const again = {
    "taken back": () => b.move(id, { stage: "Doing" }),
    failed: () => b.act({ type: "return", id, request: verify, note: "It clicks", bug }),
  };
  const send = (how: keyof typeof again) => {
    again[how]();
    return b.deliver(id);
  };
  return { b, id, verify, alone, went, send };
}
const toLead =
  "Builder finished PS-1 again, and this time a coordinator reviews it, so your answer wasn't saved.";

test("a check that goes to a coordinator while the owner fails it leads there with their note (B63)", async () => {
  const said = { form: "fail" as const, wrong: "It hums at 50 Hz" };
  const bug = { id: crypto.randomUUID(), title: said.wrong };
  const text = "Builder finished PS-1 again, and this time a coordinator reviews it.";
  const { b, verify, alone, went, send } = mine();
  const { give, drafts } = bar(b);
  drafts.keep(verify, said);
  let next = "";
  const saved = await give(verify, failAction(b.request(verify), said.wrong, bug), () => {
    next = send("taken back");
  });
  expect(b.request(next).for).toEqual({ kind: "Coordinator" });
  expect(saved.after).toBe(`${toLead} Your note is kept.`);
  expect(saved.open).toEqual({ request: next, label: "Open the new review" });
  // The pane they had open says the same, and what they wrote is in the form that returns it.
  expect(went(verify)).toEqual({ text, next });
  expect(showsIn(b.state.p, b.request(verify), next, false)).toBe(true);
  expect(drafts.of(b.state.p, alone(next))).toEqual(said);
  expect(drafts.peek(verify)).toBeUndefined();

  // Failed in the other window, it was answered, so this note stays where it can be read.
  const other = mine();
  const both = bar(other.b);
  both.drafts.keep(other.verify, said);
  const fail = failAction(other.b.request(other.verify), said.wrong, bug);
  const late = await both.give(other.verify, fail, () => {
    next = other.send("failed");
  });
  expect(late.after).toBe(`${toLead} Your note is kept.`);
  expect(late.open).toEqual({ request: other.verify, label: "Open" });
  expect(other.went(other.verify)).toEqual({ text, next });
  expect(both.drafts.of(other.b.state.p, other.alone(next))).toEqual({});
  expect(both.drafts.peek(other.verify)).toEqual(said);
});

test("a Pass that comes too late leads to the coordinator's check, and keeps its follow-ups (B63)", async () => {
  const plain = mine();
  let next = "";
  const pass = passAction(plain.b.request(plain.verify), [], []);
  const saved = await bar(plain.b).give(plain.verify, pass, () => {
    next = plain.send("taken back");
  });
  expect(saved.after).toBe(toLead);
  expect(saved.open).toEqual({ request: next, label: "Open the new review" });
  expect(plain.b.item(plain.id).stage).toBe("Review");
  // Follow-ups have no place there, so the way leads to where they can be read first.
  const more = mine();
  const ups = [{ id: crypto.randomUUID(), title: "Label the knob" }];
  const late = passAction(more.b.request(more.verify), ups, []);
  const kept = await bar(more.b).give(more.verify, late, () => {
    next = more.send("taken back");
  });
  expect(kept.after).toBe(`${toLead} Your note is kept.`);
  expect(kept.open).toEqual({ request: more.verify, label: "Open" });
  expect(more.went(more.verify).next).toBe(next);
  expect(showsIn(more.b.state.p, more.b.request(more.verify), next, true)).toBe(false);
  // To another check of the owner's they go along, as before.
  more.b.state.coordinator = false;
  const own = more.send("taken back");
  expect(more.b.request(own).kind).toBe("verify");
  expect(more.went(more.verify)).toEqual({
    text: "Builder finished PS-1 again.",
    next: own,
  });
  expect(showsIn(more.b.state.p, more.b.request(more.verify), own, true)).toBe(true);
});

test("what the owner wrote on a spot check is there when the work comes back to a coordinator (B63)", () => {
  const { b, send, close, alone, went } = delegated();
  const { id, request } = send();
  b.state.pick = true;
  close(id, { request });
  b.state.pick = false;
  const spot = spotOn(b.state.p, id)?.id ?? "";
  const drafts = new Drafts();
  const said = { form: "fail" as const, wrong: "It drifts" };
  drafts.keep(spot, said);
  b.move(id, { stage: "Doing" }, third);
  expect(went(spot)).toEqual({ text: "Third reopened PS-1 first." });
  const again = b.deliver(id);
  expect(b.request(again).for).toEqual({ kind: "Coordinator" });
  expect(went(spot)).toEqual({ text: "Builder finished PS-1 again.", next: again });
  expect(drafts.of(b.state.p, alone(again))).toEqual(said);
});

test("the bar says that the owner accepted it in another window, not that they approved it (B63)", async () => {
  const { b, send } = delegated();
  const one = send();
  const lost = await bar(b).give(one.request, returnAction(b.request(one.request), "It hums"), () =>
    b.act(acceptAction(b.request(one.request))),
  );
  expect(lost.after).toBe("You approved PS-1, so your answer wasn't saved. Your note is kept.");
  // What an agent named to review it says yes to is approved, as ever.
  const id = b.act(issue("Tune it", { reviewer: { kind: "Agent", name: "Third" } }));
  const named = b.deliver(id);
  b.act({ type: "answer", id, request: named, outcome: "approved" }, third);
  expect(settledWords(b.request(named))).toBe("approved by Third");
  expect(wentWords(b.state.p, b.request(named)).text).toBe("Third approved PS-2.");
});
