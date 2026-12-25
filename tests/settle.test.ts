import { expect, test } from "vitest";
import type { DiscussionsWaiting } from "../packages/contracts/discussions";
import { defaults } from "../packages/contracts/preferences";
import {
  cantLeave,
  closeEpic,
  closingOf,
  type LeftTo,
  reopenEpic,
  undoClose,
  undoReopen,
} from "../packages/core/epicClose";
import { type Change, changeMany, fitsOf, undoMany, whyNot } from "../packages/core/issueChanges";
import { owner } from "../packages/core/issuePanel";
import { askRow, moveIssue } from "../packages/core/issuesBoard";
import { issueRows, noteOf } from "../packages/core/issuesPage";
import { needsYou } from "../packages/core/now";
import { requests } from "../packages/core/requests";
import { lookTwice } from "../packages/core/settle";
import { triageRows } from "../packages/core/triagePage";
import { workspace } from "../packages/core/work";
import { IdeaDesk } from "./fixtures/idea-desk";
import { goesBy } from "./fixtures/levels";
import { ownerWrites as writes } from "./fixtures/owner-writes";

/* What an agent holds, and what waits for the owner or for a check, is settled before work is done or
   put away, on the work itself and on every step under it (W21, B152). */

const now = new Date("2026-12-22T12:00:00.000Z");
const at = now.getTime();
const prefs = defaults();
const context = { now: at, prefs };
const stage = (id: string) => {
  const found = prefs.stages.find((one) => one.id === id);
  if (!found) throw Error("No such status");
  return found;
};
/** Everything in the Inbox, by what it is and whose it is. */
const needs = (d: IdeaDesk) =>
  needsYou({
    projects: [d.p],
    triage: triageRows([d.p], { standard: goesBy(), there: [] }),
    now: at,
  }).map(({ kind, itemId }) => `${kind} ${itemId && d.item(itemId).title}`);
const all = (d: IdeaDesk) => JSON.stringify([...workspace(d.p).items.values()].map(plain));
/** An item without what every write changes. */
const plain = ({ revision: _r, ...item }: ReturnType<IdeaDesk["item"]>) => item;

/** An issue with a step under it that somebody has to settle first, and how that reads. */
const steps: Record<string, { make: (d: IdeaDesk, step: string) => void; why: string }> = {
  "an agent holds": { make: (d, step) => d.claim(step, -10), why: "is with Builder" },
  "waits for a check": { make: (d, step) => d.deliver(step, -10), why: "waits for your check" },
  "waits for an answer": {
    make: (d, step) => d.ask(step, "Which paper?", -10),
    why: "waits for your answer",
  },
  "has a plan to read": {
    make: (d, step) => {
      d.handsOn();
      d.plan(step, "Sand it", "It's rough");
    },
    why: "has a plan for you to read",
  },
};
function withStep(make: (d: IdeaDesk, step: string) => void) {
  const d = new IdeaDesk(now);
  const tune = d.issue("Play a tune", { kind: "Epic", lane: "Now" });
  const knob = d.issue("Smooth the knob", { parent: tune });
  const step = d.issue("Sand the edge", { parent: knob, kind: "Subtask" });
  make(d, step);
  return { d, tune, knob, step };
}
for (const [what, { make, why }] of Object.entries(steps))
  test(`an issue isn't done or put away over a step that ${what} (B152)`, async () => {
    const { d, tune, knob, step } = withStep(make);
    const had = all(d);
    const waits = needs(d);
    const says = `has SY-3 in it, which ${why}`;
    const ends: Change[] = [{ to: "status", id: "Done" }, { to: "drop" }, { to: "park" }];
    for (const change of ends) {
      expect(whyNot(d.p, d.item(knob), change, context), change.to).toBe(says);
      expect(fitsOf(d.p, [knob], change, context).left).toEqual([
        { id: knob, why: says, at: step },
      ]);
      const made = await changeMany(writes(d), d.p, [knob], change, context);
      expect(made).toMatchObject({ ok: false, text: `SY-2 ${says}.`, changed: [] });
    }
    // Nothing is lost when it only moves on, or matters more.
    expect(whyNot(d.p, d.item(knob), { to: "status", id: "Doing" }, context)).toBeUndefined();
    expect(whyNot(d.p, d.item(knob), { to: "priority", id: "High" }, context)).toBeUndefined();
    // The board says the same, with the way to the step.
    const moved = await moveIssue(writes(d), d.p, knob, stage("Done"), prefs, {
      ...{ from: "To do", now: at },
    });
    expect(moved).toMatchObject({
      ...{ ok: false, at: step },
      text: `SY-2 ${says}, so SY-2 stays in To do.`,
    });
    // And so does closing the epic, whatever should happen to the issue.
    const closing = closingOf(d.p, tune, at);
    expect(closing.first).toEqual([{ id: step, why }]);
    for (const to of [{ to: "drop" }, { to: "none" }] satisfies LeftTo[]) {
      const made = await closeEpic(writes(d), d.p, tune, to, [knob], context);
      expect(made).toMatchObject({
        ok: false,
        text: `SY-3 ${why}, so “Play a tune” stays open.`,
      });
      expect(made.closed).toBeUndefined();
    }
    expect(all(d)).toBe(had);
    expect(needs(d)).toEqual(waits);
  });

test("what becomes of a step while the epic closes is said with what went through (B152)", async () => {
  const d = new IdeaDesk(now);
  const tune = d.issue("Play a tune", { kind: "Epic", lane: "Now" });
  const knob = d.issue("Smooth the knob", { parent: tune });
  const panel = d.issue("Draw the panel", { parent: tune });
  const step = d.issue("Letter it", { parent: panel, kind: "Subtask" });
  let saves = 0;
  // Builder takes the step up once the first of them is saved.
  const sends = writes(d, () => {
    if (++saves === 1) d.claim(step, -1);
  });
  const made = await closeEpic(sends, d.p, tune, { to: "drop" }, [knob, panel], context);
  expect(made).toMatchObject({
    ok: false,
    text: "1 of 2 issues won't be done. SY-3 has SY-4 in it, which is with Builder. “Play a tune” stays open.",
  });
  if (!made.closed) throw Error("Nothing to take back");
  const back = await undoClose(writes(d), d.p, tune, made.closed, context);
  expect(back).toMatchObject({ ok: true, text: "SY-2 is as before." });
  expect(d.item(knob)).toMatchObject({ suggestion: "accepted", parent: tune, stage: "To do" });

  // Also when all of them are away, and only the epic itself is left to close.
  d.act({ type: "release", id: step }, 0);
  let left = 2;
  const late = writes(d, () => {
    if (--left === 0) d.issue("Wire the port", { parent: tune });
  });
  const then = await closeEpic(late, d.p, tune, { to: "none" }, [knob, panel], context);
  expect(then).toMatchObject({
    ok: false,
    text: "Took 2 issues out of the epic. SY-5 is open in “Play a tune” by now, so that stays open. Have a look first.",
  });
  expect(then.closed?.changed).toHaveLength(2);
});

test("a card with a plan or a question stays, and opens that instead (B133, B152)", async () => {
  const asks: Record<string, (d: IdeaDesk, id: string) => string> = {
    "has a plan for you to read": (d, id) => {
      d.handsOn();
      return d.plan(id, "Sand it", "It's rough");
    },
    "waits for your answer": (d, id) => d.ask(id, "Which paper?", -10),
  };
  for (const [why, ask] of Object.entries(asks))
    for (const to of ["Done", "Doing", "Review"]) {
      const d = new IdeaDesk(now);
      const knob = d.issue("Smooth the knob");
      const id = ask(d, knob);
      const had = all(d);
      const moved = await moveIssue(writes(d), d.p, knob, stage(to), prefs, { from: "To do" });
      expect(moved, to).toMatchObject({
        ...{ ok: false, check: true },
        text: `SY-1 ${why}, so it stays in To do.`,
      });
      expect(all(d)).toBe(had);
      expect(requests(d.p).get(id)?.resolution).toBeUndefined();
      expect(askRow(d.p, d.item(knob))).toContain(id);
    }
});

test("a card says that a plan or a question waits for the owner (B133, B152)", () => {
  const d = new IdeaDesk(now);
  d.handsOn();
  const [knob, panel] = [d.issue("Smooth the knob"), d.issue("Draw the panel")];
  const says = (id: string) => {
    const row = issueRows(d.p).get(id);
    return row && noteOf(row);
  };
  expect(says(knob)).toBeUndefined();
  d.plan(knob, "Sand it", "It's rough");
  d.ask(panel, "Which font?", -10);
  expect(says(knob)).toEqual({ text: "Waiting for you to read a plan", wait: true });
  expect(says(panel)).toEqual({ text: "Waiting for your answer", wait: true });
});

test("there's no Undo for what ends a plan the owner approved, and the line says so (B63, B152)", async () => {
  const approved = () => {
    const d = new IdeaDesk(now);
    d.handsOn();
    const [knob, panel] = [d.issue("Smooth the knob"), d.issue("Draw the panel")];
    const request = d.plan(knob, "Sand it", "It's rough");
    d.act({ type: "answer", id: knob, request, outcome: "answered", choice: 0 }, -5);
    return { d, knob, panel };
  };
  const { d, knob } = approved();
  const moved = await moveIssue(writes(d), d.p, knob, stage("Done"), prefs, { from: "To do" });
  expect(moved).toMatchObject({
    ok: true,
    text: "Moved SY-1 to Done. There's no Undo, since an agent would have to send you a new plan for it.",
  });
  expect(moved.undo).toBeUndefined();

  const { d: other, knob: first, panel } = approved();
  const gone = await changeMany(writes(other), other.p, [first, panel], { to: "drop" }, context);
  expect(gone).toMatchObject({
    ok: true,
    text: "2 issues won't be done. Undo leaves SY-1 as it is, since an agent would have to send you a new plan for it.",
    changed: [{ id: panel }],
  });
  const back = await undoMany(writes(other), other.p, gone.changed, context);
  expect(back.text).toBe("SY-2 is as before.");
});

test("closing an epic asks about the epics and milestones in it, and closes none of them (B152)", async () => {
  const d = new IdeaDesk(now);
  const tune = d.issue("Play a tune", { kind: "Epic", lane: "Now" });
  const box = d.issue("Print the case", { kind: "Epic", lane: "Next" });
  const loop = d.issue("Make a loop", { kind: "Epic", lane: "Now", parent: tune });
  const inLoop = d.issue("Record a bar", { parent: loop });
  const show = d.issue("Show it", { kind: "Milestone", parent: tune });
  const inShow = d.issue("Write the talk", { parent: show });
  const empty = d.issue("Try a drum", { kind: "Epic", parent: tune });
  const closing = closingOf(d.p, tune, at);
  // What is in a milestone goes along with it.
  expect(closing.open.map(({ id }) => id)).toEqual([loop, show, empty]);
  expect(await closeEpic(writes(d), d.p, tune, undefined, [], context)).toMatchObject({
    ok: false,
    text: "SY-3, SY-5 and SY-7 are open in “Play a tune” by now, so that stays open. Have a look first.",
  });
  // Won't do never puts away what is in them.
  expect(cantLeave(d.p, closing, { to: "drop" }, at)).toEqual([
    { id: loop, why: "has an open issue in it" },
    { id: show, why: "has an open issue in it" },
  ]);
  const seen = closing.open.map(({ id }) => id);
  const made = await closeEpic(writes(d), d.p, tune, { to: "epic", epic: box }, seen, context);
  expect(made).toMatchObject({
    ok: true,
    text: "Closed “Play a tune”. The 3 open epics and milestones are in “Print the case” now.",
  });
  for (const id of [loop, show, empty])
    expect(d.item(id)).toMatchObject({ parent: box, stage: "To do" });
  expect(d.item(inLoop)).toMatchObject({ parent: loop, stage: "To do" });
  expect(d.item(inShow)).toMatchObject({ parent: show, stage: "To do" });
  if (!made.closed) throw Error("Nothing to take back");
  const back = await undoClose(writes(d), d.p, tune, made.closed, context);
  expect(back).toMatchObject({
    ok: true,
    text: "SY-1 is open again. 3 epics and milestones are as before.",
  });
  for (const id of [loop, show, empty]) expect(d.item(id).parent).toBe(tune);
});

/** A question to the owner in the messages on some work, as the window hears of it (B150). */
const inTalk = (d: IdeaDesk, item: string, line = "Blue or green?"): DiscussionsWaiting[number] => {
  const [discussion, message] = [crypto.randomUUID(), crypto.randomUUID()];
  return {
    ...{ projectId: d.p.id, item, line, subject: line, discussion, message },
    ...{ event: `question@${message}`, who: "Nav", since: now.toISOString() },
  };
};

test("a question in the messages keeps an issue from Done, and from nothing else (B150, W26)", async () => {
  const d = new IdeaDesk(now);
  const [knob, panel] = [d.issue("Smooth the knob"), d.issue("Draw the panel")];
  const step = d.issue("Sand it", { kind: "Subtask", parent: panel });
  const talk = [inTalk(d, knob), { ...inTalk(d, panel), event: `mention@${crypto.randomUUID()}` }];
  const had = all(d);
  const move = (id: string, to: string, from: string, talk: DiscussionsWaiting) =>
    moveIssue(writes(d), d.p, id, stage(to), prefs, { from, talk });
  expect(await move(knob, "Done", "To do", talk)).toMatchObject({
    ...{ ok: false, check: true, talk: { topic: talk[0]?.discussion, item: knob } },
    text: "SY-1 waits for your answer, so it stays in To do.",
  });
  expect(all(d)).toBe(had);
  // One in the step of another issue comes first there too. Being named asks nothing.
  const under = [inTalk(d, step)];
  expect((await move(panel, "Done", "To do", under)).text).toBe(
    "SY-2 has SY-3 in it, which waits for your answer, so SY-2 stays in To do.",
  );
  // It finishes nothing to start on it, to give it to somebody or to hold it.
  expect((await move(knob, "Doing", "To do", talk)).ok).toBe(true);
  expect((await move(knob, "Review", "Doing", talk)).ok).toBe(true);
  expect((await move(knob, "To do", "Review", talk)).ok).toBe(true);
  const tune = d.issue("Play a tune", { kind: "Epic" });
  for (const change of [
    { to: "who", who: owner },
    { to: "epic", epic: tune },
    { to: "hold", reason: "Not now" },
    { to: "unhold" },
    { to: "park" },
  ] satisfies Change[]) {
    expect(whyNot(d.p, d.item(knob), change, { now: at, talk })).toBeUndefined();
    const made = await changeMany(writes(d), d.p, [knob], change, { ...context, talk });
    expect([change.to, made.ok, made.text]).toEqual([change.to, true, made.text]);
    d.p = made.project;
  }
  const done = { to: "status", id: "Done" } as const;
  d.act({ type: "accept", id: knob }, -1);
  const many = await changeMany(writes(d), d.p, [knob, panel], done, { ...context, talk });
  expect(many.text).toContain("Moved 1 of 2 issues to Done. SY-1 waits for your answer.");
  expect(many.left).toEqual([{ id: knob, why: "waits for your answer" }]);
  // Nothing finishes what is done, so it opens again with its question.
  const over = [inTalk(d, panel)];
  expect((await move(panel, "To do", "Done", over)).ok).toBe(true);
});

test("Hub looks for a question before each of several goes to Done (B150, W26)", async () => {
  const d = new IdeaDesk(now);
  const ids = ["Smooth the knob", "Draw the panel", "Fit the feet"].map((one) => d.issue(one));
  const [knob = "", panel = "", feet = ""] = ids;
  let talk: DiscussionsWaiting = [];
  const sends = writes(
    d,
    () => {
      // It is asked while the first one is saved, so the window knows nothing of it.
      talk = [inTalk(d, panel)];
    },
    async () => talk,
  );
  const done = { to: "status", id: "Done" } as const;
  const many = await changeMany(sends, d.p, ids, done, context);
  expect(many.text).toContain("Moved 2 of 3 issues to Done. SY-2 waits for your answer.");
  expect(many.left).toEqual([{ id: panel, why: "waits for your answer" }]);
  expect(ids.map((id) => d.item(id).stage)).toEqual(["Done", "To do", "Done"]);
  // Undo that would close one again stops at it as well.
  const back = { to: "status", id: "To do" } as const;
  const opened = await moveIssue(writes(d), d.p, knob, stage(back.id), prefs, { from: "Done" });
  expect(opened.undo).toBe("Done");
  talk = [inTalk(d, knob)];
  const again = writes(d, undefined, async () => talk);
  const undone = await moveIssue(again, d.p, knob, stage("Done"), prefs, {
    ...{ from: "To do", back: true },
  });
  expect(undone).toMatchObject({
    ok: false,
    text: "SY-1 waits for your answer, so it stays in To do.",
  });
  expect(d.item(feet).stage).toBe("Done");
});

test("an epic isn't closed past a question in its messages or in those of what is in it (B150, W26)", async () => {
  const d = new IdeaDesk(now);
  const tune = d.issue("Play a tune", { kind: "Epic" });
  const knob = d.issue("Smooth the knob", { parent: tune });
  const talk = [inTalk(d, tune), inTalk(d, knob)];
  expect(closingOf(d.p, tune, at, talk).first).toEqual([
    { id: tune, why: "waits for your answer" },
    { id: knob, why: "waits for your answer" },
  ]);
  const had = all(d);
  // Also when it is asked while the owner has the choice before them, which the window can't know.
  const none = { to: "none" } as const;
  for (const asked of [[inTalk(d, tune)], [inTalk(d, knob)]]) {
    const late = { ...context, talk: [], look: async () => asked };
    const kept = await closeEpic(writes(d), d.p, tune, none, [knob], late);
    expect(kept).toMatchObject({ ok: false, at: asked[0]?.item });
    expect(kept.text).toContain("waits for your answer, so “Play a tune” stays open.");
  }
  expect(all(d)).toBe(had);
  // Or while its issues go where the owner said, which stays so.
  const asked = [inTalk(d, tune)];
  const last = writes(d, undefined, async () => asked);
  const late = await closeEpic(last, d.p, tune, none, [knob], { ...context, look: async () => [] });
  expect(late).toMatchObject({ ok: false, at: tune });
  expect(late.text).toBe(
    "Took SY-2 out of the epic. SY-1 waits for your answer, so “Play a tune” stays open.",
  );
  expect(d.item(tune).stage).toBe("To do");
});

test("taking back that an epic was opened again closes it past no question (B150, W26)", async () => {
  const d = new IdeaDesk(now);
  const tune = d.issue("Play a tune", { kind: "Epic" });
  expect((await closeEpic(writes(d), d.p, tune, undefined, [], context)).ok).toBe(true);
  const { was } = await reopenEpic(writes(d), d.p, tune, undefined, { prefs });
  if (!was) throw Error("Nothing to take back");
  const sends = writes(d, undefined, async () => [inTalk(d, tune)]);
  expect(await undoReopen(sends, d.p, tune, undefined, was, { prefs })).toMatchObject({
    ok: false,
    text: "Nav asked you something about SY-1, so nothing was changed. Answer that first.",
  });
  expect(d.item(tune).stage).toBe("To do");
  expect((await undoReopen(writes(d), d.p, tune, undefined, was, { prefs })).ok).toBe(true);
  expect(d.item(tune).stage).toBe("Done");
});

test("nothing goes to Done when nobody can say whether a question waits (B150, W26)", async () => {
  const d = new IdeaDesk(now);
  const tune = d.issue("Play a tune", { kind: "Epic" });
  const [knob, panel] = [d.issue("Smooth the knob"), d.issue("Draw the panel")];
  const had = all(d);
  let looks = 0;
  const failed = () =>
    lookTwice(async () => {
      looks++;
      throw Error("Not now");
    });
  const never = () => lookTwice(async () => ({ unreadable: true as const }));
  const done = { to: "status", id: "Done" } as const;
  const move = (look: typeof failed, to: string, anyway?: boolean) =>
    moveIssue(writes(d, undefined, look), d.p, knob, stage(to), prefs, {
      ...{ from: "To do", anyway },
    });
  for (const [held, look, says] of [
    [
      "unread",
      failed,
      (name: string) =>
        `Hub couldn't check whether an agent asked you something about ${name}, so nothing was changed.`,
    ],
    [
      "unreadable",
      never,
      (name: string) =>
        `Hub can't read the messages of “${d.p.title}”, so it can't tell whether somebody asked you something about ${name} first. Nothing was changed.`,
    ],
  ] as const) {
    expect(await move(look, "Done")).toMatchObject({ ok: false, held, text: says("SY-2") });
    // The owner goes on past messages that nobody can ever read, and not past a look that failed.
    if (held === "unread") {
      expect(looks).toBe(2);
      expect((await move(look, "Done", true)).ok).toBe(false);
    }
    const sends = writes(d, undefined, look);
    const many = await changeMany(sends, d.p, [knob, panel], done, context);
    expect(many).toMatchObject({ ok: false, held, text: says("them"), changed: [], left: [] });
    expect(many.rest).toEqual([knob, panel]);
    const epic = await closeEpic(sends, d.p, tune, undefined, [], { ...context, look });
    expect(epic).toMatchObject({ ok: false, held, text: says("“Play a tune”") });
  }
  expect(all(d)).toBe(had);
  const sends = writes(d, undefined, never);
  const anyway = { ...context, look: never, anyway: true };
  expect((await changeMany(sends, d.p, [knob, panel], done, anyway)).text).toContain(
    "Moved 2 issues to Done.",
  );
  expect((await closeEpic(sends, d.p, tune, undefined, [], anyway)).ok).toBe(true);
  // Whatever finishes nothing needs no look.
  expect((await moveIssue(sends, d.p, knob, stage("Doing"), prefs, { from: "Done" })).ok).toBe(
    true,
  );
});

test("it says how far several got when Hub couldn't look any more (B150, W26)", async () => {
  const d = new IdeaDesk(now);
  const ids = ["Smooth the knob", "Draw the panel", "Fit the feet"].map((one) => d.issue(one));
  let left = 1;
  const sends = writes(d, undefined, async () => (left-- > 0 ? [] : "unread"));
  const done = { to: "status", id: "Done" } as const;
  const many = await changeMany(sends, d.p, ids, done, context);
  expect(many.text).toContain(
    "Moved 1 of 3 issues to Done. Hub couldn't check whether an agent asked you something about the other 2, so nothing more was changed.",
  );
  expect(many).toMatchObject({ rest: ids.slice(1), held: "unread" });
});
