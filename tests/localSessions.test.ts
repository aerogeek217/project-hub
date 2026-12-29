import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { harnessSource } from "../apps/desktop/harness";
import { type HarnessState, harnessState } from "../packages/contracts/harness";
import {
  claudeSession,
  codexMeta,
  codexSession,
  codexTail,
  mergeSources,
  parseSessionIndex,
} from "../packages/core/localSessions";
import { localFolders, localReader } from "../packages/platform/localSessions";

/*
 * Synthetic Claude Code and Codex folders (ADR 0035). No real harness, home
 * folder or process: liveness is a fake, and every folder is temporary.
 */
const now = new Date(2026, 11, 19, 15, 0, 0).getTime();
const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
function temp() {
  const root = mkdtempSync(join(tmpdir(), "hub-local-"));
  roots.push(root);
  return root;
}
const two = (n: number) => String(n).padStart(2, "0");
function dayFolder(codex: string, at: number) {
  const d = new Date(at);
  const dir = join(
    codex,
    "sessions",
    String(d.getFullYear()),
    two(d.getMonth() + 1),
    two(d.getDate()),
  );
  mkdirSync(dir, { recursive: true });
  return dir;
}
const iso = (t: number) => new Date(t).toISOString();
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function rollout(dir: string, thread: string, lines: object[], over = "") {
  const file = join(dir, `rollout-2026-12-19T10-00-00-${thread}${over}.jsonl`);
  writeFileSync(file, lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  return file;
}
const meta = (thread: string, cwd: string, extra: object = {}) => ({
  timestamp: iso(now - 3_600_000),
  type: "session_meta",
  payload: {
    id: thread,
    timestamp: iso(now - 3_600_000),
    cwd,
    source: "cli",
    originator: "codex_cli_rs",
    base_instructions: { text: "secret instructions" },
    ...extra,
  },
});
const turn = (type: string, at: number) => ({
  timestamp: iso(at),
  type: "event_msg",
  payload: { type, turn_id: "t" },
});
const message = (at: number, text: string) => ({
  timestamp: iso(at),
  type: "response_item",
  payload: { type: "message", content: [{ type: "input_text", text }] },
});

test("Claude Code registry entries map to sessions (B40)", () => {
  const entry = {
    pid: 4242,
    sessionId: "abc-123",
    cwd: "/work/storefront",
    startedAt: now - 3_600_000,
    kind: "interactive",
    entrypoint: "claude-vscode",
    status: "waiting",
    waitingFor: "permission prompt",
    statusUpdatedAt: now - 60_000,
  };
  expect(claudeSession(entry, true, now)).toEqual({
    id: "claude-code:abc-123",
    source: "claude-code",
    surface: "vscode",
    name: "storefront",
    // After its folder, so no agent goes by it (B147).
    unnamed: true,
    cwd: "/work/storefront",
    status: "needs-you",
    waitingReason: "permission",
    startedAt: now - 3_600_000,
    statusSince: now - 60_000,
    stale: false,
  });
  expect(claudeSession({ ...entry, name: "Builder" }, true, now)).toMatchObject({
    name: "Builder",
  });
  expect(claudeSession({ ...entry, name: "Builder" }, true, now)).not.toHaveProperty("unnamed");
  expect(claudeSession({ ...entry, status: "busy" }, true, now)).toMatchObject({
    status: "working",
  });
  expect(claudeSession({ ...entry, status: "shell" }, true, now)?.status).toBe("working");
  expect(claudeSession({ ...entry, waitingFor: "input needed" }, true, now)).toMatchObject({
    waitingReason: "question",
  });
  expect(claudeSession({ ...entry, waitingFor: "a dialog" }, true, now)?.waitingReason).toBe(
    "other",
  );
  // A gone process is finished, never "needs you".
  expect(claudeSession(entry, false, now)).toMatchObject({ status: "finished" });
  expect(claudeSession(entry, false, now)).not.toHaveProperty("waitingReason");
  // Background jobs: an idle process shows the job's own state.
  const bg = { ...entry, kind: "bg", status: "idle", entrypoint: undefined };
  expect(claudeSession({ ...bg, state: "blocked" }, true, now)?.status).toBe("needs-you");
  expect(claudeSession({ ...bg, state: "done" }, true, now)?.status).toBe("finished");
  expect(claudeSession({ ...bg, state: "failed" }, true, now)?.status).toBe("failed");
  expect(claudeSession({ ...bg, state: "working" }, true, now)?.status).toBe("idle");
  expect(claudeSession(bg, true, now)).not.toHaveProperty("surface");
  // Daemons and their workers are not sessions; a missing kind is.
  expect(claudeSession({ ...entry, kind: "daemon" }, true, now)).toBeNull();
  expect(claudeSession({ ...entry, kind: "daemon-worker" }, true, now)).toBeNull();
  expect(claudeSession({ ...entry, kind: undefined }, true, now)).not.toBeNull();
  // Names are inert text; a status before the start is not known.
  expect(
    claudeSession(
      { ...entry, name: "fix\u202e\u0007 HUB-12", statusUpdatedAt: now - 7_200_000 },
      true,
      now,
    ),
  ).toMatchObject({ name: "fix HUB-12", statusSince: null });
  expect(claudeSession({ ...entry, status: "sleeping" }, true, now)?.status).toBe("unknown");
  expect(claudeSession({ ...entry, sessionId: undefined }, true, now)?.id).toBe("claude-code:4242");
  for (const bad of [null, "x", [], { pid: "1" }, { ...entry, pid: -1 }, { ...entry, cwd: 7 }])
    expect(claudeSession(bad, true, now)).toBeNull();
});

test("Codex session files map to sessions (B40)", () => {
  const thread = uuid(1);
  const head = JSON.stringify(meta(thread, "/work/api"));
  const m = codexMeta(head);
  expect(m).toEqual({
    id: thread,
    timestamp: iso(now - 3_600_000),
    cwd: "/work/api",
    source: "cli",
    originator: "codex_cli_rs",
  });
  expect(codexMeta(JSON.stringify(message(now, "session_meta")))).toBeNull();
  expect(codexMeta("{not json")).toBeNull();

  const body = [turn("task_started", now - 120_000), message(now - 60_000, "task_complete")]
    .map((l) => `${JSON.stringify(l)}\n`)
    .join("");
  const tail = codexTail(body, true);
  expect(tail).toEqual({
    lastTurn: "task_started",
    lastTurnAt: now - 120_000,
    lastLineAt: now - 60_000,
  });
  // A last line still being written is left for the next read.
  expect(codexTail(`${body}{"timestamp":"${iso(now)}","type":"event_msg","pay`, true)).toEqual(
    tail,
  );
  // A partial first line of a tail read is skipped; no turn line found is unknown.
  expect(codexTail(`load":1}\n${JSON.stringify(message(now - 5, "hi"))}\n`, false)).toEqual({
    lastTurn: undefined,
    lastTurnAt: null,
    lastLineAt: now - 5,
  });
  expect(codexTail(`${JSON.stringify(message(now - 5, "hi"))}\n`, true).lastTurn).toBeNull();

  const input = {
    threadId: thread,
    meta: m,
    tail,
    name: "Ship HUB-7",
    writtenAt: now - 60_000,
    now,
  };
  expect(codexSession({ ...input, open: true })).toEqual({
    id: `codex:${thread}`,
    source: "codex",
    surface: "terminal",
    name: "Ship HUB-7",
    cwd: "/work/api",
    status: "working",
    startedAt: now - 3_600_000,
    statusSince: now - 120_000,
    lastWriteAt: now - 60_000,
    stale: false,
  });
  expect(codexSession({ ...input, open: false }).status).toBe("finished");
  expect(codexSession({ ...input, open: "unknown" }).status).toBe("working");
  const done = { ...tail, lastTurn: "task_complete" };
  expect(codexSession({ ...input, tail: done, open: true }).status).toBe("idle");
  expect(
    codexSession({ ...input, tail: { ...tail, lastTurn: "turn_weird" }, open: true }).status,
  ).toBe("unknown");
  expect(codexSession({ ...input, name: undefined, open: true }).name).toBe("api");
  expect(
    codexSession({
      ...input,
      meta: { ...m, originator: "Codex Desktop", source: "vscode" },
      open: true,
    }).surface,
  ).toBe("desktop");
  // Codex never reports a wait for a person.
  expect(codexSession({ ...input, open: true }).status).not.toBe("needs-you");

  expect(
    parseSessionIndex(
      [
        JSON.stringify({ id: thread.toUpperCase(), thread_name: "Old" }),
        "{bad",
        JSON.stringify({ id: thread, thread_name: "  New  " }),
        JSON.stringify({ id: uuid(2), thread_name: " " }),
      ].join("\n"),
    ),
  ).toEqual(new Map([[thread, "New"]]));
});

test("the reader reads only what ADR 0035 names, bounded, and never follows links (B40)", async () => {
  const home = temp();
  const work = join(home, "work", "storefront");
  mkdirSync(join(work, ".git"), { recursive: true });
  writeFileSync(join(work, ".git", "HEAD"), "ref: refs/heads/HUB-12-checkout\n");
  const tree = join(home, "work", "tree");
  mkdirSync(tree, { recursive: true });
  mkdirSync(join(home, "gitdirs", "tree"), { recursive: true });
  writeFileSync(join(tree, ".git"), `gitdir: ${join(home, "gitdirs", "tree")}\n`);
  writeFileSync(join(home, "gitdirs", "tree", "HEAD"), "ref: refs/heads/feature/x\n");

  // Claude Code lives at CLAUDE_CONFIG_DIR when it is set.
  const claude = join(home, "claude-config");
  const sessions = join(claude, "sessions");
  mkdirSync(sessions, { recursive: true });
  const entry = (pid: number, over: object = {}) =>
    writeFileSync(
      join(sessions, `${pid}.json`),
      JSON.stringify({
        pid,
        sessionId: `s-${pid}`,
        cwd: work,
        startedAt: now - 3_600_000,
        kind: "interactive",
        status: "busy",
        statusUpdatedAt: now - 1000,
        ...over,
      }),
    );
  entry(100);
  entry(101, { status: "waiting", waitingFor: "permission prompt", cwd: tree });
  entry(102); // dead
  entry(103, { startedAt: now - 4 * 86_400_000, statusUpdatedAt: now - 3 * 86_400_000 }); // dead long ago: dropped
  entry(104, { kind: "daemon" });
  writeFileSync(join(sessions, "105.json"), "{broken");
  writeFileSync(join(sessions, "106.json"), JSON.stringify({ pid: 106, pad: "x".repeat(70_000) }));
  writeFileSync(join(home, "elsewhere.json"), JSON.stringify({ pid: 107, sessionId: "linked" }));
  symlinkSync(join(home, "elsewhere.json"), join(sessions, "107.json"));
  writeFileSync(join(sessions, "100.key"), "never read");
  if (process.platform !== "win32") execFileSync("mkfifo", [join(sessions, "108.json")]);

  // Codex lives at ~/.codex by default.
  const codex = join(home, ".codex");
  mkdirSync(join(codex, "thread-writer-locks"), { recursive: true });
  const today = dayFolder(codex, now);
  const old = dayFolder(codex, now - 9 * 86_400_000);
  const [a, b, c, d] = [uuid(11), uuid(12), uuid(13), uuid(14)];
  // A session_meta line longer than one read still parses.
  rollout(today, a, [
    meta(a, "/work/api", { base_instructions: { text: "x".repeat(300_000) } }),
    turn("task_started", now - 100_000),
    message(now - 50_000, "please do the thing"),
  ]);
  rollout(today, b, [meta(b, "/work/api"), turn("task_complete", now - 200_000)]);
  rollout(old, c, [meta(c, "/work/old"), turn("task_complete", now - 300_000)]); // resumed, open
  rollout(old, d, [meta(d, "/work/old")]); // old and closed: not listed
  writeFileSync(join(today, `rollout-2026-12-19T10-00-00-${uuid(15)}.jsonl.zst`), "zz");
  writeFileSync(join(today, "notes.jsonl"), "x");
  for (const t of [a, c]) writeFileSync(join(codex, "thread-writer-locks", `${t}.lock`), "");
  writeFileSync(join(codex, "thread-writer-locks", ".coordination.lock"), "");
  writeFileSync(
    join(codex, "session_index.jsonl"),
    `${JSON.stringify({ id: a, thread_name: "Wire HUB-9" })}\n`,
  );

  const alive = new Set([100, 101, 104]);
  const env = { CLAUDE_CONFIG_DIR: claude };
  expect(localFolders({ home, env })).toEqual({ claude, codex });
  const reader = localReader({ home, env, alive: (pid) => alive.has(pid), now: () => now });
  const both = reader.apps.map((app) => app.id);
  expect(both).toEqual(["claude-code", "codex"]);
  const read = await reader.read(both);
  // Of an app that is off, not even its folder is looked for (PH-97).
  const one = await reader.read(["codex"]);
  expect(one.sources.map((s) => s.id)).toEqual(["codex"]);
  expect(one.sessions.every((s) => s.source === "codex")).toBe(true);
  const byId = new Map(read.sessions.map((s) => [s.id, s]));
  expect([...byId.keys()].sort()).toEqual(
    [
      "claude-code:s-100",
      "claude-code:s-101",
      "claude-code:s-102",
      `codex:${a}`,
      `codex:${b}`,
      `codex:${c}`,
    ].sort(),
  );
  expect(byId.get("claude-code:s-100")).toMatchObject({
    status: "working",
    branch: "HUB-12-checkout",
  });
  expect(byId.get("claude-code:s-101")).toMatchObject({
    status: "needs-you",
    waitingReason: "permission",
    branch: "feature/x",
  });
  expect(byId.get("claude-code:s-102")?.status).toBe("finished");
  expect(byId.get(`codex:${a}`)).toMatchObject({ status: "working", name: "Wire HUB-9" });
  expect(byId.get(`codex:${b}`)?.status).toBe("finished");
  expect(byId.get(`codex:${c}`)?.status).toBe("idle");
  // Nothing from the conversation is kept.
  expect(JSON.stringify(read)).not.toContain("please do the thing");
  expect(JSON.stringify(read)).not.toContain("secret instructions");
  expect(read.sources.map((s) => [s.id, s.state, s.reportsWaits, s.local])).toEqual([
    ["claude-code", "ok", true, true],
    ["codex", "ok", false, true],
  ]);
  for (const s of read.sessions) expect(harnessState.shape.sessions.element.parse(s)).toEqual(s);

  // A second read reuses what it learned and sees a turn end.
  rollout(today, a, [meta(a, "/work/api"), turn("task_complete", now - 10_000)]);
  const again = new Map((await reader.read(both)).sessions.map((s) => [s.id, s]));
  expect(again.get(`codex:${a}`)?.status).toBe("idle");

  // Missing folders read as not found, never as an error.
  const empty = localReader({ home: temp(), env: {}, alive: () => true, now: () => now });
  expect(await empty.read(both)).toEqual({
    sources: [
      expect.objectContaining({ id: "claude-code", state: "not found" }),
      expect.objectContaining({ id: "codex", state: "not found" }),
    ],
    sessions: [],
  });
});

test("built-in sessions win over Agent Lookout's copy (B40)", () => {
  const local = {
    sources: [
      {
        id: "codex",
        label: "Codex",
        state: "ok",
        local: true as const,
        reportsWaits: false,
        capabilities: {},
      },
    ],
    sessions: [
      { id: "codex:1", name: "mine" },
      { id: "codex:2", name: "mine too" },
    ],
  };
  const lookout = {
    sources: [
      { id: "codex", label: "Codex", state: "ok", reportsWaits: false, capabilities: {} },
      {
        id: "codex-remote",
        label: "Codex",
        machine: "box",
        state: "ok",
        reportsWaits: false,
        capabilities: {},
      },
    ],
    sessions: [
      { id: "codex:1", name: "theirs" },
      { id: "gemini:3", name: "other" },
    ],
  };
  // biome-ignore lint/suspicious/noExplicitAny: shapes trimmed for the test
  const merged = mergeSources(local as any, lookout as any);
  expect(merged.sources.map((s) => s.id)).toEqual(["codex", "codex-remote"]);
  expect(merged.sources[0]).toHaveProperty("local", true);
  expect(merged.sessions.map((s) => s.name)).toEqual(["mine", "mine too", "other"]);
});

test("This computer asks once, saves the answer device-locally and polls the reader (B40)", async () => {
  const profile = temp();
  let reads = 0;
  let asked: readonly string[] = [];
  const local = {
    apps: [
      { id: "claude-code", folder: "/h/.claude" },
      { id: "codex", folder: "/h/.codex" },
      { id: "later", folder: "/h/.later" },
    ],
    async read(ids: readonly string[]) {
      reads++;
      asked = ids;
      return {
        sources: [],
        sessions: ids.includes("claude-code")
          ? [
              {
                id: "claude-code:x",
                source: "claude-code",
                name: "x",
                cwd: null,
                status: "working" as const,
                startedAt: now,
                statusSince: now,
                stale: false,
              },
            ]
          : [],
      };
    },
  };
  const make = (readOnly = false) =>
    harnessSource({
      profile,
      platform: "linux",
      valid: () => true,
      now: () => now,
      local,
      readOnly,
    });
  const source = make();
  const shown = (state: HarnessState) => state.apps.filter((app) => app.on).map((app) => app.id);
  expect(source.state()).toMatchObject({
    asked: false,
    apps: [
      { id: "claude-code", name: "Claude Code", on: false, folder: "/h/.claude" },
      { id: "codex", name: "Codex", on: false, folder: "/h/.codex" },
      { id: "later", name: "later", on: false },
    ],
  });
  await source.poll();
  expect(reads).toBe(0);
  await expect(source.request({ type: "local", enabled: "yes" })).rejects.toThrow();
  await expect(source.request({ type: "app", id: "other", enabled: true })).rejects.toThrow();
  // Each app has a switch of its own (PH-97), and Hub opens no file of one that is off.
  const one = await source.request({ type: "app", id: "codex", enabled: true });
  expect(shown(one)).toEqual(["codex"]);
  expect(asked).toEqual(["codex"]);
  expect(shown(make().state())).toEqual(["codex"]);
  await source.request({ type: "app", id: "claude-code", enabled: true });
  const on = await source.request({ type: "refresh" });
  expect(on).toMatchObject({ asked: true, readAt: now });
  expect(shown(on)).toEqual(["claude-code", "codex"]);
  expect(on.sessions.map((s) => s.id)).toEqual(["claude-code:x"]);
  expect(harnessState.parse(on)).toEqual(on);
  expect(JSON.parse(readFileSync(join(profile, "harness-local-v1.json"), "utf8"))).toEqual({
    enabled: true,
  });
  // Agent Lookout stays off and its state says so.
  expect(on).toMatchObject({ enabled: false, state: "off" });
  // That is what an older Hub wrote too. It never named the third one, so that stays off.
  expect(make().state()).toMatchObject({ asked: true });
  expect(shown(make().state())).toEqual(["claude-code", "codex"]);
  // A link to a session of an app that is off now is kept for when it is on again.
  const link = { projectId: "p" };
  await source.request({ type: "link", sessionId: "claude-code:x", link });
  await source.request({ type: "app", id: "claude-code", enabled: false });
  await source.poll();
  expect(source.state()).toMatchObject({ sessions: [], links: { "claude-code:x": link } });
  const all = await source.request({ type: "local", enabled: true });
  expect(shown(all)).toEqual(["claude-code", "codex", "later"]);
  const off = await source.request({ type: "local", enabled: false });
  expect(off.asked).toBe(true);
  expect(shown(off)).toEqual([]);
  expect(off.sessions).toEqual([]);
  // Smoke and other read-only profiles never read or decide.
  const smoke = make(true);
  expect(shown(smoke.state())).toEqual([]);
  await expect(smoke.request({ type: "local", enabled: true })).rejects.toThrow();
});
