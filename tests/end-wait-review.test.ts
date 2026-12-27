import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { expect, test, vi } from "vitest";
import { type EndOptions, ending } from "../apps/service/endWait";
import type { Project } from "../packages/contracts";
import { toolsLevel } from "../packages/contracts/clients";
import { withNotes } from "../packages/core/notes";
import { toolTexts as descriptions } from "../packages/core/toolTexts";
import { workspace } from "../packages/core/work";
import { callOwner, unreached } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { type Bench, bench, minute, newsIn, placeIn, uuid, wait } from "./waitBench";

/*
 * What a review of B186 found, by someone who didn't build it, and at the end what was tried and
 * held. Made-up data only.
 */
function end(b: Bench, grantFile: string, o: Partial<EndOptions> = {}) {
  return ending(
    { project: b.project, issue: "DE-1", note: "Passed", session: "queue", ...o },
    {
      grant: () => readFileSync(grantFile, "utf8").trim(),
      ask: (secret, call) => callOwner(secret, call, 5000),
      now: () => 0,
      sleep: async () => {},
    },
  );
}
async function desk() {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  const other = (await b.app("Antigravity")).grantFile;
  b.owner({ type: "level", level: "delegated", coordinator: "Claude" });
  await b.call("Claude", "waits", "queue");
  const id = b.issue("Pump housing");
  const item = () => workspace(b.store.get(b.project) as Project).items.get(id);
  const letGo = async (who = "Antigravity", session = "a1", more: object = {}) => {
    await b.call(who, session, "claim", { id });
    await new Promise((resolve) => setTimeout(resolve, 2));
    const said = { id, wait: { for: "The run", ...more } };
    const { wait } = await b.call(who, session, "release", said);
    return (wait as { since: string }).since;
  };
  const hears = async (grant: string, session: string, at: object = {}, kinds?: string[]) => {
    const o = { ...at, session, minutes: 1, ...(kinds ? { kinds } : {}) } as object;
    const { text } = await wait(b, grant, o);
    return { news: newsIn(text?.split("\n") ?? []), at: placeIn(text) };
  };
  return { b, id, file, other, item, letGo, hears };
}

test("finding 1: a coordinator that waits hears of the end when another session of its name let go", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { b, file, letGo, hears } = await desk();
  const first = await hears(file, "waits");
  // A worker session of the same app lets go, since it ends, and names nobody.
  const since = await letGo("Claude", "worker");
  const told = await hears(file, "waits", first.at);
  expect(told.news).toEqual([
    "- DE-1: released to wait for something, after which you have to wake an agent, by Claude (agent, worker)",
  ]);
  // Forty minutes later the queue says that the run is over, and that Claude sees it.
  vi.setSystemTime(Date.now() + 40 * minute);
  const said = await end(b, file, { since, outcome: "result", session: "worker" });
  expect(said.text).toContain("Claude sees that it can continue");
  // It is still so three hours later, and only then the worker's session no longer counts as there.
  vi.setSystemTime(Date.now() + 180 * minute);
  expect((await hears(file, "waits", told.at)).news).toEqual([
    "- DE-1: the wait ended with a result, and nobody has worked on it since Claude (agent, worker) let go, by Claude (agent, worker)",
  ]);
});

test("finding 2: an agent that says of one wait that it is over never ends the next one", async () => {
  const { b, id, file, item, letGo } = await desk();
  const first = await letGo();
  const { items } = await b.call("Claude", "waits", "queue");
  expect((items as { wait: { since: string } }[])[0]?.wait.since).toBe(first);
  await letGo();
  // The tool, with what its description asks for. Until tools level 39 this was refused as stale.
  await callOwner(readFileSync(file, "utf8").trim(), {
    ...{ schemaVersion: 1, requestId: uuid(), operation: "endWait", session: "waits" },
    client: { version: "0.19.0", tools: toolsLevel },
    payload: { projectId: b.project, id, note: "The first run passed" },
  });
  expect(item()?.wait).not.toHaveProperty("over");
});

test("finding 3: something in the list of tools says that Hub can wake an agent", () => {
  // Claude Code cuts what a server says at 4,096 characters (ADR 0080), and the guide says it later.
  const says = Object.values(descriptions).filter((text) => text.includes("topic: waiting"));
  expect(says).not.toEqual([]);
});

test("finding 4: the end of one wait is one thing, also for who let go and coordinates", async () => {
  const { b, file, letGo, hears } = await desk();
  await letGo("Claude", "c1", { wake: "Antigravity" });
  const kinds = ["returned", "work"];
  const { at } = await hears(file, "c1", {}, kinds);
  await end(b, file, { outcome: "result", session: "c1" });
  expect((await hears(file, "c1", at, kinds)).news).toEqual([
    "- DE-1: the wait ended with a result, and nobody has worked on it since Claude (agent, c1) let go, by Claude (agent, c1)",
  ]);
});

test("finding 5: the time that inspect gives as since is never called no wait of this issue", async () => {
  const { b, id, file } = await desk();
  await b.call("Claude", "c1", "claim", { id });
  await b.call("Claude", "c1", "progress", {
    ...{ id, note: "The run is on", wait: { for: "The run", minutes: 60 } },
  });
  const read = await b.call("Claude", "c1", "inspect", { id, expectedRevision: undefined });
  const { since } = read.wait as { since: string };
  // Without since the same call says who still has it, with 0.
  expect(await end(b, file, { since })).toMatchObject({
    code: 0,
    text: expect.stringContaining("Claude still has this"),
  });
});

test("finding 6: what was asked twice doesn't say that an issue no longer waits when it does", async () => {
  const { b, file, item, letGo } = await desk();
  await letGo();
  let next = "";
  // Hub has it and only its answer is lost. Before the command asks again, the next wait begins.
  const secret = readFileSync(file, "utf8").trim();
  let asked = 0;
  const said = await ending(
    { project: b.project, issue: "DE-1", note: "Passed" },
    {
      grant: () => secret,
      ask: async (key, call) => {
        const reply = await callOwner(key, call, 5000);
        return ++asked === 1 ? unreached : reply;
      },
      now: () => 0,
      sleep: async () => {
        next = await letGo();
      },
    },
  );
  expect(item()?.wait).toMatchObject({ kind: "wake", at: next });
  expect(item()?.wait).not.toHaveProperty("over");
  expect(said.code).toBe(0);
  expect(said.text).toBe("DE-1: that wait is over.");
});

test("finding 7: an issue's ID counts in capitals too, or the line says what is wrong", async () => {
  const { b, id, file, letGo } = await desk();
  await letGo();
  const out = await end(b, file, { issue: id.toUpperCase() });
  expect(out).toMatchObject({ code: 0, text: expect.stringContaining("is over.") });
  const nobody = uuid();
  expect(await end(b, file, { issue: nobody })).toEqual({
    ...{ code: 5, text: `There's no issue ${nobody} in this project.` },
  });
});

test("finding 8: only the command marks an end as a program's", async () => {
  const { b, id, file, item, letGo } = await desk();
  await letGo();
  const action = { type: "endWait", id, note: "x", command: true };
  const input = { projectId: b.project, requestId: uuid(), expectedRevision: b.revision(), action };
  const reply = await callOwner(readFileSync(file, "utf8").trim(), {
    ...{ schemaVersion: 1, requestId: uuid(), operation: "desktop", session: "waits" },
    payload: { method: "work", input },
  });
  expect(reply).toMatchObject({
    ok: false,
    reason: "invalid",
    why: "command is Hub's own. Leave it out.",
  });
  expect(item()?.wait).not.toHaveProperty("over");
});

/** Hub's store as another commit has it, without a file of that commit on the disk. */
async function storeAt(commit: string, dir: string): Promise<{ openCatalog: typeof openCatalog }> {
  const root = join(__dirname, "..");
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, maxBuffer: 1e9, encoding: "utf8" });
  const files = new Set(git("ls-tree", "-r", "--name-only", commit, "packages").split("\n"));
  const outfile = join(dir, "old.mjs");
  await build({
    stdin: { contents: `export * from "./packages/sqlite/index";`, resolveDir: root, loader: "ts" },
    ...{ bundle: true, platform: "node", format: "esm", outfile, logLevel: "error" },
    plugins: [
      {
        name: "commit",
        setup(b) {
          b.onResolve({ filter: /^\./ }, ({ namespace, importer, path }) => {
            const base = posix.join(namespace === "old" ? dirname(importer) : "", path);
            const all = [base, `${base}.ts`, `${base}/index.ts`];
            const found = all.find((name) => files.has(name));
            return found ? { path: found, namespace: "old" } : undefined;
          });
          b.onResolve({ filter: /^[^.]/ }, ({ namespace, path, kind }) =>
            namespace === "old" && !path.startsWith("node:")
              ? b.resolve(path, { resolveDir: root, kind })
              : undefined,
          );
          b.onLoad({ filter: /.*/, namespace: "old" }, ({ path }) => ({
            ...{ contents: git("show", `${commit}:${path}`), loader: "ts" as const },
          }));
        },
      },
    ],
  });
  return import(outfile);
}
const raw = <T>(path: string, run: (db: DatabaseSync) => T) => {
  const db = new DatabaseSync(path);
  try {
    return run(db);
  } finally {
    db.close();
  }
};
const version = (path: string) =>
  raw(path, (db) => Number(db.prepare("PRAGMA user_version").get()?.user_version));
/** Every row of every table. */
const all = (path: string) =>
  raw(path, (db) =>
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
  );

test("held: every format gets to 47 as the build before got to 46, also after a cut, and that build refuses it", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "end-wait-"));
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  // The parent of B186 isn't there in a shallow checkout.
  const parent = "5f2d959a";
  const before = await storeAt(parent, dir).catch(() => undefined);
  if (!before) return t.skip();
  for (const format of [40, 42, 43, 44, 45, 46]) {
    const from = join(__dirname, `fixtures/format-${format}.sqlite`);
    const [now, was, cut] = ["now", "was", "cut"].map((name) => join(dir, `${format}-${name}.db`));
    if (!now || !was || !cut) throw Error("unexpected");
    for (const path of [now, was, cut]) copyFileSync(from, path);
    for (const at of ["PRAGMA user_version=47", "COMMIT"]) {
      const { exec } = DatabaseSync.prototype;
      const spy = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (
        this: DatabaseSync,
        sql: string,
      ) {
        if (sql.includes(at)) throw Error("cut");
        exec.call(this, sql);
      });
      await expect(openCatalog(cut)).rejects.toThrow("cut");
      spy.mockRestore();
      expect(all(cut)).toEqual(all(from));
      expect(version(cut)).toBe(format);
    }
    for (const path of [now, now, cut]) (await openCatalog(path)).close();
    // What it makes of every entry, with its whole notes.
    const read = async (open: typeof openCatalog, path: string) => {
      const store = await open(path);
      const found = (store.all() as Project[]).map((p) => withNotes(p, store.notes));
      expect(store.differs()).toEqual([]);
      store.close();
      return found;
    };
    const then = await read(before.openCatalog, was);
    expect(then[0]?.history.length).toBeGreaterThan(30);
    expect(await read(openCatalog, now)).toEqual(then);
    expect([version(now), version(was)]).toEqual([47, 46]);
    // Nothing but the number tells them apart.
    expect(all(now)).toEqual(all(was));
    expect(all(cut)).toEqual(all(was));
    const written = all(now);
    await expect(before.openCatalog(now)).rejects.toThrow("Unsupported catalog version");
    expect([version(now), all(now)]).toEqual([47, written]);
    expect(readdirSync(`${now}.backups`)).toHaveLength(1);
  }
}, 60_000);

test("held: everyone who needs it hears once, on hold only afterwards", async () => {
  const { b, id, file, other, letGo, hears } = await desk();
  await letGo();
  const [lead, mine] = [await hears(file, "waits"), await hears(other, "a1")];
  b.owner({ type: "hold", id, reason: "Not yet" });
  await end(b, other, { outcome: "result", session: "a1" });
  const line =
    "- DE-1: the wait ended with a result, and nobody has worked on it since Antigravity (agent, a1) let go, by Antigravity (agent, a1)";
  for (const [grant, session, { at }] of [
    [file, "waits", lead],
    [other, "a1", mine],
  ] as const) {
    const held = await hears(grant, session, at);
    expect(held.news).toEqual([]);
    b.owner({ type: "unhold", id });
    const free = await hears(grant, session, held.at);
    expect(free.news).toEqual([line]);
    expect((await hears(grant, session, free.at)).news).toEqual([]);
    b.owner({ type: "hold", id, reason: "Not yet" });
  }
});

test("held: an issue that was given to someone else meanwhile, and an access to one project", async () => {
  const { b, id, item, letGo } = await desk();
  const since = await letGo();
  const assignee = { kind: "Agent", name: "Third" };
  const fields = { kind: "Issue", title: "Pump housing", stage: "Doing", assignee };
  b.owner({ type: "edit", id, fields });
  expect(item()?.wait).toMatchObject({ at: since });
  const grant = { type: "grant" as const, name: "Queue", projectId: b.project, write: true };
  const { secret } = await b.hub().open(grant);
  const world = { grant: () => secret, now: () => 0, sleep: async () => {} };
  const ask = (key: string, call: object) => callOwner(key, call, 5000);
  const out = await ending({ issue: "DE-1", note: "x", since }, { ...world, ask });
  expect(out.code).toBe(0);
  expect(item()?.wait).toMatchObject({ over: { by: { name: "Queue" }, command: true } });
});
