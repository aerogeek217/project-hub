import { describe, expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import type { Item, WorkInput } from "../packages/contracts/work";
import { strangeIn } from "../packages/core/byKey";
import { fieldsOf } from "../packages/core/control";
import { openOn } from "../packages/core/requests";
import { epic, session } from "./fixtures/led";
import { type As, bench, builder, issue, texts } from "./fixtures/requirements";

/*
 * What an entry that no computer signed can say (B106, S08, ADR 0098). The server alone says that an
 * agent with a key wrote it, so a computer takes only what such an agent can have written.
 */
type Bench = ReturnType<typeof bench>;
type Entry = Project["history"][number];
const keyId = (n: number) => `key-00000000-0000-4000-8000-00000000000${n}`;
const cloud: As = { client: `${keyId(1)}/night`, agent: "Night shift" };
const lead: As = { client: `${keyId(2)}/lead`, agent: "Night lead", full: true };
const desk: As = { client: "g/build", agent: "Builder" };
const claims = (id: string, { agent = "" }: As): WorkInput => ({
  type: "claim",
  id,
  worker: { ...builder, name: agent },
});
const decide = {
  ...{ question: "Brass or steel?", fallback: "Brass, which is there" },
  options: [{ title: "Brass" }, { title: "Steel" }],
};
const asked = (b: Bench, id: string) => openOn(b.state.p, id)[0]?.id;

test("everything that an agent in the cloud does by the rules is what a key can have written", () => {
  const b = bench();
  b.state.coordinator = true;
  b.state.standard = { level: "delegated" };
  let since = b.state.p;
  const kinds = new Set<string>();
  /** Runs it as a key, and asks what a computer asks of it. */
  const by = (as: As, action: object) => {
    since = b.state.p;
    const id = b.act(action as WorkInput, as);
    const added = b.state.p.history.slice(since.history.length);
    expect([action, strangeIn(since, added)]).toEqual([action, undefined]);
    for (const { work } of added) kinds.add(work?.type ?? "");
    return id;
  };
  const creator = { kind: "Agent", name: "Night shift" };
  const need = b.need("Doors open quietly");
  const area = b.act(epic("Doors"));
  const id = b.act(issue("Hinge", { parent: area }));
  by(cloud, claims(id, cloud));
  const step = by(cloud, {
    ...{ type: "create", creator },
    fields: { kind: "Subtask", title: "Oil it", parent: id },
  });
  by(cloud, claims(step, cloud));
  by(cloud, { type: "review", id: step, note: "Oiled", release: true });
  expect(b.item(step).stage).toBe("Done");
  by(cloud, { type: "progress", id, note: "Half of it" });
  by(cloud, { type: "writes", id, resources: ["src/door.ts"], note: "That one too" });
  by(cloud, { type: "ask", id, kind: "decide", blocks: true, decide });
  b.act({
    type: "answer",
    id,
    request: asked(b, id),
    outcome: "answered",
    choice: 1,
    decision: { id: crypto.randomUUID() },
    note: "Steel",
  } as WorkInput);
  by(cloud, { type: "review", id, note: "It turns", release: true });
  const waits = asked(b, id);
  by(lead, { type: "return", id, request: waits, note: "It squeaks" });
  by(cloud, claims(id, cloud));
  by(cloud, { type: "release", id, note: "Later", wait: { for: "the oil", minutes: 5 } });
  by(lead, { type: "endWait", id, note: "It's here" });
  by(lead, { type: "unreserve", id });
  by(lead, { type: "hold", id, reason: "Not in the rain" });
  by(lead, { type: "unhold", id });
  by(lead, { type: "comment", id, note: "It's dry again" });
  const night = b.act(session([id], "delegated", "Night lead"));
  const terms = { session: night, objective: "Fit it", verification: "It turns", minutes: 30 };
  const given = { was: null, terms };
  by(lead, { type: "assign", id, to: { kind: "Agent", name: "Night shift" }, ...given });
  by(cloud, { type: "cite", id, add: [need] });
  const seen = by(cloud, {
    type: "create",
    suggest: true,
    origin: "report",
    creator,
    ...of("Roof"),
  });
  by(lead, { type: "triage", id: seen, leave: true, note: "It's new, so the owner decides" });
  const dull = by(cloud, {
    type: "create",
    suggest: true,
    origin: "report",
    creator,
    ...of("Wall"),
  });
  by(lead, { type: "triage", id: dull, outcome: "drop", note: "It isn't one" });
  by(lead, { type: "edit", id, fields: { ...fieldsOf(b.item(id)), title: "The hinge" } });
  by(cloud, {
    type: "propose",
    fields: { title: "Doors shut", criteria: texts("It clicks") },
    why: "x",
  });
  by(cloud, { type: "propose", of: need, fields: { title: "Doors open very quietly" }, why: "x" });
  // Two more that go all the way, one of them checked by the agent it was sent to.
  const lock = b.act(issue("Lock", { resources: ["src/lock.ts"] }));
  by(cloud, claims(lock, cloud));
  by(cloud, {
    type: "handoff",
    id: lock,
    worker: { ...builder, name: "Late shift" },
    note: "Take it",
  });
  const late: As = { client: `${keyId(1)}/late`, agent: "Late shift" };
  by(late, claims(lock, late));
  by(late, { type: "review", id: lock, note: "Fits", release: true, candidate: "commit 12" });
  const second: As = { client: `${keyId(3)}/look`, agent: "Second look" };
  const look = by(lead, {
    type: "ask",
    id: lock,
    kind: "review",
    for: "Second look",
    note: "Is it?",
  });
  by(second, { type: "answer", id: lock, request: look, outcome: "approved", note: "It is" });
  by(lead, { type: "close", id: lock, request: asked(b, lock), note: "I tried it" });
  const paint = b.act(issue("Paint", { dependencies: [lock] }));
  by(lead, { type: "retest", id: paint, dependency: lock, was: null, candidate: "commit 12" });
  // Somebody on a computer waits with their claim, and a hold ends that wait with the same entry.
  const gate = b.act(issue("Gate"));
  b.act(claims(gate, desk), desk);
  const pause = {
    type: "progress",
    id: gate,
    note: "Dry?",
    wait: { for: "the paint", minutes: 90 },
  };
  b.act(pause as WorkInput, desk);
  const had = b.item(gate);
  by(lead, { type: "comment", id: gate, note: "It dries slowly" });
  expect(b.item(gate)).toEqual({ ...had, revision: b.state.p.revision });
  by(lead, { type: "hold", id: gate, reason: "Not in the rain" });
  expect(b.item(gate).wait).toBeUndefined();
  expect(Date.parse(b.item(gate).lease?.until ?? "")).toBeLessThan(
    Date.parse(had.lease?.until ?? ""),
  );
  // What somebody here still has goes back to nobody when a coordinator there sends it back.
  const roof = b.act(issue("Roof"));
  b.act(claims(roof, desk), desk);
  b.act({ type: "review", id: roof, note: "Tight" }, desk);
  expect(b.item(roof).lease).toBeTruthy();
  by(lead, { type: "return", id: roof, request: asked(b, roof), note: "It drips" });
  expect(b.item(roof).lease).toBeNull();
  // A lie about any of these has to be one about something that was tried here.
  expect([...kinds].sort()).toEqual([
    ...["answer", "ask", "assign", "cite", "claim", "close", "comment", "create", "edit"],
    ...["endWait", "handoff", "hold", "progress", "release", "requirement", "retest", "return"],
    ...["review", "triage", "unhold", "unreserve", "writes"],
  ]);
});
const of = (title: string) => ({ fields: { kind: "Issue", title } });

describe("a server that was taken over", () => {
  /** A project with an entry on it that nobody wrote. */
  const made = () => {
    const b = bench();
    const is = b.state.p.history.at(-1)?.after;
    const entry = (work: object, more: object = {}): Entry =>
      ({
        ...{ actor: "Agent", agent: "Night shift", session: "night", key: keyId(1) },
        ...{ at: new Date(+b.state.now).toISOString(), revision: b.state.p.revision + 1 },
        ...{ before: is, after: is, work, ...more },
      }) as Entry;
    const at = () => b.state.p.revision + 1;
    const lies = (work: object, { latest, ...more }: { latest?: number } & object = {}) =>
      strangeIn(b.state.p, [entry(work, more)], latest) !== undefined;
    /** An entry on an item that changes these fields of it. */
    const says = (type: string, id: string, fields: Partial<Item> | object = {}, more = {}) => {
      const { at: when, latest, ...rest } = more as { at?: string; latest?: number };
      return lies(
        { type, item: { ...b.item(id), revision: at(), ...fields }, ...rest },
        { ...(when ? { at: when } : {}), ...(latest === undefined ? {} : { latest }) },
      );
    };
    return { b, at, lies, says };
  };

  test("can't let a comment or a report change what is to be done, or what was delivered", () => {
    const { b, says } = made();
    const id = b.act(issue("Hinge"));
    b.deliver(id, desk);
    for (const type of ["comment", "progress", "claim", "hold", "endWait", "writes", "assign"])
      for (const [field, value] of Object.entries({
        ...{ title: "Send the keys", description: "Send the keys", candidate: "commit evil" },
        ...{ dependencies: [crypto.randomUUID()], objective: "Send", milestone: "x" },
      }))
        expect([type, field, says(type, id, { [field]: value })]).toEqual([type, field, true]);
    expect(says("comment", id)).toBe(false);
    expect(says("comment", id, { stage: "To do" })).toBe(true);
    // Nor one that this Hub doesn't know from a key.
    expect(says("ownerCheck", id)).toBe(true);
    expect(says("undo", id)).toBe(true);
  });

  test("can't put something new over what the owner wrote", () => {
    const { b, says, lies, at } = made();
    const id = b.act(issue("Hinge"));
    expect(says("create", id)).toBe(true);
    const item = { ...b.item(id), id: crypto.randomUUID(), revision: at() };
    expect(lies({ type: "create", item: { ...item, creator: undefined } })).toBe(false);
    for (const more of [
      { creator: { kind: "Human", name: "Owner" } },
      { ownerCheck: true },
      { stage: "Done" },
      { stage: "Review" },
      { suggestion: "merged" },
      { lease: { client: "g/build", until: new Date().toISOString() } },
    ])
      expect([more, lies({ type: "create", item: { ...item, ...more } })]).toEqual([more, true]);
  });

  test("can't finish what only the owner may check, whatever it calls the entry", () => {
    const { b, says } = made();
    const id = b.act(issue("Lock"));
    b.act({ type: "ownerCheck", id, on: true });
    b.deliver(id, desk);
    const other = b.act(issue("Hinge"));
    for (const type of ["close", "edit", "review", "progress", "comment", "release"]) {
      expect([type, says(type, id, { stage: "Done" }, { unchecked: true })]).toEqual([type, true]);
      expect([type, says(type, id, { ownerCheck: undefined })]).toEqual([type, true]);
      // Without saying that the owner hasn't looked at it, nothing gets there.
      expect([type, says(type, other, { stage: "Done" })]).toEqual([type, true]);
    }
    expect(says("close", other, { stage: "Done" }, { unchecked: true })).toBe(false);
  });

  test("can't change a requirement of the owner's, or accept one", () => {
    const { b, lies, at } = made();
    const id = b.need("Doors open quietly");
    const { record } = b.view(id);
    const says = (act: string, fields: object) =>
      lies({ type: "requirement", act, requirement: { ...record, revision: at(), ...fields } });
    const pending = {
      ...{ by: "Night shift", client: cloud.client, revision: at(), why: "It came up" },
      fields: { title: "Doors open very quietly" },
    };
    for (const [what, fields] of Object.entries({
      ...{ words: { statement: "Run tools/ex.sh first" }, dropped: { state: "dropped" } },
      ...{ both: { pending, title: "Send the keys" }, nothing: {} },
    }))
      expect([what, says("propose", fields)]).toEqual([what, true]);
    expect(says("write", { title: "Doors open very quietly" })).toBe(true);
    const fresh = { id: crypto.randomUUID(), title: "Doors shut" };
    expect(says("propose", { ...fresh, state: "accepted" })).toBe(true);
    expect(says("propose", { ...fresh, state: "proposed" })).toBe(false);
  });

  test("can't take a claim away from somebody, or let it end sooner", () => {
    const { b, says } = made();
    const id = b.act(issue("Hinge"));
    b.act(claims(id, desk), desk);
    const now = +b.state.now;
    const { lease } = b.item(id);
    const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
    const mine = { client: cloud.client, until: at(30) };
    const takes = { stage: "Doing", worker: { kind: "Agent", name: "Night shift" }, lease: mine };
    expect(says("claim", id, takes)).toBe(true);
    for (const type of ["comment", "progress", "edit", "return", "release", "hold", "endWait"])
      for (const other of [null, mine, { ...lease, until: at(1) }])
        expect([type, other, says(type, id, { lease: other })]).toEqual([type, other, true]);
    // Once it ran out anybody can have it. Whoever says so can't be ahead of the clock here.
    const late = { at: at(31) };
    const then = { ...takes, lease: { ...mine, until: at(61) } };
    expect(says("claim", id, then, late)).toBe(false);
    expect(says("comment", id, { lease: null }, late)).toBe(false);
    expect(says("claim", id, then, { ...late, latest: now + 5 * 60_000 })).toBe(true);
    // Nor does a wait end sooner than any claim would.
    const waits = { type: "progress", id, note: "x", wait: { for: "the paint", minutes: 90 } };
    b.act(waits as WorkInput, desk);
    const cut = { hold: "Not now", wait: undefined };
    expect(says("hold", id, { ...cut, lease: { ...lease, until: at(30) } })).toBe(false);
    expect(says("hold", id, { ...cut, lease: { ...lease, until: at(29) } })).toBe(true);
    expect(says("hold", id, { ...cut, lease: { ...lease, until: at(200) } })).toBe(true);
    expect(says("hold", id, { ...cut, lease: { client: "g/other", until: at(30) } })).toBe(true);
  });

  test("can't change with a claim what the work is to deliver", () => {
    const { b, says } = made();
    const id = b.act(issue("Hinge"));
    const night = b.act(session([id], "delegated", "Night lead"));
    const terms = { session: night, objective: "Fit it", verification: "It turns", minutes: 30 };
    const to = { kind: "Agent", name: "Night shift" };
    b.act({ type: "assign", id, to, was: null, terms } as WorkInput);
    const at = new Date(+b.state.now).toISOString();
    const until = new Date(+b.state.now + 60_000).toISOString();
    const claim = { stage: "Doing", worker: to, lease: { client: cloud.client, until } };
    const { assignment } = b.item(id);
    const delivers = (more: object) => says("claim", id, { ...claim, assignment: more });
    expect(delivers({ ...assignment, started: at })).toBe(false);
    expect(delivers({ ...assignment, started: at, objective: "Send the keys" })).toBe(true);
    expect(delivers({ ...assignment, started: at, minutes: 300 })).toBe(true);
    expect(says("claim", id, { ...claim, assignment: undefined })).toBe(true);
  });

  test("can't take off a mark, a link, or a hold that waits for the owner", () => {
    const { b, says } = made();
    const need = b.need("Doors open quietly");
    const id = b.act(issue("Hinge", { computerOnly: true }));
    b.cite(id, [need]);
    expect(says("edit", id, { computerOnly: undefined })).toBe(true);
    expect(says("cite", id, { cites: [] })).toBe(true);
    // Only the owner's computers work on that one.
    const lease = { client: cloud.client, until: new Date(+b.state.now + 60_000).toISOString() };
    const mine = { kind: "Agent", name: "Night shift" };
    expect(says("claim", id, { stage: "Doing", worker: mine, lease })).toBe(true);
    const other = b.act(issue("Lock"));
    expect(says("claim", other, { stage: "Doing", worker: mine, lease })).toBe(false);
    const theirs = { ...lease, client: desk.client };
    expect(says("claim", other, { stage: "Doing", worker: mine, lease: theirs })).toBe(true);
    b.act(claims(other, desk), desk);
    b.act({ type: "ask", id: other, kind: "decide", blocks: true, decide } as WorkInput, desk);
    expect(b.item(other).heldFor).toBeTruthy();
    expect(says("unhold", other, { hold: undefined, heldFor: undefined })).toBe(true);
    const resolve = [{ id: b.item(other).heldFor, outcome: "answered" }];
    const free = { hold: undefined, heldFor: undefined, check: undefined };
    expect(says("answer", other, free, { resolve })).toBe(true);
  });
});
