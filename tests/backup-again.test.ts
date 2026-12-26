import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test, vi } from "vitest";
import { exportCatalog, jsonParts } from "../packages/sqlite/export";
import { openCatalog } from "../packages/sqlite/index";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

/*
 * A third look at large backups (B185, PH-102, C06): a catalog that somebody always writes to, what
 * a copy that starts anew leaves, whose folders the next backup takes away, and exports in parts.
 */

type Progress = { remainingPages: number; totalPages: number };
/** A small file stands for a large one: so many times fewer pages go in one step. */
const on: {
  times?: number;
  step?: (rate: number, at: Progress) => void;
  stopped?: (copy: string) => void;
} = {};
vi.mock("node:sqlite", async (original) => {
  const real = await original<typeof import("node:sqlite")>();
  return {
    ...real,
    backup: async (...[db, copy, options]: Parameters<typeof real.backup>) => {
      const { rate = 100, progress } = options ?? {};
      try {
        return await real.backup(db, copy, {
          rate: Math.ceil(rate / (on.times ?? 1)),
          progress: (at: Progress) => {
            on.step?.(rate, at);
            progress?.(at);
          },
        });
      } catch (e) {
        on.stopped?.(String(copy));
        throw e;
      }
    },
  };
});
const dirs: string[] = [];
afterEach(() => {
  for (const what of ["times", "step", "stopped"] as const) delete on[what];
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const mib = 1024 * 1024;
async function profile(size: number) {
  const dir = mkdtempSync(join(tmpdir(), "hub-again-"));
  dirs.push(dir);
  const path = join(dir, "catalog.sqlite");
  (await openCatalog(path)).close();
  const db = new DatabaseSync(path);
  db.exec("PRAGMA synchronous=OFF; CREATE TABLE ballast(id INTEGER PRIMARY KEY,body BLOB); BEGIN");
  const put = db.prepare("INSERT INTO ballast(body) VALUES(randomblob(?))");
  for (let i = 0; i < size; i++) put.run(mib);
  db.exec("COMMIT");
  db.close();
  return { dir, path };
}
/** Someone else's connection, which changes one small row. */
function writer(path: string) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA synchronous=OFF; PRAGMA busy_timeout=3000");
  const write = db.prepare("UPDATE ballast SET body=randomblob(9) WHERE id=1");
  return { write: () => write.run(), close: () => db.close() };
}

test("a backup of 770 MiB that someone writes to every half a second gets done (B185)", async () => {
  // 45 MiB for 770, so 17 times less in a step. A step of 200 MiB takes about half a second, and
  // a larger step makes the whole copy no faster, so a write falls after every second one.
  const { path } = await profile(45);
  const other = writer(path);
  on.times = 17;
  let steps = 0;
  let last = 0;
  const most = 200;
  on.step = (rate) => {
    if (rate === 50_000) last++;
    if (++steps % 2 === 0 && last < most) other.write();
  };
  await saveBackup(path);
  other.close();
  // By then it has copied the whole catalog a hundred times, and it only ended since nobody wrote.
  expect(last).toBeLessThan(most);
}, 120_000);

test("a copy that starts anew has closed its files first, and leaves no journal (B185)", async () => {
  const { dir, path } = await profile(20);
  const other = writer(path);
  on.times = 20;
  on.step = (rate) => {
    if (rate < 50_000) other.write();
  };
  const seen: string[][] = [];
  on.stopped = (copy) => {
    const open = readdirSync("/proc/self/fd").flatMap((fd) => {
      try {
        return [readlinkSync(`/proc/self/fd/${fd}`)].filter((at) => at.startsWith(copy));
      } catch {
        return [];
      }
    });
    seen.push([...open, ...readdirSync(join(copy, "..")).filter((one) => one.includes("-"))]);
  };
  const backup = await saveBackup(path);
  other.close();
  if (process.platform === "linux") expect(seen).toEqual([[], []]);
  restoreBackup(backup, join(dir, "restored"));
  expect(readdirSync(backup).sort()).toEqual(["artifacts", "catalog.sqlite", "manifest.json"]);
});

test("a full disk in the middle of a copy is no reason to start anew (B185)", async () => {
  const { path } = await profile(20);
  on.times = 20;
  let steps = 0;
  on.step = () => {
    if (++steps === 3) throw Error("disk is full");
  };
  await expect(saveBackup(path)).rejects.toThrow("disk is full");
  expect(steps).toBe(3);
  expect(readdirSync(`${path}.backups`)).toEqual([]);
});

test("the next backup takes only the folders that nobody makes any more (B185)", async () => {
  const { dir, path } = await profile(1);
  const root = `${path}.backups`;
  mkdirSync(root);
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  const alive = spawn(process.execPath, ["-e", "setTimeout(()=>{},60000)"]);
  const outside = join(dir, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "photo"), "keep");
  const put = (name: string, hours = 0) => {
    mkdirSync(join(root, name));
    writeFileSync(join(root, name, "catalog.sqlite"), "x");
    const at = Date.now() / 1000 - hours * 3600;
    utimesSync(join(root, name), at, at);
  };
  const stays = [
    `.partial-${alive.pid}-abcdef`,
    `.partial-${alive.pid}-ghijkl`,
    ".partial-123456",
    ".partial-0-abcdef",
    "2026-12-01-daily-x",
    `x.partial-${dead}-abcdef`,
  ];
  const goes = [`.partial-${dead}-abcdef`, `.partial-${process.pid}-abcdef`, ".partial-Old123"];
  for (const name of stays) put(name, name.endsWith("ghijkl") ? 23 : 0);
  for (const name of goes) put(name, name.endsWith("Old123") ? 25 : 0);
  if (process.platform !== "win32") symlinkSync(outside, join(root, `.partial-${dead}-link`));
  try {
    const backup = await saveBackup(path);
    const left = readdirSync(root).filter((name) => join(root, name) !== backup);
    expect(left.sort()).toEqual(stays.sort());
    expect(readFileSync(join(outside, "photo"), "utf8")).toBe("keep");
  } finally {
    alive.kill();
  }
});

test("a backup that another program still makes stays, also when the computer slept over a weekend (B185)", async () => {
  const { path } = await profile(1);
  const root = `${path}.backups`;
  mkdirSync(root);
  const alive = spawn(process.execPath, ["-e", "setTimeout(()=>{},60000)"]);
  const name = join(root, `.partial-${alive.pid}-abcdef`);
  mkdirSync(name);
  writeFileSync(join(name, "catalog.sqlite"), "half of it");
  const friday = Date.now() / 1000 - 60 * 3600;
  utimesSync(name, friday, friday);
  try {
    // The half of it was written just now.
    expect(Date.now() - statSync(join(name, "catalog.sqlite")).mtimeMs).toBeLessThan(60_000);
    await saveBackup(path);
    expect(existsSync(name)).toBe(true);
  } finally {
    alive.kill();
  }
});

test("parts of an export are the text of JSON.stringify for whatever JSON can hold (B185)", () => {
  let seed = 7;
  const next = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const texts = [
    "",
    "a\nb",
    "\u2028\u2029",
    '"\\',
    "\ud800",
    "\u{1f4fb}",
    "\r\n\t",
    "}\n  {",
    "__proto__",
  ];
  const made = (depth: number): unknown => {
    const kind = next(depth > 0 ? 9 : 6);
    if (kind === 0) return null;
    if (kind === 1) return undefined;
    if (kind === 2) return next(2) === 0;
    if (kind === 3) return [0, -0, 1e21, 1.5, Number.NaN, 1 / 0][next(6)];
    if (kind < 6) return texts[next(texts.length)];
    const all = Array.from({ length: next(5) }, () => made(depth - 1));
    if (kind === 6) return all;
    return Object.fromEntries(all.map((one, i) => [`${texts[next(texts.length)]}${i}`, one]));
  };
  for (let i = 0; i < 20_000; i++) {
    const value = made(9);
    if (value === undefined) continue;
    expect([...jsonParts(value)].join("")).toBe(JSON.stringify(value, null, 2));
  }
  const at = new Date(0);
  const dated = { a: [{ b: [{ at, all: [at] }] }], 2: 1, 1: 2 };
  expect([...jsonParts(dated)].join("")).toBe(JSON.stringify(dated, null, 2));
});

test("a long history is written in parts about as fast as at once (B185)", () => {
  const history = Array.from({ length: 30_000 }, (_, i) => ({
    ...{ revision: i, at: "2026-12-26T10:00:00.000Z", actor: "Agent", client: "g/s1" },
    work: { type: "progress", id: "x", note: "I drilled a hole.", item: { title: "Rear cover" } },
  }));
  const value = { version: 2, projects: [{ id: "a", history }] };
  let began = performance.now();
  const whole = JSON.stringify(value, null, 2);
  const once = performance.now() - began;
  began = performance.now();
  let length = 0;
  for (const part of jsonParts(value)) length += part.length;
  const parts = performance.now() - began;
  expect(length).toBe(whole.length);
  expect(parts).toBeLessThan(once * 20 + 2000);
});

test("an export has every file whole, also with nothing in the catalog (B185)", async () => {
  const { dir, path } = await profile(1);
  await exportCatalog(dir, join(dir, "empty"));
  const store = await openCatalog(path);
  store.save({
    ...{ version: 2, requestId: crypto.randomUUID(), expectedRevision: 0 },
    fields: { title: 'Case "one"\u2028', brief: "a\n\nb" },
  });
  store.close();
  await exportCatalog(dir, join(dir, "full"));
  for (const name of ["empty", "full"])
    for (const file of readdirSync(join(dir, name)).filter((one) => one.endsWith(".json"))) {
      const text = readFileSync(join(dir, name, file), "utf8");
      expect(text, file).toBe(JSON.stringify(JSON.parse(text), null, 2));
    }
  expect(readFileSync(join(dir, "full", "projects.json"), "utf8")).toContain('Case \\"one\\"');
});

test("a backup beside a program that writes without a pause gets done or leaves nothing (B185)", async () => {
  const { path } = await profile(45);
  // As fast as it can, so SQLite finds no moment to read in for three seconds.
  const writes = `const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA busy_timeout=3000");
    const write = db.prepare("UPDATE ballast SET body=randomblob(200) WHERE id=1");
    write.run();
    console.log("writes");
    for (const end = Date.now() + 20_000; Date.now() < end; ) write.run();`;
  const other = spawn(process.execPath, ["-e", writes, path], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  try {
    await new Promise((begun) => other.stdout.once("data", begun));
    // After three seconds without a gap to read in it is refused. Waiting longer would let Hub's
    // window stand still for as long, and nobody writes like that for more than a moment.
    const made = await saveBackup(path).catch(() => undefined);
    const left = readdirSync(`${path}.backups`).map((name) => join(`${path}.backups`, name));
    expect(left).toEqual(made ? [made] : []);
  } finally {
    const over = new Promise((done) => other.once("exit", done));
    other.kill();
    await over;
  }
  // The next one gets done.
  await expect(saveBackup(path)).resolves.toContain("manual");
}, 60_000);

test("a backup gets done after a program was killed while it wrote (B185, C06)", async () => {
  const { dir, path } = await profile(5);
  // Its half of a change is in the file, and what undoes that is in the journal beside it.
  const killed = `const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA cache_size=5; BEGIN IMMEDIATE; UPDATE ballast SET body=zeroblob(1000000)");
    process.kill(process.pid, "SIGKILL");`;
  spawnSync(process.execPath, ["-e", killed, path]);
  expect(statSync(`${path}-journal`).size).toBeGreaterThan(mib);
  const backup = await saveBackup(path);
  restoreBackup(backup, join(dir, "restored"));
  const db = new DatabaseSync(join(dir, "restored", "catalog.sqlite"), { readOnly: true });
  const half = "SELECT count(*) AS n FROM ballast WHERE body=zeroblob(1000000)";
  expect(db.prepare(half).get()?.n).toBe(0);
  db.close();
});
