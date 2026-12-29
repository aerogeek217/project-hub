import { expect, test } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import { computerBox, computerMark, markAction } from "../packages/core/computerMark";
import { computerWords } from "../packages/core/computerOnly";
import { fieldsOf } from "../packages/core/control";
import { narrowed } from "../packages/core/listing";
import { openOn } from "../packages/core/requests";
import { epic, session } from "./fixtures/led";
import { type As, bench, builder, issue, owner, refusal } from "./fixtures/requirements";

/*
 * Work that is only for the owner's computer (B191, PH-123, ADR 0097): who can start on it, who
 * marks it and who takes the mark off. Made-up projects, in memory only. What agents read of it is
 * in computer-only-tools.test.ts, and the way through the server in server/computer-only.test.ts.
 */

type Bench = ReturnType<typeof bench>;
/** An agent with a key, and another one with full access. */
/** A made-up ID of a key. */
const keyId = (n: number) => `key-00000000-0000-4000-8000-00000000000${n}`;
const cloud: As = { client: `${keyId(1)}/night`, agent: "Night shift" };
const lead: As = { client: `${keyId(2)}/lead`, agent: "Night lead", full: true };
/** The same two on the owner's computer. */
const desk: As = { client: "g/build", agent: "Builder" };
const chief: As = { client: "c/lead", agent: "Coordinator", full: true };
const only = { computerOnly: true };
const why = (run: () => unknown) => refusal(run).why;
/** The titles of what `list` shows for `who`. */
const listed = (b: Bench, who: string) => {
  const here = {
    ...{ me: "Coordinator", now: b.state.now, stages: [], whole: false },
    ...{ ready: () => new Set<string>(), find: () => undefined },
  };
  const found = narrowed(b.state.p, { who }, here);
  return "rows" in found ? found.rows.map(({ item }) => item.title) : [found.why];
};

/** Everything that begins or reports work, by whoever does it. */
const starts = (b: Bench, id: string): [string, (as: As) => WorkInput][] => {
  const fields = fieldsOf(b.item(id));
  return [
    ["claim", ({ agent = "" }) => ({ type: "claim", id, worker: { ...builder, name: agent } })],
    ["progress", () => ({ type: "progress", id, note: "Half of it" })],
    ["review", () => ({ type: "review", id, note: "Ready", release: true })],
    ["edit into work", () => ({ type: "edit", id, fields: { ...fields, stage: "Doing" } })],
    ["edit into review", () => ({ type: "edit", id, fields: { ...fields, stage: "Review" } })],
  ] as [string, (as: As) => WorkInput][];
};

test("an agent in the cloud starts on none of it in any way, and one on the computer on all of it", () => {
  const b = bench();
  const area = b.act(epic("Sound"));
  const marked = b.act(issue("Tune it by ear", { ...only, parent: area }));
  const step = b.act({ type: "create", fields: { kind: "Subtask", title: "Low", parent: marked } });
  const free = b.act(issue("Write the manual", { parent: area }));
  for (const id of [marked, step])
    for (const [what, action] of starts(b, id))
      for (const as of [cloud, lead]) {
        const said = refusal(() => b.act(action(as), as));
        expect([what, said.reason, said.why], id).toEqual([
          ...[what, "forbidden"],
          expect.stringContaining("is only for agents on the owner's computer"),
        ]);
      }
  // The other issue of the same epic is for everyone.
  b.act({ type: "claim", id: free, worker: { ...builder, name: "Night shift" } }, cloud);
  expect(b.item(free).lease?.client).toBe(cloud.client);
  b.deliver(marked, desk);
  expect(b.item(marked).stage).toBe("Review");
});

test("what is new and marked can't be begun in the cloud with the same write", () => {
  const b = bench();
  const marked = b.act(issue("Tune it by ear", only));
  const begun = (more: object) => why(() => b.act(issue("Low", { stage: "Doing", ...more }), lead));
  expect(begun(only)).toContain("only for agents on the owner's computer");
  expect(begun({ kind: "Subtask", parent: marked })).toContain("only for agents on the owner's");
  // To plan it for the computer is what it may.
  const planned = b.act(issue("High", { stage: "To do", ...only }), lead);
  expect(b.item(planned)).toMatchObject({ computerOnly: true, stage: "To do" });
});

test("the mark counts for everything below, however deep, also for issues under the issue", () => {
  const b = bench();
  const marked = b.act(issue("Tune it by ear", only));
  const under = b.act(issue("Tune the low end", { parent: marked }));
  const step = b.act({ type: "create", fields: { kind: "Subtask", title: "Bass", parent: under } });
  for (const id of [under, step])
    for (const [what, action] of starts(b, id))
      expect([what, why(() => b.act(action(cloud), cloud))]).toEqual([
        what,
        expect.stringContaining("is only for agents on the owner's computer"),
      ]);
  const area = b.act(epic("Sound"));
  expect(why(() => b.move(step, { parent: area }, lead))).toBe(computerWords.off);
  expect(computerMark(b.state.p, b.item(step), { cloud: true, now: +b.state.now })).toEqual({
    ...{ on: true, line: computerBox.above("PS-1"), fixed: true },
  });
  b.deliver(step, desk);
});

test("who has a part from before the mark also finishes the steps of that part", () => {
  const b = bench();
  const id = b.act(issue("Tune it by ear"));
  const part = b.act({ type: "create", fields: { kind: "Subtask", title: "Low", parent: id } });
  const beside = b.act({ type: "create", fields: { kind: "Subtask", title: "High", parent: id } });
  const claims = (one: string): WorkInput => ({
    ...{ type: "claim", id: one, worker: { ...builder, name: "Night shift" } },
  });
  b.act(claims(part), cloud);
  const step = (title: string) =>
    b.act({ type: "create", fields: { kind: "Subtask", title, parent: part } }, cloud);
  const [one, two] = [step("Bass"), step("Sub")];
  b.move(id, only);
  b.act({ type: "review", id: one, note: "Done" }, cloud);
  b.act(claims(two), cloud);
  b.act({ type: "review", id: two, note: "Done", release: true }, cloud);
  // What it doesn't have isn't open to it because of that, nor is its part to somebody else.
  expect(why(() => b.act(claims(beside), cloud))).toContain("only for agents on the owner's");
  const other: As = { client: `${keyId(3)}/late`, agent: "Late shift" };
  expect(why(() => b.act({ type: "progress", id: part, note: "Me too" }, other))).toContain(
    "only for agents on the owner's",
  );
  b.act({ type: "review", id: part, note: "All of it", release: true }, cloud);
  expect(b.item(part).stage).toBe("Review");
});

test("who runs out of time on its part can still say what it did, and not begin anew", () => {
  const b = bench();
  const id = b.act(issue("Tune it by ear"));
  const part = b.act({ type: "create", fields: { kind: "Subtask", title: "Low", parent: id } });
  const work = { objective: "Tune it", verification: "By ear", minutes: 60 };
  const terms = { session: b.act(session([id])), ...work };
  const to = { kind: "Agent", name: "Night shift" };
  b.act({ type: "assign", id: part, to, was: null, terms } as WorkInput);
  b.act({ type: "claim", id: part, worker: { ...builder, name: "Night shift" } }, cloud);
  b.move(id, only, chief);
  b.state.now = new Date(+b.state.now + 130 * 60_000);
  b.act({ type: "progress", id: part, note: "Half of it" }, cloud);
  const again = { type: "claim", id: part, worker: { ...builder, name: "Night shift" } } as const;
  expect(why(() => b.act(again, cloud))).toContain("only for agents on the owner's");
});

test("a coordinator in the cloud can't end marked work by naming a status either", () => {
  const b = bench();
  b.act({ type: "level", level: "delegated" });
  b.state.coordinator = true;
  const id = b.act(issue("Tune it by ear", only));
  b.act({ type: "claim", id, worker: builder }, desk);
  const step = b.act(
    { type: "create", fields: { kind: "Subtask", title: "Low", parent: id } },
    desk,
  );
  b.act({ type: "release", id, note: "Later" }, desk);
  const says = "only for agents on the owner's computer";
  expect(why(() => b.move(step, { stage: "Done" }, lead))).toContain(says);
  const done = { kind: "Subtask", title: "High", parent: id, stage: "Done" };
  expect(why(() => b.act({ type: "create", fields: done } as WorkInput, lead))).toContain(says);
  b.move(step, { stage: "Done" }, chief);
  expect(b.item(step).stage).toBe("Done");
});

test("whoever has a part of it in the cloud finishes that, and then it's closed to them as well", () => {
  const b = bench();
  const id = b.act(issue("Tune it by ear"));
  const step = b.act({ type: "create", fields: { kind: "Subtask", title: "Low", parent: id } });
  const other = b.act({ type: "create", fields: { kind: "Subtask", title: "High", parent: id } });
  for (const one of [step, other])
    b.act({ type: "claim", id: one, worker: { ...builder, name: "Night shift" } }, cloud);
  // Nobody holds the issue above, so it can be marked while they work on its parts.
  b.move(id, only);
  b.act({ type: "progress", id: step, note: "Half of it" }, cloud);
  b.act({ type: "review", id: step, note: "Ready", release: true }, cloud);
  expect(b.item(step).stage).toBe("Review");
  b.act({ type: "release", id: other, note: "It needs a real synth" }, cloud);
  const again = { type: "claim", id: other, worker: { ...builder, name: "Night shift" } } as const;
  expect(why(() => b.act(again, cloud))).toContain("is only for agents on the owner's computer");
});

test("the coordinator in the cloud sets the mark and never takes it off, also not by moving the work", () => {
  const b = bench();
  const area = b.act(epic("Sound"));
  const id = b.act(issue("Tune it by ear", { parent: area }));
  const [parent, other] = [b.act(issue("Pitch", only)), b.act(issue("Manual"))];
  const step = b.act({ type: "create", fields: { kind: "Subtask", title: "Low", parent } });
  b.move(id, only, lead);
  expect(b.item(id).computerOnly).toBe(true);
  const off = { computerOnly: false };
  expect(why(() => b.move(id, off, lead))).toBe(computerWords.off);
  // Under the marked issue it counts as marked, and out of there it wouldn't.
  expect(why(() => b.move(step, { parent: other }, lead))).toBe(computerWords.off);
  b.move(step, { parent: other, ...only }, lead);
  expect(b.item(step)).toMatchObject({ parent: other, computerOnly: true });
  // An edit that says nothing about it keeps it. On the computer, and for the owner, it comes off.
  b.move(id, { title: "Tune it by hand" }, lead);
  expect(b.item(id).computerOnly).toBe(true);
  b.move(id, off, chief);
  expect(b.item(id)).not.toHaveProperty("computerOnly");
  b.move(step, off, owner);
  expect(b.item(step)).not.toHaveProperty("computerOnly");
});

test("only an issue or a subtask is marked, and none of an agent's steps", () => {
  const b = bench();
  for (const as of [owner, lead, chief])
    expect(
      refusal(() =>
        b.act(
          { ...epic("Sound"), fields: { kind: "Epic", title: "Sound", ...only } } as WorkInput,
          as,
        ),
      ),
    ).toMatchObject({ reason: "invalid", why: computerWords.kind });
  const id = b.act(issue("Tune it by ear"));
  b.act({ type: "claim", id, worker: builder }, desk);
  const step = b.act(
    { type: "create", fields: { kind: "Subtask", title: "Low", parent: id } },
    desk,
  );
  b.act({ type: "release", id, note: "Later" }, desk);
  expect(refusal(() => b.move(step, only, chief))).toMatchObject({
    ...{ reason: "invalid", why: computerWords.step },
  });
  // Nor one that is made with the mark, or put under an issue with it.
  const made = { kind: "Subtask", title: "High", parent: id, ...only };
  for (const as of [desk, lead])
    expect(why(() => b.act({ type: "create", fields: made } as WorkInput, as))).toBe(
      computerWords.step,
    );
  const parent = b.act(epic("Sound"));
  const beside = { kind: "Subtask", title: "Mid", parent, ...only };
  const own = b.act({ type: "create", fields: beside } as WorkInput, chief);
  // One that has it already keeps it when the owner puts it under an issue, and they take it off.
  b.move(own, { parent: id });
  expect(b.item(own)).toMatchObject({ parent: id, computerOnly: true });
  const box = computerMark(b.state.p, b.item(own), { cloud: true, now: +b.state.now });
  expect(box).toEqual({ on: true, line: computerBox.on, fixed: false });
  b.act(markAction(b.item(own), false));
  expect(b.item(own)).not.toHaveProperty("computerOnly");
  expect(why(() => b.act(markAction(b.item(own), true)))).toBe(computerWords.step);
});

test("an idea that the owner makes an epic of loses the mark", () => {
  const b = bench();
  const idea = b.act({ ...issue("A new sound"), suggest: true, origin: "idea" } as WorkInput, desk);
  b.move(idea, only);
  b.act({ type: "triage", id: idea, outcome: "accept", kind: "Epic", note: "Big" } as WorkInput);
  expect(b.item(idea)).toMatchObject({ kind: "Epic", suggestion: "accepted" });
  expect(b.item(idea)).not.toHaveProperty("computerOnly");
});

test("it isn't merged in the cloud into what is open to the cloud", () => {
  const b = bench();
  b.act({ type: "level", level: "delegated" });
  b.state.coordinator = true;
  const [free, marked] = [b.act(issue("Write the manual")), b.act(issue("Tune it", only))];
  const report = () => {
    const more = { suggest: true, origin: "report" };
    const id = b.act({ ...issue("It hums"), ...more } as WorkInput, desk);
    b.move(id, only, chief);
    return id;
  };
  const merge = (id: string, into: string, as: As) =>
    b.act({ type: "triage", id, outcome: "merge", into, note: "The same" } as WorkInput, as);
  const [one, two, three] = [report(), report(), report()];
  expect(why(() => merge(one, free, lead))).toBe(computerWords.into("PS-3", "PS-1"));
  merge(one, marked, lead);
  merge(two, free, chief);
  b.move(free, only, lead);
  merge(three, free, lead);
  for (const id of [one, two, three]) expect(b.item(id).suggestion).toBe("dismissed");
});

test("it isn't given to an agent that Hub only knows from the cloud", () => {
  const b = bench();
  b.state.there = [
    { name: "Night shift", sessions: [], key: keyId(1) },
    { name: "Builder", sessions: [] },
    { name: "Both", sessions: [], key: keyId(3) },
    { name: "Both", sessions: [] },
  ];
  const id = b.act(issue("Tune it by ear", only));
  const agent = (name: string) => ({ kind: "Agent", name }) as const;
  const to = (name: string) => () => b.move(id, { assignee: agent(name) }, chief);
  expect(why(to("Night shift"))).toBe(computerWords.to("Night shift"));
  for (const name of ["Builder", "Both", "Somebody new"]) to(name)();
  // The same with an hour for it, and when it's handed on.
  const evening = b.act(session([id]));
  const terms = { session: evening, objective: "Tune it", verification: "By ear", minutes: 60 };
  const timed = { type: "assign", id, to: agent("Night shift"), was: null, terms } as WorkInput;
  expect(why(() => b.act(timed, chief))).toBe(computerWords.to("Night shift"));
  b.act({ type: "claim", id, worker: builder }, desk);
  const on = { type: "handoff", id, worker: agent("Night shift"), note: "Yours" } as WorkInput;
  expect(why(() => b.act(on, desk))).toBe(computerWords.to("Night shift"));
  // What an agent in the cloud has been given is marked once it's given to nobody or someone else.
  const other = b.act(issue("Write the manual", { assignee: agent("Night shift") }), chief);
  expect(why(() => b.move(other, only, chief))).toBe(computerWords.given("PS-2", "Night shift"));
  b.move(other, { ...only, assignee: null }, chief);
  expect(b.item(other).computerOnly).toBe(true);
  // Nor does it take it itself, or get it because a person has the same name.
  b.state.there = [...b.state.there, { name: "Night lead", sessions: [], key: keyId(2) }];
  const mine = { assignee: agent("Night lead") };
  expect(why(() => b.move(other, mine, lead))).toBe(computerWords.to("Night lead"));
  expect(why(() => b.move(other, { ...only, ...mine }, lead))).toBe(computerWords.to("Night lead"));
  b.move(other, { assignee: { kind: "Human", name: "Night shift" } });
  expect(why(() => b.move(other, { assignee: agent("Night shift") }, chief))).toBe(
    computerWords.to("Night shift"),
  );
});

test("it isn't marked above what an agent in the cloud was given, unless that has begun", () => {
  const b = bench();
  b.state.there = [{ name: "Night shift", sessions: [], key: keyId(1) }];
  const assignee = { kind: "Agent", name: "Night shift" };
  const id = b.act(issue("Tune it by ear"));
  const part = b.act({
    ...{ type: "create", fields: { kind: "Subtask", title: "Low", parent: id, assignee } },
  } as WorkInput);
  for (const as of [chief, lead])
    expect(why(() => b.move(id, only, as))).toBe(computerWords.given("PS-2", "Night shift"));
  // The same when it's put under what is marked.
  const marked = b.act(issue("Record it", only));
  expect(why(() => b.move(part, { parent: marked }, chief))).toBe(computerWords.to("Night shift"));
  b.act({ type: "claim", id: part, worker: { ...builder, name: "Night shift" } }, cloud);
  b.move(id, only, chief);
  b.act({ type: "review", id: part, note: "Ready", release: true }, cloud);
  expect(b.item(part).stage).toBe("Review");
});

test("nobody in the cloud puts marked work under what an agent there has", () => {
  const b = bench();
  b.state.coordinator = true;
  const sub = (title: string, parent: string) =>
    b.act({ type: "create", fields: { kind: "Subtask", title, parent } });
  const claim = (id: string, as: As) =>
    b.act({ type: "claim", id, worker: { ...builder, name: as.agent ?? "" } }, as);
  const [marked, free] = [b.act(issue("Tune it", only)), b.act(issue("Write the manual"))];
  const [low, high] = [sub("Low", marked), sub("High", marked)];
  const under = b.act(issue("Record it", { parent: marked }));
  // What it has itself first, and then what another agent in the cloud has.
  claim(free, lead);
  b.move(free, { parent: marked }, lead);
  for (const id of [low, under])
    expect(why(() => b.move(id, { parent: free }, lead))).toContain("is open to it");
  const other = b.act(issue("Play it"));
  const part = sub("Loud", other);
  claim(part, cloud);
  b.move(other, only, lead);
  const change = { field: "parent" as const, from: marked, to: part };
  const groom = { type: "groom", id: low, change, note: "Part of it" } as WorkInput;
  expect(why(() => b.act(groom, lead))).toBe(computerWords.part("PS-3", "PS-7"));
  for (const as of [lead, cloud]) expect(why(() => claim(low, as))).toContain("is only for agents");
  // What has the mark itself stays closed there, and on the computer they may.
  b.move(high, only);
  b.move(high, { parent: part }, lead);
  expect(why(() => claim(high, cloud))).toContain("is only for agents");
  b.act(groom, chief);
  claim(low, cloud);
});

test("marked work that an agent in the cloud let go of, or that comes back, is free", () => {
  const night = { kind: "Agent" as const, name: "Night shift" };
  const free = (b: Bench) => listed(b, "nobody").filter((title) => title === "Low");
  const has = (b: Bench, id: string) => [b.item(id).assignee, b.item(id).worker?.name];
  const start = (level?: "delegated") => {
    const b = bench();
    b.state.there = [
      { name: "Night shift", sessions: [], key: keyId(1) },
      { name: "Builder", sessions: [] },
    ];
    b.state.coordinator = true;
    if (level) b.act({ type: "level", level });
    const id = b.act(issue("Tune it by ear"));
    const fields = { kind: "Subtask", title: "Low", parent: id, assignee: night };
    const part = b.act({ type: "create", fields } as WorkInput);
    b.act({ type: "claim", id: part, worker: night }, cloud);
    return { b, id, part };
  };
  // It lets go of it.
  const one = start();
  one.b.move(one.id, only, chief);
  one.b.act({ type: "release", id: one.part, note: "It needs a Mac" }, cloud);
  expect([has(one.b, one.part), free(one.b)]).toEqual([[null, "Night shift"], ["Low"]]);
  // A reviewer sends it back, or the owner reopens it.
  for (const how of ["return", "reopen"]) {
    const { b, id, part } = start("delegated");
    b.act({ type: "review", id: part, note: "Ready", release: true }, cloud);
    if (how === "reopen") b.move(part, { stage: "Done" });
    b.move(id, only, chief);
    if (how === "reopen") b.move(part, { stage: "Doing" });
    else {
      const request = openOn(b.state.p, part)[0]?.id;
      b.act({ type: "return", id: part, request, note: "It hums" } as WorkInput, chief);
    }
    expect([how, has(b, part), free(b)]).toEqual([how, [null, undefined], ["Low"]]);
    b.act({ type: "claim", id: part, worker: builder }, desk);
  }
  // It gives it to its own name, or somebody puts it back to To do, by hand or in its name.
  for (const how of ["to itself", "to do", "to do, and still its", "to do by the owner"]) {
    const { b, id, part } = start();
    b.move(id, only, chief);
    if (how === "to itself")
      b.act({ type: "handoff", id: part, worker: night, note: "For later" }, cloud);
    else {
      const also = how === "to do, and still its" ? { worker: night } : {};
      // Not before its claim ran out.
      if (how.endsWith("owner")) b.state.now = new Date(+b.state.now + 3 * 3_600_000);
      b.move(part, { stage: "To do", ...also }, how.endsWith("owner") ? undefined : cloud);
    }
    expect([how, has(b, part)[0], free(b)]).toEqual([how, null, ["Low"]]);
    b.act({ type: "claim", id: part, worker: builder }, desk);
    expect(b.item(part).lease?.client).toBe(desk.client);
  }
  // Somebody else that it gives it to has it.
  const five = start();
  five.b.move(five.id, only, chief);
  const to = { kind: "Agent" as const, name: "Builder" };
  five.b.act({ type: "handoff", id: five.part, worker: to, note: "It needs a Mac" }, cloud);
  expect(has(five.b, five.part)[1]).toBe("Builder");
  // Its claim runs out. It stays assigned as with any other work, and yet anybody may have it.
  const three = start();
  three.b.move(three.id, only, chief);
  expect(free(three.b)).toEqual([]);
  three.b.state.now = new Date(+three.b.state.now + 3 * 3_600_000);
  expect([has(three.b, three.part)[0], free(three.b)]).toEqual([night, ["Low"]]);
  const terms = {
    ...{ session: three.b.act(session([three.id])), objective: "Tune it" },
    ...{ verification: "By ear", minutes: 60 },
  };
  const again = { type: "assign", id: three.part, to: night, was: null, terms } as WorkInput;
  expect(why(() => three.b.act(again, chief))).toBe(computerWords.to("Night shift"));
  // Without the mark nothing of this happens.
  const four = start();
  four.b.act({ type: "release", id: four.part, note: "Later" }, cloud);
  expect([has(four.b, four.part)[0], free(four.b)]).toEqual([night, []]);
});

test("whoever had a part hands in what it did, also after its claim ran out and others wrote", () => {
  for (const between of ["nothing", "progress", "comment", "edit"]) {
    const b = bench();
    const id = b.act(issue("Tune it by ear"));
    const part = b.act({ type: "create", fields: { kind: "Subtask", title: "Low", parent: id } });
    const worker = { ...builder, name: "Night shift" };
    b.act({ type: "claim", id: part, worker }, cloud);
    b.move(id, only, chief);
    b.state.now = new Date(+b.state.now + 3 * 3_600_000);
    if (between === "progress") b.act({ type: "progress", id: part, note: "Half" }, cloud);
    if (between === "comment") b.act({ type: "comment", id: part, note: "How far?" });
    if (between === "edit") b.move(part, { title: "The low ones" }, chief);
    // It says what it did, and doesn't have it again by that.
    if (between === "progress") expect(b.item(part)).toMatchObject({ stage: "Doing", lease: null });
    expect(why(() => b.act({ type: "claim", id: part, worker }, cloud))).toContain(
      "is only for agents",
    );
    const wait = { for: "the long test", minutes: 60 };
    const waits = { type: "progress", id: part, note: "It runs", wait } as WorkInput;
    expect(why(() => b.act(waits, cloud))).toContain("is only for agents");
    // Nor does it have it when it doesn't say that it lets go.
    b.act({ type: "review", id: part, note: "Ready", release: between !== "nothing" }, cloud);
    const { stage, lease } = b.item(part);
    expect([between, stage, !!lease && Date.parse(lease.until) > +b.state.now]).toEqual([
      ...[between, "Review", false],
    ]);
  }
});

test("what was dropped is in nobody's way when the work above it is marked", () => {
  const b = bench();
  b.state.there = [{ name: "Night shift", sessions: [], key: keyId(1) }];
  const assignee = { kind: "Agent", name: "Night shift" };
  const id = b.act(issue("Tune it by ear"));
  const fields = { kind: "Subtask", title: "Low", parent: id, assignee };
  const part = b.act({ type: "create", fields } as WorkInput);
  b.act({ type: "dismiss", id: part });
  b.move(id, only, chief);
  expect(b.item(id).computerOnly).toBe(true);
});

test("no refusal tells an agent in the cloud to claim marked work", () => {
  for (const level of ["hands-on", "delegated"] as const) {
    const b = bench();
    b.act({ type: "level", level });
    const id = b.act(issue("Tune it by ear", only));
    const night = { ...builder, name: "Night lead" };
    const by = (stage: string) => ({
      type: "edit",
      id,
      fields: { ...fieldsOf(b.item(id)), stage },
    });
    for (const action of [
      { type: "release", id, note: "Later" },
      { type: "handoff", id, worker: builder, note: "Yours" },
      { type: "progress", id, note: "Half" },
      ...["Doing", "Review", "Done"].map(by),
      { type: "claim", id, worker: night },
    ])
      for (const as of [cloud, lead])
        expect(
          why(() => b.act(action as WorkInput, as)),
          `${level} ${action.type}`,
        ).toBe(computerWords.closed("PS-1"));
  }
});

test("finished work that is marked is still reviewed and closed from the cloud", () => {
  const b = bench();
  b.act({ type: "level", level: "delegated" });
  b.state.coordinator = true;
  const [one, two] = [b.act(issue("Tune it", only)), b.act(issue("Tune it again", only))];
  for (const id of [one, two]) b.deliver(id, desk);
  const asked = (id: string) => openOn(b.state.p, id)[0]?.id ?? "";
  b.act({ type: "close", id: one, request: asked(one), note: "I heard it" }, lead);
  b.act({ type: "return", id: two, note: "It hums" }, lead);
  expect([b.item(one).stage, b.item(two).stage]).toEqual(["Done", "Doing"]);
  // Sent back it isn't for the cloud any more than before.
  expect(why(() => b.act({ type: "claim", id: two, worker: builder }, cloud))).toContain(
    "only for agents on the owner's computer",
  );
});

test("a bug from the review of marked work goes to nobody when an agent in the cloud did that", () => {
  const b = bench();
  b.state.there = [{ name: "Night shift", sessions: [], key: keyId(1) }];
  const parent = b.act(issue("Tune it by ear"));
  const step = (title: string) =>
    b.act({ type: "create", fields: { kind: "Subtask", title, parent } });
  const did: [string, As, string | undefined][] = [
    [step("Low"), cloud, undefined],
    [step("High"), desk, "Builder"],
  ];
  const verify = { test: "Play it", expected: "No hum" };
  for (const [id, as] of did) {
    b.act({ type: "claim", id, worker: { ...builder, name: as.agent ?? "" } }, as);
    b.act({ type: "review", id, note: "Ready", release: true, verify }, as);
  }
  b.move(parent, only);
  for (const [id, , goesTo] of did) {
    const [request] = openOn(b.state.p, id);
    const bug = { id: crypto.randomUUID(), title: "It hums" };
    b.act({ type: "return", id, request: request?.id, bug, note: "Loudly" } as WorkInput);
    expect(b.item(bug.id).parent).toBe(id);
    expect(b.item(bug.id).assignee?.name).toBe(goesTo);
  }
});

test("the page shows the checkbox where it can be set, and what it goes with", () => {
  const b = bench();
  const shown = (id: string, cloud = true) =>
    computerMark(b.state.p, b.item(id), { cloud, now: +b.state.now });
  const area = b.act(epic("Sound"));
  const id = b.act(issue("Tune it by ear", { parent: area }));
  const step = b.act({ type: "create", fields: { kind: "Subtask", title: "Low", parent: id } });
  const free = { on: false, line: computerBox.off, fixed: false };
  expect([shown(area), shown(id), shown(id, false)]).toEqual([undefined, free, undefined]);
  b.act(markAction(b.item(id), true));
  const set = { on: true, line: computerBox.on, fixed: false };
  expect([shown(id), shown(id, false)]).toEqual([set, set]);
  expect(shown(step, false)).toEqual({ on: true, line: computerBox.above("PS-2"), fixed: true });
  b.act({ type: "claim", id, worker: builder }, desk);
  expect(shown(id)).toEqual({ on: true, line: computerBox.busy, fixed: true });
  // An agent's step goes with its issue, and closed work is done with it.
  const own = b.act({ type: "create", fields: { kind: "Subtask", title: "A", parent: id } }, desk);
  b.act({ type: "release", id, note: "Later" }, desk);
  b.move(step, { stage: "Done" });
  expect([shown(own), shown(step)]).toEqual([undefined, undefined]);
  b.act(markAction(b.item(id), false));
  expect(b.item(id)).not.toHaveProperty("computerOnly");
});
