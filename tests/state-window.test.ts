import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Project } from "../packages/contracts";
import { joined, listSince, newOnly } from "../packages/core/since";
import { openCatalog } from "../packages/sqlite";

/* What crosses to the window of a long project: only what the page doesn't have (B160, PH-66). */
const uuid = () => crypto.randomUUID();
type Store = Awaited<ReturnType<typeof openCatalog>>;
let store: Store;
let id = "";
/** What Hub sent, by how many entries of history each answer had. */
const sent: number[] = [];
const count = <T extends object>(reply: T) => {
  const { project, projects = [] } = reply as { project?: Project; projects?: Project[] };
  for (const p of project ? [project] : projects) sent.push(p.history.length);
  return structuredClone(reply);
};
const told = <T extends object>(reply: T, input: unknown) => count(newOnly(reply, input));
const portfolio = {
  list: async (had: unknown) => count({ ...listSince(store, had), checked: true }),
  work: async (input: unknown) =>
    told({ ok: true, project: store.work(input, "desktop-owner") }, input),
  save: async (input: unknown) => told({ ok: true, project: store.save(input) }, input),
  discussionsWaiting: async () => ({ rows: [] }),
};
let window: typeof import("../apps/web/catalog");
beforeAll(async () => {
  vi.stubGlobal("window", { portfolio });
  vi.stubGlobal("location", { protocol: "file:" });
  window = await import("../apps/web/catalog");
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(async () => {
  store = await openCatalog(":memory:");
  const fields = { title: "Shed", key: "SH" };
  id = store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields }).id;
  for (const n of [1, 2, 3]) work({ type: "create", fields: { kind: "Issue", title: `${n}` } });
  sent.length = 0;
});
afterEach(() => store.close());
/** Somebody else's write. */
function work(action: object) {
  const [requestId, expectedRevision] = [uuid(), store.get(id)?.revision ?? 0];
  store.work({ projectId: id, requestId, expectedRevision, action }, "desktop-owner");
  return requestId;
}
const shown = async () => (await window.load()).find((p) => p.id === id) as Project;
const create = (title: string) => ({ type: "create", fields: { kind: "Issue", title } }) as const;

test("the page gets one entry for one write, and has the whole project", async () => {
  const p = await shown();
  expect(sent).toEqual([4]);
  const saved = await window.submitWork(p, create("Paint") as never);
  if (!("project" in saved)) throw Error("Not saved");
  expect(sent).toEqual([4, 1]);
  expect(saved.project).toEqual(store.get(id));
  // The next one goes on from what that gave, and not from what was read.
  const again = await window.submitWork(saved.project, create("Dry") as never);
  expect(again).toMatchObject({ ok: true, project: { revision: 6 } });
  expect("project" in again && again.project).toEqual(store.get(id));
  expect(sent).toEqual([4, 1, 1]);
});

test("an answer that takes back what the page has is as in Hub (B166)", async () => {
  const issue = work({ type: "create", fields: { kind: "Issue", title: "Door" }, suggest: true });
  work({ type: "accept", id: issue });
  const p = await shown();
  const saved = await window.submitWork(p, { type: "undo", event: p.revision });
  if (!("project" in saved)) throw Error(JSON.stringify(saved));
  expect(sent.at(-1)).toBe(1);
  expect(saved.project.history.at(-2)).toHaveProperty("undone");
  expect(saved.project).toEqual(store.get(id));
});

test("the page reads the project again when it has less than it wrote from", async () => {
  const { categories, tags, status, priority, brief } = await shown();
  work(create("Meanwhile"));
  const now = store.get(id) as Project;
  const command = {
    ...{ version: 2 as const, requestId: uuid(), id, expectedRevision: now.revision },
    fields: {
      ...{ title: "Big shed", key: "SH", categories, tags, status, priority, brief },
      ...{ nextAction: "", resumeConditions: "", revisitDate: null },
    },
  };
  const saved = await window.submit(command);
  expect(saved).toMatchObject({ ok: true, project: { title: "Big shed", revision: 6 } });
  expect(saved.ok && saved.project).toEqual(store.get(id));
  // One for the save, and then the two that the page didn't have.
  expect(sent).toEqual([4, 1, 2]);
});

test("a write that is sent again, or a new project, comes whole", async () => {
  const p = await shown();
  const requestId = uuid();
  const first = await window.submitWork(p, create("Paint") as never, requestId);
  work(create("Later"));
  expect(await window.submitWork(p, create("Paint") as never, requestId)).toEqual(first);
  const reply = { ok: true, project: store.get(id) as Project };
  for (const at of [undefined, 0, 6, 9, "5"])
    expect(newOnly(reply, { expectedRevision: at })).toBe(reply);
  expect(newOnly({ ok: false, reason: "conflict" }, { expectedRevision: 1 })).toEqual({
    ...{ ok: false, reason: "conflict" },
  });
  const { project } = newOnly(reply, { expectedRevision: 4 });
  expect(joined({ version: 2, projects: [project], order: [id] }, [p])?.[0]).toEqual(reply.project);
});

test("a project whose saved state was found to differ is read whole again", async () => {
  const p = await shown();
  await window.load();
  expect(sent).toEqual([4]);
  store.differ(id, 2);
  const now = await shown();
  expect(sent).toEqual([4, 4]);
  expect(now).not.toBe(p);
  expect(window.differingProjects()).toEqual([{ id, title: "Shed" }]);
  // Once is enough.
  await window.load();
  expect(sent).toEqual([4, 4]);
  store.rebuildState(id);
  await window.load();
  expect(window.differingProjects()).toEqual([]);
});
