import { eventInputLimit, noteEvent } from "../../packages/platform/antigravity";

/*
 * The hooks of other programs that call Hub. Antigravity's runs before each call of the model, so what
 * only Claude Code's needs is loaded where it is used.
 */

/**
 * Claude Code's PermissionRequest hook (ADR 0036). Run by Hub's own runtime
 * with ELECTRON_RUN_AS_NODE. It forwards the request to Hub and prints one of
 * the two exact decisions, or nothing, so Claude Code's own prompt decides.
 * It always exits 0 and never prints anything else.
 */
export async function runHook(stdin: string, dir: string, timeoutMs: number): Promise<string> {
  const [{ hookAnswer }, { hookOutput }, { askHub }] = await Promise.all([
    import("../../packages/contracts/approvals"),
    import("../../packages/core/approvals"),
    import("../../packages/platform/approvals"),
  ]);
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
  const { hookInputLimit, hookTimeoutSeconds } = await import("../../packages/contracts/approvals");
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

/** How long Antigravity's hook takes at most, also when its input never ends or a disk doesn't answer. */
const noteMs = 2000;
/**
 * Antigravity's hooks (ADR 0073), run as `hook.cjs antigravity <folder>`, with `stop` after it at the
 * end. Each notes in Hub's folder that a conversation started, goes on or stopped, and gives the same
 * answer whatever goes wrong. What a hook at the start or before a call of the model can answer is all
 * optional, so nothing is asked for. At the end Google requires a `decision`, and any other than
 * "continue" lets the agent stop.
 */
async function note(dir: string | undefined) {
  let input = "";
  let much = false;
  process.stdin.setEncoding("utf8");
  // What is too long is read to its end all the same, so that Antigravity isn't cut off.
  for await (const chunk of process.stdin) {
    much ||= input.length + chunk.length > eventInputLimit;
    input = much ? "" : input + chunk;
  }
  if (dir && !much) await noteEvent(input, dir);
}
const answered = () => {
  const answer = process.argv[4] === "stop" ? { decision: "stop" } : {};
  process.stdout.on("error", () => process.exit(0));
  process.stdout.write(`${JSON.stringify(answer)}\n`, () => process.exit(0));
};

if (/hook\.c?js$/.test(process.argv[1] ?? "")) {
  if (process.argv[2] === "antigravity") {
    const late = new Promise((resolve) => setTimeout(resolve, noteMs));
    void Promise.race([note(process.argv[3]).catch(() => {}), late]).then(answered);
  } else
    main()
      .catch(() => {})
      .finally(() => process.exit(0));
}
