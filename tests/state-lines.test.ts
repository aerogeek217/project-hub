import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Project } from "../packages/contracts";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { digestOf } from "../packages/sqlite/state";
import { detailsOf, diskOf } from "./fixtures/failingDisk";
import { longCatalog } from "./fixtures/longCatalog";

/*
 * Lines of a saved state that say something else than the history are never used, whatever else is
 * damaged, and never get into the history (B160, B104). What Hub does about damage costs the other
 * projects nothing.
 */
let dir = "";
let path = "";
let store: Store;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "state-lines-"));
  path = join(dir, "catalog.sqlite");
  store = await openCatalog(path);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
const { raw, zero, failsOnce } = diskOf(() => path);
const uuid = () => crypto.randomUUID();
type Store = Awaited<ReturnType<typeof openCatalog>>;
async function restart(meanwhile = () => {}) {
  store.close();
  meanwhile();
  store = await openCatalog(path);
}
const add = (title: string) =>
  store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title } }).id;
const create = (title: string) => ({ type: "create", fields: { kind: "Issue", title } });
const revisionOf = (id: string) => store.revisions().find(([one]) => one === id)?.[1] ?? 0;
/** Gives the ID of what it made. */
function act(projectId: string, action: object, agent?: string) {
  const [requestId, expectedRevision] = [uuid(), revisionOf(projectId)];
  const input = { projectId, requestId, expectedRevision, action };
  store.work(input, agent ? `g/${agent}` : "desktop-owner", agent);
  return requestId;
}
const link = (projectId: string) =>
  store.setLocation(
    { projectId, expectedRevision: revisionOf(projectId), action: "attach", kind: "folder" },
    {
      ...{ id: uuid(), kind: "folder", path: "D:\\Quince", platform: "win32", fileId: "1" },
      ...{ rootDevice: "7", device: "7" },
    },
  );
/** An agent has an issue and said that it waits for four hours. */
function waiting(projectId: string) {
  const id = act(projectId, create("Sweep"));
  const worker = { kind: "Agent", name: "Tess" };
  act(projectId, { type: "claim", id, note: "On it", worker }, "Tess");
  const wait = { for: "The endurance run", minutes: 240 };
  act(projectId, { type: "progress", id, note: "It runs", wait }, "Tess");
  return id;
}
/** Another word in the lines, with a digest that fits, as only the comparison finds it. */
const alter = (id: string, from: string, to: string) =>
  raw((db) => {
    const row = db.prepare("SELECT lines FROM state_block WHERE projectId=?").get(id);
    const lines = String(row?.lines).replaceAll(from, to);
    expect(lines).not.toBe(String(row?.lines));
    db.prepare("UPDATE state_block SET lines=?,digest=? WHERE projectId=?").run(
      ...[lines, digestOf(id, 0, lines), id],
    );
  });
const loseDetails = () => raw((db) => db.exec("DELETE FROM computer_entry"));
const breakEntry = (revision: number) =>
  raw((db) =>
    db.prepare(`UPDATE history SET record='{"broken":1}' WHERE revision=?`).run(revision),
  );
const title = "Shed";

for (const first of ["the lines", "the details"])
  test(`wrong lines are neither shown nor written, when ${first} were found first`, async () => {
    const id = add(title);
    link(id);
    const item = act(id, create("Paint"));
    act(id, create("Hinge"));
    if (first === "the details") {
      loseDetails();
      await store.compareStates(0);
      expect(store.differs()).toEqual([{ id, title, lost: true }]);
    }
    alter(id, "Paint", "Other");
    await store.compareStates(0);
    if (first === "the lines") {
      expect(store.differs()).toEqual([{ id, title }]);
      loseDetails();
    }
    expect(JSON.stringify(store.get(id))).toContain("Paint");
    expect(store.differs()).toEqual([{ id, title, lost: true }]);
    // Now nothing is left that Hub could go on from.
    await restart(() => breakEntry(4));
    expect(() => store.get(id)).toThrow();
    expect(() => act(id, { type: "comment", id: item, note: "It shuts" })).toThrow();
    expect(store.differs()).toEqual([{ id, title, lost: true }]);
    expect(raw((db) => db.prepare("SELECT count(*) n FROM history").get()?.n)).toBe(4);
  });

test("a wait ends too where the details are gone and the lines say nothing of it", async () => {
  const id = add(title);
  link(id);
  const item = waiting(id);
  alter(id, '"wait":{"kind":"claim"', '"wait":{"kind":"clear"');
  loseDetails();
  await store.compareStates(0);
  const wait = () => workspace(store.get(id) as Project).items.get(item)?.wait;
  expect(wait()).toBeDefined();
  store.endWaits(() => true);
  expect(wait()).toBeUndefined();
});

test("what was wrong stays so when the details come back, until the owner has it rebuilt", async () => {
  const id = add(title);
  link(id);
  act(id, create("Paint"));
  alter(id, "Paint", "Other");
  await store.compareStates(0);
  raw((db) => db.exec("CREATE TABLE away AS SELECT * FROM computer_entry"));
  loseDetails();
  store.get(id);
  await restart();
  expect(store.differs()).toEqual([{ id, title, lost: true }]);
  raw((db) => db.exec("INSERT INTO computer_entry SELECT * FROM away"));
  await store.compareStates(0);
  expect(store.differs()).toEqual([{ id, title }]);
  expect(JSON.stringify(store.get(id))).not.toContain("Other");
  expect(store.rebuildState(id)).toBe(true);
  expect(store.differs()).toEqual([]);
});

test("a difference is said although the disk fails once in the same look", async () => {
  const id = add(title);
  link(id);
  act(id, create("Paint"));
  alter(id, "Paint", "Other");
  // The first time around it's the details that aren't given.
  const failing = failsOnce(detailsOf, "iterate");
  await store.compareStates(0);
  failing.back();
  expect(failing.met).toEqual([266]);
  expect(store.differs()).toEqual([{ id, title }]);
  await restart();
  expect(store.differs()).toEqual([{ id, title }]);
});

test("a project that can't be read at all costs a write to another one next to nothing", async () => {
  store.close();
  await longCatalog(path, 3000);
  store = await openCatalog(path);
  const other = add("Radio");
  await restart(() => {
    zero("history", (leaves) => leaves - 2);
    zero("state_block", () => 0);
    zero("sqlite_autoindex_state_block_1", () => 0);
  });
  expect(store.all).toThrow();
  type Rows = (...of: unknown[]) => Iterable<unknown>;
  const methods = StatementSync.prototype as unknown as { iterate: Rows };
  const { iterate } = methods;
  let rows = 0;
  methods.iterate = function* (this: StatementSync, ...of) {
    for (const row of iterate.apply(this, of)) {
      if (this.sourceSQL.includes("FROM history")) rows++;
      yield row;
    }
  };
  try {
    act(other, create("Sweep"));
    rows = 0;
    act(other, create("Clean"));
  } finally {
    methods.iterate = iterate;
  }
  expect(rows).toBeLessThan(10);
});

test("ending waits asks once for a file that another program holds, however many projects had one", async () => {
  const items = Array.from({ length: 6 }, (_, n) => add(`Project ${n}`)).map(waiting);
  expect(items).toHaveLength(6);
  store.endWaits(() => true);
  const other = new DatabaseSync(path);
  other.exec("BEGIN IMMEDIATE");
  const { exec } = DatabaseSync.prototype;
  let asked = 0;
  const spy = vi.spyOn(DatabaseSync.prototype, "exec");
  spy.mockImplementation(function (this: DatabaseSync, sql) {
    if (sql === "BEGIN IMMEDIATE") {
      asked++;
      exec.call(this, "PRAGMA busy_timeout=20");
    }
    exec.call(this, sql);
  });
  expect(() => store.endWaits(() => true)).toThrow("locked");
  spy.mockRestore();
  other.exec("ROLLBACK");
  other.close();
  expect(asked).toBe(1);
});

test("an export has what is left of a long note, and says that the rest is missing", async () => {
  const id = add(title);
  add("Radio");
  const item = act(id, create("Paint"));
  const worker = { kind: "Agent", name: "Tess" };
  act(id, { type: "claim", id: item, note: "It shuts badly. ".repeat(60), worker }, "Tess");
  act(id, { type: "progress", id: item, note: "It creaks now. ".repeat(60) }, "Tess");
  store.close();
  breakEntry(3);
  await exportCatalog(dir, join(dir, "out"));
  store = await openCatalog(path);
  const { projects } = JSON.parse(readFileSync(join(dir, "out", "projects.json"), "utf8"));
  const { history } = projects.find((p: Project) => p.id === id);
  const [cut, whole] = [history[2].work.note, history[3].work.note];
  expect(cut).toMatch(/^It shuts badly\. .*… \[Hub couldn't read the rest of this note\.\]$/);
  expect(whole).toBe("It creaks now. ".repeat(60).trim());
});
