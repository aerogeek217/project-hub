import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/*
 * Starts the built desktop app as a smoke run and reads what it asked the network for, which must be
 * nothing (B90). Chromium writes that down itself, also what goes past the page's own rules.
 * This finds requests that nobody planned. It is no rule against downloads: Hub may fetch something
 * as it starts, and whoever builds that names it here, so that it doesn't count (PH-116).
 * What follows the file's name goes to the app: node tests/start.mjs --lang=nl
 * Then it starts the app as another app does that wants Hub's client and leaves out
 * ELECTRON_RUN_AS_NODE=1, while a Hub is open (PH-146). That Hub is a stand-in with a folder of its own.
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
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
/** Starts Electron with these words and gives what it wrote. `says` goes in at the start. */
async function start(words, says = "") {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.PROJECT_HUB_PROFILE;
  const run = spawn(electron, words, { env, stdio: "pipe" });
  const wrote = { out: "", err: "" };
  run.stdout.on("data", (part) => {
    wrote.out += part;
  });
  run.stderr.on("data", (part) => {
    wrote.err += part;
  });
  run.stdin.on("error", () => {});
  const ended = once(run, "exit").then(([status]) => status);
  if (says) run.stdin.write(says);
  return { run, wrote, ended };
}
/** What went wrong when another app started the client in that way, or nothing. */
async function startsClient() {
  const open = join(folder, "open.cjs");
  // It holds the lock that Hub takes for its folder, and writes down each start that comes to it.
  writeFileSync(
    open,
    `const { app } = require("electron");
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on("second-instance", (_event, argv) => process.stdout.write("heard " + argv.join(" ") + "\\n"));
app.whenReady().then(() => process.stdout.write("open\\n"));`,
  );
  const profile = `--user-data-dir=${join(folder, "open")}`;
  const hub = await start([open, profile]);
  try {
    for (let i = 0; i < 200 && !hub.wrote.out.includes("open"); i++) await pause(100);
    if (!hub.wrote.out.includes("open")) return "the stand-in for an open Hub didn't start";
    // Nothing is behind this file, so the client answers for itself and reaches no Hub.
    const grant = ["mcp", "--grant-file", join(folder, "none.grant")];
    const hello = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "a", version: "1" } },
    };
    const client = await start(
      [".", profile, resolve("dist/client.cjs"), ...grant],
      `${JSON.stringify(hello)}\n`,
    );
    for (let i = 0; i < 300 && !client.wrote.out.includes('"id":1') && client.run.exitCode === null; i++)
      await pause(100);
    const answer = client.wrote.out.trim().split("\n")[0] ?? "";
    if (!answer.startsWith("{") || !JSON.parse(answer).result?.serverInfo)
      return `the client didn't answer: ${answer || client.wrote.err}`;
    client.run.stdin.end();
    if ((await Promise.race([client.ended, pause(10000).then(() => "late")])) !== 0)
      return "the client didn't end with the app";
    // One that isn't Hub's own doesn't run.
    const foreign = join(folder, "client.cjs");
    writeFileSync(foreign, 'process.stdout.write("ran")');
    const refused = await start([".", profile, foreign, ...grant]);
    if ((await refused.ended) !== 1 || !refused.wrote.err.includes("isn't part of this copy of Hub"))
      return `somebody else's client got no message: ${refused.wrote.err}`;
    if (refused.wrote.out.includes("ran")) return "somebody else's client ran";
    if (hub.wrote.out.includes("heard")) return `the open Hub ${hub.wrote.out.trim()}`;
    // Without this the silence would prove nothing.
    await (await start([open, profile])).ended;
    for (let i = 0; i < 50 && !hub.wrote.out.includes("heard"); i++) await pause(100);
    return hub.wrote.out.includes("heard") ? undefined : "the stand-in hears no second start";
  } finally {
    hub.run.kill();
    await hub.ended;
  }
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
  const wrong = await startsClient();
  if (wrong) {
    console.error(`Starting the client without ELECTRON_RUN_AS_NODE failed: ${wrong}`);
    code = 1;
  } else console.log("Hub's client also starts without ELECTRON_RUN_AS_NODE.");
} finally {
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit(code);
