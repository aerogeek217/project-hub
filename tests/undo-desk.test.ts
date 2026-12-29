import { expect, test } from "vitest";
import type { Item, WorkInput } from "../packages/contracts/work";
import { fixWords } from "../packages/core/answerNames";
import { answerAction, bugTitle, failAction, noAction } from "../packages/core/answers";
import { rowOf } from "../packages/core/checks";
import { fieldsOf } from "../packages/core/control";
import { requests } from "../packages/core/requests";
import { triageId } from "../packages/core/triagePage";
import { eventOf } from "../packages/core/undo";
import {
  answerLine,
  givenBy,
  sinceThat,
  takeBack,
  takeWork,
  toldOf,
  waitsAgain,
  wayBack,
} from "../packages/core/undoDesk";
import { typedIn } from "../packages/core/undoTyped";
import { IdeaDesk } from "./fixtures/idea-desk";
import { ownerWrites, undo } from "./fixtures/owner-writes";

/* What the owner sees of an answer they gave: Undo, or why not any more and what still works (B166). */

const now = new Date("2026-12-22T12:00:00.000Z");
const state = { now: now.getTime() };
const view = { status: ({ stage }: Item) => stage };
const uuid = () => crypto.randomUUID();
const last = (d: IdeaDesk) => d.p.revision;
/** Finished work that waits for a check, and the owner's approval of it. */
function approved(d = new IdeaDesk(now), title = "Smooth the knob") {
  const id = d.issue(title);
  const request = d.deliver(id, -20);
  d.act({ type: "close", id, request } as WorkInput, -10);
  return { d, id, request };
}

test("the line on an issue has Undo while nobody acted on the answer, and then says who did", () => {
  const { d, id } = approved();
  const event = last(d);
  expect(answerLine(d.p, id, state)).toMatchObject({
    ...{ event, words: "approved this", way: { undo: true } },
  });
  // Something else in the project, and mere reading, ends nothing.
  d.claim(d.issue("Draw the panel"), -9);
  expect(answerLine(d.p, id, state)?.way.undo).toBe(true);
  // What was written about it in messages does, as far as this window has read them.
  const wrote = [{ on: id, agent: "Builder", at: new Date(now.getTime() - 1000).toISOString() }];
  expect(answerLine(d.p, id, { ...state, wrote })?.way).toMatchObject({
    ended: { text: "Builder has written about this since." },
    offers: [{ does: "open", item: id, label: "Reopen" }],
  });
  const fields = { ...fieldsOf(d.item(id)), title: "Smooth both knobs" };
  d.act({ type: "edit", id, fields }, -8, "Builder");
  expect(answerLine(d.p, id, state)).toMatchObject({
    ...{ event, words: "approved this" },
    way: { ended: { text: "Builder has changed this since." }, offers: [{ does: "open" }] },
  });
  // It says so for a day.
  expect(answerLine(d.p, id, { now: now.getTime() + 25 * 60 * 60_000 })).toBeUndefined();
});

test("each button is there only while it works", () => {
  const d = new IdeaDesk(now);
  d.handsOn();
  const id = d.issue("Smooth the knob");
  const request = d.plan(id, "Sand it", "It's rough");
  d.act({ type: "answer", id, request, outcome: "answered", choice: 0 }, -15);
  const event = last(d);
  const offers = () => {
    const way = wayBack(d.p, event, id, state);
    return way && !way.undo ? way.offers.map(({ does, label }) => [does, label]) : way;
  };
  expect(offers()).toEqual({ undo: true });
  d.claim(id, -14);
  expect(offers()).toEqual([["take", "Stop Builder's work"]]);
  // Its hold is over by then, so there is nobody to take it from.
  expect(wayBack(d.p, event, id, { now: now.getTime() + 60 * 60_000 })).toMatchObject({
    offers: [],
  });
  const check = d.act({ type: "review", id, note: "Ready", release: true }, -5, "Builder");
  expect(offers()).toEqual([["fix", fixWords]]);
  d.act({ type: "close", id, request: check }, -4);
  expect(offers()).toEqual([["open", "Reopen"]]);
  // Nothing is said of what isn't an answer, or was taken back.
  expect(wayBack(d.p, 1, id, state)).toBeUndefined();
  expect(wayBack(d.p, last(d) + 5, id, state)).toBeUndefined();
});

test("what let something else begin says what that is, with a way to take it back", async () => {
  const d = new IdeaDesk(now);
  const { id } = approved(d);
  const event = last(d);
  const next = d.issue("Paint the knob", { dependencies: [id] });
  expect(wayBack(d.p, event, id, state)).toEqual({ undo: true });
  d.claim(next, -5);
  expect(wayBack(d.p, event, id, state)).toMatchObject({
    ended: { text: "Builder has already started on SY-2, which was blocked by this.", on: next },
    offers: [
      { does: "take", item: next, label: "Stop Builder's work on SY-2" },
      { does: "open", item: id },
    ],
  });
  const sends = ownerWrites(d);
  expect(await takeWork(sends, d.p, next, state.now)).toMatchObject({
    ok: true,
    text: "You stopped Builder's work on SY-2. Nobody is working on it now.",
  });
  // Pressed a moment too late it writes nothing, and says so.
  const had = d.p.revision;
  expect(await takeWork(sends, d.p, next, state.now)).toMatchObject({
    ok: true,
    text: "Nobody is working on SY-2 now.",
  });
  expect(d.p.revision).toBe(had);
});

test("Undo goes by the newest state, and an agent that was faster is named", async () => {
  const { d, id } = approved();
  const event = last(d);
  const read = d.p;
  // The window hasn't seen this, and it has nothing to do with the answer.
  d.issue("Draw the panel");
  const sends = ownerWrites(d);
  sends.see(read);
  expect(await takeBack(sends, read, event, view)).toMatchObject({
    ok: true,
    text: "Undone. SY-1 is waiting for your review again.",
  });
  // Pressed in another window, which still has it as given.
  const revision = d.p.revision;
  const other = ownerWrites(d);
  expect(await takeBack(other, read, event, view)).toMatchObject({
    ok: true,
    text: "You've already undone that.",
  });
  expect(d.p.revision).toBe(revision);

  const second = approved(d, "Tune the filter");
  const given = last(d);
  const stale = d.p;
  const late = ownerWrites(d);
  d.act({ type: "comment", id: second.id, note: "It hums" } as WorkInput, 1, "Builder");
  const no = await takeBack(late, stale, given, view);
  expect(no).toMatchObject({ ok: false, text: "Builder has written about SY-3 since." });
  expect(no.again).toBeUndefined();
  expect(d.item(second.id).stage).toBe("Done");
  expect(d.item(id).stage).toBe("Review");
});

test("after Undo a check is said to wait for whoever has it by now (B181)", async () => {
  const says = async (checker?: { mine: boolean; name?: string }) => {
    const d = new IdeaDesk(now);
    const id = d.issue("Smooth the knob", { reviewer: { kind: "Agent", name: "Checker" } });
    const request = d.deliver(id, -20);
    d.act({ type: "close", id, request } as WorkInput, -10);
    const by = checker ? { ...view, checker: () => checker } : view;
    return (await takeBack(ownerWrites(d), d.p, last(d), by)).text;
  };
  expect(await says()).toBe("Undone. SY-1 is waiting for Checker's review again.");
  expect(await says({ mine: true })).toBe("Undone. SY-1 is waiting for your review again.");
  expect(await says({ mine: false, name: "Third" })).toBe(
    "Undone. SY-1 is waiting for Third's review again.",
  );
});

test("a reply that got lost takes it back once, and what wasn't saved can be tried again", async () => {
  const { d } = approved();
  const event = last(d);
  const sends = ownerWrites(d);
  d.lost = 1;
  expect(await takeBack(sends, d.p, event, view)).toMatchObject({
    ok: true,
    text: "Undone. SY-1 is waiting for your review again.",
  });
  expect(d.p.history.filter(({ work }) => work?.type === "undo")).toHaveLength(1);
  const second = approved(d, "Tune the filter");
  const given = last(d);
  d.down = 2;
  expect(await takeBack(sends, d.p, given, view)).toMatchObject({ ok: false, again: true });
  expect(d.item(second.id).stage).toBe("Done");
  expect(await takeBack(sends, d.p, given, view)).toMatchObject({ ok: true });
});

test("what the bar says of a write is there only when that was an answer", () => {
  const d = new IdeaDesk(now);
  const id = d.issue("Smooth the knob");
  const request = d.deliver(id, -20);
  const write = d.act({ type: "close", id, request } as WorkInput, -10);
  expect(toldOf(d.p, write)).toEqual({
    text: "You approved SY-1.",
    given: [{ projectId: d.p.id, event: last(d) }],
  });
  expect(givenBy(d.p, uuid())).toEqual({});
  expect(toldOf(d.p, uuid())).toBeUndefined();
  const high = d.act(
    { type: "edit", id, fields: { ...fieldsOf(d.item(id)), priority: "High" } },
    -9,
  );
  expect(eventOf(d.p, high)).toBe(last(d));
  expect(toldOf(d.p, high)).toBeUndefined();
});

test("the bar says how things stand now, and goes when there is nothing left to say", async () => {
  const { d, id } = approved();
  const event = last(d);
  const says = (...events: number[]) =>
    sinceThat(
      (events.length ? events : [event]).map((one) => ({ p: d.p, event: one })),
      () => state,
      () => view,
    );
  expect(says()).toEqual({ undo: true });
  // Taken back in another window, it says the same there.
  await undo(d, event);
  expect(says()).toEqual({ text: "Undone. SY-1 is waiting for your review again.", back: true });

  // Sent back, taken up, and handed in again: the last of these is what counts.
  d.act({ type: "return", id, note: "It's rough" }, -9);
  const back = last(d);
  expect(says(back)).toEqual({ undo: true });
  d.claim(id, -8);
  expect(says(back)).toMatchObject({
    text: "You sent SY-1 back. Builder has already started on this.",
    ...{ by: "Builder", offers: [{ does: "take", item: id }] },
  });
  expect(says(back).open).toBeUndefined();
  const again = d.act({ type: "review", id, note: "Smooth", release: true }, -7, "Builder");
  expect(says(back)).toMatchObject({
    text: "You sent SY-1 back. Builder has handed it in again.",
    open: { request: again, label: "Open the review" },
  });

  // Once the owner has gone on themselves there is nothing left to say of it.
  d.act({ type: "close", id, request: again } as WorkInput, -6);
  expect(says(back)).toEqual({ over: true });
  // A project that left Hub has nothing to take back either.
  expect(
    sinceThat(
      [{ p: undefined, event }],
      () => state,
      () => view,
    ),
  ).toEqual({ over: true });
  // One of several can go back for as long as any can.
  const other = approved(d, "Draw the panel");
  const both = [last(d), back] as const;
  expect(says(...both)).toEqual({ undo: true });
  d.act(
    { type: "edit", id: other.id, fields: { ...fieldsOf(d.item(other.id)), title: "Draw both" } },
    -1,
    "Builder",
  );
  expect(says(...both)).toEqual({ more: "They can no longer be undone." });
});

test("a newer plan or a question is what the bar leads to", () => {
  const d = new IdeaDesk(now);
  d.handsOn();
  const id = d.issue("Smooth the knob");
  const request = d.plan(id, "Sand it", "It's rough");
  d.act({ type: "answer", id, request, outcome: "answered", choice: 1, note: "Not sand" }, -15);
  const event = last(d);
  const says = () =>
    sinceThat(
      [{ p: d.p, event }],
      () => state,
      () => view,
    );
  expect(says()).toEqual({ undo: true });
  const newer = d.plan(id, "File it", "It's quicker");
  expect(says()).toMatchObject({
    text: "You sent back the plan for SY-1. Builder has sent a newer plan.",
    open: { request: newer, label: "Open the plan" },
  });
});

test("the Inbox knows which row waits again", async () => {
  const { d, id, request } = approved();
  const event = last(d);
  await undo(d, event);
  expect(waitsAgain(d.p, event)[0]).toBe(rowOf(d.p, request));
  expect(waitsAgain(d.p, event)).toContain(triageId(d.p, id));
  const hum = d.idea("Hum along");
  d.decide(hum, { outcome: "drop" }, -3, "");
  const dropped = last(d);
  await undo(d, dropped);
  expect(waitsAgain(d.p, dropped)[0]).toBe(triageId(d.p, hum));
  // Nothing comes back for an answer that stands.
  expect(waitsAgain(d.p, 1)).toEqual([]);
});

test("what the owner typed is known from the log, for the form it was typed in", async () => {
  const d = new IdeaDesk(now);
  const [knob, panel, case_] = ["Smooth the knob", "Draw the panel", "Print it"].map((one) =>
    d.issue(one),
  ) as [string, string, string];
  const typed = async (action: WorkInput) => {
    d.act(action, -5);
    const event = last(d);
    // Until it is taken back there is nothing to give back.
    expect(typedIn(d.p, event)).toEqual({ drafts: [], notes: [] });
    expect((await undo(d, event)).ok).toBe(true);
    return typedIn(d.p, event);
  };
  const asked = d.ask(knob, "Metal?", -20);
  const question = requests(d.p).get(asked);
  if (!question) throw Error("Not asked");
  const chosen = answerAction(question, { choice: 1, why: "It's lighter" }, uuid());
  expect(await typed(chosen as WorkInput)).toEqual({
    drafts: [{ key: asked, draft: { choice: 1, why: "It's lighter" } }],
    notes: [],
  });
  const request = d.deliver(panel, -18);
  const check = requests(d.p).get(request);
  if (!check) throw Error("Not sent");
  const back = (title: string) => failAction(check, "It's crooked", { id: uuid(), title });
  expect((await typed(back(bugTitle("It's crooked")) as WorkInput)).drafts).toEqual([
    { key: request, draft: { form: "fail", wrong: "It's crooked" } },
  ]);
  expect((await typed(back("Crooked panel") as WorkInput)).drafts).toEqual([
    { key: request, draft: { form: "fail", wrong: "It's crooked", bug: "Crooked panel" } },
  ]);
  d.handsOn();
  const plan = d.plan(case_, "Print it upright", "It's quicker");
  const sent = requests(d.p).get(plan);
  if (!sent) throw Error("No plan");
  expect((await typed(noAction(sent, "It would wobble") as WorkInput)).drafts).toEqual([
    { key: plan, draft: { form: "no", why: "It would wobble" } },
  ]);
  // A note on an idea has no request, so it goes by the idea.
  const hum = d.idea("Hum along");
  const drop = { type: "triage", id: hum, outcome: "drop", note: "Too loud" } as WorkInput;
  expect(await typed(drop)).toEqual({ drafts: [], notes: [{ item: hum, text: "Too loud" }] });
});
