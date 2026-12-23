import { expect, test } from "vitest";
import type { Project, WorkResult } from "../packages/contracts";
import type { Item, WorkInput } from "../packages/contracts/work";
import { become, becomesWrong, linkWords, moveTo, unbecome } from "../packages/core/becomes";
import { Sends } from "../packages/core/sends";
import { trailOf } from "../packages/core/trail";
import { ownerTriage } from "../packages/core/triage";
import { workspace } from "../packages/core/work";
import { IdeaDesk } from "./fixtures/idea-desk";

/* What the owner makes of an idea, where they put an epic, and how each is taken back (B132). */

const now = new Date("2026-12-22T12:00:00.000Z");
/** The page's writes, sent to the desk by the rules every write follows. */
function writer(d: IdeaDesk) {
  return new Sends(d.p, {
    submit: async (p: Project, action: WorkInput, requestId: string): Promise<WorkResult> =>
      d.work({ projectId: p.id, requestId, expectedRevision: p.revision, action }),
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
          drop: `Dropped ${named}. You'll find it in All work.`,
        }[to],
      );
      const is = d.item(id);
      // The same item, with its text, where the owner put it.
      expect(is).toMatchObject({ id, title: had.title, description: had.description });
      if (to === "epic")
        expect(is).toMatchObject({ kind: "Epic", lane: "Later", suggestion: "accepted" });
      if (to === "issue")
        expect(is).toMatchObject({ kind: "Issue", parent: sound, suggestion: "accepted" });
      if (to === "drop") expect(is.suggestion).toBe("dismissed");
      const back = await unbecome(sends, d.p, made.before);
      expect(back.text).toBe(
        `${named} is ${had.suggestion === "open" ? "back in triage" : "an idea again"}.`,
      );
      expect(stand(d.item(id))).toEqual(stand(had));
      // It can be decided anew, also the same way.
      expect(becomesWrong(d.p, id, what, now)).toBeUndefined();
    }
  });
}

test("an idea that waits is kept, and Undo puts it back in triage (B132)", async () => {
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
    text: "Somebody has started work under this, so it can't be an idea.",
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
    text: expect.stringContaining("has a newer answer by now"),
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

test("only an epic the owner made of an idea goes back to being one (H38, B132)", async () => {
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
  expect(await moveTo(sends, d.p, id, "Next", lane, "Now")).toMatchObject({
    text: "Moved SY-1 back to Next.",
  });
  // Undo of a move says so when somebody moved it since.
  d.change(id, { lane: "Later" }, 5);
  expect(await moveTo(sends, d.p, id, "Now", lane, "Next")).toMatchObject({
    ok: false,
    text: "SY-1 was moved since, so it stays there.",
  });
  expect(d.item(id).lane).toBe("Later");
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
