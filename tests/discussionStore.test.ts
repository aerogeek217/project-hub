import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { tools } from "../packages/contracts/clients";
import {
  type DiscussionInput,
  discussionLimits,
  type Voice,
} from "../packages/contracts/discussions";
import { dispatch } from "../packages/core/clients";
import { discussionDesk } from "../packages/core/discussionDesk";
import { DiscussionError, linkedTo, readDiscussion } from "../packages/core/discussions";
import { WorkError, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

/* Discussions in a synthetic catalog (PH-12). */
const owner: Voice = { kind: "Owner" };
const agent = (name: string): Voice => ({ kind: "Agent", name, grant: `g-${name}`, session: "s1" });
const systems = agent("Systems");
const flight = agent("Flight");
const worker = { kind: "Agent", name: "Systems" } as const;
const question: DiscussionInput = {
  type: "start",
  kind: "question",
  subject: "Who owns the airspeed signal?",
  body: "Which units, and how often does it update?",
  to: { kind: "Agent", name: "Systems" },
  audience: "project",
};
const say = (body: string, to: string | null = null): DiscussionInput => ({
  type: "reply",
  body,
  to,
});
const uuid = () => crypto.randomUUID();

async function bench(path = ":memory:") {
  const store = await openCatalog(path);
  const add = (title: string, key: string) =>
    store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title, key } }).id;
  const get = (id: string) => store.get(id) as Project;
  const work = (projectId: string, action: object, client = "owner", name?: string) =>
    store.work(
      { projectId, requestId: uuid(), expectedRevision: get(projectId).revision, action },
      client,
      name,
    );
  const client = (by: Voice) => (by.kind === "Owner" ? "desktop-owner" : `${by.grant}/s1`);
  /** Writes to a discussion, or starts one with null, and gives the request's ID. */
  const act = (
    projectId: string,
    discussion: string | null,
    action: DiscussionInput,
    by: Voice = owner,
    more: object = {},
  ) => {
    const requestId = uuid();
    store.discuss({ projectId, requestId, discussion, action, ...more }, client(by), by);
    return requestId;
  };
  const read = (projectId: string, id: string) => {
    const entries = store.discussions(projectId).find((d) => d[0]?.id === id);
    if (!entries) throw Error("No such discussion");
    return readDiscussion(entries);
  };
  const followUp = (projectId: string, title = "Publish airspeed in knots", more: object = {}) => ({
    item: {
      expectedRevision: get(projectId).revision,
      fields: { kind: "Issue", title },
      ...more,
    },
  });
  return { store, add, get, work, act, read, followUp, client };
}
const folder = () => mkdtempSync(join(tmpdir(), "hub-discussion-"));
const version = (file: string) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare("PRAGMA user_version").get()?.user_version;
  } finally {
    db.close();
  }
};

test("a restart finds the thread, its links, what is open and what was decided (PH-12)", async () => {
  const dir = folder();
  const path = join(dir, "catalog.sqlite");
  try {
    const first = await bench(path);
    const p = first.add("Demo", "DE");
    // No item, claim or work session exists.
    const id = first.act(p, null, question);
    const one = first.act(p, id, say("Systems does, in knots."), systems);
    first.act(p, id, say("At 50 Hz?", one), flight);
    first.act(p, id, { type: "acknowledge", message: one });
    const open = first.act(p, null, { ...question, subject: "Which bus?" } as DiscussionInput);
    first.work(p, { type: "create", fields: { kind: "Issue", title: "Air data" } });
    const item = [...workspace(first.get(p)).items.keys()][0] as string;
    first.act(p, id, { type: "link", item });
    const settle = (seen: number, text: string): DiscussionInput => ({
      type: "resolve",
      text,
      rationale: "Systems publishes it already",
      seen,
    });
    const wrong = first.act(p, id, settle(5, "Systems, in metres per second"));
    first.act(p, id, { type: "reopen", resolution: wrong, reason: "The unit is wrong" });
    first.act(p, id, settle(7, "Systems, in knots at 50 Hz"));
    const before = [first.read(p, id), first.read(p, open)];
    first.store.close();

    const again = await bench(path);
    expect([again.read(p, id), again.read(p, open)]).toEqual(before);
    const d = again.read(p, id);
    expect(d.messages.map((m) => [m.number, m.by.kind, m.to && m.to === one])).toEqual([
      [1, "Owner", null],
      [2, "Agent", false],
      [3, "Agent", true],
    ]);
    expect(d.messages[1]).toMatchObject({ id: one, answer: false, acknowledged: [owner] });
    expect(d).toMatchObject({ state: "resolved", items: [{ id: item, created: false }] });
    expect(d.resolution?.text).toBe("Systems, in knots at 50 Hz");
    // What was decided first is still on record, with why it no longer stands.
    expect(d.resolutions[0]).toMatchObject({
      text: "Systems, in metres per second",
      ended: { how: "reopened", reason: "The unit is wrong" },
    });
    expect(again.read(p, open).state).toBe("open");
    again.store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a request sent again writes nothing more, and one ID means one thing (PH-12)", async () => {
  const { store, add, get, work, read, client } = await bench();
  const p = add("Demo", "DE");
  const send = (command: object, by: Voice = owner) =>
    store.discuss({ projectId: p, ...command }, client(by), by);
  const started = { requestId: uuid(), discussion: null, action: question };
  const { entry } = send(started);
  expect(send(started).entry).toEqual(entry);
  const id = started.requestId;
  const reply = { requestId: uuid(), discussion: id, action: say("Systems does.") };
  const first = send(reply, systems);
  // The same agent from a later session, after somebody else wrote.
  send({ requestId: uuid(), discussion: id, action: say("Thanks") }, flight);
  const retry = store.discuss({ projectId: p, ...reply }, "g-Systems/s2", {
    ...systems,
    session: "s2",
  } as Voice);
  expect(retry.entry).toEqual(first.entry);
  expect(read(p, id).messages).toHaveLength(3);

  const conflict = expect.objectContaining({ why: "replayed" });
  // Another text, another writer or another discussion under a used ID.
  expect(() => send({ ...reply, action: say("Flight does.") }, systems)).toThrow(conflict);
  expect(() => send(reply, flight)).toThrow(conflict);
  expect(() => send({ ...started, requestId: reply.requestId })).toThrow(conflict);
  // An ID an ordinary work write used.
  const used = uuid();
  store.work(
    {
      projectId: p,
      requestId: used,
      expectedRevision: get(p).revision,
      action: { type: "create", fields: { kind: "Issue", title: "Sweep" } },
    },
    "owner",
  );
  expect(() => send({ requestId: used, discussion: null, action: question })).toThrow(conflict);
  work(p, { type: "comment", id: used, note: "Still works" });
  // And the other way round: other writes can't take an ID a discussion used.
  const taken = (requestId: string) =>
    store.work(
      {
        projectId: p,
        requestId,
        expectedRevision: get(p).revision,
        action: { type: "create", fields: { kind: "Issue", title: "Second" } },
      },
      "owner",
    );
  const made = uuid();
  const item = { expectedRevision: get(p).revision, fields: { kind: "Issue", title: "Sweep" } };
  send({ requestId: made, discussion: id, action: { type: "followUp" }, item });
  for (const requestId of [id, reply.requestId, made])
    expect(() => taken(requestId)).toThrow(conflict);
  expect(() =>
    store.save({
      version: 2,
      requestId: reply.requestId,
      expectedRevision: 0,
      fields: { title: "Third" },
    }),
  ).toThrow(conflict);
  expect(store.discussions(p)).toHaveLength(1);
  store.close();
});

test("a follow-up is created once, with its source, or not at all (PH-12)", async () => {
  const { store, add, get, act, read, followUp, client } = await bench();
  const p = add("Demo", "DE");
  const id = act(p, null, question);
  const requestId = uuid();
  const command = { projectId: p, requestId, discussion: id, action: { type: "followUp" } };
  const made = store.discuss({ ...command, ...followUp(p) }, client(owner), owner);
  const items = () => [...workspace(get(p)).items.values()];
  expect(items()).toMatchObject([
    { id: requestId, title: "Publish airspeed in knots", stage: "To do", lease: null },
  ]);
  expect(made.project?.revision).toBe(get(p).revision);
  expect(read(p, id).items).toMatchObject([{ id: requestId, created: true, by: owner }]);
  // Found from the item as well.
  expect(linkedTo(store.discussions(p).map(readDiscussion), requestId).map((d) => d.id)).toEqual([
    id,
  ]);

  // The reply was lost: the same request, also at the project's newer revision.
  const at = get(p).revision;
  const retry = store.discuss({ ...command, ...followUp(p) }, client(owner), owner);
  expect(retry).toMatchObject({ entry: made.entry, project: { revision: at } });
  expect(items()).toHaveLength(1);
  expect(read(p, id).items).toHaveLength(1);

  // Refused by the ordinary rules for work: neither the item nor the entry is left.
  const entries = () => JSON.stringify(store.discussions(p));
  const before = entries();
  const stale = { item: { expectedRevision: at - 1, fields: { kind: "Issue", title: "Late" } } };
  expect(() => act(p, id, { type: "followUp" }, owner, stale)).toThrow("Conflict");
  const orphan = { item: { expectedRevision: at, fields: { kind: "Subtask", title: "Alone" } } };
  expect(() => act(p, id, { type: "followUp" }, owner, orphan)).toThrow(WorkError);
  // Without an item there is nothing to create, and nothing else takes one.
  expect(() => act(p, id, { type: "followUp" })).toThrow();
  expect(() => act(p, id, say("Hello"), owner, followUp(p))).toThrow();
  expect(entries()).toBe(before);
  expect(get(p).revision).toBe(at);
  store.close();
});

test("a full discussion creates no item (PH-12)", async () => {
  const { store, add, get, act, followUp } = await bench();
  const p = add("Demo", "DE");
  const id = act(p, null, question);
  for (let i = 0; i < discussionLimits.items; i++)
    act(p, id, { type: "followUp" }, owner, followUp(p, `Step ${i}`));
  const at = get(p).revision;
  expect(() => act(p, id, { type: "followUp" }, owner, followUp(p, "One more"))).toThrow(
    DiscussionError,
  );
  expect(get(p).revision).toBe(at);
  store.close();
});

test("an agent's follow-up waits in triage, as its findings do (PH-12)", async () => {
  const { store, add, get, act, followUp } = await bench();
  const p = add("Demo", "DE");
  const id = act(p, null, question, systems);
  const item = act(p, id, { type: "followUp" }, systems, followUp(p));
  expect(workspace(get(p)).items.get(item)).toMatchObject({
    suggestion: "open",
    // It says that something needs doing (B64).
    origin: "report",
    lane: "Later",
    creator: { kind: "Agent", name: "Systems" },
  });
  expect(get(p).history.at(-1)).toMatchObject({ actor: "Agent", agent: "Systems", session: "s1" });
  store.close();
});

test("talking about work changes none of it, and makes no other write stale (PH-12)", async () => {
  const { store, add, get, work, act } = await bench();
  const p = add("Demo", "DE");
  const other = add("Other", "OT");
  work(p, { type: "create", fields: { kind: "Issue", title: "Air data" } });
  const item = [...workspace(get(p)).items.keys()][0] as string;
  work(p, { type: "claim", id: item, worker }, "g-Systems/s1", "Systems");
  const before = JSON.stringify([get(p), get(other)]);
  const at = get(p).revision;
  const id = act(p, null, question);
  act(p, id, say("Systems does."), systems);
  act(p, id, { type: "link", item });
  act(p, id, { type: "resolve", text: "Systems", rationale: "It publishes it", seen: 3 });
  // Neither project moved: stage, lease, dependencies and history are as they were.
  expect(JSON.stringify([get(p), get(other)])).toBe(before);
  // So the worker's next write, at the revision it knew, goes through.
  const ask = (operation: string, payload: object) =>
    dispatch(
      store,
      { client: "g-Systems/s1", projectId: p, write: true, name: "Systems", full: false },
      { schemaVersion: 1, requestId: uuid(), operation, payload },
    );
  expect(ask("progress", { id: "DE-1", expectedRevision: at, note: "Going on" })).toMatchObject({
    ok: true,
  });
  // Comments, ideas and handoffs go on as before.
  work(p, { type: "comment", id: item, note: "Looks right" });
  expect(ask("idea", { expectedRevision: at + 2, title: "Log it" })).toMatchObject({ ok: true });
  expect(
    ask("handoff", {
      id: "DE-1",
      expectedRevision: at + 3,
      note: "Yours",
      recipient: "Alex",
      kind: "Human",
    }),
  ).toMatchObject({ ok: true });
  expect(
    get(p)
      .history.slice(-4)
      .map((e) => e.work?.type),
  ).toEqual(["progress", "comment", "create", "handoff"]);
  expect(store.discussions(p)[0]).toHaveLength(4);
  store.close();
});

test("a discussion belongs to one project, and two writers at once both land (PH-12)", async () => {
  const dir = folder();
  const path = join(dir, "catalog.sqlite");
  try {
    const a = await bench(path);
    const b = await bench(path);
    const p = a.add("Demo", "DE");
    const other = a.add("Other", "OT");
    const id = a.act(p, null, question);
    expect(a.store.discussions(other)).toEqual([]);
    expect(() => a.act(other, id, say("Wrong place"))).toThrow("Conflict");
    expect(() => a.act("missing", null, question)).toThrow("Conflict");
    expect(() => a.act(p, uuid(), say("Nowhere"))).toThrow("Conflict");
    // An item of another project can't be linked.
    a.work(other, { type: "create", fields: { kind: "Issue", title: "Elsewhere" } });
    const far = [...workspace(a.get(other)).items.keys()][0] as string;
    expect(() => a.act(p, id, { type: "link", item: far })).toThrow(DiscussionError);
    // Both read revision 1, and neither reply is lost.
    a.act(p, id, say("Systems does."), systems);
    b.act(p, id, say("I think Flight does."), flight);
    expect(a.read(p, id).messages.map((m) => m.body)).toEqual([
      "Which units, and how often does it update?",
      "Systems does.",
      "I think Flight does.",
    ]);
    a.store.close();
    b.store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the window writes as the owner and is told why it was refused (PH-12)", async () => {
  const { store, add, read, act } = await bench();
  const p = add("Demo", "DE");
  const desk = discussionDesk(store);
  const write = (discussion: string | null, action: object, more: object = {}) =>
    desk({
      type: "write",
      command: { projectId: p, requestId: uuid(), discussion, action, ...more },
    });
  const kept = { receipts: [], dealt: [], watches: [] };
  expect(desk({ type: "read", projectId: p })).toEqual({ ok: true, discussions: [], kept });
  const started = write(null, question);
  expect(started).toMatchObject({ ok: true, discussions: [[{ type: "start", by: owner }]] });
  const id = store.discussions(p)[0]?.[0]?.id as string;
  // Someone wrote after the owner read it.
  act(p, id, say("One more thing"), flight);
  const settle = { type: "resolve", text: "Systems", rationale: "It publishes it", seen: 1 };
  // The window has words of its own for that. Those for agents stay with them.
  expect(write(id, settle)).toEqual({ ok: false, reason: "changed" });
  expect(write(id, { ...settle, seen: 2 })).toMatchObject({ ok: true });
  expect(read(p, id).resolution?.by).toEqual(owner);
  const made = write(
    id,
    { type: "followUp" },
    {
      item: { expectedRevision: 1, fields: { kind: "Issue", title: "Publish it" } },
    },
  );
  expect(made).toMatchObject({ ok: true, project: { revision: 2 } });
  // Malformed, unknown, hidden characters, and a voice of its own choosing.
  const refused = (reason: string) => expect.objectContaining({ ok: false, reason });
  expect(desk({ type: "read", projectId: "missing" })).toEqual(refused("conflict"));
  expect(desk({ type: "erase", projectId: p })).toEqual(refused("invalid"));
  expect(write(id, { ...say("Hi"), by: systems })).toEqual(refused("invalid"));
  expect(write(id, say("Pay \u202Eeno"))).toMatchObject({
    reason: "invalid",
    why: expect.stringContaining("hidden"),
  });
  expect(
    write(
      id,
      { type: "followUp" },
      {
        item: { expectedRevision: 2, fields: { kind: "Subtask", title: "Alone" } },
      },
    ),
  ).toEqual(refused("invalid"));
  // Agents have tools of their own (PH-13). This way in writes as the owner, so it is no desktop method.
  expect(tools.desktop.safeParse({ method: "discuss" }).success).toBe(false);
  store.close();
});

test("a v26 catalog upgrades after a backup, and rolls back whole (PH-12)", async () => {
  const dir = folder();
  const path = join(dir, "catalog.sqlite");
  try {
    const made = await bench(path);
    const p = made.add("Demo", "DE");
    made.work(p, { type: "create", fields: { kind: "Issue", title: "Air data" } });
    const original = made.get(p);
    made.store.close();
    const old = new DatabaseSync(path);
    old.exec("DROP TABLE discussion; PRAGMA user_version=26");
    old.close();
    const upgraded = await bench(path);
    expect(upgraded.get(p)).toEqual(original);
    expect(upgraded.store.discussions(p)).toEqual([]);
    upgraded.act(p, null, question);
    upgraded.store.close();
    expect(version(path)).toBe(43);
    const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
    expect(backups).toHaveLength(1);
    restoreBackup(join(`${path}.backups`, backups[0] as string), join(dir, "back"));
    expect(version(join(dir, "back", "catalog.sqlite"))).toBe(26);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a backup and an export keep every discussion (PH-12)", async () => {
  const dir = folder();
  const path = join(dir, "catalog.sqlite");
  try {
    const made = await bench(path);
    const p = made.add("Demo", "DE");
    const id = made.act(p, null, question);
    made.act(p, id, say("Systems does.\n# Not a heading"), systems);
    made.act(p, id, { type: "resolve", text: "Systems", rationale: "It publishes it", seen: 2 });
    const all = made.store.discussions(p);
    made.store.close();
    const saved = await saveBackup(path);
    const manifest = JSON.parse(readFileSync(join(saved, "manifest.json"), "utf8"));
    expect(manifest).toMatchObject({ schema: 43 });
    restoreBackup(saved, join(dir, "restored"));
    const restored = await bench(join(dir, "restored", "catalog.sqlite"));
    expect(restored.store.discussions(p)).toEqual(all);
    restored.store.close();
    const out = join(dir, "export");
    await exportCatalog(dir, out);
    expect(JSON.parse(readFileSync(join(out, "discussions.json"), "utf8"))).toEqual({
      version: 1,
      discussions: [{ projectId: p, entries: all[0] }],
      receipts: [],
      watches: [],
    });
    const markdown = readdirSync(out).find((n) => n.endsWith(".md")) as string;
    const text = readFileSync(join(out, markdown), "utf8");
    expect(text).toContain("    question · Who owns the airspeed signal? · resolved");
    // A message can't write a heading of its own.
    expect(text).toMatch(/^ {4}.*# Not a heading$/m);
    expect(text).not.toMatch(/^# Not a heading/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
