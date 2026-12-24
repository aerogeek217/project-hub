import { expect, test } from "vitest";
import type { WorkResult } from "../packages/contracts";
import { defaults } from "../packages/contracts/preferences";
import type { Participant } from "../packages/contracts/work";
import {
  cantLeave,
  closeEpic,
  closingOf,
  type LeftTo,
  reopenEpic,
  undoClose,
  undoReopen,
} from "../packages/core/epicClose";
import {
  type Change,
  changeMany,
  fitsOf,
  leftWords,
  undoMany,
  whyNot,
} from "../packages/core/issueChanges";
import { issuesOf, whenOf } from "../packages/core/picture";
import { Sends } from "../packages/core/sends";
import { IdeaDesk } from "./fixtures/idea-desk";

/* What the owner does with an epic and with the issues in it (W21, B152). */

const now = new Date("2026-12-22T12:00:00.000Z");
const prefs = defaults();
const context = { now: now.getTime(), prefs };
const builder: Participant = { kind: "Agent", name: "Builder" };

/** The owner's writes, by the rules every write to the store follows. */
function writes(d: IdeaDesk, saved: () => void = () => {}) {
  const words = ({ reason }: Extract<WorkResult, { ok: false }>) => `Refused: ${reason}`;
  return new Sends(d.p, {
    submit: async (p, action, requestId) => {
      const result = d.work({
        ...{ projectId: p.id, requestId, action },
        expectedRevision: p.revision,
      });
      if (result.ok) saved();
      return result;
    },
    read: async () => d.p,
    show: () => {},
    words,
  });
}
const epic = (d: IdeaDesk, title: string, more: object = {}) =>
  d.issue(title, { kind: "Epic", ...more });
const titles = (d: IdeaDesk, id: string) => issuesOf(d.p, id).map(({ title }) => title);

/** An epic with one issue of each kind that a change can meet. */
function some() {
  const d = new IdeaDesk(now);
  const tune = epic(d, "Play a tune", { lane: "Now" });
  const box = epic(d, "Print the case", { lane: "Next" });
  const inTune = { parent: tune };
  const knob = d.issue("Smooth the knob", inTune);
  const held = d.issue("Tune the filter", inTune);
  const sent = d.issue("Trim it", inTune);
  const asked = d.issue("Pick a knob", inTune);
  const started = d.issue("Sand the knob", { ...inTune, stage: "Doing" });
  const done = d.issue("Draw the panel", { ...inTune, stage: "Done" });
  const loose = d.bug("The knob squeaks", "", { agent: "", fields: inTune });
  d.claim(held, -10);
  d.deliver(sent, -30);
  d.ask(asked, "Which knob?", -50);
  return { d, tune, box, knob, held, sent, asked, started, done, loose };
}

test("each change says of each issue why it doesn't fit it (B152)", () => {
  const { d, box, knob, held, sent, asked, started, done, loose } = some();
  const all = [knob, held, sent, asked, started, done, loose];
  const why = (change: Change) => {
    const { items } = { items: all.map((id) => d.item(id)) };
    return items.map((item) => whyNot(d.p, item, change, { now: now.getTime() }));
  };
  expect(why({ to: "status", id: "Done" })).toEqual([
    undefined,
    "is with Builder",
    "waits for your check",
    "waits for your answer",
    undefined,
    // It is so already, and there is nothing to save.
    undefined,
    "isn't sorted yet",
  ]);
  // What waits for the owner can matter more, and can go to another epic. That answers nothing.
  expect(why({ to: "priority", id: "High" }).slice(1)).toEqual([
    ...["is with Builder", undefined, undefined, undefined],
    ...["is done", "isn't sorted yet"],
  ]);
  expect(why({ to: "epic", epic: box })).toEqual([
    ...[undefined, "is with Builder", undefined, undefined, undefined, "is done", undefined],
  ]);
  expect(why({ to: "park" })).toEqual([
    undefined,
    "is with Builder",
    "waits for your check",
    "waits for your answer",
    "has been started already",
    "is done",
    undefined,
  ]);
  expect(why({ to: "drop" })[4]).toBe("has been started already");
  expect(why({ to: "hold", reason: "Parts" }).slice(0, 3)).toEqual([
    ...[undefined, undefined, "waits for your check"],
  ]);
  // How many it fits, and the others by name with the reason.
  const { fits, left } = fitsOf(d.p, all, { to: "drop" }, { now: now.getTime() });
  expect(fits).toEqual([knob, loose]);
  expect(leftWords(d.p, left.slice(0, 2))).toBe("SY-4 is with Builder, SY-5 waits for your check.");
  expect(leftWords(d.p, left)).toBe(
    "SY-4 is with Builder, SY-5 waits for your check, SY-6 waits for your answer, and 2 more weren't changed.",
  );
  const same = [knob, held, started].map((id) => ({ id, why: "is with Builder" }));
  expect(leftWords(d.p, same)).toBe("SY-3, SY-4 and SY-7 are with Builder.");
});

test("one change goes to several issues, with one Undo for all of it (B152)", async () => {
  const { d, box, tune, knob, held, started } = some();
  const paint = d.issue("Paint it", { parent: tune, lane: "Later" });
  const change = (ids: string[], to: Change) => changeMany(writes(d), d.p, ids, to, context);
  const undo = (made: Awaited<ReturnType<typeof change>>) =>
    undoMany(writes(d), d.p, made.changed, context);
  const moved = await change([knob, held, started], { to: "epic", epic: box });
  expect(moved).toMatchObject({
    ok: false,
    text: "Moved 2 of 3 issues to “Print the case”. SY-4 is with Builder.",
    left: [{ id: held, why: "is with Builder" }],
  });
  expect(titles(d, box)).toEqual(["Smooth the knob", "Sand the knob"]);
  // The one that somebody has moved on since stays where that put it.
  d.change(started, { parent: null }, 2);
  expect(await undo(moved)).toMatchObject({
    text: "SY-3 is as before. SY-7 has changed since, so it stays as it is.",
  });
  expect(d.item(knob).parent).toBe(tune);
  expect(d.item(started).parent).toBeNull();

  const high = await change([knob, paint], { to: "priority", id: "High" });
  expect(high.text).toBe("Set the priority of 2 issues to High.");
  expect(await undo(high)).toMatchObject({ ok: true, text: "2 issues are as before." });
  expect(d.item(knob).priority).toBeUndefined();

  const given = await change([paint], { to: "who", who: builder });
  expect(given.text).toBe("Gave SY-10 to Builder.");
  expect(d.item(paint).assignee).toEqual(builder);
  await undo(given);
  expect(d.item(paint).assignee).toBeNull();

  // Kept for later and back it stands in the lane and the epic it was in.
  const kept = await change([paint, knob], { to: "park" });
  expect(kept.text).toBe("Kept 2 issues for later.");
  expect(d.item(paint)).toMatchObject({ suggestion: "parked", parent: tune });
  await undo(kept);
  expect(d.item(paint)).toMatchObject({ suggestion: "accepted", parent: tune, lane: "Later" });

  const gone = await change([knob], { to: "drop" });
  expect(gone.text).toBe("SY-3 won't be done.");
  await undo(gone);
  expect(d.item(knob)).toMatchObject({ parent: tune, stage: "To do" });

  const hold = await change([knob], { to: "hold", reason: "Waiting for parts" });
  expect(hold.text).toBe("Put SY-3 on hold.");
  await undo(hold);
  expect(d.item(knob).hold).toBeUndefined();

  const doing = await change([knob, paint], { to: "status", id: "Doing" });
  expect(doing.text).toBe("Moved 2 issues to Doing.");
  await undo(doing);
  expect(d.item(knob).stage).toBe("To do");
});

test("when Hub can't save any more it stops and says where (B152)", async () => {
  const { d, tune, knob, started } = some();
  const [paint, glue] = [
    d.issue("Paint it", { parent: tune }),
    d.issue("Glue it", { parent: tune }),
  ];
  let saves = 0;
  const sends = writes(d, () => {
    // Everything after the first write gets lost.
    if (++saves === 1) d.down = 100;
  });
  const made = await changeMany(
    sends,
    d.p,
    [knob, paint, started, glue],
    { to: "priority", id: "High" },
    context,
  );
  expect(made.changed.map(({ id }) => id)).toEqual([knob]);
  expect(made.rest).toEqual([started, glue]);
  expect(made.text).toContain("Set the priority of 1 of 4 issues to High.");
  expect(made.text).toContain("SY-10 wasn't changed");
  expect(made.text).toContain("Hub stopped there, so the 2 after it stay as before.");
  d.down = 0;
  await undoMany(writes(d), d.p, made.changed, context);
  expect(d.item(knob).priority).toBeUndefined();
});

test("an epic is closed once the owner says where its open issues go (B152)", async () => {
  const { d, tune, box, knob, held, sent, asked, started } = some();
  const close = (to?: LeftTo, seen = closingOf(d.p, tune, now.getTime()).open.map((i) => i.id)) =>
    closeEpic(writes(d), d.p, tune, to, seen, context);
  // What an agent holds, and what waits for the owner, has to be settled first.
  const first = closingOf(d.p, tune, now.getTime());
  expect(first).toMatchObject({
    first: [
      { id: held, why: "is with Builder" },
      { id: sent, why: "waits for your check" },
      { id: asked, why: "waits for your answer" },
    ],
    unplanned: 1,
  });
  expect(await close({ to: "none" })).toMatchObject({
    ok: false,
    text: "SY-4 is with Builder, SY-5 waits for your check and SY-6 waits for your answer, so “Play a tune” stays open.",
  });
  d.act({ type: "release", id: held }, 1);
  for (const id of [sent, asked]) d.change(id, { parent: box }, 1);

  // An agent adds one that the owner wasn't shown.
  const open = closingOf(d.p, tune, now.getTime()).open.map((i) => i.id);
  const late = d.issue("Wire the port", { parent: tune });
  expect(await close({ to: "epic", epic: box }, open)).toMatchObject({
    ok: false,
    text: "SY-10 is open in “Play a tune” by now, so that stays open. Have a look first.",
  });
  expect(d.item(knob).parent).toBe(tune);

  // Won't do fits only what nobody has started.
  const closing = closingOf(d.p, tune, now.getTime());
  expect(cantLeave(d.p, closing, { to: "drop" }, now.getTime())).toContainEqual({
    ...{ id: started, why: "has been started already" },
  });
  expect(cantLeave(d.p, closing, { to: "none" }, now.getTime())).toEqual([]);

  const closed = await close({ to: "epic", epic: box });
  expect(closed).toMatchObject({
    ok: true,
    text: "Closed “Play a tune”. The 4 open issues are in “Print the case” now.",
  });
  expect(d.item(tune).stage).toBe("Done");
  expect(whenOf(d.item(tune), prefs.lanes)).not.toBe("Now");
  expect(titles(d, tune)).toEqual(["Draw the panel"]);
  if (!closed.closed) throw Error("Nothing to take back");
  const back = await undoClose(writes(d), d.p, tune, closed.closed, context);
  expect(back).toMatchObject({ ok: true, text: "SY-1 is open again. 4 issues are as before." });
  expect(d.item(tune)).toMatchObject({ stage: "To do", lane: "Now" });
  expect(d.item(late).parent).toBe(tune);
});

test("with everything done an epic closes at once, and it can be opened again (B152)", async () => {
  const d = new IdeaDesk(now);
  const tune = epic(d, "Play a tune", { lane: "Now", stage: "Doing" });
  const need = d.need("Stay in tune", { capability: tune });
  d.piece("Trim it", [need], { parent: tune, stage: "Done" });
  // One that counts here for its requirement can't be left without an epic, and doesn't stop it.
  const cited = d.piece("Warm it up", [need]);
  const closing = closingOf(d.p, tune, now.getTime());
  expect(closing).toMatchObject({ first: [], stay: [{ id: cited }], unmet: ["SY-R1"] });
  const made = await closeEpic(writes(d), d.p, tune, { to: "none" }, [cited], context);
  expect(made).toMatchObject({ ok: true, text: "Closed “Play a tune”." });
  expect(titles(d, tune)).toEqual(["Trim it", "Warm it up"]);

  const again = await reopenEpic(writes(d), d.p, tune, "Next", { prefs });
  expect(again).toMatchObject({ ok: true, text: "SY-1 is open again, under Next." });
  expect(d.item(tune)).toMatchObject({ stage: "To do", lane: "Next" });
  if (!again.was) throw Error("Nothing to take back");
  const shut = await undoReopen(writes(d), d.p, tune, "Next", again.was, { prefs });
  expect(shut).toMatchObject({ ok: true, text: "SY-1 is closed again." });
  expect(d.item(tune)).toMatchObject({ stage: "Done", lane: "Now" });
});
