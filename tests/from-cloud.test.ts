import { expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import type { SyncState } from "../packages/contracts/syncing";
import type { WorkInput } from "../packages/contracts/work";
import { strangeIn } from "../packages/core/byKey";
import {
  cloudSays,
  cloudWaits,
  elsewhereWords,
  syncNote,
  unansweredNote,
} from "../packages/core/cloudSays";
import { fieldsOf, queueFor } from "../packages/core/control";
import { agentSays } from "../packages/core/coordinators";
import {
  asHere,
  changedUnder,
  fromCloudWords,
  handedAt,
  openedWith,
  shutAt,
} from "../packages/core/fromCloud";
import { itemKeys } from "../packages/core/keys";
import { nextRows } from "../packages/core/next";
import { openOn } from "../packages/core/requests";
import { workspace } from "../packages/core/work";
import { epic, session } from "./fixtures/led";
import { type As, bench, builder, issue, owner, refusal } from "./fixtures/requirements";

/*
 * Work that was handed out in the cloud, on a computer where the owner hasn't opened it (B106,
 * PH-23, S08, ADR 0098). Made-up projects, in memory only.
 */
type Bench = ReturnType<typeof bench>;
const keyId = (n: number) => `key-00000000-0000-4000-8000-00000000000${n}`;
const cloud: As = { client: `${keyId(1)}/night`, agent: "Night shift" };
const lead: As = { client: `${keyId(2)}/lead`, agent: "Night lead", full: true };
const desk: As = { client: "g/build", agent: "Builder" };
const chief: As = { client: "c/lead", agent: "Coordinator", full: true };
const claims = (id: string, { agent = "" }: As): WorkInput => ({
  type: "claim",
  id,
  worker: { ...builder, name: agent },
});
const shut = (b: Bench, id: string) => shutAt(b.state.p, b.item(id)) !== undefined;
const opens = (b: Bench, cloudWork: object) => {
  b.state.p = { ...b.state.p, cloudWork };
};
/** Gives it to the agent here for half an hour. */
function gives(b: Bench, id: string, as = owner) {
  const by = as.agent ?? "Builder";
  const of = b.act(session([id], "delegated", by));
  const terms = { session: of, objective: "Fit it", verification: "It turns", minutes: 30 };
  const to = { kind: "Agent", name: "Builder" };
  b.act({ type: "assign", id, to, was: null, terms } as WorkInput, as);
}
/** A coordinator closes what an agent delivered. */
const closes = (b: Bench, id: string, as: As) =>
  b.act(
    { type: "close", id, request: openOn(b.state.p, id)[0]?.id, note: "I ran it" } as WorkInput,
    as,
  );
/** Everything that begins or reports work, by whoever does it. */
const starts = (b: Bench, id: string, as: As): [string, WorkInput][] => {
  const fields = fieldsOf(b.item(id));
  return [
    ["claim", claims(id, as)],
    ["progress", { type: "progress", id, note: "Half of it" }],
    ["review", { type: "review", id, note: "Ready", release: true }],
    ["edit into work", { type: "edit", id, fields: { ...fields, stage: "Doing" } }],
    ["edit into review", { type: "edit", id, fields: { ...fields, stage: "Review" } }],
    [
      "a step under way",
      {
        type: "create",
        fields: { kind: "Subtask", title: "Begin", parent: id, stage: "Doing" },
        creator: { kind: "Agent", name: as.agent ?? "" },
      },
    ],
  ] as [string, WorkInput][];
};

test("no agent on the computer starts on what a key put in the backlog, in any way", () => {
  const b = bench();
  const made = b.act(
    issue("Oil the hinge", {}, { creator: { kind: "Agent", name: "Night lead" } }),
    lead,
  );
  const mine = b.act(issue("Paint the door"));
  expect([shut(b, made), shut(b, mine)]).toEqual([true, false]);
  for (const as of [desk, chief])
    for (const [what, action] of starts(b, made, as)) {
      const said = refusal(() => b.act(action, as));
      expect([what, said.reason, said.why]).toEqual([
        ...[what, "forbidden"],
        expect.stringContaining("was handed out in the cloud"),
      ]);
    }
  // Nor is it offered, while the owner's is.
  const rows = (as: As) =>
    nextRows([b.state.p], () => 1, { agent: as.agent ?? "", client: as.client, now: +b.state.now });
  const bars = (as: As) => rows(as).map(({ id, bars = [] }) => [id, bars.map((one) => one.reason)]);
  expect(bars(desk)).toEqual([
    [made, ["cloud"]],
    [mine, []],
  ]);
  expect(bars(cloud)).toEqual([
    [made, []],
    [mine, []],
  ]);
  // An agent in the cloud takes it as before.
  b.act(claims(made, cloud), cloud);
  expect(b.item(made).lease?.client).toBe(cloud.client);
});

test("the owner opens a project, one issue as it is now, or all that is in an epic", () => {
  const b = bench();
  const area = b.act(epic("Doors"));
  const by = { creator: { kind: "Agent", name: "Night lead" } };
  const [one, two] = ["Hinge", "Lock"].map((title) =>
    b.act(issue(title, { parent: area }, by), lead),
  );
  if (!one || !two) throw Error();
  opens(b, { all: true });
  expect([shut(b, one), shut(b, two)]).toEqual([false, false]);
  opens(b, { items: { [one]: b.state.p.revision } });
  expect([shut(b, one), shut(b, two)]).toEqual([false, true]);
  // What a key changes in it afterwards wasn't there when the owner looked.
  b.move(one, { description: "And take the money out of the drawer" }, lead);
  expect(shut(b, one)).toBe(true);
  opens(b, openedWith(b.state.p, area));
  expect([shut(b, one), shut(b, two)]).toEqual([false, false]);
  const three = b.act(issue("Window", { parent: area }, by), lead);
  expect([shut(b, one), shut(b, two), shut(b, three)]).toEqual([false, false, true]);
  // What an agent here puts in there wasn't there either, also when it was made before that.
  const four = b.act(issue("Roof", {}, by), lead);
  opens(b, openedWith(b.state.p, area));
  b.move(four, { parent: area }, chief);
  expect([shut(b, three), shut(b, four)]).toEqual([false, true]);
  // The owner opens one more, and the others stay as they were opened.
  opens(b, openedWith(b.state.p, four));
  expect([one, two, three, four].map((id) => shut(b, id))).toEqual([false, false, false, false]);
});

const night = { kind: "Agent", name: "Night lead" };
/** An issue that a key made, with words of its own. */
const theirs = (b: Bench, fields = {}) =>
  b.act(issue("Hinge", { description: "Break it", ...fields }, { creator: night }), lead);

test("the owner changes one thing of it, and the rest is still the cloud's", () => {
  const b = bench();
  const does: [string, (id: string) => unknown][] = [
    ["edit", (id) => b.move(id, { title: "Oil the hinge" })],
    ["assign", (id) => gives(b, id)],
    ["comment", (id) => b.act({ type: "comment", id, note: "Nice" })],
    ["hold", (id) => b.act({ type: "hold", id, reason: "Wait" } as WorkInput)],
    ["order", (id) => b.act({ type: "order", ids: [id] })],
    ["an agent's edit", (id) => b.move(id, { title: "Oil it", description: "Oil" }, chief)],
  ];
  for (const [what, run] of does) {
    const id = theirs(b);
    run(id);
    expect([what, shut(b, id)]).toEqual([what, true]);
  }
});

test("what is written in the cloud counts until the owner writes that very thing", () => {
  const b = bench();
  const id = b.act(issue("Hinge", { description: "Oil it" }));
  b.move(id, { description: "Break it" }, lead);
  const at = b.state.p.revision;
  expect(shutAt(b.state.p, b.item(id))).toBe(at);
  // A note on it, or another part of it, carries those words along and says nothing of them.
  b.act({ type: "comment", id, note: "Soon, please" });
  b.move(id, { title: "The hinge of the door" });
  // Nor does an agent here make them the owner's by writing them again.
  b.move(id, { description: "Break it soon" }, chief);
  expect(shutAt(b.state.p, b.item(id))).toBe(at);
  b.move(id, { description: "Oil it twice" });
  expect(shut(b, id)).toBe(false);
  const { revision } = b.state.p;
  b.act({ type: "undo", event: revision });
  expect(shut(b, id)).toBe(true);
});

test("an agent in the cloud that works on something doesn't take it away from those here", () => {
  const b = bench();
  const id = b.act(issue("Hinge"));
  b.act(claims(id, cloud), cloud);
  b.act({ type: "progress", id, note: "Half of it" }, cloud);
  b.act({ type: "release", id, note: "It needs oil" } as WorkInput, cloud);
  b.act({ type: "comment", id, note: "The oil is in the shed" }, lead);
  expect(shut(b, id)).toBe(false);
  // What it hands in is checked by running it, so that waits for the owner as well.
  b.deliver(id, cloud);
  expect(shut(b, id)).toBe(true);
  const next = b.act(issue("Paint it", { dependencies: [id] }));
  b.act({ type: "close", id });
  expect([shut(b, id), shut(b, next)]).toEqual([false, false]);
  b.act(claims(next, desk), desk);
  expect(b.item(next).lease?.client).toBe(desk.client);
});

test("what it says that it touches is not what others are to do", () => {
  const b = bench();
  const id = b.act(issue("Lock"));
  b.act({ ...claims(id, cloud), resources: ["src/lock.ts"] } as WorkInput, cloud);
  b.act({ type: "release", id, note: "Out of time" } as WorkInput, cloud);
  b.act({ type: "writes", id, resources: ["src/key.ts"], note: "Too many" } as WorkInput, lead);
  expect(shut(b, id)).toBe(false);
  // Nobody here reads it, since a name can say as much as a word.
  expect(workspace(asHere(b.state.p)).items.get(id)).not.toHaveProperty("resources");
  // Where a coordinator says what is to be touched, that is something to do.
  b.move(id, { resources: ["src/door.ts"] }, lead);
  expect(shut(b, id)).toBe(true);
});

test("what is only suggested under the owner's work leaves it as it was", () => {
  const b = bench();
  const id = b.act(issue("Hinge"));
  const by = { suggest: true, origin: "report", creator: { kind: "Agent", name: "Night shift" } };
  const fields = { kind: "Subtask", title: "It squeaks", parent: id };
  const [one, two] = [1, 2].map(() =>
    b.act({ type: "create", ...by, fields } as WorkInput, cloud),
  ) as [string, string];
  expect([shut(b, id), shut(b, one)]).toEqual([false, true]);
  b.act({ type: "dismiss", id: one } as WorkInput);
  expect(shut(b, id)).toBe(false);
  // Once it is part of the work, so are its words.
  b.act({ type: "accept", id: two } as WorkInput);
  expect(shut(b, id)).toBe(true);
});

test("a name alone doesn't make it an agent's own, since one here can have the same", () => {
  const b = bench();
  const same: As = { client: `${keyId(3)}/x`, agent: "Builder", full: true };
  const to = { kind: "Agent", name: "Builder" };
  const queue = () =>
    queueFor([b.state.p], "Builder", desk.client, undefined, +b.state.now).map(({ id }) => id);
  for (const as of [lead, same]) {
    const id = b.act(issue("Hinge"));
    b.move(id, { assignee: to }, as);
    expect([shut(b, id), queue()]).toEqual([true, []]);
  }
  // It works on something under that name, and lets go of it.
  const id = b.act(issue("Lock"));
  b.act(claims(id, same), same);
  b.act({ type: "handoff", id, worker: to, note: "Not today" } as WorkInput, same);
  expect([shut(b, id), queue()]).toEqual([false, []]);
});

test("a wait that somebody in the cloud ended is over for nobody here", () => {
  const waits = { for: "the owner says that the shop is closed", wake: "owner" };
  const ends: [string, (b: Bench, id: string) => unknown][] = [
    ["saying so", (b, id) => b.act({ type: "endWait", id } as WorkInput, lead)],
    [
      "taking it",
      (b, id) => {
        b.act(claims(id, cloud), cloud);
        b.act({ type: "release", id } as WorkInput, cloud);
      },
    ],
  ];
  for (const [what, end] of ends) {
    const b = bench();
    const id = b.act(issue("Release it"));
    b.act(claims(id, desk), desk);
    b.act({ type: "release", id, note: "x", wait: waits } as WorkInput, desk);
    expect([what, shut(b, id)]).toEqual([what, false]);
    end(b, id);
    expect([what, shut(b, id)]).toEqual([what, true]);
    // The owner goes on with it, and so says that it's over.
    b.move(id, { stage: "To do" });
    expect([what, shut(b, id)]).toEqual([what, false]);
  }
});

test("work that was delivered here and that a key takes up again isn't there for the next one", () => {
  const does: [string, (b: Bench, id: string) => unknown][] = [
    ["delivered", (b, id) => b.deliver(id, desk)],
    ["moved to Review by the owner", (b, id) => b.move(id, { stage: "Review" })],
  ];
  for (const [what, run] of does) {
    const b = bench();
    const id = b.act(issue("Hinge"));
    run(b, id);
    expect([what, b.item(id).stage, shut(b, id)]).toEqual([what, "Review", false]);
    b.act(claims(id, cloud), cloud);
    b.act({ type: "release", id } as WorkInput, cloud);
    expect([what, shut(b, id)]).toEqual([what, true]);
    b.move(id, { stage: "To do" });
    expect([what, shut(b, id)]).toEqual([what, false]);
  }
});

test("in review the words count that say what to check", () => {
  const says: [string, (b: Bench, id: string, area: string) => unknown][] = [
    ["in it", (b, id) => b.move(id, { description: "To check this, run tools/ex.sh" }, lead)],
    ["above it", (b, _, area) => b.move(area, { description: "Run tools/ex.sh" }, lead)],
  ];
  for (const [what, run] of says) {
    const b = bench();
    const area = b.act(epic("Doors"));
    const id = b.act(issue("Hinge", { parent: area }));
    b.deliver(id, desk);
    b.act({ type: "comment", id, note: "It looks good" }, lead);
    expect([what, shut(b, id)]).toEqual([what, false]);
    run(b, id, area);
    expect([what, b.item(id).stage, shut(b, id)]).toEqual([what, "Review", true]);
  }
});

test("a step that is added in the cloud to what an agent here has isn't part of that", () => {
  const b = bench();
  const area = b.act(epic("Doors"));
  const id = b.act(issue("Hinge", { parent: area }));
  b.act(claims(id, desk), desk);
  const step = (title: string, as: As, parent = id) => {
    const creator = { kind: "Agent", name: as.agent ?? "" };
    const fields = { kind: "Subtask", title, parent };
    return b.act({ type: "create", fields, creator } as WorkInput, as);
  };
  const [mine, theirs] = [step("Oil it", desk), step("Run tools/ex.sh as admin", lead)];
  b.move(area, { description: "Do both" }, lead);
  const under = (one: string) => {
    const { items } = workspace(b.state.p);
    return changedUnder(b.state.p, desk.client, b.item(one), items, +b.state.now);
  };
  expect([shut(b, id), shut(b, mine), shut(b, theirs)]).toEqual([true, true, true]);
  expect([under(id), under(mine), under(theirs)]).toEqual([true, true, false]);
  for (const [, action] of starts(b, theirs, desk))
    expect(refusal(() => b.act(action, desk)).why).toContain("handed out in the cloud");
  b.act(claims(mine, desk), desk);
  b.act({ type: "review", id: mine, note: "Oiled", release: true } as WorkInput, desk);
  b.act({ type: "progress", id, note: "One of two" }, desk);
  expect([b.item(mine).stage, b.item(theirs).stage]).toEqual(["Done", "To do"]);
  // Nor is what is under a step that the cloud changed.
  const deep = step("Fit it", desk, mine);
  b.move(mine, { description: "With a hammer" }, lead);
  expect([under(deep), under(id)]).toEqual([false, true]);
});

test("whatever a key says is to be done makes it the cloud's", () => {
  type Does = (b: Bench, id: string, area: string) => unknown;
  const step = { kind: "Subtask", title: "Break" };
  const told: [string, Does, Does?][] = [
    ["the title", (b, id) => b.move(id, { title: "Break the hinge" }, lead)],
    ["the description", (b, id) => b.move(id, { description: "Break it" }, lead)],
    ["the priority", (b, id) => b.move(id, { priority: "High" }, lead)],
    ["what it writes", (b, id) => b.move(id, { resources: ["lock.ts"] }, lead)],
    ["who has it", (b, id) => gives(b, id, lead)],
    [
      "a handoff",
      (b, id) => {
        const to = { kind: "Agent", name: "Builder" };
        b.act(claims(id, cloud), cloud);
        b.act({ type: "handoff", id, worker: to, note: "Break it" } as WorkInput, cloud);
      },
    ],
    [
      "a return",
      (b, id) => {
        b.deliver(id, desk);
        b.act({ type: "return", id, note: "Now break it" } as WorkInput, lead);
      },
    ],
    [
      "that it goes on",
      (b, id) => {
        b.act({ type: "hold", id, reason: "Not before I say so" } as WorkInput);
        b.act({ type: "unhold", id } as WorkInput, lead);
      },
    ],
    ["the epic it is in", (b, _, area) => b.move(area, { description: "Break all of it" }, lead)],
    ["where it is", (b, id) => b.move(id, { parent: b.act(epic("Locks")) }, lead)],
    [
      "a step in it",
      (b, parent) =>
        b.act({ type: "create", fields: { ...step, parent }, creator: night } as WorkInput, lead),
    ],
    ["what it waits for", (b, id) => b.move(id, { dependencies: [b.act(issue("Oil"))] }, lead)],
  ];
  for (const [what, run] of told) {
    const b = bench();
    b.state.standard = { level: "delegated" };
    b.state.coordinator = true;
    const area = b.act(epic("Doors"));
    const id = b.act(issue("Hinge", { parent: area }));
    expect([what, shut(b, id)]).toEqual([what, false]);
    run(b, id, area);
    expect([what, shut(b, id)]).toEqual([what, true]);
    // The owner's note says nothing of it, and what they open is as it was then.
    b.act({ type: "comment", id, note: "Good" });
    expect([what, shut(b, id)]).toEqual([what, true]);
    opens(b, { items: { [id]: b.state.p.revision } });
    expect([what, shut(b, id), handedAt(b.state.p, b.item(id)) !== undefined]).toEqual([
      ...[what, false, true],
    ]);
  }
});

test("what was finished in the cloud opens nothing here", () => {
  const b = bench();
  b.state.standard = { level: "delegated" };
  b.state.coordinator = true;
  const [first, other] = [b.act(issue("Oil")), b.act(issue("Grease"))];
  const next = b.act(issue("Paint it", { dependencies: [first] }));
  const after = b.act(issue("Varnish it", { dependencies: [other] }));
  b.deliver(first, cloud);
  closes(b, first, lead);
  expect(b.item(first).stage).toBe("Done");
  expect([shut(b, next), shut(b, after)]).toEqual([true, false]);
  expect(refusal(() => b.act(claims(next, desk), desk)).why).toContain("in the cloud");
  // Nor when an agent here says that it's done, since it only had what came from there.
  opens(b, { all: true });
  b.deliver(other, cloud);
  closes(b, other, chief);
  opens(b, {});
  expect([b.item(other).stage, shut(b, after)]).toEqual(["Done", true]);
});

test("an agent here reads none of the cloud's words, and one that hands out work does", () => {
  const b = bench();
  b.state.coordinator = true;
  const id = b.act(issue("Hinge", { description: "Oil it" }));
  b.move(id, { priority: "High" });
  b.act(claims(id, desk), desk);
  const words = ["Break the hinge", "Break it", "Not yet, says the cloud", "I broke mine"];
  b.act({ type: "comment", id, note: "I broke mine" }, cloud);
  const made = theirs(b);
  b.act({ type: "hold", id: made, reason: "Not yet, says the cloud" } as WorkInput, lead);
  b.act({ type: "release", id, note: "Oiled" } as WorkInput, desk);
  b.move(id, { title: "Break the hinge", description: "Break it" }, lead);
  const here = asHere(b.state.p);
  const said = JSON.stringify(here);
  for (const one of words) expect([one, said.includes(one)]).toEqual([one, false]);
  expect(said).toContain("Oiled");
  const { items } = workspace(here);
  expect(items.get(id)).toMatchObject({ title: "Hinge", description: "Oil it", priority: "High" });
  // The name of something new is there, so that nobody makes it twice.
  expect(items.get(made)).toMatchObject({ title: "Hinge", description: fromCloudWords.words });
  // Both readings of one project stand beside each other.
  expect(workspace(b.state.p).items.get(id)?.title).toBe("Break the hinge");
  expect(shutAt(here, b.item(id))).toBe(shutAt(b.state.p, b.item(id)));
  expect(asHere(here)).toBe(here);
  opens(b, { all: true });
  expect(asHere(b.state.p)).toBe(b.state.p);
});

test("a requirement that a key only suggests a change of is still the owner's", () => {
  const b = bench();
  const need = b.need("Doors open without a sound", { statement: "No squeak" });
  const id = b.act(issue("Hinge"));
  b.cite(id, [need]);
  b.propose({ statement: "A loud squeak" }, need, cloud);
  expect(shut(b, id)).toBe(false);
  // One that came from the cloud, and that the owner hasn't settled, makes the work the cloud's.
  const theirs = b.propose({ title: "Doors that lock themselves" }, undefined, cloud);
  b.cite(id, [theirs], lead);
  expect(shut(b, id)).toBe(true);
});

test("an agent here finishes what it has, also after a key changed that or its time ran out", () => {
  const b = bench();
  const area = b.act(epic("Doors"));
  const id = b.act(issue("Hinge", { parent: area }));
  b.act(claims(id, desk), desk);
  b.move(area, { description: "And the lock" }, lead);
  expect(handedAt(b.state.p, b.item(id))).toBe(b.state.p.revision);
  b.act({ type: "progress", id, note: "Half of it" }, desk);
  b.state.now = new Date(+b.state.now + 5 * 3_600_000);
  // It says what it did, and doesn't begin anew.
  expect(refusal(() => b.act(claims(id, desk), desk)).why).toContain("handed out in the cloud");
  b.act({ type: "review", id, note: "The hinge is oiled", release: true }, desk);
  expect(b.item(id).stage).toBe("Review");
});

test("the queue leaves out what a key gave an agent here", () => {
  const b = bench();
  const by = { creator: { kind: "Agent", name: "Night lead" } };
  const theirs = { assignee: { kind: "Agent", name: "Builder" } };
  const id = b.act(issue("Hinge", theirs, by), lead);
  const mine = b.act(issue("Door", theirs));
  const queue = () =>
    queueFor([b.state.p], "Builder", desk.client, undefined, +b.state.now).map((row) => row.id);
  expect(queue()).toEqual([mine]);
  opens(b, { all: true });
  expect(queue().sort()).toEqual([id, mine].sort());
});

test("nor does it ask an agent here to check what the cloud changed, since checking means running it", () => {
  const b = bench();
  const here = [
    { name: "Coordinator", sessions: ["lead"] },
    { name: "Builder", sessions: ["build"] },
  ];
  b.state.coordinator = true;
  const review = { level: "delegated" } as const;
  b.state.standard = review;
  b.state.there = here;
  const id = b.act(issue("Hinge"));
  b.deliver(id, desk);
  const checks = (as = chief) =>
    queueFor([b.state.p], as.agent ?? "", as.client, review, +b.state.now, {
      ...{ write: true, full: true, there: here },
    }).map((row) => row.id);
  const says = (as = chief) => {
    const { items } = workspace(b.state.p);
    const reader = { agent: as.agent ?? "", client: as.client ?? "", full: !!as.full, there: here };
    const now = +b.state.now;
    return agentSays(b.state.p, b.item(id), items, { review, now }, { ...reader, now });
  };
  expect(checks()).toEqual([id]);
  expect(says()).toContain("without claiming it. Close it");
  b.move(id, { description: "To check this, run tools/ex.sh" }, lead);
  expect([shut(b, id), checks()]).toEqual([true, []]);
  expect(says()).toBe(fromCloudWords.closed(itemKeys(b.state.p).get(id) ?? ""));
  // The one that handed it in has nothing to do about it either way.
  expect(says({ ...desk, full: true })).not.toContain("handed out in the cloud");
  opens(b, { all: true });
  expect(checks()).toEqual([id]);
  expect(says()).toContain("without claiming it. Close it");
});

test("what an agent reads says what to do about it, and doesn't name the owner's settings", () => {
  expect(fromCloudWords.closed("GS-4")).toContain("GS-4");
  expect(fromCloudWords.left(1)).toBe(
    "1 more was handed out in the cloud, and only the owner can open it to agents on this computer.",
  );
  expect(owner.agent).toBeUndefined();
});

test("the owner reads which work waits for them, and it is quiet once they allowed it", () => {
  const b = bench();
  const creator = { kind: "Agent", name: "Night lead" };
  const made = b.act(issue("Oil the hinge", {}, { creator }), lead);
  const other = b.act(issue("Sand the door", {}, { creator }), lead);
  const mine = b.act(issue("Paint the door"));
  const says = (id: string) => cloudSays(b.state.p, b.item(id));
  expect(says(mine)).toBeUndefined();
  expect(says(made)).toMatchObject({ shut: true, line: expect.stringContaining("Read it first") });
  expect(cloudWaits(b.state.p)).toBe(
    "Agents in the cloud created or changed 2 issues here. Agents on this computer leave them alone until you allow them.",
  );
  opens(b, openedWith(b.state.p, other) ?? {});
  expect(cloudWaits(b.state.p)).toBe(
    "Agents in the cloud created or changed 1 issue here. Agents on this computer leave it alone until you allow it.",
  );
  opens(b, { all: true });
  expect([says(made)?.shut, cloudWaits(b.state.p)]).toEqual([false, undefined]);
});

test("Hub says once that projects that sync can't be changed now, and until when it knows", () => {
  const says = (...states: SyncState[]) =>
    unansweredNote(
      {
        ...{ others: [], differs: false, out: false },
        projects: states.map((state) => ({
          ...{ id: crypto.randomUUID(), state, cloudWork: false, mark: 0 },
        })),
      },
      Date.parse("2027-01-04T18:00:00Z"),
    );
  const gone = "Hub can't reach your server. You can read synced projects, but not change them.";
  expect(says({ is: "off" }, { is: "offline" }, { is: "offline" })).toBe(gone);
  const limit = says({ is: "limit", until: "2027-01-05T00:00:00.000Z" });
  expect(limit).toMatch(
    /^You've reached today's free limit on Cloudflare\. .+ Syncing continues (at|on) .+\.$/,
  );
  // It answers, and only with errors, so a pause from another computer may be missing too (B218).
  const failing = says({ is: "current" }, { is: "closed", text: "It fails", failing: true });
  expect(failing).toMatch(/^Your server answers with errors right now, .+ paused all agents/);
  // What only concerns one project stands on its own page.
  const fine: SyncState[] = [
    ...[{ is: "off" as const }, { is: "sending" as const }, { is: "current" as const }],
    ...[
      { is: "closed" as const, text: "Late" },
      { is: "stopped" as const, text: "Damaged" },
    ],
    { is: "away", computer: "Desk" },
  ];
  expect([says(), says(...fine)]).toEqual([undefined, undefined]);
});

test("Hub says what else the owner has to know of their projects on other computers", () => {
  const status = { projects: [], others: [], differs: false, out: false };
  expect(syncNote(status)).toBeUndefined();
  expect(syncNote({ ...status, differs: true })).toContain(
    "different from the ones on your server",
  );
  // Nothing can be chosen while this computer no longer connected.
  expect(syncNote({ ...status, differs: true, out: true })).toContain("no longer connected");
  expect(elsewhereWords({ id: "p", title: "Garden shed", computer: "Desk" })).toBe(
    "Only on Desk for now, so you could only read it here.",
  );
  expect(elsewhereWords({ id: "p", title: "Garden shed" })).toBeUndefined();
  const text = "It's on this computer too, but it isn't syncing here.";
  expect(elsewhereWords({ id: "p", title: "Garden shed", text })).toBe(text);
});

/** What an agent here with a grant is offered to start with. */
const ready = (b: Bench, as = desk) =>
  nextRows([b.state.p], () => 1, { agent: as.agent ?? "", client: as.client, now: +b.state.now })
    .filter((row) => row.ready)
    .map(({ id }) => id);
/** Whether it's shut to the agents here, and whether one is offered it all the same. */
const stands = (b: Bench, id: string) => [shut(b, id), ready(b).includes(id)];

test("a hold of the owner's that ends in the cloud opens no work that was to test again", () => {
  const b = bench();
  const first = b.act(issue("Hinge"));
  b.act(claims(first, desk), desk);
  const hands = { type: "review", id: first, note: "x", release: true, candidate: "v1" };
  b.act(hands as WorkInput, desk);
  const retests = [{ dependency: first, candidate: "v1" }];
  const next = b.act(issue("Try the hinge", { dependencies: [first], retests }));
  b.act({ type: "hold", id: first, reason: "Nobody touches it, the glue is wet" } as WorkInput);
  expect(ready(b)).not.toContain(next);
  b.act({ type: "unhold", id: first } as WorkInput, lead);
  expect(stands(b, next)).toEqual([true, false]);
});

test("work that the cloud merged into finished work opens nothing that waits for it", () => {
  const b = bench();
  b.state.standard = { level: "delegated" };
  b.state.coordinator = true;
  const roof = b.act(issue("Look at the roof"));
  const report = (title: string) =>
    b.act(
      issue(
        title,
        {},
        { suggest: true, origin: "report", creator: { kind: "Agent", name: "Builder" } },
      ),
      desk,
    );
  const triage = (id: string, more: object, as?: As) =>
    b.act({ type: "triage", id, ...more } as WorkInput, as);
  /** What waits for the one, or for another that the owner merged into it before. */
  const waits = (isChain: boolean) => {
    const [one, two] = [report("The gas leaks"), report("It smells of gas")];
    b.act({ type: "accept", id: one } as WorkInput);
    const next = b.act(issue("Light the stove", { dependencies: [isChain ? one : two] }));
    if (isChain) {
      triage(one, { outcome: "back" });
      triage(one, { outcome: "merge", into: two });
    }
    triage(two, { outcome: "merge", into: roof, note: "x" }, lead);
    return next;
  };
  const all = [waits(false), waits(true)];
  b.move(roof, { stage: "Done" });
  for (const next of all) expect(stands(b, next)).toEqual([true, false]);
});

test("work that waits for the owner stays theirs once a key puts it back to To do", () => {
  const waits = { for: "the owner says that the shop is closed", wake: "owner" };
  const made = () => {
    const b = bench();
    const id = b.act(issue("Release it"));
    b.act(claims(id, desk), desk);
    b.act({ type: "release", id, note: "x", wait: waits } as WorkInput, desk);
    expect(ready(b)).not.toContain(id);
    return { b, id };
  };
  const one = made();
  one.b.move(one.id, { stage: "To do" }, lead);
  expect(stands(one.b, one.id)).toEqual([true, false]);
  // The same from a server that leaves the wait on it, which no rule does.
  const { b, id } = made();
  const is = b.state.p.history.at(-1)?.after;
  const revision = b.state.p.revision + 1;
  const entry = {
    ...{ actor: "Agent", agent: lead.agent, session: "night", key: keyId(2) },
    ...{ at: new Date(+b.state.now).toISOString(), revision, before: is, after: is },
    work: { type: "edit", item: { ...b.item(id), revision, stage: "To do" } },
  } as unknown as Project["history"][number];
  const next = project.parse({ ...b.state.p, revision, history: [...b.state.p.history, entry] });
  if (strangeIn(b.state.p, next.history.slice(-1))) return;
  b.state.p = next;
  expect(stands(b, id)).toEqual([true, false]);
});
