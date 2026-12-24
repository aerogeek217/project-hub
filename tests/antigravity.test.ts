import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ask, Sessions } from "../apps/desktop/agents";
import { access, tools } from "../packages/contracts/clients";
import { connectSetup, connectWhere, hostsFor, serverName } from "../packages/core/connect";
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

  expect(connectWhere("antigravity", "app")).toContain("~/.gemini/config/mcp_config.json");
  expect(connectWhere("antigravity", "app", true)).toContain(
    "%USERPROFILE%\\.gemini\\config\\mcp_config.json",
  );
  expect(connectWhere("antigravity", "folder")).toContain(".agents/mcp_config.json");
  expect(connectWhere("antigravity", "folder")).toContain("out of Git");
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
  expect(await c.call("projects", {})).toEqual({ ok: false, reason: "unavailable" });
  expect(c.child.exitCode).toBeNull();
  await c.close();
  expect(c.child.exitCode).toBe(0);
});

/** A catalog with one project, and full access for one app. */
async function hub(
  invoke: ConstructorParameters<typeof Sessions>[1] = () => {
    throw Error("unexpected");
  },
) {
  const db = await openCatalog(":memory:");
  const project = db.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Pocket Synth", key: "PS", brief: "" },
  });
  const sessions = new Sessions(db, invoke);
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

test("a call that waits for the owner is answered in time, asks once and holds up no other (B147)", async () => {
  let asked = 0;
  const h = await hub(async (caller, method) => {
    if (method !== "backup") throw Error("unexpected");
    asked++;
    return (await ask(h.sessions.gate, caller, "Save a backup?", "", async () => true)) || null;
  });
  const c = connection([...h.args, "--answer-within", "3"]);
  try {
    await c.start();
    const from = "ec33ebf9-0cba-4100-8142-c61503f6c587";
    const started = Date.now();
    const slow = c.call("desktop", { method: "backup" }, from);
    // One after it is answered before it, though it came later.
    expect(await c.call("projects", {}, from)).toMatchObject({ ok: true });
    expect(await c.send("ping")).toMatchObject({ result: {} });
    expect(Date.now() - started).toBeLessThan(2900);
    const waits = await slow;
    expect(Date.now() - started).toBeLessThan(6000);
    expect(waits).toMatchObject({ ok: false, reason: "waiting" });
    expect(waits.why).toContain("exactly the same call");
    // Sent again, with another name for the call, it waits for the same question.
    const again = c.call("desktop", { requestId: crypto.randomUUID(), method: "backup" }, from);
    const [request] = h.sessions.gate.list();
    expect(await h.sessions.gate.approve(request?.id ?? "")).toBe("approved");
    expect(await again).toMatchObject({ ok: true });
    expect(asked).toBe(1);
    // It has its answer. The next one is a new question.
    const next = c.call("desktop", { method: "backup" }, from);
    await expect.poll(() => h.sessions.gate.list().length).toBe(1);
    h.sessions.gate.deny(h.sessions.gate.list()[0]?.id ?? "", "Not now");
    expect(await next).toEqual({ ok: false, reason: "denied", comment: "Not now" });
    expect(asked).toBe(2);
  } finally {
    await c.close();
    h.close();
  }
}, 30_000);
