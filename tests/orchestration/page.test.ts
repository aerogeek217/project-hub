import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { checkSettings } from "../../apps/runner/settings";
import type { WorkInput } from "../../packages/contracts/work";
import { agentGuide } from "../../packages/core/guide";
import {
  checkerPrompt,
  coordinatorPrompt,
  programLine,
  runnerSettings,
  runningNow,
  turnLine,
  workerPrompt,
} from "../../packages/core/runningWork";
import { toolTexts as descriptions } from "../../packages/core/toolTexts";
import { bench } from "../fixtures/requirements";

/* What the page "Running work with agents" shows and copies (B121). */
const windows = process.platform === "win32";
const full = (path: string) => (windows ? `C:${path.replaceAll("/", "\\")}` : path);
const hub = {
  runtime: full("/Apps/Project Hub/hub"),
  script: full("/Apps/Project Hub/client.cjs"),
};
const grant = (name: string) => full(`/Users/sam/Library/hub/apps/${name}.grant`);
const located = {
  id: crypto.randomUUID(),
  kind: "git" as const,
  path: join(tmpdir(), "synth"),
  platform: process.platform,
  rootDevice: "1",
  device: "1",
  fileId: "1",
};

test("the settings file it fills in is one the runner takes, and holds no grant (B121, B122)", () => {
  const text = runnerSettings(hub, [{ id: crypto.randomUUID(), locations: [located] }], {
    worker: { grantFile: grant("worker"), service: "claude" },
    reviewer: { grantFile: grant("reviewer"), service: "codex" },
    coordinator: { grantFile: grant("coordinator"), service: "claude" },
  });
  const settings = checkSettings(JSON.parse(text));
  expect(settings.services).toMatchObject({
    claude: { grantFile: grant("worker") },
    codex: { grantFile: grant("reviewer") },
  });
  // Unattended, a session gets nothing it isn't allowed. It can use Hub and commit, and not push.
  expect(settings.services.claude?.args).toEqual(
    expect.arrayContaining(["mcp__project-hub", "Bash(git commit *)"]),
  );
  expect(text).not.toMatch(/push|Bash\(git \*\)|dangerously/);
  expect(settings.roles).toMatchObject({
    worker: "claude",
    reviewer: { service: "codex", grantFile: grant("reviewer") },
    coordinator: { service: "claude", grantFile: grant("coordinator") },
  });
  expect(settings.projects[0]).toMatchObject({ folder: located.path, base: "main" });
  expect(settings.state).toBe(full("/Users/sam/hub-runner"));
  expect(settings.turn).toBe(full("/Apps/Project Hub/turn.cjs"));
  // A worker alone will do, and an unknown folder is left for the owner to fill in.
  const alone = runnerSettings(hub, [{ id: "p", locations: [] }], {
    worker: { grantFile: grant("worker"), service: "claude" },
  });
  const read = checkSettings(JSON.parse(alone));
  expect(read.roles).toEqual({ worker: "claude" });
  expect(read.projects[0]?.folder).toContain("full");
});

test("a command is quoted for the terminal it is for (B121)", () => {
  const mac = {
    runtime: "/Applications/Project Hub.app/Contents/MacOS/Project Hub",
    script: "/Applications/Project Hub.app/Contents/Resources/client.cjs",
  };
  expect(programLine(mac, "runner", ["--settings", "/Users/o'neil/s.json", "--dry-run"])).toBe(
    "ELECTRON_RUN_AS_NODE=1 '/Applications/Project Hub.app/Contents/MacOS/Project Hub' '/Applications/Project Hub.app/Contents/Resources/runner.cjs' --settings '/Users/o'\\''neil/s.json' --dry-run",
  );
  const pc = { runtime: "C:\\Hub\\Project Hub.exe", script: "C:\\Hub\\resources\\client.cjs" };
  expect(programLine(pc, "turn", ["--", "pnpm", "test"])).toBe(
    "$env:ELECTRON_RUN_AS_NODE=1; & 'C:\\Hub\\Project Hub.exe' 'C:\\Hub\\resources\\turn.cjs' -- pnpm test | Out-Host",
  );
  expect(turnLine(pc)).toContain(" -- cmd /c pnpm test |");
  expect(turnLine(mac)).toMatch(/turn\.cjs' -- pnpm test$/);
});

test("beside each step it says what Hub can see now (B121)", () => {
  const b = bench();
  const ago = () => "3 min ago";
  const now = (grants: { name: string; scope?: object }[], runs: object[] = []) =>
    runningNow([b.state.p], { grants, runs } as never, undefined, ago);
  expect(Object.values(now([])).map((s) => s.ok)).toEqual([false, false, false, false]);
  b.act({ type: "level", level: "delegated" } as WorkInput);
  const run = { by: "Runner", seen: 1 };
  const seen = now([{ name: "Coordinator" }, { name: "Worker", scope: {} }], [run]);
  expect(seen).toEqual({
    coordinator: { ok: true, says: "Coordinator has full access now." },
    names: { ok: true, says: "You have 2 names: Coordinator and Worker." },
    levels: { ok: true, says: "An agent approves finished work in Pocket Synth now." },
    runs: { ok: true, says: "Runner last reported 3 min ago. 1 agent is running now." },
  });
});

test("what the owner is told to say names tools that the guide explains (B115, B121)", () => {
  for (const tool of ["standard", "next", "queue", "feed", "groom", "triage", "decide"])
    expect(`${coordinatorPrompt}\n${workerPrompt}`).toContain(tool);
  for (const tool of ["standard", "queue", "inspect", "requests", "return", "answer"])
    expect(checkerPrompt).toContain(tool);
  for (const tool of ["next", "groom"]) expect(agentGuide).toContain(`\`${tool}\``);
  // Nobody is told to say this one. It is for programs, which read it where the tool is (B161).
  expect(descriptions.run).toContain("if you are a program that starts agents");
  expect(agentGuide).toContain("## Keeping the backlog in order");
  expect(agentGuide).toContain(
    "If nobody asked you to, leave the order and the plans as they are.",
  );
});
