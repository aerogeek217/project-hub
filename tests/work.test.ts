import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { buildSync } from "esbuild";
import { expect, test, vi } from "vitest";
import { type Project, project } from "../packages/contracts";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { dispatch, historySince } from "../packages/core/clients";
import { applyWork, leaseMs, localDay, revisit, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { acceptAll } from "./fixtures/requirements";

test("claims reject a second worker", async () => {
  const store = await openCatalog(":memory:");
  try {
    const p = store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Demo" },
    });
    const id = crypto.randomUUID();
    const created = store.work(
      {
        projectId: p.id,
        requestId: id,
        expectedRevision: 1,
        action: { type: "create", fields: { title: "Test", kind: "Issue" } },
      },
      "client1",
    );
    const claim = {
      projectId: p.id,
      expectedRevision: created.revision,
      requestId: crypto.randomUUID(),
      action: { type: "claim", id, worker: { kind: "Human", name: "Sam" } },
    };
    const claimed = store.work(claim, "client1");
    expect(workspace(claimed).items.get(id)?.worker?.name).toBe("Sam");
    expect(() =>
      store.work(
        { ...claim, expectedRevision: claimed.revision, requestId: crypto.randomUUID() },
        "client2",
      ),
    ).toThrow();
  } finally {
    store.close();
  }
});
const worker = { kind: "Agent", name: "Builder" } as const;
const reviewer = { kind: "Human", name: "Alex" } as const;
function command(p: Project, action: WorkInput) {
  return workCommand.parse({
    projectId: p.id,
    requestId: crypto.randomUUID(),
    expectedRevision: p.revision,
    action,
  });
}
const now = new Date(2026, 2, 14, 12);
function fixture() {
  const fields = { title: "Test" };
  return project.parse({
    ...fields,
    id: "sample",
    revision: 1,
    history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: now.toISOString() }],
  });
}
test("independent SQLite clients race one revision, then replay and restore the winner", async () => {
  const dir = mkdtempSync(join(tmpdir(), "work-race-"));
  const path = join(dir, "catalog.sqlite");
  const db = await openCatalog(path);
  const runners: Worker[] = [];
  try {
    const p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Demo" },
    });
    const create = command(p, { type: "create", fields: { kind: "Issue", title: "Check" } });
    const saved = db.work(create, "owner");
    const module = join(dir, "catalog.cjs");
    buildSync({
      entryPoints: ["packages/sqlite/index.ts"],
      bundle: true,
      platform: "node",
      outfile: module,
    });
    const commands = [worker, reviewer].map((worker) =>
      command(saved, { type: "claim", id: create.requestId, worker }),
    );
    const gate = new Int32Array(new SharedArrayBuffer(4));
    const results = await Promise.all(
      commands.map(
        (cmd, i) =>
          new Promise<string>((resolve, reject) => {
            const thread = new Worker(
              `
 const {parentPort,workerData:d}=require("node:worker_threads")
 require(d.module).openCatalog(d.path).then(db=>{
 Atomics.add(d.gate,0,1)
 Atomics.notify(d.gate,0)
 if(Atomics.wait(d.gate,0,1,5000)==="timed-out")throw Error("Race timed out")
 try{db.work(d.cmd,d.client);parentPort.postMessage("won")}
 catch(e){parentPort.postMessage(e.message)}
 finally{db.close()}
 })
 `,
              { eval: true, workerData: { module, path, gate, cmd, client: String(i) } },
            );
            runners.push(thread);
            thread.on("message", resolve);
            thread.on("error", reject);
          }),
      ),
    );
    expect([...results].sort()).toEqual(["Conflict", "won"]);
    const i = results.indexOf("won");
    const won = db.get(p.id);
    if (!won) throw Error("Missing project");
    expect(won.revision).toBe(3);
    expect(db.work(commands[i], String(i))).toEqual(won);
    expect(() => db.work(commands[i], String(1 - i))).toThrow("Conflict");
    const progress = command(won, { type: "progress", id: create.requestId, note: "checkpoint" });
    expect(() => db.work(progress, String(1 - i))).toThrow("claimed");
    expect(db.get(p.id)).toEqual(won);
    const next = db.work(progress, String(i));
    expect(db.work(commands[i], String(i))).toEqual(won);
    const destination = join(dir, "copy");
    restoreBackup(await saveBackup(path), destination);
    const copy = await openCatalog(join(destination, "catalog.sqlite"));
    try {
      expect(copy.get(p.id)).toEqual(next);
    } finally {
      copy.close();
    }
  } finally {
    await Promise.all(runners.map((w) => w.terminate()));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);
test("dependency guards, role separation, activity, handoff, review and lease recovery", () => {
  let p = fixture();
  function act(input: WorkInput, client = "a", at = now) {
    const cmd = command(p, input);
    p = applyWork(p, cmd, client, at);
    return cmd.requestId;
  }
  const first = { kind: "Issue", title: "Prerequisite" } as const;
  const req = act({ type: "create", fields: first });
  const fields = {
    kind: "Subtask",
    title: "Build",
    dependencies: [req],
    parent: req,
    assignee: reviewer,
    reviewer: worker,
  } as const;
  const child = act({ type: "create", fields: { ...fields, dependencies: [req] } });
  expect(() => act({ type: "claim", id: child, worker })).toThrow("blocked");
  expect(() => act({ type: "edit", id: req, fields: { ...first, parent: child } })).toThrow(
    "cycle",
  );
  expect(() => act({ type: "edit", id: req, fields: { ...first, dependencies: [child] } })).toThrow(
    "cycle",
  );
  expect(() =>
    act({ type: "edit", id: req, fields: { ...first, dependencies: [crypto.randomUUID()] } }),
  ).toThrow("invalid");
  act({ type: "edit", id: req, fields: { ...first, stage: "Done" } });
  act({ type: "claim", id: child, worker });
  // A started dependent no longer pins its prerequisite: it can reopen (B52).
  act({ type: "edit", id: req, fields: first });
  act({ type: "edit", id: req, fields: { ...first, stage: "Done" } });
  act({ type: "progress", id: child, note: "Ready" });
  act({ type: "review", id: child, note: "Verified" });
  act({ type: "handoff", id: child, note: "Publish", worker: reviewer });
  expect(() => act({ type: "release", id: child })).toThrow("expired");
  act({ type: "claim", id: child, worker: reviewer }, "b");
  act({ type: "release", id: child }, "b");
  act({ type: "claim", id: child, worker });
  act({
    type: "edit",
    id: child,
    fields: { ...fields, dependencies: [req], worker, stage: "To do" },
  });
  expect(workspace(p).items.get(child)?.lease).toBeNull();
  act({ type: "claim", id: child, worker });
  const expiry = new Date(+now + leaseMs);
  expect(() => act({ type: "progress", id: child, note: "Late" }, "a", expiry)).toThrow("expired");
  act({ type: "claim", id: child, worker: reviewer }, "b", expiry);
  expect(workspace(p).items.get(child)).toMatchObject({
    lease: { client: "b" },
    assignee: reviewer,
    reviewer: worker,
    worker: reviewer,
  });
});
test("knowledge sources point to immutable revisions", () => {
  const p = fixture();
  const fields = { title: "Cable", body: "First", kind: "Decision", source: 1 } as const;
  const cmd = command(p, { type: "document", fields });
  const next = applyWork(p, cmd, "a", now);
  const edited = applyWork(
    next,
    command(next, {
      type: "document",
      id: cmd.requestId,
      fields: { ...fields, body: "Second", source: 2 },
    }),
    "a",
    now,
  );
  expect(workspace(edited).documents.get(cmd.requestId)?.body).toBe("Second");
  expect(edited.history[1]?.work).toMatchObject({ document: fields });
  expect(() =>
    applyWork(p, command(p, { type: "document", fields: { ...fields, source: 2 } }), "a", now),
  ).toThrow("invalid");
});
test("the owner hears of a project from the day they chose, and seven days later when they ask for that (PH-68)", () => {
  const base = fixture();
  const due = { ...base, id: "due", revisitDate: localDay(now) };
  const future = { ...base, id: "future", revisitDate: localDay(now, 2) };
  const late = { ...base, id: "late", revisitDate: localDay(now, -1) };
  expect(revisit([base, future, due, late], now).map((r) => [r.project.id, r.today])).toEqual([
    ["late", false],
    ["due", true],
  ]);
  const later = applyWork(
    due,
    command(due, { type: "snooze", date: localDay(now, 7) }),
    "owner",
    now,
  );
  expect(revisit([later, future], now)).toEqual([]);
  const then = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7, 12);
  expect(revisit([later, future], then).map((r) => r.project.id)).toEqual(["future", "due"]);
});
test("the owner takes work back from an agent that is on it, or gives it to somebody else, and no other agent can (B151)", async () => {
  const store = await openCatalog(":memory:");
  try {
    let p = store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Demo" },
    });
    const id = crypto.randomUUID();
    // The window writes under a name of its own, never under that of the agent's connection.
    const act = (action: WorkInput, client = "desktop-owner", agent?: string) => {
      const made = command(p, action);
      if (action.type === "create") made.requestId = id;
      p = store.work(made, client, agent);
      return workspace(p).items.get(id);
    };
    const claim = () => act({ type: "claim", id, worker }, "grant/a", "Builder");
    act({ type: "create", fields: { title: "Test", kind: "Issue" } });
    claim();
    const other = { kind: "Agent", name: "Tester" } as const;
    for (const action of [
      { type: "release", id },
      { type: "handoff", id, worker: other, note: "Go on here" },
    ] as const)
      expect(() => act(action, "grant/b", "Tester")).toThrow("claimed");
    // Nobody but the holder reports on it, not even the owner.
    expect(() => act({ type: "progress", id, note: "Half" })).toThrow("claimed");
    expect(act({ type: "release", id })).toMatchObject({
      lease: null,
      stage: "Doing",
      worker: null,
    });
    // The agent is told that its claim is over, and somebody else can go on.
    let told: unknown;
    try {
      act({ type: "progress", id, note: "Half" }, "grant/a", "Builder");
    } catch (error) {
      told = error;
    }
    expect(told).toMatchObject({
      reason: "expired",
      why: expect.stringMatching(/^The owner took this/),
    });
    claim();
    expect(act({ type: "handoff", id, worker: other, note: "Go on here" })).toMatchObject({
      lease: null,
      worker: other,
      assignee: other,
    });
  } finally {
    store.close();
  }
});
test("work inputs reject forged leases, file paths and oversized UTF-8 evidence", () => {
  const p = fixture();
  const id = crypto.randomUUID();
  const request = command(p, { type: "claim", worker, id });
  expect(workCommand.safeParse({ ...request, client: "desktop-owner" }).success).toBe(false);
  expect(
    workCommand.safeParse({ ...request, action: { ...request.action, lease: { client: "x" } } })
      .success,
  ).toBe(false);
  for (const attachment of [
    { name: "../outside", content: "data" },
    { name: "note.txt", content: "é".repeat(17000) },
    { name: "bad", content: "a\0b" },
  ]) {
    expect(
      workCommand.safeParse({ ...request, action: { type: "attach", id, attachment } }).success,
    ).toBe(false);
  }
});

test("a conflict says what conflicted, and a retry at a newer revision replays (B50)", async () => {
  const store = await openCatalog(":memory:");
  try {
    const p = store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Demo", key: "DE" },
    });
    const call = (client: string, operation: string, requestId: string, payload: object) =>
      dispatch(
        store,
        { client, projectId: p.id, write: true, name: "Builder" },
        { schemaVersion: 1, requestId, operation, payload },
      );
    const issue = { title: "Sweep", scope: "Sweep it", acceptance: "It sweeps", dependencies: [] };
    const first = crypto.randomUUID();
    expect(call("g/a", "issue", first, { ...issue, expectedRevision: 1 })).toMatchObject({
      ok: true,
      key: "DE-1",
      revision: 2,
    });
    // A stale write gets the cause and the current revision, and changes nothing.
    expect(call("g/a", "claim", crypto.randomUUID(), { id: "DE-1", expectedRevision: 1 })).toEqual(
      expect.objectContaining({ ok: false, reason: "conflict", cause: "stale", revision: 2 }),
    );
    // The same request at a newer revision, even from another session of the grant, replays.
    const again = call("g/b", "issue", first, { ...issue, expectedRevision: 2 });
    expect(again).toMatchObject({ ok: true, key: "DE-1", revision: 2 });
    expect(store.get(p.id)?.revision).toBe(2);
    // A different command, or another grant, under that request ID still conflicts.
    expect(
      call("g/a", "issue", first, { ...issue, title: "Other", expectedRevision: 2 }),
    ).toMatchObject({ reason: "conflict", cause: "replayed", revision: 2 });
    expect(call("h", "issue", first, { ...issue, expectedRevision: 2 })).toMatchObject({
      reason: "conflict",
      cause: "replayed",
    });
    // An item ID the project does not hold is unknown, not stale.
    expect(
      call("g/a", "claim", crypto.randomUUID(), { id: crypto.randomUUID(), expectedRevision: 2 }),
    ).toMatchObject({ reason: "conflict", cause: "unknown", revision: 2 });
  } finally {
    store.close();
  }
});

test("reads show the holder, a lapsed lease, a handoff's recipient and dated notes (B51)", async () => {
  const store = await openCatalog(":memory:");
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const p = store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Demo", key: "DE" },
    });
    const call = (client: string, operation: string, payload: object) =>
      dispatch(
        store,
        { client, projectId: p.id, write: true, name: "Builder" },
        {
          schemaVersion: 1,
          requestId: crypto.randomUUID(),
          operation,
          payload: { expectedRevision: store.get(p.id)?.revision, ...payload },
        },
      ) as Record<string, unknown>;
    const read = (client: string, operation: string, payload: object) =>
      dispatch(
        store,
        { client, projectId: p.id, write: true, name: "Builder" },
        { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
      ) as Record<string, unknown> & { items: Record<string, unknown>[] };
    const issue = { scope: "Do it", acceptance: "Done", dependencies: [] };
    call("g/a", "issue", { ...issue, title: "Sweep" });
    call("g/a", "issue", { ...issue, title: "Chorus" });

    acceptAll(store, p.id);
    // A claim says when its lease ends; another session sees who holds it.
    const claimed = call("g/a", "claim", { id: "DE-1" });
    expect(Date.parse(String(claimed.claimedUntil)) - Date.now()).toBe(leaseMs);
    const row = (client: string, key: string) =>
      read(client, "list", {}).items.find((i) => i.key === key);
    expect(row("g/b", "DE-1")).toMatchObject({
      mine: false,
      expired: false,
      holder: { name: "Builder", session: "a" },
      worker: "Builder",
      handedTo: null,
      claimedUntil: claimed.claimedUntil,
    });
    expect(row("g/a", "DE-1")).toMatchObject({ mine: true });

    // Notes carry time and author, four at a time, and page back.
    for (const note of ["one", "two", "three", "four", "five"]) {
      vi.setSystemTime(Date.now() + 1000);
      call("g/a", "progress", { id: "DE-1", note });
    }
    const page = read("g/b", "inspect", { id: "DE-1" });
    const activity = page.activity as { note: string; by: string; at: string; revision: number }[];
    expect(activity.map((n) => n.note)).toEqual(["two", "three", "four", "five"]);
    expect(activity[0]).toMatchObject({
      by: "Builder (agent, a)",
      session: "a",
      at: expect.any(String),
    });
    expect(page).toMatchObject({ holder: { session: "a" }, earlier: activity[0]?.revision });
    const back = read("g/b", "inspect", { id: "DE-1", before: page.earlier });
    expect(back).toMatchObject({ activity: [{ note: "one" }], earlier: null });

    // A handoff names its recipient and frees the claim.
    call("g/a", "handoff", { id: "DE-1", kind: "Human", recipient: "Sam", note: "Over to you" });
    expect(row("g/b", "DE-1")).toMatchObject({
      holder: null,
      worker: "Sam",
      handedTo: { kind: "Human", name: "Sam" },
    });

    // A lapsed lease is marked, so nobody compares times to see the item is free.
    call("g/a", "claim", { id: "DE-2" });
    vi.setSystemTime(Date.now() + leaseMs + 1000);
    expect(row("g/a", "DE-2")).toMatchObject({ expired: true, mine: false, holder: null });

    // History after a revision, one line per change, paged.
    const since = historySince(store.get(p.id) as Project, 5, store.notes, 2);
    expect(since.history).toEqual([
      expect.objectContaining({
        revision: 6,
        type: "claim",
        key: "DE-1",
        by: "Builder (agent, a)",
      }),
      expect.objectContaining({ revision: 7, type: "progress", note: "one" }),
    ]);
    expect(since.next).toBe(7);
    expect(JSON.stringify(since)).not.toContain("before");
  } finally {
    vi.useRealTimers();
    store.close();
  }
});

test("a retest starts once its prerequisite is in Review, and the prerequisite can reopen (B52, B70)", () => {
  let p = project.parse({
    id: crypto.randomUUID(),
    title: "Demo",
    brief: "",
    revision: 1,
    history: [
      {
        revision: 1,
        at: new Date().toISOString(),
        actor: "Owner",
        before: null,
        after: { title: "Demo", brief: "" },
      },
    ],
  });
  const worker = { kind: "Agent", name: "Builder" } as const;
  const act = (action: WorkInput, client = "a") => {
    const cmd = workCommand.parse({
      projectId: p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: p.revision,
      action,
    });
    p = applyWork(p, cmd, client, new Date());
    return cmd.requestId;
  };
  const fix = act({ type: "create", fields: { kind: "Issue", title: "Provider fix" } });
  const retest = act({
    type: "create",
    fields: {
      kind: "Issue",
      title: "Consumer retest",
      dependencies: [fix],
      retests: [{ dependency: fix, candidate: "abc1234" }],
    },
  });
  const other = act({ type: "create", fields: { kind: "Issue", title: "Unrelated" } });

  // Refused while the prerequisite is in To do or Doing.
  expect(() => act({ type: "claim", id: retest, worker }, "b")).toThrow("blocked");
  act({ type: "claim", id: fix, worker });
  expect(() => act({ type: "claim", id: retest, worker }, "b")).toThrow("blocked");

  // Allowed once the provider asks for review of that candidate, without the owner marking it Done.
  act({ type: "review", id: fix, note: "Fixed", candidate: "abc1234" });
  act({ type: "release", id: fix });
  act({ type: "claim", id: retest, worker }, "b");

  // The retest finds a problem: the provider takes its issue back while the retest runs.
  act({ type: "claim", id: fix, worker });
  expect(workspace(p).items.get(fix)?.stage).toBe("Doing");
  act({ type: "progress", id: retest, note: "Waiting on the rework" }, "b");

  // Adding an open prerequisite to work already under way is still refused.
  act({ type: "claim", id: other, worker }, "c");
  const item = workspace(p).items.get(other);
  expect(() =>
    act(
      {
        type: "edit",
        id: other,
        fields: {
          kind: "Issue",
          title: "Unrelated",
          stage: "Doing",
          dependencies: [fix],
          worker: item?.worker,
        },
      },
      "c",
    ),
  ).toThrow("blocked");
});

test("notes and history name the session that wrote them (B55)", async () => {
  const store = await openCatalog(":memory:");
  try {
    const p = store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Demo", key: "DE" },
    });
    const call = (client: string, operation: string, payload: object) =>
      dispatch(
        store,
        { client, projectId: p.id, write: true, name: "claude" },
        {
          schemaVersion: 1,
          requestId: crypto.randomUUID(),
          operation,
          payload: { expectedRevision: store.get(p.id)?.revision, ...payload },
        },
      ) as Record<string, unknown>;
    const issue = { scope: "Do it", acceptance: "Done", dependencies: [] };
    // Two sessions on one grant, and a one-shot call with no session.
    call("g", "issue", { ...issue, title: "Sweep" });
    call("g", "issue", { ...issue, title: "Chorus" });
    acceptAll(store, p.id);
    const a = "8c8ca432-1a75-4412-a0e2-e937ff1f18a2";
    call(`g/${a}`, "claim", { id: "DE-1" });
    call(`g/${a}`, "progress", { id: "DE-1", note: "From A" });
    call("g/drill-b", "claim", { id: "DE-2" });
    call("g/drill-b", "handoff", { id: "DE-2", kind: "Human", recipient: "Sam", note: "From B" });

    const notes = (key: string) =>
      (
        dispatch(
          store,
          { client: "g/other", projectId: p.id, write: true, name: "claude" },
          {
            schemaVersion: 1,
            requestId: crypto.randomUUID(),
            operation: "inspect",
            payload: { id: key },
          },
        ) as { activity: Record<string, unknown>[] }
      ).activity;
    expect(notes("DE-1")).toEqual([
      expect.objectContaining({ note: "From A", session: a, by: "claude (agent, 8c8ca432)" }),
    ]);
    // A handoff clears the lease, so the session comes from the entry, not the item.
    expect(notes("DE-2")).toEqual([
      expect.objectContaining({
        note: "From B",
        session: "drill-b",
        by: "claude (agent, drill-b)",
      }),
    ]);

    const saved = store.get(p.id) as Project;
    const [created] = saved.history.filter((e) => e.work?.type === "create");
    expect(created).toMatchObject({ actor: "Agent", agent: "claude" });
    expect(created).not.toHaveProperty("session");
    expect(saved.history[0]).not.toHaveProperty("session");
    expect(historySince(saved, 5, store.notes).history.map((l) => l.session)).toEqual([
      a,
      a,
      "drill-b",
      "drill-b",
    ]);

    // Only agent entries may name a session.
    const owner = { ...saved.history[0], session: a };
    expect(() =>
      project.parse({ ...saved, history: [owner, ...saved.history.slice(1)] }),
    ).toThrow();
  } finally {
    store.close();
  }
});
