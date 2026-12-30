import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { savedStates } from "../apps/desktop/states";
import { event, type Project } from "../packages/contracts";
import { dispatch } from "../packages/core/clients";
import { listSince } from "../packages/core/since";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { saveBackup } from "../packages/sqlite/recovery";
import { digestOf, perBlock } from "../packages/sqlite/state";

/** Runs right after SQLite has made the copy of a backup, and before Hub compares it. */
let copied: (() => void) | undefined;
vi.mock("node:sqlite", async (original) => {
  const real = await original<typeof import("node:sqlite")>();
  return {
    ...real,
    backup: async (...of: Parameters<typeof real.backup>) => {
      const pages = await real.backup(...of);
      copied?.();
      return pages;
    },
  };
});

let dir = "";
let path = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "state-"));
  path = join(dir, "catalog.sqlite");
});
afterEach(() => {
  copied = undefined;
  rmSync(dir, { recursive: true, force: true });
});
const uuid = () => crypto.randomUUID();
type Store = Awaited<ReturnType<typeof openCatalog>>;
function raw<T>(run: (db: DatabaseSync) => T, file = path): T {
  const db = new DatabaseSync(file);
  try {
    return run(db);
  } finally {
    db.close();
  }
}
const add = (store: Store, title: string) =>
  store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title } }).id;
const act = (store: Store, projectId: string, action: object, requestId = uuid()) => {
  const expectedRevision = store.get(projectId)?.revision ?? 0;
  store.work({ projectId, requestId, expectedRevision, action }, "desktop-owner");
  return requestId;
};
const given = (id: string) =>
  raw((db) =>
    db
      .prepare("SELECT record FROM history WHERE projectId=? ORDER BY revision")
      .all(id)
      .map((row) => event.parse(JSON.parse(String(row.record)))),
  );
const closed = (store: Store) => {
  try {
    store.close();
  } catch {}
};

/** An agent keeps its work for four hours, since it said that it waits. */
async function waiting() {
  const store = await openCatalog(path);
  const id = add(store, "Shed");
  const issue = act(store, id, { type: "create", fields: { kind: "Issue", title: "Hinge" } });
  const call = (operation: string, payload: object) =>
    dispatch(
      store,
      { client: "g/s1", projectId: id, write: true, name: "Builder" },
      { schemaVersion: 1, requestId: uuid(), operation, payload },
    ) as { ok: boolean };
  const at = () => ({ id: issue, expectedRevision: store.get(id)?.revision });
  expect(call("claim", at()).ok).toBe(true);
  const said = call("progress", {
    ...{ ...at(), note: "The tests run" },
    wait: { for: "The long test run", minutes: 240 },
  });
  expect(said).toMatchObject({ ok: true });
  store.close();
  return { id, issue };
}
for (const [what, damage] of [
  ["whole", undefined],
  ["without its lines", "DELETE FROM state_block"],
  ["with another word in a line", `UPDATE state_block SET lines=replace(lines,'"wait"','"wart"')`],
] as const)
  test(`an agent whose access ended keeps nothing longer, with a saved state ${what}`, async () => {
    const { id, issue } = await waiting();
    if (damage) raw((db) => db.exec(damage));
    // As Hub starts, when nobody has access yet.
    const store = await openCatalog(path);
    store.endWaits(() => true);
    const item = workspace(store.get(id) as Project).items.get(issue);
    const differs = store.differs().length;
    closed(store);
    expect(differs).toBe(damage ? 1 : 0);
    expect(item).not.toHaveProperty("wait");
  });

test("Rebuild it stays done when a backup is being made meanwhile", async () => {
  const store = await openCatalog(path);
  const id = add(store, "Shed");
  act(store, id, { type: "create", fields: { kind: "Issue", title: "Hinge" } });
  store.close();
  raw((db) => db.exec("UPDATE state_block SET lines=replace(lines,'Hinge','Hanger')"));
  const again = await openCatalog(path);
  expect(listSince(again, {}).differs).toHaveLength(1);
  const states = savedStates(again);
  let rebuilt: unknown;
  // The owner chooses Back up now, and then Rebuild it while Hub compares the copy.
  copied = () => {
    rebuilt = states.answer({ type: "rebuild", ids: [id] });
  };
  await saveBackup(path, "manual", again.doubt);
  expect(await rebuilt).toEqual({ differs: [] });
  await again.compareStates(0);
  const differs = again.differs();
  again.close();
  expect(differs).toEqual([]);
});

test("each read sees that a row is another project's", async () => {
  const store = await openCatalog(path);
  const ids = ["Shed", "Radio"].map((title) => {
    const id = add(store, title);
    act(store, id, { type: "create", fields: { kind: "Issue", title: `Made for ${title}` } });
    return id;
  });
  store.close();
  raw((db) => {
    const [a, b] = ids.map((id) =>
      db.prepare("SELECT lines,digest FROM state_block WHERE projectId=?").get(id),
    );
    const put = db.prepare("UPDATE state_block SET lines=?,digest=? WHERE projectId=?");
    put.run(String(b?.lines), String(b?.digest), String(ids[0]));
    put.run(String(a?.lines), String(a?.digest), String(ids[1]));
  });
  const again = await openCatalog(path);
  const news = listSince(again, {});
  // An agent's or the owner's write goes on from there.
  const history = news.projects.find((p) => p.id === ids[0])?.history;
  const differs = again.differs().length;
  closed(again);
  expect(history).toEqual(given(String(ids[0])));
  expect(differs).toBe(2);
});

test("what a row of another project says never gets into the history", async () => {
  const store = await openCatalog(path);
  const ids = ["Shed", "Radio"].map((title) => {
    const id = add(store, title);
    act(store, id, { type: "create", fields: { kind: "Issue", title: `Made for ${title}` } });
    return id;
  });
  store.close();
  raw((db) => {
    const [a, b] = ids.map((id) =>
      db.prepare("SELECT lines,digest FROM state_block WHERE projectId=?").get(id),
    );
    const put = db.prepare("UPDATE state_block SET lines=?,digest=? WHERE projectId=?");
    put.run(String(b?.lines), String(b?.digest), String(ids[0]));
    put.run(String(a?.lines), String(a?.digest), String(ids[1]));
  });
  const again = await openCatalog(path);
  const shed = String(ids[0]);
  const call = (operation: string, payload: object) =>
    dispatch(
      again,
      { client: "g/s1", projectId: shed, write: true, name: "Builder" },
      { schemaVersion: 1, requestId: uuid(), operation, payload },
    ) as { ok: boolean; items?: { id: string }[]; revision: number };
  // An agent with access to Shed alone takes the first issue it is given there.
  const { items = [], revision } = call("list", {});
  call("claim", { id: items[0]?.id, expectedRevision: revision });
  await again.compareStates(0);
  closed(again);
  expect(JSON.stringify(given(shed))).not.toContain("Made for Radio");
});

/** Changes a word in the lines of a block, with a digest that fits, so that no read can see it. */
function reword(id: string, from: string, to: string, block = 0) {
  raw((db) => {
    const at = "FROM state_block WHERE projectId=? AND block=?";
    const now = String(db.prepare(`SELECT lines ${at}`).get(id, block)?.lines).replace(from, to);
    db.prepare("UPDATE state_block SET lines=?,digest=? WHERE projectId=? AND block=?").run(
      ...([now, digestOf(id, block, now), id, block] as const),
    );
  });
}
test("what was kept of a project doesn't stay once a later part of its state is damaged", async () => {
  const made = await openCatalog(path);
  const id = add(made, "Shed");
  const issue = act(made, id, { type: "create", fields: { kind: "Issue", title: "Hinge" } });
  for (let n = 0; n < perBlock; n++) act(made, id, { type: "comment", id: issue, note: `${n}` });
  made.close();
  reword(id, "Hinge", "Hanger");
  const store = await openCatalog(path);
  expect(JSON.stringify(store.get(id)?.history)).toContain("Hanger");
  // Another Hub adds an entry, and the block it is in is damaged then.
  const other = await openCatalog(path);
  act(other, id, { type: "comment", id: issue, note: "On" });
  closed(other);
  raw((db) => db.prepare("UPDATE state_block SET digest='x' WHERE block=1").run());
  expect(store.get(id)?.history).toEqual(given(id));
  expect(store.get(id)?.history).toEqual(given(id));
  store.close();
  // It saves more than a whole block of entries, which took a slow disk at GitHub half a minute.
}, 120_000);
test("an agent that knows an issue from a wrong state is given it again", async () => {
  const made = await openCatalog(path);
  const id = add(made, "Shed");
  const issue = act(made, id, { type: "create", fields: { kind: "Issue", title: "Hinge" } });
  made.close();
  reword(id, "Hinge", "Hanger");
  const store = await openCatalog(path);
  const inspect = (since?: number) =>
    dispatch(
      store,
      { client: "g/s7", projectId: id, write: true, name: "Builder" },
      { schemaVersion: 1, requestId: uuid(), operation: "inspect", payload: { id: issue, since } },
    );
  expect(inspect()).toMatchObject({ title: "Hanger" });
  // It has read all there is, so it gets only what is new.
  expect(inspect(2)).toMatchObject({ since: 2, activity: [] });
  await store.compareStates(0);
  const anew = inspect(2);
  expect(anew).toMatchObject({ title: "Hinge" });
  expect(anew).not.toHaveProperty("since");
  expect(inspect(2)).toMatchObject({ since: 2, activity: [] });
  store.close();
});
