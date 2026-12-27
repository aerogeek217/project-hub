import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import type { Project } from "../packages/contracts";
import { markAction } from "../packages/core/computerMark";
import { withNotes } from "../packages/core/notes";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup } from "../packages/sqlite/recovery";
import { allRows, storeAt, versionOf } from "./fixtures/builds";

/* A catalog that gets the mark of B191: from every format kept, after a cut, and back. */

/** The last build that wrote 47, which isn't there in a shallow checkout. */
const parent = "a0d16ac5";
function folder(t: { onTestFinished: (run: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), "computer-only-"));
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("every format gets to 48 as the build before got to 47, also after a cut (B191)", async (t) => {
  const dir = folder(t);
  const before = await storeAt(parent, dir).catch(() => undefined);
  if (!before) return t.skip();
  for (const format of [40, 42, 43, 44, 45, 46, 47]) {
    const from = join(__dirname, `fixtures/format-${format}.sqlite`);
    const [now, was, cut] = ["now", "was", "cut"].map((name) => join(dir, `${format}-${name}.db`));
    if (!now || !was || !cut) throw Error("unexpected");
    for (const path of [now, was, cut]) copyFileSync(from, path);
    for (const at of ["PRAGMA user_version=48", "COMMIT"]) {
      const { exec } = DatabaseSync.prototype;
      const spy = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (
        this: DatabaseSync,
        sql: string,
      ) {
        if (sql.includes(at)) throw Error("cut");
        exec.call(this, sql);
      });
      await expect(openCatalog(cut)).rejects.toThrow("cut");
      spy.mockRestore();
      expect(allRows(cut)).toEqual(allRows(from));
      expect(versionOf(cut)).toBe(format);
    }
    for (const path of [now, now, cut]) (await openCatalog(path)).close();
    const read = async (open: typeof openCatalog, path: string) => {
      const store = await open(path);
      const found = (store.all() as Project[]).map((p) => withNotes(p, store.notes));
      expect(store.differs()).toEqual([]);
      store.close();
      return found;
    };
    const then = await read(before.openCatalog, was);
    expect(then[0]?.history.length).toBeGreaterThan(30);
    expect(await read(openCatalog, now)).toEqual(then);
    // Nothing but the number tells them apart.
    expect([versionOf(now), versionOf(was)]).toEqual([48, 47]);
    expect(allRows(now)).toEqual(allRows(was));
    expect(allRows(cut)).toEqual(allRows(was));
    await expect(before.openCatalog(now)).rejects.toThrow("Unsupported catalog version");
    expect([versionOf(now), allRows(now)]).toEqual([48, allRows(was)]);
    expect(readdirSync(`${now}.backups`)).toHaveLength(1);
  }
}, 60_000);

for (const format of [40, 42, 47])
  test(`a format ${format} catalog keeps a mark, and goes back to what it was before (B191)`, async (t) => {
    const dir = folder(t);
    const path = join(dir, "catalog.sqlite");
    copyFileSync(join(__dirname, `fixtures/format-${format}.sqlite`), path);
    const before = allRows(path);
    const store = await openCatalog(path);
    const [p] = store.all() as Project[];
    if (!p) throw Error("unexpected");
    const free = [...workspace(p).items.values()].find(
      (item) => item.kind === "Issue" && item.stage !== "Done" && !item.lease,
    );
    if (!free) throw Error("unexpected");
    const action = markAction(free, true);
    const input = { projectId: p.id, requestId: crypto.randomUUID(), action };
    store.work({ ...input, expectedRevision: p.revision }, "desktop-owner");
    store.close();
    const again = await openCatalog(path);
    const kept = again.get(p.id);
    expect(kept && workspace(kept).items.get(free.id)).toMatchObject({ computerOnly: true });
    expect(again.differs()).toEqual([]);
    again.close();
    const [name = ""] = readdirSync(`${path}.backups`);
    restoreBackup(join(`${path}.backups`, name), join(dir, "back"));
    const back = join(dir, "back", "catalog.sqlite");
    expect(versionOf(back)).toBe(format);
    expect(allRows(back)).toEqual(before);
  });
