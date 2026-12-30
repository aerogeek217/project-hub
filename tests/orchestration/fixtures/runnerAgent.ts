/**
 * A made-up agent for the runner's tests (B122). It starts no model and asks nothing of Hub. It
 * writes down how it was started, and then does what the test puts in a file for its run.
 * Node runs this file as it is, so it uses no syntax that needs building.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const plans = process.argv[2] ?? "";
const run = /PROJECT_HUB_SESSION\W{1,8}([0-9a-f-]{36})/.exec(process.argv.join(" "))?.[1] ?? "none";
/** What a test may ask of it. */
type Steps = {
  print?: string[];
  /** Go on when it is asked to stop. */
  stubborn?: boolean;
  /** Start a program of its own that never ends. */
  child?: boolean;
  /** Start one with a group of its own, and another through a program that has ended by then. */
  apart?: boolean;
  exit?: number;
};
let stubborn = false;
process.on("SIGTERM", () => {
  if (!stubborn) process.exit(143);
});
const wait = "process.on('SIGTERM', () => {}); setTimeout(() => {}, 60000)";
function follow({ print = [], stubborn: goesOn, child, apart, exit }: Steps) {
  for (const line of print) process.stdout.write(`${line}\n`);
  if (goesOn !== undefined) stubborn = goesOn;
  if (child) {
    const { pid } = spawn(process.execPath, ["-e", wait], { stdio: "ignore" });
    writeFileSync(join(plans, `${run}.child`), String(pid));
  }
  if (apart) {
    const own = { stdio: "ignore", detached: true, windowsHide: true } as const;
    const { pid } = spawn(process.execPath, ["-e", wait], own);
    const start = `const { spawn } = require("node:child_process");
      const { pid } = spawn(process.execPath, ["-e", ${JSON.stringify(wait)}], ${JSON.stringify(own)});
      console.log(pid);
      process.exit();`;
    const lost = Number(spawnSync(process.execPath, ["-e", start], { encoding: "utf8" }).stdout);
    writeFileSync(join(plans, `${run}.apart`), JSON.stringify([pid, lost]));
  }
  if (exit !== undefined) process.exit(exit);
}
const started = {
  run,
  pid: process.pid,
  args: process.argv.slice(3),
  cwd: process.cwd(),
  env: process.env,
};
writeFileSync(join(plans, `${run}.tmp`), JSON.stringify(started));
for (let tries = 0; ; tries++)
  try {
    renameSync(join(plans, `${run}.tmp`), join(plans, `${run}.json`));
    break;
  } catch (error) {
    // Windows refuses it at the moment when the test reads what an earlier start wrote there.
    if (tries > 100) throw error;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }

const all = join(plans, "all.do");
if (existsSync(all)) follow(JSON.parse(readFileSync(all, "utf8")) as Steps);
const mine = join(plans, `${run}.do`);
setInterval(() => {
  // The test is over.
  if (!existsSync(plans)) process.exit();
  if (!existsSync(mine)) return;
  const steps = JSON.parse(readFileSync(mine, "utf8")) as Steps;
  rmSync(mine);
  follow(steps);
}, 20);
// Whatever happens to a test, nothing of it stays.
setTimeout(() => process.exit(9), 60_000);
