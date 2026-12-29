import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { harnessSource } from "../apps/desktop/harness";
import type { Told } from "../packages/contracts/crew";
import { harnessState } from "../packages/contracts/harness";
import { agentsView } from "../packages/core/agentsPage";
import {
  type AntigravityRecord,
  antigravityEvent,
  antigravitySilentMs,
} from "../packages/core/antigravity";
import { antigravityHooks, connectSetup } from "../packages/core/connect";
import { linkSessions, presence, sessionRows } from "../packages/core/harness";
import { antigravitySessions, antigravitySource } from "../packages/core/localSessions";
import {
  eventInputLimit,
  eventsForMs,
  eventsMost,
  noteEvent,
  readEvents,
} from "../packages/platform/antigravity";
import { sessionName } from "../packages/platform/sessionName";

/*
 * What Antigravity's hooks tell Hub (B147, ADR 0073). The input is what Google's documentation shows,
 * and worse. No Antigravity takes part.
 */
const posix = process.platform !== "win32";
let root = "";
let script = "";
let dir = "";
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hub-antigravity-hook-"));
  script = join(root, "hook.cjs");
  buildSync({
    entryPoints: ["apps/service/hook.ts"],
    bundle: true,
    platform: "node",
    outfile: script,
  });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));
beforeEach(() => {
  dir = join(root, crypto.randomUUID());
  mkdirSync(dir);
});

const id = "ec33ebf9-0cba-4100-8142-c61503f6c587";
const input = (hookEventName: string, more: Record<string, unknown> = {}) => ({
  hookEventName,
  cwd: "/workspace/pocket-synth",
  conversationId: id,
  rootConversationId: id,
  workspacePaths: ["/workspace/pocket-synth"],
  transcriptPath: "~/.gemini/antigravity/brain/SECRET/transcript.jsonl",
  artifactDirectoryPath: "~/.gemini/antigravity/brain/SECRET",
  modelName: "a-model",
  lastUserInput: "SECRET words of the owner",
  error: "SECRET error",
  ...more,
});
const note = (event: string, at: number, more: Record<string, unknown> = {}) =>
  noteEvent(JSON.stringify(input(event, more)), dir, at);
const files = () => readdirSync(dir).sort();
/** Runs the bundled hook as Antigravity would, and gives everything that comes back. */
async function hook(args: string[], stdin: string | Buffer | null) {
  const child = spawn(process.execPath, [script, ...args], { cwd: root });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => {
    out += d;
  });
  child.stderr.on("data", (d) => {
    err += d;
  });
  child.stdin.on("error", () => {});
  if (stdin !== null) child.stdin.end(stdin);
  const code = await new Promise((resolve) => child.on("close", resolve));
  return { out, err, code };
}
const nothing = { out: "{}\n", err: "", code: 0 };

test("the hook keeps the folder, the model and the time, and answers with nothing (B147, H29)", async () => {
  expect(await hook(["antigravity", dir], JSON.stringify(input("PreInvocation")))).toEqual(nothing);
  const [name = ""] = files();
  expect(files()).toHaveLength(1);
  expect(name).toMatch(/^[0-9a-f]{32}\.turn\.json$/);
  const kept = readFileSync(join(dir, name), "utf8");
  expect(kept).not.toContain("SECRET");
  expect(Object.keys(JSON.parse(kept)).sort()).toEqual(["at", "cwd", "id", "model", "since"]);
  if (posix) expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600);
  // Hooks Hub doesn't ask for change nothing either, should someone add them.
  for (const other of ["PreToolUse", "PostToolUse", "PostInvocation", "constructor", 7, null])
    expect(
      await hook(["antigravity", dir], JSON.stringify(input("Stop", { hookEventName: other }))),
    ).toEqual(nothing);
  expect(files()).toHaveLength(1);
}, 30_000);

test("the hook says the same and ends well, whatever it is given (B147, S02)", async () => {
  const huge = JSON.stringify(input("Stop", { lastUserInput: "x".repeat(eventInputLimit) }));
  for (const text of ["", "{", "[]", "null", "7", '"Stop"', "\u0000\ufffd", "[".repeat(1e5), huge])
    expect(await hook(["antigravity", dir], text)).toEqual(nothing);
  expect(files()).toEqual([]);
  const stop = JSON.stringify(input("Stop"));
  // No folder, one that isn't there, a file in its place, and a link to a folder.
  const file = join(root, "a-file");
  writeFileSync(file, "keep");
  const link = join(root, "a-link");
  if (posix) symlinkSync(dir, link);
  for (const args of [[], [join(root, "nowhere")], [file], ...(posix ? [[link]] : [])])
    expect(await hook(["antigravity", ...args], stop)).toEqual(nothing);
  expect(existsSync(join(root, "nowhere"))).toBe(false);
  expect(readFileSync(file, "utf8")).toBe("keep");
  expect(files()).toEqual([]);
  // Input that never ends doesn't keep Antigravity waiting.
  const started = Date.now();
  expect(await hook(["antigravity", dir], null)).toEqual(nothing);
  expect(Date.now() - started).toBeLessThan(6000);
}, 60_000);

test("only what fits is kept of a hook's input (B147, S02)", () => {
  expect(antigravityEvent(input("SessionStart"))).toEqual({
    id,
    kind: "start",
    cwd: "/workspace/pocket-synth",
    model: "a-model",
  });
  const of = (more: Record<string, unknown>) => antigravityEvent(input("Stop", more));
  // Without a folder of its own, a conversation has the first of its workspaces.
  expect(of({ cwd: "" })?.cwd).toBe("/workspace/pocket-synth");
  for (const cwd of [
    "/workspace/../../etc",
    "C:\\work\\..\\Windows",
    "\\\\server\\share",
    "//server/share",
    // Windows reads these as the same.
    "/\\server\\share\\work",
    "\\/server/share/work",
    "/\\/server/share",
    "/??/UNC/server/share",
    "\\??\\UNC\\server\\share",
    "\\\\?\\UNC\\server\\share",
    "//./UNC/server/share",
    "relative/folder",
    "~/work",
    "/work\u0000/x",
    "/work\nx",
    `/${"x".repeat(2000)}`,
    7,
    ["/work"],
    { toString: "/work" },
  ])
    expect(of({ cwd, workspacePaths: [cwd] })).toEqual({ id, kind: "stop", model: "a-model" });
  expect(of({ cwd: "C:\\work\\synth" })?.cwd).toBe("C:\\work\\synth");
  for (const workspacePaths of [undefined, "x", {}, [], [null]])
    expect(of({ cwd: undefined, workspacePaths })?.cwd).toBeUndefined();
  for (const modelName of [undefined, 7, "", "x".repeat(300), {}])
    expect(of({ modelName })?.model).toBeUndefined();
  for (const bad of [undefined, 7, "", "x".repeat(300), {}, ["x"]])
    expect(of({ conversationId: bad, rootConversationId: bad })).toBeNull();
  // An older version that doesn't name the first conversation.
  expect(of({ rootConversationId: undefined })?.id).toBe(id);
});

test("an ID with slashes stays in the folder and gets the connector's name for it (B147, S02)", async () => {
  const bad = "../../outside/evil";
  await note("SessionStart", 1000, { conversationId: bad, rootConversationId: bad });
  expect(files()).toHaveLength(1);
  expect(files()[0]).toMatch(/^[0-9a-f]{32}\.start\.json$/);
  const [session] = antigravitySessions(await readEvents(dir, 2000), 2000, sessionName);
  expect(session?.id).toBe(`antigravity:${sessionName(bad)}`);
  expect(sessionName(bad)).toMatch(/^[0-9a-f]{32}$/);
  expect(sessionName(id)).toBe(id);
});

test("hooks at the same moment don't spoil each other's (B147)", async () => {
  const now = Date.now();
  const many = Array.from({ length: 12 }, (_, i) => [
    note("PreInvocation", now + i),
    note("Stop", now + i, { conversationId: `other-${i}`, rootConversationId: `other-${i}` }),
  ]).flat();
  await Promise.all(many);
  expect(files().filter((f) => f.endsWith(".tmp"))).toEqual([]);
  const records = await readEvents(dir, now + 100);
  expect(records).toHaveLength(13);
  expect(antigravitySessions(records, now + 100).map((s) => s.status)).toEqual(
    expect.arrayContaining(["working", "idle"]),
  );
});

test("a bounded number of records is kept, for a day (B147, S02)", async () => {
  const now = Date.now();
  for (let i = 0; i < eventsMost + 30; i++)
    await note("PreInvocation", now, { conversationId: `c${i}`, rootConversationId: `c${i}` });
  expect(files().length).toBeLessThanOrEqual(eventsMost + 1);
  // What isn't Hub's stays, and isn't read.
  writeFileSync(join(dir, "notes.txt"), "mine");
  writeFileSync(join(dir, `${"a".repeat(32)}.stop.json`), JSON.stringify({ id, at: now }));
  writeFileSync(join(dir, `${"b".repeat(32)}.stop.json`), "x".repeat(20_000));
  if (posix) symlinkSync(join(dir, "notes.txt"), join(dir, `${"c".repeat(32)}.stop.json`));
  const records = await readEvents(dir, now);
  expect(records.length).toBeLessThanOrEqual(eventsMost);
  expect(records.every((r) => r.id.startsWith("c"))).toBe(true);
  const old = new Date(now - eventsForMs - 1000);
  for (const name of files()) if (name.endsWith(".json")) utimesSync(join(dir, name), old, old);
  await note("Stop", now);
  expect(await readEvents(dir, now)).toHaveLength(1);
  expect(files().filter((f) => !f.startsWith("c"))).toHaveLength(2);
}, 30_000);

const at = Date.now();
const minute = 60_000;
test("a session works from its first call of the model, is quiet after its stop, and never waits for you (B147, H29)", async () => {
  const seen = async (now: number) =>
    antigravitySessions(await readEvents(dir, Date.now()), now)[0];
  const source = antigravitySource(true);
  // Its start is no work yet.
  await note("SessionStart", at);
  expect(await seen(at)).toEqual({
    id: `antigravity:${id}`,
    source: "antigravity",
    name: "pocket-synth",
    unnamed: true,
    model: "a-model",
    cwd: "/workspace/pocket-synth",
    status: "idle",
    startedAt: at,
    statusSince: at,
    lastWriteAt: at,
    stale: false,
  });
  await note("PreInvocation", at + minute);
  await note("PreInvocation", at + 3 * minute, { modelName: "another-model" });
  const works = await seen(at + 5 * minute);
  // Since the first call of the model, and quiet since the last.
  expect(works).toMatchObject({ statusSince: at + minute, lastWriteAt: at + 3 * minute });
  expect(works?.model).toBe("another-model");
  if (!works) throw Error();
  expect(presence(works, source, at + 5 * minute)).toEqual({
    text: "Working, no activity for 2 min",
    needsYou: false,
  });
  // A helper's stop isn't the end of it, and its work is a sign of life.
  const helper = { conversationId: "a-helper", modelName: "small" };
  await note("SessionStart", at + 6 * minute, helper);
  await note("PreInvocation", at + 7 * minute, helper);
  await note("Stop", at + 8 * minute, helper);
  expect(await seen(at + 9 * minute)).toMatchObject({
    status: "working",
    model: "another-model",
    lastWriteAt: at + 7 * minute,
  });
  await note("Stop", at + 10 * minute);
  const quiet = await seen(at + 12 * minute);
  expect(quiet).toMatchObject({ status: "idle", statusSince: at + 10 * minute });
  if (!quiet) throw Error();
  expect(presence(quiet, source, at + 12 * minute).text).toBe("Idle, no activity for 2 min");
  // It goes on: since then, not since the first time.
  await note("PreInvocation", at + 20 * minute);
  expect(await seen(at + 20 * minute)).toMatchObject({
    status: "working",
    statusSince: at + 20 * minute,
  });
  // Nothing says that Antigravity was closed, so after an hour Hub claims nothing now.
  const later = at + 20 * minute + antigravitySilentMs + 1;
  expect(await seen(later)).toMatchObject({ status: "unknown", statusSince: null });
  await note("PreInvocation", later);
  expect(await seen(later)).toMatchObject({ status: "working", statusSince: later });
  expect(source.reportsWaits).toBe(false);
  expect(source.capabilities.needsYou.level).toBe("no");
});

test("a session whose background work or helpers go on after its turn is still at work (B147, H29)", async () => {
  const seen = async (now: number) =>
    antigravitySessions(await readEvents(dir, Date.now()), now)[0];
  await note("PreInvocation", at);
  await note("Stop", at + minute, { fullyIdle: false });
  // It works since its turn began, and the owner sees for how long nothing was heard.
  expect(await seen(at + 5 * minute)).toMatchObject({
    ...{ status: "working", statusSince: at, lastWriteAt: at + minute },
  });
  const helper = { conversationId: "a-helper" };
  await note("PreInvocation", at + 6 * minute, helper);
  await note("Stop", at + 7 * minute, { ...helper, fullyIdle: true });
  expect(await seen(at + 8 * minute)).toMatchObject({
    ...{ status: "working", lastWriteAt: at + 6 * minute },
  });
  // It takes up what came of that, which is still the same work, and is done.
  await note("PreInvocation", at + 9 * minute);
  expect(await seen(at + 9 * minute)).toMatchObject({ status: "working", statusSince: at });
  await note("Stop", at + 10 * minute, { fullyIdle: true });
  expect(await seen(at + 11 * minute)).toMatchObject({
    ...{ status: "idle", statusSince: at + 10 * minute },
  });
  // A helper that calls the model after that is at work too.
  await note("PreInvocation", at + 12 * minute, helper);
  expect(await seen(at + 12 * minute)).toMatchObject({
    ...{ status: "working", statusSince: at + 10 * minute },
  });
  // Nothing says when background work ends that nobody takes up, so that lasts an hour at most.
  await note("Stop", at + 20 * minute, { fullyIdle: false });
  expect(await seen(at + 21 * minute)).toMatchObject({ status: "working" });
  expect(await seen(at + 21 * minute + antigravitySilentMs)).toMatchObject({ status: "unknown" });
  // Only a plain false says that something goes on.
  for (const fullyIdle of [true, undefined, null, 0, "false"])
    expect(antigravityEvent(input("Stop", { fullyIdle }))?.busy).toBeUndefined();
});

test("a session that is opened again and does nothing isn't at work (B147, H29)", async () => {
  const seen = async (now: number) =>
    antigravitySessions(await readEvents(dir, Date.now()), now)[0];
  // One that Antigravity was closed on in the middle, with a helper and something in the background.
  await note("SessionStart", at);
  await note("PreInvocation", at + minute);
  await note("PreInvocation", at + 2 * minute, { conversationId: "a-helper" });
  await note("Stop", at + 3 * minute, { fullyIdle: false });
  expect(await seen(at + 4 * minute)).toMatchObject({ status: "working" });
  await note("SessionStart", at + 10 * minute);
  expect(await seen(at + 11 * minute)).toMatchObject({
    ...{ status: "idle", startedAt: at + 10 * minute, statusSince: at + 10 * minute },
  });
  await note("PreInvocation", at + 12 * minute);
  expect(await seen(at + 13 * minute)).toMatchObject({
    ...{ status: "working", statusSince: at + 12 * minute },
  });
});

test("what someone else wrote there is shown as text at most (B147, S02)", () => {
  const record = (more: Partial<AntigravityRecord>): AntigravityRecord => ({
    ...{ id, kind: "turn", at },
    ...more,
  });
  const [odd] = antigravitySessions(
    [record({ cwd: "/x/evil\u202ename", model: `m\u0007${"x".repeat(150)}`, since: at * 9 })],
    at,
  );
  expect(odd).toMatchObject({ name: "evil name", statusSince: at });
  expect(odd?.model).toHaveLength(60);
  // A time that can't be, and a helper of a conversation Hub never heard of.
  expect(antigravitySessions([record({ at: at * 2 }), record({ at: -1 })], at)).toEqual([]);
  expect(antigravitySessions([record({ kind: "helper" })], at)).toEqual([]);
  expect(antigravitySessions([record({ cwd: undefined })], at)[0]?.name).toBe("Antigravity");
});

test("Hub hears of Antigravity only while the owner wants it, and forgets it after (B147, H29)", async () => {
  const profile = join(root, crypto.randomUUID());
  mkdirSync(profile);
  const own = join(profile, "antigravity");
  const runtime = "/opt/Project Hub/hub";
  const make = (more: Partial<Parameters<typeof harnessSource>[0]> = {}) =>
    harnessSource({
      ...{ profile, platform: "linux", valid: () => true },
      antigravity: { runtime, script: "/opt/Project Hub/hook.cjs" },
      ...more,
    });
  const source = make();
  expect(source.state().apps).toMatchObject([
    {
      ...{ id: "antigravity", name: "Antigravity", on: false },
      setup: {
        file: "~/.gemini/config/hooks.json",
        lines: antigravityHooks({ runtime, script: "/opt/Project Hub/hook.cjs", dir: own }),
      },
    },
  ]);
  expect(existsSync(own)).toBe(false);
  await expect(
    source.request({ type: "app", id: "antigravity", enabled: "yes" }),
  ).rejects.toThrow();

  const on = await source.request({ type: "app", id: "antigravity", enabled: true });
  expect(harnessState.parse(on)).toEqual(on);
  expect(on.sources).toMatchObject([{ id: "antigravity", state: "not heard", local: true }]);
  // The other files on this computer stay the owner's own question.
  expect(on.asked).toBe(false);
  if (posix) expect(statSync(own).mode & 0o777).toBe(0o700);
  await noteEvent(JSON.stringify(input("PreInvocation")), own);
  const heard = await source.request({ type: "refresh" });
  expect(heard.sources).toMatchObject([{ state: "ok" }]);
  expect(heard.sessions).toMatchObject([{ id: `antigravity:${id}`, status: "working" }]);
  // One that belongs to no project can be linked by hand, and Hub knows it after a restart.
  const linked = await source.request({
    type: "link",
    sessionId: `antigravity:${id}`,
    link: { projectId: "p" },
  });
  expect(linked.links).toEqual({ [`antigravity:${id}`]: { projectId: "p" } });
  source.stop();
  const linksFile = join(profile, "harness-links-v1.json");
  expect(readFileSync(linksFile, "utf8")).toContain(id);
  const again = make();
  await again.poll();
  expect(again.state().sessions).toHaveLength(1);
  expect(Object.keys(again.state().links)).toHaveLength(1);

  const off = await again.request({ type: "app", id: "antigravity", enabled: false });
  expect(off).toMatchObject({ sessions: [], sources: [], apps: [{ on: false }] });
  expect(existsSync(own)).toBe(false);
  // Nothing of the conversation stays on the disk, also not in the link.
  expect(off.links).toEqual({});
  for (const name of readdirSync(profile))
    expect(readFileSync(join(profile, name), "utf8")).not.toContain(id);
  // The hook that is still in Antigravity's settings writes nothing now.
  expect(await hook(["antigravity", own], JSON.stringify(input("Stop")))).toEqual(nothing);
  expect(existsSync(own)).toBe(false);
  expect(make({ readOnly: true }).state().apps).toMatchObject([{ on: false }]);
  expect(make({ antigravity: undefined }).state().apps).toEqual([]);
}, 30_000);

test("the lines for hooks.json run Hub's own program for three hooks (B147, H29)", async () => {
  // A folder with a space and a quote, as a home folder can have.
  const place = join(root, "Ann's own folder");
  mkdirSync(join(place, "antigravity"), { recursive: true });
  const o = { runtime: process.execPath, script, dir: join(place, "antigravity") };
  const lines = JSON.parse(antigravityHooks(o));
  expect(Object.keys(lines)).toEqual(["project-hub"]);
  expect(Object.keys(lines["project-hub"])).toEqual(["SessionStart", "PreInvocation", "Stop"]);
  // What a stop is answered with has to be known also when its input can't be read.
  const [starts, calls, stops] = Object.values<{ command: string }[]>(lines["project-hub"]);
  expect(calls).toEqual(starts);
  expect(stops?.[0]?.command).toBe(`${starts?.[0]?.command} stop`);
  const [{ type, command, timeout }] = lines["project-hub"].Stop;
  expect({ type, timeout }).toEqual({ type: "command", timeout: 5 });
  if (posix) {
    // Google's documentation says that `sh` runs it.
    const child = spawn("sh", ["-c", command], { cwd: "/" });
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
    });
    child.stdin.end(JSON.stringify(input("Stop")));
    expect(await new Promise((resolve) => child.on("close", resolve))).toBe(0);
    // Google requires a decision here, and any but "continue" lets the agent stop.
    expect(out).toBe('{"decision":"stop"}\n');
    expect(readdirSync(o.dir)).toHaveLength(1);
    for (const broken of ["", "{", "[]"])
      expect((await hook(["antigravity", o.dir, "stop"], broken)).out).toBe(out);
  }
  const windows = antigravityHooks({
    runtime: "C:\\Users\\Ann Smith\\Project Hub\\Project Hub.exe",
    script: "C:\\hub\\hook.cjs",
    dir: "C:\\data\\antigravity",
  });
  expect(JSON.parse(windows)["project-hub"].Stop[0].command).toBe(
    'set "ELECTRON_RUN_AS_NODE=1" && "C:\\Users\\Ann Smith\\Project Hub\\Project Hub.exe" "C:\\hub\\hook.cjs" antigravity "C:\\data\\antigravity" stop',
  );
});

test.skipIf(!posix)(
  "what the owner copies works for awkward names of folders (B147, H29, H32)",
  () => {
    const place = join(root, "awkward");
    const names = [
      "it's",
      'say "hi"',
      "$HOME `id` $(id)",
      "back\\slash",
      "Zoë 日本",
      "a;b&c|d*?",
      "%A%!",
    ];
    for (const odd of names) {
      const own = join(place, odd, "antigravity");
      mkdirSync(own, { recursive: true });
      const copy = join(place, odd, "hook.cjs");
      copyFileSync(script, copy);
      const lines = JSON.parse(
        antigravityHooks({ runtime: process.execPath, script: copy, dir: own }),
      );
      const ran = spawnSync("sh", ["-c", lines["project-hub"].Stop[0].command], {
        input: JSON.stringify(input("Stop")),
        encoding: "utf8",
      });
      expect([odd, ran.stdout, ran.stderr, ran.status]).toEqual([
        odd,
        '{"decision":"stop"}\n',
        "",
        0,
      ]);
      expect(readdirSync(own)).toHaveLength(1);
      const paths = { runtime: process.execPath, script: copy, grantFile: join(own, "x.grant") };
      const setup = JSON.parse(connectSetup("antigravity", paths));
      expect(setup.mcpServers["project-hub"].args).toContain(paths.grantFile);
    }
  },
  20_000,
);

test("on Agents a session shows its model, or is the agent whose calls named it (B147, W24)", () => {
  const now = Date.now();
  type More = { told?: Told[]; grants?: { name: string }[] };
  const see = (more: More, cwd: string | undefined = "/w/pocket-synth") => {
    const turn = { id, kind: "turn" as const, at: now, since: now, model: "a-model" };
    const sessions = antigravitySessions([{ ...turn, ...(cwd && { cwd }) }], now, sessionName);
    const state = { sessions, sources: [antigravitySource(true)] };
    const rows = sessionRows(state, linkSessions(sessions, [], {}, "linux"), now);
    return agentsView({ projects: [], told: [], now, today: now, ...more }, rows, new Set()).all;
  };
  expect(see({})).toMatchObject([
    { name: "pocket-synth", state: "working", model: "a-model", about: "session in Antigravity" },
  ]);
  // The connector gives Hub the same conversation as the session of the agent's calls.
  const told = [{ by: "Antigravity", session: sessionName(id), at: now, model: "Its own word" }];
  const known = see({ told, grants: [{ name: "Antigravity" }] });
  expect(known).toMatchObject([{ name: "Antigravity", state: "working", model: "Its own word" }]);
  // An agent in another conversation isn't this one, also where Hub calls the session as the guide
  // calls the agent: without a folder, or after a folder of that name.
  const other = [{ ...told[0], by: "Antigravity", session: "another", at: now }];
  for (const cwd of ["/w/pocket-synth", "", "/w/antigravity"]) {
    const both = see({ told: other, grants: [{ name: "Antigravity" }] }, cwd);
    expect(both.map((row) => [!!row.agent, row.state])).toEqual([
      [true, "idle"],
      [false, "working"],
    ]);
  }
});
