import { expect, test } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import { fieldsOf, queueFor } from "../packages/core/control";
import { fromCloudWords, handedAt, shutHere } from "../packages/core/fromCloud";
import { nextRows } from "../packages/core/next";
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
const shut = (b: Bench, id: string) => shutHere(b.state.p, b.item(id), workspace(b.state.p).items);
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
  opens(b, { items: { [area]: b.state.p.revision } });
  expect([shut(b, one), shut(b, two)]).toEqual([false, false]);
  const three = b.act(issue("Window", { parent: area }, by), lead);
  expect([shut(b, one), shut(b, two), shut(b, three)]).toEqual([false, false, true]);
});

test("what the owner gives out counts as theirs, and what they only say about it doesn't", () => {
  const b = bench();
  const made = () =>
    b.act(issue("Hinge", {}, { creator: { kind: "Agent", name: "Night lead" } }), lead);
  const does: [string, (id: string) => unknown, boolean][] = [
    ["edit", (id) => b.move(id, { title: "Oil the hinge" }), false],
    ["assign", (id) => gives(b, id), false],
    ["comment", (id) => b.act({ type: "comment", id, note: "Nice" }), true],
    ["hold", (id) => b.act({ type: "hold", id, reason: "Wait" } as WorkInput), true],
    ["order", (id) => b.act({ type: "order", ids: [id] }), true],
    // An agent here can't open it for itself or for another one.
    ["an agent's edit", (id) => b.move(id, { title: "Oil it" }, chief), true],
  ];
  for (const [what, run, then] of does) {
    const id = made();
    run(id);
    expect([what, shut(b, id)]).toEqual([what, then]);
  }
  // And what they take back again gave nothing out.
  const id = made();
  b.move(id, { title: "Oil the hinge" });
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
  b.deliver(id, cloud);
  expect(shut(b, id)).toBe(false);
  // Nor is what is finished new work for anybody, and the agent here goes on with what is next.
  b.act({ type: "close", id });
  const next = b.act(issue("Paint it", { dependencies: [id] }));
  b.act(claims(next, desk), desk);
  expect(b.item(next).lease?.client).toBe(desk.client);
});

test("whatever a key says is to be done makes it the cloud's again", () => {
  const told: [string, (b: Bench, id: string, area: string) => unknown][] = [
    ["the title", (b, id) => b.move(id, { title: "Break the hinge" }, lead)],
    ["the description", (b, id) => b.move(id, { description: "Break it" }, lead)],
    ["the priority", (b, id) => b.move(id, { priority: "High" }, lead)],
    ["who has it", (b, id) => gives(b, id, lead)],
    [
      "a handoff",
      (b, id) => {
        b.act(claims(id, cloud), cloud);
        b.act(
          { type: "handoff", id, worker: { kind: "Agent", name: "Builder" }, note: "Break it" },
          cloud,
        );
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
    [
      "a step in it",
      (b, id) =>
        b.act(
          {
            type: "create",
            fields: { kind: "Subtask", title: "Break", parent: id },
            creator: { kind: "Agent", name: "Night lead" },
          } as WorkInput,
          lead,
        ),
    ],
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
    // The owner gives it out as it is now.
    b.act({ type: "edit", id, fields: fieldsOf(b.item(id)) });
    expect([what, shut(b, id)]).toEqual([what, false]);
  }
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

test("what an agent reads says what to do about it, and doesn't name the owner's settings", () => {
  expect(fromCloudWords.closed("GS-4")).toContain("GS-4");
  expect(fromCloudWords.left(1)).toBe(
    "1 more was handed out in the cloud, and only the owner can open it to agents on this computer.",
  );
  expect(owner.agent).toBeUndefined();
});
