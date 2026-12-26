import {
  closeSync,
  existsSync,
  linkSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test } from "vitest";
import { jsonParts } from "../packages/sqlite/export";
import { openCatalog } from "../packages/sqlite/index";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

/*
 * Backups are read, hashed and copied in parts of 4 MiB, so that the size of a catalog doesn't
 * matter (B185, PH-102, C06). A file of 700 MiB was tried by hand: it is too much for each run.
 */
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
/** A catalog of a bit more than two parts, and a backup of it. */
async function made() {
  const dir = mkdtempSync(join(tmpdir(), "hub-parts-"));
  dirs.push(dir);
  const path = join(dir, "catalog.sqlite");
  (await openCatalog(path)).close();
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE ballast(id INTEGER PRIMARY KEY,body BLOB)");
  const put = db.prepare("INSERT INTO ballast(body) VALUES(randomblob(100000))");
  for (let i = 0; i < 90; i++) put.run();
  db.close();
  return { dir, path, backup: await saveBackup(path) };
}

test("a catalog larger than one part comes back byte for byte (B185)", async () => {
  const { dir, backup } = await made();
  const file = join(backup, "catalog.sqlite");
  expect(statSync(file).size).toBeGreaterThan(8 * 1024 * 1024);
  const target = join(dir, "restored");
  restoreBackup(backup, target);
  expect(readFileSync(join(target, "catalog.sqlite")).equals(readFileSync(file))).toBe(true);
});

test("one changed byte in its last part is found, and nothing is left behind (B185)", async () => {
  const { dir, backup } = await made();
  const file = join(backup, "catalog.sqlite");
  const { size } = statSync(file);
  const last = readFileSync(file).at(-1) ?? 0;
  const at = openSync(file, "r+");
  writeSync(at, Buffer.from([last ^ 1]), 0, 1, size - 1);
  closeSync(at);
  const target = join(dir, "restored");
  expect(() => restoreBackup(backup, target)).toThrow("Database checksum mismatch");
  expect(existsSync(target)).toBe(false);
  expect(readdirSync(dir).filter((name) => name.startsWith(".restore-"))).toEqual([]);
});

test.skipIf(process.platform === "win32")(
  "a link in the place of a file in the backup is refused (B185)",
  async () => {
    const { dir, backup } = await made();
    for (const name of ["catalog.sqlite", "manifest.json"]) {
      const [file, elsewhere] = [join(backup, name), join(dir, `other-${name}`)];
      renameSync(file, elsewhere);
      symlinkSync(elsewhere, file);
      expect(() => restoreBackup(backup, join(dir, "restored"))).toThrow("Invalid backup file");
      rmSync(file);
      linkSync(elsewhere, file);
    }
    restoreBackup(backup, join(dir, "restored"));
  },
);

test("a list of files that is too long is refused before it is read (B185)", async () => {
  const { dir, backup } = await made();
  writeFileSync(join(backup, "manifest.json"), " ".repeat(1024 * 1024 + 1));
  expect(() => restoreBackup(backup, join(dir, "restored"))).toThrow("Invalid backup file");
});

test("an export in parts is the text that it was in one (B185)", () => {
  const entry = { at: "x", work: { item: { title: 'Hinge\n"oak"', tags: [], hold: undefined } } };
  for (const value of [
    { version: 1, projects: [{ id: "a", history: [entry, { ...entry, note: null }], notes: {} }] },
    ...[{}, [], [undefined, null, 0, "", []], "a\nb", 5, null, { a: undefined }, [[[[[[[1]]]]]]]],
    { "a\nb": { c: { d: { e: { f: { g: ["h\n", { i: 1 }] } } } } } },
  ])
    expect([...jsonParts(value)].join("")).toBe(JSON.stringify(value, null, 2));
});
