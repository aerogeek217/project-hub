import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { expect, test } from "vitest";
import { inputs, Sessions } from "../apps/desktop/agents";
import { dispatch } from "../packages/core/clients";
import { dispatchAction } from "../packages/core/control";
import { callOwner } from "../packages/platform/channel";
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
      const sessions = new Sessions(
        db,
        (_ctx, method, input) => {
          if (method === "usage") return 0;
          if (method === "save") return { ok: true, project: db.save(input) };
          throw Error("unexpected");
        },
        () => now,
      );
      const read = await sessions.open({
        type: "grant",
        name: "List",
        projectId: p.id,
        write: false,
      });
      const write = await sessions.open({
        type: "grant",
        name: "Issues",
        projectId: p.id,
        write: true,
      });
      const full = await sessions.open({ type: "session", name: mode });
      async function run(secret: string, name: string, args: unknown) {
        // Each call is a new process, so name one session for all of them (ADR 0043).
        const env: NodeJS.ProcessEnv = { ...process.env, PROJECT_HUB_GRANT: secret };
        delete env.CLAUDE_CODE_SESSION_ID;
        env.PROJECT_HUB_SESSION = `interfaces-${mode}`;
        const child = spawn(process.execPath, [file, mode === "cli" ? name : "mcp"], { env });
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
              : result.reason === "invalid"
                ? 2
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
        expect(rows[1].result.tools).toHaveLength(15);
        return JSON.parse(rows[2].result.content[0].text);
      }
      try {
        expect(await run(full.secret, "projects", {})).toMatchObject({ ok: true });
        expect(
          await run(full.secret, "desktop", {
            method: "save",
            input: {
              version: 2,
              requestId: crypto.randomUUID(),
              expectedRevision: 0,
              fields: { title: "Created via " + mode },
            },
          }),
        ).toMatchObject({ ok: true, result: { project: { title: "Created via " + mode } } });
        expect(await run(write.secret, "desktop", { method: "usage" })).toMatchObject({
          reason: "forbidden",
        });
        expect(await run(full.secret, "list", { projectId: p.id })).toMatchObject({
          ok: true,
          title: mode,
        });
        expect(await run(full.secret, "desktop", { method: "usage" })).toMatchObject({
          ok: true,
          result: 0,
        });
        expect(await run(full.secret, "schema", { method: "work" })).toMatchObject({
          ok: true,
          schema: { type: "object" },
        });
        expect(await run(read.secret, "list", {})).toMatchObject({
          ok: true,
          title: mode,
          items: [{ id }],
        });
        expect(await run(read.secret, "standard", {})).toMatchObject({
          standard: expect.stringContaining("Only the owner marks Done"),
        });
        // Dispatch (ADR 0033): the owner assigns the item to the write grant by name;
        // only that agent's queue lists it, and the queue is read-only.
        const item = db.get(p.id)?.history.at(-1)?.work;
        if (!item || !("item" in item)) throw Error("fixture");
        db.work(
          {
            projectId: p.id,
            requestId: crypto.randomUUID(),
            expectedRevision: 2,
            action: dispatchAction(item.item, "Issues"),
          },
          "owner",
        );
        expect(await run(write.secret, "queue", {})).toMatchObject({
          ok: true,
          items: [{ id, key: expect.stringMatching(/-1$/), revision: 3, stage: "To do" }],
        });
        expect(await run(read.secret, "queue", {})).toMatchObject({ ok: true, items: [] });
        expect(await run(full.secret, "queue", {})).toMatchObject({ ok: true, items: [] });
        expect(await run(write.secret, "queue", { projectId: "another" })).toMatchObject({
          reason: "forbidden",
        });
        expect(await run(write.secret, "queue", { extra: 1 })).toMatchObject({ reason: "invalid" });
        const claim = { id, requestId: crypto.randomUUID(), expectedRevision: 3 };
        expect(await run(read.secret, "claim", claim)).toMatchObject({ reason: "forbidden" });
        expect(await run(write.secret, "claim", claim)).toMatchObject({ revision: 4 });
        expect(await run(write.secret, "claim", claim)).toMatchObject({ revision: 4 });
        expect(await run(write.secret, "queue", {})).toMatchObject({
          items: [{ id, stage: "Doing", mine: true }],
        });
        expect(
          await run(write.secret, "handoff", {
            id,
            requestId: crypto.randomUUID(),
            expectedRevision: 4,
            kind: "Human",
            recipient: "Sam",
            note: "Ready",
          }),
        ).toMatchObject({ revision: 5 });
        expect(db.get(p.id)?.history.at(-1)?.work).toMatchObject({
          type: "handoff",
          item: { lease: null, worker: { name: "Sam" } },
        });
        now += 3600000;
        expect(await run(write.secret, "list", {})).toMatchObject({ reason: "unavailable" });
      } finally {
        sessions.close();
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

test("owner sessions outlive an hour, isolate grants and redact activity on revocation", async () => {
  const db = await openCatalog(":memory:");
  let now = Date.now();
  let resume = () => {};
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  let ran = false;
  const sessions = new Sessions(
    db,
    async (ctx, method, input) => {
      if (method === "save") return { ok: true, project: db.save(input) };
      if (method === "destinations") return { kind: "error", reason: "cancelled" };
      if (method === "work") return { ok: true, project: db.work(input, ctx.client ?? "") };
      if (method === "backup") {
        await wait;
        ctx.authorize();
        ran = true;
        return true;
      }
      throw Error("unexpected");
    },
    () => now,
  );
  try {
    const grant = await sessions.open({ type: "session", name: "Assistant" });
    const other = await sessions.open({ type: "session", name: "Reviewer" });
    const call = (operation: string, payload: unknown, secret = grant.secret) =>
      callOwner(secret, { operation, payload, schemaVersion: 1, requestId: crypto.randomUUID() });
    for (const method of Object.keys(inputs))
      expect(await call("schema", { method }), method).toMatchObject({ ok: true });
    const scopedProject = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Fixture" },
    });
    const scoped = await sessions.open({
      type: "grant",
      projectId: scopedProject.id,
      write: true,
      name: "Scoped",
    });
    expect(await call("projects", {}, scoped.secret)).toMatchObject({ reason: "forbidden" });
    expect(await call("desktop", { method: "backup" }, scoped.secret)).toMatchObject({
      reason: "forbidden",
    });
    expect(await call("list", { projectId: "another" }, scoped.secret)).toMatchObject({
      reason: "forbidden",
    });
    now += 3600001;
    expect(sessions.status().grants).toHaveLength(2);
    expect(await call("desktop", { method: "access" })).toMatchObject({ ok: false });
    expect(
      await call("desktop", {
        method: "save",
        input: {
          version: 2,
          requestId: crypto.randomUUID(),
          expectedRevision: 0,
          fields: { title: "New", brief: "HIDDEN TEXT" },
        },
      }),
    ).toMatchObject({ ok: true });
    expect(await call("projects", {}, other.secret)).toMatchObject({
      projects: expect.arrayContaining([expect.objectContaining({ title: "New" })]),
    });
    expect(await call("project", { projectId: scopedProject.id })).toMatchObject({
      project: { title: "Fixture" },
    });
    expect(await call("list", { projectId: scopedProject.id })).toMatchObject({ title: "Fixture" });
    const projectId = scopedProject.id;
    const issue = crypto.randomUUID();
    expect(
      await call("desktop", {
        method: "work",
        input: {
          projectId,
          requestId: issue,
          expectedRevision: 1,
          action: { type: "create", fields: { kind: "Issue", title: "Match client" } },
        },
      }),
    ).toMatchObject({ ok: true });
    expect(await call("claim", { projectId, id: issue, expectedRevision: 2 })).toMatchObject({
      revision: 3,
    });
    const progress = {
      method: "work",
      input: {
        projectId,
        requestId: crypto.randomUUID(),
        expectedRevision: 3,
        action: { type: "progress", id: issue, note: "HIDDEN TEXT" },
      },
    };
    expect(await call("desktop", progress, other.secret)).toMatchObject({ ok: false });
    expect(await call("desktop", progress)).toMatchObject({ ok: true });
    expect(
      await call("desktop", {
        method: "destinations",
        input: {
          action: "move",
          projectId,
          expectedRevision: 4,
          id: crypto.randomUUID(),
          locationId: crypto.randomUUID(),
        },
      }),
    ).toMatchObject({ reason: "cancelled" });
    expect(sessions.status().events[0]).toMatchObject({
      status: "Cancelled",
      action: "destinations · move",
    });
    const pending = call("desktop", { method: "backup" });
    await expect.poll(() => sessions.status().events[0]?.status).toBe("Running");
    const status = JSON.stringify(sessions.status());
    expect(status).not.toContain("HIDDEN TEXT");
    expect(status).not.toContain(grant.secret);
    sessions.close(grant.id);
    resume();
    expect(await pending).toMatchObject({ ok: false });
    expect(ran).toBe(false);
    expect(await call("projects", {})).toMatchObject({ reason: "unavailable" });
    expect(await call("projects", {}, other.secret)).toMatchObject({ ok: true });
    sessions.close();
    expect(await call("projects", {}, other.secret)).toMatchObject({ reason: "unavailable" });
  } finally {
    resume();
    sessions.close();
    db.close();
  }
});
