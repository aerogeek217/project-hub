import { closedAtConnect, instructionsWith } from "../../packages/core/rulesText";

/**
 * What a program gets as it connects: the owner's rules and documents first, then Hub's guide (B156,
 * ADR 0080). Hub is asked for them, and has this long to answer, since the program waits meanwhile.
 */
export const connectWithin = 1500;

type Asked = "late" | { ok: boolean; reason?: string; before?: unknown };
export async function startText(ask: (payload: object) => Promise<Asked>, guide: string) {
  // The program says itself which project it works in, where it can. Its folder is the next best word.
  const folder = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const reply = await ask({ connecting: { folder } });
  if (reply === "late" || (!reply.ok && reply.reason === "unavailable"))
    return instructionsWith(closedAtConnect, guide);
  // An app from before this knows no rules, and refuses the call as one it can't read.
  return instructionsWith(typeof reply.before === "string" ? reply.before : undefined, guide);
}
