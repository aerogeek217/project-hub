import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ask, Sessions } from "../apps/desktop/agents";
import { access, tools } from "../packages/contracts/clients";
import { connectSetup, connectSteps, hostsFor, serverName } from "../packages/core/connect";
import { openCatalog } from "../packages/sqlite";
import { acceptAll } from "./fixtures/requirements";

/*
 * Antigravity beside Claude Code and Codex (B147, ADR 0073). A made-up client does what Google's
 * documentation and other people's reports say of it. No Antigravity takes part in any of this.
 */
let root = "";
let client = "";
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hub-antigravity-"));
  client = join(root, "client.cjs");
  buildSync({
    entryPoints: ["apps/service/client.ts"],
    bundle: true,
    platform: "node",
    outfile: client,
  });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const paths = {
  runtime: "/Applications/Project Hub.app/Contents/MacOS/Project Hub",
  script: "/Applications/Project Hub.app/Contents/Resources/client.cjs",
  grantFile: "/Users/owner/Library/Application Support/Project Hub/agents/anti-0123abcd.grant",
};
const conversation = "antigravity.google/root_conversation_id";

test("its setup is an entry for mcp_config.json without the key (B147, A04)", () => {
  const entry = JSON.parse(connectSetup("antigravity", paths));
  expect(entry).toEqual({
    mcpServers: {
      [serverName]: {
        command: paths.runtime,
        args: [paths.script, "mcp", "--grant-file", paths.grantFile, "--answer-within", "150"],
        env: { ELECTRON_RUN_AS_NODE: "1" },
      },
    },
  });
  // The same for one project, in another file.
  expect(connectSetup("antigravity", paths, "folder")).toBe(connectSetup("antigravity", paths));
  const windows = "C:\\Users\\Ann Smith\\Project Hub\\Project Hub.exe";
  expect(
    JSON.parse(connectSetup("antigravity", { ...paths, runtime: windows })).mcpServers[serverName]
      .command,
  ).toBe(windows);

  const steps = (...of: Parameters<typeof connectSteps>) => connectSteps(...of).join(" ");
  expect(steps("antigravity", "app")).toContain("~/.gemini/config/mcp_config.json");
  expect(steps("antigravity", "app", { windows: true })).toContain(
    "%USERPROFILE%\\.gemini\\config\\mcp_config.json",
  );
  expect(steps("antigravity", "folder")).toContain(".agents/mcp_config.json");
  expect(steps("antigravity", "folder")).toContain("out of Git");
  // Google's documentation names no setup for a single run.
  const ids = (reach: Parameters<typeof hostsFor>[0]) => hostsFor(reach).map((h) => h.id);
  expect(ids("app")).toEqual(["claude", "codex", "claude-code", "antigravity"]);
  expect(ids("folder")).toEqual(["codex", "claude-code", "antigravity"]);
  expect(ids("run")).toEqual(["codex", "claude-code"]);
  const id = crypto.randomUUID();
  expect(access.safeParse({ type: "setup", id, host: "antigravity" }).success).toBe(true);
});

test("the names of the tools fit in 64 characters, also with the server's name before them (B147)", () => {
  for (const name of Object.keys(tools))
    expect(`mcp__${serverName}__${name}`.length).toBeLessThanOrEqual(64);
});

type Message = {
  id: number;
  error?: { code: number; message: string };
  result?: { content: { text: string }[]; tools?: { name: string }[] };
};
/** One connection as Antigravity is said to make it: started in "/", and asked for something new first. */
function connection(args: string[], extra: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = { ...process.env, ...extra };
  if (!extra.CLAUDE_CODE_SESSION_ID) delete env.CLAUDE_CODE_SESSION_ID;
  if (!extra.PROJECT_HUB_SESSION) delete env.PROJECT_HUB_SESSION;
  const child = spawn(process.execPath, [client, "mcp", ...args], { env, cwd: "/" });
  const waiting = new Map<number, (message: Message) => void>();
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (data) => {
    buffer += data;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
  });
  let next = 1;
  const send = (method: string, params: unknown = {}) =>
    new Promise<Message>((resolve) => {
      const id = next++;
      waiting.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  return {
    child,
    send,
    async start() {
      await send("initialize", { protocolVersion: "2025-11-25" });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
      );
    },
    async call(name: string, args: Record<string, unknown>, from?: string) {
      const meta = from ? { _meta: { [conversation]: from } } : {};
      const reply = await send("tools/call", { name, arguments: args, ...meta });
      return JSON.parse(reply.result?.content[0]?.text ?? "{}");
    },
    close: () => {
      child.stdin.end();
      return new Promise((resolve) => child.on("close", resolve));
    },
  };
}

test("a method it doesn't know gets an error, before the handshake too, and the connection goes on (B147)", async () => {
  const c = connection(["--grant-file", join(root, "none.grant")]);
  const unknown = { code: -32601, message: "Unknown method" };
  expect(await c.send("server/discover", { _meta: {} })).toMatchObject({ id: 1, error: unknown });
  // Asking for the tools comes too early, which is something else than not knowing the method.
  expect((await c.send("tools/list")).error?.code).toBe(-32002);
  await c.start();
  expect(await c.send("server/discover")).toMatchObject({ error: unknown });
  const listed = (await c.send("tools/list")).result?.tools?.map((t) => t.name);
  expect(listed).toEqual(Object.keys(tools));
  expect(await c.call("projects", {})).toEqual({
    ...{ ok: false, reason: "unavailable" },
    why: expect.stringMatching(/^Hub didn't answer\./),
  });
  expect(c.child.exitCode).toBeNull();
  await c.close();
  expect(c.child.exitCode).toBe(0);
});

/** A catalog with one project, and full access for one app. */
async function hub(
  invoke: ConstructorParameters<typeof Sessions>[1] = () => {
    throw Error("unexpected");
  },
  pictures?: ConstructorParameters<typeof Sessions>[5],
) {
  const db = await openCatalog(":memory:");
  const project = db.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Pocket Synth", key: "PS", brief: "" },
  });
  const sessions = new Sessions(db, invoke, Date.now, undefined, undefined, pictures);
  const { secret } = await sessions.open({ type: "session", name: "Antigravity" });
  const file = join(root, `${crypto.randomUUID()}.grant`);
  writeFileSync(file, `${secret}\n`);
  return {
    db,
    project,
    sessions,
    args: ["--grant-file", file],
    close() {
      sessions.close();
      db.close();
    },
  };
}

test("each conversation of one connection holds its own claims (B147, W24)", async () => {
  const h = await hub();
  const c = connection(h.args, { CLAUDE_CODE_SESSION_ID: "another-programs-session" });
  try {
    await c.start();
    const at = (extra: Record<string, unknown>) => ({
      projectId: h.project.id,
      requestId: crypto.randomUUID(),
      expectedRevision: h.db.get(h.project.id)?.revision,
      ...extra,
    });
    const own = { title: "Filter", scope: "It sweeps", acceptance: "It does", dependencies: [] };
    const one = "ec33ebf9-0cba-4100-8142-c61503f6c587";
    const { key: id } = await c.call("issue", at(own), one);
    acceptAll(h.db, h.project.id);
    expect(await c.call("claim", at({ id }), one)).toMatchObject({ ok: true });
    const note = "Going on";
    // A made-up ID with a slash and dots is a name all the same, and another one.
    for (const other of ["11111111-0cba-4100-8142-c61503f6c587", "../../etc/passwd", undefined])
      expect(await c.call("progress", at({ id, note }), other)).toMatchObject({
        reason: "claimed",
      });
    expect(await c.call("progress", at({ id, note }), one)).toMatchObject({ ok: true });
    const heard = h.sessions.status().grants[0]?.heard ?? [];
    expect(heard).toContain(one);
    expect(heard).toContain("another-programs-session");
    expect(heard.filter((s) => /^[0-9a-f]{32}$/.test(s))).toHaveLength(1);
  } finally {
    await c.close();
    h.close();
  }
  // A name the owner gave the setup stands above it.
  const again = await hub();
  const d = connection(again.args, { PROJECT_HUB_SESSION: "night-shift" });
  try {
    await d.start();
    expect(await d.call("projects", {}, "a-conversation")).toMatchObject({ ok: true });
    expect(again.sessions.status().grants[0]?.heard).toEqual(["night-shift"]);
  } finally {
    await d.close();
    again.close();
  }
}, 30_000);

/** Hub with a desktop that asks the owner before each backup, and what was done. */
async function asking() {
  const done: string[] = [];
  const h = await hub(async (caller, method) => {
    if (method !== "backup") throw Error("unexpected");
    const yes = await ask(h.sessions.gate, caller, "Save a backup?", "", async () => true);
    if (yes) done.push(method);
    return yes || null;
  });
  const inbox = () => h.sessions.gate.list();
  return {
    ...{ h, done, inbox },
    yes: () => h.sessions.gate.approve(inbox()[0]?.id ?? ""),
    no: () => h.sessions.gate.deny(inbox()[0]?.id ?? "", "Not now"),
  };
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const backup = { method: "backup" };

test("a call that waits for the owner is answered in time, and the same one again hears what came of it (B147, H16)", async () => {
  const { h, done, inbox, yes, no } = await asking();
  const c = connection([...h.args, "--answer-within", "2"]);
  const again = () => c.call("desktop", { requestId: crypto.randomUUID(), ...backup }, "one");
  try {
    await c.start();
    const began = Date.now();
    const slow = c.call("desktop", backup, "one");
    // The next call has its turn once this one has an answer. A ping needs none.
    let read = 0;
    const next = c.call("projects", {}, "one").then((reply) => {
      read = Date.now();
      return reply;
    });
    expect(await c.send("ping")).toMatchObject({ result: {} });
    expect(Date.now() - began).toBeLessThan(1500);
    const waits = await slow;
    expect(waits).toMatchObject({ ok: false, reason: "waiting" });
    expect(waits.why).toContain("exactly the same call");
    expect(await next).toMatchObject({ ok: true });
    expect(read - began).toBeGreaterThanOrEqual(1900);

    // It joins the one that is still open, and says that it did nothing itself.
    const joined = again();
    await expect.poll(yes).toBe("approved");
    const first = await joined;
    expect(first).toMatchObject({ ok: true });
    const said = /at (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) UTC\. Hub did nothing anew/.exec(
      first.earlier,
    );
    expect(Math.abs(Date.parse(`${said?.[1]}T${said?.[2]}Z`) - began)).toBeLessThan(2000);
    expect(done).toHaveLength(1);

    // It was heard, so the next is a new request, and its answer comes without a word of that.
    const fresh = again();
    await expect.poll(() => inbox().length).toBe(1);
    no();
    expect(await fresh).toEqual({ ok: false, reason: "denied", comment: "Not now" });

    // What came of one that nobody asked after is handed out once, as what it is.
    expect(await again()).toMatchObject({ reason: "waiting" });
    expect(await yes()).toBe("approved");
    await expect.poll(() => done.length).toBe(2);
    await wait(200);
    const late = await again();
    expect(late).toMatchObject({ ok: true });
    expect(late.earlier).toContain("If you want it done again, send it once more.");
    expect(done).toHaveLength(2);
    const last = again();
    await expect.poll(() => inbox().length).toBe(1);
    await yes();
    expect((await last).earlier).toBeUndefined();
    expect(done).toHaveLength(3);
  } finally {
    await c.close();
    h.close();
  }
}, 30_000);

test("the owner is asked once, also when the same call comes again before Hub has answered (B147, H16)", async () => {
  const { h, done, inbox, yes } = await asking();
  const c = connection([...h.args, "--answer-within", "20"]);
  try {
    await c.start();
    const [first, second] = [0, 1].map(() => c.call("desktop", backup, "one"));
    // The same words from another conversation are another request, which waits for its turn.
    const other = c.call("desktop", backup, "two");
    await expect.poll(() => inbox().length).toBe(1);
    await wait(500);
    expect(inbox()).toHaveLength(1);
    await yes();
    expect((await first).earlier).toBeUndefined();
    expect((await second).earlier).toContain("Hub did nothing anew");
    await expect.poll(() => inbox().length).toBe(1);
    await yes();
    expect((await other).earlier).toBeUndefined();
    expect(done).toHaveLength(2);
  } finally {
    await c.close();
    h.close();
  }
}, 30_000);

test("requests that wait for the owner leave every other agent its way to Hub (B147, H16)", async () => {
  const { h, inbox } = await asking();
  // As Claude Code and Codex have it: one call after the other, however many are sent at once.
  const plain = connection(h.args);
  await plain.start();
  for (let i = 0; i < 20; i++) void plain.call("desktop", backup);
  await expect.poll(() => inbox().length).toBe(1);
  await wait(3000);
  expect(inbox()).toHaveLength(1);

  // With a limit for answers one connection leaves four open, and refuses the next in words.
  const some = Array.from({ length: 5 }, () => connection([...h.args, "--answer-within", "1"]));
  const refusals: { reason?: string; why?: string }[] = [];
  for (const c of some) {
    await c.start();
    const replies = Array.from({ length: 6 }, (_, i) => c.call("desktop", backup, `talk-${i}`));
    // It reads after them, and is answered.
    expect(await c.call("projects", {})).toMatchObject({ ok: true });
    const said = await Promise.all(replies);
    expect(said.slice(4).map((r) => r.reason)).toEqual(["busy", "busy"]);
    refusals.push(...said.filter((r) => r.reason === "busy"));
  }
  for (const { why } of refusals) expect(why).toContain("already wait for the owner");
  // Hub itself takes 12 at once from one access, so that some of its 16 connections stay free.
  expect(inbox()).toHaveLength(12);
  expect(refusals).toHaveLength(5 * 2 + (1 + 5 * 4 - 12));
  const late = connection(h.args);
  await late.start();
  expect(await late.call("projects", {})).toMatchObject({ ok: true });
  expect(await late.call("desktop", { method: "preferences" })).not.toMatchObject({
    reason: "busy",
  });
  for (const c of [plain, late, ...some]) c.child.kill("SIGKILL");
  h.close();
}, 40_000);

test("what an agent suggests to publish waits for the owner like any other request (PH-189)", async () => {
  const h = await hub(async (caller, method) => {
    if (method !== "publish") throw Error("unexpected");
    return (await ask(h.sessions.gate, caller, "Publish it?", "", async () => true)) || null;
  });
  const inbox = () => h.sessions.gate.list();
  const projectId = h.project.id;
  const input = (n: number) => ({
    ...{ method: "publish" },
    input: {
      projectId,
      suggest: { kind: "folder", path: "C:\\made-up\\dist", name: `synth-${n}` },
    },
  });
  const some = Array.from({ length: 4 }, () => connection([...h.args, "--answer-within", "1"]));
  const [c] = some as [ReturnType<typeof connection>];
  try {
    await c.start();
    expect(await c.call("desktop", input(0))).toMatchObject({ reason: "waiting" });
    expect(await c.call("projects", {})).toMatchObject({ ok: true });
    const again = c.call("desktop", input(0));
    await expect.poll(() => inbox().length).toBe(1);
    expect(await h.sessions.gate.approve(inbox()[0]?.id ?? "")).toBe("approved");
    expect(await again).toMatchObject({ ok: true, earlier: expect.any(String) });

    // However many wait, some of Hub's connections stay free.
    const said: { reason?: string }[] = [];
    for (const one of some) {
      if (one !== c) await one.start();
      said.push(
        ...(await Promise.all([1, 2, 3, 4].map((n) => one.call("desktop", input(n), `talk-${n}`)))),
      );
    }
    expect(said.filter((r) => r.reason === "busy")).toHaveLength(4);
    expect(inbox()).toHaveLength(12);
    expect(await c.call("projects", {})).toMatchObject({ ok: true });
  } finally {
    for (const one of some) one.child.kill("SIGKILL");
    h.close();
  }
}, 40_000);

test("once the host has gone, a request that still waits keeps no program running (B147)", async () => {
  const { h, inbox } = await asking();
  const c = connection([...h.args, "--answer-within", "1"]);
  await c.start();
  expect(await c.call("desktop", backup)).toMatchObject({ reason: "waiting" });
  expect(inbox()).toHaveLength(1);
  await c.close();
  expect(c.child.exitCode).toBe(0);
  h.close();
}, 20_000);

test.each([
  ["as Claude Code and Codex have it", []],
  ["with a limit for answers", ["--answer-within", "150"]],
])(
  "a write that takes long is not overtaken by the next, %s (B147, W07)",
  async (_name, more) => {
    const image = { folder: "PS", name: "PS-1-after.png", digest: "a".repeat(64) };
    const slowly: ConstructorParameters<typeof Sessions>[5] = {
      place: async () => ({ folder: "/x" }),
      naming: async (_naming, authorize, run) => {
        await wait(2500);
        authorize();
        return run({ images: [image] });
      },
    };
    const h = await hub(undefined, slowly);
    const c = connection([...h.args, ...more], { PROJECT_HUB_SESSION: "worker" });
    const at = (args: object) => ({
      ...{ projectId: h.project.id, requestId: crypto.randomUUID() },
      expectedRevision: h.db.get(h.project.id)?.revision,
      ...args,
    });
    try {
      await c.start();
      const own = { title: "Filter", scope: "Sweeps", acceptance: "It does", dependencies: [] };
      const { key: id } = await c.call("issue", at(own));
      acceptAll(h.db, h.project.id);
      expect(await c.call("claim", at({ id }))).toMatchObject({ ok: true });
      const words = { note: "Ready", evidence: "8c1941c", verification: "Pass", remaining: "None" };
      const order: string[] = [];
      const send = (name: string, args: object) =>
        c.call(name, at(args)).then((reply) => {
          order.push(name);
          return reply;
        });
      const review = send("review", { id, ...words, images: [{ name: image.name }] });
      const release = send("release", { id });
      // Released first, the claim would be gone, and Hub would refuse the review.
      expect(await review).toMatchObject({ ok: true });
      await release;
      expect(order).toEqual(["review", "release"]);
    } finally {
      await c.close();
      h.close();
    }
  },
  30_000,
);
