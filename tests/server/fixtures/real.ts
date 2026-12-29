import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error It is a script of the build, without types.
import { bundle } from "../../../apps/server/bundle.mjs";

const { default: program, compatibilityDate } = createRequire(import.meta.url)("workerd") as {
  default: string;
  compatibilityDate: string;
};
/** A port that nothing uses. */
const freePort = () =>
  new Promise<number>((done, failed) => {
    const server = createServer();
    server.once("error", failed);
    server.listen(0, "127.0.0.1", () => {
      const at = server.address();
      server.close(() => done(typeof at === "object" && at ? at.port : 0));
    });
  });

/**
 * The server in workerd, the program that Cloudflare runs it with, on this computer and with nothing
 * from outside (B102). Its storage is a folder that goes with the test.
 */
export async function real(setup: string, counts = false) {
  const entry = counts ? "counted" : "cloudflare";
  const file = counts ? "./counted.ts" : "../../../apps/server/cloudflare.ts";
  const dir = mkdtempSync(join(tmpdir(), "hub-real-"));
  mkdirSync(join(dir, "disk"));
  await bundle(dir, [fileURLToPath(new URL(file, import.meta.url))]);
  const port = await freePort();
  const inspector = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const objects = [
    ["PROJECT", "HubProject"],
    ["ACCESS", "HubAccess"],
    ["PICTURES", "HubPictures"],
  ];
  const list = (each: (name?: string, of?: string) => string) =>
    objects.map(([name, of]) => each(name, of)).join(", ");
  writeFileSync(
    join(dir, "server.capnp"),
    `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = .hub), (name = "disk", disk = (path = "disk", writable = true))],
  sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "main")],
  v8Flags = ["--max-old-space-size=128"${counts ? ', "--expose-gc"' : ""}]
);
const hub :Workerd.Worker = (
  modules = [(name = "hub.mjs", esModule = embed "${entry}.mjs")],
  compatibilityDate = "${compatibilityDate}",
  compatibilityFlags = ["nodejs_compat"],
  bindings = [${list((name, of) => `(name = "${name}", durableObjectNamespace = "${of}")`)}, (name = "HUB_SETUP_CODE", text = "${setup}")],
  durableObjectNamespaces = [${list((_, of) => `(className = "${of}", uniqueKey = "${of}", enableSql = true)`)}],
  durableObjectStorage = (localDisk = "disk")
);
`,
  );
  let child: ChildProcess | undefined;
  let said = "";
  async function start() {
    const more = ["--experimental", `--inspector-addr=127.0.0.1:${inspector}`];
    const run = spawn(program, ["serve", "server.capnp", ...more], { cwd: dir });
    child = run;
    said = "";
    for (const stream of [run.stdout, run.stderr])
      stream.on("data", (text) => {
        said += text;
      });
    let ended = false;
    run.once("error", () => {
      ended = true;
    });
    run.once("exit", () => {
      ended = true;
    });
    for (;;) {
      const up = await fetch(`${url}/health`).catch(() => undefined);
      if (up?.ok) return;
      if (ended) throw Error(`workerd didn't start: ${said}`);
      await new Promise((wait) => setTimeout(wait, 50));
    }
  }
  /** Ends it as a crash does, without a word before. */
  async function kill() {
    const run = child;
    child = undefined;
    if (!run || run.exitCode !== null || run.signalCode !== null) return;
    const gone = new Promise((done) => run.once("exit", done));
    run.kill("SIGKILL");
    await gone;
  }
  try {
    await start();
  } catch (error) {
    await kill();
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  return {
    url,
    /** The folder with all that it stores. */
    disk: join(dir, "disk"),
    /** What the program wrote, which is nothing of what was sent. */
    said: () => said,
    /** The bytes in its memory that can't be cleaned up, by its debugger. Only where it counts. */
    async memory(): Promise<number> {
      await fetch(`${url}/clean`);
      const socket = new WebSocket(`ws://127.0.0.1:${inspector}/main`);
      const said = await new Promise<{ result: { usedSize: number } }>((done, failed) => {
        socket.onerror = () => failed(Error("The debugger doesn't answer"));
        socket.onmessage = ({ data }) => done(JSON.parse(String(data)));
        socket.onopen = () => socket.send('{"id":1,"method":"Runtime.getHeapUsage"}');
      });
      socket.close();
      return said.result.usedSize;
    },
    /** Whether it still runs since it was last started. */
    runs: () => !!child && child.exitCode === null && child.signalCode === null,
    /** Crashes it, and starts it again on the same storage. */
    async again() {
      await kill();
      await start();
    },
    async close() {
      await kill();
      // Windows lets go of the files of a program a little later than of the program.
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}
