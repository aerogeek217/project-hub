import { closeSync, mkdtempSync, openSync, readSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { listSince } from "../packages/core/since";
import { openCatalog } from "../packages/sqlite";
import { saveBackup } from "../packages/sqlite/recovery";

/* The saved state is broken in ways a disk or another program does. The history is whole each time (B160). */
let dir = "";
let path = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "state-"));
  path = join(dir, "catalog.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const uuid = () => crypto.randomUUID();
function raw<T>(run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path);
  try {
    return run(db);
  } finally {
    db.close();
  }
}
async function made() {
  const store = await openCatalog(path);
  const add = (title: string) =>
    store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title } }).id;
  const [id, other] = [add("Shed"), add("Radio")];
  for (const one of [id, other]) {
    const issue = uuid();
    const act = (action: object, requestId = uuid()) =>
      store.work(
        {
          projectId: one,
          requestId,
          expectedRevision: store.get(one)?.revision ?? 0,
          action,
        },
        "desktop-owner",
      );
    act({ type: "create", fields: { kind: "Issue", title: "Hinge" } }, issue);
    for (let n = 0; n < 60; n++)
      act({ type: "comment", id: issue, note: `Note ${n} ${"The door shuts. ".repeat(10)}` });
  }
  const histories = new Map([id, other].map((one) => [one, (store.get(one) as Project).history]));
  store.close();
  return { id, other, histories };
}
/** Zeroes one page of the file that only the saved state of this project is on. */
function zeroPage(id: string) {
  const { size, pages } = raw((db) => {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return {
      size: Number(db.prepare("PRAGMA page_size").get()?.page_size),
      pages: Number(db.prepare("PRAGMA page_count").get()?.page_count),
    };
  });
  const lines = raw((db) =>
    String(db.prepare("SELECT lines FROM state_block WHERE projectId=?").get(id)?.lines),
  );
  // An overflow page of the text: the next page's number, then a part of the text.
  const file = openSync(path, "r+");
  try {
    for (let page = 1; page <= pages; page++) {
      const bytes = Buffer.alloc(size);
      readSync(file, bytes, 0, size, (page - 1) * size);
      const part = bytes.subarray(4, 200).toString("latin1");
      if (!lines.includes(part) || !bytes.readUInt32BE(0)) continue;
      writeSync(file, Buffer.alloc(size), 0, size, (page - 1) * size);
      return page;
    }
  } finally {
    closeSync(file);
  }
  throw Error("No page of the state was found");
}

type Store = Awaited<ReturnType<typeof openCatalog>>;
/** A store of a test run looks at every state as it closes, which Hub itself doesn't. */
const closed = (store: Store) => {
  try {
    store.close();
  } catch {}
};
/** What `run` gives, or the error as text. */
const tried = <T>(run: () => T) => {
  try {
    return run();
  } catch (error) {
    return String(error);
  }
};
test("one project's saved state on a lost page: the window still gets every project", async () => {
  const { id } = await made();
  zeroPage(id);
  const store = await openCatalog(path);
  const news = tried(() =>
    listSince(store, {})
      .projects.map((p) => p.title)
      .sort(),
  );
  closed(store);
  expect(news).toEqual(["Radio", "Shed"]);
});
test("one project's saved state on a lost page: it is read from its history", async () => {
  const { id, other, histories } = await made();
  zeroPage(id);
  const store = await openCatalog(path);
  // The damaged one first, since SQLite says the same error twice.
  const [history, fine] = [id, other].map((one) => tried(() => store.get(one)?.history));
  const differs = store.differs().map((one) => one.title);
  closed(store);
  expect(differs).toEqual(["Shed"]);
  expect(fine).toEqual(histories.get(other));
  expect(history).toEqual(histories.get(id));
});
test("one project's saved state on a lost page: it is named, and Rebuild it says why it can’t", async () => {
  const { id, histories } = await made();
  zeroPage(id);
  const store = await openCatalog(path);
  const failed = await store.compareStates(0).then(() => "", String);
  const differs = store.differs();
  const rebuilt = store.rebuildState(id);
  const history = tried(() => store.get(id)?.history);
  closed(store);
  expect({ failed, differs, rebuilt }).toEqual({
    ...{ failed: "", differs: [{ id, title: "Shed" }], rebuilt: "damaged" },
  });
  expect(history).toEqual(histories.get(id));
});
test("the history can be read whole beside that lost page", async () => {
  const { id, histories } = await made();
  zeroPage(id);
  const rows = raw((db) =>
    db.prepare("SELECT record FROM history WHERE projectId=? ORDER BY revision").all(id),
  );
  expect(rows.map(({ record }) => JSON.parse(String(record)).revision)).toEqual(
    histories.get(id)?.map(({ revision }) => revision),
  );
});

for (const [what, sql] of [
  ["the word that it differs isn't JSON any more", "UPDATE state SET wrong='{\"rev'"],
  ["the table of the lines is gone", "DROP TABLE state_block"],
  ["both tables are gone", "DROP TABLE state_block; DROP TABLE state"],
] as const)
  test(`Hub opens and reads the history when ${what}`, async () => {
    const { id, histories } = await made();
    raw((db) => db.exec(sql));
    const store = await openCatalog(path);
    try {
      expect(store.get(id)?.history).toEqual(histories.get(id));
      expect(
        store
          .differs()
          .map((one) => one.title)
          .sort(),
      ).toEqual(["Radio", "Shed"]);
    } finally {
      store.close();
    }
  });
test("a backup is made when the word that a state differs isn't JSON any more", async () => {
  await made();
  raw((db) => db.exec("UPDATE state SET wrong='{\"rev'"));
  await expect(saveBackup(path)).resolves.toBeTruthy();
});
