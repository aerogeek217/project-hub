import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildSync } from "esbuild";
import { afterEach, expect, test, vi } from "vitest";
import { list } from "../packages/core";
import { exportCatalog } from "../packages/sqlite/export";
import { openCatalog } from "../packages/sqlite/index";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { fromLsof, fromProc, openIn } from "./fixtures/openFiles";

/*
 * A second look at backups that are read, hashed and copied in parts (B185, PH-102, C06): damaged
 * and swapped files, a full disk, other work meanwhile, and Hub closing in the middle.
 */

/** What happens to a file as it is opened, after a part was read, or in place of a write. */
const on: {
  open?: (path: string) => void;
  read?: () => void;
  write?: (bytes: Uint8Array) => void;
  rename?: () => void;
  remove?: () => void;
} = {};
vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  return {
    ...real,
    openSync: (...of: Parameters<typeof real.openSync>) => {
      on.open?.(String(of[0]));
      return real.openSync(...of);
    },
    readSync: (fd: number, bytes: Uint8Array) => {
      const n = real.readSync(fd, bytes);
      on.read?.();
      return n;
    },
    writeFileSync: (...of: Parameters<typeof real.writeFileSync>) => {
      if (typeof of[0] === "number") on.write?.(of[1] as Uint8Array);
      return real.writeFileSync(...of);
    },
    renameSync: (...of: Parameters<typeof real.renameSync>) => {
      on.rename?.();
      return real.renameSync(...of);
    },
    rmSync: (...of: Parameters<typeof real.rmSync>) => {
      on.remove?.();
      return real.rmSync(...of);
    },
  };
});

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const what of ["open", "read", "write", "rename", "remove"] as const) delete on[what];
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const digestOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const mib = 1024 * 1024;

/** A profile with so many MiB in its catalog, beside an empty and an ordinary picture. */
async function profile(size: number) {
  const dir = mkdtempSync(join(tmpdir(), "hub-review-"));
  dirs.push(dir);
  const path = join(dir, "catalog.sqlite");
  (await openCatalog(path)).close();
  const db = new DatabaseSync(path);
  db.exec("PRAGMA synchronous=OFF; CREATE TABLE ballast(id INTEGER PRIMARY KEY,body BLOB); BEGIN");
  const put = db.prepare("INSERT INTO ballast(body) VALUES(randomblob(?))");
  for (let i = 0; i < size; i++) put.run(mib);
  db.exec("COMMIT");
  db.close();
  mkdirSync(join(dir, "artifacts"));
  for (const bytes of [Buffer.alloc(0), Buffer.from("a made-up picture")])
    writeFileSync(join(dir, "artifacts", digestOf(bytes)), bytes);
  return { dir, path };
}
const picture = digestOf(Buffer.from("a made-up picture"));
/** Files of these tests that are still open, where the system can say it. */
const open = () => dirs.flatMap((dir) => openIn(dir) ?? []);
const partial = (path: string) =>
  readdirSync(`${path}.backups`).filter((name) => name.startsWith(".partial-"));

const fifo = (file: string) => {
  rmSync(file);
  expect(spawnSync("mkfifo", [file]).status).toBe(0);
};
const folder = (file: string) => {
  rmSync(file);
  mkdirSync(file);
};
const link = (file: string) => {
  renameSync(file, `${file}-elsewhere`);
  symlinkSync(`${file}-elsewhere`, file);
};
test.skipIf(process.platform === "win32")(
  "a damaged file in a backup is refused, and leaves no folder and no open file (B185)",
  async () => {
    const { dir, path } = await profile(5);
    const image = join("artifacts", picture);
    for (const [file, harm] of [
      ["catalog.sqlite", (at: string) => truncateSync(at, 4 * mib)],
      ["catalog.sqlite", (at: string) => truncateSync(at, 0)],
      ["catalog.sqlite", (at: string) => appendFileSync(at, "\0")],
      ["catalog.sqlite", rmSync],
      ["catalog.sqlite", folder],
      ["catalog.sqlite", fifo],
      ["manifest.json", fifo],
      ["manifest.json", rmSync],
      [image, (at: string) => appendFileSync(at, "!")],
      [image, (at: string) => truncateSync(at, 0)],
      [image, rmSync],
      [image, folder],
      [image, fifo],
      [image, link],
      [image, (at: string) => renameSync(at, join(at, "..", "0".repeat(64)))],
      ["artifacts", link],
    ] as const) {
      const backup = await saveBackup(path);
      harm(join(backup, file));
      expect(() => restoreBackup(backup, join(dir, "restored")), file).toThrow();
      expect(readdirSync(dir).sort()).toEqual([
        "artifacts",
        "catalog.sqlite",
        "catalog.sqlite.backups",
      ]);
      expect(open()).toEqual([]);
    }
  },
);

test.skipIf(process.platform === "win32")(
  "these tests see a file that is open, on Linux and on a Mac",
  () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "hub-open-")));
    dirs.push(dir);
    const file = join(dir, "open");
    const ways = [undefined];
    const all = process.platform === "linux" ? [undefined, fromProc] : ways;
    const lsof = ["/usr/sbin/lsof", "/usr/bin/lsof"].find((one) => existsSync(one));
    const each = lsof ? [...all, () => fromLsof(lsof)] : all;
    for (const way of each) expect(openIn(dir, way)).toEqual([]);
    const fd = openSync(file, "w");
    for (const way of each) expect(openIn(dir, way)).toEqual([file]);
    closeSync(fd);
    for (const way of each) expect(openIn(dir, way)).toEqual([]);
  },
);

test("a picture whose name isn't its digest stops a backup, and leaves nothing (B185)", async () => {
  const { dir, path } = await profile(1);
  appendFileSync(join(dir, "artifacts", picture), "!");
  await expect(saveBackup(path)).rejects.toThrow("Artifact checksum mismatch");
  expect(readdirSync(`${path}.backups`)).toEqual([]);
  expect(open()).toEqual([]);
});

test("a file that is swapped or cut off while it is read is refused (B185)", async () => {
  const { dir, path } = await profile(5);
  const backup = await saveBackup(path);
  const target = join(dir, "restored");
  const file = join(backup, "catalog.sqlite");
  const { size } = statSync(file);

  if (process.platform !== "win32") {
    // A link to the same bytes, put there after Hub looked at what it is.
    on.open = (at) => {
      if (at !== file) return;
      delete on.open;
      link(file);
    };
    expect(() => restoreBackup(backup, target)).toThrow("ELOOP");
    rmSync(file);
    renameSync(`${file}-elsewhere`, file);
  }
  on.read = () => {
    delete on.read;
    truncateSync(file, 4 * mib);
  };
  expect(() => restoreBackup(backup, target)).toThrow("Database checksum mismatch");
  expect(size).toBeGreaterThan(5 * mib);
  expect(existsSync(target)).toBe(false);
  expect(readdirSync(dir).filter((name) => name.startsWith(".restore-"))).toEqual([]);
  expect(open()).toEqual([]);
});

test("a disk that is full after the first part leaves nothing behind (B185)", async () => {
  const { dir, path } = await profile(5);
  const backup = await saveBackup(path);
  let writes = 0;
  on.write = () => {
    if (++writes === 2) throw Object.assign(Error("no space left"), { code: "ENOSPC" });
  };
  expect(() => restoreBackup(backup, join(dir, "restored"))).toThrow("no space left");
  expect(readdirSync(dir).filter((name) => name.startsWith(".restore-"))).toEqual([]);
  writes = 1;
  await expect(saveBackup(path)).rejects.toThrow("no space left");
  expect(partial(path)).toEqual([]);
  expect(open()).toEqual([]);
});

/** The next so many tries to rename something end in this error. Gives how many tries there were. */
function refuses(times: number, code: string) {
  let tries = 0;
  on.rename = () => {
    tries++;
    if (tries <= times) throw Object.assign(Error(code), { code });
  };
  return () => tries;
}
/** Runs it as on that system. */
async function onSystem(name: NodeJS.Platform, run: () => Promise<void>) {
  const { platform } = process;
  Object.defineProperty(process, "platform", { value: name });
  try {
    await run();
  } finally {
    Object.defineProperty(process, "platform", { value: platform });
  }
}
test("a backup and a restore get done while Windows holds a new file for a moment (PH-167)", async () => {
  const { dir, path } = await profile(1);
  await onSystem("win32", async () => {
    let tries = refuses(3, "EPERM");
    const backup = await saveBackup(path);
    expect(tries()).toBe(4);
    tries = refuses(2, "EBUSY");
    restoreBackup(backup, join(dir, "restored"));
    expect(tries()).toBe(3);
    expect(existsSync(join(dir, "restored", "catalog.sqlite"))).toBe(true);
    // One that stays held ends in the error, and nothing is left of it.
    const real = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => real() + (tries() > 2 ? 60_000 : 0));
    tries = refuses(Number.POSITIVE_INFINITY, "EPERM");
    await expect(saveBackup(path)).rejects.toThrow("EPERM");
    expect(tries()).toBe(3);
    // Waiting doesn't help against a full disk.
    vi.restoreAllMocks();
    tries = refuses(1, "ENOSPC");
    await expect(saveBackup(path)).rejects.toThrow("ENOSPC");
    expect(tries()).toBe(1);
  });
  await onSystem("linux", async () => {
    const tries = refuses(1, "EPERM");
    await expect(saveBackup(path)).rejects.toThrow("EPERM");
    expect(tries()).toBe(1);
  });
  expect(partial(path)).toEqual([]);
  expect(readdirSync(`${path}.backups`)).toHaveLength(1);
});

/** The hidden folders in which a restore or an export was putting its files. */
const hidden = (dir: string) =>
  readdirSync(dir).filter((name) => name.startsWith(".restore-") && name !== ".restore-others");
/** A backup, beside a hidden folder that this run of Hub didn't make. */
async function besideOthers() {
  const { dir, path } = await profile(1);
  const others = join(dir, ".restore-others");
  mkdirSync(others);
  writeFileSync(join(others, "mine.txt"), "mine");
  return { dir, backup: await saveBackup(path), others: join(others, "mine.txt") };
}
/** The clock goes on by so much each time that somebody looks at it. */
function hurry(ms: number) {
  const real = Date.now;
  let ahead = 0;
  vi.spyOn(Date, "now").mockImplementation(() => {
    ahead += ms;
    return real() + ahead;
  });
}

test.skipIf(process.platform !== "win32")(
  "a file that stays open on Windows leaves no hidden copy, or the error says where it is (PH-185)",
  async () => {
    const { dir, backup, others } = await besideOthers();
    const target = join(dir, "new");
    for (const [file, run] of [
      ["catalog.sqlite", async () => restoreBackup(backup, target)],
      ["projects.json", () => exportCatalog(dir, target)],
    ] as const)
      for (const frees of [true, false]) {
        let holder: DatabaseSync | undefined;
        let removes = 0;
        on.rename = () => {
          // SQLite opens a file as other programs do, so Windows neither moves nor deletes it.
          holder ??= new DatabaseSync(join(dir, String(hidden(dir)[0]), file));
        };
        on.remove = () => {
          if (++removes === 2 && frees) holder?.close();
        };
        const waits = vi.spyOn(console, "error").mockImplementation(() => {});
        hurry(4000);
        const said = await run().then(
          () => "",
          (e: Error) => e.message,
        );
        const told = waits.mock.calls.map(([text]) => String(text));
        vi.restoreAllMocks();
        delete on.rename;
        delete on.remove;
        const [left] = hidden(dir);
        if (holder?.isOpen) holder.close();
        // It says so once, before it waits, for whoever stops it now, and then that it's gone.
        expect(told.slice(1)).toEqual(frees ? ["Hub has deleted the unfinished copy."] : []);
        expect(told[0]).toContain("If you stop it now, delete this folder yourself:\n");
        expect(said).toMatch(/^E(PERM|ACCES|BUSY)/);
        expect(existsSync(target)).toBe(false);
        expect(readFileSync(others, "utf8")).toBe("mine");
        expect(left === undefined, `${file}, ${frees}`).toBe(frees);
        if (!left) {
          expect(said).not.toContain("delete");
          continue;
        }
        expect(said.split("\n").at(-1)).toBe(join(dir, left));
        expect(told[0]?.split("\n").at(-1)).toBe(join(dir, left));
        rmSync(join(dir, left), { recursive: true });
      }
  },
  60_000,
);

test("only Windows needs more tries to delete a copy that failed, and each system says where it is (PH-185)", async () => {
  const { dir, backup, others } = await besideOthers();
  for (const [system, code, tries] of [
    ["win32", "EBUSY", 4],
    ["win32", "ENOTEMPTY", 4],
    ["win32", "EIO", 1],
    ["linux", "EBUSY", 1],
  ] as const)
    await onSystem(system, async () => {
      let removes = 0;
      on.write = () => {
        throw Object.assign(Error("no space left"), { code: "ENOSPC" });
      };
      on.remove = () => {
        removes++;
        throw Object.assign(Error(code), { code });
      };
      const waits = vi.spyOn(console, "error").mockImplementation(() => {});
      hurry(3000);
      let said: unknown;
      try {
        restoreBackup(backup, join(dir, "new"));
      } catch (e) {
        said = e;
      }
      expect(waits).toHaveBeenCalledTimes(tries > 1 ? 1 : 0);
      vi.restoreAllMocks();
      delete on.write;
      delete on.remove;
      const [left] = hidden(dir);
      expect(removes, `${system}, ${code}`).toBe(tries);
      const { message, cause } = said as Error;
      expect(message).toBe(
        `no space left\nHub couldn't delete the unfinished copy of your data. Another program may be using a file in it. Delete this folder yourself:\n${join(dir, String(left))}`,
      );
      expect(cause).toMatchObject({ code: "ENOSPC" });
      rmSync(join(dir, String(left)), { recursive: true });
    });
  expect(readFileSync(others, "utf8")).toBe("mine");
});

test("two backups at once, with writes between their parts, both restore whole (B185)", async () => {
  const { dir, path } = await profile(12);
  const store = await openCatalog(path);
  const add = (title: string) =>
    store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title },
    });
  add("Shed");
  let going = true;
  let written = 0;
  const both = Promise.all([saveBackup(path), saveBackup(path, "daily")]).finally(() => {
    going = false;
  });
  // Once the copy is made, a write falls between the parts of each hash.
  for (; going; written++) {
    await new Promise((done) => setTimeout(done, 40));
    add(`Hinge ${written}`);
  }
  store.close();
  for (const [i, backup] of (await both).entries()) {
    const target = join(dir, `restored-${i}`);
    restoreBackup(backup, target);
    const again = await openCatalog(join(target, "catalog.sqlite"));
    expect(again.differs()).toEqual([]);
    // All of one moment: no project is missing before the last one that is in it.
    const titles = list(again).projects.map(({ title }) => title);
    expect(titles.sort()).toEqual(["Shed", ...titles.slice(1).map((_, n) => `Hinge ${n}`)].sort());
    again.close();
  }
  expect(partial(path)).toEqual([]);
});

test("a backup of a catalog that others write to gets done (B185)", async () => {
  const { path } = await profile(40);
  const db = new DatabaseSync(path);
  db.exec("PRAGMA synchronous=OFF; PRAGMA busy_timeout=3000");
  const write = db.prepare("UPDATE ballast SET body=randomblob(9) WHERE id=1");
  // Often, as the catalog is small. One of 770 MiB is held up by a write every half a second.
  const timer = setInterval(() => write.run(), 4);
  const saved = saveBackup(path).then(() => "done");
  // It takes a second or two, and longer while the computer runs other tests.
  const late = new Promise((done) => setTimeout(done, 10_000, "still copying"));
  const first = await Promise.race([saved, late]);
  clearInterval(timer);
  await saved;
  db.close();
  expect(first).toBe("done");
}, 20_000);

test("what is left when Hub closes while it hashes goes with the next backup (B185)", async () => {
  const { dir, path } = await profile(12);
  const outfile = join(dir, "closing.cjs");
  const contents = `
    import { existsSync, readdirSync } from "node:fs";
    import { saveBackup } from "./packages/sqlite/recovery";
    const root = ${JSON.stringify(`${path}.backups`)};
    // The folder for the pictures is there from just before the hash.
    const close = () => {
      const names = existsSync(root) ? readdirSync(root) : [];
      if (names.some((name) => name.startsWith(".partial-") && existsSync(root + "/" + name + "/artifacts")))
        process.exit(7);
      setImmediate(close);
    };
    saveBackup(${JSON.stringify(path)}).then(() => process.exit(0));
    close();`;
  buildSync({
    stdin: { contents, resolveDir: process.cwd(), loader: "ts" },
    ...{ bundle: true, platform: "node", outfile },
  });
  const { status } = spawnSync(process.execPath, [outfile]);
  // 0 if the backup was done first, which is as good.
  expect([0, 7]).toContain(status);
  await saveBackup(path);
  expect(partial(path)).toEqual([]);
}, 20_000);

test("a small picture doesn't take the memory of a large catalog (B185)", async () => {
  const { dir, path } = await profile(1);
  for (let i = 0; i < 50; i++) {
    const bytes = Buffer.from(`made-up picture ${i}`);
    writeFileSync(join(dir, "artifacts", digestOf(bytes)), bytes);
  }
  const taken = vi.spyOn(Buffer, "allocUnsafe");
  const backup = await saveBackup(path);
  const bytes = taken.mock.calls.reduce((sum, [size]) => sum + size, 0);
  expect(readdirSync(join(backup, "artifacts"))).toHaveLength(52);
  expect(readFileSync(join(backup, "artifacts", picture), "utf8")).toBe("a made-up picture");
  // One buffer for the pictures and one for the catalog would do. It is a new one for each file now.
  expect(bytes / mib).toBeLessThanOrEqual(16);
});
