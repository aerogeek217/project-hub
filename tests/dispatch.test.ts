import { expect, test } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import type { Project } from "../packages/contracts";
import type { WorkInput } from "../packages/contracts/work";
import { agentsView, comesNext, reportsOn } from "../packages/core/agentsPage";
import {
  canTake,
  changesRequested,
  dispatchAction,
  fieldsOf,
  queueFor,
  readyToDispatch,
  refusalText,
} from "../packages/core/control";
import { holdText } from "../packages/core/focus";
import type { SessionRow } from "../packages/core/harness";
import { itemKeys } from "../packages/core/keys";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { crewRow, titles } from "./fixtures/crew";
import { asRead } from "./fixtures/reports";
import { allThere } from "./fixtures/saved";

/* Synthetic projects and agents only; nothing here starts a process (B35). */
const rank = (p: string) => ({ High: 0, Normal: 1, Low: 2 })[p] ?? 1;

/** A catalog that asks the agents' channels, once they are open, who is there. */
async function fixture(sessions: () => Sessions | undefined = () => undefined) {
  const db = await openCatalog(
    ":memory:",
    undefined,
    () => sessions()?.coordinator() ?? false,
    undefined,
    () => sessions()?.there() ?? [],
  );
  const make = (title: string, priority = "Normal") =>
    db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title, priority },
    });
  // History is stamped to the millisecond; give each write its own so order never rests on a tie.
  const act = (
    p: Project,
    action: WorkInput,
    client = "owner",
    requestId = crypto.randomUUID(),
    name?: string,
  ) => {
    const started = Date.now();
    const result = db.work(
      {
        projectId: p.id,
        requestId,
        expectedRevision: db.get(p.id)?.revision ?? 0,
        action,
      },
      client,
      name,
    );
    while (Date.now() === started) {}
    return result;
  };
  const add = (p: Project, title: string, fields: Record<string, unknown> = {}) => {
    const id = crypto.randomUUID();
    act(p, { type: "create", fields: { kind: "Issue", title, ...fields } }, "owner", id);
    return id;
  };
  const item = (p: Project, id: string) => {
    const found = workspace(db.get(p.id) as Project).items.get(id);
    if (!found) throw Error("missing");
    return found;
  };
  const fresh = (p: Project) => db.get(p.id) as Project;
  return { db, make, act, add, item, fresh };
}

test("ready to dispatch keeps the order of the backlog and skips blocked, held and later work (B35)", async () => {
  const { db, make, act, add, item, fresh } = await fixture();
  try {
    const low = make("Low project", "Low");
    const high = make("High project", "High");
    const inEpic = (lane: string) => ({ parent: add(low, `${lane} epic`, { kind: "Epic", lane }) });
    const next = add(low, "Next item", inEpic("Next"));
    const now = add(low, "Now item", inEpic("Now"));
    const dep = add(low, "Dependency");
    add(low, "Blocked", { dependencies: [dep] });
    add(low, "Later", inEpic("Later"));
    add(low, "Doing", { stage: "Doing" });
    add(low, "Worked", { worker: { kind: "Human", name: "Sam" } });
    add(low, "Epic", { kind: "Epic" });
    add(low, "Assigned", { assignee: { kind: "Agent", name: "Builder" } });
    const human = add(low, "Mine", { assignee: { kind: "Human", name: "Owner" } });
    const top = add(high, "Urgent");
    const ready = readyToDispatch([fresh(low), fresh(high)], rank);
    expect(ready.map((r) => r.item.title)).toEqual([
      "Urgent",
      "Now item",
      "Next item",
      "Dependency",
      "Mine",
    ]);
    expect(ready[0]?.key).toMatch(/-1$/);
    // The owner's explicit order wins within a project.
    act(low, { type: "order", ids: [next, now] });
    expect(readyToDispatch([fresh(low)], rank).map((r) => r.item.id)[0]).toBe(next);
    // Dispatch is an ordinary edit that keeps every other field.
    const before = item(low, human);
    act(low, dispatchAction(before, "Builder"));
    const after = item(low, human);
    expect(after).toMatchObject({
      ...before,
      revision: after.revision,
      assignee: { kind: "Agent", name: "Builder" },
    });
    expect(readyToDispatch([fresh(low)], rank).some((r) => r.item.id === human)).toBe(false);
    expect(readyToDispatch([fresh(high)], rank).map((r) => r.item.id)).toEqual([top]);
    // A read grant or another project's grant is never offered the item.
    const scope = (projectId: string, write: boolean) => ({ scope: { projectId, write } });
    expect(canTake({}, low.id)).toBe(true);
    expect(canTake(scope(low.id, true), low.id)).toBe(true);
    expect(canTake(scope(low.id, false), low.id)).toBe(false);
    expect(canTake(scope(high.id, true), low.id)).toBe(false);
  } finally {
    db.close();
  }
});

test("work waiting for a decision is never offered as next or for take over (B60)", async () => {
  const { db, make, act, add, item, fresh } = await fixture();
  try {
    const p = make("Fixture");
    const worker = { kind: "Agent" as const, name: "Builder" };
    const owner = { kind: "Human" as const, name: "Owner" };
    /** A claim, a question that holds the work, and the work back in To do with nobody on it. */
    const ask = (id: string, question: string) => {
      const requestId = crypto.randomUUID();
      const write = (action: WorkInput, by = requestId) =>
        db.work(
          {
            projectId: p.id,
            requestId: by,
            expectedRevision: fresh(p).revision,
            action,
          },
          "b1/one",
          "Builder",
        );
      write({ type: "claim", id, worker }, crypto.randomUUID());
      write({
        type: "ask",
        id,
        kind: "decide",
        blocks: true,
        decide: { question, fallback: "I wait" },
      });
      return write;
    };
    const first = add(p, "Pick a provider");
    const second = add(p, "Write the docs");
    const write = ask(first, "Which provider first?");
    // While the agent works on it, the owner's Take over is refused, and says what to do.
    const row = crewRow([fresh(p)], "Builder", Date.now());
    expect(row?.works.map(({ item }) => [item.id, !!item.hold])).toEqual([[first, true]]);
    expect(row?.state).toBe("waits");
    write({ type: "release", id: first }, crypto.randomUUID());
    expect(() => act(p, { type: "claim", id: first, worker: owner })).toThrow("held");
    expect(refusalText(fresh(p), first, "held")).toBe(
      "Nothing was saved, because FI-1 is waiting for your answer: “Which provider first?” Answer it, or take the issue off hold.".replace(
        "FI-1",
        itemKeys(fresh(p)).get(first) ?? "",
      ),
    );
    act(p, {
      type: "edit",
      id: first,
      fields: { ...fieldsOf(item(p, first)), stage: "To do", worker: null },
    });
    // It is To do in Now with nobody on it, first in order, and still not offered.
    expect(readyToDispatch([fresh(p)], rank).map((r) => r.item.id)).toEqual([second]);
    act(p, { type: "edit", id: second, fields: { ...fieldsOf(item(p, second)), stage: "Done" } });
    expect(readyToDispatch([fresh(p)], rank)).toEqual([]);
    // It says that it waits on you. The owner's own hold says only that, and keeps its usual words.
    expect(holdText(item(p, first))).toEqual({ text: "Waiting for your answer", wait: true });
    act(p, { type: "hold", id: first, reason: "After the show" });
    expect(holdText(item(p, first))).toEqual({ text: "On hold", wait: false });
    expect(readyToDispatch([fresh(p)], rank)).toEqual([]);
    expect(refusalText(fresh(p), first, "held")).toBeUndefined();
  } finally {
    db.close();
  }
});

test("the queue lists open dispatched items oldest first within the grant's scope (B35)", async () => {
  const { db, make, act, add, item, fresh } = await fixture();
  try {
    const a = make("Alpha");
    const b = make("Beta");
    const first = add(b, "First");
    const second = add(a, "Second");
    const other = add(a, "Other agent");
    const done = add(a, "Finished");
    act(b, dispatchAction(item(b, first), "Builder"));
    // Oldest first needs distinct times; a fast machine can dispatch both in one millisecond.
    await new Promise((resolve) => setTimeout(resolve, 5));
    act(a, dispatchAction(item(a, second), "Builder"));
    act(a, dispatchAction(item(a, other), "Reviewer"));
    act(a, dispatchAction(item(a, done), "Builder"));
    act(a, { type: "edit", id: done, fields: { ...fieldsOf(item(a, done)), stage: "Done" } });
    const all = queueFor([fresh(a), fresh(b)], "Builder", "c1", undefined);
    expect(all.map((r) => r.title)).toEqual(["First", "Second"]);
    expect(all[0]).toMatchObject({ project: "Beta", stage: "To do", mine: false, blocked: 0 });
    expect(queueFor([fresh(a)], "Builder", "c1", undefined).map((r) => r.id)).toEqual([second]);
    // Reassigning removes an item from the old queue and dates it from the new dispatch.
    await new Promise((resolve) => setTimeout(resolve, 5));
    act(a, dispatchAction(item(a, second), "Reviewer"));
    expect(queueFor([fresh(a)], "Builder", "c1", undefined)).toEqual([]);
    expect(queueFor([fresh(a)], "Reviewer", "c1", undefined).map((r) => r.title)).toEqual([
      "Other agent",
      "Second",
    ]);
  } finally {
    db.close();
  }
});

test("dispatch, claim races and pause go through the agent channel without starting anything (B35)", async () => {
  const { db, make, act, add, item } = await fixture();
  const calls: string[] = [];
  const sessions = new Sessions(db, (ctx, method, input) => {
    calls.push(method);
    if (method === "planning") return [];
    if (method === "work") return { ok: true, project: db.work(input, ctx.client ?? "") };
    throw Error("unexpected");
  });
  try {
    const p = make("Fixture");
    const target = add(p, "Ship");
    act(p, dispatchAction(item(p, target), "Builder"));
    const builder = await sessions.open({ type: "session", name: "Builder" });
    const rival = await sessions.open({
      type: "grant",
      name: "Rival",
      projectId: p.id,
      write: true,
    });
    const reader = await sessions.open({
      type: "grant",
      name: "Reader",
      projectId: p.id,
      write: false,
    });
    const call = (secret: string, operation: string, payload: Record<string, unknown>) =>
      callOwner(secret, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation,
        payload,
      }) as Promise<Record<string, unknown> & { items?: { revision: number; key: string }[] }>;
    const queue = await call(builder.secret, "queue", {});
    expect(queue).toMatchObject({ ok: true, items: [{ title: "Ship", projectId: p.id }] });
    expect(await call(reader.secret, "queue", {})).toMatchObject({ ok: true, items: [] });
    const row = queue.items?.[0];
    const claim = { projectId: p.id, id: row?.key, expectedRevision: row?.revision };
    // Pause: reads are answered, writes and gated requests fail as paused.
    sessions.pause(true);
    expect(sessions.status().paused).toBe(true);
    expect(await call(builder.secret, "queue", {})).toMatchObject({ ok: true });
    expect(await call(builder.secret, "list", { projectId: p.id })).toMatchObject({ ok: true });
    expect(await call(builder.secret, "desktop", { method: "planning" })).toMatchObject({
      ok: true,
    });
    expect(await call(builder.secret, "claim", claim)).toMatchObject({ reason: "paused" });
    const comment = {
      projectId: p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: row?.revision,
      action: { type: "comment", id: target, note: "While paused" },
    };
    expect(await call(builder.secret, "desktop", { method: "work", input: comment })).toMatchObject(
      { reason: "paused" },
    );
    expect(sessions.status().events[0]).toMatchObject({
      status: "Paused",
      action: "work · comment",
    });
    expect(calls).toEqual(["planning"]);
    sessions.pause(false);
    // The dispatched agent and a rival race: the first claim wins, the other is told.
    const [won, lost] = await Promise.all([
      call(builder.secret, "claim", claim),
      call(rival.secret, "claim", { ...claim, projectId: undefined }),
    ]);
    const results = [won, lost].map((r) => (r.ok ? true : r.reason));
    expect(results.filter((r) => r === true)).toHaveLength(1);
    expect(results.some((r) => r === "conflict" || r === "claimed")).toBe(true);
    // No process starts: dispatch and claims never reach a launch.
    expect(calls).not.toContain("launch");
  } finally {
    sessions.close();
    db.close();
  }
});

test("pausing ends held requests as paused and leaves leases running (B35)", async () => {
  const sessions = new Sessions(
    {
      get: () => undefined,
      notes: allThere,
      work: () => {
        throw Error("unexpected");
      },
      all: () => [],
      preferences: () => ({}),
    },
    () => undefined,
  );
  const held = sessions.gate.hold(
    { client: "c1", agent: "Builder", action: "x", message: "x", detail: "" },
    async () => true,
  );
  sessions.pause(true);
  expect(await held).toEqual({ decision: "paused", comment: undefined });
  expect(sessions.gate.list()).toEqual([]);
  sessions.pause(false);
  expect(sessions.status().paused).toBe(false);
});

test("Hub says when agents were paused last, so that nobody is silent for it (B35, B131)", () => {
  const nothing = { get: () => undefined, notes: allThere, all: () => [], preferences: () => ({}) };
  let now = 1_000_000;
  const minute = 60_000;
  const work = () => {
    throw Error("unexpected");
  };
  const sessions = new Sessions(
    { ...nothing, work },
    () => undefined,
    () => now,
  );
  const pause = () => sessions.status().pause;
  expect(pause()).toBeUndefined();
  sessions.pause(true);
  now += 5 * minute;
  // Pressed twice, it is still the same pause.
  sessions.pause(true);
  expect(pause()).toEqual({ from: 1_000_000 });
  sessions.pause(false);
  const to = now;
  expect(pause()).toEqual({ from: 1_000_000, to });
  // Claims have their usual time again after it. One that begins before that is over goes on with it.
  now += 29 * minute;
  sessions.pause(true);
  expect(pause()).toEqual({ from: 1_000_000 });
  sessions.pause(false);
  sessions.pause(false);
  now += 30 * minute;
  sessions.pause(true);
  expect(pause()).toEqual({ from: now });
});

test("Agents has one row per agent, from work events and sessions (B35, B131)", async () => {
  const { db, make, act, add, item, fresh } = await fixture();
  try {
    const p = make("Fixture");
    const running = add(p, "Running");
    const queued = add(p, "Queued");
    const sent = add(p, "Sent back");
    act(p, dispatchAction(item(p, running), "Builder"));
    act(p, dispatchAction(item(p, queued), "Builder"));
    act(p, dispatchAction(item(p, sent), "Reviewer"));
    const worker = { kind: "Agent" as const, name: "Builder" };
    const as = (name: string, action: WorkInput) =>
      act(p, action, `${name}/one`, crypto.randomUUID(), name);
    as("Builder", { type: "claim", id: running, worker });
    as("Builder", { type: "progress", id: running, note: "Halfway" });
    const reviewer = { kind: "Agent" as const, name: "Reviewer" };
    const owner = { kind: "Human" as const, name: "Owner" };
    const fields = { ...fieldsOf(item(p, sent)), reviewer: owner };
    act(p, { type: "edit", id: sent, fields });
    as("Reviewer", { type: "claim", id: sent, worker: reviewer });
    as("Reviewer", { type: "review", id: sent, note: "Done" });
    act(p, { type: "comment", id: sent, note: `${changesRequested} add a test` });
    const now = Date.now();
    const session = {
      session: { id: "s1", name: "Builder", status: "needs-you", statusSince: now - 1000 },
      link: { projectId: p.id, itemId: running, by: "manual" },
      presence: { text: "Needs you", needsYou: true },
      ...{ harness: "Claude Code", quietMs: null },
    } as unknown as SessionRow;
    const input = { projects: [fresh(p)], told: [], now: now + 1000, today: now - 3_600_000 };
    const { all } = agentsView(input, [session], new Set());
    // Its session is no row of its own, and what that asks makes the agent wait.
    expect(all.map((r) => [r.name, r.state])).toEqual([
      ["Builder", "waits"],
      ["Reviewer", "working"],
    ]);
    const [builder, rev] = all;
    expect(titles(builder?.works)).toEqual(["Running"]);
    expect(builder?.agent && titles(comesNext(builder.agent))).toEqual(["Queued"]);
    const reports = (id: string, name: string) =>
      reportsOn(fresh(p), item(p, id), { name }).map(asRead);
    expect(reports(running, "Builder")).toEqual([
      "“Halfway”",
      "Started on it",
      "You assigned it to Builder",
    ]);
    expect(rev?.agent && titles(comesNext(rev.agent))).toEqual([]);
    expect(reports(sent, "Reviewer")).toEqual([
      "You asked for changes: “add a test”",
      "Sent it to you for review: “Done”",
      "Started on it",
      "You assigned it to Reviewer",
    ]);
    // Long after, what it has to do is still there, and what it let go of says so.
    const later = crewRow([fresh(p)], "Builder", now + 7_200_000);
    expect(titles(later?.lapsed)).toEqual(["Running"]);
    expect(later?.state).toBe("silent");
    expect(later && titles(comesNext(later))).toEqual(["Queued"]);
  } finally {
    db.close();
  }
});

test.each([
  ["two grants", false],
  ["two sessions of one grant", true],
])("over %s one agent reports, and another finds it and settles it (B64)", async (_name, one) => {
  let sessions: Sessions | undefined;
  const { db, make, act, add, item, fresh } = await fixture(() => sessions);
  const open = new Sessions(db, () => {
    throw Error("unexpected");
  });
  sessions = open;
  try {
    const p = make("Fixture");
    act(p, { type: "level", level: "delegated" });
    const target = add(p, "Quiet the power supply");
    const lead = await open.open({ type: "session", name: "Lead" });
    const other = one ? lead : await open.open({ type: "session", name: "Helper" });
    type Row = { id: string; key: string; revision: number; triage?: Record<string, unknown> };
    const as =
      (secret: string, session: string) => (operation: string, payload: Record<string, unknown>) =>
        callOwner(secret, {
          schemaVersion: 1,
          requestId: crypto.randomUUID(),
          session,
          operation,
          payload,
        }) as Promise<Record<string, unknown> & { items: Row[]; reports: unknown[]; id: string }>;
    const reports = as(other.secret, "first");
    const finds = as(lead.secret, "second");
    // Hub has heard from the one that finds it before, or there would be nobody to wait for (B129).
    expect((await finds("queue", {})).items).toEqual([]);
    const issue = { title: "It hums", scope: "The synth", acceptance: "Quiet", dependencies: [] };
    const filed = await reports("issue", {
      ...issue,
      projectId: p.id,
      expectedRevision: fresh(p).revision,
    });
    expect(filed).toMatchObject({ ok: true, decides: "coordinator" });
    // Its own it can't settle, though it has full access as well.
    const own = (await reports("queue", {})).items[0];
    expect(own).toMatchObject({ id: filed.id, triage: { own: true } });
    const call = (row: Row | undefined) => ({
      projectId: p.id,
      id: row?.key,
      expectedRevision: row?.revision,
      outcome: "merge",
      into: "FI-1",
      note: "That is the power supply",
    });
    expect(await reports("triage", call(own))).toMatchObject({ ok: false, reason: "forbidden" });
    const [row] = (await finds("queue", {})).items;
    expect(row).toMatchObject({ id: filed.id, triage: { decides: "coordinator" } });
    expect(row?.triage).not.toHaveProperty("own");
    expect(await finds("triage", call(row))).toMatchObject({ settled: true, into: "FI-1" });
    expect(item(p, filed.id).into).toEqual({ type: "item", id: target });
    expect((await finds("queue", {})).items).toEqual([]);
    const became = { id: filed.id, outcome: "merged", into: "FI-1", note: call(row).note };
    expect((await reports("queue", {})).reports).toMatchObject([became]);
  } finally {
    open.close();
    db.close();
  }
});

test("with nobody left who can decide, a report waits for the owner (B64)", async () => {
  let sessions: Sessions | undefined;
  const { db, make, act, fresh } = await fixture(() => sessions);
  const open = new Sessions(db, () => {
    throw Error("unexpected");
  });
  sessions = open;
  try {
    const p = make("Fixture");
    act(p, { type: "level", level: "delegated" });
    const lead = await open.open({ type: "session", name: "Lead" });
    const grant = { type: "grant", name: "Builder", projectId: p.id, write: true } as const;
    const builder = await open.open(grant);
    const call = (operation: string, payload: Record<string, unknown> = {}) =>
      callOwner(builder.secret, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation,
        payload,
      }) as Promise<Record<string, unknown> & { items: { triage?: object }[] }>;
    const idea = (title: string) => call("idea", { title, expectedRevision: fresh(p).revision });
    const report = (title: string) => {
      const [scope, acceptance] = ["The synth", "It's quiet"];
      const { revision: expectedRevision } = fresh(p);
      return call("issue", { title, scope, acceptance, dependencies: [], expectedRevision });
    };
    // Open, but not heard from yet, so nobody is there to wait for (B129).
    expect(open.coordinator()).toBe(true);
    expect((await report("Crackle")).decides).toBe("owner");
    const hears = { schemaVersion: 1, requestId: crypto.randomUUID(), operation: "queue" };
    await callOwner(lead.secret, { ...hears, payload: {} });
    expect(await report("Hum at 50 Hz")).toMatchObject({ ok: true, decides: "coordinator" });
    expect(await idea("A ladder filter")).toMatchObject({ ok: true, decides: "coordinator" });
    const waits = async () => (await call("list")).items.map((row) => row.triage);
    const sorted = { state: "waiting", decides: "coordinator" };
    expect(await waits()).toEqual([sorted, sorted, sorted]);
    // Revoked, and nothing about the project has changed.
    const { revision } = fresh(p);
    open.close(lead.id);
    // An idea waits for nobody then, since it is no fault (B129).
    expect(await waits()).toEqual([
      { state: "waiting", decides: "owner" },
      { state: "waiting", decides: "owner" },
      { state: "waiting", decides: "nobody" },
    ]);
    expect(await report("Loose knob")).toMatchObject({ ok: true, decides: "owner" });
    expect(await idea("A second oscillator")).toMatchObject({ ok: true, decides: "nobody" });
    expect(fresh(p).revision).toBe(revision + 2);
  } finally {
    open.close();
    db.close();
  }
});
