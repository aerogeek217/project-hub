import { lstatSync, realpathSync, statSync } from "node:fs";
import { extname, isAbsolute, join, relative } from "node:path";

/**
 * Where a program is that was given by its name alone (B212). Windows looks in the folder where a
 * program is to work before it looks through PATH, and an agent or a repository can put files there.
 * So whatever starts something here first finds the whole path itself, through PATH only. Other
 * systems go by PATH alone, and there the name stays as it is.
 */
const windows = process.platform === "win32";
/** What Windows starts by itself. With any other ending a shell would read the arguments. */
const itself = [".com", ".exe"];

/** The program to start, or why there is none, as a sentence for the owner. */
export type Found = { path: string; why?: undefined } | { path?: undefined; why: string };

/** A variable of an environment as a program started with it reads it, however its name is written. */
const variable = (env: NodeJS.ProcessEnv, name: string) => {
  const key = Object.keys(env)
    .sort()
    .find((one) => one.toUpperCase() === name);
  return (key && env[key]) || "";
};
/** From the root of a disk, or on another computer. `\tools` and `C:tools` depend on where one is. */
const isWhole = (path: string) => /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/])/i.test(path);
/** The folders in PATH. One in quotes can have a semicolon in its name. */
const foldersIn = (path: string) =>
  (path.match(/(?:"[^"]*"|[^;"])+/g) ?? [])
    .map((one) => one.replaceAll('"', "").trim())
    .filter(isWhole);
function isFile(path: string) {
  try {
    return !!statSync(path, { throwIfNoEntry: false })?.isFile();
  } catch {
    try {
      // The name that an app from Microsoft's store has here. Only Windows itself can follow it.
      return lstatSync(path).isSymbolicLink();
    } catch {
      return false;
    }
  }
}
const real = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};
function isIn(folder: string, path: string) {
  const from = relative(real(folder), real(path));
  return !/^\.\.(?:[\\/]|$)/.test(from) && !isAbsolute(from);
}

/**
 * Finds a program by its name as Windows would, but never in the folder one is in, nor in one of PATH
 * that depends on it, nor in the folders in `never`, where agents work. A whole path is taken as it
 * is, since the owner wrote it.
 */
export function findProgram(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  never: readonly string[] = [],
): Found {
  if (!windows || isWhole(name)) return { path: name };
  if (!name || /[\\/:]/.test(name)) return { why: `“${name}” isn't a full path.` };
  const endings = variable(env, "PATHEXT").toLowerCase().split(";").filter(Boolean);
  const has = extname(name).toLowerCase();
  /** The names it can have, in the order in which Windows tries them. */
  const names = (all: readonly string[]) => [
    ...(all.includes(has) ? [name] : []),
    ...all.map((one) => `${name}${one}`),
  ];
  const starts = names([...new Set([...endings.filter((one) => itself.includes(one)), ...itself])]);
  let left: string | undefined;
  const folders = foldersIn(variable(env, "PATH"));
  for (const folder of folders) {
    const path = starts.map((one) => join(folder, one)).find(isFile);
    if (!path) continue;
    if (!never.some((one) => isIn(one, folder) || isIn(one, path))) return { path };
    left ??= path;
  }
  if (left) return { why: `${left} is in a folder where agents work, so it isn't started.` };
  const scripts = names([...endings, ".cmd", ".bat"].filter((one) => !itself.includes(one)));
  for (const folder of folders) {
    const path = scripts.map((one) => join(folder, one)).find(isFile);
    if (path) return { why: `${path} is a script that needs a shell, so it isn't started.` };
  }
  return { why: `${name} isn't in any folder on your PATH.` };
}
/** A program of Windows itself, in the folder where Windows has it. */
export const ofWindows = (path: string) =>
  join(variable(process.env, "SYSTEMROOT") || "C:\\Windows", "System32", path);
/** With this Windows leaves the folder one is in out for what a program starts by itself, too. */
export const pathOnly = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  windows ? { ...env, NoDefaultCurrentDirectoryInExePath: "1" } : env;
