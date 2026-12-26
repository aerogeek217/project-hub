import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { agentName, Sessions } from "../apps/desktop/agents";
import { event } from "../packages/contracts";
import { dispatch } from "../packages/core/clients";
import { author } from "../packages/core/index";
import { workspace } from "../packages/core/work";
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

test.each([18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33])(
  "the current schema backs up %i for rollback",
  async (from) => {
    const dir = temp();
    const path = join(dir, "catalog.sqlite");
    try {
      const db = await openCatalog(path);
      const p = db.save({
        version: 2,
        requestId: crypto.randomUUID(),
        expectedRevision: 0,
        fields: { title: "A" },
      });
      const write = (action: object, requestId = crypto.randomUUID()) =>
        db.work(
          { projectId: p.id, requestId, expectedRevision: db.get(p.id)?.revision, action },
          "desktop",
        );
      const issue = (title: string, more: object = {}) => {
        const id = crypto.randomUUID();
        write({ type: "create", fields: { kind: "Issue", title, ...more } }, id);
        return id;
      };
      const worker = { kind: "Human", name: "Owner" };
      // B72: the scope rule and declared resources, released by hand in Review.
      write({ type: "scope", required: false });
      const built = issue("Garage selection", { resources: ["src/garage"] });
      // B73 and B74: a review in one write with the candidate it delivers.
      write({ type: "claim", id: built, worker, note: "dev/garage" });
      write({ type: "review", id: built, note: "Ready", candidate: "8c1941c", release: true });
      write({ type: "unreserve", id: built });
      // B70: a retest of that candidate, and a hold.
      issue("Retest the garage", {
        dependencies: [built],
        retests: [{ dependency: built, candidate: "8c1941c" }],
      });
      write({ type: "hold", id: issue("Wiring"), reason: "Waiting for parts" });
      // B73: sent back, then closed.
      const sent = issue("Battery");
      write({ type: "claim", id: sent, worker });
      write({ type: "review", id: sent, note: "Ready", release: true });
      write({ type: "return", id: sent, note: "Add a test" });
      write({ type: "claim", id: sent, worker });
      write({ type: "review", id: sent, note: "Added", release: true });
      write({ type: "close", id: sent, note: "Merged" });
      const original = db.get(p.id);
      db.close();
      if (!original) throw Error("Missing project");
      expect(
        [...workspace(original).items.values()].map((i) => [
          i.title,
          i.stage,
          i.hold ?? i.candidate ?? i.retests[0]?.candidate ?? null,
          i.resources ?? null,
          i.unreserved ?? false,
        ]),
      ).toEqual([
        ["Garage selection", "Review", "8c1941c", ["src/garage"], true],
        ["Retest the garage", "To do", "8c1941c", null, false],
        ["Wiring", "To do", "Waiting for parts", null, false],
        ["Battery", "Done", null, null, false],
      ]);
      expect(original.history.flatMap((e) => (e.work ? [e.work.type] : []))).toEqual(
        expect.arrayContaining(["scope", "unreserve", "hold", "return", "close"]),
      );
      const old = new DatabaseSync(path);
      old.exec(`PRAGMA user_version=${from}`);
      old.close();
      (await openCatalog(path)).close();
      const check = new DatabaseSync(path);
      expect(check.prepare("PRAGMA user_version").get()?.user_version).toBe(44);
      check.close();
      const [backup] = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
      const restored = join(dir, "restored");
      restoreBackup(join(`${path}.backups`, backup as string), restored);
      const previous = new DatabaseSync(join(restored, "catalog.sqlite"));
      expect(previous.prepare("PRAGMA user_version").get()?.user_version).toBe(from);
      previous.close();
      // The restored catalog opens again, with every B70–B74 record as it was.
      const reopened = await openCatalog(join(restored, "catalog.sqlite"));
      try {
        expect(reopened.get(p.id)).toEqual(original);
      } finally {
        reopened.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
