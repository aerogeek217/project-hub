import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { manageLaunch } from "../apps/desktop/launch";
import { manifest } from "../packages/contracts/launches";
import { launches } from "../packages/core/launches";
import { inspectLocation } from "../packages/platform/locations";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

const entry = { name: "Check docs", adapter: "builtin.check-files", argv: ["README.md"], cwd: "." };
const source = { schemaVersion: 1, launches: [entry] };
test("allow only versioned checks with relative paths and unique names", () => {
  expect(manifest.parse(source)).toEqual(source);
  expect(manifest.safeParse({ ...source, schemaVersion: 2 }).success).toBe(false);
  for (const change of [
    { cwd: "../escape" },
    { cwd: "C:/temp" },
    { argv: ["../private"] },
    { argv: ["CON.txt"] },
    { adapter: "shell" },
    { command: "test" },
  ]) {
    expect(manifest.safeParse({ ...source, launches: [{ ...entry, ...change }] }).success).toBe(
      false,
    );
  }
  expect(
    manifest.safeParse({ ...source, launches: [entry, { ...entry, name: "CHECK docs" }] }).success,
  ).toBe(false);
});

test("approval binds the directory and revision once, captures real exit and survives recovery", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub launch "));
  const path = join(dir, "catalog.sqlite");
  const root = join(dir, "source");
  mkdirSync(root);
  const db = await openCatalog(path);
  try {
    const p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Launch" },
    });
    const location = await inspectLocation(root, "folder");
    db.setLocation(
      { action: "attach", kind: "folder", projectId: p.id, expectedRevision: 1 },
      location,
    );
    const add = {
      action: "add",
      locationId: location.id,
      projectId: p.id,
      expectedRevision: 2,
      origin: "manifest",
      source: JSON.stringify(source),
    };
    const approve = async () => true;
    expect(await manageLaunch(db, add, approve)).toMatchObject({ ok: true });
    expect(
      await manageLaunch(db, { ...add, expectedRevision: 3, origin: "local" }, approve),
    ).toEqual({ ok: false, reason: "invalid" });
    const request = { action: "run", name: entry.name, projectId: p.id, expectedRevision: 3 };
    const never = async () => {
      throw Error("Should not start");
    };
    expect(
      await manageLaunch(
        db,
        request,
        async (prompt) => {
          expect(prompt).toContain(root);
          expect(prompt).toContain("README.md");
          return false;
        },
        never,
      ),
    ).toEqual({ ok: false, reason: "cancelled" });
    let now = 0;
    expect(
      await manageLaunch(db, request, approve, never, () => {
        now += 60000;
        return now;
      }),
    ).toEqual({ ok: false, reason: "conflict" });
    expect(await manageLaunch(db, request, approve)).toMatchObject({ ok: true });
    expect(db.get(p.id)?.history.at(-1)?.launch).toMatchObject({ exit: 1 });
    expect(await manageLaunch(db, request, approve, never)).toEqual({
      ok: false,
      reason: "conflict",
    });
    writeFileSync(join(root, "README.md"), "test");
    expect(await manageLaunch(db, { ...request, expectedRevision: 4 }, approve)).toMatchObject({
      ok: true,
    });
    expect(db.get(p.id)?.history.at(-1)?.launch).toMatchObject({ exit: 0 });
    const backup = await saveBackup(path, "manual");
    const restored = join(dir, "restored");
    restoreBackup(backup, restored);
    const copy = await openCatalog(join(restored, "catalog.sqlite"));
    try {
      expect(copy.get(p.id)).toEqual(db.get(p.id));
    } finally {
      copy.close();
    }
    expect(
      await manageLaunch(
        db,
        { ...request, expectedRevision: 5 },
        async () => {
          renameSync(root, join(dir, "old"));
          mkdirSync(root);
          return true;
        },
        never,
      ),
    ).toEqual({ ok: false, reason: "unavailable" });
    expect(
      await manageLaunch(db, { ...request, expectedRevision: 5, action: "remove" }, approve),
    ).toMatchObject({ ok: true });
    const final = db.get(p.id);
    if (!final) throw Error("Project lost");
    expect(launches(final).size).toBe(0);
  } finally {
    db.close();
    rmSync(dir, { force: true, recursive: true });
  }
});
