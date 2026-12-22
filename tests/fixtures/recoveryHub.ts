import "./recoveryClock";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { agentName, Sessions } from "../../apps/desktop/agents";
import { rememberedApps } from "../../apps/desktop/remembered";
import { openCatalog } from "../../packages/sqlite";
import { saveBackup } from "../../packages/sqlite/recovery";

/*
 * Hub without its window, as a process that a test can kill (PH-6): the real
 * catalog, the real remembered grants and the real channel, on made-up data.
 * The owner's own clicks and the moment of the crash come in as lines on stdin.
 *
 *   node recoveryHub.cjs <profile folder> <clock file>
 */
const profile = process.argv[2] ?? "";
const path = join(profile, "catalog.sqlite");

/** Where in the next write the power goes: ahead of it, inside it, or after it but unanswered. */
let crash: "before" | "during" | "after" | null = null;
const die = () => process.kill(process.pid, "SIGKILL");
const run = DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec = function (sql: string) {
  if (crash === "before" && sql === "BEGIN IMMEDIATE") die();
  if (crash === "during" && sql === "COMMIT") die();
  run.call(this, sql);
  if (crash === "after" && sql === "COMMIT") die();
};

async function main() {
  const db = await openCatalog(path);
  const apps = rememberedApps(profile);
  const sessions = new Sessions(db, (caller, method, input) => {
    if (method !== "work") throw Error("unexpected");
    const project = db.work(input, caller.client ?? "owner", agentName(caller));
    return { ok: true, project };
  });
  for (const app of apps.restore())
    await sessions.open({ type: "session", name: app.name }, apps.kept(app));
  const say = (value: unknown) => process.stdout.write(`${JSON.stringify(value ?? null)}\n`);
  createInterface({ input: process.stdin }).on("line", async (line) => {
    const { type, value } = JSON.parse(line);
    try {
      if (type === "crash") crash = value;
      if (type === "work") db.work(value, "owner");
      if (type === "new")
        say(
          db.save({
            version: 2,
            requestId: crypto.randomUUID(),
            expectedRevision: 0,
            fields: { title: "Demo", key: "DE" },
          }).id,
        );
      else say(type === "backup" ? await saveBackup(path) : type === "get" ? db.get(value) : true);
    } catch (e) {
      say({ refused: (e as Error).message, reason: (e as { reason?: string }).reason });
    }
  });
  say("ready");
}
main();
