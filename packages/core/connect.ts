import { shellWord } from "./approvals";

/**
 * Setup for a remembered desktop app (ADR 0038). Pure: the entry an agent
 * app needs to start Hub's client with Hub's own runtime and read its grant
 * from a file. It holds paths only, never the grant.
 */
export type ConnectHost = "claude" | "codex" | "claude-code" | "antigravity";
export const connectHosts: { id: ConnectHost; label: string; where: string; note?: string }[] = [
  {
    id: "claude",
    label: "Claude desktop app",
    where:
      "In the Claude app, open Settings, Developer, Edit Config. Add this under mcpServers in claude_desktop_config.json, then restart the app.",
  },
  {
    id: "codex",
    label: "Codex app and CLI",
    where: "Add this to ~/.codex/config.toml, then restart the app.",
  },
  {
    id: "claude-code",
    label: "Claude Code",
    where:
      "Run this once in a terminal, then restart Claude Code, or the Claude app if you use it there.",
  },
  {
    id: "antigravity",
    label: "Antigravity",
    where:
      "Add this to ~/.gemini/config/mcp_config.json, then restart Antigravity. If the file lists other servers, add only the project-hub part, under mcpServers.",
    note: "Antigravity asks you before it uses a tool, so allow Hub's. These steps follow Google's documentation. Nobody has tried them in Antigravity itself yet.",
  },
];
export const serverName = "project-hub";

/** Where a setup counts: the whole app, one folder, or one run of the program (B119). */
export type ConnectReach = "app" | "folder" | "run";
export const connectReaches: { id: ConnectReach; label: string; what: string }[] = [
  { id: "app", label: "This app", what: "Every session in this app has this name." },
  {
    id: "folder",
    label: "One folder",
    what: "Only sessions in one folder have this name. Others keep theirs.",
  },
  {
    id: "run",
    label: "One run",
    what: "Only one run of the program has this name, for a script or the runner.",
  },
];
/** A path as Windows writes it. */
export const isWindows = (path: string) => /^[A-Za-z]:[\\/]|^\\\\/.test(path);
/**
 * What a name can be for on this computer. One run is left out on Windows: its shells each take
 * quotes in a different way, so no text to copy works in all of them. The runner needs none.
 */
export const reachesOn = (runtime: string) =>
  connectReaches.filter((r) => r.id !== "run" || !isWindows(runtime));
/** The apps that take a setup for one run. Antigravity's documentation names no way to give it one. */
type RunHost = Exclude<ConnectHost, "claude" | "antigravity">;
const takesRun = (host: ConnectHost): host is RunHost => host === "codex" || host === "claude-code";
/** The apps a setup of that reach can be made for. The Claude desktop app's chats have no folder. */
export const hostsFor = (reach: ConnectReach) =>
  connectHosts.filter(
    (h) => reach === "app" || (reach === "run" ? takesRun(h.id) : h.id !== "claude"),
  );
/** Where the setup goes, on this computer. */
export function connectWhere(host: ConnectHost, reach: ConnectReach, windows = false) {
  if (reach === "app") {
    const where = connectHosts.find((h) => h.id === host)?.where ?? "";
    return windows && host === "antigravity"
      ? where.replace("~/.gemini/config/", "%USERPROFILE%\\.gemini\\config\\")
      : where;
  }
  if (host === "antigravity")
    return "Add this to .agents/mcp_config.json in the folder, trust the folder in Antigravity, then restart it. Keep that file out of Git, because its paths are this computer's.";
  if (reach === "folder")
    return host === "codex"
      ? "Add this to .codex/config.toml in the folder, and trust the folder in Codex. Keep that file out of Git, because its paths are this computer's."
      : "Run this once in a terminal, in the folder. Claude Code keeps it for that folder and writes nothing into it.";
  return host === "codex"
    ? "Put these after codex exec."
    : "Put these after claude -p. Only this connection to Hub is used, and no other server is started.";
}

type Paths = { runtime: string; script: string; grantFile: string };
type Entry = Paths & {
  /** The session the run speaks for, so that a run started again keeps its claims (ADR 0043). */
  session?: string;
};
const argsOf = (o: Paths) => [o.script, "mcp", "--grant-file", o.grantFile];
const envOf = (o: Entry): Record<string, string> => ({
  ELECTRON_RUN_AS_NODE: "1",
  ...(o.session ? { PROJECT_HUB_SESSION: o.session } : {}),
});
const mcpServers = (o: Entry, more: string[] = []) => ({
  mcpServers: {
    [serverName]: { command: o.runtime, args: [...argsOf(o), ...more], env: envOf(o) },
  },
});
/**
 * Antigravity gives up on a call after three minutes, so the connector says before that that Hub is
 * still waiting for the owner (ADR 0073).
 */
export const antigravityAnswersWithin = 150;
// TOML basic strings take the same escapes JSON writes for paths.
const tomlArgs = (o: Paths) =>
  `[${argsOf(o)
    .map((a) => JSON.stringify(a))
    .join(", ")}]`;
const tomlEnv = (o: Entry) =>
  `{ ${Object.entries(envOf(o))
    .map(([key, value]) => `${key} = ${JSON.stringify(value)}`)
    .join(", ")} }`;

/**
 * The arguments that connect one run of a program to Hub under a name of its own (B119), each
 * as one word, for a program that starts others without a shell.
 */
export function runArguments(host: RunHost, o: Entry): string[] {
  if (host === "claude-code")
    // Last, because --mcp-config takes every word up to the next option, a prompt included.
    return ["--mcp-config", JSON.stringify(mcpServers(o)), "--strict-mcp-config"];
  const set = (key: string, value: string) => ["-c", `mcp_servers.${serverName}.${key}=${value}`];
  return [
    ...set("command", JSON.stringify(o.runtime)),
    ...set("args", tomlArgs(o)),
    ...set("env", tomlEnv(o)),
  ];
}

export function connectSetup(host: ConnectHost, o: Paths, reach: ConnectReach = "app") {
  if (reach === "run" && takesRun(host)) return runArguments(host, o).map(shellWord).join(" ");
  if (host === "claude") return JSON.stringify(mcpServers(o), null, 2);
  if (host === "antigravity")
    return JSON.stringify(
      mcpServers(o, ["--answer-within", String(antigravityAnswersWithin)]),
      null,
      2,
    );
  if (host === "codex")
    return [
      `[mcp_servers.${serverName}]`,
      `command = ${JSON.stringify(o.runtime)}`,
      `args = ${tomlArgs(o)}`,
      `env = ${tomlEnv(o)}`,
    ].join("\n");
  return [
    `claude mcp add --transport stdio --scope ${reach === "folder" ? "local" : "user"}`,
    serverName,
    "--env ELECTRON_RUN_AS_NODE=1 --",
    ...[o.runtime, ...argsOf(o)].map(shellWord),
  ].join(" ");
}

/** Where Antigravity reads hooks that count for the whole computer. */
export const antigravityHooksFile = (windows: boolean) =>
  windows ? "%USERPROFILE%\\.gemini\\config\\hooks.json" : "~/.gemini/config/hooks.json";
/**
 * What the owner adds to that file, so that Antigravity tells Hub when a conversation starts, goes on
 * and stops (ADR 0073). Its documentation says that a shell runs the command, `sh` or on Windows
 * `cmd.exe`. The time is in seconds, and after it Antigravity goes on by itself. Only the hook for the
 * end has to answer something, so its line says which one it is.
 */
export function antigravityHooks(o: { runtime: string; script: string; dir: string }) {
  const command = isWindows(o.runtime)
    ? `set "ELECTRON_RUN_AS_NODE=1" && "${o.runtime}" "${o.script}" antigravity "${o.dir}"`
    : `ELECTRON_RUN_AS_NODE=1 ${[o.runtime, o.script, "antigravity", o.dir].map(shellWord).join(" ")}`;
  const hook = (more = "") => [{ type: "command", command: command + more, timeout: 5 }];
  return JSON.stringify(
    { [serverName]: { SessionStart: hook(), PreInvocation: hook(), Stop: hook(" stop") } },
    null,
    2,
  );
}

/** A file name for an app's grant: its name in plain letters and part of its ID. */
export function grantFileName(name: string, id: string) {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${slug || "agent"}-${id.replace(/[^a-f0-9]/gi, "").slice(0, 8)}.grant`;
}
