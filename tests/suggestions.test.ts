import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import type { WorkInput } from "../packages/contracts/work";
import { Conflict } from "../packages/core";
import { placed } from "../packages/core/backlog";
import { dispatch } from "../packages/core/clients";
import { readyToDispatch } from "../packages/core/control";
import { bucket, focus, nextUpOrder } from "../packages/core/focus";
import { gist, needsYou } from "../packages/core/now";
import { triageRows } from "../packages/core/triagePage";
import { WorkError, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup } from "../packages/sqlite/recovery";
import { goesBy } from "./fixtures/levels";

const rank = (id: string) => ["High", "Normal", "Low"].indexOf(id);
/** The titles of what waits in triage, as the window lists it. */
const waits = (p: Project) =>
  triageRows([p], { standard: goesBy(), there: undefined }).map((row) => row.title);
type Catalog = Awaited<ReturnType<typeof openCatalog>>;

async function withCatalog(run: (db: Catalog) => void) {
  const db = await openCatalog(":memory:");
  try {
    run(db);
  } finally {
    db.close();
  }
}
function setup(db: Catalog) {
  const p = db.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Pocket Synth" },
  });
  const grant = { client: "agent-1", projectId: p.id, write: true, name: "Builder" };
  const agent = (operation: string, payload: Record<string, unknown>, g = grant) =>
    dispatch(db, g, { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload });
  const owner = (action: WorkInput, client = "owner", requestId = crypto.randomUUID()) =>
    db.work(
      {
        projectId: p.id,
        requestId,
        expectedRevision: (db.get(p.id) as Project).revision,
        action,
      },
      client,
    );
  const current = () => db.get(p.id) as Project;
  const item = (title: string) =>
    [...workspace(current()).items.values()].find((i) => i.title === title) as NonNullable<
      ReturnType<ReturnType<typeof workspace>["items"]["get"]>
    >;
  return { p, grant, agent, owner, current, item };
}

test("agent ideas wait for the owner and never count as planned until accepted", async () => {
  await withCatalog((db) => {
    const { agent, owner, current, item, grant } = setup(db);
    const reply = agent("idea", {
      expectedRevision: current().revision,
      title: "Notch mode",
      note: "Users asked for it",
    });
    expect(reply).toMatchObject({ ok: true, key: "PS-1" });
    expect(
      agent("idea", { expectedRevision: 2, title: "x" }, { ...grant, write: false }),
    ).toMatchObject({ ok: false, reason: "forbidden" });
    const idea = item("Notch mode");
    expect(idea).toMatchObject({
      suggestion: "open",
      lane: "Later",
      stage: "To do",
      creator: { kind: "Agent", name: "Builder" },
      description: "Users asked for it",
    });
    owner({
      type: "edit",
      id: idea.id,
      fields: { kind: "Issue", title: "Notch mode", lane: "Next" },
    });
    expect(bucket(item("Notch mode"))).toBe("ideas");
    let f = focus(current(), rank);
    expect(waits(current())).toEqual(["Notch mode"]);
    expect(f.ideas).toEqual([]);
    expect(f.nextUp).toEqual([]);
    owner({ type: "accept", id: idea.id });
    expect(item("Notch mode")).toMatchObject({ suggestion: "accepted", lane: "Next" });
    f = focus(current(), rank);
    expect(waits(current())).toEqual([]);
    expect(f.nextUp.map((i) => i.title)).toEqual(["Notch mode"]);
    expect(() => owner({ type: "accept", id: idea.id })).toThrow(WorkError);
    const issue = agent("issue", {
      expectedRevision: current().revision,
      title: "Jack",
      scope: "Output",
      acceptance: "Fits",
      dependencies: [],
    });
    expect(issue).toMatchObject({ ok: true, stage: "To do", suggestion: "open" });
    expect(item("Jack")).toMatchObject({
      creator: { kind: "Agent", name: "Builder" },
      suggestion: "open",
    });
  });
});

test("an agent's issue waits in triage with its scope, criteria and prerequisites (B59)", async () => {
  await withCatalog((db) => {
    const { agent, owner, current, item, grant } = setup(db);
    owner({ type: "create", fields: { kind: "Issue", title: "Clock", lane: "Now" } });
    const reply = agent("issue", {
      expectedRevision: current().revision,
      title: "Jack detect",
      scope: "Output stage",
      acceptance: "Headphones mute the speaker",
      dependencies: ["PS-1"],
    });
    expect(reply).toMatchObject({
      ok: true,
      key: "PS-2",
      revision: 3,
      stage: "To do",
      suggestion: "open",
    });
    expect(
      agent(
        "issue",
        {
          expectedRevision: current().revision,
          title: "x",
          scope: "y",
          acceptance: "z",
          dependencies: [],
        },
        { ...grant, write: false },
      ),
    ).toMatchObject({ ok: false, reason: "forbidden" });
    const filed = item("Jack detect");
    expect(filed).toMatchObject({
      kind: "Issue",
      suggestion: "open",
      lane: "Later",
      stage: "To do",
      dependencies: [item("Clock").id],
      creator: { kind: "Agent", name: "Builder" },
    });
    expect(filed.description).toBe(
      "Scope\nOutput stage\n\nAcceptance criteria\nHeadphones mute the speaker",
    );
    // Triage reads the scope, not its label.
    const triage = needsYou({ projects: [current()], now: Date.now() });
    expect(triage.map((r) => [r.kind, r.title, r.line])).toEqual([
      ["triage", "Jack detect", "Output stage"],
    ]);
    let f = focus(current(), rank);
    expect(waits(current())).toEqual(["Jack detect"]);
    expect(f.nextUp.map((i) => i.title)).toEqual(["Clock"]);
    expect(readyToDispatch([current()], rank).map((r) => r.item.title)).toEqual(["Clock"]);
    owner({ type: "accept", id: filed.id });
    owner({
      type: "edit",
      id: item("Clock").id,
      fields: { kind: "Issue", title: "Clock", lane: "Now", stage: "Done" },
    });
    f = focus(current(), rank);
    expect(waits(current())).toEqual([]);
    expect(f.nextUp.map((i) => i.title)).toEqual(["Jack detect"]);
    expect(readyToDispatch([current()], rank).map((r) => r.item.title)).toEqual(["Jack detect"]);
  });
});

test("a triage line skips a leading heading or label (B59)", () => {
  expect(gist("Scope\nOutput stage\n\nAcceptance criteria\nMutes")).toBe("Output stage");
  expect(gist("## Problem\n\n  Clicks at power on")).toBe("Clicks at power on");
  expect(gist("Steps to reproduce:\n1. Plug in")).toBe("1. Plug in");
  expect(gist("Warmer sound\nScope\nFilter")).toBe("Warmer sound");
  expect(gist("Fix: the jack sticks")).toBe("Fix: the jack sticks");
  expect(gist("# Only a heading")).toBe("Only a heading");
  expect(gist("Scope")).toBe("Scope");
  expect(gist(undefined)).toBe("");
});

test("dismiss hides an item but keeps it and its history, and accept restores it", async () => {
  await withCatalog((db) => {
    const { agent, owner, current, item } = setup(db);
    agent("idea", { expectedRevision: current().revision, title: "Wavefolder" });
    owner({ type: "create", fields: { kind: "Issue", title: "Busy", stage: "Doing" } });
    const id = item("Wavefolder").id;
    owner({ type: "dismiss", id });
    const f = focus(current(), rank);
    expect(waits(current())).toEqual([]);
    expect(f.total).toBe(1);
    expect(item("Wavefolder").suggestion).toBe("dismissed");
    expect(
      current().history.filter((h) => h.work && "item" in h.work && h.work.item.id === id),
    ).toHaveLength(2);
    expect(() => owner({ type: "dismiss", id })).toThrow(WorkError);
    expect(() => owner({ type: "dismiss", id: item("Busy").id })).toThrow(WorkError);
    owner({ type: "accept", id });
    expect(item("Wavefolder").suggestion).toBe("accepted");
    expect(focus(current(), rank).total).toBe(2);
  });
});

test("Next up order is explicit, keeps priority, replays and rejects a stale second client", async () => {
  await withCatalog((db) => {
    const { owner, current, item } = setup(db);
    for (const [title, priority] of [
      ["Low one", "Low"],
      ["High one", "High"],
      ["Normal one", "Normal"],
    ] as const)
      owner({ type: "create", fields: { kind: "Issue", title, priority } });
    const ids = focus(current(), rank).nextUp.map((i) => i.id);
    expect(focus(current(), rank).nextUp.map((i) => i.title)).toEqual([
      "High one",
      "Normal one",
      "Low one",
    ]);
    const low = item("Low one").id;
    const order = placed(ids, low, ids[0]);
    const requestId = crypto.randomUUID();
    const stale = current().revision;
    const first = owner({ type: "order", ids: order }, "owner", requestId);
    expect(focus(first, rank).nextUp.map((i) => i.title)).toEqual([
      "Low one",
      "High one",
      "Normal one",
    ]);
    expect(item("Low one").priority).toBe("Low");
    expect(nextUpOrder(first)).toEqual(order);
    const replay = db.work(
      {
        projectId: first.id,
        requestId,
        expectedRevision: stale,
        action: { type: "order", ids: order },
      },
      "owner",
    );
    expect(replay.revision).toBe(first.revision);
    expect(() =>
      db.work(
        {
          projectId: first.id,
          requestId: crypto.randomUUID(),
          expectedRevision: stale,
          action: { type: "order", ids: ids },
        },
        "second-client",
      ),
    ).toThrow(Conflict);
    expect(() => owner({ type: "order", ids: [crypto.randomUUID()] })).toThrow(WorkError);
    owner({ type: "create", fields: { kind: "Issue", title: "Urgent", priority: "High" } });
    expect(focus(current(), rank).nextUp.map((i) => i.title)).toEqual([
      "Low one",
      "High one",
      "Normal one",
      "Urgent",
    ]);
    // The first has no way up.
    expect(placed(order, low, order[1])).toEqual(order);
  });
});

test("schema 16 snapshots a v15 catalog first and the v15 backup restores", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-suggest-"));
  const path = join(dir, "catalog.sqlite");
  try {
    const db = await openCatalog(path);
    db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Pocket Synth" },
    });
    db.close();
    const old = new DatabaseSync(path);
    old.exec("PRAGMA user_version=15");
    old.close();
    (await openCatalog(path)).close();
    const check = new DatabaseSync(path);
    expect(check.prepare("PRAGMA user_version").get()?.user_version).toBe(37);
    check.close();
    const [backup] = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
    const restored = join(dir, "restored");
    restoreBackup(join(`${path}.backups`, backup as string), restored);
    const v15 = new DatabaseSync(join(restored, "catalog.sqlite"));
    expect(v15.prepare("PRAGMA user_version").get()?.user_version).toBe(15);
    v15.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
