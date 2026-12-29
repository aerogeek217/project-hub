import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { listSince } from "../packages/core/since";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { detailsOf, diskOf, linesOf, middle } from "./fixtures/failingDisk";

/*
 * What Hub says of a file that is damaged is only what it knows (B160, B104). A disk that failed
 * once says nothing of the file, and a project goes on from whatever can still be read of it.
 */
let dir = "";
let path = "";
let store: Store;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "state-once-"));
  path = join(dir, "catalog.sqlite");
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
const { raw, zero, failsOnce } = diskOf(() => path);
const uuid = () => crypto.randomUUID();
type Store = Awaited<ReturnType<typeof openCatalog>>;
const start = async () => {
  store = await openCatalog(path);
};
async function restart() {
  store.close();
  await start();
}
const add = (title: string) =>
  store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title } }).id;
const create = (title: string) => ({ type: "create", fields: { kind: "Issue", title } });
const revisionOf = (id: string) =>
  Number(raw((db) => db.prepare("SELECT revision FROM project WHERE id=?").get(id)?.revision));
const command = (projectId: string, action: object) => ({
  ...{ projectId, requestId: uuid(), expectedRevision: revisionOf(projectId), action },
});
const act = (projectId: string, action: object) =>
  store.work(command(projectId, action), "desktop-owner") as Project;
const link = (projectId: string) =>
  store.setLocation(
    { projectId, expectedRevision: revisionOf(projectId), action: "attach", kind: "folder" },
    {
      ...{ id: uuid(), kind: "folder", path: "D:\\Quince", platform: "win32", fileId: "1" },
      ...{ rootDevice: "7", device: "7" },
    },
  );
/** Another program writes in the file, so SQLite reads it again and not from its memory. */
const elsewhere = () => raw((db) => db.exec("CREATE TABLE other(a)"));
const setReview = (level: string) =>
  store.configure({ ...store.preferences(), review: { level } }, undefined);
/** A project with a folder and so many issues that its history takes several pages. */
async function long() {
  await start();
  const id = add("Shed");
  link(id);
  for (let n = 0; n < 40; n++) act(id, create(`Issue ${n} ${"It shuts. ".repeat(10)}`));
  return id;
}

for (const how of ["Settings are saved", "the project is taken out and put back"])
  test(`details that the disk didn't give once aren't said to be missing when ${how}`, async () => {
    await start();
    const id = add("Shed");
    link(id);
    act(id, create("Paint"));
    const others = ["A", "B", "C", "D", "E"].map((one) => add(`Other ${one}`));
    store.get(id);
    act(id, create("Hinge"));
    elsewhere();
    // The window reads what is new, and the disk doesn't give the rows of folders this once.
    const failing = failsOnce(detailsOf, "iterate");
    store.get(id);
    failing.back();
    expect(failing.met).toEqual([266]);
    if (how.startsWith("Settings")) {
      for (const one of others) store.get(one);
      setReview("hands-on");
    } else {
      store.remove(id);
      expect(store.get(id)).toBeUndefined();
      store.putBack(id);
    }
    expect(store.differs()).toEqual([]);
  });

test("a state can be rebuilt after the disk didn't give the details of a folder once", async () => {
  await start();
  const id = add("Shed");
  link(id);
  raw((db) => db.exec("UPDATE state_block SET digest='x'"));
  await store.compareStates(0);
  store.get(id);
  act(id, create("Hinge"));
  elsewhere();
  const failing = failsOnce(detailsOf, "iterate");
  store.get(id);
  failing.back();
  expect(failing.met).toEqual([266]);
  expect(store.differs()).toEqual([{ id, title: "Shed" }]);
  expect(store.rebuildState(id)).toBe(true);
  expect(store.differs()).toEqual([]);
});

test("a write that is sent again after the disk failed once doesn't say that details are missing", async () => {
  await start();
  const id = add("Shed");
  link(id);
  await restart();
  const input = command(id, create("Paint"));
  const failing = failsOnce(detailsOf, "iterate");
  expect(() => store.work(input, "desktop-owner")).toThrow();
  failing.back();
  expect(failing.met).toEqual([266]);
  store.work(input, "desktop-owner");
  expect(store.differs()).toEqual([]);
  expect(store.get(id)?.history.filter((entry) => entry.computer)).toEqual([]);
});

for (const [what, sql, how] of [
  ["the history", /^SELECT record FROM history WHERE projectId=\? AND revision>\? AND/, "all"],
  ["the saved state", /^SELECT lines,digest FROM state_block/, "get"],
  ["the details of a folder", detailsOf, "iterate"],
] as const)
  test(`a look that the disk doesn't give ${what} once says nothing of the project`, async () => {
    await start();
    const id = add("Shed");
    link(id);
    act(id, create("Paint"));
    elsewhere();
    const failing = failsOnce(sql, how);
    await store.compareStates(0);
    failing.back();
    expect(failing.met).toEqual([266]);
    expect(store.differs()).toEqual([]);
    await restart();
    expect(store.differs()).toEqual([]);
  });

test("a damaged history doesn't take a project away when the disk fails once to give its state", async () => {
  const id = await long();
  const revision = revisionOf(id);
  store.close();
  zero("history", middle);
  await start();
  await store.compareStates(0);
  expect(store.differs()).toEqual([{ id, title: "Shed", damaged: true }]);
  elsewhere();
  const failing = failsOnce(linesOf, "iterate");
  expect(store.get(id)?.revision).toBe(revision);
  failing.back();
  expect(failing.met).toEqual([266]);
  await restart();
  await store.compareStates(0);
  expect(store.get(id)?.revision).toBe(revision);
});

test("nor when its folders are damaged as well, which both are said, and all can be saved", async () => {
  const [id, lines] = [await long(), "It shuts. ".repeat(10)];
  const other = add("Radio");
  store.close();
  zero("history", middle);
  zero("computer_entry");
  await start();
  const p = store.get(id) as Project;
  expect(p.revision).toBe(42);
  expect(p.history.at(-1)?.work).toMatchObject({ item: { title: `Issue 39 ${lines}`.trim() } });
  expect(p.history.filter((entry) => entry.computer).map((e) => e.revision)).toEqual([2]);
  await store.compareStates(0);
  const title = "Shed";
  expect(store.differs()).toEqual([
    { id, title, lost: true },
    { id, title, damaged: true },
  ]);
  setReview("hands-on");
  act(id, create("Hinge"));
  act(other, create("Sweep"));
  expect([store.get(id)?.revision, store.get(other)?.revision]).toEqual([43, 2]);
});

test("a project whose history lost an entry goes on from its state", async () => {
  const id = await long();
  raw((db) => db.exec("DELETE FROM history WHERE revision=3"));
  await restart();
  await store.compareStates(0);
  expect(store.differs()).toEqual([{ id, title: "Shed", damaged: true }]);
  expect(store.get(id)?.history.map((entry) => entry.revision)[2]).toBe(3);
});

test("after a rebuild that worked nothing says any more that the history can't be read", async () => {
  await start();
  const id = add("Shed");
  act(id, create("Paint"));
  const read = () =>
    raw((db) => db.prepare("SELECT record FROM history WHERE revision=2").get()?.record);
  const write = (record: unknown) =>
    raw((db) => db.prepare("UPDATE history SET record=? WHERE revision=2").run(String(record)));
  const entry = read();
  write('{"broken":1}');
  await store.compareStates(0);
  expect(store.differs()).toEqual([{ id, title: "Shed", damaged: true }]);
  // The history can be read again, and then the state is found to be damaged.
  write(entry);
  raw((db) => db.exec("UPDATE state_block SET digest='x'"));
  act(id, create("Hinge"));
  await store.compareStates(0);
  expect(store.differs()).toEqual([{ id, title: "Shed" }]);
  expect(store.rebuildState(id)).toBe(true);
  expect(listSince(store, {}).differs).toBeUndefined();
});

for (const how of ["reads", "exports"])
  test(`whoever ${how} a long note of a damaged entry doesn't take the project away`, async () => {
    await start();
    const id = add("Shed");
    const item = act(id, create("Paint")).history.at(-1)?.part;
    const note = "It shuts badly. ".repeat(60);
    const claim = { type: "claim", id: item, note, worker: { kind: "Agent", name: "Tess" } };
    store.work(command(id, claim), "g/Tess", "Tess");
    const at = revisionOf(id);
    raw((db) =>
      db
        .prepare(`UPDATE history SET record=replace(record,'"note":','"nota":') WHERE revision=?`)
        .run(at),
    );
    await restart();
    if (how === "reads") expect(store.notes(id, [at])).toEqual(new Map());
    else await exportCatalog(dir, join(dir, "out")).catch(() => {});
    await restart();
    expect(store.differs()).toEqual([]);
    expect(store.get(id)?.revision).toBe(at);
  });

test("an upgrade takes the details of a folder from the state where the history doesn't give them", async () => {
  copyFileSync(join(__dirname, "fixtures/format-44.sqlite"), path);
  const at = raw((db) => {
    const of = `SELECT max(revision) FROM history WHERE instr(record,'"location":')>0 AND instr(record,'"launch":')=0`;
    const row = db.prepare(`SELECT revision,record FROM history WHERE revision=(${of})`).get();
    db.prepare("UPDATE history SET record='{\"broken\":1}' WHERE revision=?").run(
      Number(row?.revision),
    );
    return { revision: Number(row?.revision), ...JSON.parse(String(row?.record)) };
  });
  await start();
  expect(store.differs()).toEqual([]);
  const news = listSince(store, {});
  expect(news.unread).toBeUndefined();
  expect(news.projects[0]?.history[at.revision - 1]?.location).toEqual(at.location);
  await store.compareStates(0);
  expect(store.differs()).toMatchObject([{ damaged: true }]);
});

test("agents stop waiting in every project when one of them can't be read at all", async () => {
  const id = await long();
  const wait = { for: "The endurance run", minutes: 240 };
  const waiting = ["Radio", "Boat"].map((title) => {
    const project = add(title);
    const item = act(project, create("Sweep")).history.at(-1)?.part;
    for (const action of [
      { type: "claim", id: item, note: "On it", worker: { kind: "Agent", name: "Tess" } },
      { type: "progress", id: item, note: "It runs", wait },
    ])
      store.work(command(project, action), "g/Tess", "Tess");
    return { project, item: String(item) };
  });
  const waits = () =>
    waiting.map(
      ({ project, item }) =>
        workspace(store.get(project) as Project).items.get(item)?.wait !== undefined,
    );
  expect(waits()).toEqual([true, true]);
  store.close();
  zero("history", middle);
  raw((db) => db.prepare("UPDATE state_block SET digest='x' WHERE projectId=?").run(id));
  await start();
  expect(() => store.get(id)).toThrow();
  // As Hub does it when it starts and when the owner pauses agents.
  store.endWaits(() => true);
  expect(waits()).toEqual([false, false]);
});

test("a project that can be read can be saved too, also where its state can't be written", async () => {
  await start();
  const ids = ["Shed", "Radio", "Boat"].map(add);
  for (const id of ids)
    for (let n = 0; n < 25; n++) act(id, create(`Issue ${n} ${"It shuts. ".repeat(12)}`));
  store.close();
  // What a write adds to one project can go through the page of another.
  zero("state_block", () => 2);
  await start();
  const again = (id: string) => {
    // Twice, since the disk can have failed only once.
    for (let refused = 0; refused < 2; refused++)
      try {
        return act(id, create("Paint")).revision;
      } catch {}
    return act(id, create("Paint")).revision;
  };
  expect(ids.map(again)).toEqual([27, 27, 27]);
  expect(ids.map((id) => act(id, create("Hinge")).revision)).toEqual([28, 28, 28]);
});
