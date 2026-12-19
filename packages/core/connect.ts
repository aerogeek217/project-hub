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
    where: "Settings → Developer → Edit Config, in claude_desktop_config.json under mcpServers",
  },
  { id: "codex", label: "Codex app and CLI", where: "~/.codex/config.toml" },
  { id: "claude-code", label: "Claude Code", where: "Run once in a terminal" },
];
export const serverName = "project-hub";

export function connectSetup(
  host: ConnectHost,
  o: { runtime: string; script: string; grantFile: string },
) {
  const args = [o.script, "mcp", "--grant-file", o.grantFile];
  if (host === "claude")
    return JSON.stringify(
      {
        mcpServers: {
          [serverName]: { command: o.runtime, args, env: { ELECTRON_RUN_AS_NODE: "1" } },
        },
      },
      null,
      2,
    );
  if (host === "codex")
    // TOML basic strings take the same escapes JSON writes for paths.
    return [
      `[mcp_servers.${serverName}]`,
      `command = ${JSON.stringify(o.runtime)}`,
      `args = [${args.map((a) => JSON.stringify(a)).join(", ")}]`,
      `env = { ELECTRON_RUN_AS_NODE = "1" }`,
    ].join("\n");
  return [
    "claude mcp add --transport stdio --scope user",
    serverName,
    "--env ELECTRON_RUN_AS_NODE=1 --",
    ...[o.runtime, ...args].map(shellWord),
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
