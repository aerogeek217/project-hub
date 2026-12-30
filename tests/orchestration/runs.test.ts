import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { Sessions } from "../../apps/desktop/agents";
import { workflowStore } from "../../apps/desktop/workflow";
import { release, toolsLevel } from "../../packages/contracts/clients";
import { type RunReport, runSilentMs, runsKept, runsKeptMs } from "../../packages/contracts/runs";
import type { WorkInput } from "../../packages/contracts/work";
import {
  connectHosts,
  connectReaches,
  connectSetup,
  connectSteps,
  hostsFor,
  reachesOn,
  runArguments,
} from "../../packages/core/connect";
import { limitedUntil, runSays, runStands, withReport } from "../../packages/core/runs";
import { callOwner } from "../../packages/platform/channel";
import { catalog, issue } from "../fixtures/requirements";

/* Runs as they are reported, the owner's settings, and the setup for one run (B116 to B119). */
const start = Date.parse("2026-12-22T12:00:00Z");
const report = (more: Partial<RunReport> = {}): RunReport => ({
  run: crypto.randomUUID(),
  projectId: "p",
  item: crypto.randomUUID(),
  role: "worker",
  service: "claude",
  state: "running",
  ...more,
});
const folder = () => mkdtempSync(join(tmpdir(), "hub-runs-"));

test("a run is one row from its start to its end, and a late report doesn't start it again (B116)", () => {
  const one = report();
  let runs = withReport([], one, "Runner", start) ?? [];
  runs = withReport(runs, one, "Runner", start + 60_000) ?? [];
  expect(runs).toMatchObject([{ by: "Runner", started: start, seen: start + 60_000 }]);
  expect(runsSay(runs, start + 60_000)).toEqual(["Running"]);
  expect(runsSay(runs, start + 60_000 + runSilentMs + 1)).toEqual(["Stopped reporting"]);
  // Nobody else can speak for it, and it can't become a run on something else.
  const ended = { ...one, state: "finished" } as const;
  expect(withReport(runs, ended, "Other", start)).toBeUndefined();
  expect(withReport(runs, { ...ended, role: "reviewer" }, "Runner", start)).toBeUndefined();
  expect(withReport(runs, { ...ended, item: crypto.randomUUID() }, "Runner", start)).toBe(
    undefined,
  );
  runs = withReport(runs, ended, "Runner", start + 120_000) ?? [];
  runs = withReport(runs, one, "Runner", start + 180_000) ?? [];
  expect(runs).toMatchObject([{ state: "finished", ended: start + 120_000 }]);
  expect(runStands(runs[0] as never, start + runSilentMs * 9)).toBe("finished");
});
const runsSay = (runs: Parameters<typeof runSays>[0][], now: number) =>
  runs.map((r) => runSays(r, now));

test("old runs go, only so many are kept, and a usage limit is known until it lifts (B116)", () => {
  let runs: NonNullable<ReturnType<typeof withReport>> = [];
  for (let i = 0; i < runsKept + 5; i++)
    runs = withReport(runs, report({ state: "finished" }), "Runner", start + i) ?? [];
  expect(runs).toHaveLength(runsKept);
  expect(runs[0]?.started).toBe(start + runsKept + 4);
  const until = new Date(start + 3_600_000).toISOString();
  const limited = report({ state: "limited", until });
  const later = start + runsKeptMs + 1000;
  runs = withReport(runs, limited, "Runner", start + 1000) ?? [];
  expect(limitedUntil(runs, "claude", start)).toBe(start + 3_600_000);
  expect(limitedUntil(runs, "codex", start)).toBeUndefined();
  expect(limitedUntil(runs, "claude", start + 3_600_001)).toBeUndefined();
  expect(withReport(runs, report(), "Runner", later)).toHaveLength(1);
});

test("everything is off until the owner chooses it, and damaged files count as nothing (B117, B118)", () => {
  const profile = folder();
  try {
    const store = workflowStore({ profile });
    expect(store.settings()).toEqual({ stayOpen: false, returns: {} });
    expect(store.returnLimit("p")).toBeUndefined();
    // A name that every object has isn't a project.
    expect(store.returnLimit("constructor")).toBeUndefined();
    store.change({ stayOpen: true });
    store.change({ projectId: "p", returns: 3 });
    store.change({ projectId: "q", returns: 1 });
    store.change({ projectId: "q", returns: null });
    const again = workflowStore({ profile });
    expect(again.settings()).toEqual({ stayOpen: true, returns: { p: 3 } });
    expect(again.returnLimit("p")).toBe(3);
    expect(again.returnLimit("q")).toBeUndefined();
    again.report(report(), "Runner");
    if (process.platform !== "win32")
      for (const name of ["workflow-v1.json", "runs-v1.json"])
        expect(statSync(join(profile, name)).mode & 0o777).toBe(0o600);
    expect(workflowStore({ profile }).runs()).toHaveLength(1);
    for (const text of ["{", '{"stayOpen":"yes"}', '{"stayOpen":true,"more":1}']) {
      writeFileSync(join(profile, "workflow-v1.json"), text);
      writeFileSync(join(profile, "runs-v1.json"), text);
      const damaged = workflowStore({ profile });
      expect(damaged.settings()).toEqual({ stayOpen: false, returns: {} });
      expect(damaged.runs()).toEqual([]);
    }
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});

test("a setting that can't be written stays as it was (B118)", () => {
  // Root, and Windows, write where these modes say nobody may.
  if (process.platform === "win32" || process.getuid?.() === 0) return;
  const profile = folder();
  try {
    const store = workflowStore({ profile });
    chmodSync(profile, 0o500);
    expect(() => store.change({ stayOpen: true })).toThrow();
    expect(store.settings().stayOpen).toBe(false);
  } finally {
    chmodSync(profile, 0o700);
    rmSync(profile, { recursive: true, force: true });
  }
});

test("a report reaches the owner over the real channel, and changes no project (B116)", async () => {
  const profile = folder();
  const c = await catalog();
  const store = workflowStore({ profile });
  const sessions = new Sessions(
    c.store,
    async () => ({ ok: true }),
    undefined,
    undefined,
    undefined,
    undefined,
    store,
  );
  try {
    const item = c.act(issue("Trim the oscillator"));
    const other = c.act(issue("Tune the filter"));
    c.act({ type: "hold", id: other, reason: "Waits" } as WorkInput);
    const full = await sessions.open({ type: "session", name: "Runner" });
    const scoped = await sessions.open({
      type: "grant",
      name: "Builder",
      projectId: c.id,
      write: true,
    });
    const call = (secret: string, operation: string, payload: object) =>
      callOwner(secret, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation,
        payload,
        client: { version: release, tools: toolsLevel },
      }) as Promise<Record<string, unknown>>;
    const { revision } = c.get();
    const one = report({ projectId: c.id, item });
    expect(await call(full.secret, "run", one)).toMatchObject({ ok: true, paused: false });
    expect(store.runs()).toMatchObject([{ run: one.run, by: "Runner", state: "running" }]);
    expect(sessions.status()).toMatchObject({
      runs: [{ run: one.run }],
      workflow: { stayOpen: false },
    });
    // Only full access reports, about an item of that project, and in the words of the list.
    const no = async (secret: string, payload: object) =>
      (await call(secret, "run", payload)).reason;
    expect(await no(scoped.secret, report({ projectId: c.id, item }))).toBe("forbidden");
    expect(await no(full.secret, report({ projectId: c.id }))).toBe("invalid");
    expect(await no(full.secret, report({ item }))).toBe("unavailable");
    expect(await no(full.secret, { ...one, note: "Title of the work" })).toBe("invalid");
    expect(await no(full.secret, { ...one, service: "rm -rf /" })).toBe("invalid");
    // In a pause a run may still say how it ended, and next says that nothing may start.
    sessions.pause(true);
    const next = await call(full.secret, "next", {});
    expect(next).toMatchObject({ ok: true, paused: true });
    expect((next.items as { ready: boolean }[]).map((r) => r.ready)).toEqual([true, false]);
    const ended = await call(full.secret, "run", { ...one, state: "stopped" });
    expect(ended).toMatchObject({ ok: true, paused: true });
    expect(store.runs()).toMatchObject([{ state: "stopped" }]);
    expect(c.get().revision).toBe(revision);
    // Nothing that was written says what the work is.
    expect(readFileSync(join(profile, "runs-v1.json"), "utf8")).not.toContain("oscillator");
  } finally {
    sessions.close();
    c.store.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

const paths = {
  runtime: "/Applications/Project Hub.app/Contents/MacOS/Project Hub",
  script: "/Applications/Project Hub.app/Contents/Resources/client.cjs",
  grantFile: "/Users/sam/it's here/reviewer-1a2b3c4d.grant",
};
test("a setup for a whole app is as it was, and others keep that name to one place (B119)", () => {
  for (const { id } of connectHosts) {
    expect(connectSetup(id, paths)).toBe(connectSetup(id, paths, "app"));
    // Every one ends with the restart, and says what to do with an entry that is there (PH-124).
    for (const update of [false, true]) {
      const steps = connectSteps(id, "app", { update });
      expect(steps.at(-1)).toMatch(/^(Save the file\. )?(Quit the Claude app|Quit Codex|Restart )/);
      expect(/Replace the whole|Delete the part|Remove the old/.test(steps.join(" "))).toBe(update);
    }
  }
  expect(connectSetup("claude-code", paths)).toContain("--scope user project-hub");
  const folder = connectSetup("claude-code", paths, "folder");
  expect(folder).toBe(connectSetup("claude-code", paths).replace("--scope user", "--scope local"));
  expect(connectSetup("codex", paths, "folder")).toBe(connectSetup("codex", paths));
  expect(connectSteps("codex", "folder").join(" ")).toContain(".codex/config.toml in the folder");
  // The desktop app's chats have no folder and no single run, and Antigravity names no way to one run.
  expect(connectReaches.map(({ id }) => hostsFor(id).map((h) => h.id))).toEqual([
    ["claude", "codex", "claude-code", "antigravity"],
    ["codex", "claude-code", "antigravity"],
    ["codex", "claude-code"],
  ]);
});

test("one run gets its own connection, name and session, each argument one word (B119)", () => {
  const session = crypto.randomUUID();
  const [flag, json, strict, ...rest] = runArguments("claude-code", { ...paths, session });
  expect([flag, strict, rest]).toEqual(["--mcp-config", "--strict-mcp-config", []]);
  expect(JSON.parse(json ?? "").mcpServers["project-hub"]).toEqual({
    command: paths.runtime,
    args: [paths.script, "mcp", "--grant-file", paths.grantFile],
    env: { ELECTRON_RUN_AS_NODE: "1", PROJECT_HUB_SESSION: session },
  });
  const codex = runArguments("codex", { ...paths, session });
  expect(codex.filter((_, i) => i % 2 === 0)).toEqual(["-c", "-c", "-c"]);
  expect(codex[1]).toBe(`mcp_servers.project-hub.command=${JSON.stringify(paths.runtime)}`);
  expect(codex[5]).toContain(`PROJECT_HUB_SESSION = "${session}"`);
  // For the owner to paste, the same words are quoted for a terminal.
  const line = connectSetup("claude-code", paths, "run");
  expect(line.startsWith("'--mcp-config' '{")).toBe(true);
  expect(line.endsWith("' '--strict-mcp-config'")).toBe(true);
  expect(line).toContain("it'\\''s here");
});

test("a run that started since shows that a usage limit has lifted (B116)", () => {
  const until = new Date(start + 5 * 86_400_000).toISOString();
  const limited = report({ state: "limited", until });
  let runs = withReport([], limited, "Runner", start) ?? [];
  const at = start + 60_000;
  expect(limitedUntil(runs, "claude", at)).toBe(Date.parse(until));
  // Another service, or one that met the limit as well, says nothing of the kind.
  runs = withReport(runs, report({ service: "codex" }), "Runner", at) ?? [];
  runs = withReport(runs, report({ state: "limited", until }), "Runner", at) ?? [];
  expect(limitedUntil(runs, "claude", at)).toBe(Date.parse(until));
  runs = withReport(runs, report(), "Runner", at + 60_000) ?? [];
  expect(limitedUntil(runs, "claude", at + 60_000)).toBeUndefined();
});

test("one run isn't offered on Windows, and a prompt can follow it elsewhere (B119)", () => {
  expect(reachesOn("C:\\Hub\\Project Hub.exe").map((r) => r.id)).toEqual(["app", "folder"]);
  expect(reachesOn("/Apps/hub").map((r) => r.id)).toEqual(["app", "folder", "run"]);
  const paths = { runtime: "/Apps/hub", script: "/Apps/client.cjs", grantFile: "/g.grant" };
  // --mcp-config takes every word up to the next option.
  expect(runArguments("claude-code", paths).at(-1)).toBe("--strict-mcp-config");
});
