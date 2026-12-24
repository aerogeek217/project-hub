import { expect, test } from "vitest";
import type { Project, WorkResult } from "../packages/contracts";
import type { Item, WorkInput } from "../packages/contracts/work";
import {
  become,
  becomesWrong,
  linkWords,
  moveTo,
  planned,
  unbecome,
} from "../packages/core/becomes";
import { Sends } from "../packages/core/sends";
import { trailOf } from "../packages/core/trail";
import { ownerTriage, triageWords } from "../packages/core/triage";
import { backWords } from "../packages/core/triagePage";
import { workspace } from "../packages/core/work";
import { IdeaDesk } from "./fixtures/idea-desk";

/* What the owner makes of an idea, where they put an epic, and how each is taken back (B132). */

const now = new Date("2026-12-22T12:00:00.000Z");
type Hook = (action: WorkInput) => WorkResult | undefined;
/** The page's writes, sent to the desk by the rules every write follows. `first` can answer in its place. */
function writer(d: IdeaDesk, first: Hook = () => undefined) {
  return new Sends(d.p, {
    submit: async (p: Project, action: WorkInput, requestId: string): Promise<WorkResult> =>
      first(action) ?? d.work({ projectId: p.id, requestId, expectedRevision: p.revision, action }),
    read: async () => d.p,
    show: () => {},
    words: ({ reason, why }) => why ?? `refused: ${reason}`,
  });
}
const lane = (id: string) => id;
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
      if (!made.ok || !made.before) throw Error(made.text);
      const named = key(d, id);
      expect(made.text).toBe(
        {
          epic: `${named} is now an epic under Later.`,
          issue: `${named} is now an issue in “Sound”.`,
          alone: `${named} is now an issue.`,
          drop: `${named} won't be done. You can still find it in Issues by its number.`,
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
      const back = await unbecome(sends, d.p, made.before);
      expect(back).toMatchObject({
        ok: true,
        text: `${named} is ${had.suggestion === "open" ? "waiting for you again" : "an idea again"}.`,
      });
      expect(back.rest).toBeUndefined();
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

test("the link to a requirement comes off last, and Undo goes on from there (H38, B132)", async () => {
  const d = new IdeaDesk(now);
  const [looks, sound] = ["Looks", "Sound"].map((title) => d.issue(title, { kind: "Epic" }));
  if (!looks || !sound) throw Error("No epics");
  const tune = d.need("Stay in tune", { capability: sound });
  const id = mine(d, "A second filter", { parent: looks });
  const had = d.item(id);
  const made = await become(writer(d), d.p, id, { to: "issue", epic: sound }, lane);
  if (!made.ok || !made.before) throw Error("Not made");
  // Nothing is half done while the idea itself can't be put back.
  const whole = fails((a) => a.type === "triage");
  const no = await unbecome(writer(d, whole.hook), d.p, made.before);
  expect(no).toMatchObject({ ok: false, text: "refused: storage", rest: made.before });
  expect(d.item(id)).toMatchObject({ parent: sound, cites: [tune], suggestion: "accepted" });

  const link = fails((a) => a.type === "cite");
  const sends = writer(d, link.hook);
  const half = await unbecome(sends, d.p, made.before);
  expect(half).toMatchObject({
    ok: false,
    text: "SY-3 is an idea again. It's still linked to SY-R1: refused: storage",
  });
  expect(d.item(id)).toMatchObject({ parent: looks, cites: [tune], suggestion: "parked" });
  link.mend();
  if (!half.rest) throw Error("Nothing is left of it");
  const rest = await unbecome(sends, d.p, half.rest);
  expect(rest).toMatchObject({ ok: true, text: "SY-3 isn't linked to SY-R1 any more." });
  expect(rest.rest).toBeUndefined();
  expect(stand(d.item(id))).toEqual(stand(had));
});

test("Undo that somebody's work stops leaves all of it as it was (B132)", async () => {
  const d = new IdeaDesk(now);
  const sound = d.issue("Sound", { kind: "Epic" });
  const tune = d.need("Stay in tune", { capability: sound });
  const id = mine(d, "A second filter");
  const made = await become(writer(d), d.p, id, { to: "issue", epic: sound }, lane);
  if (!made.ok || !made.before) throw Error("Not made");
  const sends = writer(d);
  d.claim(id, 1);
  const no = await unbecome(sends, d.p, made.before);
  expect(no).toMatchObject({
    ok: false,
    text: "Somebody has started this, so it can't become an idea.",
  });
  // Pressed again it would say the same.
  expect(no.rest).toBeUndefined();
  expect(d.item(id)).toMatchObject({ parent: sound, cites: [tune], stage: "Doing" });
  // Once the idea is back, what somebody makes of it since keeps its link.
  const other = mine(d, "A third filter");
  const again = await become(writer(d), d.p, other, { to: "issue", epic: sound }, lane);
  if (!again.ok || !again.before) throw Error("Not made");
  const half = await unbecome(writer(d, fails((a) => a.type === "cite").hook), d.p, again.before);
  if (!half.rest) throw Error("Nothing is left of it");
  d.decide(other, { outcome: "accept", under: sound }, 3, "");
  expect(await unbecome(writer(d), d.p, half.rest)).toMatchObject({
    ok: false,
    text: "SY-3 has been decided again since, so it stays as it is.",
  });
  expect(d.item(other).cites).toEqual([tune]);
});

test("no agent takes back what an agent decided once the owner has answered it, also after Undo (B129, B132)", async () => {
  const d = new IdeaDesk(now);
  d.delegate();
  const id = d.idea("Glow in the dark");
  d.decide(id, { outcome: "park", note: "Not now" }, -20);
  const made = await become(writer(d), d.p, id, { to: "issue", epic: null }, lane);
  if (!made.ok || !made.before) throw Error("Not made");
  await unbecome(writer(d), d.p, made.before);
  expect(d.item(id).suggestion).toBe("parked");
  expect(() => d.decide(id, { outcome: "back", note: "Again" }, 5)).toThrow("forbidden");
  expect(d.item(id).suggestion).toBe("parked");
});

test("Undo says what can't go on under an idea (B132)", async () => {
  const d = new IdeaDesk(now);
  const id = mine(d, "Glow in the dark");
  const made = await become(writer(d), d.p, id, { to: "epic", lane: "Now" }, lane);
  if (!made.ok || !made.before) throw Error("Not made");
  d.issue("Buy the paint", { parent: id });
  expect(await unbecome(writer(d), d.p, made.before)).toMatchObject({
    ok: true,
    text: "SY-1 is an idea again. SY-2 is under SY-1. Nobody can work on it until you plan SY-1 or move it somewhere else.",
  });
});

test("an issue in no epic is under nothing, wherever the idea was, and Undo puts it back (B132)", async () => {
  const d = new IdeaDesk(now);
  const sound = d.issue("Sound", { kind: "Epic" });
  const filter = d.issue("Filter", { parent: sound });
  for (const [title, parent] of [
    ["In an epic", sound],
    ["Under an issue", filter],
    // Accepted there it would be stuck, and here it isn't there any more.
    ["Under an idea", mine(d, "Another voice")],
  ] as const) {
    for (const make of [
      () => mine(d, title, { parent }),
      () => d.idea(title, "", { fields: { parent } }),
    ]) {
      const id = make();
      const had = d.item(id);
      const made = await become(writer(d), d.p, id, { to: "issue", epic: null }, lane);
      if (!made.ok || !made.before) throw Error(made.text);
      expect(d.item(id)).toMatchObject({ kind: "Issue", parent: null, suggestion: "accepted" });
      expect(await unbecome(writer(d), d.p, made.before)).toMatchObject({ ok: true });
      expect(stand(d.item(id))).toEqual(stand(had));
    }
  }
});

test("what Hub took for an idea is planned for Later again, also after Undo (B65, B132)", async () => {
  const d = new IdeaDesk(now);
  const id = d.issue("Glow in the dark", { lane: "Later" });
  d.sort();
  expect(planned(d.p, d.item(id))).toBe("Later");
  const made = await become(writer(d), d.p, id, { to: "issue", epic: null }, lane);
  if (!made.ok || !made.before) throw Error("Not made");
  await unbecome(writer(d), d.p, made.before);
  expect(planned(d.p, d.item(id))).toBe("Later");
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
    expect(backWords(d.p, d.item(id))).toBe("Put back as an idea");
    if (call.outcome === "accept") d.change(id, { lane: "Now", parent: null }, -5);
    d.decide(id, back, 0, "");
    expect(stand(d.item(id))).toEqual(stand(had));
    // From there it can go where it came from.
    expect(backWords(d.p, d.item(id))).toBe("Put back");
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
  expect(made).toMatchObject({ ok: true, text: "Kept SY-1 as an idea." });
  expect(d.item(id).suggestion).toBe("parked");
  if (!made.ok || !made.before) throw Error("Not kept");
  await unbecome(sends, d.p, made.before);
  expect(d.item(id).suggestion).toBe("open");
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
  expect(linkWords(d.p, sound)).toBe("It counts toward SY-R1 then.");
  expect(linkWords(d.p, power)).toBeUndefined();
  const made = await become(sends, d.p, id, { to: "issue", epic: sound }, lane);
  expect(made.text).toBe("SY-3 is now an issue in “Sound”. It counts toward SY-R1.");
  expect(d.item(id)).toMatchObject({ parent: sound, cites: [tune] });
  if (!made.ok || !made.before) throw Error("Not made");
  await unbecome(sends, d.p, made.before);
  expect(stand(d.item(id))).toEqual(stand(had));
  // With several nobody can say which, so nothing is linked.
  const other = await become(sends, d.p, id, { to: "issue", epic: power }, lane);
  expect(other.text).toBe("SY-3 is now an issue in “Power”.");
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
    text: "SY-2 is now an issue in “Sound”. It isn't linked to SY-R1 yet: Something is wrong.",
  });
  expect(d.item(id)).toMatchObject({ parent: sound });
});

test("Undo takes back one answer and no later one, and nothing somebody has begun (B132)", async () => {
  const d = new IdeaDesk(now);
  const id = mine(d, "Glow in the dark");
  const sends = writer(d);
  const made = await become(sends, d.p, id, { to: "epic", lane: "Next" }, lane);
  if (!made.ok || !made.before) throw Error("Not made");
  // Moving the epic is no answer, so the idea still comes back where it was.
  const piece = d.issue("Buy the paint", { parent: id });
  d.claim(piece, 2);
  const no = await unbecome(sends, d.p, made.before);
  expect(no).toMatchObject({
    ok: false,
    text: "Somebody has started on an issue under this, so it can't become an idea.",
  });
  expect(d.item(id).kind).toBe("Epic");
  const other = mine(d, "Hum quietly");
  sends.see(d.p);
  const first = await become(sends, d.p, other, { to: "drop" }, lane);
  if (!first.ok || !first.before) throw Error("Not dropped");
  await unbecome(sends, d.p, first.before);
  await become(sends, d.p, other, { to: "epic", lane: "Now" }, lane);
  expect(await unbecome(sends, d.p, first.before)).toMatchObject({
    ok: false,
    text: expect.stringContaining("has been decided again since"),
  });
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
    text: "Moved SY-1 back to Next.",
  });
  // Undo of a move says so when somebody moved it since.
  d.change(id, { lane: "Later" }, 5);
  expect(await moveTo(sends, d.p, id, "Now", lane, { from: "Next" })).toMatchObject({
    ok: false,
    text: "SY-1 was moved since, so it stays there.",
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
    text: "Moved SY-1 to Later. It had been moved to Next since you read it.",
  });
  // The page can still show it where it was, although this window knows better.
  const old = d.p;
  d.change(id, { lane: "Now" }, 2);
  expect(await moveTo(writer(d), d.p, id, "Next", lane, { seen: old })).toMatchObject({
    was: "Now",
    text: "Moved SY-1 to Next. It had been moved to Now since you read it.",
  });
  const there = await moveTo(writer(d), d.p, id, "Next", lane, { seen: old });
  expect(there).toMatchObject({ ok: true, text: "SY-1 is under Next already." });
  expect(there.was).toBeUndefined();
});

test("Undo of a move that didn't get through can go again, and one that is no use can't (B132)", async () => {
  const d = new IdeaDesk(now);
  const id = d.issue("Sound", { kind: "Epic", lane: "Later" });
  const down = fails((a) => a.type === "edit");
  expect(await moveTo(writer(d, down.hook), d.p, id, "Now", lane, { from: "Later" })).toMatchObject(
    {
      ok: false,
      text: "refused: storage",
      rest: "Now",
    },
  );
  d.change(id, { lane: "Next" }, 1);
  const no = await moveTo(writer(d), d.p, id, "Now", lane, { from: "Later" });
  expect(no).toMatchObject({ ok: false, text: "SY-1 was moved since, so it stays there." });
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
