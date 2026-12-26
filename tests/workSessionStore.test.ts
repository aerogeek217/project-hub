import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Project } from "../packages/contracts";
import type { SessionInput } from "../packages/contracts/workSession";
import { workSaid } from "../packages/core/activity";
import { dispatch, historySince } from "../packages/core/clients";
import { WorkError, workspace } from "../packages/core/work";
import { projectSessions, sessionClock } from "../packages/core/workSession";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

/* Work sessions in a synthetic catalog, on a clock the test sets (PH-2). */
const nine = Date.parse("2026-12-21T14:00:00.000Z");
const one = "2026-12-21T18:00:00.000Z";
const minute = 60_000;
const at = (minutes: number) => vi.setSystemTime(nine + minutes * minute);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at(0);
});
afterEach(() => vi.useRealTimers());

const start: SessionInput = {
  type: "start",
  objectives: ["Ship the importer"],
  coordinator: { kind: "Agent", name: "Coordinator" },
  timeZone: "America/New_York",
  length: { type: "minutes", minutes: 240 },
};
type Reply = Record<string, unknown>;
async function bench(path = ":memory:") {
  const store = await openCatalog(path);
  const add = (title: string, key: string) =>
    store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title, key },
    }).id;
  const get = (id: string) => store.get(id) as Project;
  const write = (
    projectId: string,
    action: object,
    o: { requestId?: string; revision?: number; client?: string; agent?: string } = {},
  ) =>
    store.work(
      {
        projectId,
        requestId: o.requestId ?? crypto.randomUUID(),
        expectedRevision: o.revision ?? get(projectId).revision,
        action,
      },
      o.client ?? "owner",
      o.agent,
    );
  const session = (projectId: string, action: SessionInput, o = {}) =>
    write(projectId, { type: "session", action }, o);
  const ask = (projectId: string, operation: string, payload: object = {}, full = false) =>
    dispatch(
      store,
      { client: "g/one", projectId, write: true, name: "Builder", full },
      { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
    ) as Reply;
  return { store, add, get, write, session, ask };
}
const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (e) {
    if (e instanceof WorkError) return { reason: e.reason, why: e.why };
    throw e;
  }
  throw Error("Not refused");
};
const dir = () => mkdtempSync(join(tmpdir(), "hub-session-"));

test("a restart and a reconnect find the same deadline (PH-2)", async () => {
  const folder = dir();
  const path = join(folder, "catalog.sqlite");
  try {
    const first = await bench(path);
    const p = first.add("Demo", "DE");
    const id = crypto.randomUUID();
    first.session(p, start, { requestId: id });
    at(30);
    first.session(p, { type: "pause", id });
    first.store.close();

    // Closed for an hour, then opened again.
    at(90);
    const again = await bench(path);
    const read = () => projectSessions(again.get(p)).get(id);
    expect(read()).toMatchObject({
      end: one,
      state: "paused",
      start: new Date(nine).toISOString(),
    });
    again.session(p, { type: "resume", id });
    expect(read()).toMatchObject({ end: one, state: "running" });
    // Two connections and the desktop read one deadline.
    for (let i = 0; i < 2; i++)
      expect(again.ask(p, "list").workSession).toMatchObject({ end: one, minutesLeft: 150 });
    // Hub was closed when the deadline passed: it is over all the same.
    again.store.close();
    at(241);
    const late = await bench(path);
    const s = projectSessions(late.get(p)).get(id);
    expect(s && sessionClock(s, new Date()).phase).toBe("over");
    expect(refusal(() => late.session(p, { type: "resume", id })).reason).toBe("over");
    late.store.close();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("history keeps the first window and every change to it (PH-2)", async () => {
  const { store, add, get, session } = await bench();
  const p = add("Demo", "DE");
  const id = crypto.randomUUID();
  session(p, start, { requestId: id });
  at(60);
  const two = "2026-12-21T19:00:00.000Z";
  session(p, { type: "extend", id, was: one, end: two, note: "Demo moved" });
  at(120);
  session(p, { type: "finish", id });
  const events = get(p).history.flatMap(({ work }) => (work?.type === "session" ? [work] : []));
  expect(events.map((e) => [e.act, e.session.end, e.session.original.end])).toEqual([
    ["start", one, one],
    ["extend", two, one],
    ["finish", two, one],
  ]);
  expect(events[1]?.note).toBe("Demo moved");
  // Each entry is written by the owner, at the revision it carries.
  for (const e of get(p).history.slice(-3)) {
    expect(e).toMatchObject({ actor: "Owner", at: expect.any(String) });
    expect(e.work?.type === "session" && e.work.session.revision).toBe(e.revision);
  }
  // It is not an item, so nothing that reads items sees it.
  expect(workspace(get(p)).items.size).toBe(0);
  const said = get(p)
    .history.slice(-3)
    .map((one) => workSaid(one, new Map()));
  expect(said).toEqual([
    "You started a work session, which runs until December 21 at 1:00 PM (America/New_York)",
    "You extended the work session, which runs until December 21 at 2:00 PM (America/New_York)",
    "You finished the work session",
  ]);
  store.close();
});

test("a repeated request starts or extends once, and a stale one changes nothing (PH-2)", async () => {
  const { store, add, get, session } = await bench();
  const p = add("Demo", "DE");
  const id = crypto.randomUUID();
  const before = get(p).revision;
  session(p, start, { requestId: id });
  // The reply was lost. Sent again ten minutes later, it does not start a later window.
  at(10);
  for (const revision of [before, before + 1])
    expect(session(p, start, { requestId: id, revision }).revision).toBe(before + 1);
  expect(projectSessions(get(p)).get(id)?.end).toBe(one);
  expect(projectSessions(get(p)).size).toBe(1);

  const longer = { type: "extend", id, was: one, end: "2026-12-21T19:00:00.000Z" } as const;
  const requestId = crypto.randomUUID();
  session(p, longer, { requestId });
  session(p, longer, { requestId, revision: before + 1 });
  expect(projectSessions(get(p)).get(id)?.end).toBe(longer.end);
  const now = get(p).revision;
  expect(now).toBe(before + 2);

  // Read before the extension: refused whatever it asks.
  expect(() => session(p, { type: "pause", id }, { revision: before + 1 })).toThrow("Conflict");
  // At the current revision, but confirmed against the old deadline.
  expect(refusal(() => session(p, { ...longer, end: "2026-12-21T20:00:00.000Z" })).reason).toBe(
    "mismatch",
  );
  expect(get(p).revision).toBe(now);
  store.close();
});

test("of two starts one wins, and the other says why (PH-2)", async () => {
  const { store, add, get, session, ask } = await bench();
  const p = add("Demo", "DE");
  const revision = get(p).revision;
  session(p, start, { revision });
  expect(() => session(p, start, { revision })).toThrow("Conflict");
  expect(refusal(() => session(p, start))).toEqual({
    reason: "open",
    why: expect.stringContaining("has a work session already"),
  });
  expect(projectSessions(get(p)).size).toBe(1);
  // The next one starts only when somebody starts it.
  at(240);
  expect(get(p).revision).toBe(revision + 1);
  const second = crypto.randomUUID();
  session(p, start, { requestId: second });
  expect(projectSessions(get(p)).size).toBe(2);
  // An agent reads the new one, not the one that is over.
  expect(ask(p, "list").workSession).toMatchObject({ id: second, state: "running" });
  store.close();
});

test("an agent reads the session and cannot change it, also with full access (PH-2)", async () => {
  const { store, add, get, session, ask, write } = await bench();
  const p = add("Demo", "DE");
  write(p, { type: "create", fields: { kind: "Issue", title: "Sweep" } });
  const id = crypto.randomUUID();
  // Nothing about sessions in a project that never had one.
  expect(ask(p, "list")).not.toHaveProperty("workSession");
  expect(ask(p, "inspect", { id: "DE-1" })).not.toHaveProperty("workSession");
  session(p, start, { requestId: id });
  at(60);
  const open = {
    id,
    state: "running",
    start: new Date(nine).toISOString(),
    end: one,
    timeZone: "America/New_York",
    minutesLeft: 180,
    objectives: ["Ship the importer"],
    coordinator: { kind: "Agent", name: "Coordinator" },
  };
  expect(ask(p, "list").workSession).toEqual(open);
  expect(ask(p, "inspect", { id: "DE-1" }).workSession).toEqual(open);
  const revision = get(p).revision;
  for (const action of [
    { type: "pause", id },
    { type: "extend", id, was: one, end: "2026-12-21T19:00:00.000Z" },
    { type: "finish", id },
    start,
  ] as SessionInput[])
    expect(refusal(() => session(p, action, { client: "g/one", agent: "Coordinator" }))).toEqual({
      reason: "forbidden",
      why: expect.stringContaining("Only the owner"),
    });
  expect(get(p).revision).toBe(revision);
  // The full-access history read says what changed.
  expect(historySince(get(p), revision - 1, store.notes).history).toMatchObject([
    { type: "session", by: "Owner", workSession: { id, act: "start", end: one } },
  ]);
  // Over: it says so, without what the work was for.
  at(240);
  expect(ask(p, "list").workSession).toEqual({
    id,
    state: "over",
    start: open.start,
    end: one,
    timeZone: open.timeZone,
  });
  store.close();
});

test("another project and work without a session go on as before (PH-2)", async () => {
  const { store, add, get, session, ask, write } = await bench();
  const timed = add("Timed", "TI");
  const other = add("Other", "OT");
  for (const p of [timed, other])
    write(p, { type: "create", fields: { kind: "Issue", title: "Sweep" } });
  const revision = () => get(timed).revision;
  const claim = (p: string, key: string) =>
    ask(p, "claim", { id: key, expectedRevision: get(p).revision });
  const release = (p: string, key: string) =>
    ask(p, "release", { id: key, expectedRevision: get(p).revision });
  // Before, during, paused and after: a claim takes its own half hour each time.
  const id = crypto.randomUUID();
  const untouched = JSON.stringify(get(other));
  for (const step of [
    () => undefined,
    () => session(timed, start, { requestId: id }),
    () => session(timed, { type: "pause", id }),
    () => at(300),
  ]) {
    step();
    const until = new Date(Date.now() + 30 * minute).toISOString();
    expect(claim(timed, "TI-1")).toMatchObject({ ok: true, claimedUntil: until });
    expect(release(timed, "TI-1")).toMatchObject({ ok: true, revision: revision() });
  }
  expect(JSON.stringify(get(other))).toBe(untouched);
  expect(ask(other, "list")).not.toHaveProperty("workSession");
  expect(claim(other, "OT-1")).toMatchObject({ ok: true });
  // The items carry nothing of the session.
  expect(JSON.stringify([...workspace(get(timed)).items.values()])).not.toContain(id);
  store.close();
});

test("a v25 catalog upgrades after a backup, with nothing converted (PH-2)", async () => {
  const folder = dir();
  const path = join(folder, "catalog.sqlite");
  try {
    const made = await bench(path);
    const p = made.add("Demo", "DE");
    made.write(p, { type: "create", fields: { kind: "Issue", title: "Sweep" } });
    const original = made.get(p);
    made.store.close();
    const old = new DatabaseSync(path);
    old.exec("PRAGMA user_version=25");
    old.close();

    const upgraded = await bench(path);
    expect(upgraded.get(p)).toEqual(original);
    expect(projectSessions(upgraded.get(p)).size).toBe(0);
    upgraded.session(p, start);
    upgraded.store.close();
    const version = (file: string) => {
      const db = new DatabaseSync(file, { readOnly: true });
      const v = db.prepare("PRAGMA user_version").get()?.user_version;
      db.close();
      return v;
    };
    expect(version(path)).toBe(45);
    // Rolling back: the copy made before the upgrade is the old catalog, whole.
    const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
    expect(backups).toHaveLength(1);
    const back = join(folder, "back");
    restoreBackup(join(`${path}.backups`, backups[0] as string), back);
    expect(version(join(back, "catalog.sqlite"))).toBe(25);
    const rolled = await bench(join(back, "catalog.sqlite"));
    expect(rolled.get(p)).toEqual(original);
    rolled.store.close();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a backup and an export keep the session (PH-2)", async () => {
  const folder = dir();
  const path = join(folder, "catalog.sqlite");
  try {
    const made = await bench(path);
    const p = made.add("Demo", "DE");
    const id = crypto.randomUUID();
    made.session(p, start, { requestId: id });
    made.session(p, { type: "pause", id, note: "Lunch" });
    const original = made.get(p);
    made.store.close();
    const saved = await saveBackup(path);
    const manifest = JSON.parse(readFileSync(join(saved, "manifest.json"), "utf8"));
    expect(manifest).toMatchObject({ schema: 45 });
    restoreBackup(saved, join(folder, "restored"));
    const restored = await bench(join(folder, "restored", "catalog.sqlite"));
    expect(restored.get(p)).toEqual(original);
    restored.store.close();
    const out = join(folder, "export");
    await exportCatalog(folder, out);
    const { projects } = JSON.parse(readFileSync(join(out, "projects.json"), "utf8"));
    expect(projects[0].history).toEqual(original.history);
    const markdown = readdirSync(out).find((n) => n.endsWith(".md")) as string;
    const text = readFileSync(join(out, markdown), "utf8");
    expect(text).toContain(`work session · {"id":"${id}"`);
    expect(text).toContain('work session pause · "Lunch"');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
