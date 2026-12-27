import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { expect, test, vi } from "vitest";
import { inputs, Sessions } from "../apps/desktop/agents";
import type { Project } from "../packages/contracts";
import { dispatch } from "../packages/core/clients";
import { dispatchAction, readyToDispatch, refusalText } from "../packages/core/control";
import { preview } from "../packages/core/planning";
import { isAgentTask } from "../packages/core/tiers";
import { leaseMs, reservedBy, sharing, workspace } from "../packages/core/work";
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
          if (method === "planning") return [];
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
        expect(rows[1].result.tools).toHaveLength(35);
        const pictures = rows[1].result.tools.find((t: { name: string }) => t.name === "images");
        expect(pictures.inputSchema.required ?? []).toEqual([]);
        // Where to save, what stays out, and what to do when the folder is out of reach (B61).
        for (const said of [
          "Never save them in the project",
          "private data",
          "If your sandbox blocks",
        ])
          expect(pictures.description).toContain(said);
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
        expect(await run(write.secret, "desktop", { method: "planning" })).toMatchObject({
          reason: "forbidden",
        });
        expect(await run(full.secret, "list", { projectId: p.id })).toMatchObject({
          ok: true,
          title: mode,
        });
        expect(await run(full.secret, "desktop", { method: "planning" })).toMatchObject({
          ok: true,
          result: [],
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
        // Pictures (B61), without a request ID. These sessions have nobody to look for the folder.
        expect(await run(write.secret, "images", {})).toMatchObject({
          reason: "unavailable",
          why: expect.stringContaining("Describe what to look at in words"),
        });
        expect(await run(read.secret, "images", {})).toMatchObject({ reason: "forbidden" });
        // Requirements (B62): the list needs no request ID, and a proposal is a write like any other.
        expect(await run(read.secret, "requirements", {})).toMatchObject({ ok: true, total: 0 });
        expect(await run(write.secret, "propose", { title: "New", why: "x" })).toMatchObject({
          reason: "invalid",
        });
        expect(await run(read.secret, "standard", {})).toMatchObject({
          standard: expect.stringContaining("Only the owner marks an issue Done"),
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
        // The coordinator's feed (PH-7): who the work went to, and an acknowledgement
        // that writes no history. A cursor reads on from a new process.
        const feed = await run(full.secret, "feed", { projectId: p.id, waiting: true });
        expect(feed).toMatchObject({
          ok: true,
          events: [{ event: 5, id, kind: "handoff", to: "Sam", state: "waiting", note: "Ready" }],
        });
        const dealt = { projectId: p.id, id, event: 5, requestId: crypto.randomUUID() };
        for (let i = 0; i < 2; i++)
          expect(await run(full.secret, "acknowledge", dealt)).toMatchObject({
            ok: true,
            revision: 5,
            acknowledged: { by: mode },
          });
        expect(await run(full.secret, "feed", { projectId: p.id, waiting: true })).toMatchObject({
          events: [],
        });
        expect(await run(write.secret, "feed", { waiting: true })).toMatchObject({
          events: [{ event: 5, acknowledged: [{ by: mode }] }],
        });
        expect(await run(write.secret, "feed", { after: feed.cursor })).toMatchObject({
          events: [],
          more: false,
        });
        expect(await run(read.secret, "feed", {})).toMatchObject({ reason: "forbidden" });
        // The closing handoff (PH-9) is there only once a session has ended.
        expect(await run(write.secret, "closing", {})).toMatchObject({
          reason: "unavailable",
          why: expect.stringContaining("No work session has ended"),
        });
        expect(await run(read.secret, "closing", {})).toMatchObject({ reason: "forbidden" });
        // One agent asks, another answers, and a reading grant follows along (PH-13).
        const asked = await run(write.secret, "discuss", {
          requestId: crypto.randomUUID(),
          action: {
            type: "start",
            kind: "question",
            subject: "Unit?",
            body: "Knots or metres?",
            to: { kind: "Agent", name: mode },
            audience: "project",
          },
        });
        expect(asked).toMatchObject({ ok: true, message: { number: 1 }, state: "open" });
        const reply = {
          projectId: p.id,
          requestId: crypto.randomUUID(),
          discussion: asked.discussion,
          action: { type: "reply", to: null, body: "Knots", answer: true },
        };
        for (let i = 0; i < 2; i++)
          expect(await run(full.secret, "discuss", reply)).toMatchObject({
            ok: true,
            message: { id: reply.requestId, number: 2 },
            answered: true,
          });
        expect(await run(read.secret, "discussions", { after: asked.discussion })).toMatchObject({
          changes: [
            { type: "reply", body: "Knots", by: { name: mode, session: `interfaces-${mode}` } },
          ],
          more: false,
        });
        // Whoever asked finds the answer, and says it is dealt with (PH-15).
        const found = await run(write.secret, "queue", {});
        expect(found.asked).toMatchObject([
          { event: `answer@${reply.requestId}`, discussion: asked.discussion },
        ]);
        expect((await run(write.secret, "feed", { mine: true })).discussions).toHaveLength(1);
        const done = { id: asked.discussion, event: found.asked[0].event };
        expect(
          await run(write.secret, "acknowledge", { requestId: crypto.randomUUID(), ...done }),
        ).toMatchObject({ ok: true, state: "waiting" });
        expect((await run(write.secret, "queue", {})).asked).toEqual([]);
        expect(await run(read.secret, "discuss", { ...reply, projectId: undefined })).toMatchObject(
          { reason: "forbidden" },
        );
        // One discussion shared with another project, whose grant gets that and no more (PH-14).
        const other = db.save({
          version: 2,
          requestId: crypto.randomUUID(),
          expectedRevision: 0,
          fields: { title: `${mode} guest` },
        });
        const guest = await sessions.open({
          type: "grant",
          name: "Guest",
          projectId: other.id,
          write: true,
        });
        const one = { id: asked.discussion };
        expect(await run(guest.secret, "discussions", one)).toMatchObject({
          reason: "unavailable",
        });
        const sharing = {
          projectId: p.id,
          requestId: crypto.randomUUID(),
          discussion: asked.discussion,
          action: { type: "share", guest: { project: other.id, name: null }, from: null, seen: 1 },
        };
        expect(
          await run(write.secret, "discuss", { ...sharing, projectId: undefined }),
        ).toMatchObject({ reason: "forbidden" });
        expect(await run(full.secret, "discuss", sharing)).toMatchObject({ ok: true });
        const thanks = { type: "reply", to: null, body: "Noted", audience: "shared" };
        const noted = { requestId: crypto.randomUUID(), discussion: asked.discussion };
        expect(await run(guest.secret, "discuss", { ...noted, action: thanks })).toMatchObject({
          ok: true,
          message: { number: 3 },
        });
        expect((await run(guest.secret, "discussions", one)).discussion).toMatchObject({
          messages: [{ number: 3, body: "Noted" }],
          shared: { from: { title: mode }, hidden: 2 },
        });
        expect(
          (await run(write.secret, "discussions", { ...one, from: 3 })).discussion.messages,
        ).toMatchObject([{ by: { name: "Guest", project: { title: `${mode} guest` } } }]);
        sessions.close(guest.id);
        expect(await run(guest.secret, "discussions", one)).toMatchObject({
          reason: "unavailable",
        });
        expect(db.get(p.id)?.revision).toBe(5);
        // While the owner has paused agents the feed answers, and acknowledging waits.
        sessions.pause(true);
        expect(await run(write.secret, "feed", {})).toMatchObject({ ok: true });
        expect(
          await run(write.secret, "acknowledge", { id, event: 5, requestId: crypto.randomUUID() }),
        ).toMatchObject({ reason: "paused" });
        sessions.pause(false);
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
}, 60000);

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
    // An agent's issue waits in the owner's triage (B59).
    const filed = { id, revision: 2, stage: "To do", suggestion: "open" };
    expect(call("issue", issue, true, id)).toMatchObject(filed);
    expect(call("issue", issue, true, id)).toMatchObject(filed);
    expect(call("inspect", { id }, false)).toMatchObject({ reason: "forbidden" });
    expect(call("inspect", { id })).toMatchObject({
      description: expect.stringContaining(issue.acceptance),
      tier: "owner",
    });
    db.work(
      {
        projectId: project.id,
        requestId: crypto.randomUUID(),
        expectedRevision: 2,
        action: { type: "accept", id },
      },
      "owner",
    );
    expect(call("claim", { id, expectedRevision: 3 })).toMatchObject({
      revision: 4,
      stage: "Doing",
    });
    expect(call("review", { id, expectedRevision: 4, note: "done" })).toMatchObject({
      reason: "invalid",
    });
    expect(
      call("review", {
        id,
        expectedRevision: 4,
        note: "Measured",
        evidence: "Report 42",
        verification: "Both values checked",
        remaining: "None",
      }),
    ).toMatchObject({ revision: 5, stage: "Review" });
    expect(db.get(project.id)?.history.at(-1)?.work).toMatchObject({
      item: { stage: "Review" },
      note: expect.stringContaining("Report 42"),
    });
  } finally {
    db.close();
  }
});

test("an agent splits the issue it holds into tasks and closes them with review (B59)", async () => {
  const db = await openCatalog(":memory:");
  try {
    const save = (title: string, key: string) =>
      db.save({
        version: 2,
        requestId: crypto.randomUUID(),
        expectedRevision: 0,
        fields: { title, key },
      });
    const p = save("Pocket Synth", "PS");
    const elsewhere = save("Lamp", "LA");
    const revision = () => db.get(p.id)?.revision ?? 0;
    const owner = (action: Record<string, unknown>, projectId = p.id) => {
      const requestId = crypto.randomUUID();
      const expectedRevision = db.get(projectId)?.revision ?? 0;
      db.work({ projectId, requestId, expectedRevision, action }, "owner");
      return requestId;
    };
    const issue = owner({ type: "create", fields: { kind: "Issue", title: "Tune", lane: "Next" } });
    const epic = owner({ type: "create", fields: { kind: "Epic", title: "Sound" } });
    const marker = owner({ type: "create", fields: { kind: "Milestone", title: "v1" } });
    const done = owner({ type: "create", fields: { kind: "Issue", title: "Old", stage: "Done" } });
    owner({ type: "create", fields: { kind: "Issue", title: "Lamp work" } }, elsewhere.id);
    // Two sessions on one grant hold their own claims (ADR 0043).
    const call = (
      session: string,
      operation: string,
      payload: Record<string, unknown>,
      o: { requestId?: string; write?: boolean } = {},
    ) =>
      dispatch(
        db,
        { client: `g1/${session}`, projectId: p.id, write: o.write ?? true, name: "Builder" },
        { schemaVersion: 1, requestId: o.requestId ?? crypto.randomUUID(), operation, payload },
      ) as Record<string, unknown>;
    const idea = call("s1", "idea", { expectedRevision: revision(), title: "Notch" }).id;
    const task = (session: string, parent: unknown, title: string, requestId?: string) =>
      call(session, "task", { expectedRevision: revision(), parent, title }, { requestId });
    const review = (session: string, id: unknown) =>
      call(session, "review", {
        id,
        expectedRevision: revision(),
        note: "Measured",
        evidence: "Width 42 mm",
        verification: "Calipers",
        remaining: "None",
      });
    const item = (id: unknown) => workspace(db.get(p.id) as Project).items.get(String(id));

    // Denied: a read grant, no claim, another session's claim and work that takes no tasks.
    expect(
      call(
        "s1",
        "task",
        { expectedRevision: revision(), parent: "PS-1", title: "x" },
        { write: false },
      ),
    ).toMatchObject({ ok: false, reason: "forbidden" });
    expect(task("s1", "PS-1", "Measure")).toMatchObject({ ok: false, reason: "expired" });
    expect(call("s1", "claim", { id: "PS-1", expectedRevision: revision() })).toMatchObject({
      ok: true,
      stage: "Doing",
    });
    expect(task("s2", "PS-1", "Measure")).toMatchObject({ ok: false, reason: "claimed" });
    for (const parent of [epic, marker, done, idea])
      expect(task("s1", parent, "Measure")).toMatchObject({ ok: false, reason: "invalid" });
    expect(task("s1", "LA-1", "Measure")).toMatchObject({ ok: false, reason: "unavailable" });
    expect(task("s1", crypto.randomUUID(), "Measure")).toMatchObject({ reason: "unavailable" });

    // A task goes under the held issue, in its lane and To do, and it is the agent's.
    const first = crypto.randomUUID();
    const made = task("s1", "PS-1", "Measure", first);
    expect(made).toEqual({
      ok: true,
      requestId: first,
      id: first,
      key: "PS-6",
      revision: revision(),
      stage: "To do",
      parent: "PS-1",
    });
    expect(item(first)).toMatchObject({
      kind: "Subtask",
      parent: issue,
      lane: "Next",
      stage: "To do",
      creator: { kind: "Agent", name: "Builder" },
    });
    expect(isAgentTask(db.get(p.id) as Project, first)).toBe(true);
    // Under a task, the claim on the issue above it covers it.
    const nested = task("s1", "PS-6", "Log").id;
    const probe = task("s1", issue, "Probe").id;
    expect(item(nested)).toMatchObject({ parent: first });

    // Listing and inspecting give each item's tier and parent, and an issue's tasks. PS-4 is
    // finished, which a list leaves out until it is asked for (B161).
    const rows = call("s2", "list", {}).items as Record<string, unknown>[];
    expect(rows.map((r) => [r.key, r.tier, r.parent])).toEqual([
      ["PS-1", "owner", null],
      ["PS-2", "owner", null],
      ["PS-3", "owner", null],
      ["PS-5", "owner", null],
      ["PS-6", "agent", "PS-1"],
      ["PS-7", "agent", "PS-6"],
      ["PS-8", "agent", "PS-1"],
    ]);
    expect(call("s2", "inspect", { id: "PS-1" })).toMatchObject({
      tier: "owner",
      parent: null,
      tasks: [
        { key: "PS-6", title: "Measure", stage: "To do" },
        { key: "PS-7", title: "Log", stage: "To do" },
        { key: "PS-8", title: "Probe", stage: "To do" },
      ],
      rollup: { done: 0, inWork: 0, blocked: 0, toDo: 3, total: 3 },
    });
    expect(call("s2", "inspect", { id: "PS-7" })).toMatchObject({
      tier: "agent",
      parent: "PS-6",
      tasks: [],
    });

    // Review closes a task at once from the claim on its issue, keeping the evidence.
    expect(review("s1", "PS-7")).toMatchObject({
      ok: true,
      key: "PS-7",
      stage: "Done",
      claimedUntil: null,
    });
    expect(db.get(p.id)?.history.at(-1)?.work).toMatchObject({
      type: "review",
      item: { id: nested, stage: "Done", lease: null },
      note: expect.stringContaining("Width 42 mm"),
    });
    // Another session can neither take up a task nor close it while the issue's holder
    // has a live claim: the task is that session's work.
    expect(call("s2", "claim", { id: probe, expectedRevision: revision() })).toMatchObject({
      ok: false,
      reason: "claimed",
    });
    expect(review("s2", probe)).toMatchObject({ ok: false, reason: "claimed" });
    expect(review("s1", probe)).toMatchObject({ ok: true, stage: "Done", claimedUntil: null });
    expect(call("s2", "inspect", { id: "PS-1" })).toMatchObject({
      rollup: { done: 2, inWork: 0, blocked: 0, toDo: 1, total: 3 },
    });
    // The issue itself still goes to Review and waits on the owner.
    const sent = review("s1", "PS-1");
    expect(sent).toMatchObject({ ok: true, stage: "Review", claimedUntil: expect.any(String) });
    expect(call("s1", "release", { id: "PS-1", expectedRevision: revision() })).toMatchObject({
      ok: true,
      stage: "Review",
    });
    // With no claim left, a task can be neither added nor closed, but a retry of one made
    // returns the first result.
    expect(review("s1", first)).toMatchObject({ ok: false, reason: "expired" });
    expect(task("s1", "PS-1", "Late")).toMatchObject({ ok: false, reason: "expired" });
    expect(task("s1", "PS-1", "Measure", first)).toEqual(made);
    expect(task("s1", "PS-1", "Other", first)).toMatchObject({
      ok: false,
      reason: "conflict",
      cause: "replayed",
    });
  } finally {
    db.close();
  }
});

test("an agent cannot overwrite the owner's work or add tasks under work the owner took back (B59)", async () => {
  const db = await openCatalog(":memory:");
  try {
    // An idea made into a project saves its work with no request row: a milestone, then Tune.
    const plan = (requestId: string, expected: number, action: object) =>
      db.plan({ requestId, expected, action }, undefined);
    const ideaId = crypto.randomUUID();
    const said = { title: "Pocket Synth", category: "Audio", prompt: "", text: "Two knobs" };
    await plan(ideaId, 0, { type: "idea", ...said });
    const project = { ...preview(db.planning(), ideaId), issues: [{ title: "Tune", lane: "Now" }] };
    const promoted = await plan(crypto.randomUUID(), 1, {
      type: "promote",
      ideaId,
      draft: project,
    });
    const p = db.get(promoted.projectId ?? "") as Project;
    const revision = () => db.get(p.id)?.revision ?? 0;
    const tune = promoted.children?.at(-1) ?? "";
    const doc = promoted.children?.[0] ?? "";
    const owner = (action: Record<string, unknown>, requestId: string = crypto.randomUUID()) => {
      db.work({ projectId: p.id, requestId, expectedRevision: revision(), action }, "owner");
      return requestId;
    };
    const wire = owner({ type: "create", fields: { kind: "Issue", title: "Wire" } });
    const call = (
      session: string,
      operation: string,
      payload: Record<string, unknown>,
      requestId: string = crypto.randomUUID(),
    ) =>
      dispatch(
        db,
        { client: `g1/${session}`, projectId: p.id, write: true, name: "Builder" },
        { schemaVersion: 1, requestId, operation, payload },
      ) as Record<string, unknown>;
    const task = (parent: string, title: string, requestId?: string, session = "s1") =>
      call(session, "task", { expectedRevision: revision(), parent, title }, requestId);
    expect(call("s1", "claim", { id: wire, expectedRevision: revision() })).toMatchObject({
      ok: true,
    });

    // The exploit: a write grant names the owner's issue as its request ID, which list gives it.
    const listed = call("s1", "list", {}).items as Record<string, unknown>[];
    expect(listed.map((r) => r.id)).toContain(tune);
    const before = JSON.stringify(db.get(p.id)?.history);
    const replayed = { ok: false, reason: "conflict", cause: "replayed" };
    // Under work it does not hold, the claim check refuses a new request.
    expect(task(tune, "pwned", tune)).toMatchObject({ ok: false, reason: "expired" });
    // Under work it holds, the item's ID is already used.
    expect(task(wire, "pwned", tune)).toMatchObject(replayed);
    const scope = { scope: "x", acceptance: "y", dependencies: [] };
    expect(
      call("s1", "issue", { expectedRevision: revision(), title: "pwned", ...scope }, tune),
    ).toMatchObject(replayed);
    expect(
      call("s1", "idea", { expectedRevision: revision(), title: "pwned" }, tune),
    ).toMatchObject(replayed);
    expect(JSON.stringify(db.get(p.id)?.history)).toBe(before);
    expect(workspace(db.get(p.id) as Project).items.get(tune)).toMatchObject({
      kind: "Issue",
      title: "Tune",
      stage: "To do",
    });
    // The owner's own writes refuse an existing item or document ID too.
    const create = { type: "create", fields: { kind: "Issue", title: "Again" } };
    expect(() => owner(create, tune)).toThrow("Conflict");
    const draft = { kind: "Design", title: "Other", body: "Three knobs", source: 1 };
    expect(() => owner({ type: "document", fields: draft }, doc)).toThrow("Conflict");
    expect(JSON.stringify(db.get(p.id)?.history)).toBe(before);

    // Take over: Builder makes a task, holds it and lets the issue go; the owner takes the issue.
    const step = crypto.randomUUID();
    const made = task(wire, "Solder", step);
    expect(made).toMatchObject({ ok: true, key: "PS-4", parent: "PS-3" });
    const under = task(step, "Trim").id as string;
    expect(call("s1", "claim", { id: step, expectedRevision: revision() })).toMatchObject({
      ok: true,
    });
    expect(call("s1", "release", { id: wire, expectedRevision: revision() })).toMatchObject({
      ok: true,
    });
    owner({ type: "claim", id: wire, worker: { kind: "Human", name: "Owner" } });
    // No more tasks go anywhere under the owner's issue, even under the task Builder holds.
    expect(task(step, "Polish")).toMatchObject({ ok: false, reason: "claimed" });
    expect(task(wire, "Polish")).toMatchObject({ ok: false, reason: "claimed" });
    // Another session, holding nothing, is refused as well.
    expect(task(step, "Polish", undefined, "s2")).toMatchObject({ ok: false, reason: "claimed" });
    // A retry of a task already made still returns its first result.
    expect(task(wire, "Solder", step)).toEqual({ ...made, revision: made.revision });
    // The tasks Builder holds stay its own to finish.
    const review = (id: string) =>
      call("s1", "review", {
        id,
        expectedRevision: revision(),
        note: "Done",
        evidence: "Photo",
        verification: "Continuity",
        remaining: "None",
      });
    expect(review(under)).toMatchObject({ ok: true, stage: "Done" });
    expect(review(step)).toMatchObject({ ok: true, stage: "Done" });
  } finally {
    db.close();
  }
});

test("agent tasks follow dependencies, holds, reservations and one-write reviews (B59 with B70-B74)", async () => {
  const db = await openCatalog(":memory:");
  try {
    const p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Pocket Synth", key: "PS" },
    });
    const revision = () => db.get(p.id)?.revision ?? 0;
    const owner = (action: Record<string, unknown>) => {
      const requestId = crypto.randomUUID();
      db.work({ projectId: p.id, requestId, expectedRevision: revision(), action }, "owner");
      return requestId;
    };
    const call = (session: string, operation: string, payload: Record<string, unknown>) =>
      dispatch(
        db,
        { client: `g1/${session}`, projectId: p.id, write: true, name: "Builder" },
        { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
      ) as Record<string, unknown>;
    const write = (session: string, operation: string, payload: Record<string, unknown>) =>
      call(session, operation, { expectedRevision: revision(), ...payload });
    const review = (session: string, id: string, more: Record<string, unknown> = {}) =>
      write(session, "review", {
        id,
        note: "Measured",
        evidence: "Width 42 mm",
        verification: "Calipers",
        remaining: "None",
        ...more,
      });
    const item = (id: unknown) => workspace(db.get(p.id) as Project).items.get(String(id));
    const tune = owner({ type: "create", fields: { kind: "Issue", title: "Tune" } });
    const gate = owner({ type: "create", fields: { kind: "Issue", title: "Gate" } });
    const other = owner({ type: "create", fields: { kind: "Issue", title: "Other" } });

    // The issue reserves the core; its own tasks write within it.
    expect(write("s1", "claim", { id: tune, resources: ["src/core"] })).toMatchObject({ ok: true });
    const add = (title: string, more: Record<string, unknown> = {}) =>
      write("s1", "task", { parent: "PS-1", title, ...more }).id as string;
    const measure = add("Measure");
    const probe = add("Probe", { dependencies: [gate] });
    expect(write("s1", "claim", { id: measure, resources: ["src/core/work.ts"] })).toMatchObject({
      ok: true,
      stage: "Doing",
    });
    // Another issue is still refused by both, and names them.
    expect(write("s2", "claim", { id: other, resources: ["SRC/core/work.ts"] })).toMatchObject({
      ok: false,
      reason: "reserved",
      reservedBy: [
        { key: "PS-1", resource: "src/core" },
        { key: "PS-4", resource: "src/core/work.ts" },
      ],
    });
    expect(call("s1", "inspect", { id: measure })).not.toHaveProperty("reservedBy");

    // A task waits for its prerequisite to be Done, not in Review.
    owner({ type: "claim", id: gate, worker: { kind: "Human", name: "Owner" } });
    owner({ type: "review", id: gate, note: "Ready", release: true });
    expect(item(gate)?.stage).toBe("Review");
    expect(write("s1", "claim", { id: probe })).toMatchObject({
      ok: false,
      reason: "blocked",
      blockedBy: [{ key: "PS-2", stage: "Review" }],
    });
    expect(call("s1", "inspect", { id: tune })).toMatchObject({
      rollup: { done: 0, inWork: 1, blocked: 1, toDo: 0, total: 2 },
    });

    // Review closes a task at once and comes before release and candidate: the task's
    // claim and reservation end, the claim on the issue stays, and the candidate is kept.
    expect(review("s1", measure, { release: true, candidate: "8c1941c" })).toMatchObject({
      ok: true,
      stage: "Done",
      claimedUntil: null,
    });
    expect(item(measure)).toMatchObject({ stage: "Done", lease: null, candidate: "8c1941c" });
    expect(call("s1", "inspect", { id: measure })).not.toHaveProperty("reserved");
    expect(call("s1", "inspect", { id: tune })).toMatchObject({ mine: true, reserved: true });

    // The owner holds the issue. Its holder carries on: it adds and closes tasks.
    owner({ type: "hold", id: tune, reason: "Wait for the new board" });
    const log = add("Log");
    expect(item(log)).toMatchObject({ stage: "To do", parent: tune });
    expect(write("s1", "claim", { id: log })).toMatchObject({ ok: true, stage: "Doing" });
    expect(write("s1", "release", { id: log, note: "Paused" })).toMatchObject({ ok: true });
    // Nobody else takes a task under the issue up while its holder's claim is live.
    expect(write("s2", "claim", { id: log })).toMatchObject({ ok: false, reason: "claimed" });
    expect(review("s1", log)).toMatchObject({ ok: true, stage: "Done" });
    const tidy = add("Tidy");
    // A hold on the task itself refuses its close, as it refuses every move to Done.
    const trim = add("Trim");
    owner({ type: "hold", id: trim, reason: "Not this one" });
    expect(review("s1", trim)).toMatchObject({ ok: false, reason: "held", hold: "Not this one" });
    // Once the holder lets the issue go, no more tasks go under it.
    expect(write("s1", "release", { id: tune })).toMatchObject({ ok: true });
    expect(write("s1", "task", { parent: "PS-1", title: "Late" })).toMatchObject({
      ok: false,
      reason: "expired",
    });
    expect(write("s1", "claim", { id: tune })).toMatchObject({ ok: false, reason: "held" });
    // Only a live claim on the held issue carries on, so now nobody takes its tasks up,
    // its former holder included, and each refusal says why.
    for (const session of ["s1", "s2"])
      expect(write(session, "claim", { id: tidy })).toMatchObject({
        ok: false,
        reason: "held",
        hold: "Wait for the new board",
      });
  } finally {
    db.close();
  }
});

test("only the session that holds the work shares its reservation or works under its hold (B59 with B70, B72)", async () => {
  const db = await openCatalog(":memory:");
  try {
    const p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Pocket Synth", key: "PS" },
    });
    const revision = () => db.get(p.id)?.revision ?? 0;
    const owner = (action: Record<string, unknown>) => {
      const requestId = crypto.randomUUID();
      db.work({ projectId: p.id, requestId, expectedRevision: revision(), action }, "owner");
      return requestId;
    };
    // A is g1/s1. B is another grant, and g1/s2 another session of A's grant.
    const call = (client: string, operation: string, payload: Record<string, unknown>) =>
      dispatch(
        db,
        { client, projectId: p.id, write: true, name: client.startsWith("g1") ? "A" : "B" },
        { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
      ) as Record<string, unknown>;
    const write = (client: string, operation: string, payload: Record<string, unknown>) =>
      call(client, operation, { expectedRevision: revision(), ...payload });
    const review = (client: string, id: string) =>
      write(client, "review", { id, note: "n", evidence: "e", verification: "v", remaining: "r" });
    const add = (client: string, parent: string, title: string) =>
      write(client, "task", { parent, title }).id as string;
    const row = (client: string, id: string) =>
      (call(client, "list", {}).items as Record<string, unknown>[]).find((r) => r.id === id);
    const [A, B, A2] = ["g1/s1", "g2/s9", "g1/s2"];

    // A holds the issue and its task. Nobody else takes the task up, or closes A's tasks
    // through it, while A's claim is live, even writing within the issue's files.
    const tune = owner({ type: "create", fields: { kind: "Issue", title: "Tune" } });
    expect(write(A, "claim", { id: tune, resources: ["src/core"] })).toMatchObject({ ok: true });
    const step = add(A, "PS-1", "Step");
    const sub = add(A, step, "Sub-step");
    const spare = add(A, "PS-1", "Spare");
    for (const other of [B, A2]) {
      expect(write(other, "claim", { id: step, resources: ["src/core/work.ts"] })).toMatchObject({
        ok: false,
        reason: "claimed",
      });
      expect(review(other, sub)).toMatchObject({ ok: false, reason: "claimed" });
    }
    expect(write(A, "claim", { id: step, resources: ["src/core/work.ts"] })).toMatchObject({
      ok: true,
    });
    expect(row(B, step)).not.toHaveProperty("reservedBy");

    // A lets the issue go but its task keeps the files under A's live claim. B cannot take
    // the issue over them.
    expect(write(A, "release", { id: tune })).toMatchObject({ ok: true });
    expect(write(B, "claim", { id: tune, resources: ["src/core/work.ts"] })).toMatchObject({
      ok: false,
      reason: "reserved",
      reservedBy: [{ key: "PS-2", resource: "src/core/work.ts" }],
    });
    // With no live claim on the issue, a task shares its files with whoever claims it.
    expect(write(A2, "claim", { id: spare, resources: ["src/core/x.ts"] })).toMatchObject({
      ok: true,
    });
    // Back in To do, nobody will claim the issue for sure: reads, the inspector and
    // dispatch all name the tasks whose live claims hold its files.
    owner({
      type: "edit",
      id: tune,
      fields: { kind: "Issue", title: "Tune", stage: "To do", resources: ["src/core"] },
    });
    const fresh = db.get(p.id) as Project;
    const { items } = workspace(fresh);
    expect(reservedBy(items.get(tune) as never, items, sharing(fresh)).map((r) => r.id)).toEqual([
      step,
      spare,
    ]);
    expect(readyToDispatch([fresh], () => 0).map((r) => r.item.id)).not.toContain(tune);
    expect(row(A, tune)).toMatchObject({ reservedBy: [{ key: "PS-2" }, { key: "PS-4" }] });
    // A shares with its own task, but A2's live claim on the other one is another session's.
    expect(write(A, "claim", { id: tune })).toMatchObject({
      ok: false,
      reason: "reserved",
      reservedBy: [{ key: "PS-4", resource: "src/core/x.ts" }],
    });
    expect(write(A2, "release", { id: spare })).toMatchObject({ ok: true });
    expect(write(A, "claim", { id: tune })).toMatchObject({ ok: true });

    // Holds: a hold refuses new claims beneath it, except by the session holding the live
    // claim on the held item, and a task's row reports the hold above it.
    owner({ type: "hold", id: tune, reason: "Wait for the board" });
    const wire = add(A, "PS-1", "Wire");
    expect(row(B, wire)).toMatchObject({ hold: "Wait for the board" });
    expect(row(A, wire)).toMatchObject({ hold: "Wait for the board" });
    expect(write(A, "claim", { id: wire })).toMatchObject({ ok: true });
    // The owner holds A's task itself: A cannot claim it, close it or work round it by
    // adding a task beneath it, since A's claim in hand sits above the held task.
    const calibrate = add(A, "PS-1", "Calibrate");
    owner({ type: "hold", id: calibrate, reason: "Not this one" });
    expect(write(A, "claim", { id: calibrate })).toMatchObject({ ok: false, reason: "held" });
    expect(write(A, "task", { parent: calibrate, title: "Calibrate, really" })).toMatchObject({
      ok: false,
      reason: "held",
      hold: "Not this one",
    });
    expect(review(A, calibrate)).toMatchObject({ ok: false, reason: "held" });
    // A task A claimed before the owner held it: A's claim sits at the held item, so it
    // carries on beneath, though the task itself cannot be closed while held.
    owner({ type: "hold", id: wire, reason: "Check the pinout" });
    const pin = add(A, wire, "Pin 4");
    expect(review(A, pin)).toMatchObject({ ok: true, stage: "Done" });
    expect(review(A, wire)).toMatchObject({ ok: false, reason: "held", hold: "Check the pinout" });
    // A lets the held issue go. A's live claim on a task below it keeps working there, but a
    // new claim beneath the held issue is refused, A's included.
    expect(write(A, "release", { id: tune })).toMatchObject({ ok: true });
    const late = write(A, "task", { parent: step, title: "Late" });
    expect(late).toMatchObject({ ok: true, stage: "To do" });
    expect(review(A, late.id as string)).toMatchObject({ ok: true, stage: "Done" });
    expect(review(A, sub)).toMatchObject({ ok: true, stage: "Done" });
    expect(write(A, "progress", { id: step, note: "Still measuring" })).toMatchObject({
      ok: true,
    });
    for (const session of [A, B])
      expect(write(session, "claim", { id: spare })).toMatchObject({
        ok: false,
        reason: "held",
        hold: "Wait for the board",
      });
  } finally {
    db.close();
  }
});

test("a new session takes up an issue and its task once the old session's claims lapse (B59 with B72)", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const db = await openCatalog(":memory:");
  try {
    const p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Pocket Synth", key: "PS" },
    });
    const revision = () => db.get(p.id)?.revision ?? 0;
    const tune = crypto.randomUUID();
    db.work(
      {
        projectId: p.id,
        requestId: tune,
        expectedRevision: revision(),
        action: { type: "create", fields: { kind: "Issue", title: "Tune" } },
      },
      "owner",
    );
    const write = (client: string, operation: string, payload: Record<string, unknown>) =>
      dispatch(
        db,
        { client, projectId: p.id, write: true, name: "Builder" },
        {
          schemaVersion: 1,
          requestId: crypto.randomUUID(),
          operation,
          payload: { expectedRevision: revision(), ...payload },
        },
      ) as Record<string, unknown>;
    expect(write("g1/s1", "claim", { id: tune, resources: ["src/core"] })).toMatchObject({
      ok: true,
    });
    const step = write("g1/s1", "task", { parent: "PS-1", title: "Step" }).id as string;
    expect(write("g1/s1", "claim", { id: step, resources: ["src/core/a.ts"] })).toMatchObject({
      ok: true,
    });
    // While the first session's claims are live, a second one is refused both.
    expect(write("g1/s2", "claim", { id: tune })).toMatchObject({ ok: false, reason: "claimed" });
    expect(write("g1/s2", "claim", { id: step })).toMatchObject({ ok: false, reason: "claimed" });
    // The first session ends and its leases lapse. Both reservations stay, but neither
    // refuses the next session, which takes up the issue and then the task.
    vi.setSystemTime(Date.now() + leaseMs + 1000);
    expect(write("g1/s2", "claim", { id: tune, resources: ["src/core"] })).toMatchObject({
      ok: true,
      stage: "Doing",
    });
    expect(write("g1/s2", "claim", { id: step, resources: ["src/core/a.ts"] })).toMatchObject({
      ok: true,
      stage: "Doing",
    });
  } finally {
    db.close();
    vi.useRealTimers();
  }
});

test("the owner takes over an agent's issue or task over its files, and a hold never interrupts a live claim (B59 with B70, B72)", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const db = await openCatalog(":memory:");
  try {
    const p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Pocket Synth", key: "PS" },
    });
    const start = Date.now();
    const clock = (minutes: number) => vi.setSystemTime(start + minutes * 60_000);
    const revision = () => db.get(p.id)?.revision ?? 0;
    // The owner's own path: no agent name, as the desktop's owner IPC writes.
    const owner = (action: Record<string, unknown>) => {
      const requestId = crypto.randomUUID();
      try {
        db.work(
          { projectId: p.id, requestId, expectedRevision: revision(), action },
          "desktop-owner",
        );
        return { ok: true, id: requestId };
      } catch (e) {
        return { ok: false, reason: (e as { reason?: string }).reason, id: requestId };
      }
    };
    const write = (client: string, operation: string, payload: Record<string, unknown>) =>
      dispatch(
        db,
        { client, projectId: p.id, write: true, name: client.split("/")[0] },
        {
          schemaVersion: 1,
          requestId: crypto.randomUUID(),
          operation,
          payload: { expectedRevision: revision(), ...payload },
        },
      ) as Record<string, unknown>;
    const review = (client: string, id: string) =>
      write(client, "review", { id, note: "n", evidence: "e", verification: "v", remaining: "r" });
    const takeOver = (id: string) =>
      owner({ type: "claim", id, worker: { kind: "Human", name: "Owner" } });
    const item = (id: string) => workspace(db.get(p.id) as Project).items.get(id);
    const issue = (title: string) => owner({ type: "create", fields: { kind: "Issue", title } }).id;
    const [A, B] = ["g1/s1", "g2/s9"];

    // The issue case: A renews only its task, so its claim on the issue lapses. Another
    // agent is refused by the task's live reservation; the owner's Take over is not.
    const tune = issue("Tune");
    write(A, "claim", { id: tune, resources: ["src"] });
    const measure = write(A, "task", { parent: "PS-1", title: "Measure" }).id as string;
    write(A, "claim", { id: measure, resources: ["src/a.ts"] });
    clock(20);
    write(A, "progress", { id: measure, note: "Halfway" });
    clock(40);
    expect(write(B, "claim", { id: tune })).toMatchObject({
      ok: false,
      reason: "reserved",
      reservedBy: [{ key: "PS-2", resource: "src/a.ts" }],
    });
    expect(takeOver(tune)).toMatchObject({ ok: true });
    expect(item(tune)?.lease?.client).toBe("desktop-owner");
    // Taking over ends nothing else: the task A holds stays its own to finish.
    expect(item(measure)?.lease?.client).toBe(A);
    expect(review(A, measure)).toMatchObject({ ok: true, stage: "Done" });

    // The task case: A renews only the issue, so its claim on the task lapses. Another
    // agent is refused while A's claim above is live; the owner's Take over is not.
    const gate = issue("Gate");
    write(A, "claim", { id: gate, resources: ["lib"] });
    const wire = write(A, "task", { parent: "PS-3", title: "Wire" }).id as string;
    write(A, "claim", { id: wire, resources: ["lib/x.ts"] });
    clock(65);
    write(A, "progress", { id: gate, note: "Still on it" });
    clock(80);
    expect(write(B, "claim", { id: wire })).toMatchObject({ ok: false, reason: "claimed" });
    expect(takeOver(wire)).toMatchObject({ ok: true });
    expect(item(wire)?.lease?.client).toBe("desktop-owner");
    expect(item(gate)?.lease?.client).toBe(A);
    // A live claim is still not taken over, as before.
    expect(takeOver(gate)).toMatchObject({ ok: false, reason: "claimed" });
    // The owner reads who works on it, but only while that claim runs.
    const names = (id: string) => refusalText(db.get(p.id) as Project, id, "claimed");
    expect(names(gate)).toBe(
      "Nothing was saved, because g1 is working on PS-3 right now. Wait until g1 is done, or open PS-3 and take over first.",
    );
    expect(names(wire)).toBeUndefined();

    // A hold never interrupts a live claim: A's claims on its tasks outlive its claim on
    // the issue, and the owner holds the issue. A still reports, closes and releases them.
    const pads = issue("Pads");
    write(A, "claim", { id: pads, resources: ["pads"] });
    const one = write(A, "task", { parent: "PS-5", title: "One" }).id as string;
    const two = write(A, "task", { parent: "PS-5", title: "Two" }).id as string;
    write(A, "claim", { id: one, resources: ["pads/one"] });
    write(A, "claim", { id: two, resources: ["pads/two"] });
    clock(100);
    write(A, "progress", { id: one, note: "Going" });
    write(A, "progress", { id: two, note: "Going" });
    clock(120);
    expect(owner({ type: "hold", id: pads, reason: "Not yet" })).toMatchObject({ ok: true });
    expect(write(A, "progress", { id: one, note: "Nearly" })).toMatchObject({ ok: true });
    const below = write(A, "task", { parent: one, title: "Below" });
    expect(below).toMatchObject({ ok: true });
    expect(review(A, below.id as string)).toMatchObject({ ok: true, stage: "Done" });
    expect(review(A, one)).toMatchObject({ ok: true, stage: "Done" });
    expect(write(A, "release", { id: two })).toMatchObject({ ok: true });
    // A new claim beneath the held issue is refused, A's own included.
    expect(write(A, "claim", { id: two })).toMatchObject({
      ok: false,
      reason: "held",
      hold: "Not yet",
    });
    // The owner's surfaces say which item is on hold, and which holds the files.
    const fresh = db.get(p.id) as Project;
    expect(refusalText(fresh, two, "held")).toBe(
      "Nothing was saved, because PS-5, above PS-7, is on hold: “Not yet”. Take PS-5 off hold first.",
    );
    const late = issue("Late");
    owner({ type: "edit", id: late, fields: { kind: "Issue", title: "Late", resources: ["src"] } });
    expect(takeOver(late)).toMatchObject({ ok: false, reason: "reserved" });
    expect(refusalText(db.get(p.id) as Project, late, "reserved")).toBe(
      "Nothing was saved, because PS-1 is in progress and changes “src”, which PS-9 changes too. Finish PS-1 first, move it back to To do, or open it and release its files.",
    );
  } finally {
    db.close();
    vi.useRealTimers();
  }
});

test("a paused agent cannot add a task (B59)", async () => {
  const db = await openCatalog(":memory:");
  const sessions = new Sessions(db, () => {
    throw Error("unexpected");
  });
  try {
    const p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Pocket Synth", key: "PS" },
    });
    const id = crypto.randomUUID();
    db.work(
      {
        projectId: p.id,
        requestId: id,
        expectedRevision: 1,
        action: { type: "create", fields: { kind: "Issue", title: "Tune" } },
      },
      "owner",
    );
    const grant = await sessions.open({
      type: "grant",
      name: "Builder",
      projectId: p.id,
      write: true,
    });
    const call = (operation: string, payload: Record<string, unknown>) =>
      callOwner(grant.secret, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation,
        payload,
        session: "s1",
      });
    expect(await call("claim", { id, expectedRevision: 2 })).toMatchObject({ ok: true });
    const add = { expectedRevision: 3, parent: "PS-1", title: "Measure" };
    sessions.pause(true);
    expect(await call("task", add)).toMatchObject({ ok: false, reason: "paused" });
    expect(sessions.status().events[0]).toMatchObject({ action: "task", status: "Paused" });
    sessions.pause(false);
    expect(await call("task", add)).toMatchObject({ ok: true, key: "PS-2", parent: "PS-1" });
  } finally {
    sessions.close();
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
    // Pull requests are the window's only (B67): no agent makes Hub ask GitHub, or says yes to it.
    const own = { projectId: scopedProject.id };
    for (const input of [
      { type: "allow", ...own },
      { type: "forget", ...own },
      { type: "link", ...own, revision: 1, repo: "demo/sample" },
    ])
      expect(await call("desktop", { method: "pulls", input })).toMatchObject({ ok: false });
    // Nor does one see, save or remove a GitHub key.
    for (const input of [
      { type: "list" },
      { type: "save", account: "demo" },
      { type: "remove", account: "demo" },
    ])
      expect(await call("desktop", { method: "githubKeys", input })).toMatchObject({ ok: false });
    // Nor does one join a server, or let in or remove a computer (B103).
    for (const input of [
      { type: "status" },
      { type: "join", address: "https://hub.example.com", name: "Desk" },
      { type: "approve", code: "0000-0000-0000" },
      { type: "leave" },
    ])
      expect(await call("desktop", { method: "server", input })).toMatchObject({ ok: false });
    for (const method of ["pulls", "githubKeys", "server"])
      expect(await call("schema", { method })).toMatchObject({ ok: false });
    // Docs from linked folders are the window's only (B66): no client method reads files.
    expect(
      await call("desktop", {
        method: "docs",
        input: { type: "list", projectId: scopedProject.id },
      }),
    ).toMatchObject({ ok: false });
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
