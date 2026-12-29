import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { Sessions, workReply } from "../apps/desktop/agents";
import { runnerClient } from "../packages/contracts/clients";
import { Conflict } from "../packages/core";
import { requests } from "../packages/core/requests";
import { undoWords } from "../packages/core/undo";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { at, bench, type Reply, refusal, setClock, uuid } from "./timed";

/*
 * Taking an answer back in the catalog, and what agents hear of it (B166). Synthetic projects in
 * memory or in temporary folders only.
 */
setClock();
const folder = () => mkdtempSync(join(tmpdir(), "undo-"));
const version = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  const found = db.prepare("PRAGMA user_version").get()?.user_version;
  db.close();
  return found;
};
/** Work that Builder finished, and the owner approved. */
async function approved(path?: string) {
  const b = await bench(path);
  const { p, get, ask, write } = b;
  const id = b.issue("Pump housing");
  const request = uuid();
  at(1);
  ask(p, "Builder/one", "claim", { id });
  const note = { note: "Sealed", evidence: "Photo", verification: "Held", remaining: "None" };
  ask(p, "Builder/one", "review", { id, ...note, release: true }, { requestId: request });
  const before = get(p);
  at(2);
  const answer = write(p, { type: "close", id, request, note: "Fine" });
  return { ...b, id, request, before, answer, event: get(p).revision };
}

test("the store takes it back in one write, and keeps every entry as it was written", async () => {
  const dir = folder();
  const path = join(dir, "catalog.sqlite");
  try {
    const { store, p, get, write, id, request, before, event, item } = await approved(path);
    write(p, { type: "undo", event });
    expect(item(id)).toMatchObject({ stage: "Review" });
    expect(requests(get(p)).get(request)?.resolution).toBeUndefined();
    const now = get(p);
    expect(now.history).toHaveLength(before.revision + 2);
    store.close();
    // Read anew it is the same as what was put together from parts.
    const again = await bench(path);
    expect(again.get(p)).toEqual(now);
    again.store.close();
    const db = new DatabaseSync(path, { readOnly: true });
    const rows = db
      .prepare("SELECT record FROM history WHERE projectId=? ORDER BY revision DESC LIMIT 2")
      .all(p)
      .map(({ record }) => JSON.parse(String(record)));
    db.close();
    expect(rows).toMatchObject([
      { work: { type: "undo", answer: event, takes: [event] }, actor: "Owner" },
      { work: { type: "close", note: "Fine" }, actor: "Owner" },
    ]);
    expect(rows[1]).not.toHaveProperty("undone");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sent again since its reply was lost it writes once, and a second window hears it's done", async () => {
  const { store, p, get, event } = await approved();
  const expectedRevision = get(p).revision;
  const cmd = {
    projectId: p,
    requestId: uuid(),
    expectedRevision,
    action: { type: "undo", event },
  };
  const first = store.work(cmd, "owner");
  expect(store.work(cmd, "owner")).toEqual(first);
  expect(get(p).revision).toBe(expectedRevision + 1);
  const second = { ...cmd, requestId: uuid() };
  // Whether the other window has read that yet or not.
  for (const from of [expectedRevision, get(p).revision])
    expect(refusal(() => store.work({ ...second, expectedRevision: from }, "owner"))).toEqual({
      ...{ reason: "invalid", why: undoWords.already },
    });
  store.close();
});

test("it goes by the newest revision, like any write", async () => {
  const { store, p, get, issue, event } = await approved();
  const expectedRevision = get(p).revision;
  issue("Drain");
  const cmd = { projectId: p, requestId: uuid(), action: { type: "undo", event } };
  expect(() => store.work({ ...cmd, expectedRevision }, "owner")).toThrow(Conflict);
  store.work({ ...cmd, expectedRevision: get(p).revision }, "owner");
  expect(get(p).history[event - 1]?.undone).toMatchObject({ by: get(p).revision });
  store.close();
});

test("an agent that was a moment faster keeps the answer, and the words say so", async () => {
  const { store, p, get, ask, write, id, request, before } = await approved();
  // The answer sends it back this time.
  write(p, { type: "undo", event: get(p).revision });
  write(p, { type: "return", id, request, note: "It leaks" });
  const event = get(p).revision;
  at(3);
  expect(ask(p, "Builder/one", "claim", { id }).ok).toBe(true);
  expect(refusal(() => write(p, { type: "undo", event }))).toEqual({
    ...{ reason: "invalid", why: "Builder has already started on DE-1." },
  });
  expect(get(p).revision).toBeGreaterThan(before.revision);
  store.close();
});

test("what an agent wrote on the issue since then ends it, and what it wrote elsewhere doesn't", async () => {
  const { store, p, ask, write, id, issue, event } = await approved();
  issue("Drain");
  at(3);
  const say = (item: string) =>
    ask(p, "Builder/one", "discuss", { action: { type: "start", item, body: "The seal holds." } });
  expect(say("DE-2").ok).toBe(true);
  write(p, { type: "undo", event });
  write(p, { type: "close", id });
  at(4);
  expect(say("DE-1").ok).toBe(true);
  const last = store.get(p)?.revision ?? 0;
  expect(refusal(() => write(p, { type: "undo", event: last }))).toEqual({
    ...{ reason: "invalid", why: "Builder has written about DE-1 since." },
  });
  store.close();
});

test("a priority that was removed in Settings meanwhile doesn't come back", async () => {
  const { store, p, get, write, issue } = await bench();
  const low = issue("Pump housing", { priority: "Low" });
  write(p, { type: "triage", id: low, outcome: "park" });
  write(p, { type: "triage", id: low, outcome: "accept", priority: "High" });
  const event = get(p).revision;
  const prefs = store.preferences();
  store.configure(
    {
      ...prefs,
      priorities: prefs.priorities.filter(({ id }) => id !== "Low"),
      retired: [{ group: "priorities", id: "Low", name: "Low", replacement: "Normal" }],
    },
    undefined,
  );
  const now = get(p);
  expect(refusal(() => write(p, { type: "undo", event }))).toEqual({
    ...{ reason: "invalid", why: undoWords.priority },
  });
  expect(get(p)).toEqual(now);
  store.close();
});

test("only the owner takes an answer back, whatever an agent may do (W15)", async () => {
  const { store, p, get, write, event } = await approved();
  expect(refusal(() => write(p, { type: "undo", event }, "Lead/one"))).toEqual({
    ...{ reason: "forbidden", why: undoWords.owner },
  });
  expect(get(p).revision).toBe(event);
  store.close();
});

for (const old of [40, 41])
  test(`a schema ${old} catalog upgrades after a checked backup, and its answers go back (B166)`, async () => {
    const dir = folder();
    const path = join(dir, "catalog.sqlite");
    try {
      const { store, p, id, event } = await approved(path);
      store.close();
      // As that Hub wrote it: no entry says which others came with it.
      const db = new DatabaseSync(path);
      db.exec("UPDATE history SET record=json_remove(record,'$.part')");
      db.exec(`PRAGMA user_version=${old}`);
      db.close();
      const upgraded = await bench(path);
      expect(version(path)).toBe(49);
      expect(upgraded.item(id)?.stage).toBe("Done");
      upgraded.write(p, { type: "undo", event });
      expect(upgraded.item(id)?.stage).toBe("Review");
      upgraded.store.close();
      const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
      expect(backups).toHaveLength(1);
      const back = join(dir, "back");
      restoreBackup(join(`${path}.backups`, backups[0] as string), back);
      expect(version(join(back, "catalog.sqlite"))).toBe(old);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

test("a backup brings an answer back as it was when that was made", async () => {
  const dir = folder();
  const path = join(dir, "catalog.sqlite");
  try {
    const { store, p, id, write, event } = await approved(path);
    const stood = await saveBackup(path);
    write(p, { type: "undo", event });
    const undone = await saveBackup(path);
    store.close();
    const stages = [stood, undone].map(async (from, i) => {
      const to = join(dir, `again-${i}`);
      restoreBackup(from, to);
      const again = await bench(join(to, "catalog.sqlite"));
      const { stage } = again.item(id) ?? {};
      // The one from before can still take it back.
      if (!i) again.write(p, { type: "undo", event });
      const after = again.item(id)?.stage;
      again.store.close();
      return [stage, after];
    });
    expect(await Promise.all(stages)).toEqual([
      ["Done", "Review"],
      ["Review", "Review"],
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const says = "The owner took back that they approved DE-1, so it's waiting for their review again.";
test("an agent that read the answer hears once that it was taken back, with what it asks next", async () => {
  const { store, p, ask, write, id, event, get } = await approved();
  expect(ask(p, "Builder/one", "inspect", { id })).toMatchObject({ stage: "Done" });
  expect(ask(p, "Nav/two", "list")).not.toHaveProperty("takenBack");
  write(p, { type: "undo", event });
  const requestId = uuid();
  const call = () => ask(p, "Builder/one", "queue", {}, { requestId });
  expect(call().takenBack).toEqual([says]);
  // Sent again since its reply was lost, and then never again.
  expect(call().takenBack).toEqual([says]);
  expect(ask(p, "Builder/one", "inspect", { id })).not.toHaveProperty("takenBack");
  // Another session, and another agent, each hear it as well.
  expect(ask(p, "Nav/two", "list").takenBack).toEqual([says]);
  // One that goes by a revision from before gets its conflict, and why.
  const stale = { id, expectedRevision: event, note: "Going on" };
  expect(ask(p, "Lead/three", "progress", stale)).toMatchObject({
    ...{ ok: false, reason: "conflict", revision: get(p).revision, takenBack: [says] },
  });
  // One that was never here finds it where it is the last thing that happened, and else hears nothing.
  expect(ask(p, "New/four", "inspect", { id: "DE-1" }).takenBack).toEqual([says]);
  expect(ask(p, "New/five", "list")).not.toHaveProperty("takenBack");
  store.close();
});

test("an agent that waits for an answer waits again, and works on once there is a new one", async () => {
  const { store, p, ask, write, issue, get, item } = await approved();
  const id = issue("Drain");
  ask(p, "Builder/one", "claim", { id });
  const question = { question: "Which seal?", options: [{ title: "Cork" }, { title: "Rubber" }] };
  const asked = uuid();
  const more = { default: "Cork", blocks: true };
  ask(p, "Builder/one", "decide", { id, ...question, ...more }, { requestId: asked });
  const answer = (choice: number) =>
    write(p, {
      ...{ type: "answer", id, request: asked, outcome: "answered", choice },
      decision: { id: uuid() },
    });
  const row = () =>
    ask(p, "Builder/one", "queue").items.find((one: Reply) => one.id === id) as Reply | undefined;
  answer(0);
  expect(row()).toMatchObject({ answered: [{ outcome: "answered" }] });
  write(p, { type: "undo", event: get(p).revision });
  const found = ask(p, "Builder/one", "requests", { id: asked });
  expect(found).toMatchObject({
    takenBack: [
      "The owner took back that they answered the question about DE-2, so the question is waiting for their answer again.",
    ],
  });
  expect(found.request.resolution ?? null).toBe(null);
  expect(row()?.answered).toBeUndefined();
  // It holds the work again, as it did before.
  expect(item(id)?.heldFor).toBe(asked);
  answer(1);
  expect(row()).toMatchObject({ answered: [{ choice: "Rubber" }] });
  store.close();
});

test("the feed has it as an event of its own, and says what waits again", async () => {
  const { store, p, ask, write, id, event } = await approved();
  const lead = (payload: object = {}) => ask(p, "Lead/one", "feed", payload);
  const first = lead();
  expect(first.events.at(-1)).toMatchObject({ event, type: "close", state: "info" });
  write(p, { type: "undo", event });
  const next = lead({ after: first.cursor });
  expect(next.events).toMatchObject([
    { event: event + 1, type: "undo", kind: "decision", id, key: "DE-1", undid: event, says },
  ]);
  // It is said there already.
  expect(next).not.toHaveProperty("takenBack");
  const open = lead({ waiting: true }).events;
  expect(open).toMatchObject([{ kind: "review", state: "waiting", to: "owner", key: "DE-1" }]);
  expect(lead().events.map((e: Reply) => e.event)).not.toContain(event);
  // It can be dealt with like any other.
  const done = { id, event: event + 1 };
  expect(ask(p, "Lead/one", "acknowledge", done)).toMatchObject({ ok: true, state: "info" });
  store.close();
});

test("a catalog that a newer Hub wrote is refused, and left as it is", async () => {
  const dir = folder();
  const path = join(dir, "catalog.sqlite");
  try {
    (await approved(path)).store.close();
    const db = new DatabaseSync(path);
    db.exec("PRAGMA user_version=50");
    db.close();
    await expect(openCatalog(path)).rejects.toThrow("Unsupported catalog version");
    expect(version(path)).toBe(50);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("through the app too, at any level of the tools, and never what only the runner looked at", async () => {
  const { store, p, get, write, id, event } = await approved();
  const sessions = new Sessions(
    store as never,
    async (ctx, _method, input) => workReply(store as never, ctx, input),
    Date.now,
  );
  const info = { id: uuid(), name: "Lead", started: 0 };
  type Answers = {
    answer(info: object, input: unknown, authorize: () => void): Promise<Reply>;
  };
  const call = (operation: string, payload: object, more: object = {}) =>
    (sessions as unknown as Answers).answer(
      info,
      { schemaVersion: 1, requestId: uuid(), operation, payload, session: "s1", ...more },
      () => {},
    );
  const old = { client: { version: "0.19.0", tools: 23 } };
  await call("project", { projectId: p }, old);
  const input = (action: object) => ({
    ...{ projectId: p, requestId: uuid(), expectedRevision: get(p).revision, action },
  });
  // Full access is no way round it either.
  expect(await call("desktop", { method: "work", input: input({ type: "undo", event }) })).toEqual({
    ...{ ok: false, reason: "forbidden", why: undoWords.owner },
  });
  write(p, { type: "undo", event });
  // The runner looks under the same session before it starts the agent.
  const looked = await call("inspect", { projectId: p, id }, { client: runnerClient });
  expect(looked).toMatchObject({ ok: true, stage: "Review" });
  const stale = { ...input({ type: "comment", id, note: "So" }), expectedRevision: event };
  expect(await call("desktop", { method: "work", input: stale }, old)).toEqual({
    ...{ ok: false, reason: "conflict", takenBack: [says] },
  });
  expect(await call("project", { projectId: p }, old)).not.toHaveProperty("takenBack");
  expect((await call("project", { projectId: p, since: event - 1 })).history).toMatchObject([
    { revision: event, type: "close", undoneBy: event + 1 },
    { revision: event + 1, type: "undo", undid: event, says },
  ]);
  store.close();
});
