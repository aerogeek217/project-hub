import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";

type Call = { name: string; arguments: object };
type Tool = { name: string; description: string; inputSchema: Record<string, unknown> };
/**
 * What an agent's program reads as it starts Hub's connector and asks which tools there are, and
 * then for the calls it makes, one after the other. Each line is kept as it came. Without a secret
 * no app has to run.
 */
export async function connected({ secret, calls = [] }: { secret?: string; calls?: Call[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hub-tools-"));
  try {
    const file = join(dir, "client.cjs");
    const entryPoints = ["apps/service/client.ts"];
    buildSync({ entryPoints, bundle: true, platform: "node", outfile: file });
    // Windows needs its whole environment, and no grant may come along with it.
    const env: NodeJS.ProcessEnv = { ...process.env, PROJECT_HUB_GRANT: secret };
    for (const name of ["CLAUDE_CODE_SESSION_ID", "PROJECT_HUB_SESSION", "CLAUDE_PROJECT_DIR"])
      delete env[name];
    const child = spawn(process.execPath, [file, "mcp"], { env });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (data) => {
      out += data;
    });
    const exit = new Promise((resolve) => child.on("close", resolve));
    const lines = [
      { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      { method: "notifications/initialized" },
      { id: 2, method: "tools/list" },
      ...calls.map((params, i) => ({ id: 3 + i, method: "tools/call", params })),
    ];
    child.stdin.end(lines.map((m) => `${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`).join(""));
    await exit;
    const [start = "", listed = "", ...replies] = out.trim().split("\n");
    return {
      instructions: JSON.parse(start).result.instructions as string,
      listed,
      tools: JSON.parse(listed).result.tools as Tool[],
      /** The text of each reply, as the program hands it to the agent. */
      replies: replies.map((line) => JSON.parse(line).result.content[0].text as string),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
/** What a connector tells an agent that asks which tools there are. */
export async function descriptions() {
  const { tools } = await connected();
  return Object.fromEntries(tools.map((t) => [t.name, t.description]));
}
