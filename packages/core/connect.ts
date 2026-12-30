import { shellWord } from "./approvals";

/**
 * Setup for a remembered desktop app (ADR 0038). Pure: the entry an agent
 * app needs to start Hub's client with Hub's own runtime and read its grant
 * from a file. It holds paths only, never the grant.
 */
export type ConnectHost = "claude" | "codex" | "claude-code" | "antigravity";
/**
 * `name` is what the owner would call its access, unless they want another. `tried` says when somebody
 * last did this, so that nobody takes what a maker's documentation says for more than that (PH-124).
 */
export const connectHosts: { id: ConnectHost; label: string; name: string; tried: string }[] = [
  {
    id: "claude",
    label: "Claude desktop app",
    name: "Claude",
    tried: "Nobody has tried these steps yet. They follow Claude's documentation.",
  },
  {
    id: "codex",
    label: "Codex app and CLI",
    name: "Codex",
    tried: "Last tried in December 2026, on Windows.",
  },
  {
    id: "claude-code",
    label: "Claude Code",
    name: "Claude Code",
    tried: "Last tried in December 2026, on Windows.",
  },
  {
    id: "antigravity",
    label: "Antigravity",
    name: "Antigravity",
    tried: "Last tried in December 2026. These steps follow Google's documentation.",
  },
];
/** The app that an access of this name is most likely for. The owner can pick another. */
export const hostNamed = (name: string) =>
  connectHosts
    .filter((h) => name.toLowerCase().includes(h.name.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length)[0]?.id;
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
    what: "Only a single run has this name, such as one from a script or the runner.",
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
/** The file in the owner's own folder that an app reads its servers from. */
const ownFile = (path: string, windows: boolean) =>
  windows ? `%USERPROFILE%\\${path.replaceAll("/", "\\")}` : `~/${path}`;
const outOfGit = "Keep that file out of Git, because its paths only work on this computer.";
/**
 * What to do with the setup, one step after the other. With `update` the app has an entry for Hub
 * already, and it has to be replaced, or the app gets Hub twice or doesn't start (PH-124).
 */
export function connectSteps(
  host: ConnectHost,
  reach: ConnectReach,
  { windows = false, update = false } = {},
): string[] {
  const inServers = (file: string) =>
    update
      ? `Replace the whole ${serverName} part under mcpServers with the text below, so that it's in there only once.`
      : `Paste the text below into ${file}. If the file already lists other servers, add only the ${serverName} part, under mcpServers.`;
  const inToml = update
    ? `Delete the part that starts with [mcp_servers.${serverName}], and the one that starts with [mcp_servers.${serverName}.env] if there is one. Paste the text below in their place.`
    : "Paste the text below at the end, and save.";
  if (reach === "run")
    return [
      host === "codex"
        ? "Put these after codex exec."
        : "Put these after claude -p. That run uses only this connection to Hub and starts no other servers.",
    ];
  if (host === "claude-code") {
    const [where, scope] =
      reach === "folder" ? ["in a terminal, in the folder", "local"] : ["in a terminal", "user"];
    return [
      ...(update
        ? [
            `Remove the old connection: run claude mcp remove ${serverName} --scope ${scope} ${where}.`,
          ]
        : []),
      reach === "folder"
        ? `Run the command below ${where}. Claude Code remembers it for that folder without adding any files there.`
        : `Run the command below once ${where}.`,
      "Restart Claude Code, or the Claude app if you use it there.",
    ];
  }
  if (host === "claude")
    return [
      "In the Claude app, open Settings, then Developer, and choose Edit Config. Open claude_desktop_config.json in a text editor.",
      inServers("it"),
      "Save the file. Quit the Claude app and start it again.",
    ];
  if (host === "codex")
    return reach === "folder"
      ? [
          `Open .codex/config.toml in the folder in a text editor. If it isn't there, make it. ${outOfGit}`,
          inToml,
          "Trust the folder in Codex, then restart Codex.",
        ]
      : [
          `Open ${ownFile(".codex/config.toml", windows)} in a text editor.`,
          inToml,
          "Quit Codex and start it again.",
        ];
  return reach === "folder"
    ? [
        `Open .agents/mcp_config.json in the folder in a text editor. If it isn't there, make it. ${outOfGit}`,
        inServers("it"),
        "Trust the folder in Antigravity, then restart it.",
      ]
    : [
        `Open ${ownFile(".gemini/config/mcp_config.json", windows)} in a text editor. If it isn't there, make it.`,
        inServers("it"),
        "Restart Antigravity. When it asks whether it can use Hub's tools, allow it.",
      ];
}

/**
 * What Hub knows of a connection (PH-124). `old` is one whose connector has fewer tools than this
 * Hub, because its app runs since before an update or starts another copy of Hub. Hub can't tell
 * those two apart, so what it says covers both.
 */
export type Connection = "waiting" | "unknown" | "old" | "current";
export const connectionOf = (g: { tools?: "old" | "current"; last?: number }): Connection =>
  g.tools ?? (g.last === undefined ? "waiting" : "unknown");
export const connectionWords: Record<Connection, string> = {
  waiting: "Hasn't connected yet.",
  unknown: "Hasn't used Hub since you opened it, so Hub can't tell whether it's up to date.",
  old: "Needs a restart: it still has the tools from before Hub was updated. If this is still here after you restart the app, copy its setup again.",
  current: "Up to date.",
};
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
