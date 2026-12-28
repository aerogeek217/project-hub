import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import { planReply, workReply } from "../apps/desktop/agents";
import { samples } from "../apps/web/fixtures";
import { indexPortfolio, list } from "../packages/core";
import { dispatch } from "../packages/core/clients";
import { discussionDesk } from "../packages/core/discussionDesk";
import { openCatalog } from "../packages/sqlite";
import { resaved } from "./fixtures/saved";

test("catalog rejects unexpected fields including local paths", () => {
  expect(() => list({ all: () => [{ ...samples[0], path: "private" }] })).toThrow();
});
test("the catalog lists every project, and a search trims what is typed", () => {
  expect(list({ all: () => samples }).projects).toEqual(samples);
  expect(indexPortfolio(samples).search("  FiLTeR ")).toEqual([samples[0]]);
});
test("reopen, index changes and reject future schema", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-"));
  try {
    const path = join(dir, "test.sqlite");
    (await openCatalog(path)).close();
    const db = new DatabaseSync(path);
    try {
      db.exec(
        "INSERT INTO project(id,title,status,brief,revision,priority,nextAction,resumeConditions) VALUES('p','Radio','Active','antenna',1,'Normal','','')",
      );
      const all = { title: "Radio", status: "Active", brief: "antenna" };
      const at = new Date().toISOString();
      const entry = { actor: "Owner", at, before: null, after: all, revision: 1 };
      db.prepare("INSERT INTO history VALUES('p',1,?,NULL,NULL)").run(JSON.stringify(entry));
      resaved(path);
      const matches = () =>
        db.prepare("SELECT rowid FROM project_search WHERE project_search MATCH ?").all("antenna");
      expect(matches()).toHaveLength(1);
      const reopened = await openCatalog(path);
      try {
        expect(list(reopened).projects[0]?.title).toBe("Radio");
      } finally {
        reopened.close();
      }
      db.exec("UPDATE project SET brief='battery'");
      expect(matches()).toHaveLength(0);
      db.exec("DELETE FROM state_block; DELETE FROM state; DELETE FROM history");
      db.exec("DELETE FROM project_key; DELETE FROM project; PRAGMA user_version=50");
      await expect(openCatalog(path)).rejects.toThrow("Unsupported catalog version");
      expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(50);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("restore checks managed blobs before publishing a clean profile", async () => {
  const { saveBackup, restoreBackup } = await import("../packages/sqlite/recovery");
  const { mkdirSync, writeFileSync, existsSync, readFileSync } = await import("node:fs");
  const { createHash } = await import("node:crypto");
  const root = mkdtempSync(join(tmpdir(), "hub recovery "));
  try {
    const path = join(root, "catalog.sqlite");
    (await openCatalog(path)).close();
    const hash = createHash("sha256").update("demo").digest("hex");
    mkdirSync(join(root, "artifacts"));
    writeFileSync(join(root, "artifacts", hash), "demo");
    const saved = await saveBackup(path);
    const target = join(root, "restored");
    restoreBackup(saved, target);
    expect(readFileSync(join(target, "artifacts", hash), "utf8")).toBe("demo");
    expect(() => restoreBackup(saved, target)).toThrow();
    writeFileSync(join(saved, "artifacts", hash), "Demo");
    expect(() => restoreBackup(saved, join(root, "bad"))).toThrow();
    expect(existsSync(join(root, "bad"))).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a backup waits out a commit in progress; any other failure is told at once and leaves nothing half made", async () => {
  const { restoreBackup, saveBackup } = await import("../packages/sqlite/recovery");
  const { readdirSync, writeFileSync } = await import("node:fs");
  const root = mkdtempSync(join(tmpdir(), "hub-busy-"));
  const path = join(root, "catalog.sqlite");
  (await openCatalog(path)).close();
  const writer = new DatabaseSync(path);
  try {
    // The last moment of a commit locks every reader out, whenever in it the backup starts.
    for (const ms of [0, 20, 200]) {
      writer.exec("BEGIN EXCLUSIVE; UPDATE definitions SET record=record");
      const saving = saveBackup(path);
      setTimeout(() => writer.exec("COMMIT"), ms);
      restoreBackup(await saving, join(root, `restored-${ms}`));
    }
    expect(readdirSync(`${path}.backups`)).toHaveLength(3);
    const damaged = join(root, "damaged.sqlite");
    writeFileSync(damaged, "not a catalog ".repeat(1000));
    const start = performance.now();
    await expect(saveBackup(damaged)).rejects.toThrow("not a database");
    expect(performance.now() - start).toBeLessThan(2000);
    expect(readdirSync(`${damaged}.backups`)).toEqual([]);
  } finally {
    writer.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("project creation and revisioned editing survive restart and reject stale writes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-edit-"));
  const path = join(dir, "catalog.sqlite");
  try {
    const store = await openCatalog(path);
    const input = {
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "  Draft  ", categories: ["Design", "Art"], tags: ["blue", "sky"] },
    };
    const created = store.save(input);
    expect(store.save(input)).toEqual(created);
    const edit = {
      ...input,
      requestId: crypto.randomUUID(),
      id: created.id,
      expectedRevision: 1,
      fields: {
        ...input.fields,
        title: "Final",
        status: "Paused",
        categories: ["Design", "Photo"],
        brief: "waiting",
        priority: "High",
        nextAction: "print",
        revisitDate: "2027-03-02",
        resumeConditions: "ink",
      },
    };
    const saved = store.save(edit);
    expect(() => store.save({ ...edit, requestId: crypto.randomUUID() })).toThrow("Conflict");
    expect(() =>
      store.save({
        ...edit,
        expectedRevision: 2,
        requestId: crypto.randomUUID(),
        fields: { title: " " },
      }),
    ).toThrow();
    store.close();
    const again = await openCatalog(path);
    try {
      expect(list(again).projects).toEqual([saved]);
      expect(saved.history[1]?.before?.title).toBe("Draft");
      expect(saved.history[1]?.after).toEqual({ key: "DR", ...edit.fields });
    } finally {
      again.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("v1 migration keeps the original and rebuilds search; a failed migration rolls back", async () => {
  const { readdirSync } = await import("node:fs");
  const root = mkdtempSync(join(tmpdir(), "hub-legacy-"));
  try {
    for (const valid of [true, false]) {
      const path = join(root, valid ? "good.sqlite" : "legacy.sqlite");
      const db = new DatabaseSync(path);
      db.exec(`CREATE TABLE project(id TEXT PRIMARY KEY,title TEXT NOT NULL,category TEXT NOT NULL,status TEXT NOT NULL,brief TEXT NOT NULL) STRICT;
 CREATE VIRTUAL TABLE project_search USING fts5(title,brief,content='project',content_rowid='rowid');
 INSERT INTO project VALUES('old','Boat','Design','Active','mast');PRAGMA user_version=1`);
      if (!valid) db.exec("UPDATE project SET title=''");
      db.close();
      if (valid) {
        const current = await openCatalog(path);
        try {
          expect(list(current).projects[0]).toMatchObject({
            categories: ["Design"],
            history: [{ actor: "Migration" }],
          });
        } finally {
          current.close();
        }
      } else await expect(openCatalog(path)).rejects.toThrow();
      const check = new DatabaseSync(path);
      try {
        expect(check.prepare("PRAGMA user_version").get()?.user_version).toBe(valid ? 49 : 1);
        if (valid)
          expect(
            check
              .prepare("SELECT rowid FROM project_search WHERE project_search MATCH 'mast'")
              .all(),
          ).toHaveLength(1);
        else expect(check.prepare("SELECT category FROM project").get()?.category).toBe("Design");
      } finally {
        check.close();
      }
      const base = `${path}.backups`;
      const saved = new DatabaseSync(join(base, readdirSync(base)[0] ?? "", "catalog.sqlite"), {
        readOnly: true,
      });
      try {
        expect(saved.prepare("PRAGMA user_version").get()?.user_version).toBe(1);
      } finally {
        saved.close();
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("daily snapshot preserves revision history and refuses database corruption", async () => {
  const { readdirSync, readFileSync, writeFileSync, existsSync } = await import("node:fs");
  const { dailyBackup, restoreBackup } = await import("../packages/sqlite/recovery");
  const dir = mkdtempSync(join(tmpdir(), "hub-daily-"));
  const path = join(dir, "catalog.sqlite");
  try {
    const catalog = await openCatalog(path);
    const created = catalog.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "One" },
    });
    const edited = catalog.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 1,
      id: created.id,
      fields: { title: "Two" },
    });
    catalog.close();
    await dailyBackup(path);
    await dailyBackup(path);
    const root = `${path}.backups`;
    expect(readdirSync(root)).toHaveLength(1);
    const source = join(root, readdirSync(root)[0] ?? "");
    restoreBackup(source, join(dir, "new"));
    const restored = await openCatalog(join(dir, "new", "catalog.sqlite"));
    try {
      expect(list(restored).projects).toEqual([edited]);
    } finally {
      restored.close();
    }
    const db = join(source, "catalog.sqlite");
    const bytes = readFileSync(db);
    bytes[0] = 0;
    writeFileSync(db, bytes);
    expect(() => restoreBackup(source, join(dir, "bad"))).toThrow("checksum");
    expect(existsSync(join(dir, "bad"))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("portable export retains revisions and quotes Markdown input", async () => {
  const { exportCatalog } = await import("../packages/sqlite/export");
  const { readFileSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "hub-export-"));
  try {
    const catalog = await openCatalog(join(dir, "catalog.sqlite"));
    const row = catalog.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Export", brief: "one\n<img src='outside'>" },
    });
    const id = crypto.randomUUID();
    const created = catalog.work(
      {
        projectId: row.id,
        expectedRevision: 1,
        requestId: id,
        action: { type: "create", fields: { kind: "Issue", title: "one\n<img src='work'>" } },
      },
      "owner",
    );
    const updated = catalog.work(
      {
        projectId: row.id,
        expectedRevision: created.revision,
        requestId: crypto.randomUUID(),
        action: { type: "comment", id, note: "example" },
      },
      "owner",
    );
    catalog.close();
    const target = join(dir, "export");
    await exportCatalog(dir, target);
    expect(JSON.parse(readFileSync(join(target, "projects.json"), "utf8"))).toEqual({
      version: 2,
      projects: [updated],
    });
    expect(readFileSync(join(target, "projects.md"), "utf8")).not.toContain("\n<img");
    expect(readFileSync(join(target, "projects.md"), "utf8")).toContain("\n    <img");
    await expect(exportCatalog(dir, target)).rejects.toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("failed history insert rolls back fields, membership and search", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-tx-"));
  const path = join(dir, "catalog.sqlite");
  const store = await openCatalog(path);
  const db = new DatabaseSync(path);
  try {
    const item = store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Original", tags: ["safe"] },
    });
    db.exec(
      "CREATE TRIGGER stop BEFORE INSERT ON history BEGIN SELECT RAISE(ABORT,'test failure'); END;",
    );
    expect(() =>
      store.save({
        version: 2,
        requestId: crypto.randomUUID(),
        id: item.id,
        expectedRevision: 1,
        fields: { title: "Replacement", tags: ["new"] },
      }),
    ).toThrow("test failure");
    expect(list(store).projects).toEqual([item]);
    expect(
      db.prepare("SELECT rowid FROM project_search WHERE project_search MATCH 'Original'").all(),
    ).toHaveLength(1);
  } finally {
    db.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("global search intersects tokens across current fields and exact labels", () => {
  const [first] = samples;
  if (!first) throw Error("Missing fixture");
  const p = {
    ...first,
    title: "Café control",
    tags: ["lab", "audio"],
    revisitDate: "2027-01-21",
    resumeConditions: "parts arrive",
    nextAction: "Calibrate",
    priority: "High" as const,
  };
  const records = [p, ...samples];
  const filters = { category: "Electronics", tag: "lab", priority: "High" };
  const { search } = indexPortfolio(records);
  expect(search("CAFE audio arrive 2027 calib", filters)).toEqual([p]);
  expect(search("", { ...filters, tag: "la" })).toEqual([]);
  expect(search("", { ...filters, category: "Art" })).toEqual([]);
  expect(search("", { ...filters, priority: "Low" })).toEqual([]);
});

test("managed covers are scoped, deduplicated, verified, backed up and retained for history", async () => {
  const { createHash } = await import("node:crypto");
  const { readFileSync, readdirSync, unlinkSync, writeFileSync } = await import("node:fs");
  const { saveBackup, restoreBackup } = await import("../packages/sqlite/recovery");
  const dir = mkdtempSync(join(tmpdir(), "hub-covers-"));
  const path = join(dir, "catalog.sqlite");
  const db = await openCatalog(path);
  try {
    const bytes = readFileSync("tests/fixtures/solid.jpg");
    const cover = createHash("sha256").update(bytes).digest("hex");
    const jpeg = bytes.toString("base64");
    const create = {
      version: 2,
      expectedRevision: 0,
      requestId: crypto.randomUUID(),
      fields: { title: "Draft", cover },
    };
    expect(() => db.save(create)).toThrow("Missing cover");
    expect(() => db.save(create, "AAAA")).toThrow();
    expect(() =>
      db.save({ ...create, fields: { title: "Draft", cover: "../image" } }, jpeg),
    ).toThrow();
    expect(db.all()).toHaveLength(0);
    const item = db.save(create, jpeg);
    expect(db.cover(item.id, cover)).toBe(jpeg);
    expect(db.cover("invalid", cover)).toBeNull();
    db.save({ ...create, requestId: crypto.randomUUID() }, jpeg);
    expect(readdirSync(join(dir, "artifacts"))).toEqual([cover]);
    // Choosing the same picture again mends a damaged file, which had stopped every backup.
    writeFileSync(join(dir, "artifacts", cover), bytes.subarray(0, 100));
    expect(db.cover(item.id, cover)).toBeNull();
    await expect(saveBackup(path)).rejects.toThrow("checksum");
    db.save({ ...create, requestId: crypto.randomUUID() }, jpeg);
    expect(db.cover(item.id, cover)).toBe(jpeg);
    const saved = await saveBackup(path);
    const target = join(dir, "restored");
    restoreBackup(saved, target);
    const copy = await openCatalog(join(target, "catalog.sqlite"));
    try {
      expect(copy.cover(item.id, cover)).toBe(jpeg);
    } finally {
      copy.close();
    }
    const updated = db.save({
      ...create,
      id: item.id,
      expectedRevision: 1,
      requestId: crypto.randomUUID(),
      fields: { title: "No cover" },
    });
    expect(updated.history[1]?.before?.cover).toBe(cover);
    expect(db.cover(item.id, cover)).toBeNull();
    unlinkSync(join(dir, "artifacts", cover));
    await expect(saveBackup(path)).rejects.toThrow("Missing cover");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("v2 catalog upgrades without altering history and keeps its pre-migration backup", async () => {
  const { readdirSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "hub-v2-"));
  const path = join(dir, "catalog.sqlite");
  try {
    const current = await openCatalog(path);
    const created = current.save({
      version: 2,
      expectedRevision: 0,
      requestId: crypto.randomUUID(),
      fields: { title: "Legacy" },
    });
    current.close();
    const old = new DatabaseSync(path);
    old.exec(
      "DROP TABLE definitions; DROP TABLE operations; DROP TABLE planning; DROP TABLE inference_usage; DROP TABLE project_location; ALTER TABLE project DROP COLUMN cover; PRAGMA user_version=2",
    );
    old.close();
    const upgraded = await openCatalog(path);
    try {
      expect(list(upgraded).projects).toEqual([created]);
    } finally {
      upgraded.close();
    }
    const root = `${path}.backups`;
    const saved = new DatabaseSync(join(root, readdirSync(root)[0] ?? "", "catalog.sqlite"), {
      readOnly: true,
    });
    try {
      expect(saved.prepare("PRAGMA user_version").get()?.user_version).toBe(2);
    } finally {
      saved.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("v12 migrates with rollback snapshot, preserves mapped work and definitions on restore", async () => {
  const { saveBackup, restoreBackup } = await import("../packages/sqlite/recovery");
  const { readdirSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "hub-map-"));
  try {
    const path = join(dir, "catalog.sqlite");
    const old = await openCatalog(path);
    const p = old.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Legacy", tags: ["One"] },
    });
    old.close();
    const db = new DatabaseSync(path);
    db.exec("DROP TABLE definitions; PRAGMA user_version=12");
    db.close();
    const store = await openCatalog(path);
    expect(store.get(p.id)).toEqual(p);
    const prefs = store.preferences();
    const id = crypto.randomUUID();
    const stage = { id, name: "Checking", semantic: "Review" as const, color: "#abcdef" };
    prefs.stages.push(stage);
    const saved = store.configure(prefs, undefined);
    expect(() => store.configure(prefs, undefined)).toThrow();
    const create = (stage: string, dependencies: string[] = [], retest = false) =>
      store.work(
        {
          requestId: crypto.randomUUID(),
          projectId: p.id,
          expectedRevision: store.get(p.id)?.revision,
          action: {
            type: "create",
            fields: {
              title: "Check",
              kind: "Issue",
              stage,
              stageId: id,
              dependencies,
              retests: retest ? dependencies.map((d) => ({ dependency: d, candidate: "c1" })) : [],
            },
          },
        },
        "desktop",
      );
    expect(() => create("Done")).toThrow();
    const item = create("Review");
    const work = item.history.at(-1)?.work;
    if (!work || !("item" in work)) throw Error();
    // A prerequisite in a stage that behaves like Review blocks, except for a
    // retest (B70) of the candidate its review delivered (B74).
    expect(() => create("Review", [work.item.id])).toThrow("blocked");
    expect(() => create("Review", [work.item.id], true)).toThrow("blocked");
    const act = (action: object) =>
      store.work(
        {
          requestId: crypto.randomUUID(),
          projectId: p.id,
          expectedRevision: store.get(p.id)?.revision,
          action,
        },
        "desktop",
      );
    act({ type: "claim", id: work.item.id, worker: { kind: "Human", name: "Owner" } });
    act({ type: "review", id: work.item.id, note: "Ready", candidate: "c1", release: true });
    const latest = create("Review", [work.item.id], true);
    expect(() =>
      store.configure({ ...saved, stages: prefs.stages.slice(0, -1) }, undefined),
    ).toThrow();
    stage.name = "QA";
    prefs.revision = saved.revision;
    const renamed = store.configure(prefs, undefined);
    store.close();
    const base = `${path}.backups`;
    const snapshot = join(base, readdirSync(base)[0] ?? "");
    restoreBackup(snapshot, join(dir, "rollback"));
    const previous = new DatabaseSync(join(dir, "rollback", "catalog.sqlite"));
    expect(previous.prepare("PRAGMA user_version").get()?.user_version).toBe(12);
    previous.close();
    restoreBackup(await saveBackup(path), join(dir, "restore"));
    const copy = await openCatalog(join(dir, "restore", "catalog.sqlite"));
    expect(copy.preferences()).toEqual(renamed);
    expect(copy.get(p.id)).toEqual(latest);
    copy.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("retire built-ins atomically across projects and issue overrides, retaining history", async () => {
  const db = await openCatalog(":memory:");
  try {
    const p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Radio" },
    });
    const prev = db.work(
      {
        requestId: crypto.randomUUID(),
        projectId: p.id,
        expectedRevision: 1,
        action: { type: "create", fields: { kind: "Issue", title: "Tune", priority: "Normal" } },
      },
      "owner",
    );
    const before = db.preferences();
    const next = {
      ...before,
      defaultStatus: "Active",
      defaultPriority: "High",
      statuses: before.statuses.filter((r) => r.id !== "Planned"),
      priorities: before.priorities.filter((r) => r.id !== "Normal"),
      retired: [
        { group: "statuses", id: "Planned", name: "Planned", replacement: "Active" },
        { group: "priorities", id: "Normal", name: "Normal", replacement: "High" },
      ],
    };
    expect(() => db.configure({ ...next, retired: next.retired.slice(0, 1) }, undefined)).toThrow();
    expect(db.get(p.id)).toEqual(prev);
    db.configure(next, undefined);
    const changed = db.get(p.id);
    expect(changed).toMatchObject({ priority: "High", status: "Active", revision: 4 });
    expect(changed?.history.slice(0, 2)).toEqual(prev.history);
    expect(changed?.history.at(-1)?.work).toMatchObject({ item: { priority: "High" } });
    expect(
      db.save({
        version: 2,
        requestId: crypto.randomUUID(),
        expectedRevision: 0,
        fields: { title: "Another" },
      }),
    ).toMatchObject({ priority: "High", status: "Active" });
  } finally {
    db.close();
  }
});

test("schema 13 status aliases upgrade with a reversible snapshot and completion flags", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-upgrade-"));
  const path = join(dir, "catalog.sqlite");
  try {
    const store = await openCatalog(path);
    const { retired, ...prefs } = store.preferences();
    store.close();
    const id = crypto.randomUUID();
    const legacy = {
      ...prefs,
      statuses: [
        ...prefs.statuses.map(({ completed, ...row }) => ({ ...row, semantic: row.id })),
        { id, color: "#223344", name: "Filed", semantic: "Completed" },
      ],
    };
    const db = new DatabaseSync(path);
    db.prepare("UPDATE definitions SET record=?").run(JSON.stringify(legacy));
    db.exec("PRAGMA user_version=13");
    db.close();
    const migrated = await openCatalog(path);
    expect(migrated.preferences().statuses.at(-1)).toMatchObject({ id, completed: true });
    migrated.close();
    const { readdirSync } = await import("node:fs");
    const { restoreBackup, saveBackup } = await import("../packages/sqlite/recovery");
    const base = `${path}.backups`;
    restoreBackup(join(base, readdirSync(base)[0] ?? ""), join(dir, "prior"));
    const prior = new DatabaseSync(join(dir, "prior", "catalog.sqlite"));
    expect(prior.prepare("PRAGMA user_version").get()?.user_version).toBe(13);
    expect(
      JSON.parse(String(prior.prepare("SELECT record FROM definitions").get()?.record)),
    ).toEqual(legacy);
    prior.close();
    restoreBackup(await saveBackup(path), join(dir, "latest"));
    const restored = await openCatalog(join(dir, "latest", "catalog.sqlite"));
    expect(restored.preferences().statuses.at(-1)?.completed).toBe(true);
    restored.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a full disk is named as the reason, and nothing of the write is there (B91)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-full-"));
  let db: DatabaseSync | undefined;
  const exec = DatabaseSync.prototype.exec;
  // The limit counts for one connection only, so it has to be set on the catalog's own.
  const spy = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (
    this: DatabaseSync,
    sql,
  ) {
    db ??= this;
    exec.call(this, sql);
  });
  const store = await openCatalog(join(dir, "test.sqlite"));
  spy.mockRestore();
  try {
    // A few pages of a new catalog are free, which a write would get before the disk is asked.
    db?.exec("VACUUM");
    const { id } = store.save({
      ...{ version: 2, requestId: crypto.randomUUID(), expectedRevision: 0 },
      fields: { title: "Radio", key: "RA" },
    });
    const text = "x".repeat(3_900);
    const caller = { authorize: () => {} };
    const fields = { kind: "Issue" as const, title: "Order the case", description: text };
    const requestId = crypto.randomUUID();
    const work = { requestId, projectId: id, expectedRevision: 1 };
    const tries = {
      work: () => workReply(store, caller, { ...work, action: { type: "create", fields } }),
      plan: () =>
        planReply(caller, store, {
          ...{ requestId, expected: 0 },
          action: { type: "idea", title: "Lamp", category: "Home", prompt: "", text },
        }),
      discuss: () =>
        discussionDesk(store)({
          type: "write",
          command: {
            ...{ requestId, projectId: id, discussion: null },
            action: {
              ...{ type: "start", kind: "question", subject: "Case", body: text },
              ...{ to: { kind: "Agent", name: "Scout" }, audience: "project" },
            },
          },
        }),
      agent: () =>
        dispatch(
          store,
          { projectId: id, write: true, client: "g", name: "Scout" },
          {
            ...{ schemaVersion: 1, requestId, operation: "issue" },
            payload: {
              ...{
                expectedRevision: 1,
                title: "Hum",
                scope: text.slice(0, 1900),
                acceptance: "Quiet",
              },
              dependencies: [],
            },
          },
        ),
    };
    const full = "The disk is full, so nothing was saved. Try again once there's more room on it.";
    const limit = (pages: number) => db?.exec(`PRAGMA max_page_count=${pages}`);
    const before = JSON.stringify([store.all(), store.planning()]);
    for (const [what, write] of Object.entries(tries)) {
      limit(1);
      const said = (await write()) as { ok: boolean; reason?: string; why?: string };
      expect(said, what).toMatchObject({ ok: false, why: expect.stringContaining(full) });
      expect(said.reason, what).toBe(what === "agent" ? "internal" : "storage");
      expect(JSON.stringify([store.all(), store.planning()]), what).toBe(before);
    }
    // No agent makes the room itself.
    expect(tries.agent()).toMatchObject({ why: expect.stringMatching(/don't delete anything/) });
    limit(1_000_000);
    expect(tries.work()).toMatchObject({ ok: true });
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
