import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { reads } from "../packages/contracts/clients";
import { dispatch } from "../packages/core/clients";
import { feedEvents } from "../packages/core/feed";
import { requests } from "../packages/core/requests";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

/* The feed a coordinator reads, and its acknowledgements, in a synthetic catalog (PH-7). */
type Reply = Record<string, unknown> & { ok: boolean; reason?: string };
type Event = {
  event: number;
  kind: string;
  type: string;
  id: string;
  key: string;
  state: string;
  to: string | null;
  candidate?: string;
  settled?: { event: number; type: string; by: string };
  acknowledged?: { by: string; at: string }[];
};
type Feed = Reply & { events: Event[]; cursor: string; more: boolean; revision: number };
const uuid = () => crypto.randomUUID();

async function bench(path = ":memory:") {
  const store = await openCatalog(path);
  const add = (title: string, key: string) =>
    store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title, key } }).id;
  const get = (id: string) => store.get(id) as Project;
  /** A write by the owner, or by an agent as the app attributes it. */
  const act = (projectId: string, action: object, agent?: string) => {
    const requestId = uuid();
    store.work(
      { projectId, requestId, expectedRevision: get(projectId).revision, action },
      agent ? `g-${agent}/s1` : "owner",
      agent,
    );
    return requestId;
  };
  const issue = (projectId: string, title: string, fields: object = {}) =>
    act(projectId, { type: "create", fields: { kind: "Issue", title, ...fields } });
  const grant = (projectId: string, name = "Coordinator", more: object = {}) => ({
    client: `g-${name}/${name.toLowerCase()}`,
    projectId,
    write: true,
    name,
    full: true,
    ...more,
  });
  /** One of the agent tools, as the app answers it. */
  const ask = (projectId: string, operation: string, payload: object = {}, more: object = {}) => {
    const { requestId = uuid(), name, ...rest } = more as { requestId?: string; name?: string };
    return dispatch(store, grant(projectId, name, rest), {
      schemaVersion: 1,
      requestId,
      operation,
      payload,
    }) as Reply;
  };
  const feed = (projectId: string, payload: object = {}, more: object = {}) =>
    ask(projectId, "feed", payload, more) as Feed;
  /** An agent claims an item, delivers a candidate and releases it in the same write. */
  const deliver = (projectId: string, id: string, candidate: string, name = "Builder") => {
    ask(projectId, "claim", { id, expectedRevision: get(projectId).revision }, { name });
    const reply = ask(
      projectId,
      "review",
      {
        id,
        expectedRevision: get(projectId).revision,
        note: `Delivered ${candidate}`,
        evidence: "Commit",
        verification: "Tests pass",
        remaining: "Nothing",
        release: true,
        candidate,
      },
      { name },
    );
    expect(reply).toMatchObject({ ok: true });
    return get(projectId).revision;
  };
  return { store, add, get, act, issue, ask, feed, deliver };
}
const folder = () => mkdtempSync(join(tmpdir(), "hub-feed-"));
const brief = (events: Event[]) => events.map((e) => [e.key, e.type, e.kind, e.state, e.to]);

test("two released reviews wait for an idle coordinator, and acknowledging one leaves the other (PH-7)", async () => {
  const { store, add, get, issue, ask, feed, deliver } = await bench();
  const p = add("Demo", "DE");
  const one = issue(p, "Air data", { resources: ["src/air.ts"] });
  const two = issue(p, "Bus", { resources: ["src/bus.ts"] });
  const first = deliver(p, one, "abc1234");
  const second = deliver(p, two, "def5678");
  // Nothing was dispatched to the coordinator, and nobody set a work session.
  expect(ask(p, "queue")).toMatchObject({ ok: true, items: [] });
  const inbox = feed(p, { waiting: true });
  expect(inbox).toMatchObject({ ok: true, title: "Demo", revision: second, more: false });
  expect(inbox).not.toHaveProperty("workSession");
  expect(inbox.events).toMatchObject([
    {
      event: first,
      kind: "review",
      type: "review",
      id: one,
      key: "DE-1",
      title: "Air data",
      candidate: "abc1234",
      by: "Builder (agent, builder)",
      state: "waiting",
      to: "owner",
      request: { kind: "verify", for: "owner" },
      note: expect.stringContaining("Delivered abc1234"),
    },
    { event: second, id: two, key: "DE-2", candidate: "def5678", state: "waiting" },
  ]);

  const before = JSON.stringify(get(p));
  const listed = JSON.stringify(ask(p, "list").items);
  const reply = ask(p, "acknowledge", { id: "DE-1", event: first });
  expect(reply).toMatchObject({
    ok: true,
    id: one,
    key: "DE-1",
    event: first,
    state: "waiting",
    acknowledged: { by: "Coordinator", at: expect.any(String) },
  });
  expect(feed(p, { waiting: true }).events.map((e) => e.key)).toEqual(["DE-2"]);
  // It is still in the feed, and says who dealt with it.
  expect(feed(p).events[0]).toMatchObject({
    event: first,
    acknowledged: [{ by: "Coordinator" }],
  });
  // Stage, reservation, checks and the project itself are as they were.
  expect(JSON.stringify(get(p))).toBe(before);
  expect(JSON.stringify(ask(p, "list").items)).toBe(listed);
  expect(workspace(get(p)).items.get(one)).toMatchObject({ stage: "Review", lease: null });
  // Nor does it make the coordinator the one who did the work, or let it pass the owner's check.
  expect(
    ask(p, "claim", { id: "DE-1", expectedRevision: get(p).revision }, { name: "Builder" }),
  ).toMatchObject({ ok: true });
  store.close();
});

test("a cursor survives a restart, pages and a lost reply, and repeats nothing (PH-7)", async () => {
  const dir = folder();
  const path = join(dir, "catalog.sqlite");
  try {
    const a = await bench(path);
    const p = a.add("Demo", "DE");
    const items = Array.from({ length: 30 }, (_, i) => a.issue(p, `Part ${i}`));
    for (const id of items.slice(0, 27)) a.deliver(p, id, "abc1234");
    const page = a.feed(p);
    expect(page.events).toHaveLength(25);
    expect(page.more).toBe(true);
    // The connection drops here: Hub restarts, and the coordinator has only its cursor.
    a.store.close();
    const b = await bench(path);
    const rest = b.feed(p, { after: page.cursor });
    expect(rest).toMatchObject({ more: false });
    const seen = [...page.events, ...rest.events];
    expect(seen.map((e) => e.id)).toEqual(items.slice(0, 27));
    expect(new Set(seen.map((e) => e.event)).size).toBe(27);
    // The same cursor gives the same events, and the last one gives nothing until more happens.
    expect(b.feed(p, { after: page.cursor }).events).toEqual(rest.events);
    expect(b.feed(p, { after: rest.cursor })).toMatchObject({ events: [], more: false });

    // A write whose reply was lost is sent again; one that was refused writes nothing.
    const id = items[28] as string;
    b.ask(p, "claim", { id, expectedRevision: b.get(p).revision }, { name: "Builder" });
    const review = {
      id,
      expectedRevision: b.get(p).revision,
      note: "Done",
      evidence: "Commit",
      verification: "Tests pass",
      remaining: "Nothing",
      candidate: "abc9999",
    };
    const requestId = uuid();
    const stale = { ...review, expectedRevision: 1 };
    expect(b.ask(p, "review", stale, { name: "Builder" })).toMatchObject({ reason: "conflict" });
    b.ask(p, "review", review, { name: "Builder", requestId });
    b.ask(p, "review", review, { name: "Builder", requestId });
    const later = b.feed(p, { after: rest.cursor });
    expect(later.events).toMatchObject([{ id, candidate: "abc9999" }]);
    // Routine progress moves the cursor on without an event.
    b.act(p, { type: "comment", id, note: "Looks fine" });
    const quiet = b.feed(p, { after: later.cursor });
    expect(quiet.events).toEqual([]);
    expect(quiet.cursor).not.toBe(later.cursor);
    expect(b.feed(p, { after: later.cursor, progress: true }).events).toMatchObject([
      { type: "comment", kind: "progress", state: "info" },
    ]);
    // A plain revision works as a place to start.
    expect(b.feed(p, { after: b.get(p).revision }).events).toEqual([]);
    b.store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

test("a cursor from before a restore is refused, not skipped past (PH-7)", async () => {
  const { store, add, get, issue, feed, deliver, act } = await bench();
  const p = add("Demo", "DE");
  const one = issue(p, "Air data");
  deliver(p, one, "abc1234");
  const { cursor, revision } = feed(p);
  expect(feed(p, { after: revision + 5 })).toMatchObject({
    ok: false,
    reason: "conflict",
    revision,
    why: expect.stringContaining("Read again from the start"),
  });
  // The same revision was written at another time: this is not the history the cursor saw.
  const [number, stamp] = cursor.split(":");
  expect(feed(p, { after: `${number}:${Number(stamp) - 1000}` })).toMatchObject({
    ok: false,
    reason: "conflict",
  });
  act(p, { type: "comment", id: one, note: "On" });
  expect(feed(p, { after: cursor })).toMatchObject({ ok: true, revision: get(p).revision });
  for (const after of ["", "x", "1:", "1:2:3", -1, 1.5])
    expect(feed(p, { after })).toMatchObject({ ok: false, reason: "invalid" });
  store.close();
});

test("a return and a new candidate are a fresh event, and the old one is over (PH-7)", async () => {
  const { store, add, get, act, issue, ask, feed, deliver } = await bench();
  const p = add("Demo", "DE");
  const id = issue(p, "Air data");
  const first = deliver(p, id, "abc1234");
  ask(p, "acknowledge", { id, event: first });
  const request = get(p).history.at(-1)?.work;
  const check = request && "raise" in request ? request.raise?.id : undefined;
  act(p, { type: "return", id, note: "Wrong unit", request: check });
  const back = get(p).revision;
  expect(feed(p).events).toMatchObject([
    { event: first, state: "settled", settled: { event: back, type: "return", by: "Owner" } },
    { event: back, type: "return", kind: "handoff", state: "waiting", to: "Builder" },
  ]);
  const second = deliver(p, id, "abc1235");
  const waiting = feed(p, { waiting: true }).events;
  expect(waiting).toMatchObject([{ event: second, candidate: "abc1235", type: "review" }]);
  expect(waiting[0]).not.toHaveProperty("acknowledged");
  // The first event still names what was delivered then.
  expect(feed(p).events[0]).toMatchObject({ event: first, candidate: "abc1234" });
  // Acknowledging what is over is allowed, and says so.
  expect(ask(p, "acknowledge", { id, event: first }, { name: "Late" })).toMatchObject({
    ok: true,
    state: "settled",
    settled: { event: back },
  });
  store.close();
});

test("owner decisions, reviews, blockers and routine progress are told apart (PH-7)", async () => {
  const { store, add, get, act, issue, ask, feed } = await bench();
  const p = add("Demo", "DE");
  const id = issue(p, "Air data");
  const by = { name: "Builder" };
  const at = () => get(p).revision;
  const write = (operation: string, payload: object = {}) => {
    const reply = ask(p, operation, { id, expectedRevision: at(), ...payload }, by);
    expect(reply).toMatchObject({ ok: true });
  };
  write("claim");
  write("progress", { note: "Half way" });
  write("decide", { question: "Knots or metres?", default: "Knots", blocks: true });
  const asked = get(p).history.at(-1)?.work;
  const question = asked && "raise" in asked ? (asked.raise?.id as string) : "";
  expect(feed(p, { waiting: true }).events).toMatchObject([
    { type: "ask", kind: "decision", to: "owner", blocks: true, question: "Knots or metres?" },
  ]);
  // The agent gives up its claim while the work is blocked.
  write("release", { note: "Stopped: waiting for the unit" });
  expect(brief(feed(p, { waiting: true }).events)).toEqual([
    ["DE-1", "ask", "decision", "waiting", "owner"],
    ["DE-1", "release", "blocker", "waiting", null],
  ]);
  expect(feed(p).events.at(-1)).toMatchObject({
    note: "Stopped: waiting for the unit",
    hold: expect.stringContaining("Knots or metres?"),
  });
  act(p, {
    type: "answer",
    id,
    request: question,
    outcome: "answered",
    note: "Knots",
    decision: { id: uuid() },
  });
  // The question is settled, and the answer waits for whoever asked.
  expect(brief(feed(p).events)).toEqual([
    ["DE-1", "ask", "decision", "settled", "owner"],
    ["DE-1", "release", "blocker", "waiting", null],
    ["DE-1", "answer", "decision", "waiting", "Builder"],
  ]);
  write("claim");
  expect(feed(p, { waiting: true }).events).toEqual([]);
  // A review released in a later write is still the review, not a blocker.
  write("review", {
    note: "Done",
    evidence: "Commit",
    verification: "Tests",
    remaining: "None",
    candidate: "abc1234",
  });
  write("release");
  expect(brief(feed(p, { waiting: true }).events)).toEqual([
    ["DE-1", "review", "review", "waiting", "owner"],
  ]);
  const check = get(p)
    .history.flatMap((h) => (h.work && "raise" in h.work && h.work.raise ? [h.work.raise] : []))
    .at(-1)?.id;
  act(p, { type: "close", id, request: check });
  expect(brief(feed(p).events).slice(-2)).toEqual([
    ["DE-1", "review", "review", "settled", "owner"],
    ["DE-1", "close", "result", "info", null],
  ]);

  // A hold waits until it is lifted. An agent's idea waits, but for nobody yet (B129), and a
  // report waits for the owner while no coordinator is there.
  const other = issue(p, "Bus");
  act(p, { type: "hold", id: other, reason: "After the show" });
  const idea = ask(p, "idea", { expectedRevision: at(), title: "Log it" }, by).id as string;
  expect(brief(feed(p, { waiting: true }).events)).toEqual([
    ["DE-2", "hold", "blocker", "waiting", null],
    ["DE-3", "create", "decision", "waiting", null],
  ]);
  const bug = ask(
    p,
    "issue",
    {
      expectedRevision: at(),
      title: "It hums",
      scope: "Amp",
      acceptance: "Quiet",
      dependencies: [],
    },
    by,
  ).id as string;
  expect(brief(feed(p, { waiting: true }).events).at(-1)).toEqual([
    "DE-4",
    "create",
    "decision",
    "waiting",
    "owner",
  ]);
  act(p, { type: "unhold", id: other });
  act(p, { type: "accept", id: idea });
  act(p, { type: "accept", id: bug });
  expect(feed(p, { waiting: true }).events).toEqual([]);
  // Claims, notes and the owner's own new items are routine.
  const routine = feed(p, { progress: true }).events.filter((e) => e.kind === "progress");
  expect(new Set(routine.map((e) => e.type))).toEqual(
    new Set(["create", "claim", "progress", "release"]),
  );
  store.close();
});

test("a review for a named agent waits on that agent, and moves on when it approves (PH-7)", async () => {
  const { store, add, get, act, issue, feed, deliver } = await bench();
  const p = add("Demo", "DE");
  const id = issue(p, "Air data", { reviewer: { kind: "Agent", name: "Coordinator" } });
  issue(p, "Bus");
  deliver(p, id, "abc1234");
  const [review] = feed(p, { mine: true }).events as (Event & { request: { id: string } })[];
  expect(review).toMatchObject({ to: "Coordinator", request: { kind: "review" } });
  expect(feed(p, { mine: true }, { name: "Checker" }).events).toEqual([]);
  act(p, { type: "answer", id, request: review?.request.id, outcome: "approved" }, "Coordinator");
  expect(brief(feed(p).events)).toEqual([
    ["DE-1", "review", "review", "settled", "Coordinator"],
    ["DE-1", "answer", "review", "waiting", "owner"],
  ]);
  // Handed to a person by hand, it waits for that person until someone takes it up.
  act(p, { type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, "Builder");
  act(
    p,
    { type: "handoff", id, worker: { kind: "Human", name: "Alex" }, note: "Yours" },
    "Builder",
  );
  expect(brief(feed(p, { waiting: true }).events)).toEqual([
    ["DE-1", "handoff", "handoff", "waiting", "Alex"],
  ]);
  act(p, { type: "claim", id, worker: { kind: "Human", name: "Alex" } });
  expect(feed(p, { waiting: true }).events).toEqual([]);
  expect(get(p).history.length).toBe(get(p).revision);
  store.close();
});

test("an agent's own steps are routine unless they raise a concern, and a second review replaces the first (PH-7)", async () => {
  const { store, add, get, issue, ask, feed } = await bench();
  const p = add("Demo", "DE");
  const id = issue(p, "Air data");
  const by = { name: "Builder" };
  const write = (operation: string, payload: object) => {
    const reply = ask(p, operation, { expectedRevision: get(p).revision, ...payload }, by);
    expect(reply).toMatchObject({ ok: true });
    return reply.id as string;
  };
  const report = { note: "Done", evidence: "Commit", verification: "Tests", remaining: "None" };
  write("claim", { id });
  const step = write("task", { parent: id, title: "Parse" });
  write("claim", { id: step });
  write("review", { id: step, ...report });
  expect(feed(p).events).toEqual([]);
  const risky = write("task", { parent: id, title: "Convert" });
  write("claim", { id: risky });
  write("review", { id: risky, ...report, concerns: ["skipped-tests"] });
  expect(feed(p).events.find((e) => e.id === risky)).toMatchObject({
    kind: "result",
    state: "info",
    concerns: ["skipped-tests"],
  });
  const from = get(p).revision;
  write("review", { id, ...report, candidate: "abc1234" });
  const first = get(p).revision;
  write("review", { id, ...report, candidate: "abc1235" });
  expect(feed(p, { after: from }).events).toMatchObject([
    { event: first, candidate: "abc1234", state: "settled", settled: { type: "review" } },
    { candidate: "abc1235", state: "waiting" },
  ]);
  // Reviews from before checks were recorded name no request, and replace each other too.
  // A copy with an ID of its own, since the feed is cached by project.
  const old = { ...structuredClone(get(p)), id: uuid() };
  for (const { work } of old.history) {
    if (!work || !("item" in work)) continue;
    delete work.raise;
    delete work.resolve;
  }
  const reviews = feedEvents(old).filter((e) => e.event >= first);
  expect(reviews.map((e) => [e.type, e.state, e.to])).toEqual([
    ["review", "settled", "owner"],
    ["review", "waiting", "owner"],
  ]);
  store.close();
});

test("an acknowledgement is one record, kept by name, and one request means one thing (PH-7)", async () => {
  const { store, add, get, act, issue, ask, feed, deliver } = await bench();
  const p = add("Demo", "DE");
  const one = issue(p, "Air data");
  const two = issue(p, "Bus");
  const first = deliver(p, one, "abc1234");
  const second = deliver(p, two, "def5678");
  const requestId = uuid();
  const reply = ask(p, "acknowledge", { id: one, event: first }, { requestId });
  // The reply was lost, and then the coordinator came back on a new grant.
  expect(ask(p, "acknowledge", { id: one, event: first }, { requestId })).toEqual(reply);
  const later = { requestId: uuid(), client: "g-new/s9" };
  expect(ask(p, "acknowledge", { id: one, event: first }, later)).toMatchObject({
    ok: true,
    acknowledged: reply.acknowledged,
  });
  expect(feed(p, { waiting: true }, { client: "g-new/s9" }).events).toMatchObject([{ id: two }]);
  // Another agent has its own list, and sees who dealt with what.
  const others = feed(p, { waiting: true }, { name: "Checker" }).events;
  expect(others).toMatchObject([{ id: one, acknowledged: [{ by: "Coordinator" }] }, { id: two }]);

  // One request ID is one write, here and in every other kind of write.
  const conflict = { ok: false, reason: "conflict", cause: "replayed" };
  expect(ask(p, "acknowledge", { id: two, event: second }, { requestId })).toMatchObject(conflict);
  expect(
    ask(p, "idea", { expectedRevision: get(p).revision, title: "Log it" }, { requestId }),
  ).toMatchObject(conflict);
  const used = act(p, { type: "comment", id: one, note: "On" });
  expect(ask(p, "acknowledge", { id: two, event: second }, { requestId: used })).toMatchObject(
    conflict,
  );
  const said = uuid();
  store.discuss(
    {
      projectId: p,
      requestId: said,
      discussion: null,
      action: {
        type: "start",
        kind: "question",
        subject: "Q",
        body: "B",
        to: null,
        audience: "project",
      },
    },
    "desktop-owner",
    { kind: "Owner" },
  );
  expect(ask(p, "acknowledge", { id: two, event: second }, { requestId: said })).toMatchObject(
    conflict,
  );
  expect(() =>
    store.discuss(
      { projectId: p, requestId, discussion: said, action: { type: "reply", body: "x", to: null } },
      "desktop-owner",
      { kind: "Owner" },
    ),
  ).toThrow("Conflict");

  // The number has to be an event on that item.
  for (const wrong of [
    { id: two, event: first },
    { id: one, event: 9999 },
    { id: "DE-99", event: first },
  ])
    expect(ask(p, "acknowledge", wrong)).toMatchObject({ ok: false, reason: "unavailable" });
  expect(store.acknowledgements(p)).toHaveLength(1);
  store.close();
});

test("the feed shows only what a grant can already read (PH-7)", async () => {
  const { store, add, issue, ask, feed, deliver } = await bench();
  const p = add("Demo", "DE");
  const other = add("Other", "OT");
  const one = issue(p, "Air data");
  const event = deliver(p, one, "abc1234");
  const far = issue(other, "Elsewhere");
  const there = deliver(other, far, "fff1234");
  // Each project has its own feed, and an item of another one can't be named.
  expect(feed(p).events.map((e) => e.id)).toEqual([one]);
  expect(ask(p, "acknowledge", { id: far, event: there })).toMatchObject({ ok: false });
  expect(ask(p, "acknowledge", { id: "OT-1", event: there })).toMatchObject({ ok: false });
  expect(feed("missing")).toMatchObject({ ok: false, reason: "unavailable" });
  // A work grant reads it like inspect. A read-only grant does neither.
  const work = { full: false };
  expect(feed(p, {}, work)).toMatchObject({ ok: true });
  const reader = { full: false, write: false };
  expect(feed(p, {}, reader)).toMatchObject({ ok: false, reason: "forbidden" });
  expect(ask(p, "acknowledge", { id: one, event }, reader)).toMatchObject({ reason: "forbidden" });
  // Never the grant behind an entry.
  expect(JSON.stringify(feed(p, { progress: true }))).not.toContain("g-Builder");
  // Reading goes on while the owner has paused agents; acknowledging is a write.
  expect([reads.has("feed"), reads.has("acknowledge")]).toEqual([true, false]);
  store.close();
});

test("a v27 catalog upgrades after a backup, and acknowledgements are kept (PH-7)", async () => {
  const dir = folder();
  const path = join(dir, "catalog.sqlite");
  const version = (file: string) => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      return db.prepare("PRAGMA user_version").get()?.user_version;
    } finally {
      db.close();
    }
  };
  try {
    const a = await bench(path);
    const p = a.add("Demo", "DE");
    const id = a.issue(p, "Air data");
    const event = a.deliver(p, id, "abc1234");
    const before = a.get(p);
    a.store.close();
    const old = new DatabaseSync(path);
    old.exec("DROP TABLE acknowledgement; PRAGMA user_version=27");
    old.close();
    const b = await bench(path);
    expect(b.get(p)).toEqual(before);
    // What was delivered before the upgrade waits as well.
    expect(b.feed(p, { waiting: true }).events).toMatchObject([{ event }]);
    b.ask(p, "acknowledge", { id, event });
    b.store.close();
    expect(version(path)).toBe(43);
    const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
    expect(backups).toHaveLength(1);
    restoreBackup(join(`${path}.backups`, backups[0] as string), join(dir, "back"));
    expect(version(join(dir, "back", "catalog.sqlite"))).toBe(27);

    const saved = await saveBackup(path);
    restoreBackup(saved, join(dir, "restored"));
    const c = await bench(join(dir, "restored", "catalog.sqlite"));
    expect(c.feed(p, { waiting: true }).events).toEqual([]);
    c.store.close();
    // A backup that names this schema but has no such table is refused.
    const file = join(saved, "catalog.sqlite");
    const broken = new DatabaseSync(file);
    broken.exec("DROP TABLE acknowledgement");
    broken.close();
    const manifest = JSON.parse(readFileSync(join(saved, "manifest.json"), "utf8"));
    manifest.database = createHash("sha256").update(readFileSync(file)).digest("hex");
    writeFileSync(join(saved, "manifest.json"), JSON.stringify(manifest));
    expect(() => restoreBackup(saved, join(dir, "broken"))).toThrow(
      "no such table: acknowledgement",
    );
    const out = join(dir, "export");
    await exportCatalog(dir, out);
    expect(JSON.parse(readFileSync(join(out, "acknowledgements.json"), "utf8"))).toEqual({
      version: 1,
      acknowledgements: [{ projectId: p, event, agent: "Coordinator", at: expect.any(String) }],
      alerts: [],
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("what the owner decides about a requirement is news, and a proposal waits on them (PH-7, B62)", async () => {
  const { store, add, act, ask, get } = await bench();
  const p = add("Feed", "FD");
  const need = act(p, {
    type: "requirement",
    fields: { title: "Audio plays without gaps", criteria: [{ text: "An hour without a gap" }] },
  });
  const id = act(p, { type: "create", fields: { kind: "Issue", title: "Buffer" }, cites: [need] });
  act(p, { type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, "Builder");
  act(p, { type: "review", id, note: "Done" }, "Builder");
  const { cursor } = ask(p, "feed") as Feed;
  const [check] = [...requests(get(p)).keys()];
  act(p, {
    type: "verify",
    requests: [check],
    requirements: [{ id: need, wording: 2, met: false, unmet: [1] }],
    note: "It stops after ten minutes",
  });
  const since = (more: object = {}) =>
    (ask(p, "feed", { after: cursor, ...more }) as Feed).events as unknown as Record<
      string,
      unknown
    >[];
  expect(since().find((e) => e.type === "requirement")).toMatchObject({
    kind: "decision",
    act: "fail",
    id: need,
    key: "FD-R1",
    title: "Audio plays without gaps",
    unmet: [1],
    note: "It stops after ten minutes",
    to: null,
    state: "info",
  });
  // A proposal waits on the owner until it is settled, and can be dealt with.
  const proposed = ask(p, "propose", {
    expectedRevision: get(p).revision,
    title: "It says why it stopped",
    why: "The owner asked twice",
  });
  expect(proposed).toMatchObject({ ok: true });
  const [waits] = since({ waiting: true });
  expect(waits).toMatchObject({ type: "requirement", act: "propose", to: "owner" });
  expect(ask(p, "acknowledge", { id: waits?.id, event: waits?.event })).toMatchObject({
    ok: true,
    key: "FD-R2",
    acknowledged: { by: "Coordinator" },
  });
  expect(since({ waiting: true })).toEqual([]);
  const proposal = waits?.event;
  act(p, { type: "settle", id: waits?.id, proposal, outcome: "accept", read: proposal });
  expect(since().find((e) => e.event === waits?.event)).toMatchObject({
    state: "settled",
    settled: { type: "settle", by: "Owner" },
  });
  store.close();
});
