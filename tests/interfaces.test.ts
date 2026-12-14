import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { expect, test } from "vitest";
import { dispatch } from "../packages/core/clients";
import { callOwner, openChannel } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";

test("list is scoped and a read grant cannot claim", async () => {
  const db = await openCatalog(":memory:");
  try {
    const p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Test", brief: "private" },
    });
    const grant = { client: "demo", projectId: p.id, write: false };
    const base = { schemaVersion: 1, requestId: crypto.randomUUID() };
    const reply = dispatch(db, grant, { ...base, operation: "list", payload: {} });
    expect(reply.ok).toBe(true);
    expect(JSON.stringify(reply)).not.toContain("private");
    expect(
      dispatch(db, grant, {
        ...base,
        operation: "claim",
        payload: { id: crypto.randomUUID(), expectedRevision: 1 },
      }),
    ).toMatchObject({ ok: false, reason: "forbidden" });
  } finally {
    db.close();
  }
});
test("CLI and MCP use the same project, grant, lease and retry rules", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-stdio-"));
  const file = join(dir, "client.cjs");
  const db = await openCatalog(":memory:");
  try {
    buildSync({
      entryPoints: ["apps/service/client.ts"],
      bundle: true,
      platform: "node",
      outfile: file,
    });
    for (const mode of ["cli", "mcp"]) {
      const p = db.save({
        version: 2,
        requestId: crypto.randomUUID(),
        expectedRevision: 0,
        fields: { title: mode, brief: "PRIVATE CONTEXT" },
      });
      const id = crypto.randomUUID();
      db.work(
        {
          projectId: p.id,
          requestId: id,
          expectedRevision: 1,
          action: {
            type: "create",
            fields: { kind: "Issue", title: "Check", description: "PRIVATE CONTEXT" },
          },
        },
        "owner",
      );
      let now = Date.now();
      const read = await openChannel(db, p.id, false);
      const write = await openChannel(db, p.id, true, () => now);
      async function run(secret: string, name: string, args: unknown) {
        const child = spawn(process.execPath, [file, mode === "cli" ? name : "mcp"], {
          env: { ...process.env, PROJECT_HUB_GRANT: secret },
        });
        const stdin =
          mode === "cli"
            ? [args]
            : [
                { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
                { method: "notifications/initialized" },
                { id: 2, method: "tools/list" },
                { id: 3, method: "tools/call", params: { name, arguments: args } },
              ].map((msg) => ({ jsonrpc: "2.0", ...msg }));
        let out = "",
          err = "";
        child.stdout.on("data", (data) => {
          out += data;
        });
        child.stderr.on("data", (data) => {
          err += data;
        });
        const exit = new Promise((resolve) => {
          child.on("close", resolve);
        });
        child.stdin.end(`${stdin.map((msg) => JSON.stringify(msg)).join("\n")}\n`);
        const code = await exit;
        expect(err).toBe("");
        expect(out).not.toContain(secret);
        expect(out).not.toContain("PRIVATE CONTEXT");
        if (mode === "cli") {
          const result = JSON.parse(out);
          expect(code).toBe(
            result.ok
              ? 0
              : result.reason === "forbidden"
                ? 3
                : result.reason === "unavailable"
                  ? 4
                  : 5,
          );
          return result;
        }
        expect(code).toBe(0);
        const rows = out
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        expect(rows[1].result.tools).toHaveLength(9);
        return JSON.parse(rows[2].result.content[0].text);
      }
      try {
        expect(await run(read.secret, "list", {})).toMatchObject({
          ok: true,
          title: mode,
          items: [{ id }],
        });
        expect(await run(read.secret, "standard", {})).toMatchObject({
          standard: expect.stringContaining("Only the owner marks Done"),
        });
        const claim = { id, requestId: crypto.randomUUID(), expectedRevision: 2 };
        expect(await run(read.secret, "claim", claim)).toMatchObject({ reason: "forbidden" });
        expect(await run(write.secret, "claim", claim)).toMatchObject({ revision: 3 });
        expect(await run(write.secret, "claim", claim)).toMatchObject({ revision: 3 });
        expect(
          await run(write.secret, "handoff", {
            id,
            requestId: crypto.randomUUID(),
            expectedRevision: 3,
            kind: "Human",
            recipient: "Sam",
            note: "Ready",
          }),
        ).toMatchObject({ revision: 4 });
        expect(db.get(p.id)?.history.at(-1)?.work).toMatchObject({
          type: "handoff",
          item: { lease: null, worker: { name: "Sam" } },
        });
        now += 3600000;
        expect(await run(write.secret, "list", {})).toMatchObject({ reason: "unavailable" });
      } finally {
        read.close();
        write.close();
      }
      expect(await callOwner(read.secret, {})).toMatchObject({ reason: "unavailable" });
    }
  } finally {
    db.close();
    rmSync(dir, { force: true, recursive: true });
  }
}, 30000);

test("harness issue standard requires scope, acceptance, claim and review evidence", async () => {
  const db = await openCatalog(":memory:");
  try {
    const project = db.save({
      version: 2,
      expectedRevision: 0,
      requestId: crypto.randomUUID(),
      fields: { title: "Test" },
    });
    const grant = { projectId: project.id, client: "fixture", write: true };
    const call = (
      operation: string,
      payload: unknown,
      write = true,
      requestId = crypto.randomUUID(),
    ) => dispatch(db, { ...grant, write }, { operation, schemaVersion: 1, requestId, payload });
    const issue = {
      expectedRevision: 1,
      title: "Measure panel",
      scope: "Check dimensions",
      acceptance: "Report width and height",
      dependencies: [],
    };
    expect(call("issue", issue, false)).toMatchObject({ reason: "forbidden" });
    expect(call("issue", { ...issue, acceptance: " " })).toMatchObject({ reason: "invalid" });
    const id = crypto.randomUUID();
    expect(call("issue", issue, true, id)).toMatchObject({ id, revision: 2 });
    expect(call("issue", issue, true, id)).toMatchObject({ id, revision: 2 });
    expect(call("inspect", { id }, false)).toMatchObject({ reason: "forbidden" });
    expect(call("inspect", { id })).toMatchObject({
      description: expect.stringContaining(issue.acceptance),
    });
    expect(call("claim", { id, expectedRevision: 2 })).toMatchObject({ revision: 3 });
    expect(call("review", { id, expectedRevision: 3, note: "done" })).toMatchObject({
      reason: "invalid",
    });
    expect(
      call("review", {
        id,
        expectedRevision: 3,
        note: "Measured",
        evidence: "Report 42",
        verification: "Both values checked",
        remaining: "None",
      }),
    ).toMatchObject({ revision: 4 });
    expect(db.get(project.id)?.history.at(-1)?.work).toMatchObject({
      item: { stage: "Review" },
      note: expect.stringContaining("Report 42"),
    });
  } finally {
    db.close();
  }
});
