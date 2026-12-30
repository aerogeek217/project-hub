import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";

/**
 * What Hub brings for other apps and for agents: the client, the hook, and the runner's programs.
 * Hub's own executable runs them, and with ELECTRON_RUN_AS_NODE=1 it is nothing but Node. An app that
 * starts one and leaves that out starts Hub itself, which has to notice (PH-146).
 */
const programs = new Set(["client.cjs", "hook.cjs", "runner.cjs", "turn.cjs"]);
const names = (arg: string) => programs.has(arg.split(/[\\/]/).at(-1)?.toLowerCase() ?? "");
/** Whether another start of Hub was one of these, and not the owner opening it. */
export const startsProgram = (argv: readonly string[]) => argv.some(names);

const same = (a: string, b: string) => {
  try {
    return realpathSync.native(a) === realpathSync.native(b);
  } catch {
    return false;
  }
};
/**
 * The words after the executable when it was started for one of the programs in `folder`, or what is
 * wrong with them. Nothing when it is Hub that was started. Only Hub's own files run: a file of the
 * same name anywhere else is no reason to do what it says. `skip` is how many words come first.
 */
export function programIn(
  argv: readonly string[],
  folder: string,
  skip = 1,
): { run: string[] } | { wrong: string } | undefined {
  const words = argv.slice(skip);
  const at = words.findIndex((word) => !word.startsWith("-"));
  const script = words[at];
  if (script === undefined || !names(script)) return undefined;
  const name = script.split(/[\\/]/).at(-1)?.toLowerCase() ?? "";
  if (same(script, join(folder, name))) return { run: words.slice(at) };
  return {
    wrong: `Hub didn't start ${name}, because ${script} isn't part of this copy of Hub. Open Settings in Hub, then Agents and Manage access, and copy the setup for this app again.`,
  };
}
/**
 * Runs it as the app meant to, with the same input and output, and gives back its exit code. It holds
 * this process until it ends, on purpose: no window, no lock and no second process of Chromium's come
 * of it, and the app has one program to stop. On Windows, Electron has written an empty line to the
 * output by then, which clients of MCP skip.
 */
export function runProgram(words: readonly string[]) {
  const { status, error } = spawnSync(process.execPath, words, {
    stdio: "inherit",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  if (error) console.error(`Hub couldn't start ${words[0]}: ${error.message}`);
  return status ?? 1;
}
