import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { leftMove } from "../apps/desktop/leftMove";

/* Hub no longer moves folders, and says once where one was cut off by an earlier version (PH-145). */
const id = "7b7c1f0e-7a55-4a52-9a0c-2f0f5f1b6a11";
let root: string;
let profile: string;
let source: string;
let destination: string;
let told: string[];
const file = () => join(profile, "pending-move-v1.json");
const tell = async (message: string, detail: string) => void told.push(`${message}\n${detail}`);
const start = (made = false) => leftMove(profile, (request) => made && request === id, tell);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hub-left-move-"));
  profile = join(root, "profile");
  source = join(root, "old", "Lamp");
  destination = join(root, "new", "Lamp");
  told = [];
  for (const folder of [profile, source, destination]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(source, "plan.txt"), "half");
  writeFileSync(join(destination, "part.txt"), "other half");
  writeFileSync(file(), JSON.stringify({ id, source, destination }));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("a move that was cut off is told once, with both folders, and neither is changed", async () => {
  await start();
  expect(told).toHaveLength(1);
  expect(told[0]).toContain("wasn't moved completely");
  expect(told[0]).toContain(source);
  expect(told[0]).toContain(destination);
  expect(readFileSync(join(source, "plan.txt"), "utf8")).toBe("half");
  expect(readFileSync(join(destination, "part.txt"), "utf8")).toBe("other half");
  await start();
  expect(told).toHaveLength(1);
});

test("a move that was finished after all says nothing", async () => {
  rmSync(source, { recursive: true });
  await start(true);
  expect(told).toEqual([]);
  expect(existsSync(file())).toBe(false);
});

test("the link was changed but the old folder is still there, so the owner is told", async () => {
  await start(true);
  expect(told).toHaveLength(1);
});

test("the owner hears of it again if Hub was closed before it could say so", async () => {
  await expect(
    leftMove(
      profile,
      () => false,
      () => Promise.reject(Error("closed")),
    ),
  ).rejects.toThrow("closed");
  await start();
  expect(told).toHaveLength(1);
});

test("without a note, or with one that Hub didn't write, nothing happens", async () => {
  for (const text of [
    "{",
    "[]",
    JSON.stringify({ id, source }),
    JSON.stringify({ id: "1", source, destination }),
  ]) {
    writeFileSync(file(), text);
    await start();
    expect(readFileSync(file(), "utf8")).toBe(text);
  }
  rmSync(file());
  await start();
  expect(told).toEqual([]);
});
