import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { ask, Sessions } from "../apps/desktop/agents";
import { project } from "../packages/contracts";
import { release, toolsLevel } from "../packages/contracts/clients";
import { workCommand } from "../packages/contracts/work";
import { ownerRows } from "../packages/core/attention";
import { Gate, holdMs } from "../packages/core/inbox";
import { applyWork } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { noDefault } from "./fixtures/levels";

/* Synthetic requests and projects only; no native prompt, no real folders (B34). */
const hold = (gate: Gate, client = "c1", confirm = async () => true) =>
  gate.hold(
    {
      client,
      agent: "Builder",
      action: "manageLocation · relink",
      message: "Move folder?",
      detail: "D:\\Work",
    },
    confirm,
  );

test("the gate holds a request until approval through the native confirmation (B34)", async () => {
  const now = 1_000;
  const announced: string[] = [];
  const gate = new Gate(
    () => now,
    (r) => announced.push(r.agent),
  );
  let answer = false;
  let prompts = 0;
  const waiting = hold(gate, "c1", async () => {
    prompts++;
    return answer;
  });
  expect(announced).toEqual(["Builder"]);
  const [row] = gate.list();
  expect(row).toMatchObject({
    agent: "Builder",
    message: "Move folder?",
    expires: 1_000 + holdMs,
    confirming: false,
  });
  // Nothing prompts until the owner approves; a cancelled prompt puts the request back.
  expect(prompts).toBe(0);
  expect(await gate.approve(row?.id ?? "")).toBe("cancelled");
  expect(gate.list()).toHaveLength(1);
  answer = true;
  expect(await gate.approve(row?.id ?? "")).toBe("approved");
  expect(await waiting).toEqual({ decision: "approved", comment: undefined });
  expect(prompts).toBe(2);
  expect(gate.list()).toHaveLength(0);
  expect(await gate.approve(row?.id ?? "")).toBe("gone");
});

test("deny, expiry, revocation and exit each end a held request (B34)", async () => {
  let now = 0;
  const gate = new Gate(() => now);
  const denied = hold(gate);
  const id = gate.list()[0]?.id ?? "";
  expect(gate.deny(id, "  Not this folder  ")).toBe("denied");
  expect(await denied).toEqual({ decision: "denied", comment: "Not this folder" });
  expect(gate.deny(id)).toBe("gone");

  const expiring = hold(gate);
  now = holdMs - 1;
  expect(gate.list()).toHaveLength(1);
  now = holdMs + 1;
  expect(gate.list()).toHaveLength(0);
  expect((await expiring).decision).toBe("expired");

  const grant = gate.hold(
    { client: "c2", agent: "A", action: "x", message: "x", detail: "", until: now + 5 },
    async () => true,
  );
  expect(gate.list()[0]?.expires).toBe(now + 5);
  const mine = hold(gate, "c1");
  const other = hold(gate, "c3");
  gate.close("c1");
  expect((await mine).decision).toBe("expired");
  expect(gate.list().map((r) => r.agent)).toEqual(["A", "Builder"]);
  gate.close();
  expect((await grant).decision).toBe("expired");
  expect((await other).decision).toBe("expired");
  expect(gate.list()).toEqual([]);
});

test("an approval in progress cannot be denied or expire under the prompt (B34)", async () => {
  let now = 0;
  const gate = new Gate(() => now);
  let finish: (v: boolean) => void = () => {};
  const waiting = hold(
    gate,
    "c1",
    () =>
      new Promise<boolean>((r) => {
        finish = r;
      }),
  );
  const id = gate.list()[0]?.id ?? "";
  const approving = gate.approve(id);
  expect(gate.list()[0]?.confirming).toBe(true);
  expect(gate.deny(id)).toBe("gone");
  expect(await gate.approve(id)).toBe("gone");
  now = holdMs * 2;
  expect(gate.list()).toHaveLength(1);
  finish(true);
  expect(await approving).toBe("approved");
  expect((await waiting).decision).toBe("approved");
});

test("an agent's gated call waits for the owner and gets a reason; nothing pending is stored (B34)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-inbox-"));
  const db = await openCatalog(join(dir, "catalog.db"));
  let now = Date.now();
  let native = true;
  let moved = 0;
  const sessions = new Sessions(
    db,
    async (ctx, method) => {
      if (method !== "manageLocation") throw Error("unexpected");
      // Like the real one: confirm, then act only when confirmed.
      const ok = await ask(
        sessions.gate,
        ctx,
        "Link this folder?",
        "D:\\SECRET-PENDING-PATH",
        async () => native,
      );
      if (!ok) return { kind: "error", reason: "cancelled" };
      moved++;
      return { ok: true };
    },
    () => now,
  );
  try {
    const agent = await sessions.open({ type: "session", name: "Builder" });
    const call = () =>
      callOwner(agent.secret, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation: "desktop",
        payload: {
          method: "manageLocation",
          input: {
            action: "relink",
            projectId: crypto.randomUUID(),
            expectedRevision: 1,
            locationId: crypto.randomUUID(),
          },
        },
        // A current connector, so replies carry no outdated warning (B71).
        client: { version: release, tools: toolsLevel },
      });
    const pending = async () => {
      for (let i = 0; i < 100 && !sessions.gate.list().length; i++)
        await new Promise((r) => setTimeout(r, 10));
      return sessions.gate.list()[0];
    };

    // Approve: the native confirmation runs once and the action goes ahead.
    let reply = call();
    const first = await pending();
    expect(first).toMatchObject({
      agent: "Builder",
      action: "manageLocation · relink",
      message: "Link this folder?",
    });
    // While it waits, nothing pending reaches the catalog files.
    for (const file of readdirSync(dir))
      expect(readFileSync(join(dir, file)).includes("SECRET-PENDING-PATH"), file).toBe(false);
    expect(await sessions.gate.approve(first?.id ?? "")).toBe("approved");
    expect(await reply).toMatchObject({ ok: true });
    expect(moved).toBe(1);

    // Deny with a comment: the agent gets the reason and the comment, nothing acts.
    reply = call();
    expect(sessions.gate.deny((await pending())?.id ?? "", "Use the archive drive")).toBe("denied");
    expect(await reply).toEqual({ ok: false, reason: "denied", comment: "Use the archive drive" });

    // Expiry after ten minutes.
    reply = call();
    await pending();
    now += holdMs + 1;
    sessions.gate.list();
    expect(await reply).toEqual({
      ...{ ok: false, reason: "expired" },
      why: "The owner hasn't confirmed this, so nothing was done.",
    });

    // A cancelled native prompt keeps the request waiting for the owner.
    native = false;
    reply = call();
    const again = await pending();
    expect(await sessions.gate.approve(again?.id ?? "")).toBe("cancelled");
    expect(sessions.gate.list()).toHaveLength(1);

    // Revocation ends it at once, and the grant's connection closes as before.
    sessions.close(agent.id);
    expect(sessions.gate.list()).toEqual([]);
    expect(await reply).toEqual({ ok: false, reason: "unavailable" });
    expect(moved).toBe(1);
    expect(sessions.status().events.map((e) => e.status)).toEqual(
      expect.arrayContaining(["Completed", "Denied", "Expired"]),
    );
  } finally {
    sessions.close();
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reviews, handoffs and due revisits reach the inbox oldest first (B34)", () => {
  const at = (h: number) => new Date(2026, 2, 14, h).toISOString();

  const now = new Date(2026, 2, 14, 18);
  const make = (title: string, over: Record<string, unknown> = {}) => {
    const fields = { title, status: "Active", ...over };
    return project.parse({
      ...fields,
      id: crypto.randomUUID(),
      key: title.slice(0, 2).toUpperCase(),
      revision: 1,
      history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: at(8) }],
    });
  };
  const run = (
    p: ReturnType<typeof make>,
    action: unknown,
    client: string,
    minute: number,
    id = crypto.randomUUID(),
  ) =>
    applyWork(
      p,
      workCommand.parse({ projectId: p.id, requestId: id, expectedRevision: p.revision, action }),
      client,
      new Date(2026, 2, 14, 9, minute),
    );
  // A create's request ID becomes the item ID.
  const review = crypto.randomUUID();
  const hand = crypto.randomUUID();
  let synth = make("Synth");
  synth = run(
    synth,
    {
      type: "create",
      fields: { kind: "Issue", title: "Filter", reviewer: { kind: "Human", name: "Owner" } },
    },
    "o",
    0,
    review,
  );
  synth = run(
    synth,
    { type: "claim", id: review, worker: { kind: "Agent", name: "Builder" } },
    "agent",
    5,
  );
  synth = run(
    synth,
    { type: "review", id: review, note: "Ready: resonance fixed\nDetails follow" },
    "agent",
    10,
  );
  let lamp = make("Lamp", { revisitDate: "2026-03-14", nextAction: "Order bulbs" });
  lamp = run(lamp, { type: "create", fields: { kind: "Issue", title: "Wire" } }, "o", 0, hand);
  lamp = run(
    lamp,
    { type: "claim", id: hand, worker: { kind: "Agent", name: "Planner" } },
    "agent",
    1,
  );
  lamp = run(
    lamp,
    {
      type: "handoff",
      id: hand,
      worker: { kind: "Human", name: "Mika" },
      note: "Needs a soldering iron",
    },
    "agent",
    20,
  );
  const later = make("Later", { revisitDate: "2026-03-20" });
  const late = make("Late", { revisitDate: "2026-03-01" });
  const rows = ownerRows([synth, lamp, later, late], now);
  expect(rows.map((r) => [r.kind, r.project.title, r.key, r.requester, r.line])).toEqual([
    ["review", "Synth", "SY-1", "Builder", "Ready: resonance fixed"],
    ["handoff", "Lamp", "LA-1", "Planner", "Needs a soldering iron"],
    ["revisit", "Late", undefined, null, "Overdue"],
    ["revisit", "Lamp", undefined, null, "Order bulbs"],
  ]);
});

test("a review reaches the inbox when its reviewer names a person or nobody, not an agent (B58)", () => {
  const at = new Date(2026, 2, 14, 9);
  const fields = { title: "Synth", status: "Active", key: "SY" };
  let p = project.parse({
    ...fields,
    id: crypto.randomUUID(),
    revision: 1,
    history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: at.toISOString() }],
  });
  const reviewers = [null, { kind: "Agent", name: "Checker" }, { kind: "Human", name: "Alex" }];
  reviewers.forEach((reviewer, i) => {
    const id = crypto.randomUUID();
    const step = (
      action: unknown,
      client: string,
      minute: number,
      requestId = crypto.randomUUID(),
    ) => {
      p = applyWork(
        p,
        workCommand.parse({ projectId: p.id, requestId, expectedRevision: p.revision, action }),
        client,
        new Date(2026, 2, 14, 9, minute),
        client === "owner" ? undefined : "Builder",
        noDefault,
      );
    };
    step(
      { type: "create", fields: { kind: "Issue", title: `Check ${i}`, reviewer } },
      "owner",
      i,
      id,
    );
    step({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, "g1", 10 + i);
    step({ type: "review", id, note: `Ready ${i}` }, "g1", 20 + i);
  });
  const rows = ownerRows([p], new Date(2026, 2, 14, 18));
  // SY-2 waits on its agent reviewer, Checker, so it is not the owner's to review.
  expect(rows.map((r) => [r.kind, r.key, r.requester, r.line])).toEqual([
    ["verify", "SY-1", "Builder", "Ready 0"],
    ["verify", "SY-3", "Builder", "Ready 2"],
  ]);
});
