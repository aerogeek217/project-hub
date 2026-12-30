import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "vitest";
import {
  type Candidate,
  candidates,
  mayStart,
  mustStop,
  pauseAfter,
  type View,
  wantsCoordinator,
} from "../../apps/runner/choose";
import type { Look, NextRow, QueueRow } from "../../apps/runner/hub";
import { programEnv } from "../../apps/runner/keys";
import {
  codexTime,
  instruction,
  programArguments,
  restUntil,
  signalIn,
  turnPrefix,
} from "../../apps/runner/programs";
import { checkSettings, roleOf, SettingsError } from "../../apps/runner/settings";

/* The runner's rules without a program, a repository or Hub (B122, B123). */
const base = resolve(tmpdir(), "made-up");
const at = (...path: string[]) => join(base, ...path);
const service = (more: object = {}) => ({ grantFile: at("runner.grant"), ...more });
const good = (more: object = {}) => ({
  hub: { runtime: at("Hub"), script: at("client.cjs") },
  projects: [{ id: "p1", folder: at("repo") }],
  services: { claude: service() },
  roles: { worker: "claude" },
  state: at("state"),
  ...more,
});
const refusal = (input: unknown) => {
  try {
    checkSettings(input);
  } catch (error) {
    expect(error).toBeInstanceOf(SettingsError);
    return (error as Error).message;
  }
  return "taken";
};
const claude = (more: object) => refusal(good({ services: { claude: service(more) } }));
const codex = (more: object) =>
  refusal(good({ services: { codex: service(more) }, roles: { worker: "codex" } }));

test("settings have careful defaults, and what is missing or wrong is said plainly (B122)", () => {
  const s = checkSettings(good());
  expect(s).toMatchObject({
    ...{ atOnce: 2, silentMinutes: 15, tries: 3, pollSeconds: 30, allowKeys: false },
    projects: [{ base: "main" }],
    services: { claude: { command: ["claude"], args: [], atOnce: 1 } },
  });
  expect(roleOf(s, "worker")).toEqual({ service: "claude", grantFile: at("runner.grant") });
  expect(roleOf(s, "reviewer")).toBeUndefined();
  expect(refusal(good({ state: "relative" }))).toContain("needs a full path");
  expect(refusal(good({ surprise: 1 }))).toContain("Check your settings");
  expect(refusal(good({ atOnce: 9 }))).toContain("atOnce");
  expect(refusal(good({ roles: { worker: "codex" } }))).toContain("services.codex is needed");
  expect(refusal(good({ state: at("repo", "state") }))).toContain("inside a project's folder");
  expect(codex({ atOnce: 2 })).toContain("can't be more than 1");
  for (const branch of ["--force", "a..b", "a b", "x.lock", "/x"])
    expect(refusal(good({ projects: [{ id: "p1", folder: at("repo"), base: branch }] }))).toContain(
      "plain branch name",
    );
});

test("the example in the owner's guide is taken as it is (B122)", () => {
  const [, example = ""] =
    /```json\n([\s\S]*?)```/.exec(readFileSync("docs/runner.md", "utf8").replace(/\r/g, "")) ?? [];
  // Its paths are for Windows, and aren't full paths anywhere else.
  const here = process.platform === "win32" ? example : example.replaceAll("C:/", "/");
  const s = checkSettings(JSON.parse(here));
  expect(roleOf(s, "reviewer")?.service).toBe("codex");
  expect(roleOf(s, "coordinator")?.grantFile).not.toBe(roleOf(s, "worker")?.grantFile);
});

test("every setting that switches permissions off is refused, however it is written (rule 8)", () => {
  const off = [
    ["--dangerously-skip-permissions"],
    ["--allow-dangerously-skip-permissions"],
    ["--Dangerously_Skip_Permissions=true"],
    ["--permission-mode", "bypassPermissions"],
    ["--permission-mode=bypassPermissions"],
    ["--permission-mode", '"bypass-permissions"'],
    ["--settings", '{"permissions":{"defaultMode":"bypassPermissions"}}'],
    ["--settings", '{"permissions":{"defaultMode":"\\u0062ypassPermissions"}}'],
    ["--dangerously-bypass-approvals-and-sandbox"],
    ["--yolo"],
    ["--yolo=true"],
    ["-s", "danger-full-access"],
    ["--sandbox=danger-full-access"],
    ["-sdanger-full-access"],
    ["-c", 'sandbox_mode="danger-full-access"'],
    ["-c", "sandbox_mode='danger-full-access'"],
    ["-c", 'sandbox_mode = "\\u0064anger-full-access"'],
    ["-c", 'default_permissions=":danger-full-access"'],
    ["-c", 'default_permissions=":danger-no-sandbox"'],
  ];
  for (const args of off) {
    expect(claude({ args }), args.join(" ")).toContain("switches permissions off");
    expect(codex({ args }), args.join(" ")).toContain("switches permissions off");
    expect(claude({ command: ["claude", ...args] })).toContain("switches permissions off");
  }
  // The same in a settings file that Claude is told to read.
  const dir = mkdtempSync(join(tmpdir(), "hub-runner-"));
  try {
    const file = join(dir, "claude.json");
    writeFileSync(file, '{"permissions":{"defaultMode":"bypassPermissions"}}');
    expect(claude({ args: ["--settings", file] })).toContain("switches permissions off");
    expect(claude({ args: [`--settings=${file}`] })).toContain("switches permissions off");
    writeFileSync(file, '{"permissions":{"disableBypassPermissionsMode":"disable"}}');
    expect(claude({ args: ["--settings", file] })).toBe("taken");
  } finally {
    rmSync(dir, { recursive: true });
  }
  // What only says which commands are allowed stays the owner's choice.
  expect(
    claude({ args: ["--permission-mode", "acceptEdits", "--allowedTools", "Bash(pnpm *)"] }),
  ).toBe("taken");
  for (const args of [["--full-auto"], ["--not-so-yolo"], ["--sandbox", "workspace-write"]])
    expect(codex({ args })).toBe("taken");
});

test("a shell, more rights and what the runner sets itself are refused (B122, B123)", () => {
  for (const command of [
    ["sh"],
    ["/bin/bash", "-c"],
    ["C:\\Windows\\cmd.exe"],
    ["nice", "zsh"],
    ["pwsh"],
  ])
    expect(claude({ command })).toContain("is a shell");
  expect(claude({ command: ["sudo", "claude"] })).toContain("more rights");
  expect(claude({ command: ["claude.cmd"] })).toContain("needs a shell");
  // A check in the worker's own session would be no check.
  for (const args of [["--continue"], ["--resume=x"], ["--session-id", "x"], ["--worktree"]])
    expect(claude({ args })).toContain("The runner sets it");
  for (const args of [["resume"], ["--cd", "/x"]])
    expect(codex({ args })).toContain("The runner sets it");
});

const connect = {
  ...{ runtime: at("Hub"), script: at("client.cjs"), grantFile: at("runner.grant") },
  session: "0b9e7f1a-0000-4000-8000-000000000001",
};
test("a run is told fixed words with only a key and a project ID in them (rule 9)", () => {
  const told = instruction({ role: "worker", key: "PS-12", projectId: "p1" }, "'node' 'turn' --");
  expect(told).toContain("item PS-12 of the project with the ID p1");
  expect(told).toContain("on the branch hub/ps-12.");
  expect(told).toContain("'node' 'turn' --");
  for (const key of ["PS-12; rm", "$(id)", "../PS-1", "PS-0", "PS-12\n", ""])
    expect(() => instruction({ role: "worker", key, projectId: "p1" })).toThrow();
  for (const projectId of ["p 1", "", "--x", "p1\n"])
    expect(() => instruction({ role: "reviewer", key: "PS-1", projectId })).toThrow();
  const check = instruction({ role: "reviewer", key: "PS-12", projectId: "p1" });
  expect(check).toMatch(/Don't claim it.*Change nothing in the work/);
  // Where there is a coordinator a checker can't close, and its row says so (B156).
  expect(check).toContain(
    "Then settle it as its row in queue says: pass it on, close it, or return it with what to correct.",
  );
  expect(check).toContain("don't close it: pass it on with answer and approved, and say why.");
  expect(check).toContain("run the tests, and try to break it.");
  // The page for coordinators has them merge, which nobody does in a run of the runner's.
  expect(check).toContain(
    "don't merge, push or switch branches, not even if you are the coordinator",
  );
  expect(check).toContain("say in the note that its branch still has to be merged.");
  expect(told).toContain("Don't merge, push, rebase or switch branches");
  const groom = instruction({ role: "coordinator", projectIds: ["p1", "p2"], below: 3 });
  expect(groom).toMatch(/p1, p2.*first 3 items.*Leave the owner's goals alone/);
  // The words come before every flag that takes a list, and Hub's connection comes last.
  const program = { args: ["--allowedTools", "Read", "Edit"], model: "sonnet" };
  const words = programArguments("claude", program, told, connect);
  expect(words.slice(0, 5)).toEqual(["-p", told, "--output-format", "stream-json", "--verbose"]);
  expect(words.slice(5, 10)).toEqual(["--model", "sonnet", ...program.args]);
  expect([words[10], ...words.slice(12)]).toEqual(["--mcp-config", "--strict-mcp-config"]);
  expect(JSON.parse(words[11] ?? "")).toMatchObject({
    mcpServers: { "project-hub": { env: { PROJECT_HUB_SESSION: connect.session } } },
  });
  const other = programArguments(
    "codex",
    { args: ["--sandbox", "workspace-write"] },
    told,
    connect,
  );
  expect(other.slice(0, 5)).toEqual(["exec", "--json", told, "--sandbox", "workspace-write"]);
  expect(other.at(-1)).toContain(`PROJECT_HUB_SESSION = "${connect.session}"`);
  expect(turnPrefix("/a b/turn.cjs", "/no de", "darwin", false)).toBe(
    "'/no de' '/a b/turn.cjs' --",
  );
  expect(turnPrefix("/t.cjs", "/Hub", "darwin", true)).toMatch(/^ELECTRON_RUN_AS_NODE=1 '/);
  expect(turnPrefix("C:\\t.cjs", "C:\\Hub.exe", "win32", true)).toBeUndefined();
  expect(turnPrefix("C:\\t.cjs", "C:\\node.exe", "win32", false)).toBe(
    '"C:\\node.exe" "C:\\t.cjs" --',
  );
});

test("API keys, paid providers and other sessions are taken out of the environment (rule 7)", () => {
  const from = {
    PATH: "/bin",
    ANTHROPIC_API_KEY: "k",
    anthropic_auth_token: "k",
    OPENAI_API_KEY: "k",
    CODEX_API_KEY: "k",
    CLAUDE_CODE_USE_BEDROCK: "1",
    CLAUDE_CODE_USE_VERTEX: "1",
    CLAUDE_CODE_USE_POWERSHELL_TOOL: "1",
    CLAUDE_CODE_OAUTH_TOKEN: "sign-in",
    PROJECT_HUB_GRANT: "secret",
    PROJECT_HUB_SESSION: "s",
    CLAUDE_CODE_SESSION_ID: "s",
    CLAUDECODE: "1",
    GIT_DIR: "/elsewhere",
  };
  const { env, left, unneeded } = programEnv(from, false);
  // The owner's own sign-in stays theirs: it isn't a key that bills by use.
  expect(Object.keys(env).sort()).toEqual([
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_USE_POWERSHELL_TOOL",
    "PATH",
  ]);
  expect(left.join(" ").toUpperCase()).toBe(
    "ANTHROPIC_API_KEY CLAUDE_CODE_USE_BEDROCK CLAUDE_CODE_USE_VERTEX CODEX_API_KEY OPENAI_API_KEY ANTHROPIC_AUTH_TOKEN",
  );
  expect(unneeded).toEqual([]);
  const kept = programEnv(from, true);
  expect(kept.env).toMatchObject({ ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "k" });
  expect(kept.left).toEqual(["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"]);
  expect(kept.env).not.toHaveProperty("PROJECT_HUB_GRANT");
});

test("no run gets a key of Hub, Cloudflare or GitHub, and the rest of the environment stays (B212)", () => {
  const keys = [
    ...["PROJECT_HUB_KEY", "HUB_SETUP_CODE", "HUB_SERVICE_KEY", "PROJECT_HUB_NEXT_SECRET"],
    ...["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_API_KEY", "CF_API_TOKEN", "CF_ACCESS_CLIENT_SECRET"],
    ...["GITHUB_TOKEN", "GH_TOKEN", "gh_enterprise_token", "GITHUB_PAT", "TUNNEL_TOKEN"],
    ...["GITHUB_PERSONAL_ACCESS_TOKEN", "HOMEBREW_GITHUB_API_TOKEN", "GITHUB_APP_PRIVATE_KEY"],
    ...["GITHUBTOKEN", "GITHUB_AUTH", "GITHUB_OAUTH", "GIT_TOKEN", "WRANGLER_AUTH"],
    ...["CLOUDFLARED_TOKEN", "VITE_CLOUDFLARE_TOKEN"],
  ];
  // What isn't a key, what heavy jobs take turns by, and what a project's own tests may need.
  const stay = [
    ...["Path", "PROJECT_HUB_TURNS", "PROJECT_HUB_TURN", "PROJECT_HUB_PROFILE", "HUB_STORAGE"],
    ...["CLOUDFLARE_ACCOUNT_ID", "GITHUB_REPOSITORY", "GITHUB_ACTIONS", "GITHUB_PATH", "GH_HOST"],
    ...["CLAUDE_CODE_OAUTH_TOKEN", "NPM_TOKEN", "HUGGING_FACE_HUB_TOKEN", "DATABASE_PASSWORD"],
    ...["SSH_AUTH_SOCK", "MONKEY", "HUB_KEYBOARD", "HUB_ROUNDS", "SSH_TUNNEL_PASSWORD"],
    ...["GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_AUTHOR_NAME", "GIT_ASKPASS", "GITLAB_TOKEN"],
  ];
  const from = Object.fromEntries([...keys, ...stay].map((name) => [name, "made up"]));
  // Neither is a reason to give a run one of these: they pay for nothing.
  for (const allowKeys of [false, true]) {
    const { env, left, unneeded } = programEnv(from, allowKeys);
    expect(Object.keys(env).sort()).toEqual([...stay].sort());
    expect(unneeded).toEqual([...keys].sort());
    expect(left).toEqual([]);
  }
  // A key of Hub or GitHub is known by its form too, whatever the variable is called.
  const [any, hex] = ["Aa0_-".repeat(9).slice(0, 43), "0a".repeat(32)];
  const known = {
    ...{ HUB_SERVICE_LIMITED: `hub_${any}`, HUBSITE_PUBLISH: `hubsite_publish.example.com_${hex}` },
    ...{ PUBLISH_KEY: `github_pat_${"a".repeat(30)}`, MINE: `ghp_${"a".repeat(36)}` },
    ...{ HEADER: `Bearer ghp_${"a".repeat(36)}`, QUOTED: `"hub_${any}"`, LINE: ` hub_${any}\r\n` },
    ...{ BOTH: `'bearer ghs_${"a".repeat(20)}.${"b".repeat(20)}'\n` },
    ...{
      HEAD: `Authorization: token gho_${"a".repeat(36)}`,
      LIST: `one,ghu_${"a".repeat(36)},two`,
    },
    ...{ ADDRESS: `https://x:ghp_${"a".repeat(36)}@github.com/a/b`, LOUD: `BEARER hub_${any},` },
    // A letter or a digit right before it can be the end of something else, and more can come behind.
    ...{
      QUERY: `u=https%3A%2F%2Fexample.com%3Fkey%3Dhub_${any}`,
      COLON: `x%3aghp_${"a".repeat(36)}`,
    },
    ...{ JSON: JSON.stringify({ a: `x\nghp_${"a".repeat(36)}` }), CODE: `x\\u003dhub_${any}` },
    ...{ UNDER: `token_ghp_${"a".repeat(36)}`, DASH: `hub_${any}-1`, LONG: `hub_${any}0` },
  };
  const other = {
    HUB_SERVICE: "https://hub.example.com",
    NAME: "hub_name",
    PUBLISH: hex,
    WHO: "Bearer x",
    PLACE: `/home/x/my-hub_${any}`,
    WORD: `laughs_${"a".repeat(36)}`,
  };
  expect(programEnv({ ...known, ...other }, false)).toEqual({
    ...{ env: other, left: [], unneeded: Object.keys(known).sort() },
  });
  // Git stops with an error when a value is missing that it was told of.
  const header = { GIT_CONFIG_VALUE_0: known.HEAD };
  expect(programEnv(header, false)).toEqual({
    ...{ env: { GIT_CONFIG_VALUE_0: "" }, left: [], unneeded: ["GIT_CONFIG_VALUE_0"] },
  });
});

test("a usage limit is read from what each program prints, and the rest is a sign of life (B123)", () => {
  const now = new Date(2027, 2, 19, 10, 0).getTime();
  const says = (name: "claude" | "codex", event: unknown) =>
    signalIn(name, typeof event === "string" ? event : JSON.stringify(event), now);
  const info = (status: string, more: object = {}) => ({
    type: "rate_limit_event",
    rate_limit_info: { status, ...more },
  });
  const later = Math.round(now / 1000) + 7200;
  expect(says("claude", info("rejected", { resetsAt: later }))).toEqual({
    limit: { until: later * 1000, hard: true },
  });
  expect(says("claude", info("rejected"))).toEqual({ limit: { until: undefined, hard: true } });
  for (const status of ["allowed", "allowed_warning"])
    expect(says("claude", info(status, { resetsAt: later }))).toEqual({});
  expect(says("claude", { type: "result", is_error: true, api_error_status: 429 })).toEqual({
    limit: { hard: false },
  });
  const waits = { type: "system", subtype: "api_retry", usage_limit: { resets_at: later } };
  expect(says("claude", waits)).toEqual({ limit: { until: later * 1000, hard: true } });
  expect(says("claude", { type: "assistant", error: "authentication_failed" })).toEqual({
    trouble: true,
  });
  const words = "You’ve hit your usage limit. Upgrade or try again at";
  const failed = (message: string) => ({ type: "turn.failed", error: { message } });
  expect(says("codex", failed(`${words} Mar 20th, 2027 3:36 PM.`)).limit?.until).toBe(
    new Date(2027, 2, 20, 15, 36).getTime(),
  );
  expect(says("codex", { type: "error", message: `${words} 12:05 AM.` }).limit?.until).toBe(
    new Date(2027, 2, 19, 0, 5).getTime(),
  );
  expect(codexTime("try again later", now)).toBeUndefined();
  expect(says("codex", failed("Reconnecting 1/5"))).toEqual({});
  for (const line of ["", "not JSON", "null", "[]", '"x"', '{"type":7}', '{"type":"new.event"}']) {
    expect(says("claude", line)).toEqual({});
    expect(says("codex", line)).toEqual({});
  }
  // An hour when no time is given or it has passed, and never more than eight days.
  expect(restUntil(undefined, now)).toBe(now + 3_600_000);
  expect(restUntil(now - 1, now)).toBe(now + 3_600_000);
  expect(restUntil(now + 5, now)).toBe(now + 5);
  expect(restUntil(now + 1e12, now)).toBe(now + 8 * 86_400_000);
});

const row = (key: string, more: Partial<QueueRow> = {}): QueueRow => ({
  ...{ projectId: "p1", id: `id-${key}`, key, revision: 1, stage: "To do", blocked: 0 },
  ...more,
});
const next = (key: string, more: Partial<NextRow> = {}): NextRow => ({
  ...{ projectId: "p1", id: `id-${key}`, key, revision: 1, ready: true },
  ...more,
});
const view = (more: Partial<View>): View => ({
  ...{ now: 1000, projects: new Set(["p1"]), worker: "claude", reviewer: "codex" },
  ...{ busy: new Set(), again: [], queue: [], checks: [], next: [] },
  ...more,
});
const order = (can: Candidate[]) => can.map((c) => `${c.key} ${c.role} ${c.why}`);

test("finishing comes before starting, and Hub's order is kept (rule 5)", () => {
  const { can, not } = candidates(
    view({
      next: [
        next("PS-9", {
          ready: false,
          bars: [{ reason: "blocked", by: ["PS-8", "Mallory's title"] }],
        }),
        next("PS-8"),
        next("PS-7"),
        next("ZZ-1", { projectId: "p2" }),
        next("PS-10", { ready: false, bars: [{ reason: "assigned", by: ["Sam"] }] }),
      ],
      queue: [
        row("PS-5"),
        row("PS-6", { hold: true }),
        row("PS-1", { stage: "Doing", returned: true }),
      ],
      checks: [
        row("PS-3", { stage: "Review", review: { request: "r3" } }),
        row("PS-4", { stage: "Review", review: { own: true } }),
        // The reviewer's name coordinates here, and another agent looks first (B156).
        row("PS-11", { stage: "Review", review: { request: "r11", wait: true } }),
      ],
      again: [
        { ...{ projectId: "p1", id: "id-PS-2", key: "PS-2" }, role: "worker", tries: 1, after: 0 },
      ],
    }),
  );
  expect(order(can)).toEqual([
    "PS-1 worker returned",
    "PS-2 worker again",
    "PS-3 reviewer check",
    "PS-5 worker assigned",
    "PS-8 worker next",
    "PS-7 worker next",
  ]);
  const why = Object.fromEntries(not.map((n) => [n.key, n.why]));
  expect(why["PS-9"]).toBe("it is blocked by PS-8");
  expect(why["PS-10"]).toBe("it is assigned to someone else");
  expect(why["PS-4"]).toContain("a grant of its own");
  expect(why["PS-6"]).toBe("it is on hold");
  expect(why["PS-11"]).toBe("another agent was asked to review it first");
  expect(why["ZZ-1"]).toContain("isn't in your settings");
});

test("one run for each item, waits between tries, and what was given up stays alone (B122)", () => {
  const entry = { projectId: "p1", id: "id-PS-1", key: "PS-1", role: "worker" as const, tries: 1 };
  const first = (more: Partial<View>) => {
    const { can, not } = candidates(view({ next: [next("PS-1")], ...more }));
    return order(can)[0] ?? not[0]?.why;
  };
  expect(first({ busy: new Set(["id-PS-1"]) })).toBe("a run is on it already");
  expect(first({ again: [{ ...entry, after: 9000 }] })).toBe("it is tried again in 8 seconds");
  expect(first({ again: [{ ...entry, after: 0, left: 4 }] })).toContain("every try failed");
  expect(first({ again: [{ ...entry, after: 0, owes: "x" }] })).toContain("has to be released");
  // It is ready in Hub's own list, so it is nobody else's.
  expect(first({ again: [{ ...entry, after: 0 }] })).toBe("PS-1 worker next");
  expect(first({ next: [next("$(id)-1")] })).toBeUndefined();
  expect([1, 2, 3, 6, 9].map(pauseAfter)).toEqual([10_000, 20_000, 40_000, 300_000, 300_000]);
});

test("the last look before a start, and what stops a run (rule 3)", () => {
  const look = (more: Partial<Look> = {}): Look => ({
    ...{ revision: 1, stage: "To do", mine: false, taken: false, holderName: undefined },
    ...{ asked: false, blockedBy: 0, reservedBy: 0, requests: [], activity: [] },
    ...more,
  });
  const may = (more: Partial<Look>, why: Candidate["why"] = "next") =>
    mayStart("worker", look(more), why);
  expect(may({})).toBe("go");
  expect(may({ mine: true, stage: "Doing" })).toBe("go");
  expect(mayStart("worker", undefined, "next")).toBe("drop");
  for (const more of [{ taken: true }, { triage: true }, { stage: "Review" }, { stage: "Done" }])
    expect(may(more)).toBe("drop");
  expect(may({ handedTo: true }, "again")).toBe("drop");
  for (const more of [{ hold: true }, { blockedBy: 1 }, { reservedBy: 1 }, { timeGate: true }])
    expect(may(more)).toBe("wait");
  // Its project can only be read for now (B106).
  expect(may({ readOnly: true })).toBe("wait");
  expect(mayStart("reviewer", look({ stage: "Review", readOnly: true }), "check")).toBe("wait");
  // It was handed out in the cloud, and the owner hasn't allowed it here (B106).
  const reviews = look({ stage: "Review", fromCloud: true });
  for (const why of ["next", "again", "assigned", "returned", "answered"] as const)
    expect(may({ fromCloud: true }, why)).toBe("wait");
  expect(mayStart("reviewer", reviews, "check")).toBe("wait");
  expect(mayStart("worker", look({ fromCloud: true }), "again", true)).toBe("go");
  expect(mayStart("reviewer", reviews, "check", true)).toBe("go");
  // Whoever has it finishes it, and what is settled or somebody else's is no longer the runner's.
  expect(may({ fromCloud: true, mine: true, stage: "Doing" }, "again")).toBe("go");
  for (const more of [{ taken: true }, { stage: "Review" }, { stage: "Done" }])
    expect(may({ fromCloud: true, ...more }, "again")).toBe("drop");
  expect(may({ plan: "needed" })).toBe("wait");
  expect(may({ plan: "approved" })).toBe("go");
  expect(mayStart("reviewer", look({ stage: "Review" }), "check")).toBe("go");
  expect(mayStart("reviewer", look({ stage: "Doing" }), "check")).toBe("drop");
  const stop = (more: Partial<Look>) => mustStop("worker", look({ stage: "Doing", ...more }));
  expect(stop({ mine: true })).toBeUndefined();
  expect(stop({ taken: true })).toBe("taken");
  expect(stop({ hold: true })).toBe("held");
  // Its own question holds it, so it ends by itself.
  expect(stop({ hold: true, asked: true })).toBeUndefined();
  expect(stop({ stage: "Done" })).toBe("closed");
  expect(stop({ triage: true })).toBe("closed");
  expect(stop({ stage: "Review", taken: true })).toBeUndefined();
});

test("a coordinator starts only when it is due, needed, and something has changed (B123)", () => {
  const minute = 60_000;
  const ask = (more: object = {}) =>
    wantsCoordinator({
      ...{ now: 100 * minute, everyMinutes: 30, below: 3, ready: 5, waits: false },
      revisions: { p1: 7, p2: 1 },
      ...more,
    });
  const last = (ago: number, p1: number) => ({
    last: { at: (100 - ago) * minute, revisions: { p1, p2: 1 } },
  });
  expect(ask()).toBe(false);
  expect(ask({ ready: 2 })).toBe(true);
  expect(ask({ waits: true })).toBe(true);
  expect(ask({ ready: 2, ...last(29, 6) })).toBe(false);
  expect(ask({ ready: 2, ...last(31, 7) })).toBe(false);
  expect(ask({ ready: 2, ...last(31, 6) })).toBe(true);
});
