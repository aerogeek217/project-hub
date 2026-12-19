import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { afterEach, expect, test } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { rememberedApps } from "../apps/desktop/remembered";
import { connectSetup, grantFileName } from "../packages/core/connect";
import { agentGuide } from "../packages/core/guide";
import { openCatalog } from "../packages/sqlite";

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
    const sessions = () =>
      new Sessions(db, () => {
        throw Error("unexpected");
      });
    const r = apps.add("Claude");
    const kept = apps.kept(r);
    async function call(name: string, args: Record<string, unknown>) {
      const child = spawn(process.execPath, [file, "mcp", "--grant-file", kept.grantFile], {
        env: { ...process.env, PROJECT_HUB_GRANT: "" },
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
      // Every connection starts with the workflow guide (ADR 0039).
      expect(lines.find((m) => m.id === 1)?.result.instructions).toBe(agentGuide);
      const reply = lines.find((m) => m.id === 2);
      return JSON.parse(reply.result.content[0].text);
    }

    // Before Hub opens the grant, calls report Hub as unavailable.
    expect(await call("projects", {})).toEqual({ ok: false, reason: "unavailable" });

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
    const claimed = await call("claim", {
      projectId: p.id,
      id: "PS-1",
      expectedRevision: 2,
      requestId: crypto.randomUUID(),
    });
    expect(claimed).toMatchObject({ ok: true });
    first.close();
    expect(await call("projects", {})).toEqual({ ok: false, reason: "unavailable" });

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
    expect(await call("projects", {})).toEqual({ ok: false, reason: "unavailable" });
    second.close();
  } finally {
    db.close();
  }
});
