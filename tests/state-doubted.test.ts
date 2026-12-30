import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { savedStates } from "../apps/desktop/states";
import { event, type Project } from "../packages/contracts";
import { listSince } from "../packages/core/since";
import { openCatalog } from "../packages/sqlite";
import { digestOf } from "../packages/sqlite/state";

/* What the window shows after Hub found that a saved state differs (B160). */
const uuid = () => crypto.randomUUID();
type Store = Awaited<ReturnType<typeof openCatalog>>;
let store: Store;
let id = "";
let dir = "";
let path = "";
/** What the next question of the window for its projects meets, by its number. */
let meets: ((n: number) => Promise<void>) | undefined;
let asked = 0;
const portfolio = {
  list: async (had: unknown) => {
    const n = ++asked;
    const reply = structuredClone({ ...listSince(store, had), checked: true });
    await meets?.(n);
    return reply;
  },
  states: async (input: unknown) => savedStates(store).answer(input),
  discussionsWaiting: async () => ({ rows: [] }),
};
let window: typeof import("../apps/web/catalog");
beforeAll(() => {
  vi.stubGlobal("window", { portfolio });
  vi.stubGlobal("location", { protocol: "file:" });
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "state-win-"));
  path = join(dir, "catalog.sqlite");
  store = await openCatalog(path);
  const fields = { title: "Shed", key: "SH" };
  id = store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields }).id;
  store.work(
    {
      ...{ projectId: id, requestId: uuid(), expectedRevision: 1 },
      action: { type: "create", fields: { kind: "Issue", title: "Hinge" } },
    },
    "desktop-owner",
  );
  store.close();
  // A line that says something else, with a digest that fits. Only the comparison finds it.
  const db = new DatabaseSync(path);
  const had = String(db.prepare("SELECT lines FROM state_block").get()?.lines);
  const now = had.replace("Hinge", "Hanger");
  db.prepare("UPDATE state_block SET lines=?,digest=?").run(now, digestOf(id, 0, now));
  db.close();
  store = await openCatalog(path);
  [asked, meets] = [0, undefined];
  vi.resetModules();
  window = await import("../apps/web/catalog");
});
afterEach(() => {
  try {
    store.close();
  } catch {}
  rmSync(dir, { recursive: true, force: true });
});
const titles = (projects: Project[]) =>
  projects.flatMap(({ history }) =>
    history.flatMap(({ work }) => (work && "item" in work ? [work.item.title] : [])),
  );
const given = () => {
  const db = new DatabaseSync(path);
  const rows = db.prepare("SELECT record FROM history ORDER BY revision").all();
  db.close();
  return rows.map((row) => event.parse(JSON.parse(String(row.record))));
};

test("the window shows the history once Hub said that the state differs", async () => {
  expect(titles(await window.load())).toEqual(["Hanger"]);
  await store.compareStates(0);
  expect(titles(await window.load())).toEqual(["Hinge"]);
});

test("the same when the answer to its second question is lost", async () => {
  expect(titles(await window.load())).toEqual(["Hanger"]);
  await store.compareStates(0);
  // The first answer says that it differs. The one with the project from its history is lost.
  meets = async (n) => {
    if (n === 3) throw Error("An IPC answer that didn't come");
  };
  await window.load().catch(() => {});
  meets = undefined;
  // Hub answers again, as often as the window asks.
  await window.load();
  const shown = await window.load();
  expect(window.differingProjects()).toHaveLength(1);
  expect(shown[0]?.history).toEqual(given());
});

test("the same when another part of the window asks while the project is read again", async () => {
  expect(titles(await window.load())).toEqual(["Hanger"]);
  await store.compareStates(0);
  // Each answer comes in the order of the questions, as from the desktop. A page asks, such as
  // after an answer in the Inbox, while the frame waits for the project from its history.
  let last: Promise<unknown> = Promise.resolve();
  let page: Promise<Project[]> | undefined;
  meets = (n) => {
    const turn = last.then(() => new Promise<void>((done) => setTimeout(done, 20)));
    last = turn;
    if (n === 3) page = window.load();
    return turn;
  };
  const frame = await window.load();
  expect(titles(frame)).toEqual(["Hinge"]);
  expect(titles((await page) ?? [])).toEqual(["Hinge"]);
  meets = undefined;
  const shown = await window.load();
  expect(shown[0]?.history).toEqual(given());
});

test("the same when the owner has it rebuilt before the window has read again", async () => {
  expect(titles(await window.load())).toEqual(["Hanger"]);
  // Settings, Backup: Check now, and then Rebuild it.
  expect(await window.checkStates()).toEqual([{ id, title: "Shed", changed: true }]);
  expect(await window.rebuildStates([id])).toBeUndefined();
  expect(await window.checkStates()).toEqual([]);
  const shown = await window.load();
  expect(store.get(id)?.history).toEqual(given());
  expect(shown[0]?.history).toEqual(given());
});
