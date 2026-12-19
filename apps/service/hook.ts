import { hookAnswer, hookInputLimit, hookTimeoutSeconds } from "../../packages/contracts/approvals";
import { hookOutput } from "../../packages/core/approvals";
import { askHub } from "../../packages/platform/approvals";

/**
 * Claude Code's PermissionRequest hook (ADR 0036). Run by Hub's own runtime
 * with ELECTRON_RUN_AS_NODE. It forwards the request to Hub and prints one of
 * the two exact decisions, or nothing, so Claude Code's own prompt decides.
 * It always exits 0 and never prints anything else.
 */
export async function runHook(stdin: string, dir: string, timeoutMs: number): Promise<string> {
  let input: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(stdin);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return "";
    input = value as Record<string, unknown>;
  } catch {
    return "";
  }
  if (input.hook_event_name !== "PermissionRequest") return "";
  // Only what Hub shows goes over the channel: not the transcript path or anything else.
  const { hook_event_name, session_id, cwd, tool_name, tool_input } = input;
  const answer = hookAnswer.safeParse(
    await askHub(dir, { hook_event_name, session_id, cwd, tool_name, tool_input }, timeoutMs),
  );
  return answer.success ? hookOutput(answer.data) : "";
}

async function main() {
  const dir = process.argv[2];
  let stdin = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    stdin += chunk;
    if (stdin.length > hookInputLimit) return;
  }
  if (!dir) return;
  // Give up a little before Claude Code's own limit, so its prompt still decides.
  const out = await runHook(stdin, dir, (hookTimeoutSeconds - 10) * 1000);
  if (out) process.stdout.write(`${out}\n`);
}

if (/hook\.c?js$/.test(process.argv[1] ?? ""))
  main()
    .catch(() => {})
    .finally(() => process.exit(0));
