import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { contextFolder } from "../apps/desktop/context";
import { list } from "../packages/core";
import { openCatalog } from "../packages/sqlite";
import { digestOf } from "../packages/sqlite/state";

test("the pages in the owner's folder are written again once the saved state was found to differ", async () => {
  const dir = mkdtempSync(join(tmpdir(), "state-folder-"));
  const path = join(dir, "catalog.sqlite");
  const uuid = () => crypto.randomUUID();
  let store = await openCatalog(path);
  const fields = { title: "Shed", key: "SH" };
  const { id } = store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields });
  const action = { type: "create", fields: { kind: "Issue", title: "Hinge" } };
  store.work({ projectId: id, requestId: uuid(), expectedRevision: 1, action }, "desktop-owner");
  store.close();
  const db = new DatabaseSync(path);
  const had = String(db.prepare("SELECT lines FROM state_block").get()?.lines);
  const now = had.replace("Hinge", "Hanger");
  db.prepare("UPDATE state_block SET lines=?,digest=?").run(now, digestOf(id, 0, now));
  db.close();
  store = await openCatalog(path);
  const lists = () => {
    const { stages, priorities, statuses } = store.preferences();
    return { stages, priorities, statuses };
  };
  // As apps/desktop/main.ts sets it up.
  const folder = contextFolder({
    profile: dir,
    home: dir,
    projects: () => list(store).projects,
    lists,
    fingerprint: () => JSON.stringify([store.revisions(), store.differs(), lists()]),
    everyMs: 60_000,
    notesEveryMs: 60_000,
  });
  try {
    const target = join(dir, "Project Hub");
    await folder.request({ type: "configure", enabled: true, folder: target });
    const page = () => {
      const [one = ""] = readdirSync(join(target, "projects"));
      return readFileSync(join(target, "projects", one, "context.md"), "utf8");
    };
    expect(page()).toContain("Hanger");
    await store.compareStates(0);
    expect(store.differs()).toHaveLength(1);
    // The look that comes every five seconds.
    await folder.sync();
    expect(page()).toContain("Hinge");
    expect(page()).not.toContain("Hanger");
  } finally {
    folder.stop();
    try {
      store.close();
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});
