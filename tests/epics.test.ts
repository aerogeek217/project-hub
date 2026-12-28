import { expect, test } from "vitest";
import { defaults } from "../packages/contracts/preferences";
import type { Participant } from "../packages/contracts/work";
import {
  cantLeave,
  closeEpic,
  closingOf,
  type LeftTo,
  reopenEpic,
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
import { IdeaDesk } from "./fixtures/idea-desk";
import { undo, undoEach, ownerWrites as writes } from "./fixtures/owner-writes";

/* What the owner does with an epic and with the issues in it (W21, B152). */

const now = new Date("2026-12-22T12:00:00.000Z");
const prefs = defaults();
const context = { now: now.getTime(), prefs };
const builder: Participant = { kind: "Agent", name: "Builder" };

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
    "is waiting for your review",
    "is waiting for your answer",
    undefined,
    // It is so already, and there is nothing to save.
    undefined,
    "is new",
  ]);
  // What waits for the owner can matter more, and can go to another epic. That answers nothing.
  expect(why({ to: "priority", id: "High" }).slice(1)).toEqual([
    ...["is with Builder", undefined, undefined, undefined],
    ...["is done", "is new"],
  ]);
  expect(why({ to: "epic", epic: box })).toEqual([
    ...[undefined, "is with Builder", undefined, undefined, undefined, "is done", undefined],
  ]);
  expect(why({ to: "park" })).toEqual([
    undefined,
    "is with Builder",
    "is waiting for your review",
    "is waiting for your answer",
    "has been started already",
    "is done",
    undefined,
  ]);
  expect(why({ to: "drop" })[4]).toBe("has been started already");
  expect(why({ to: "hold", reason: "Parts" }).slice(0, 3)).toEqual([
    ...[undefined, undefined, "is waiting for your review"],
  ]);
  // How many it fits, and the others by name with the reason.
  const { fits, left } = fitsOf(d.p, all, { to: "drop" }, { now: now.getTime() });
  expect(fits).toEqual([knob, loose]);
  expect(leftWords(d.p, left.slice(0, 2))).toBe(
    "SY-4 is with Builder, SY-5 is waiting for your review.",
  );
  expect(leftWords(d.p, left)).toBe(
    "SY-4 is with Builder, SY-5 is waiting for your review, SY-6 is waiting for your answer, and 2 more weren't changed.",
  );
  const same = [knob, held, started].map((id) => ({ id, why: "is with Builder" }));
  expect(leftWords(d.p, same)).toBe("SY-3, SY-4 and SY-7 are with Builder.");
});

test("one change goes to several issues, with one Undo for all of it (B152)", async () => {
  const { d, box, tune, knob, held, started } = some();
  const paint = d.issue("Paint it", { parent: tune });
  const change = (ids: string[], to: Change) => changeMany(writes(d), d.p, ids, to, context);
  const taken = (made: Awaited<ReturnType<typeof change>>) =>
    undoMany(writes(d), d.p, made.changed, context);
  const moved = await change([knob, held, started], { to: "epic", epic: box });
  expect(moved).toMatchObject({
    ok: false,
    text: "Moved 2 of 3 issues to “Print the case”. SY-4 is with Builder.",
    left: [{ id: held, why: "is with Builder" }],
  });
  expect(titles(d, box)).toEqual(["Smooth the knob", "Sand the knob"]);
  // The one that someone has moved on since stays where that put it.
  d.change(started, { parent: null }, 2);
  expect(await taken(moved)).toMatchObject({
    text: "Undone. 1 of 2 is back to how it was. SY-7 has changed since, so this can't be undone.",
  });
  expect(d.item(knob).parent).toBe(tune);
  expect(d.item(started).parent).toBeNull();

  const high = await change([knob, paint], { to: "priority", id: "High" });
  expect(high.text).toBe("Set the priority of 2 issues to High.");
  expect(await taken(high)).toMatchObject({
    ok: true,
    text: "Undone. Both are back to how they were.",
  });
  expect(d.item(knob).priority).toBeUndefined();

  const given = await change([paint], { to: "who", who: builder });
  expect(given.text).toBe("Assigned SY-10 to Builder.");
  expect(d.item(paint).assignee).toEqual(builder);
  await taken(given);
  expect(d.item(paint).assignee).toBeNull();

  // Kept for later and back it stands in the epic it was in.
  const had = d.item(paint);
  const kept = await change([paint, knob], { to: "park" });
  expect(kept.text).toBe("You kept 2 issues for later.");
  expect(d.item(paint)).toMatchObject({ suggestion: "parked", parent: tune });
  expect(kept.changed).toEqual([]);
  expect(await undoEach(d, kept.events)).toEqual([
    "Undone. SY-3 is back in To do.",
    "Undone. SY-10 is back in To do.",
  ]);
  expect(d.item(paint)).toEqual({ ...had, revision: d.item(paint).revision });

  const gone = await change([knob], { to: "drop" });
  expect(gone.text).toBe("You decided not to do SY-3.");
  await undoEach(d, gone.events);
  expect(d.item(knob)).toMatchObject({ parent: tune, stage: "To do" });

  const hold = await change([knob], { to: "hold", reason: "Waiting for parts" });
  expect(hold.text).toBe("Put SY-3 on hold.");
  await taken(hold);
  expect(d.item(knob).hold).toBeUndefined();

  const doing = await change([knob, paint], { to: "status", id: "Doing" });
  expect(doing.text).toBe("Moved 2 issues to In progress.");
  await taken(doing);
  expect(d.item(knob).stage).toBe("To do");
});

test("when Hub can no longer save it stops and says where (B152)", async () => {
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
  // Undo that gets lost says so of itself, and goes on from there (B166).
  const to: Change = { to: "status", id: "Doing" };
  const two = await changeMany(writes(d), d.p, [knob, paint], to, context);
  d.down = 100;
  const lost = await undoMany(writes(d), d.p, two.changed, context);
  expect(lost).toMatchObject({ ok: false, text: "Hub couldn't confirm that this was undone." });
  expect(lost.rest?.map(({ id }) => id)).toEqual([knob, paint]);
  d.down = 0;
  expect(await undoMany(writes(d), d.p, lost.rest ?? [], context)).toMatchObject({
    ...{ ok: true, text: "Undone. Both are back in To do." },
  });
});

test("an epic is closed once the owner says where its open issues go (B152)", async () => {
  const { d, tune, box, knob, held, sent, asked, started } = some();
  const part = crypto.randomUUID();
  const close = (to?: LeftTo, seen = closingOf(d.p, tune, now.getTime()).open.map((i) => i.id)) =>
    closeEpic(writes(d).asOne(part), d.p, tune, to, seen, context);
  // What an agent holds, and what waits for the owner, has to be settled first.
  const first = closingOf(d.p, tune, now.getTime());
  expect(first).toMatchObject({
    first: [
      { id: held, why: "is with Builder" },
      { id: sent, why: "is waiting for your review" },
      { id: asked, why: "is waiting for your answer" },
    ],
    unplanned: 1,
  });
  expect(await close({ to: "none" })).toMatchObject({
    ok: false,
    text: "SY-4 is with Builder, SY-5 is waiting for your review and SY-6 is waiting for your answer, so “Play a tune” stays open.",
  });
  d.act({ type: "release", id: held }, 1);
  for (const id of [sent, asked]) d.change(id, { parent: box }, 1);

  // An agent adds one that the owner wasn't shown.
  const open = closingOf(d.p, tune, now.getTime()).open.map((i) => i.id);
  const late = d.issue("Wire the port", { parent: tune });
  expect(await close({ to: "epic", epic: box }, open)).toMatchObject({
    ok: false,
    text: "SY-10 is now open in “Play a tune”, so the epic stays open. Have a look first.",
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
    text: "You closed “Play a tune”. The 4 open issues are in “Print the case” now.",
  });
  expect(d.item(tune).stage).toBe("Done");
  expect(whenOf(d.item(tune), prefs.lanes)).not.toBe("Now");
  expect(titles(d, tune)).toEqual(["Draw the panel"]);
  expect(await undo(d, part)).toMatchObject({ ok: true });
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
  expect(made).toMatchObject({ ok: true, text: "You closed “Play a tune”." });
  expect(titles(d, tune)).toEqual(["Trim it", "Warm it up"]);

  const again = await reopenEpic(writes(d), d.p, tune, "Next", { prefs });
  expect(again).toMatchObject({ ok: true, text: "You reopened SY-1, under Next." });
  expect(d.item(tune)).toMatchObject({ stage: "To do", lane: "Next" });
  if (!again.was) throw Error("Nothing to take back");
  const shut = await undoReopen(writes(d), d.p, tune, "Next", again.was, { prefs });
  expect(shut).toMatchObject({ ok: true, text: "Undone. SY-1 is closed again." });
  expect(d.item(tune)).toMatchObject({ stage: "Done", lane: "Now" });
});
