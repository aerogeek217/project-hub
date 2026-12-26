import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import type { Project } from "../packages/contracts";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { bench, issue } from "./fixtures/requirements";
import { resaved } from "./fixtures/saved";
import left from "./fixtures/taken-out.json";

/*
 * What Tools & runs and named launches left in a catalog (B137, ADR 0067). The fixture is what the
 * last build that had them wrote for a made-up project: a record of tools, teams, runs and a
 * comparison, one from before teams, and a launch entry of every kind. The simulated drafts left
 * what they used of their made-up money (B170, ADR 0085).
 */
let entryLine: typeof import("../apps/web/Knowledge")["entryLine"];
beforeAll(async () => {
  // The page looks where it is as it loads.
  vi.stubGlobal("location", { protocol: "file:" });
  ({ entryLine } = await import("../apps/web/Knowledge"));
});
const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
  vi.unstubAllGlobals();
});
const uuid = () => crypto.randomUUID();
const lines = [
  "Added the file check “Parts”",
  "Added the file checks “Guide” and “Plan”",
  "Ran the file check “Parts” and didn't find every file",
  "Ran the file check “Parts” and found every file",
  "Started the file check “Parts”, but it didn't finish",
  "Started the file check “Parts”, but it didn't finish",
  "Removed the file check “Guide”",
];
/** The project with the entries behind it, as that build put them there. */
function launched(p: Project): Project {
  const { history, ...fields } = p;
  const last = history.at(-1);
  if (!last) throw Error("No history");
  const more = left.launches.map((launch, i) => ({
    ...{ revision: p.revision + 1 + i, at: last.at, actor: "Owner", launch },
    ...{ before: last.after, after: last.after },
  }));
  return { ...fields, revision: p.revision + more.length, history: [...history, ...more] } as never;
}
/** A catalog on disk with both, and with a second project from before teams. */
async function catalog() {
  const dir = mkdtempSync(join(tmpdir(), "hub-taken-out-"));
  roots.push(dir);
  const file = join(dir, "catalog.sqlite");
  const db = await openCatalog(file);
  const add = (title: string) =>
    db.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title } });
  const { id: older } = add("Lamp");
  const { id } = add("Shelf");
  const made = db.work(
    {
      ...{ projectId: id, requestId: uuid(), expectedRevision: 1 },
      action: { type: "create", fields: { kind: "Issue", title: "Cut the boards" } },
    },
    "desktop-owner",
  );
  db.close();
  const raw = new DatabaseSync(file);
  const put = raw.prepare("INSERT INTO operations VALUES(?,?,?)");
  put.run(id, left.operations.revision, JSON.stringify(left.operations));
  put.run(older, left.older.revision, JSON.stringify(left.older));
  const spent = raw.prepare("INSERT INTO inference_usage VALUES(?,?,?,?,?,?,?)");
  spent.run(uuid(), "2026-12-01", "resume", "anthropic-sim", 5, 3, "completed");
  spent.run(uuid(), "2026-12-01", "nextAction", "anthropic-sim", 5, null, "reserved");
  const entry = raw.prepare("INSERT INTO history VALUES(?,?,?,NULL,NULL)");
  const all = launched(made);
  for (const e of all.history.slice(made.revision)) entry.run(id, e.revision, JSON.stringify(e));
  raw.prepare("UPDATE project SET revision=? WHERE id=?").run(all.revision, id);
  raw.close();
  resaved(file);
  return { dir, file, id, older, all };
}
/** Every row that they left, as it is on disk. */
function stored(file: string) {
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    return {
      version: raw.prepare("PRAGMA user_version").get(),
      operations: raw.prepare("SELECT * FROM operations ORDER BY projectId").all(),
      spent: raw.prepare("SELECT * FROM inference_usage ORDER BY id").all(),
      launches: raw
        .prepare(
          `SELECT h.*,c.record kept FROM computer_entry c JOIN history h
            ON h.projectId=c.projectId AND h.revision=c.revision WHERE c.kind='launch'`,
        )
        .all(),
    };
  } finally {
    raw.close();
  }
}

test("a catalog that has all of it opens, takes new work and keeps every row (B137, B170)", async () => {
  const c = await catalog();
  const before = stored(c.file);
  const { operations, spent, launches } = before;
  expect([operations, spent, launches].map((l) => l.length)).toEqual([2, 2, lines.length]);
  const db = await openCatalog(c.file);
  try {
    const p = db.get(c.id) as Project;
    expect(p).toEqual(c.all);
    expect(p.history.filter((e) => e.launch).map((e) => entryLine(e, new Map()))).toEqual(lines);
    db.work(
      {
        ...{ projectId: c.id, requestId: uuid(), expectedRevision: p.revision },
        action: { type: "create", fields: { kind: "Issue", title: "Sand the boards" } },
      },
      "desktop-owner",
    );
    const after = db.get(c.id) as Project;
    expect(after.history.slice(0, -1)).toEqual(p.history);
    expect([...workspace(after).items.values()].map((i) => i.title)).toEqual([
      "Cut the boards",
      "Sand the boards",
    ]);
    // The same catalog version, so the build before opens it, and finds what it left.
    expect(stored(c.file)).toEqual(before);
    const restored = join(c.dir, "restored");
    restoreBackup(await saveBackup(c.file, "manual"), restored);
    const copy = await openCatalog(join(restored, "catalog.sqlite"));
    try {
      expect(copy.get(c.id)).toEqual(after);
      expect(copy.get(c.older)).toEqual(db.get(c.older));
    } finally {
      copy.close();
    }
    expect(stored(join(restored, "catalog.sqlite"))).toEqual(before);
  } finally {
    db.close();
  }
});

test("the export holds what both left (B137)", async () => {
  const c = await catalog();
  const out = join(c.dir, "export");
  await exportCatalog(c.dir, out);
  const read = (name: string) => readFileSync(join(out, name), "utf8");
  const { version, records } = JSON.parse(read("operations.json"));
  expect([version, records.length]).toEqual([1, 2]);
  expect(records).toContainEqual({ projectId: c.id, ...left.operations });
  expect(records).toContainEqual({ projectId: c.older, ...left.older });
  const { projects } = JSON.parse(read("projects.json")) as { projects: Project[] };
  const kept = projects.find((p) => p.id === c.id)?.history.flatMap((e) => e.launch ?? []);
  expect(kept).toEqual(left.launches);
  const page = read("projects.md").split("\n");
  expect(page).toContain("## Operations");
  expect(page).toContain('    v5 · launch · {"action":"run","name":"Parts","exit":1}');
  expect(page.filter((line) => line.includes(" · launch · "))).toHaveLength(lines.length);
});

test("an agent that asks for any of them gets the answer to any unknown method (B137, B170)", async () => {
  const db = await openCatalog(":memory:");
  const heard: string[] = [];
  const sessions = new Sessions(db, async (_, method) => {
    heard.push(method);
    return { status: "ok", items: [] };
  });
  try {
    const { id: projectId } = db.save({
      ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
      fields: { title: "Shelf" },
    });
    const { secret } = await sessions.open({ type: "session", name: "Assistant" });
    const requestId = uuid();
    const call = (operation: string, payload: object) =>
      callOwner(secret, { operation, payload, schemaVersion: 1, requestId });
    const asked = {
      operate: { projectId, projectRevision: 1, expected: 0, action: { type: "read" } },
      launch: { projectId, expectedRevision: 1, action: "run", name: "Parts" },
      draft: {
        ...{ projectId, expectedRevision: 1, task: "resume" },
        ...{ model: "fake", sources: ["brief"] },
      },
      usage: undefined,
    };
    for (const [method, input] of Object.entries(asked)) {
      const reply = await call("desktop", { method, input });
      expect(reply).toMatchObject({ ok: false, reason: "invalid" });
      expect(reply).toEqual(await call("desktop", { method: "juggle", input }));
      expect(await call("schema", { method })).toEqual(await call("schema", { method: "juggle" }));
    }
    expect(heard).toEqual([]);
    // Shortcuts, which open an app, stay.
    await call("desktop", { method: "shortcut", input: { type: "list" } });
    expect(heard).toEqual(["shortcut"]);
  } finally {
    sessions.close();
    db.close();
  }
});

test("a demo that has both opens, and a write leaves them there (B137)", async () => {
  const key = "hub.demo.v2";
  const b = bench();
  b.act(issue("Cut the boards"));
  const p = launched(b.state.p);
  const operations = [{ projectId: p.id, ...left.operations }];
  const kept = new Map([[key, JSON.stringify({ version: 2, projects: [p], operations })]]);
  vi.resetModules();
  vi.stubGlobal("window", {});
  vi.stubGlobal("location", { protocol: "https:" });
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => kept.get(name) ?? null,
    setItem: (name: string, value: string) => kept.set(name, value),
  });
  const demo = await import("../apps/web/catalog");
  const [shown] = await demo.load();
  if (!shown) throw Error("No project");
  expect(shown.history.filter((e) => e.launch).map((e) => entryLine(e, new Map()))).toEqual(lines);
  expect(await demo.submitWork(shown, issue("Sand the boards"))).toMatchObject({ ok: true });
  const after = JSON.parse(kept.get(key) ?? "");
  expect(after.operations).toEqual(operations);
  expect(after.projects[0].history.flatMap((e: { launch?: object }) => e.launch ?? [])).toEqual(
    left.launches,
  );
  expect(after.projects[0].revision).toBe(p.revision + 1);
});
