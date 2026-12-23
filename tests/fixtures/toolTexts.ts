import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";

/** What a connector tells an agent that asks which tools there are. No app has to run. */
export async function descriptions() {
  const dir = mkdtempSync(join(tmpdir(), "hub-tools-"));
  try {
    const file = join(dir, "client.cjs");
    const entryPoints = ["apps/service/client.ts"];
    buildSync({ entryPoints, bundle: true, platform: "node", outfile: file });
    // Windows needs its whole environment, and no grant may come along with it.
    const env = { ...process.env, PROJECT_HUB_GRANT: undefined };
    const child = spawn(process.execPath, [file, "mcp"], { env });
    let out = "";
    child.stdout.on("data", (data) => {
      out += data;
    });
    const exit = new Promise((resolve) => child.on("close", resolve));
    const lines = [
      { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      { method: "notifications/initialized" },
      { id: 2, method: "tools/list" },
    ];
    child.stdin.end(lines.map((m) => `${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`).join(""));
    await exit;
    const [, listed] = out
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const tools = listed.result.tools as { name: string; description: string }[];
    return Object.fromEntries(tools.map((t) => [t.name, t.description]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
