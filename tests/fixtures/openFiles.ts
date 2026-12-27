import { spawnSync } from "node:child_process";
import { readdirSync, readlinkSync, realpathSync } from "node:fs";

/*
 * Which files in a folder this program has open, so that a test can see that Hub closed them.
 * Linux lists them itself. macOS says it only through lsof, which comes with it.
 */

/** From /proc, where each open file is a link to its path. */
export const fromProc = () =>
  readdirSync("/proc/self/fd").flatMap((fd) => {
    try {
      return [readlinkSync(`/proc/self/fd/${fd}`)];
    } catch {
      return [];
    }
  });
/** From lsof, which has one line for each path, with an n before it. */
export function fromLsof(program = "/usr/sbin/lsof") {
  const args = ["-nPw", "-a", "-p", String(process.pid), "-Fn"];
  const { error, stdout } = spawnSync(program, args, { encoding: "utf8" });
  if (error) throw error;
  return stdout.split("\n").flatMap((line) => (line.startsWith("n/") ? [line.slice(1)] : []));
}
const ways: Partial<Record<NodeJS.Platform, () => string[]>> = {
  linux: fromProc,
  darwin: () => fromLsof(),
};
/**
 * The paths of the files that are open in this folder, or undefined on Windows, which has no such
 * list. There a file that is still open can't be deleted, so the tests notice it anyway.
 */
export function openIn(folder: string, way = ways[process.platform]) {
  // Where the system has a folder by another path, it says that one: /var is /private/var on macOS.
  const real = realpathSync(folder);
  return way?.().filter((path) => path.startsWith(folder) || path.startsWith(real));
}
