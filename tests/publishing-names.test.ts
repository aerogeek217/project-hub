import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import type * as Files from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type PublishError, readPlace } from "../packages/platform/publishing";

/** What another program does right before and right after a folder is listed. */
const during = vi.hoisted(() => ({
  before: (_at: string) => {},
  after: (_at: string) => {},
}));
vi.mock("node:fs/promises", async (original) => {
  const files = await original<typeof Files>();
  const readdir = async (at: string, options: never) => {
    during.before(at);
    const entries = await files.readdir(at, options);
    during.after(at);
    return entries;
  };
  return { ...files, readdir };
});

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "hub-publishing-names-")));
});
afterEach(() => {
  Object.assign(during, { before: () => {}, after: () => {} });
  rmSync(dir, { recursive: true, force: true });
});

test("no refusal names a file of a folder that a link led to for a moment (PH-189)", async () => {
  const at = join(dir, "dist");
  const sub = join(at, "sub");
  const away = join(dir, "away");
  const outside = join(dir, "outside");
  for (const folder of [sub, outside]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(at, "index.html"), "x");
  writeFileSync(join(sub, "page.html"), "x");
  const swap = () => {
    renameSync(sub, away);
    symlinkSync(outside, sub, "junction");
  };
  const back = () => {
    rmSync(sub);
    renameSync(away, sub);
  };
  const reads = () =>
    readPlace({ kind: "folder", path: at }).then(
      () => "read",
      ({ reason, about }: PublishError) => [reason, about],
    );
  // A key, a name Hub can't publish, a folder, and a file like any other.
  for (const name of ["bank.kdbx", "a\u202eb.txt", "clients/plan.txt", "plan.txt"]) {
    mkdirSync(join(outside, name, ".."), { recursive: true });
    writeFileSync(join(outside, name), "PRIVATE");
    // The link stays, or is gone again when Hub looks.
    during.before = (folder) => folder === sub && swap();
    during.after = () => {};
    expect(await reads(), name).toEqual(["moved", undefined]);
    back();
    during.after = (folder) => folder === sub && back();
    expect(await reads(), name).toEqual([expect.stringMatching(/^(moved|missing)$/), undefined]);
    rmSync(outside, { recursive: true });
    mkdirSync(outside);
  }
  // What really is in the folder is named.
  Object.assign(during, { before: () => {}, after: () => {} });
  expect(await reads()).toBe("read");
  writeFileSync(join(sub, "bank.kdbx"), "x");
  expect(await reads()).toEqual(["private", "sub/bank.kdbx"]);
});
