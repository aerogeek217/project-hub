import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import type { Location } from "../packages/contracts/locations";
import { within as locationWithin } from "../packages/core/boundaries";
import { inside } from "../packages/core/harness";
import { duplicate, locationKeys } from "../packages/core/locations";
import {
  foldPath,
  isVolumeRoot,
  normalizeFolder,
  overlaps,
  systemRoots,
  within,
} from "../packages/core/paths";
import { durability } from "../packages/sqlite";

/* Platform rules are pure, so macOS and Windows behaviour is tested on every runner (B36). */
const nfd = "/Users/ana/Cafe\u0301"; // "é" as e + combining acute, as macOS often stores it
const nfc = "/Users/ana/Caf\u00e9";

test("macOS folds case and Unicode form; Windows folds case; Linux compares exactly (B36)", () => {
  expect(foldPath(nfd, "darwin")).toBe(foldPath(nfc.toUpperCase(), "darwin"));
  expect(foldPath("D:\\Work\\Lamp", "win32")).toBe("d:\\work\\lamp");
  expect(foldPath(nfd, "linux")).not.toBe(foldPath(nfc, "linux"));
  expect(foldPath("/A", "linux")).not.toBe(foldPath("/a", "linux"));
  expect(normalizeFolder("/Volumes/Archive/", "darwin")).toBe("/volumes/archive");
  expect(normalizeFolder("/", "darwin")).toBe("/");
  expect(normalizeFolder("C:\\", "win32")).toBe("c:\\");
});

test("containment and overlap follow each platform's rules (B36)", () => {
  expect(within("/Users/Ana/Projects/Lamp", "/users/ana", "darwin")).toBe(true);
  expect(within(nfc, nfd, "darwin")).toBe(true);
  expect(within("/Users/Ana/Projects/Lamp", "/users/ana", "linux")).toBe(false);
  expect(within("/Users/anabel", "/Users/ana", "darwin")).toBe(false);
  expect(within("D:\\Work\\Lamp", "d:\\work", "win32")).toBe(true);
  expect(within("D:\\Workshop", "D:\\Work", "win32")).toBe(false);
  expect(overlaps("/Volumes/A", "/volumes/a/b", "darwin")).toBe(true);
  expect(overlaps("/Volumes/A/x", "/Volumes/A/y", "darwin")).toBe(false);
  expect(inside("/Users/ANA/lamp", "/Users/ana/", "darwin")).toBe(true);
  expect(inside("/Users/ANA/lamp", "/Users/ana/", "linux")).toBe(false);
});

test("moves refuse whole volumes and system locations on macOS (B36)", () => {
  expect(isVolumeRoot("/", "darwin")).toBe(true);
  expect(isVolumeRoot("/Volumes/Archive", "darwin")).toBe(true);
  expect(isVolumeRoot("/Volumes/Archive/", "darwin")).toBe(true);
  expect(isVolumeRoot("/Volumes/Archive/Lamp", "darwin")).toBe(false);
  expect(isVolumeRoot("/Volumes/Archive", "linux")).toBe(false);
  expect(isVolumeRoot("E:\\", "win32")).toBe(true);
  expect(isVolumeRoot("E:\\Lamp", "win32")).toBe(false);
  const mac = systemRoots("darwin", {});
  for (const path of ["/Applications/Lamp", "/System/Library", "/private/var/x", "/usr/local"])
    expect(
      mac.some((root) => overlaps(root, path, "darwin")),
      path,
    ).toBe(true);
  expect(mac.some((root) => overlaps(root, "/Users/ana/Lamp", "darwin"))).toBe(false);
  expect(mac.some((root) => overlaps(root, "/library/Lamp", "darwin"))).toBe(true);
  expect(systemRoots("win32", { SystemRoot: "C:\\Windows", ProgramFiles: undefined })).toEqual([
    "C:\\Windows",
  ]);
  expect(systemRoots("linux", {})).toEqual([]);
});

test("links that differ only by case or Unicode form are duplicates on macOS (B36)", () => {
  const at = (path: string, platform: string, fileId: string): Location => ({
    id: crypto.randomUUID(),
    kind: "folder",
    path,
    platform,
    rootDevice: "1",
    device: "1",
    fileId,
  });
  expect(duplicate(at(nfd, "darwin", "1"), at(nfc.toUpperCase(), "darwin", "2"))).toBe(true);
  expect(locationKeys(at(nfd, "darwin", "1"))[1]).toBe(locationKeys(at(nfc, "darwin", "2"))[1]);
  expect(duplicate(at(nfd, "linux", "1"), at(nfc, "linux", "2"))).toBe(false);
  expect(duplicate(at("/A", "darwin", "1"), at("/A", "win32", "2"))).toBe(false);
  expect(
    locationWithin(at("/Users/Ana", "darwin", "1"), at("/users/ana/Lamp", "darwin", "2")),
  ).toBe(true);
});

test("the catalog asks for a full flush on macOS only (B36)", () => {
  for (const [platform, expected] of [
    ["darwin", 1],
    ["win32", 0],
    ["linux", 0],
  ] as const) {
    const db = new DatabaseSync(":memory:");
    durability(db, platform);
    expect(db.prepare("PRAGMA fullfsync").get()?.fullfsync, platform).toBe(expected);
    expect(db.prepare("PRAGMA checkpoint_fullfsync").get()?.checkpoint_fullfsync).toBe(expected);
    db.close();
  }
});
