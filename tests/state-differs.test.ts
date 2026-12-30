import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { savedStates } from "../apps/desktop/states";
import { event, type Project } from "../packages/contracts";
import { listSince, revisionsOf } from "../packages/core/since";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { digestOf, perBlock } from "../packages/sqlite/state";

/* A saved state that isn't what the history gives is said, and never used in silence (B160, PH-66). */
let dir = "";
let path = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "state-"));
  path = join(dir, "catalog.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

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
/** Two projects: Shed with an issue that has notes in more than one block, and Radio. */
async function make(file: string) {
  const store = await openCatalog(file);
  const add = (title: string) =>
    store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title } }).id;
  const [id, other] = [add("Shed"), add("Radio")];
  const issue = write(store, id, { type: "create", fields: { kind: "Issue", title: "Hinge" } });
  for (let n = 0; n < perBlock + 10; n++)
    write(store, id, { type: "comment", id: issue, note: `Note ${n}` });
  store.close();
  return { id, other, issue };
}
/** Made once, since it is some hundred writes. */
let first = "";
let ids: Awaited<ReturnType<typeof make>>;
beforeAll(async () => {
  first = mkdtempSync(join(tmpdir(), "state-first-"));
  ids = await make(join(first, "catalog.sqlite"));
});
afterAll(() => rmSync(first, { recursive: true, force: true }));
function made() {
  copyFileSync(join(first, "catalog.sqlite"), path);
  return ids;
}
function write(store: Store, projectId: string, action: object) {
  const [requestId, expectedRevision] = [uuid(), store.get(projectId)?.revision ?? 0];
  store.work({ projectId, requestId, expectedRevision, action }, "desktop-owner");
  return requestId;
}
/** What the history gives, read by nobody but this test. */
const given = (id: string) =>
  raw((db) =>
    db
      .prepare("SELECT record FROM history WHERE projectId=? ORDER BY revision")
      .all(id)
      .map((row) => event.parse(JSON.parse(String(row.record)))),
  );
const state = (id: string, file = path) =>
  raw((db) => {
    const row = db.prepare("SELECT revision,wrong FROM state WHERE projectId=?").get(id);
    return row && { ...row, wrong: row.wrong && JSON.parse(String(row.wrong)).revision };
  }, file);
/** Changes the lines of a block. With a new digest it can be seen only beside the history. */
const lines = (id: string, block: number, change: (lines: string) => string, sealed = false) =>
  raw((db) => {
    const at = "WHERE projectId=? AND block=?";
    const had = String(db.prepare(`SELECT lines FROM state_block ${at}`).get(id, block)?.lines);
    const now = change(had);
    expect(now).not.toBe(had);
    db.prepare(`UPDATE state_block SET lines=? ${at}`).run(now, id, block);
    if (sealed)
      db.prepare(`UPDATE state_block SET digest=? ${at}`).run(digestOf(id, block, now), id, block);
  });
const run = (sql: string) => (id: string) => raw((db) => void db.prepare(sql).run(id));
const said = (text: string) => text.replace("Note 3", "Note x");
const firstLine = (text: string) => `${text.slice(0, text.indexOf(",\n"))}]`;

const seenAtOnce: [string, (id: string) => void, number][] = [
  ["a line says something else", (id) => lines(id, 0, said), 1],
  ["a later block says something else", (id) => lines(id, 1, (t) => `${t} `), perBlock + 1],
  ["a line isn't JSON", (id) => lines(id, 0, (t) => t.replace("{", ""), true), 1],
  ["a block is something else", (id) => lines(id, 1, () => "[7]", true), perBlock + 2],
  ["a block has a line too few", (id) => lines(id, 1, firstLine, true), perBlock + 2],
  ["a block is gone", run("DELETE FROM state_block WHERE projectId=? AND block=0"), 1],
  ["the last block is gone", run("DELETE FROM state_block WHERE projectId=? AND block=1"), 257],
  ["the state is behind", run("UPDATE state SET revision=9 WHERE projectId=?"), 10],
  [
    "there is no state",
    (id) => {
      run("DELETE FROM state_block WHERE projectId=?")(id);
      run("DELETE FROM state WHERE projectId=?")(id);
    },
    1,
  ],
];
for (const [what, damage, from] of seenAtOnce)
  test(`it is seen as the project is read when ${what}`, async () => {
    const { id, other, issue } = made();
    damage(id);
    const history = given(id);
    const store = await openCatalog(path);
    let heard = 0;
    store.onSaved(() => heard++);
    // In the first answer already, which has the right entries all the same.
    const news = listSince(store, {});
    expect(news.differs).toEqual([{ id, title: "Shed" }]);
    expect(news.unread).toBeUndefined();
    expect(news.projects.find((p) => p.id === id)?.history).toEqual(history);
    expect(heard).toBe(1);
    expect(state(id)).toMatchObject({ wrong: from });
    expect((store.get(id) as Project).history).toEqual(history);
    expect((store.all() as Project[]).find((p) => p.id === id)?.history).toEqual(history);
    // Work goes on. The history gets it, and what is saved beside it is left as it was found.
    const before = raw((db) => db.prepare("SELECT * FROM state_block").all());
    write(store, id, { type: "comment", id: issue, note: "Still here" });
    expect(raw((db) => db.prepare("SELECT * FROM state_block").all())).toEqual(before);
    write(store, other, { type: "create", fields: { kind: "Issue", title: "Dial" } });
    expect(state(other)).toEqual({ revision: 2, wrong: null });
    store.close();
    // Nobody has to find it again after a start, and nothing puts it right in silence.
    const again = await openCatalog(path);
    expect(again.differs()).toEqual([{ id, title: "Shed" }]);
    expect((again.get(id) as Project).history).toEqual(given(id));
    // Only the owner's word does.
    const states = savedStates(again);
    expect(await states.answer({ type: "rebuild", ids: [id] })).toEqual({ differs: [] });
    expect(listSince(again, {}).differs).toBeUndefined();
    expect(state(id)).toEqual({ revision: history.length + 1, wrong: null });
    expect((again.get(id) as Project).history).toEqual(given(id));
    again.close();
    const last = await openCatalog(path);
    expect(last.differs()).toEqual([]);
    expect((last.get(id) as Project).history).toEqual(given(id));
    last.close();
  });

test("a state that only the history can prove wrong is found when Hub compares the two", async () => {
  const { id } = made();
  lines(id, 0, said, true);
  const store = await openCatalog(path);
  // The quick check can't see it: each block is as someone wrote it.
  expect((store.get(id) as Project).history).not.toEqual(given(id));
  expect(store.differs()).toEqual([]);
  let heard = 0;
  store.onSaved(() => heard++);
  await store.compareStates(0);
  // Note 3 is the sixth entry, and everyone who shows the project hears of it.
  expect([state(id), heard]).toEqual([{ revision: perBlock + 12, wrong: 6 }, 1]);
  expect(store.differs()).toEqual([{ id, title: "Shed", changed: true }]);
  // What was read from it before is forgotten.
  expect((store.get(id) as Project).history).toEqual(given(id));
  store.close();
});

/** What Hub kept of the saved states that were replaced. */
const kept = () =>
  readdirSync(`${path}.backups`)
    .filter((name) => name.startsWith("saved-state-"))
    .map((name) => JSON.parse(readFileSync(join(`${path}.backups`, name), "utf8")));
const rows = (id: string) =>
  raw((db) =>
    db
      .prepare("SELECT block,lines,digest FROM state_block WHERE projectId=? ORDER BY block")
      .all(id)
      .map((row) => ({ ...row })),
  );

test("a history that changed on the disk is said, and the better copy is kept (PH-141)", async () => {
  const { id } = made();
  const [before, was] = [rows(id), given(id)];
  // One letter of the sixth entry, as a disk can do it. It is an entry as good as any.
  raw((db) =>
    db
      .prepare(
        "UPDATE history SET record=replace(record,'Note 3','Nose 3') WHERE projectId=? AND revision=6",
      )
      .run(id),
  );
  const store = await openCatalog(path);
  await store.compareStates(0);
  expect(store.differs()).toEqual([{ id, title: "Shed", changed: true }]);
  store.close();
  // That is still known after a start.
  const again = await openCatalog(path);
  const states = savedStates(again);
  const said = [{ id, title: "Shed", changed: true }];
  expect(await states.answer({ type: "check" })).toEqual({ differs: said });
  expect(await states.answer({ type: "rebuild", ids: [id] })).toEqual({ differs: [] });
  expect((again.get(id) as Project).history).toEqual(given(id));
  again.close();
  // Both are there to compare, and all of the old one as Hub had it.
  expect(kept()).toMatchObject([
    {
      project: { id, title: "Shed", key: expect.stringMatching(/^[A-Z]/) },
      differs: [{ revision: 6, state: was[5], history: { work: { note: "Nose 3" } } }],
      blocks: before,
    },
  ]);
  expect(kept()[0].blocks).toEqual(before);
  expect(kept()[0].differs).toHaveLength(1);
});

test("a state that was damaged itself is kept too, and nothing is said of the history (PH-141)", async () => {
  const { id } = made();
  lines(id, 0, said);
  const before = rows(id);
  const store = await openCatalog(path);
  expect(listSince(store, {}).differs).toEqual([{ id, title: "Shed" }]);
  expect(store.rebuildState(id)).toBe(true);
  store.close();
  // What it said can't be told from its damage, so only the rows are there.
  expect(kept()).toMatchObject([{ differs: [], blocks: before }]);
});

test("a state that can't be kept isn't replaced (PH-141)", async () => {
  const { id } = made();
  lines(id, 0, said, true);
  const store = await openCatalog(path);
  await store.compareStates(0);
  const before = rows(id);
  writeFileSync(`${path}.backups`, "in the way");
  const differs = [{ id, title: "Shed", changed: true }];
  const states = savedStates(store);
  expect(await states.answer({ type: "rebuild", ids: [id] })).toEqual({ differs, why: "failed" });
  expect(rows(id)).toEqual(before);
  rmSync(`${path}.backups`);
  expect(await states.answer({ type: "rebuild", ids: [id] })).toEqual({ differs: [] });
  expect(kept()).toHaveLength(1);
  store.close();
});

test("the comparison finds what is too much in a state as well", async () => {
  const { id, other } = made();
  // One more line than there are entries, and the numbers say so.
  lines(other, 0, (text) => `${text.slice(0, -1)},{}]`, true);
  run("UPDATE state SET revision=2 WHERE projectId=?")(other);
  run(
    "INSERT INTO state_block SELECT projectId,7,lines,digest FROM state_block WHERE projectId=? AND block=1",
  )(id);
  const store = await openCatalog(path);
  await store.compareStates(0);
  expect(store.differs().map(({ title }) => title)).toEqual(["Shed", "Radio"]);
  store.close();
});

test("a write never seals damage in the last block", async () => {
  const { id, issue } = made();
  const store = await openCatalog(path);
  const history = (store.get(id) as Project).history;
  // It is read by now, and nobody reads it again before the write.
  lines(id, 1, (text) => text.replace("Note 260", "Note x"));
  const stored = raw((db) => db.prepare("SELECT * FROM state_block").all());
  write(store, id, { type: "comment", id: issue, note: "One more" });
  expect(store.differs()).toEqual([{ id, title: "Shed" }]);
  expect(raw((db) => db.prepare("SELECT * FROM state_block").all())).toEqual(stored);
  expect(given(id).slice(0, -1)).toEqual(history);
  expect((store.get(id) as Project).history).toEqual(given(id));
  store.close();
});

test("a window reads a project whole again once its saved state was found to differ", async () => {
  const { id } = made();
  lines(id, 0, said, true);
  const store = await openCatalog(path);
  const had = listSince(store, {}).projects;
  await store.compareStates(0);
  // Its revision is the same, so the answer has only the word.
  const news = listSince(store, revisionsOf(had));
  expect(news).toMatchObject({ projects: [], differs: [{ id, title: "Shed" }] });
  const rest = had.filter((p) => p.id !== id);
  expect(listSince(store, revisionsOf(rest)).projects[0]?.history).toEqual(given(id));
  store.close();
});

test("a backup of a catalog with a wrong state is made, says so, and comes back", async () => {
  const { id } = made();
  lines(id, 0, said, true);
  const store = await openCatalog(path);
  const found: string[] = [];
  const saved = await saveBackup(path, "manual", (one) => {
    found.push(one);
    return store.doubt(one);
  });
  expect(found).toEqual([id]);
  expect(store.differs()).toEqual([{ id, title: "Shed", changed: true }]);
  store.close();
  expect(state(id, join(saved, "catalog.sqlite"))).toMatchObject({ wrong: 6 });
  restoreBackup(saved, join(dir, "back"));
  const back = await openCatalog(join(dir, "back", "catalog.sqlite"));
  expect(back.differs()).toEqual([{ id, title: "Shed", changed: true }]);
  expect((back.get(id) as Project).history).toEqual(given(id));
  expect(back.rebuildState(id)).toBe(true);
  expect((back.get(id) as Project).history).toEqual(given(id));
  back.close();
});

test("a project whose history can't be read goes on from its state, which isn't rebuilt", async () => {
  const { id, other } = made();
  const history = given(id);
  raw((db) =>
    db.prepare(`UPDATE history SET record='{"broken":1}' WHERE projectId=? AND revision=5`).run(id),
  );
  const store = await openCatalog(path);
  await store.compareStates(0);
  expect(state(id)).toMatchObject({ wrong: null });
  const differs = [{ id, title: "Shed", damaged: true }];
  const news = listSince(store, {});
  expect(news.unread).toBeUndefined();
  expect(news.differs).toEqual(differs);
  expect(news.projects.map((p) => p.id)).toEqual([other, id]);
  expect(news.projects.at(-1)?.history).toEqual(history);
  const stored = raw((db) => db.prepare("SELECT * FROM state_block").all());
  expect(await savedStates(store).answer({ type: "rebuild", ids: [id] })).toEqual({
    ...{ differs, why: "failed" },
  });
  expect(raw((db) => db.prepare("SELECT * FROM state_block").all())).toEqual(stored);
  store.close();
});

test("the comparison goes in pieces, sees what is written meanwhile, and ends with the store", async () => {
  const { id, issue } = made();
  const store = await openCatalog(path);
  const all = store.compareStates(1);
  write(store, id, { type: "comment", id: issue, note: "Meanwhile" });
  await all;
  expect(store.differs()).toEqual([]);
  const cut = store.compareStates(1);
  store.close();
  await cut;
});

test("a project that is out of Hub isn't named, and is once it is back (B145)", async () => {
  const { id } = made();
  lines(id, 0, said);
  const store = await openCatalog(path);
  store.remove(id);
  await store.compareStates(0);
  expect(store.differs()).toEqual([]);
  expect((store.putBack(id) as Project).history).toEqual(given(id));
  expect(store.differs()).toEqual([{ id, title: "Shed" }]);
  store.close();
});

test("nobody asks for anything else than the look and the rebuild", async () => {
  const store = await openCatalog(path);
  const states = savedStates(store);
  expect(await states.answer({ type: "check" })).toEqual({ differs: [] });
  for (const input of [undefined, {}, { type: "rebuild" }, { type: "check", ids: [] }])
    await expect(states.answer(input)).rejects.toThrow();
  store.close();
});
