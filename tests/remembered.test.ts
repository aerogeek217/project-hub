import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { afterEach, expect, test } from "vitest";
import { AgentRules } from "../apps/desktop/agentRules";
import { Sessions } from "../apps/desktop/agents";
import { rememberedApps } from "../apps/desktop/remembered";
import { rulesHere } from "../apps/desktop/rules";
import { connectSetup, grantFileName } from "../packages/core/connect";
import { agentGuide } from "../packages/core/guide";
import { closedAtConnect, instructionsWith } from "../packages/core/rulesText";
import { openCatalog } from "../packages/sqlite";
import { acceptAll } from "./fixtures/requirements";

/* Synthetic catalog, temporary profile and a locally built client only (ADR 0038). */
const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
function temp() {
  const r = mkdtempSync(join(tmpdir(), "hub-remembered-"));
  roots.push(r);
  return r;
}
const posix = process.platform !== "win32";

test("setup for each app names Hub's runtime and the grant file, never the grant (B44)", () => {
  const o = {
    runtime: "/Applications/Project Hub.app/Contents/MacOS/Project Hub",
    script: "/Applications/Project Hub.app/Contents/Resources/client.cjs",
    grantFile: "/Users/owner/Library/Application Support/Project Hub/agents/claude-0123abcd.grant",
  };
  const claude = JSON.parse(connectSetup("claude", o));
  expect(claude).toEqual({
    mcpServers: {
      "project-hub": {
        command: o.runtime,
        args: [o.script, "mcp", "--grant-file", o.grantFile],
        env: { ELECTRON_RUN_AS_NODE: "1" },
      },
    },
  });
  expect(connectSetup("codex", o)).toBe(
    [
      "[mcp_servers.project-hub]",
      `command = "${o.runtime}"`,
      `args = ["${o.script}", "mcp", "--grant-file", "${o.grantFile}"]`,
      'env = { ELECTRON_RUN_AS_NODE = "1" }',
    ].join("\n"),
  );
  // Windows paths keep their backslashes escaped, as TOML basic strings need.
  expect(connectSetup("codex", { ...o, runtime: "C:\\Hub\\Project Hub.exe" })).toContain(
    'command = "C:\\\\Hub\\\\Project Hub.exe"',
  );
  expect(connectSetup("claude-code", { ...o, grantFile: "/tmp/it's.grant" })).toBe(
    `claude mcp add --transport stdio --scope user project-hub --env ELECTRON_RUN_AS_NODE=1 -- '${o.runtime}' '${o.script}' 'mcp' '--grant-file' '/tmp/it'\\''s.grant'`,
  );
  expect(grantFileName("Claude Desktop ✨", "0123abcd-0000-4000-8000-000000000000")).toBe(
    "claude-desktop-0123abcd.grant",
  );
  expect(grantFileName("../..", "0123abcd-0000-4000-8000-000000000000")).toBe(
    "agent-0123abcd.grant",
  );
});

test("remembered apps keep private grant files until forgotten (B44)", () => {
  const profile = temp();
  const apps = rememberedApps(profile, () => 1000);
  expect(apps.list()).toEqual([]);
  const claude = apps.add("Claude");
  const codex = apps.add("Codex");
  expect(() => apps.add("claude")).toThrow("different agent name");
  const kept = apps.kept(claude);
  expect(readFileSync(kept.grantFile, "utf8")).toBe(`${claude.secret}\n`);
  expect(kept.grantFile.startsWith(join(profile, "agents"))).toBe(true);
  if (posix) {
    expect(statSync(apps.dir).mode & 0o777).toBe(0o700);
    expect(statSync(kept.grantFile).mode & 0o777).toBe(0o600);
    expect(statSync(join(apps.dir, "remembered-v1.json")).mode & 0o777).toBe(0o600);
  }
  // A start writes a removed grant file again.
  rmSync(kept.grantFile);
  expect(apps.restore().map((r) => r.name)).toEqual(["Claude", "Codex"]);
  expect(readFileSync(kept.grantFile, "utf8").trim()).toBe(claude.secret);
  // Forgetting one leaves the other.
  expect(apps.forget([claude.id])).toEqual([claude.id]);
  expect(existsSync(kept.grantFile)).toBe(false);
  expect(apps.list().map((r) => r.name)).toEqual(["Codex"]);
  expect(apps.has(codex.id)).toBe(true);
  // Revoke all forgets every app.
  expect(apps.forget()).toEqual([codex.id]);
  expect(apps.list()).toEqual([]);
  // A damaged list reads as empty rather than failing Hub's start.
  writeFileSync(join(apps.dir, "remembered-v1.json"), "{not json");
  expect(apps.list()).toEqual([]);
});

test("a remembered app reconnects after a restart with the same setup, until revoked (B44)", async () => {
  const dir = temp();
  const file = join(dir, "client.cjs");
  buildSync({
    entryPoints: ["apps/service/client.ts"],
    bundle: true,
    platform: "node",
    outfile: file,
  });
  const db = await openCatalog(":memory:");
  const apps = rememberedApps(join(dir, "profile"));
  try {
    const p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Pocket Synth", key: "PS", brief: "" },
    });
    const rules = new AgentRules(rulesHere({ store: db, profile: dir }), db);
    const refuse = () => {
      throw Error("unexpected");
    };
    const none = undefined;
    const sessions = () => new Sessions(db, refuse, Date.now, none, none, none, none, none, rules);
    const r = apps.add("Claude");
    const kept = apps.kept(r);
    async function call(name: string, args: Record<string, unknown>) {
      // One harness session across client and Hub restarts (ADR 0043).
      const child = spawn(process.execPath, [file, "mcp", "--grant-file", kept.grantFile], {
        env: bare({ CLAUDE_CODE_SESSION_ID: "11111111-aaaa-4bbb-8ccc-0000000000aa" }),
      });
      let out = "";
      child.stdout.on("data", (d) => {
        out += d;
      });
      const exit = new Promise((resolve) => child.on("close", resolve));
      child.stdin.end(
        `${[
          { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
          { method: "notifications/initialized" },
          { id: 2, method: "tools/call", params: { name, arguments: args } },
        ]
          .map((m) => JSON.stringify({ jsonrpc: "2.0", ...m }))
          .join("\n")}\n`,
      );
      await exit;
      expect(out).not.toContain(r.secret);
      const lines = out
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l));
      const reply = JSON.parse(lines.find((m) => m.id === 2).result.content[0].text);
      // Every connection starts with the workflow guide (ADR 0039). When Hub doesn't answer, it says
      // first that the owner may have rules (B156).
      const closed = reply.reason === "unavailable";
      expect(lines.find((m) => m.id === 1)?.result.instructions).toBe(
        instructionsWith(closed ? closedAtConnect : undefined, agentGuide),
      );
      return reply;
    }

    // Before Hub opens the grant, calls report Hub as unavailable.
    expect(await call("projects", {})).toEqual({
      ...{ ok: false, reason: "unavailable" },
      why: expect.stringMatching(/^Hub didn't answer\./),
    });

    const first = sessions();
    expect((await first.open({ type: "session", name: r.name }, kept)).secret).toBe(r.secret);
    expect(first.status().grants[0]).toMatchObject({ id: r.id, grantFile: kept.grantFile });
    expect(await call("projects", {})).toMatchObject({
      ok: true,
      projects: [{ id: p.id, title: "Pocket Synth" }],
    });
    expect(await call("standard", {})).toMatchObject({ ok: true, standard: agentGuide });
    // The same ID holds a claim across the restart.
    const created = await call("issue", {
      projectId: p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: 1,
      title: "Filter sweep",
      scope: "Sweep the filter",
      acceptance: "It sweeps",
      dependencies: [],
    });
    expect(created).toMatchObject({ ok: true, key: "PS-1" });
    acceptAll(db, p.id);
    const claimed = await call("claim", {
      projectId: p.id,
      id: "PS-1",
      expectedRevision: 3,
      requestId: crypto.randomUUID(),
    });
    expect(claimed).toMatchObject({ ok: true });
    first.close();
    expect(await call("projects", {})).toEqual({
      ...{ ok: false, reason: "unavailable" },
      why: expect.stringMatching(/^Hub didn't answer\./),
    });

    // A crash can leave the socket file behind; the next start removes it.
    if (posix) {
      const hash = createHash("sha256").update(r.secret).digest("hex").slice(0, 40);
      const path = `/tmp/project-hub-${hash}.sock`;
      const holder = spawn(process.execPath, [
        "-e",
        `require("net").createServer().listen(${JSON.stringify(path)},()=>console.log("up"))`,
      ]);
      await new Promise((resolve) => holder.stdout.once("data", resolve));
      holder.kill("SIGKILL");
      await new Promise((resolve) => holder.on("close", resolve));
      expect(existsSync(path)).toBe(true);
    }
    const second = sessions();
    await second.open({ type: "session", name: r.name }, apps.kept(apps.restore()[0] ?? r));
    const progress = await call("progress", {
      projectId: p.id,
      id: "PS-1",
      expectedRevision: claimed.revision,
      note: "Still mine after the restart",
      requestId: crypto.randomUUID(),
    });
    expect(progress).toMatchObject({ ok: true });

    // Only full access is remembered, and a live endpoint is never taken over.
    await expect(
      sessions().open({ type: "grant", name: "x", projectId: p.id, write: true }, kept),
    ).rejects.toThrow("Only full access");
    await expect(sessions().open({ type: "session", name: "Twin" }, kept)).rejects.toThrow();

    // Revoking forgets the app: its file goes and its calls stop.
    second.close(r.id);
    apps.forget([r.id]);
    expect(existsSync(kept.grantFile)).toBe(false);
    expect(await call("projects", {})).toEqual({
      ...{ ok: false, reason: "unavailable" },
      why: expect.stringMatching(/^Hub didn't answer\./),
    });
    second.close();
  } finally {
    db.close();
  }
}, 30_000);

/** The environment without any session a developer's own harness would pass on. */
function bare(extra: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = { ...process.env, PROJECT_HUB_GRANT: "" };
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.PROJECT_HUB_SESSION;
  return { ...env, ...extra };
}
/** One long-lived MCP connection, as a harness session keeps it. */
function connection(file: string, grantFile: string, env = bare()) {
  const child = spawn(process.execPath, [file, "mcp", "--grant-file", grantFile], { env });
  const waiting = new Map<number, (message: { result: { content: { text: string }[] } }) => void>();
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
  const send = (method: string, params: unknown) =>
    new Promise<{ result: { content: { text: string }[] } }>((resolve) => {
      const id = next++;
      waiting.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  const ready = send("initialize", { protocolVersion: "2025-06-18" }).then(() =>
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
    ),
  );
  return {
    async call(name: string, args: Record<string, unknown>) {
      await ready;
      const reply = await send("tools/call", { name, arguments: args });
      return JSON.parse(reply.result.content[0]?.text ?? "{}");
    },
    close: () => {
      child.stdin.end();
      return new Promise((resolve) => child.on("close", resolve));
    },
  };
}
/** One CLI call: a new process for each command. */
async function command(file: string, grantFile: string, name: string, args: unknown, env = bare()) {
  const child = spawn(process.execPath, [file, name, "--grant-file", grantFile], { env });
  let out = "";
  child.stdout.on("data", (d) => {
    out += d;
  });
  const exit = new Promise((resolve) => child.on("close", resolve));
  child.stdin.end(`${JSON.stringify(args)}\n`);
  await exit;
  return JSON.parse(out);
}

test("two sessions on one remembered grant hold their own claims (B49)", async () => {
  const dir = temp();
  const file = join(dir, "client.cjs");
  buildSync({
    entryPoints: ["apps/service/client.ts"],
    bundle: true,
    platform: "node",
    outfile: file,
  });
  const db = await openCatalog(":memory:");
  const apps = rememberedApps(join(dir, "profile"));
  const sessions = new Sessions(db, () => {
    throw Error("unexpected");
  });
  try {
    const p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Pocket Synth", key: "PS", brief: "" },
    });
    const r = apps.add("Claude");
    const kept = apps.kept(r);
    await sessions.open({ type: "session", name: r.name }, kept);
    const one = connection(file, kept.grantFile);
    const two = connection(file, kept.grantFile);
    const revision = () => db.get(p.id)?.revision ?? 0;
    const at = (extra: Record<string, unknown>) => ({
      projectId: p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: revision(),
      ...extra,
    });
    /** An agent files it and the owner accepts it, so that agents can work on it. */
    const issue = async (title: string) => {
      const { key } = await one.call(
        "issue",
        at({ title, scope: "Sweep the filter", acceptance: "It sweeps", dependencies: [] }),
      );
      acceptAll(db, p.id);
      return key as string;
    };

    // Two harness sessions read one grant file. The first claims PS-1.
    const first = await issue("Filter sweep");
    expect(await one.call("claim", at({ id: first }))).toMatchObject({ ok: true });
    const held = revision();
    const row = async (c: typeof one) =>
      (await c.call("list", { projectId: p.id })).items.find(
        (i: { key: string }) => i.key === first,
      );
    expect(await row(one)).toMatchObject({ mine: true });
    expect(await row(two)).toMatchObject({ mine: false });

    // The second session cannot claim, renew, review, release or hand off the first's claim.
    for (const [name, extra] of [
      ["claim", {}],
      ["progress", { note: "Not mine" }],
      ["review", { note: "Not mine", evidence: "None", verification: "None", remaining: "All" }],
      ["release", {}],
      ["handoff", { kind: "Agent", recipient: "Someone", note: "Not mine" }],
    ] as const) {
      expect(await two.call(name, at({ id: first, ...extra }))).toMatchObject({
        ok: false,
        reason: "claimed",
      });
      expect(revision()).toBe(held);
    }
    expect(await one.call("progress", at({ id: first, note: "Still mine" }))).toMatchObject({
      ok: true,
    });

    // A harness session ID keeps a claim across client restarts; another ID is someone else.
    const second = await issue("Envelope");
    const s1 = bare({ CLAUDE_CODE_SESSION_ID: "11111111-aaaa-4bbb-8ccc-000000000001" });
    const s2 = bare({ CLAUDE_CODE_SESSION_ID: "11111111-aaaa-4bbb-8ccc-000000000002" });
    const once = async (env: NodeJS.ProcessEnv, name: string, extra: Record<string, unknown>) => {
      const c = connection(file, kept.grantFile, env);
      try {
        return await c.call(name, at({ id: second, ...extra }));
      } finally {
        await c.close();
      }
    };
    expect(await once(s1, "claim", {})).toMatchObject({ ok: true });
    expect(await once(s1, "progress", { note: "After a restart" })).toMatchObject({ ok: true });
    expect(await once(s2, "progress", { note: "Not mine" })).toMatchObject({ reason: "claimed" });
    // PROJECT_HUB_SESSION names the session explicitly, here the same one.
    const named = bare({ PROJECT_HUB_SESSION: "11111111-aaaa-4bbb-8ccc-000000000001" });
    expect(await once(named, "progress", { note: "Named" })).toMatchObject({ ok: true });

    // A one-shot CLI call with no session speaks for the grant, as before B49.
    const third = await issue("Chorus");
    const cli = (name: string, extra: Record<string, unknown>) =>
      command(file, kept.grantFile, name, at(extra));
    expect(await cli("claim", { id: third })).toMatchObject({ ok: true });
    expect(await cli("progress", { id: third, note: "Next call" })).toMatchObject({ ok: true });
    expect(await cli("progress", { id: first, note: "Not mine" })).toMatchObject({
      reason: "claimed",
    });
    expect(await two.call("progress", at({ id: third, note: "Not mine" }))).toMatchObject({
      reason: "claimed",
    });
    await Promise.all([one.close(), two.close()]);
  } finally {
    sessions.close();
    db.close();
  }
}, 30_000);
