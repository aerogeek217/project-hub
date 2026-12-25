import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

/*
 * Starts the built desktop app as a smoke run and reads what it asked the network for, which must be
 * nothing (B90, S01). Chromium writes that down itself, also what goes past the page's own rules.
 * What follows the file's name goes to the app: node tests/start.mjs --lang=nl
 */
const electron = createRequire(import.meta.url)("electron");
const folder = mkdtempSync(join(tmpdir(), "hub-start-"));
const log = join(folder, "net.json");
/** The page itself and what it loads from the app's own folder. */
const own = /^(file|data|blob|devtools|chrome|about):/;

function asked(text) {
  let read;
  try {
    read = JSON.parse(text);
  } catch {
    // Chromium ends the list only when it has the time to.
    read = JSON.parse(`${text.trimEnd().replace(/,$/, "")}]}`);
  }
  // Without these the file isn't what this takes it for, and an empty list would prove nothing.
  if (!read.constants?.logEventTypes || !Array.isArray(read.events)) throw Error("No network log");
  const all = read.events.flatMap(({ params: p = {} }) => [p.url, p.original_url, p.host]);
  return [...new Set(all.filter((one) => typeof one === "string" && one && !own.test(one)))];
}
let code = 1;
try {
  // A profile of its own, so that it is a first start each time.
  const profile = `--user-data-dir=${join(folder, "profile")}`;
  const args = [".", "--smoke", profile, `--log-net-log=${log}`, ...process.argv.slice(2)];
  const run = spawnSync(electron, args, { stdio: "inherit", timeout: 90000 });
  code = run.status ?? 1;
  const list = asked(readFileSync(log, "utf8"));
  if (list.length) {
    console.error(`Starting Hub asked the network for:\n${list.join("\n")}`);
    code = 1;
  } else console.log("Starting Hub asked the network for nothing.");
} finally {
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit(code);
