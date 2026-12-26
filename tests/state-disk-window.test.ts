import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { savedStates } from "../apps/desktop/states";
import type { Project } from "../packages/contracts";
import { listSince } from "../packages/core/since";
import { openCatalog } from "../packages/sqlite";

/* What the window shows of a project of which Hub can't read all, before and after a look (B160, B104). */
let store: Awaited<ReturnType<typeof openCatalog>>;
let dir = "";
let path = "";
const uuid = () => crypto.randomUUID();
const portfolio = {
  list: async (had: unknown) => structuredClone({ ...listSince(store, had), checked: true }),
  states: async (input: unknown) => savedStates(store).answer(input),
  discussionsWaiting: async () => ({ rows: [] }),
};
let window: typeof import("../apps/web/catalog");
let entryLine: typeof import("../apps/web/Knowledge").entryLine;
beforeAll(() => {
  vi.stubGlobal("window", { portfolio });
  vi.stubGlobal("location", { protocol: "file:" });
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "state-disk-"));
  path = join(dir, "catalog.sqlite");
  vi.resetModules();
  window = await import("../apps/web/catalog");
  ({ entryLine } = await import("../apps/web/Knowledge"));
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
function raw<T>(run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path);
  try {
    return run(db);
  } finally {
    db.close();
  }
}
const titles = async () => (await window.load()).map(({ title }) => title);
const add = (title: string) =>
  store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title } }).id;

test("a project that can't be read any more stays as it was, also after Check now", async () => {
  store = await openCatalog(path);
  const id = add("Shed");
  add("Radio");
  expect(await titles()).toEqual(["Radio", "Shed"]);
  // A newer Hub wrote something in it that this one can't read.
  raw((db) => {
    db.prepare(
      `INSERT INTO history SELECT projectId,2,json_set(record,'$.revision',2,'$.work',json('{"type":"later"}')),NULL,NULL
        FROM history WHERE projectId=?`,
    ).run(id);
    db.prepare("UPDATE project SET revision=2 WHERE id=?").run(id);
  });
  for (const check of [false, true, false]) {
    if (check) await window.checkStates();
    expect(await titles()).toEqual(["Radio", "Shed"]);
    expect(window.unreadProjects()).toEqual([{ title: "Shed", shows: true }]);
  }
});

test("a project that couldn't be read comes back once the disk gives it again", async () => {
  store = await openCatalog(path);
  const id = add("Shed");
  add("Radio");
  const record = raw(
    (db) => db.prepare("SELECT record FROM history WHERE projectId=?").get(id)?.record,
  );
  const set = (text: unknown) =>
    raw((db) => {
      db.prepare("UPDATE history SET record=? WHERE projectId=?").run(String(text), id);
      db.prepare("UPDATE state_block SET digest=? WHERE projectId=?").run("other", id);
    });
  store.close();
  set("{}");
  store = await openCatalog(path);
  expect(await titles()).toEqual(["Radio"]);
  expect(window.unreadProjects()).toEqual([{ title: "Shed", shows: false }]);
  set(record);
  const began = performance.now();
  const clock = vi.spyOn(performance, "now");
  try {
    // The window asks again every few seconds, and Hub doesn't work through it each time.
    clock.mockReturnValue(began + 5000);
    expect(await titles()).toEqual(["Radio"]);
    clock.mockReturnValue(began + 11_000);
    expect(await titles()).toEqual(["Radio", "Shed"]);
    expect(window.unreadProjects()).toEqual([]);
  } finally {
    clock.mockRestore();
  }
});

test("a project stays on the screen when a page of its history is damaged, and it says so", async () => {
  store = await openCatalog(path);
  const id = add("Shed");
  add("Radio");
  for (let n = 1; n < 40; n++)
    store.work(
      {
        ...{ projectId: id, requestId: uuid(), expectedRevision: n },
        action: { type: "create", fields: { kind: "Issue", title: `Issue ${n}` } },
      },
      "desktop-owner",
    );
  store.close();
  const whole = readFileSync(path);
  const pages = raw((db) =>
    db
      .prepare(
        "SELECT pgoffset,pgsize FROM dbstat WHERE name='history' AND pagetype='leaf' ORDER BY path",
      )
      .all(),
  );
  const { pgoffset, pgsize } = pages[Math.floor(pages.length / 2)] ?? {};
  const bytes = Buffer.from(whole);
  bytes.fill(0, Number(pgoffset), Number(pgoffset) + Number(pgsize));
  writeFileSync(path, bytes);
  store = await openCatalog(path);
  const shown = await window.load();
  // Ten seconds after the start.
  await store.compareStates(0);
  const after = await window.load();
  expect(after).toEqual(shown);
  // It comes from the same saved state as before, so it isn't read again.
  expect(after[1]).toBe(shown[1]);
  expect(window.unreadProjects()).toEqual([]);
  expect(window.differingProjects()).toEqual([{ id, title: "Shed", damaged: true }]);
  // Once the disk gives it again, nothing is said any more.
  writeFileSync(path, whole);
  raw((db) => db.exec("CREATE TABLE other(a)"));
  expect(await window.checkStates()).toEqual([]);
  expect(window.differingProjects()).toEqual([]);
});

test("once the details of a folder are back, the window shows them as Hub has them", async () => {
  copyFileSync(join(__dirname, "fixtures/format-43.sqlite"), path);
  store = await openCatalog(path);
  const id = String(raw((db) => db.prepare("SELECT id FROM project").get()?.id));
  const { iterate } = StatementSync.prototype;
  StatementSync.prototype.iterate = function (
    this: StatementSync,
    ...of: Parameters<typeof iterate>
  ) {
    if (this.sourceSQL.includes("FROM computer_entry"))
      throw Object.assign(Error("disk I/O error"), { code: "ERR_SQLITE_ERROR", errcode: 266 });
    return iterate.apply(this, of);
  } as typeof iterate;
  let shown: Project[];
  try {
    shown = await window.load();
  } finally {
    StatementSync.prototype.iterate = iterate;
  }
  expect(window.differingProjects()).toMatchObject([{ id, lost: true }]);
  expect(shown[0]?.history.some((e) => e.computer)).toBe(true);
  // Settings, Backup: Check now.
  expect(await window.checkStates()).toEqual([]);
  shown = await window.load();
  expect(shown[0]?.history).toEqual(store.get(id)?.history);
  const lines = (p?: Project) => p?.history.map((e) => entryLine(e, new Map(), p));
  expect(lines(shown[0])).toEqual(lines(store.get(id)));
});
