import { expect, test } from "vitest";
import type { WorkResult } from "../packages/contracts";
import type { Item, WorkInput } from "../packages/contracts/work";
import { become, becomesWrong, linkWords, type Made, moveTo } from "../packages/core/becomes";
import { Sends } from "../packages/core/sends";
import { lastTouched } from "../packages/core/tiers";
import { trailOf } from "../packages/core/trail";
import { ownerTriage, triageWords } from "../packages/core/triage";
import { backWords } from "../packages/core/triagePage";
import { takeBack } from "../packages/core/undoDesk";
import { undoSays } from "../packages/core/undoNews";
import { workspace } from "../packages/core/work";
import { IdeaDesk } from "./fixtures/idea-desk";

/* What the owner makes of an idea, where they put an epic, and how each is taken back (B132). */

const now = new Date("2026-12-22T12:00:00.000Z");
type Hook = (action: WorkInput) => WorkResult | undefined;
/** The page's writes, sent to the desk by the rules every write follows. `first` can answer in its place. */
function writer(d: IdeaDesk, first: Hook = () => undefined) {
  return new Sends(d.p, {
    submit: async (p, action, requestId, _anyway, part): Promise<WorkResult> =>
      first(action) ??
      d.work({
        ...{ projectId: p.id, requestId, expectedRevision: p.revision, action },
        ...(part ? { part } : {}),
      }),
    read: async () => d.p,
    show: () => {},
    words: ({ reason, why }) => why ?? `refused: ${reason}`,
  });
}
const lane = (id: string) => id;
/** Undo, on the newest state of the project. */
function back(sends: Sends, d: IdeaDesk, made: Made) {
  if (!made.ok || made.event === undefined) throw Error(`Nothing to take back: ${made.text}`);
  return takeBack(sends, d.p, made.event, { status: ({ stage }) => stage });
}
const mine = (d: IdeaDesk, title: string, more: object = {}) =>
  d.act(
    {
      type: "create",
      fields: { kind: "Issue", title, ...more },
      suggest: "park",
      origin: "idea",
    } as WorkInput,
    -100,
  );
/** What an item is and where it stands, without what only counts its writes. */
const stand = ({ kind, lane, parent, suggestion, stage, cites }: Item) => ({
  kind,
  lane,
  parent,
  suggestion,
  stage,
  cites,
});
const key = (d: IdeaDesk, id: string) => {
  const items = [...workspace(d.p).items.keys()];
  return `SY-${items.indexOf(id) + 1}`;
};
/** The ways an idea can have come to be one, and what each needs. */
const kinds: Record<string, (d: IdeaDesk) => string> = {
  "the owner's": (d) => mine(d, "Glow in the dark"),
  "one in an epic": (d) =>
    mine(d, "Glow in the dark", { parent: d.issue("Looks", { kind: "Epic" }) }),
  "one that was planned before": (d) => {
    const id = d.issue("Glow in the dark", { lane: "Next" });
    d.decide(id, { outcome: "park" }, -20, "");
    return id;
  },
  "one that was a part of other work": (d) => {
    const id = d.issue("Glow in the dark", { kind: "Subtask", parent: d.issue("Looks") });
    d.decide(id, { outcome: "park" }, -20, "");
    return id;
  },
  "one Hub kept at the update": (d) => {
    const id = d.issue("Glow in the dark", { lane: "Later" });
    d.sort();
    expect(d.item(id).suggestion).toBe("parked");
    return id;
  },
  "an agent's that nobody sorted": (d) => d.idea("Glow in the dark"),
  "an agent's that was passed on": (d) => {
    const id = d.idea("Glow in the dark");
    d.decide(id, { outcome: "accept", leave: true, note: "Worth keeping" });
    return id;
  },
  "an agent's that the owner kept": (d) => {
    const id = d.idea("Glow in the dark");
    d.decide(id, { outcome: "park" }, -20, "");
    return id;
  },
};
for (const [name, make] of Object.entries(kinds)) {
  test(`${name} becomes an epic, an issue or nothing, and Undo gives it back (H38, B132)`, async () => {
    for (const to of ["epic", "issue", "alone", "drop"] as const) {
      const d = new IdeaDesk(now);
      const sound = d.issue("Sound", { kind: "Epic", lane: "Now" });
      const id = make(d);
      const had = d.item(id);
      const what =
        to === "epic"
          ? ({ to, lane: "Later" } as const)
          : to === "drop"
            ? ({ to } as const)
            : ({ to: "issue", epic: to === "issue" ? sound : null } as const);
      expect(becomesWrong(d.p, id, what, now)).toBeUndefined();
      const sends = writer(d);
      const made = await become(sends, d.p, id, what, lane);
      const named = key(d, id);
      expect(made.text).toBe(
        {
          epic: `You made ${named} an epic under Later.`,
          issue: `You added ${named} to “Sound”.`,
          alone: `You added ${named} to the backlog.`,
          drop: `You decided not to do ${named}. You can still find it in Issues by its number.`,
        }[to],
      );
      const is = d.item(id);
      // The same item, with its text, where the owner put it.
      expect(is).toMatchObject({ id, title: had.title, description: had.description });
      if (to === "epic")
        expect(is).toMatchObject({ kind: "Epic", lane: "Later", suggestion: "accepted" });
      if (to === "issue")
        expect(is).toMatchObject({ kind: "Issue", parent: sound, suggestion: "accepted" });
      if (to === "alone")
        expect(is).toMatchObject({ kind: "Issue", parent: null, suggestion: "accepted" });
      if (to === "drop") expect(is.suggestion).toBe("dismissed");
      // One write, so there is nothing in between: what was kept never waits for an answer again.
      const from = d.p.history.length;
      expect(await back(sends, d, made)).toMatchObject({
        ok: true,
        text: `Undone. ${named} is ${had.suggestion === "open" ? "waiting for you again" : "an idea again"}.`,
      });
      expect(d.p.history).toHaveLength(from + 1);
      expect(stand(d.item(id))).toEqual(stand(had));
      // It can be decided anew, also the same way.
      expect(becomesWrong(d.p, id, what, now)).toBeUndefined();
    }
  });
}

/** One write of a kind that doesn't get through, as when the disk is full. */
const fails = (when: (a: WorkInput) => boolean) => {
  let on = true;
  const hook: Hook = (a) => (on && when(a) ? { ok: false, reason: "storage" } : undefined);
  const mend = () => {
    on = false;
  };
  return { hook, mend };
};

test("the link to a requirement goes back in the same write, or nothing does (H38, B132, B166)", async () => {
  const d = new IdeaDesk(now);
  const [looks, sound] = ["Looks", "Sound"].map((title) => d.issue(title, { kind: "Epic" }));
  if (!looks || !sound) throw Error("No epics");
  const tune = d.need("Stay in tune", { capability: sound });
  const id = mine(d, "A second filter", { parent: looks });
  const had = d.item(id);
  const made = await become(writer(d), d.p, id, { to: "issue", epic: sound }, lane);
  // Nothing is half done while it can't be saved.
  const whole = fails((a) => a.type === "undo");
  const sends = writer(d, whole.hook);
  expect(await back(sends, d, made)).toMatchObject({
    ...{ ok: false, text: "Hub couldn't confirm that this was undone.", again: true },
  });
  expect(d.item(id)).toMatchObject({ parent: sound, cites: [tune], suggestion: "accepted" });
  whole.mend();
  expect(await back(sends, d, made)).toMatchObject({
    ok: true,
    text: "Undone. SY-3 is an idea again.",
  });
  expect(stand(d.item(id))).toEqual(stand(had));
});

test("Undo that someone's work stops leaves all of it as it was (B132, B166)", async () => {
  const d = new IdeaDesk(now);
  const sound = d.issue("Sound", { kind: "Epic" });
  const tune = d.need("Stay in tune", { capability: sound });
  const id = mine(d, "A second filter");
  const made = await become(writer(d), d.p, id, { to: "issue", epic: sound }, lane);
  d.claim(id, 1);
  const no = await back(writer(d), d, made);
  expect(no).toMatchObject({ ok: false, text: "Builder has already started on SY-2." });
  // Pressed again it would say the same.
  expect(no.again).toBeUndefined();
  expect(d.item(id)).toMatchObject({ parent: sound, cites: [tune], stage: "Doing" });
});

test("no agent takes back what the owner answered, and Undo leaves its own answer to it (B129, B132, B166)", async () => {
  const d = new IdeaDesk(now);
  d.delegate();
  const id = d.idea("Glow in the dark");
  d.decide(id, { outcome: "park", note: "Not now" }, -20);
  const made = await become(writer(d), d.p, id, { to: "issue", epic: null }, lane);
  const again = { outcome: "back", note: "Again" } as const;
  expect(() => d.decide(id, again, 5)).toThrow("forbidden");
  await back(writer(d), d, made);
  expect(d.item(id).suggestion).toBe("parked");
  // The answer counts as never given, so the agent may do what it could before it, and no more.
  d.decide(id, again, 6);
  expect(d.item(id).suggestion).toBe("open");
});

test("what the owner put under an idea they planned ends Undo, and it says so (B132, B166)", async () => {
  const d = new IdeaDesk(now);
  const id = mine(d, "Glow in the dark");
  const made = await become(writer(d), d.p, id, { to: "epic", lane: "Now" }, lane);
  d.issue("Buy the paint", { parent: id });
  const had = d.p.revision;
  expect(await back(writer(d), d, made)).toMatchObject({
    ok: false,
    text: "You've added SY-2 since, which is part of SY-1.",
  });
  expect(d.p.revision).toBe(had);
});

test("an issue in no epic is under nothing, wherever the idea was, and Undo puts it back (B132)", async () => {
  const d = new IdeaDesk(now);
  const sound = d.issue("Sound", { kind: "Epic" });
  const filter = d.issue("Filter", { parent: sound });
  for (const [title, parent] of [
    ["In an epic", sound],
    ["Under an issue", filter],
    // Accepted there it would be stuck, and here it is no longer there.
    ["Under an idea", mine(d, "Another voice")],
  ] as const) {
    for (const make of [
      () => mine(d, title, { parent }),
      () => d.idea(title, "", { fields: { parent } }),
    ]) {
      const id = make();
      const had = d.item(id);
      const made = await become(writer(d), d.p, id, { to: "issue", epic: null }, lane);
      expect(d.item(id)).toMatchObject({ kind: "Issue", parent: null, suggestion: "accepted" });
      expect(await back(writer(d), d, made)).toMatchObject({ ok: true });
      expect(stand(d.item(id))).toEqual(stand(had));
    }
  }
});

test("what Hub took for an idea is planned for Later again, also after Undo (B65, B132)", async () => {
  const d = new IdeaDesk(now);
  const id = d.issue("Glow in the dark", { lane: "Later" });
  d.sort();
  expect(d.item(id).lane).toBe("Later");
  const made = await become(writer(d), d.p, id, { to: "issue", epic: null }, lane);
  await back(writer(d), d, made);
  expect(d.item(id).lane).toBe("Later");
});

test("a kept idea the owner merged or accepted goes back to being one, long after as well (H38, B132)", async () => {
  const d = new IdeaDesk(now);
  const sound = d.issue("Sound", { kind: "Epic" });
  const filter = d.issue("Filter");
  const back = { outcome: "back" } as const;
  for (const call of [
    { outcome: "merge", into: filter },
    { outcome: "accept", under: sound },
    { outcome: "drop" },
  ] as const) {
    const id = d.idea("Glow in the dark");
    d.decide(id, { outcome: "park" }, -20, "");
    const had = d.item(id);
    d.decide(id, call, -10, "");
    expect(backWords(d.p, d.item(id))).toBe("Restore as idea");
    if (call.outcome === "accept") d.change(id, { lane: "Now", parent: null }, -5);
    d.decide(id, back, 0, "");
    expect(stand(d.item(id))).toEqual(stand(had));
    // From there it can go where it came from.
    expect(backWords(d.p, d.item(id))).toBe("Restore");
    d.decide(id, back, 1, "");
    expect(d.item(id).suggestion).toBe("open");
  }
  // Planned work that was put away since is no idea, and goes back to the plan.
  const id = mine(d, "Hum quietly");
  d.decide(id, { outcome: "accept" }, 2, "");
  d.act({ type: "dismiss", id }, 3);
  expect(ownerTriage(d.p, d.item(id), back, workspace(d.p).items, now)?.why).toBe(
    triageWords.putAway,
  );
});

test("an idea that waits is kept, and Undo lets it wait for an answer again (B132)", async () => {
  const d = new IdeaDesk(now);
  const id = d.idea("Glow in the dark");
  const sends = writer(d);
  const made = await become(sends, d.p, id, { to: "idea" }, lane);
  expect(made).toMatchObject({ ok: true, text: "You kept SY-1 for later." });
  expect(d.item(id).suggestion).toBe("parked");
  await back(sends, d, made);
  expect(d.item(id).suggestion).toBe("open");
});

test("keeping an idea for later once more has Undo too, and it lies there as long as before (B153, B166)", async () => {
  const d = new IdeaDesk(now);
  const id = mine(d, "Glow in the dark");
  const touched = () => lastTouched(d.p, d.item(id));
  const had = touched();
  const sends = writer(d);
  const made = await become(sends, d.p, id, { to: "idea" }, lane);
  expect(made).toMatchObject({
    ok: true,
    text: "You kept SY-1 for later. Hub will bring it up again in a month.",
  });
  expect(touched()).not.toBe(had);
  // It was an idea before that and is one still, so it isn't said to be one again.
  expect(await back(sends, d, made)).toMatchObject({ text: "Undone. SY-1 is still an idea." });
  expect(touched()).toBe(had);
  const entry = d.p.history.at(-1);
  expect(entry && undoSays(d.p, entry)).toBe(
    "The owner took back that they kept SY-1 for later, so it's kept for later as before.",
  );
});

test("an issue put in an epic with one requirement is linked to it, and Undo takes that off (ADR 0066, B132)", async () => {
  const d = new IdeaDesk(now);
  const [sound, power] = ["Sound", "Power"].map((title) => d.issue(title, { kind: "Epic" }));
  if (!sound || !power) throw Error("No epics");
  const tune = d.need("Stay in tune", { capability: sound });
  for (const title of ["Last a day", "Charge over USB-C"]) d.need(title, { capability: power });
  const id = mine(d, "A second filter");
  const had = d.item(id);
  const sends = writer(d);
  expect(linkWords(d.p, sound)).toBe("It'll also be linked to SY-R1.");
  expect(linkWords(d.p, power)).toBeUndefined();
  const made = await become(sends, d.p, id, { to: "issue", epic: sound }, lane);
  expect(made.text).toBe("You added SY-3 to “Sound”. It's now linked to SY-R1.");
  expect(d.item(id)).toMatchObject({ parent: sound, cites: [tune] });
  await back(sends, d, made);
  expect(stand(d.item(id))).toEqual(stand(had));
  // With several nobody can say which, so nothing is linked.
  const other = await become(sends, d.p, id, { to: "issue", epic: power }, lane);
  expect(other.text).toBe("You added SY-3 to “Power”.");
  expect(d.item(id).cites).toBeUndefined();
});

test("a link that can't be saved is told, and the issue stays (B132)", async () => {
  const d = new IdeaDesk(now);
  const sound = d.issue("Sound", { kind: "Epic" });
  d.need("Stay in tune", { capability: sound });
  const id = mine(d, "A second filter");
  const sends = writer(d);
  const work = d.work.bind(d);
  d.work = (input) => {
    if ((input as { action: WorkInput }).action.type === "cite")
      return { ok: false, reason: "invalid", why: "Something is wrong." };
    return work(input);
  };
  const made = await become(sends, d.p, id, { to: "issue", epic: sound }, lane);
  expect(made).toMatchObject({
    ok: true,
    text: "You added SY-2 to “Sound”. It isn't linked to SY-R1 yet: Something is wrong.",
  });
  expect(d.item(id)).toMatchObject({ parent: sound });
});

test("Undo takes back one answer and no later one, and nothing someone has begun (B132)", async () => {
  const d = new IdeaDesk(now);
  const id = mine(d, "Glow in the dark");
  const sends = writer(d);
  const made = await become(sends, d.p, id, { to: "epic", lane: "Next" }, lane);
  const piece = d.issue("Buy the paint", { parent: id });
  d.claim(piece, 2);
  const no = await back(sends, d, made);
  expect(no).toMatchObject({
    ok: false,
    text: "You've added SY-2 since, which is part of SY-1.",
  });
  expect(d.item(id).kind).toBe("Epic");
  const other = mine(d, "Hum quietly");
  sends.see(d.p);
  const first = await become(sends, d.p, other, { to: "drop" }, lane);
  await back(sends, d, first);
  await become(sends, d.p, other, { to: "epic", lane: "Now" }, lane);
  const had = d.p.revision;
  expect((await back(sends, d, first)).text).toBe("You've already undone that.");
  expect(d.p.revision).toBe(had);
});

test("what the owner read is what they answer, also when an agent changes it first (H38, B132)", async () => {
  const d = new IdeaDesk(now);
  const id = d.idea("Glow in the dark", "Only the knobs");
  const read = d.p;
  const sends = writer(d);
  d.retell(id, "The whole case");
  const made = await become(sends, read, id, { to: "epic", lane: "Next" }, lane);
  expect(made).toMatchObject({ ok: false });
  expect(d.item(id).suggestion).toBe("open");
  // An agent that writes something else in between is no reason to stop.
  const seen = d.p;
  d.issue("Tune the filter");
  expect(await become(writer(d), seen, id, { to: "epic", lane: "Next" }, lane)).toMatchObject({
    ok: true,
  });
});

test("only what the owner made of an idea goes back to being one (H38, B132)", async () => {
  const d = new IdeaDesk(now);
  const epic = d.issue("Sound", { kind: "Epic" });
  const items = () => workspace(d.p).items;
  const back = { outcome: "back" } as const;
  expect(ownerTriage(d.p, d.item(epic), back, items(), now)?.why).toBeTruthy();
  const id = mine(d, "Glow in the dark");
  await become(writer(d), d.p, id, { to: "epic", lane: "Next" }, lane);
  expect(ownerTriage(d.p, d.item(id), back, items(), now)).toBeUndefined();
  // An agent can't, since the owner decided on it.
  expect(() => d.decide(id, { ...back, note: "Too big" }, 5)).toThrow();
  expect(trailOf(d.p, id)?.wasPlanned).toBe(false);
});

test("an epic moves to another lane and back, and keeps all else (B132)", async () => {
  const d = new IdeaDesk(now);
  const id = d.issue("Sound", { kind: "Epic", lane: "Next", description: "How it plays" });
  const sends = writer(d);
  const moved = await moveTo(sends, d.p, id, "Now", lane);
  expect(moved).toMatchObject({ ok: true, text: "Moved SY-1 to Now.", was: "Next" });
  expect(d.item(id)).toMatchObject({ lane: "Now", description: "How it plays" });
  // The same place again writes nothing.
  const sent = d.sent.length;
  await moveTo(sends, d.p, id, "Now", lane);
  expect(d.sent).toHaveLength(sent);
  expect(await moveTo(sends, d.p, id, "Next", lane, { from: "Now" })).toMatchObject({
    text: "Undone. SY-1 is back under Next.",
  });
  // Undo of a move says so when someone moved it since.
  d.change(id, { lane: "Later" }, 5);
  expect(await moveTo(sends, d.p, id, "Now", lane, { from: "Next" })).toMatchObject({
    ok: false,
    text: "SY-1 has moved again since, so Hub left it there.",
  });
  expect(d.item(id).lane).toBe("Later");
});

test("Undo of a move goes back to where the card was when it was saved (B132)", async () => {
  const d = new IdeaDesk(now);
  const id = d.issue("Sound", { kind: "Epic", lane: "Now" });
  const read = d.p;
  const sends = writer(d);
  d.change(id, { lane: "Next" }, 1);
  expect(await moveTo(sends, read, id, "Later", lane)).toMatchObject({
    ok: true,
    was: "Next",
    text: "Moved SY-1 to Later. It had been moved to Next in the meantime.",
  });
  // The page can still show it where it was, although this window knows better.
  const old = d.p;
  d.change(id, { lane: "Now" }, 2);
  expect(await moveTo(writer(d), d.p, id, "Next", lane, { seen: old })).toMatchObject({
    was: "Now",
    text: "Moved SY-1 to Next. It had been moved to Now in the meantime.",
  });
  const there = await moveTo(writer(d), d.p, id, "Next", lane, { seen: old });
  expect(there).toMatchObject({ ok: true, text: "SY-1 is already under Next." });
  expect(there.was).toBeUndefined();
});

test("Undo of a move that didn't get through can go again, and one that is no use can't (B132)", async () => {
  const d = new IdeaDesk(now);
  const id = d.issue("Sound", { kind: "Epic", lane: "Later" });
  const down = fails((a) => a.type === "edit");
  expect(await moveTo(writer(d, down.hook), d.p, id, "Now", lane, { from: "Later" })).toMatchObject(
    {
      ok: false,
      text: "Hub couldn't confirm that this was undone.",
      rest: "Now",
    },
  );
  d.change(id, { lane: "Next" }, 1);
  const no = await moveTo(writer(d), d.p, id, "Now", lane, { from: "Later" });
  expect(no).toMatchObject({
    ok: false,
    text: "SY-1 has moved again since, so Hub left it there.",
  });
  expect(no.rest).toBeUndefined();
});

test("an idea that isn't what the page showed stays as it is (B132)", async () => {
  const d = new IdeaDesk(now);
  const id = d.idea("A second voice", "Two at once");
  const seen = d.p;
  d.retell(id, "Three at once, and louder");
  const sent = d.sent.length;
  const to = { to: "epic", lane: "Now" } as const;
  expect(await become(writer(d), d.p, id, to, lane, seen)).toMatchObject({
    ok: false,
    text: "This has changed since you read it, so nothing was saved.",
  });
  expect(d.sent).toHaveLength(sent);
  expect(await become(writer(d), d.p, id, to, lane, d.p)).toMatchObject({ ok: true });
});

test("a move goes again after what an agent wrote meanwhile (B132)", async () => {
  const d = new IdeaDesk(now);
  const id = d.issue("Sound", { kind: "Epic", lane: "Next" });
  const read = d.p;
  const sends = writer(d);
  d.reword(id, "Sound and touch");
  expect(await moveTo(sends, read, id, "Later", lane)).toMatchObject({ ok: true });
  expect(d.item(id)).toMatchObject({ lane: "Later", title: "Sound and touch" });
});
