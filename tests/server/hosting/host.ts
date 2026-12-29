import { type ChildProcess, spawn } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Settings, settingsOf } from "../../../apps/hosting/config";
// @ts-expect-error It is a script of the build, without types.
import { bundle } from "../../../apps/server/bundle.mjs";

/*
 * The server in workerd, Cloudflare's own program, on this computer and with nothing from outside, as
 * the settings that are deployed say (B107). Unlike fixtures/real.ts it takes those settings, and it
 * can change its program, lose what it stored and go back to a copy of it, which the drills need.
 */
const root = resolve(import.meta.dirname, "../../..");
const { default: program, compatibilityDate } = createRequire(join(root, "package.json"))(
  "workerd",
) as { default: string; compatibilityDate: string };
/** The date of the program that runs here, which is the newest one it takes. */
export const runtimeDate = compatibilityDate;
const freePort = () =>
  new Promise<number>((done, failed) => {
    const server = createServer();
    server.once("error", failed);
    server.listen(0, "127.0.0.1", () => {
      const at = server.address();
      server.close(() => done(typeof at === "object" && at ? at.port : 0));
    });
  });

/** Modules by their names, of which the first one is what a request comes to. */
export type Program = Record<string, string>;
export type Host = Awaited<ReturnType<typeof host>>;
/** The server as it is deployed, built once. */
let built: Promise<Program> | undefined;
export function server(): Promise<Program> {
  built ??= (async () => {
    const dir = mkdtempSync(join(tmpdir(), "hub-built-"));
    try {
      await bundle(dir, [join(root, "apps/server/cloudflare.ts")]);
      return { "cloudflare.mjs": readFileSync(join(dir, "cloudflare.mjs"), "utf8") };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
  return built;
}
/** The server that also says what its storage counted (fixtures/counted.ts). */
export async function counting(): Promise<Program> {
  const dir = mkdtempSync(join(tmpdir(), "hub-built-"));
  try {
    await bundle(dir, [join(root, "tests/server/fixtures/counted.ts")]);
    return { "counted.mjs": readFileSync(join(dir, "counted.mjs"), "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
/** The server with a module of ours in front, which is a second module beside it as on Cloudflare. */
export const behind = async (path: string): Promise<Program> => ({
  [basename(path)]: readFileSync(join(root, path), "utf8"),
  ...(await server()),
});

const running = new Set<ChildProcess>();
// Nothing is left behind when a person stops a drill in the middle.
process.once("exit", () => {
  for (const one of running) one.kill("SIGKILL");
});

export async function host(first?: Program, settings: Settings = settingsOf(root)) {
  const dir = mkdtempSync(join(tmpdir(), "hub-host-"));
  const disk = join(dir, "disk");
  mkdirSync(disk);
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  let modules = first ?? (await server());
  let values: Record<string, string> = {};
  const text = JSON.stringify;
  function writes() {
    const names = Object.keys(modules);
    for (const name of names) writeFileSync(join(dir, name), modules[name] ?? "");
    const { bindings } = settings.durable_objects;
    const all = [
      ...bindings.map(
        ({ name, class_name }) =>
          `(name = ${text(name)}, durableObjectNamespace = ${text(class_name)})`,
      ),
      ...Object.entries(values).map(
        ([name, value]) => `(name = ${text(name)}, text = ${text(value)})`,
      ),
    ];
    writeFileSync(
      join(dir, "server.capnp"),
      `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = .hub), (name = "disk", disk = (path = "disk", writable = true))],
  sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "main")],
  v8Flags = ["--max-old-space-size=128"]
);
const hub :Workerd.Worker = (
  modules = [${names.map((name) => `(name = ${text(name)}, esModule = embed ${text(name)})`).join(", ")}],
  compatibilityDate = ${text(settings.compatibility_date)},
  compatibilityFlags = [${settings.compatibility_flags.map((one) => text(one)).join(", ")}],
  bindings = [${all.join(", ")}],
  durableObjectNamespaces = [${Object.keys(settings.exports)
    .map((name) => `(className = ${text(name)}, uniqueKey = ${text(name)}, enableSql = true)`)
    .join(", ")}],
  durableObjectStorage = (localDisk = "disk")
);
`,
    );
  }
  let child: ChildProcess | undefined;
  let said = "";
  async function start() {
    writes();
    said = "";
    const run = spawn(program, ["serve", "server.capnp", "--experimental"], { cwd: dir });
    child = run;
    running.add(run);
    let ended = false;
    run.once("exit", () => running.delete(run));
    for (const how of ["error", "exit"])
      run.once(how, () => {
        ended = true;
      });
    for (const stream of [run.stdout, run.stderr])
      stream.on("data", (part) => {
        said += part;
      });
    // Whatever it answers, it is there.
    while (!(await fetch(`${url}/health`).catch(() => undefined))) {
      if (ended) throw Error(`workerd didn't start: ${said}`);
      await new Promise((go) => setTimeout(go, 30));
    }
  }
  /** Ends it as a crash does, without a word before. */
  async function stop() {
    const run = child;
    child = undefined;
    if (!run || run.exitCode !== null || run.signalCode !== null) return;
    const gone = new Promise((done) => run.once("exit", done));
    run.kill("SIGKILL");
    await gone;
  }
  const removed = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
  /** The files of the one object of that class that has something stored. */
  const filesOf = (name: string) =>
    readdirSync(join(disk, name)).filter((file) => /^[0-9a-f]{64}\.sqlite/.test(file));
  const all = {
    ...{ url, stop, start },
    said: () => said,
    /** Another program in place of this one, on what is stored, while calls are on their way. */
    async runs(next: Program) {
      await stop();
      modules = next;
      await start();
    },
    /** What the owner puts in the settings. Cloudflare starts the server anew for that as well. */
    async sets(more: Record<string, string>) {
      await stop();
      values = { ...values, ...more };
      await start();
    },
    /** Everything that was stored is gone, and so are the settings, as when it's deleted. */
    async loses() {
      await stop();
      rmSync(disk, removed);
      mkdirSync(disk);
      values = {};
      await start();
    },
    /** Runs that on the database of the only object of a class, while the server stands still. */
    async edits(name: string, run: (db: DatabaseSync) => void) {
      await stop();
      const [file, ...more] = filesOf(name).filter((one) => one.endsWith(".sqlite"));
      if (!file || more.length) throw Error(`There isn't one ${name}`);
      const db = new DatabaseSync(join(disk, name, file));
      try {
        run(db);
      } finally {
        db.close();
      }
      await start();
    },
    /**
     * A copy of what an object has now, and a way back to it. It stands in for Cloudflare's own way
     * back, which doesn't exist on a computer.
     */
    async marks(name: string) {
      await stop();
      const copy = mkdtempSync(join(dir, "mark-"));
      for (const file of filesOf(name)) copyFileSync(join(disk, name, file), join(copy, file));
      await start();
      return async () => {
        await stop();
        for (const file of filesOf(name)) rmSync(join(disk, name, file));
        for (const file of readdirSync(copy))
          copyFileSync(join(copy, file), join(disk, name, file));
        await start();
      };
    },
    async close() {
      await stop();
      // Windows lets go of the files of a program a little later than of the program.
      rmSync(dir, removed);
    },
  };
  try {
    await start();
  } catch (error) {
    await all.close();
    throw error;
  }
  return all;
}
