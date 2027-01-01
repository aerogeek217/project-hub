import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  createReadStream,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { copyFile, readdir, readFile, stat, utimes } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { setImmediate } from "node:timers/promises";
import { z } from "zod";
import { computerColumns } from "./computer";
import { rulesColumns } from "./rules";
import { compareIn, stateColumns } from "./state";
import { syncColumns } from "./synced";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const manifest = z.strictObject({
  format: z.literal(1),
  schema: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
    z.literal(6),
    z.literal(7),
    z.literal(8),
    z.literal(9),
    z.literal(10),
    z.literal(11),
    z.literal(12),
    z.literal(13),
    z.literal(14),
    z.literal(15),
    z.literal(16),
    z.literal(17),
    z.literal(18),
    z.literal(19),
    z.literal(20),
    z.literal(21),
    z.literal(22),
    z.literal(23),
    z.literal(24),
    z.literal(25),
    z.literal(26),
    z.literal(27),
    z.literal(28),
    z.literal(29),
    z.literal(30),
    z.literal(31),
    z.literal(32),
    z.literal(33),
    z.literal(34),
    z.literal(35),
    z.literal(36),
    z.literal(37),
    z.literal(38),
    z.literal(39),
    z.literal(40),
    z.literal(41),
    z.literal(42),
    z.literal(43),
    z.literal(44),
    z.literal(45),
    z.literal(46),
    z.literal(47),
    z.literal(48),
    z.literal(49),
  ]),
  database: digest,
  artifacts: digest.array().max(10000),
});
/** How much of a file is in memory at a time. */
const partBytes = 4 * 1024 * 1024;
/** A file in parts, so that its size doesn't matter (B185). It has to be a file, and no link to one. */
function* partsOf(file: string) {
  if (!lstatSync(file).isFile()) throw Error("Invalid backup file");
  const from = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fstatSync(from);
    if (!stat.isFile()) throw Error("Invalid backup file");
    // One byte more, so that a small picture is read in one go and its end is seen.
    const bytes = Buffer.allocUnsafe(Math.min(partBytes, stat.size + 1));
    for (let n = readSync(from, bytes); n > 0; n = readSync(from, bytes))
      yield bytes.subarray(0, n);
  } finally {
    closeSync(from);
  }
}
/**
 * SQLite starts a copy anew when somebody writes to the catalog meanwhile. A large one that is
 * written to often would never be done, so after some starts Hub copies more at a time, and in the
 * end all of it at once, which nobody can interrupt. Whoever writes waits for a step. All of a
 * gigabyte takes some seconds, and only then can a write be refused as busy.
 */
const all = 0x7fffffff;
const steps = [2_000, 10_000, 50_000, all];
const startsMost = 5;
/** SQLITE_READONLY_ROLLBACK: a program was killed as it wrote, and that has to be undone first. */
const halfWritten = (e: unknown) => (e as { errcode?: unknown } | null)?.errcode === 776;
/** SQLite undoes it with the first read by whoever may write, as when Hub opens the catalog. */
function undoHalf(path: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout=3000");
    db.prepare("PRAGMA user_version").get();
  } finally {
    db.close();
  }
}
async function copyCatalog(path: string, copy: string) {
  try {
    await copyWhole(path, copy);
  } catch (e) {
    if (!halfWritten(e)) throw e;
    rmSync(copy, { force: true });
    undoHalf(path);
    await copyWhole(path, copy);
  }
}
async function copyWhole(path: string, copy: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    // A commit locks readers out for a moment. SQLite waits it out, as for the catalog itself;
    // without this `backup` fails at once, with SQLite's "not an error".
    db.exec("PRAGMA busy_timeout=3000");
    for (const rate of steps) {
      let left = Number.POSITIVE_INFINITY;
      let starts = 0;
      const progress = ({ remainingPages }: { remainingPages: number }) => {
        if (remainingPages >= left) starts++;
        left = remainingPages;
        if (starts > startsMost && rate !== all) throw new StartsAnew();
      };
      try {
        await backup(db, copy, { rate, progress });
        return;
      } catch (e) {
        if (!(e instanceof StartsAnew)) throw e;
        rmSync(copy, { force: true });
      }
    }
  } finally {
    db.close();
  }
}
class StartsAnew extends Error {}
const partial = ".partial-";
/** This computer in the name of such a folder, since two can keep their backups in one place (B227). */
const computer = createHash("sha256").update(hostname()).digest("hex").slice(0, 8);
const ownPartial = `${partial}${process.pid}-${computer}-`;
const named = /^\d{4}-\d\d-\d\d-(manual|migration|daily)-[0-9a-f-]{36}$/;
/** Where backups go unless the owner chose another folder. */
export const backupRoot = (path: string) => `${path}.backups`;
/** Today by this computer's own clock. In UTC an evening is already the next day. */
function localDay(at = new Date()) {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}
/** Whether a folder has nothing but what Hub puts beside its backups, so it can go straight in. */
export const onlyBackups = (names: string[]) =>
  names.every(
    (name) =>
      named.test(name) ||
      name.startsWith(partial) ||
      /^(saved-state-.+\.json|desktop\.ini|\.DS_Store|Thumbs\.db)$/i.test(name),
  );
/** The folders of backups that this process is making. */
const making = new Set<string>();
const runs = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // It is there, but someone else's.
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};
/** Takes away what a backup left that was never done, because Hub closed or the computer stopped. */
function clearPartial(root: string) {
  const day = 24 * 60 * 60 * 1000;
  for (const name of readdirSync(root)) {
    if (!name.startsWith(partial) || making.has(join(root, name))) continue;
    const [, id = 0, on = computer] = /^\.partial-(\d+)-(?:([a-f0-9]{8})-)?/.exec(name) ?? [];
    const pid = Number(id);
    try {
      // Another program may be making one now. An old name doesn't say whose it is.
      const other = pid !== 0 && (on !== computer || (pid !== process.pid && runs(pid)));
      // A computer can sleep for days in the middle of one, and an ID is given out again some day.
      const long = other ? 7 * day : pid === 0 ? day : 0;
      // One from this very millisecond can seem to be from later, so without a wait nothing asks.
      if (long && Date.now() - lstatSync(join(root, name)).mtimeMs < long) continue;
      rmSync(join(root, name), { recursive: true, force: true });
    } catch {
      // It takes space, but it isn't in the way of a new one.
    }
  }
}
/** Copies a file, and says what the digest of what it copied is. */
function copyHashed(source: string, target: string) {
  const hash = createHash("sha256");
  const to = openSync(target, "wx");
  try {
    for (const bytes of partsOf(source)) {
      hash.update(bytes);
      writeFileSync(to, bytes);
    }
  } finally {
    closeSync(to);
  }
  return hash.digest("hex");
}
function directory(path: string) {
  if (!lstatSync(path).isDirectory()) throw Error("Expected a local directory");
}
function inspect(file: string, keys: string[]) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec("PRAGMA trusted_schema=OFF");
    const version = db.prepare("PRAGMA user_version").get()?.user_version;
    if (
      (version !== 1 &&
        version !== 2 &&
        version !== 3 &&
        version !== 4 &&
        version !== 5 &&
        version !== 6 &&
        version !== 7 &&
        version !== 8 &&
        version !== 9 &&
        version !== 10 &&
        version !== 11 &&
        version !== 12 &&
        version !== 13 &&
        version !== 14 &&
        version !== 15 &&
        version !== 16 &&
        version !== 17 &&
        version !== 18 &&
        version !== 19 &&
        version !== 20 &&
        version !== 21 &&
        version !== 22 &&
        version !== 23 &&
        version !== 24 &&
        version !== 25 &&
        version !== 26 &&
        version !== 27 &&
        version !== 28 &&
        version !== 29 &&
        version !== 30 &&
        version !== 31 &&
        version !== 32 &&
        version !== 33 &&
        version !== 34 &&
        version !== 35 &&
        version !== 36 &&
        version !== 37 &&
        version !== 38 &&
        version !== 39 &&
        version !== 40 &&
        version !== 41 &&
        version !== 42 &&
        version !== 43 &&
        version !== 44 &&
        version !== 45 &&
        version !== 46 &&
        version !== 47 &&
        version !== 48 &&
        version !== 49) ||
      db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").get()
    )
      throw Error("Invalid catalog");
    db.prepare("SELECT id,title,status,brief FROM project").get();
    if (version >= 49) for (const columns of syncColumns) db.prepare(columns).get();
    if (version >= 45) db.prepare(computerColumns).get();
    if (version >= 44) for (const columns of stateColumns) db.prepare(columns).get();
    if (version >= 40) db.prepare(rulesColumns).get();
    if (version >= 38) db.prepare("SELECT projectId,at FROM removed_project").get();
    if (version >= 32) {
      db.prepare(
        "SELECT projectId,entry,reader,discussionId,revision,at FROM discussion_receipt",
      ).get();
      db.prepare(
        "SELECT projectId,discussionId,reader,how,revision,at FROM discussion_watch",
      ).get();
    }
    if (version >= 31) db.prepare("SELECT place FROM discussion").get();
    if (version >= 30)
      db.prepare(
        "SELECT requestId,projectId,item,event,agent,client,at FROM alert_acknowledgement",
      ).get();
    if (version >= 28)
      db.prepare("SELECT requestId,projectId,event,agent,client,at FROM acknowledgement").get();
    if (version >= 27)
      db.prepare(
        "SELECT requestId,discussionId,projectId,revision,record,command FROM discussion",
      ).get();
    if (version >= 15) db.prepare("SELECT key,projectId,current FROM project_key").get();
    if (version >= 13) db.prepare("SELECT record FROM definitions").get();
    if (version >= 10) db.prepare("SELECT projectId,revision,record FROM operations").get();
    if (version >= 8)
      db.prepare("SELECT position,requestId,record,promotedIdea,projectId FROM planning").get();
    if (version >= 7) db.prepare("SELECT day,maximum,actual,status FROM inference_usage").get();
    if (version >= 4) db.prepare("SELECT projectId,device,fileId FROM project_location").get();
    if (version >= 3) {
      const available = new Set(keys);
      // The pictures of a project that syncs come after it, and one can be missing everywhere.
      const its = (id: string) =>
        version >= 49 ? ` WHERE ${id} NOT IN (SELECT projectId FROM synced_project)` : "";
      const refs = db
        .prepare(
          `SELECT cover FROM project${its("id")} UNION
           SELECT json_extract(record,'$.after.cover') FROM history${its("projectId")}`,
        )
        .all();
      for (const { cover } of refs)
        if (cover !== null && !available.has(digest.parse(cover)))
          throw Error("Missing cover artifact");
      // An image the owner kept from a request (B61), and those a resolution names,
      // which nothing writes yet (B60).
      if (version >= 23)
        for (const { image } of db
          .prepare(`SELECT json_extract(record,'$.work.kept.artifact') image FROM history${its("projectId")}
            UNION SELECT json_extract(a.value,'$.key') FROM history h,
              json_each(h.record,'$.work.resolve') r, json_each(r.value,'$.artifacts') a${its("h.projectId")}`)
          .all())
          if (image !== null && !available.has(digest.parse(image)))
            throw Error("Missing image artifact");
    }
    return version;
  } finally {
    db.close();
  }
}
/**
 * Whether another program may have a file open, which on Windows is in the way until it's closed. On
 * some disks one that was deleted meanwhile stays in its folder until then.
 */
const isHeld = (e: unknown) =>
  process.platform === "win32" &&
  ["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"].includes((e as NodeJS.ErrnoException).code ?? "");
const pause = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/**
 * Gives a folder that is done its name. On Windows another program, such as a virus scanner, can have
 * a new file in it open for a moment, and until it's closed the folder can't be renamed. So this tries
 * again for up to `most` milliseconds (PH-167). Anywhere else, and with any other error, waiting
 * wouldn't help.
 */
function settle(dir: string, destination: string, most = 3000) {
  const until = Date.now() + most;
  for (;;) {
    try {
      return renameSync(dir, destination);
    } catch (e) {
      if (!isHeld(e) || Date.now() >= until) throw e;
      pause(20);
    }
  }
}
/**
 * Takes such a folder away again, if it's still there, and says whether it's gone. Windows can need a
 * moment for that too, so this tries again for up to `most` milliseconds, and calls `waits` before.
 */
function clear(dir: string, most = 0, waits?: () => void) {
  const until = Date.now() + most;
  let tell = waits;
  for (;;) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      return true;
    } catch (e) {
      if (!isHeld(e) || Date.now() >= until) return false;
      tell?.();
      tell = undefined;
      pause(200);
    }
  }
}
/**
 * Fills a hidden folder beside `destination` and gives it that name at the end. If that fails, nothing
 * cleans up after it later, so what can't be deleted now is named in the error (PH-185).
 */
export function stage(destination: string, fill: (dir: string) => void) {
  if (existsSync(destination)) throw Error("Choose a new restore directory");
  const dir = mkdtempSync(join(dirname(destination), ".restore-"));
  try {
    fill(dir);
    settle(dir, destination);
  } catch (error) {
    let told = false;
    const gone = clear(dir, 10_000, () => {
      // Whoever stops the command now has to know it too, since nothing more is said then.
      told = true;
      console.error(
        `Hub is still trying to delete the unfinished copy of your data, for up to 10 seconds. If you stop it now, delete this folder yourself:\n${dir}`,
      );
    });
    if (gone) {
      if (told) console.error("Hub has deleted the unfinished copy.");
      throw error;
    }
    throw Error(
      `${error instanceof Error ? error.message : error}\nHub couldn't delete the unfinished copy of your data. Another program may be using a file in it. Delete this folder yourself:\n${dir}`,
      { cause: error },
    );
  }
}
function copyBlob(source: string, target: string, key: string) {
  digest.parse(key);
  directory(source);
  if (copyHashed(join(source, key), join(target, key)) !== key)
    throw Error("Artifact checksum mismatch");
}
/**
 * `differs` hears of each project whose saved state isn't what its history gives (B160), or whose
 * folders and launches don't fit it (B104). The backup says so too and is made all the same, since
 * the history is what counts, and a project that lost something needs its backups most.
 */
export async function saveBackup(
  path: string,
  kind: "manual" | "migration" | "daily" = "manual",
  differs: (projectId: string) => unknown = () => {},
  chosen?: string,
) {
  if (!lstatSync(path).isFile()) throw Error("Missing local catalog");
  const root = chosen ?? backupRoot(path);
  // A chosen folder that is gone isn't made anew, since its disk may only be away (PH-158).
  if (!chosen) mkdirSync(root, { recursive: true });
  directory(root);
  clearPartial(root);
  const dir = mkdtempSync(join(root, ownPartial));
  making.add(dir);
  try {
    const dbPath = join(dir, "catalog.sqlite");
    await copyCatalog(path, dbPath);
    for (const { projectId } of await compareIn(dbPath)) await differs(projectId);

    const source = join(dirname(path), "artifacts");
    const dest = join(dir, "artifacts");
    mkdirSync(dest);
    if (existsSync(source)) directory(source);
    const artifacts = existsSync(source) ? readdirSync(source).sort() : [];
    for (const key of artifacts) copyBlob(source, dest, key);
    const hash = createHash("sha256");
    for (const bytes of partsOf(dbPath)) {
      hash.update(bytes);
      // Hub's window goes on meanwhile.
      await setImmediate();
    }
    const record = manifest.parse({
      format: 1,
      schema: inspect(dbPath, artifacts),
      database: hash.digest("hex"),
      artifacts,
    });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(record));
    const final = join(root, `${localDay()}-${kind}-${randomUUID()}`);
    settle(dir, final);
    return final;
  } finally {
    clear(dir);
    making.delete(dir);
  }
}
/**
 * Keeps the saved state that is about to be replaced, in a file beside the backups (PH-141). It can
 * be the better copy of the project, where it is the history that the disk damaged. `differs` is for
 * whoever reads it, and `blocks` is all of it as Hub had it. A state that can't be kept stays.
 */
export function keepReplaced(
  path: string,
  project: { id: string; title: unknown; key: unknown },
  blocks: readonly unknown[],
  differs: readonly unknown[],
) {
  const root = backupRoot(path);
  mkdirSync(root, { recursive: true });
  directory(root);
  const replaced = new Date().toISOString();
  const name = `saved-state-${project.key ?? "project"}-${replaced.replace(/[:.]/g, "-")}.json`;
  const about =
    "The saved state of a project in Hub as it was before you had it rebuilt. differs has each entry of which it said something else than the history, as both had it. blocks has all of it.";
  const text = JSON.stringify({ about, project, replaced, differs, blocks }, null, 1);
  try {
    writeFileSync(join(root, name), text, { flag: "wx", mode: 0o600, flush: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST")
      rmSync(join(root, name), { force: true });
    throw error;
  }
}
export function restoreBackup(source: string, destination: string) {
  directory(source);
  const list = join(source, "manifest.json");
  const stat = lstatSync(list);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw Error("Invalid backup file");
  const record = manifest.parse(JSON.parse(readFileSync(list, "utf8")));
  stage(destination, (dir) => {
    const file = join(dir, "catalog.sqlite");
    if (copyHashed(join(source, "catalog.sqlite"), file) !== record.database)
      throw Error("Database checksum mismatch");
    if (inspect(file, record.artifacts) !== record.schema) throw Error("Schema mismatch");
    const sourceArtifacts = join(source, "artifacts");
    directory(sourceArtifacts);
    const keys = readdirSync(sourceArtifacts).sort();
    if (JSON.stringify(keys) !== JSON.stringify(record.artifacts))
      throw Error("Artifact list mismatch");
    const dest = join(dir, "artifacts");
    mkdirSync(dest);
    for (const key of record.artifacts) copyBlob(join(source, "artifacts"), dest, key);
  });
}

/** Whether one of these folders has a daily backup of today, or this very one, if it's from today. */
export function hasToday(roots: string[], only?: string) {
  const prefix = `${localDay()}-daily-`;
  return roots.some(
    (root) =>
      existsSync(root) &&
      readdirSync(root).some(
        (name) =>
          name.startsWith(prefix) &&
          (only === undefined || name === only) &&
          existsSync(join(root, name, "manifest.json")),
      ),
  );
}
export async function dailyBackup(path: string, differs?: Parameters<typeof saveBackup>[2]) {
  if (!hasToday([backupRoot(path)])) await saveBackup(path, "daily", differs);
}
/** The backups in a folder, with when each was made and how much space it takes. */
export async function backupsIn(root: string) {
  const found: { name: string; made: number; bytes: number }[] = [];
  /** A managed file has the same size in every backup, since its name is its digest. */
  const sizes = new Map<string, number>();
  for (const name of await readdir(root)) {
    if (!named.test(name)) continue;
    try {
      const dir = join(root, name);
      const list = await stat(join(dir, "manifest.json"));
      const { artifacts } = manifest.parse(
        JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")),
      );
      let bytes = list.size + (await stat(join(dir, "catalog.sqlite"))).size;
      for (const key of artifacts) {
        const size = sizes.get(key) ?? (await stat(join(dir, "artifacts", key))).size;
        sizes.set(key, size);
        bytes += size;
      }
      found.push({ name, made: list.mtimeMs, bytes });
    } catch {
      // It isn't whole, so it's no backup to count on.
    }
  }
  return found;
}
/** The digest of a file, without holding up Hub's window. */
async function digestOf(path: string) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest("hex");
}
/** Copies one backup into another folder and checks every file of it. One that is there stays. */
export async function copyBackup(from: string, name: string, root: string) {
  if (!named.test(name)) throw Error("Invalid backup");
  const source = join(from, name);
  const target = join(root, name);
  if (existsSync(join(target, "manifest.json"))) return;
  directory(source);
  directory(root);
  const list = await readFile(join(source, "manifest.json"), "utf8");
  const record = manifest.parse(JSON.parse(list));
  const dir = mkdtempSync(join(root, ownPartial));
  making.add(dir);
  try {
    mkdirSync(join(dir, "artifacts"));
    for (const [file, digest] of [
      ["catalog.sqlite", record.database],
      ...record.artifacts.map((key) => [join("artifacts", key), key]),
    ] as [string, string][]) {
      await copyFile(join(source, file), join(dir, file), constants.COPYFILE_EXCL);
      if ((await digestOf(join(dir, file))) !== digest) throw Error("Backup checksum mismatch");
    }
    writeFileSync(join(dir, "manifest.json"), list);
    // When it was made is what the owner reads, and not when it was copied.
    const { atime, mtime } = await stat(join(source, "manifest.json"));
    await utimes(join(dir, "manifest.json"), atime, mtime);
    settle(dir, target);
  } finally {
    clear(dir);
    making.delete(dir);
  }
}
