import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { backupDesk } from "../apps/desktop/backups";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup } from "../packages/sqlite/recovery";

const made: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function folder(name = "hub-backups-") {
  const dir = mkdtempSync(join(tmpdir(), name));
  made.push(dir);
  return dir;
}
/** Hub's own folder with one project, and the desk for its backups. */
async function desk() {
  const profile = folder();
  const path = join(profile, "catalog.sqlite");
  (await openCatalog(path)).close();
  let picks: string | undefined;
  const opened: string[] = [];
  const open = () =>
    backupDesk({
      ...{ path, profile, differs: () => {}, waitMs: 500 },
      choose: async () => picks,
      open: async (one) => {
        opened.push(one);
        return "";
      },
    });
  let d = open();
  return {
    ...{ path, profile, opened, usual: `${path}.backups` },
    ask: (input: unknown) => d.request(input),
    daily: () => d.daily(),
    choose(dir: string | undefined) {
      picks = dir;
      return d.request({ do: "choose" });
    },
    /** Hub was closed and opened again. */
    again() {
      d = open();
    },
  };
}
const inside = (dir: string) =>
  existsSync(dir) ? readdirSync(dir).filter((n) => /^\d/.test(n)) : [];

test("it says where the backups are, how much they take and when the last was made", async () => {
  const d = await desk();
  expect((await d.ask({ do: "look" })).folders).toMatchObject([
    { folder: d.usual, usual: true, away: false, backups: 0, bytes: 0 },
  ]);
  const { saved, folders } = await d.ask({ do: "save" });
  expect(saved).toBe(true);
  expect(folders).toMatchObject([{ backups: 1, missing: 0 }]);
  expect(folders[0].bytes).toBeGreaterThan(10_000);
  expect(Math.abs((folders[0].last ?? 0) - Date.now())).toBeLessThan(60_000);
  await d.ask({ do: "open", id: folders[0].id });
  expect(d.opened).toEqual([d.usual]);
});

test("new ones go to the folder the owner chose, and it is known after a restart", async () => {
  const d = await desk();
  await d.ask({ do: "save" });
  const disk = folder();
  expect((await d.choose(disk)).folders).toMatchObject([
    { folder: disk, usual: false, backups: 0 },
    { folder: d.usual, backups: 1, missing: 1 },
  ]);
  await d.ask({ do: "save" });
  d.again();
  await d.daily();
  expect(inside(disk)).toHaveLength(2);
  expect(inside(d.usual)).toHaveLength(1);
  // Any of them can be restored from there.
  const [one = ""] = inside(disk);
  restoreBackup(join(disk, one), join(folder(), "restored"));
  // One a day, wherever it is.
  await d.daily();
  expect(inside(disk)).toHaveLength(2);
  // Closing the system's window changes nothing.
  expect((await d.choose(undefined)).folders[0].folder).toBe(disk);
  expect((await d.ask({ do: "usual" })).folders).toMatchObject([
    { folder: d.usual, usual: true },
    { folder: disk, backups: 2, missing: 2 },
  ]);
});

test("among other files they get a folder of their own, and never go into Hub's", async () => {
  const d = await desk();
  const disk = folder();
  writeFileSync(join(disk, "holiday.txt"), "x");
  const own = join(disk, "Project Hub backups");
  expect((await d.choose(disk)).folders[0].folder).toBe(own);
  await d.ask({ do: "save" });
  expect(readdirSync(disk).sort()).toEqual(["Project Hub backups", "holiday.txt"]);
  // The same choice again goes to the same place.
  expect((await d.choose(own)).folders[0].folder).toBe(own);
  mkdirSync(join(d.profile, "artifacts"), { recursive: true });
  for (const inHub of [d.profile, join(d.profile, "artifacts")]) {
    const reply = await d.choose(inHub);
    expect(reply.problem).toBe("own");
    expect(reply.folders[0].folder).toBe(own);
  }
});

test("while the disk is away they go to the usual place, and no day goes by without one", async () => {
  const d = await desk();
  const disk = join(folder(), "disk");
  mkdirSync(disk);
  await d.choose(disk);
  rmSync(disk, { recursive: true });
  await d.daily();
  expect(inside(d.usual)).toHaveLength(1);
  // It isn't made anew where the disk would be.
  expect(existsSync(disk)).toBe(false);
  const reply = await d.ask({ do: "save" });
  expect(reply).toMatchObject({ saved: true, elsewhere: true });
  expect(reply.folders).toMatchObject([
    { folder: disk, away: true, backups: 0 },
    { folder: d.usual, backups: 2 },
  ]);
  // Back again, they go there, and today has its daily one already.
  mkdirSync(disk);
  await d.daily();
  expect(inside(disk)).toHaveLength(0);
  expect((await d.ask({ do: "save" })).elsewhere).toBeUndefined();
  expect(inside(disk)).toHaveLength(1);
});

test("a folder that Hub can't write to doesn't stop a backup", async () => {
  const d = await desk();
  const disk = join(folder(), "disk");
  mkdirSync(disk);
  await d.choose(disk);
  // The disk has a file in the folder's place now.
  rmSync(disk, { recursive: true });
  writeFileSync(disk, "x");
  expect(await d.ask({ do: "save" })).toMatchObject({ saved: true, elsewhere: true });
  expect(inside(d.usual)).toHaveLength(1);
});

test("the older ones are copied when the owner says so, checked, and none is deleted", async () => {
  const d = await desk();
  for (let i = 0; i < 3; i++) await d.ask({ do: "save" });
  const disk = folder();
  const { folders } = await d.choose(disk);
  const from = folders[1];
  expect(from).toMatchObject({ backups: 3, missing: 3 });
  // One of them is damaged. It isn't copied, and what is left of the copy goes.
  const [broken = ""] = inside(d.usual).sort().slice(-1);
  writeFileSync(join(d.usual, broken, "catalog.sqlite"), "damaged");
  const first = await d.ask({ do: "copy", id: from?.id });
  expect(first.problem).toBe("failed");
  expect(first.copied).toBe(2);
  expect(readdirSync(disk).sort()).toEqual(
    inside(d.usual)
      .filter((n) => n !== broken)
      .sort(),
  );
  rmSync(join(d.usual, broken), { recursive: true });
  const second = await d.ask({ do: "copy", id: from?.id });
  expect(second).toMatchObject({ copied: 0 });
  expect(second.folders).toMatchObject([
    { folder: disk, backups: 2 },
    { folder: d.usual, backups: 2, missing: 0 },
  ]);
  // It is as old as the one it was copied from.
  expect(second.folders[0].last).toBeCloseTo(second.folders[1]?.last ?? 0, -2);
  for (const one of inside(disk)) restoreBackup(join(disk, one), join(folder(), "restored"));
});

test("a folder that a service uploads only counts once the owner says so", async () => {
  const d = await desk();
  const drive = join(folder(), "OneDrive", "Hub");
  mkdirSync(drive, { recursive: true });
  const asks = await d.choose(drive);
  expect(asks.asks).toEqual({ folder: drive, service: "OneDrive" });
  expect(asks.folders[0].folder).toBe(d.usual);
  expect((await d.ask({ do: "cancel" })).asks).toBeUndefined();
  await d.ask({ do: "use" });
  expect((await d.ask({ do: "look" })).folders[0].folder).toBe(d.usual);
  await d.choose(drive);
  expect((await d.ask({ do: "use" })).folders[0].folder).toBe(drive);
});

test("the window can name no folder, only one that Hub told it of", async () => {
  const d = await desk();
  const bad = [
    { do: "choose", folder: "C:/" },
    { do: "open", id: "C:/Windows" },
    { do: "delete" },
    "look",
    undefined,
  ];
  for (const one of bad) await expect(d.ask(one)).rejects.toThrow("Invalid request");
  expect((await d.ask({ do: "open", id: "0123456789abcdef" })).problem).toBe("gone");
  expect((await d.ask({ do: "copy", id: "0123456789abcdef" })).problem).toBe("gone");
  expect(d.opened).toEqual([]);
});

test("a backup in the evening has the date of this computer, and not tomorrow's", async () => {
  const d = await desk();
  vi.useFakeTimers({ toFake: ["Date"] });
  // The last half hour of a day here, wherever the test runs.
  vi.setSystemTime(new Date(2026, 11, 28, 23, 40));
  await d.daily();
  expect(inside(d.usual)[0]).toMatch(/^2026-12-28-daily-/);
  vi.setSystemTime(new Date(2026, 11, 29, 0, 20));
  await d.daily();
  expect(inside(d.usual)).toHaveLength(2);
});
