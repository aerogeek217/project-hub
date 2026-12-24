import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { harnessSource } from "../apps/desktop/harness";
import type { Project } from "../packages/contracts";
import {
  type HarnessSession,
  type HarnessSource,
  harnessState,
  inert,
} from "../packages/contracts/harness";
import { focus } from "../packages/core/focus";
import {
  groupRows,
  HarnessInvalid,
  holderLane,
  holdsFor,
  inside,
  linkCounts,
  linkSessions,
  presence,
  pruneLinks,
  readHealth,
  readSnapshot,
  type SessionLink,
  sessionBoard,
  sessionRows,
  sessionViews,
} from "../packages/core/harness";
import { itemKeys } from "../packages/core/keys";
import { workspace } from "../packages/core/work";
import { getJson, HarnessUnavailable } from "../packages/platform/harness";
import { openCatalog } from "../packages/sqlite";

/* Synthetic Agent Lookout answers. No real harness, machine or Agent Lookout. */
const now = 1_800_000_000_000;
function lookoutSession(over: Record<string, unknown> = {}) {
  return {
    id: "claude-code:00000000-0000-4000-8000-000000000001",
    source: "claude-code",
    surface: "vscode",
    name: "checkout-flow",
    cwd: "/work/storefront",
    project: "storefront",
    git: { branch: "checkout-flow", repository: { id: "ad1b8c7a6a7a8b36", name: "storefront" } },
    status: "working",
    startedAt: now - 3_600_000,
    statusSince: now - 600_000,
    tokens: { input: 1, cached: 0, output: 1 },
    links: { open: "vscode://file/work" },
    jump: { kind: "tmux", place: "%1" },
    stop: { how: "signal", key: "k" },
    pid: 42,
    stale: false,
    ...over,
  };
}
function lookoutSnapshot(sessions: unknown[] = [lookoutSession()]) {
  return {
    generatedAt: now,
    sources: [
      {
        id: "claude-code",
        label: "Claude Code",
        state: "ok",
        checkedAt: now,
        capabilities: { "needs-you": { level: "yes" }, tokens: { level: "partly", reason: "x" } },
      },
      {
        id: "codex",
        label: "Codex",
        state: "ok",
        checkedAt: now,
        machine: "build-box",
        detail: "Read over SSH \u0007 at 10:02",
        advice: "x".repeat(300),
        capabilities: {
          "needs-you": { level: "no", reason: "Not recorded" },
          "quiet-for": { level: "partly", reason: "Only while the log grows" },
          status: { level: "maybe" },
        },
      },
    ],
    sessions,
    answering: {},
    timeRules: {},
    quiet: false,
  };
}
const unknown = { level: "unknown" as const };
const source = (id: string, label: string, reportsWaits: boolean): HarnessSource => ({
  id,
  label,
  state: "ok",
  reportsWaits,
  capabilities: { status: unknown, needsYou: unknown, quietFor: unknown },
});
const session = (over: Partial<HarnessSession> = {}): HarnessSession => ({
  id: "s1",
  source: "claude-code",
  name: "session",
  cwd: null,
  status: "working",
  startedAt: now - 60_000,
  statusSince: now - 60_000,
  stale: false,
  ...over,
});

test("snapshots keep only the fields Hub uses and render other programs' text inert", () => {
  const long = `${"x".repeat(300)}`;
  const read = readSnapshot(
    lookoutSnapshot([
      lookoutSession({ name: "a\u202Eevil\u0007 name", status: "rebooting" }),
      lookoutSession({
        id: "codex:2",
        source: "codex",
        name: long,
        status: "needs-you",
        waitingReason: "permission",
        waitingText: "Run: rm -rf /\nnow",
      }),
      lookoutSession({ id: "codex:2", name: "duplicate" }),
    ]),
  );
  expect(read.sessions).toHaveLength(2);
  const [first, second] = read.sessions;
  expect(first).toEqual({
    id: "claude-code:00000000-0000-4000-8000-000000000001",
    source: "claude-code",
    surface: "vscode",
    name: "a evil name",
    cwd: "/work/storefront",
    branch: "checkout-flow",
    status: "unknown",
    startedAt: now - 3_600_000,
    statusSince: now - 600_000,
    stale: false,
  });
  expect(second?.name).toHaveLength(120);
  expect(second?.waitingText).toBe("Run: rm -rf / now");
  expect(JSON.stringify(read)).not.toMatch(/tokens|vscode:|tmux|signal|"pid"/);
  expect(read.sources.map((s) => s.reportsWaits)).toEqual([true, false]);
  // B31: remote machine cards and what each source can report, with reasons.
  expect(read.sources[0]?.capabilities).toEqual({
    status: { level: "unknown" },
    needsYou: { level: "yes" },
    quietFor: { level: "unknown" },
  });
  expect(read.sources[1]).toMatchObject({
    machine: "build-box",
    detail: "Read over SSH at 10:02",
    capabilities: {
      status: { level: "unknown" },
      needsYou: { level: "no", reason: "Not recorded" },
      quietFor: { level: "partly", reason: "Only while the log grows" },
    },
  });
  expect(read.sources[1]?.advice).toHaveLength(200);
  expect(harnessState.safeParse({ ...baseState, ...read, state: "ok" }).success).toBe(true);
  expect(inert("  tab\there  ", 5)).toBe("tab …");
  for (const bad of [
    null,
    [],
    { ...lookoutSnapshot(), generatedAt: "now" },
    { ...lookoutSnapshot(), sessions: {} },
    lookoutSnapshot([{ ...lookoutSession(), id: 7 }]),
    lookoutSnapshot([{ ...lookoutSession(), statusSince: "yesterday" }]),
    lookoutSnapshot(Array.from({ length: 1001 }, () => lookoutSession())),
  ])
    expect(() => readSnapshot(bad)).toThrow(HarnessInvalid);
  expect(readHealth({ ok: true, version: "0.2.32", extra: 1 })).toBe("0.2.32");
  expect(() => readHealth({ ok: false, version: "1" })).toThrow(HarnessInvalid);
  expect(() => readHealth("<html>")).toThrow(HarnessInvalid);
});
const baseState = {
  enabled: true,
  port: 4777,
  platform: "linux",
  links: {},
  local: { enabled: false, decided: true, folders: { claude: "", codex: "" } },
};

async function catalog() {
  const db = await openCatalog(":memory:");
  const make = (title: string, key: string) =>
    db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title, key },
    });
  const add = (p: Project, title: string, kind: "Issue" | "Epic" = "Issue", parent?: string) => {
    db.work(
      {
        projectId: p.id,
        requestId: crypto.randomUUID(),
        expectedRevision: (db.get(p.id) as Project).revision,
        action: {
          type: "create",
          fields: {
            kind,
            title,
            ...(parent ? { parent } : {}),
            ...(kind === "Issue" ? { lane: "Now" } : {}),
          },
        },
      },
      "owner",
    );
    const items = [...workspace(db.get(p.id) as Project).items.values()];
    return items.find((i) => i.title === title)?.id as string;
  };
  return { db, make, add };
}
const located = (p: Project, path: string, platform = "linux"): Project => ({
  ...p,
  locations: [
    {
      id: crypto.randomUUID(),
      kind: "git",
      path,
      platform,
      rootDevice: "1",
      device: "1",
      fileId: crypto.randomUUID(),
    },
  ],
});

test("sessions link by key, then ID prefix, then folder, then manual link", async () => {
  const { db, make, add } = await catalog();
  try {
    const synth = make("Pocket Synth", "PS");
    add(synth, "Filter");
    const sweep = add(synth, "Filter sweep");
    const lamp = make("Fold Desk Lamp", "FDL");
    const hinge = add(lamp, "Hinge");
    // Renaming keeps the old prefix as an alias.
    const renamed = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      id: lamp.id,
      expectedRevision: (db.get(lamp.id) as Project).revision,
      fields: { title: "Fold Desk Lamp", key: "LAMP" },
    });
    const projects = [
      located(db.get(synth.id) as Project, "/work/synth"),
      located(renamed, "C:\\Work\\Lamp", "win32"),
    ];
    const sessions = [
      session({ id: "key", branch: "feature/ps-2-filter-sweep", cwd: "/work/lamp" }),
      session({ id: "alias", name: "fdl-1 hinge work" }),
      session({ id: "id", branch: `fix-${hinge.slice(0, 8)}` }),
      session({ id: "folder", cwd: "/work/synth/firmware/" }),
      session({ id: "sibling", cwd: "/work/synthesizer" }),
      session({ id: "remote", cwd: "/work/synth", machine: "devbox" }),
      session({ id: "unknown-key", branch: "zz-9-nothing" }),
      session({ id: "manual" }),
      session({ id: "stale-manual" }),
    ];
    const links = linkSessions(
      sessions,
      projects,
      {
        manual: { projectId: synth.id },
        "stale-manual": { projectId: "gone" },
        key: { projectId: lamp.id },
      },
      "linux",
    );
    expect(links.get("key")).toEqual({ projectId: synth.id, itemId: sweep, by: "key" });
    expect(links.get("alias")).toEqual({ projectId: lamp.id, itemId: hinge, by: "key" });
    expect(links.get("id")).toEqual({ projectId: lamp.id, itemId: hinge, by: "id" });
    expect(links.get("folder")).toEqual({ projectId: synth.id, by: "folder" });
    expect(links.get("manual")).toEqual({ projectId: synth.id, by: "manual" });
    for (const id of ["sibling", "remote", "unknown-key", "stale-manual"])
      expect(links.has(id)).toBe(false);
    expect(itemKeys(db.get(synth.id) as Project).get(sweep)).toBe("PS-2");

    // Windows folders compare case-insensitively with either separator.
    const win = linkSessions(
      [
        session({ id: "w", cwd: "c:/work/lamp/src" }),
        session({ id: "x", cwd: "C:\\Work\\Lampshade" }),
      ],
      projects,
      {},
      "win32",
    );
    expect(win.get("w")).toEqual({ projectId: lamp.id, by: "folder" });
    expect(win.has("x")).toBe(false);
    expect(inside("/a/b", "/a/b/", "linux")).toBe(true);
    expect(inside("/A/b", "/a/b", "linux")).toBe(false);
    expect(
      pruneLinks({ a: { projectId: "p" }, b: { projectId: "p" } }, [session({ id: "a" })]),
    ).toEqual({
      a: { projectId: "p" },
    });
  } finally {
    db.close();
  }
});

test("Needs you only when reported; other sources show quiet time, never a guessed wait", async () => {
  const waits = { reportsWaits: true };
  const quiet = { reportsWaits: false };
  expect(
    presence(session({ status: "needs-you", waitingReason: "permission" }), waits, now),
  ).toEqual({
    text: "Waiting for your permission",
    needsYou: true,
  });
  const waiting = (waitingReason?: "question" | "other") =>
    presence(session({ status: "needs-you", ...(waitingReason && { waitingReason }) }), waits, now);
  expect(waiting("question").text).toBe("Waiting for your answer");
  // Hub has no word for what else a session waits for, so it names nothing.
  expect(waiting("other").text).toBe("Waiting for you");
  expect(waiting().text).toBe("Waiting for you");
  expect(presence(session({ statusSince: now - 600_000 }), waits, now).text).toBe(
    "Working for 10 min",
  );
  const codex = session({
    source: "codex",
    statusSince: now - 7_200_000,
    lastWriteAt: now - 720_000,
  });
  expect(presence(codex, quiet, now)).toEqual({
    text: "Working, quiet for 12 min",
    needsYou: false,
  });
  expect(
    presence(session({ status: "idle", statusSince: now - 3 * 86_400_000 }), undefined, now).text,
  ).toBe("Idle, quiet for 3 d");
  expect(presence(session({ status: "finished" }), quiet, now).text).toBe("Finished 1 min ago");
  expect(presence(session({ status: "unknown" }), waits, now).text).toBe("Status unknown");
  expect(presence(session({ statusSince: now - 5_000 }), waits, now).text).toBe(
    "Working for under a minute",
  );

  // Focus shows a linked session as the holder, amber only for a reported wait.
  const { db, make, add } = await catalog();
  try {
    const p0 = make("Pocket Synth", "PS");
    const epic = add(p0, "Audio", "Epic");
    const filter = add(p0, "Filter", "Issue", epic);
    const p = db.get(p0.id) as Project;
    const state = {
      sources: [source("claude-code", "Claude Code", true), source("codex", "Codex", false)],
      sessions: [
        session({
          id: "a",
          source: "codex",
          name: "Quiet agent",
          branch: "ps-2",
          lastWriteAt: now - 900_000,
        }),
      ],
    };
    const links = linkSessions(state.sessions, [p], {}, "linux");
    const rank = () => 0;
    let view = focus(p, rank, new Date(now), holdsFor(p.id, state, links, now));
    expect(view.areas[0]?.current).toMatchObject({
      item: { id: filter },
      who: { kind: "Agent", name: "Quiet agent" },
      waiting: false,
    });
    expect(view.sessionsWaiting).toBe(0);
    expect(view.sessions[0]?.text).toBe("Working, quiet for 15 min");
    state.sessions.push(
      session({
        id: "b",
        name: "Asking agent",
        branch: "ps-2",
        status: "needs-you",
        waitingText: "Edit: src/a.ts",
      }),
    );
    const more = linkSessions(state.sessions, [p], {}, "linux");
    view = focus(p, rank, new Date(now), holdsFor(p.id, state, more, now));
    expect(view.areas[0]?.current).toMatchObject({ who: { name: "Asking agent" }, waiting: true });
    expect(view.sessionsWaiting).toBe(1);
    expect(view.sessions.map((s) => s.id)).toEqual(["b", "a"]);
    expect(holdsFor("other", state, more, now)).toEqual([]);
  } finally {
    db.close();
  }
});

test("the Sessions page orders waits, labels quiet sources and groups the rest (B31)", () => {
  const state = {
    sources: [source("claude-code", "Claude Code", true), source("codex", "Codex", false)],
    sessions: [
      session({ id: "w1", name: "Short wait", status: "needs-you", statusSince: now - 60_000 }),
      session({ id: "w2", name: "Long wait", status: "needs-you", statusSince: now - 900_000 }),
      session({ id: "q1", source: "codex", name: "Busy", lastWriteAt: now - 120_000 }),
      session({ id: "q2", source: "codex", name: "Silent", lastWriteAt: now - 1_800_000 }),
      session({ id: "q3", source: "codex", name: "Quietish", lastWriteAt: now - 660_000 }),
      session({ id: "i1", source: "codex", name: "Resting", status: "idle", machine: "box" }),
      session({ id: "s1", name: "Old", status: "finished", stale: true }),
    ],
  };
  const links = new Map<string, SessionLink>([
    ["w1", { projectId: "p1", by: "key" }],
    ["q2", { projectId: "p1", by: "manual" }],
    ["i1", { projectId: "p2", by: "folder" }],
  ]);
  const rows = sessionRows(state, links, now);
  const board = sessionBoard(rows, now);
  expect(board.needsYou.map((r) => r.session.id)).toEqual(["w2", "w1"]);
  // Quiet only for working sessions of sources that cannot report waits, ten minutes or more.
  expect(board.quiet.map((r) => r.session.id)).toEqual(["q2", "q3"]);
  expect(board.quiet[0]?.presence).toEqual({ text: "Working, quiet for 30 min", needsYou: false });
  expect(rows.find((r) => r.session.id === "w1")?.quietMs).toBeNull();
  expect(rows.find((r) => r.session.id === "i1")?.quietMs).toBeNull();

  const titles = new Map([
    ["p1", "Pocket Synth"],
    ["p2", "Desk Lamp"],
  ]);
  const byProject = groupRows(rows, "project", titles);
  expect(byProject.map((g) => g.label)).toEqual(["Desk Lamp", "Pocket Synth", "Not linked"]);
  expect(byProject[2]?.rows.map((r) => r.session.id).at(-1)).toBe("s1");
  expect(groupRows(rows, "machine", titles).map((g) => g.label)).toEqual(["box", "This computer"]);
  expect(groupRows(rows, "status", titles).map((g) => g.label)).toEqual([
    "Finished",
    "Idle",
    "Waiting for you",
    "Working",
  ]);
  const byHarness = groupRows(rows, "harness", titles);
  expect(byHarness.map((g) => [g.label, g.rows.length])).toEqual([
    ["Claude Code", 3],
    ["Codex", 4],
  ]);
  // Linked first, unlinked next, stale last.
  expect(byHarness[0]?.rows.map((r) => r.session.id)).toEqual(["w1", "w2", "s1"]);
  expect(linkCounts(links)).toEqual({ key: 1, id: 0, folder: 1, manual: 1 });
});

/* A deterministic fake Agent Lookout on an ephemeral loopback port. */
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});
type Route = (res: ServerResponse, path: string) => void;
async function fake(route: Route) {
  const seen: { path: string; host?: string; body: string; cookie?: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      seen.push({ path: req.url ?? "", host: req.headers.host, body, cookie: req.headers.cookie });
      route(res, req.url ?? "");
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { port: (server.address() as AddressInfo).port, seen };
}
const json = (res: ServerResponse, value: unknown) => {
  res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
};
const lookout: Route = (res, path) =>
  path === "/api/health"
    ? json(res, { ok: true, version: "0.2.32" })
    : json(res, lookoutSnapshot());

test("the loopback reader rejects malformed, oversized, slow and absent sources", async () => {
  const ok = await fake(lookout);
  expect(await getJson(ok.port, "/api/health")).toEqual({ ok: true, version: "0.2.32" });
  expect(ok.seen[0]).toEqual({
    path: "/api/health",
    host: `127.0.0.1:${ok.port}`,
    body: "",
    cookie: undefined,
  });

  const reason = (p: Promise<unknown>) =>
    p.then(
      () => "ok",
      (e) => (e instanceof HarnessUnavailable ? e.reason : "other"),
    );
  const html = await fake((res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<html>");
  });
  expect(await reason(getJson(html.port, "/api/health"))).toBe("invalid");
  const broken = await fake((res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{not json");
  });
  expect(await reason(getJson(broken.port, "/api/health"))).toBe("invalid");
  const missing = await fake((res) => {
    res.writeHead(404, { "content-type": "application/json" });
    res.end('{"error":"No route"}');
  });
  expect(await reason(getJson(missing.port, "/api/sessions"))).toBe("invalid");
  const big = await fake((res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.write(`{"pad":"`);
    for (let i = 0; i < 20; i++) res.write("x".repeat(64 * 1024));
    res.end(`"}`);
  });
  expect(await reason(getJson(big.port, "/api/sessions"))).toBe("oversized");
  const declared = await fake((res) => {
    res.writeHead(200, {
      "content-type": "application/json",
      "content-length": String(2 * 1024 * 1024),
    });
    res.end("{}");
  });
  expect(await reason(getJson(declared.port, "/api/sessions"))).toBe("oversized");
  const slow = await fake(() => {});
  const started = Date.now();
  expect(await reason(getJson(slow.port, "/api/sessions", { timeoutMs: 150 }))).toBe("slow");
  expect(Date.now() - started).toBeLessThan(1500);
  const closed = await fake(lookout);
  await new Promise((r) => servers.pop()?.close(r));
  expect(await reason(getJson(closed.port, "/api/health"))).toBe("absent");
});

test("the desktop source is opt-in, keeps the snapshot in memory and prunes manual links", async () => {
  const profile = mkdtempSync(join(tmpdir(), "hub-harness-"));
  try {
    let answer: Route = lookout;
    const server = await fake((res, path) => answer(res, path));
    const projectId = crypto.randomUUID();
    const make = () =>
      harnessSource({
        profile,
        platform: "linux",
        valid: (l) => l.projectId === projectId && !l.itemId,
        now: () => now,
        get: (port, path) => getJson(port, path, { timeoutMs: 300 }),
      });
    const source = make();
    expect(source.state()).toMatchObject({
      enabled: false,
      state: "off",
      port: 4777,
      sessions: [],
    });
    await source.poll();
    expect(server.seen).toHaveLength(0);
    expect(existsSync(join(profile, "harness-v1.json"))).toBe(false);

    await source.request({ type: "configure", enabled: true, port: server.port });
    expect(source.state().state).toBe("starting");
    await source.poll();
    const state = source.state();
    expect(state).toMatchObject({
      state: "ok",
      version: "0.2.32",
      checkedAt: now,
      generatedAt: now,
    });
    expect(harnessState.parse(state)).toEqual(state);
    expect(server.seen.map((s) => s.path)).toEqual(["/api/health", "/api/sessions"]);
    expect(JSON.parse(readFileSync(join(profile, "harness-v1.json"), "utf8"))).toEqual({
      enabled: true,
      port: server.port,
    });

    const id = "claude-code:00000000-0000-4000-8000-000000000001";
    await expect(
      source.request({ type: "link", sessionId: "nope", link: { projectId } }),
    ).rejects.toThrow();
    await expect(
      source.request({ type: "link", sessionId: id, link: { projectId: "other" } }),
    ).rejects.toThrow();
    await expect(source.request({ type: "configure", enabled: true, port: 80 })).rejects.toThrow();
    await source.request({ type: "link", sessionId: id, link: { projectId } });
    const file = join(profile, "harness-links-v1.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ [id]: { projectId } });
    // Nothing from the snapshot reaches disk.
    expect(readFileSync(file, "utf8")).not.toContain("storefront");

    // A restart reads settings and links back.
    const again = make();
    expect(again.state()).toMatchObject({
      enabled: true,
      port: server.port,
      links: { [id]: { projectId } },
    });

    // A malformed answer clears sessions but does not forget links.
    answer = (res, path) =>
      path === "/api/health"
        ? json(res, { ok: true, version: "0.2.32" })
        : json(res, { sessions: "x" });
    await again.poll();
    expect(again.state()).toMatchObject({
      state: "invalid",
      sessions: [],
      links: { [id]: { projectId } },
    });
    answer = () => {};
    await again.poll();
    expect(again.state().state).toBe("slow");

    // Links are pruned once the source answers without the session.
    answer = (res, path) =>
      path === "/api/health"
        ? json(res, { ok: true, version: "0.2.32" })
        : json(res, lookoutSnapshot([]));
    // Read now polls once and answers with the new state (B31).
    expect(await again.request({ type: "refresh" })).toMatchObject({
      state: "ok",
      sessions: [],
      links: {},
    });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({});

    await again.request({ type: "configure", enabled: false, port: server.port });
    const before = server.seen.length;
    await again.poll();
    await again.request({ type: "refresh" });
    expect(server.seen).toHaveLength(before);
    expect(again.state().state).toBe("off");

    // Corrupt settings fall back to off; a read-only profile never writes.
    writeFileSync(join(profile, "harness-v1.json"), "{bad");
    expect(make().state().enabled).toBe(false);
    const smoke = harnessSource({ profile, platform: "linux", valid: () => true, readOnly: true });
    await expect(smoke.request({ type: "configure", enabled: true, port: 4777 })).rejects.toThrow();
    await expect(smoke.request({ type: "status", extra: 1 })).rejects.toThrow();
    await expect(smoke.request({ type: "refresh" })).rejects.toThrow();
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});

test("work items show their linked sessions and group by holder (B29)", () => {
  const read = readSnapshot(
    lookoutSnapshot([
      lookoutSession({ id: "a", surface: "vscode", statusSince: now - 120_000 }),
      lookoutSession({ id: "b", surface: "smart-fridge", status: "needs-you" }),
      lookoutSession({ id: "c", source: "codex", statusSince: now }),
    ]),
  );
  expect(read.sessions.map((s) => s.surface)).toEqual(["vscode", undefined, "vscode"]);
  const links = new Map([
    ["a", { projectId: "p", itemId: "i1", by: "key" as const }],
    ["b", { projectId: "p", itemId: "i2", by: "manual" as const }],
    ["c", { projectId: "q", by: "folder" as const }],
  ]);
  const views = sessionViews("p", read, links, now);
  expect(views.map((v) => [v.session.id, v.harness, v.presence.needsYou])).toEqual([
    ["b", "Claude Code", true],
    ["a", "Claude Code", false],
  ]);
  expect(sessionViews("q", read, links, now)[0]?.harness).toBe("Codex");
  const agent = { kind: "Agent", name: "Builder" };
  const person = { kind: "Human", name: "Alex" };
  const held = new Set(["i1"]);
  expect(holderLane({ id: "i1", worker: person, assignee: null }, held)).toBe("sessions");
  expect(holderLane({ id: "i2", worker: null, assignee: agent }, held)).toBe("agents");
  expect(holderLane({ id: "i3", worker: person, assignee: agent }, held)).toBe("people");
  expect(holderLane({ id: "i4", worker: null, assignee: null }, held)).toBe("open");
});
