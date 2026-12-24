import { shellWord } from "./approvals";

/**
 * Setup for a remembered desktop app (ADR 0038). Pure: the entry an agent
 * app needs to start Hub's client with Hub's own runtime and read its grant
 * from a file. It holds paths only, never the grant.
 */
export type ConnectHost = "claude" | "codex" | "claude-code";
export const connectHosts: { id: ConnectHost; label: string; where: string }[] = [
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
/** The apps a setup of that reach can be made for. The Claude desktop app's chats have no folder. */
export const hostsFor = (reach: ConnectReach) =>
  reach === "app" ? connectHosts : connectHosts.filter((h) => h.id !== "claude");
/** Where the setup goes. */
export function connectWhere(host: ConnectHost, reach: ConnectReach) {
  if (reach === "app") return connectHosts.find((h) => h.id === host)?.where ?? "";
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
const mcpServers = (o: Entry) => ({
  mcpServers: { [serverName]: { command: o.runtime, args: argsOf(o), env: envOf(o) } },
});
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
export function runArguments(host: Exclude<ConnectHost, "claude">, o: Entry): string[] {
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
  if (reach === "run" && host !== "claude") return runArguments(host, o).map(shellWord).join(" ");
  if (host === "claude") return JSON.stringify(mcpServers(o), null, 2);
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
