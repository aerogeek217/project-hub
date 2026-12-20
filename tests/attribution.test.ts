import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { agentName, Sessions } from "../apps/desktop/agents";
import { event } from "../packages/contracts";
import { dispatch } from "../packages/core/clients";
import { author } from "../packages/core/index";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup } from "../packages/sqlite/recovery";

/* Synthetic projects in temporary catalogs only (B47). */
const temp = () => mkdtempSync(join(tmpdir(), "hub-attribution-"));
const base = { revision: 1, at: "2026-01-01T00:00:00.000Z", before: null, after: { title: "A" } };

test("history names the agent, and only agent entries carry a name (B47)", () => {
  expect(event.safeParse({ ...base, actor: "Agent", agent: "Claude" }).success).toBe(true);
  expect(event.safeParse({ ...base, actor: "Agent" }).success).toBe(false);
  expect(event.safeParse({ ...base, actor: "Owner", agent: "Claude" }).success).toBe(false);
  expect(event.safeParse({ ...base, actor: "Agent", agent: "Cl\u202eaude" }).success).toBe(false);
  expect(event.safeParse({ ...base, actor: "Owner" }).success).toBe(true);
  expect(author({ actor: "Agent", agent: "Claude" })).toBe("Claude (agent)");
  expect(author({ actor: "Owner" })).toBe("Owner");
  expect(agentName({ authorize() {} })).toBeUndefined();
  expect(agentName({ authorize() {}, client: "c1", name: "Claude" })).toBe("Claude");
});

test("agent writes through tools and the desktop record the agent; the owner's stay Owner (B47)", async () => {
  const dir = temp();
  const db = await openCatalog(join(dir, "catalog.sqlite"));
  try {
    let p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Pocket Synth" },
    });
    expect(p.history.at(-1)).toMatchObject({ actor: "Owner" });
    expect(p.history.at(-1)).not.toHaveProperty("agent");
    const grant = { client: "c1", projectId: p.id, write: true, name: "Claude" };
    const reply = dispatch(db, grant, {
      schemaVersion: 1,
      requestId: crypto.randomUUID(),
      operation: "issue",
      payload: {
        expectedRevision: p.revision,
        title: "Filter",
        scope: "Cutoff",
        acceptance: "Sweeps",
        dependencies: [],
      },
    });
    expect(reply).toMatchObject({ ok: true });
    p = db.get(p.id) ?? p;
    expect(p.history.at(-1)).toMatchObject({ actor: "Agent", agent: "Claude" });
    p = db.save(
      {
        version: 2,
        id: p.id,
        requestId: crypto.randomUUID(),
        expectedRevision: p.revision,
        fields: { title: "Pocket Synth", brief: "Short status" },
      },
      undefined,
      "Codex",
    );
    expect(p.history.at(-1)).toMatchObject({ actor: "Agent", agent: "Codex" });
    p = db.work(
      {
        projectId: p.id,
        requestId: crypto.randomUUID(),
        expectedRevision: p.revision,
        action: { type: "create", fields: { kind: "Issue", title: "Owner issue" } },
      },
      "desktop-owner",
    );
    expect(p.history.at(-1)).toMatchObject({ actor: "Owner" });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("desktop write replies carry a summary, not the project's history (B47)", async () => {
  const dir = temp();
  const db = await openCatalog(join(dir, "catalog.sqlite"));
  const first = db.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Pocket Synth", brief: "x".repeat(4000) },
  });
  const sessions = new Sessions(db, async (ctx, method, input) => {
    if (method !== "work") throw Error("unexpected");
    // Like the desktop handler: the caller's name is the actor.
    return {
      ok: true,
      project: db.work(input, ctx.client ?? "desktop-owner", agentName(ctx)),
    };
  });
  try {
    const agent = await sessions.open({ type: "session", name: "Claude" });
    const requestId = crypto.randomUUID();
    const reply = (await callOwner(agent.secret, {
      schemaVersion: 1,
      requestId: crypto.randomUUID(),
      operation: "desktop",
      payload: {
        method: "work",
        input: {
          projectId: first.id,
          requestId,
          expectedRevision: first.revision,
          action: { type: "create", fields: { kind: "Issue", title: "Filter" } },
        },
      },
    })) as { ok: boolean; result: Record<string, unknown> };
    expect(reply.ok).toBe(true);
    const { project, item } = reply.result as {
      project: Record<string, unknown>;
      item: Record<string, unknown>;
    };
    expect(project).toEqual({
      id: first.id,
      title: "Pocket Synth",
      key: first.key,
      revision: first.revision + 1,
    });
    expect(item).toMatchObject({ id: requestId, key: `${first.key}-1`, title: "Filter" });
    expect(JSON.stringify(reply).length).toBeLessThan(1000);
    expect(db.get(first.id)?.history.at(-1)).toMatchObject({ actor: "Agent", agent: "Claude" });
  } finally {
    sessions.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([16, 17])("schema 18 backs up schema %i for rollback (B47, B55)", async (from) => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  try {
    const db = await openCatalog(path);
    db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "A" },
    });
    db.close();
    const old = new DatabaseSync(path);
    old.exec(`PRAGMA user_version=${from}`);
    old.close();
    (await openCatalog(path)).close();
    const check = new DatabaseSync(path);
    expect(check.prepare("PRAGMA user_version").get()?.user_version).toBe(18);
    check.close();
    const [backup] = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
    const restored = join(dir, "restored");
    restoreBackup(join(`${path}.backups`, backup as string), restored);
    const previous = new DatabaseSync(join(restored, "catalog.sqlite"));
    expect(previous.prepare("PRAGMA user_version").get()?.user_version).toBe(from);
    previous.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
