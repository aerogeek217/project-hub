/**
 * What Antigravity's hooks tell Hub of its conversations (ADR 0073). Pure. Hook input is untrusted:
 * only the fields named here are kept, never what was typed, what a tool was given or where the
 * transcript is. The hook runs before each call of the model, so this imports nothing.
 */
export const antigravityKinds = ["start", "turn", "stop", "helper"] as const;
export type AntigravityKind = (typeof antigravityKinds)[number];
export type AntigravityRecord = {
  /** The conversation the owner started, also for what its helpers do. */
  id: string;
  kind: AntigravityKind;
  at: number;
  /** When it began to work, on a `turn`. */
  since?: number;
  /** On a `stop`: its turn ended, and what it runs in the background goes on. */
  busy?: true;
  cwd?: string;
  model?: string;
};
/** Working without a sign for this long says nothing any more: Antigravity may have been closed. */
export const antigravitySilentMs = 3_600_000;

const events: Record<string, AntigravityKind> = {
  SessionStart: "start",
  PreInvocation: "turn",
  Stop: "stop",
};
const text = (v: unknown, max: number) =>
  typeof v === "string" && v !== "" && v.length <= max ? v : undefined;
/**
 * A folder on this computer, by its full path and without a way up in it. A network path is left out,
 * because looking there makes this computer sign in to another one (ADR 0069). Windows takes any two
 * slashes at the start for one, whichever way they lean, and `/??/` for a way to it.
 */
function folder(v: unknown) {
  const path = text(v, 1024);
  return path &&
    /^(?:\/(?![\\/?])|[A-Za-z]:[\\/])/.test(path) &&
    !/\p{Cc}/u.test(path) &&
    !path.split(/[\\/]/).includes("..")
    ? path
    : undefined;
}
function kept(id: string, cwd: unknown, model: unknown) {
  const at = folder(cwd);
  const which = text(model, 200);
  return { id, ...(at ? { cwd: at } : {}), ...(which ? { model: which } : {}) };
}
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** What Hub keeps of a hook's input, or null when it isn't one it notes. */
export function antigravityEvent(raw: unknown): Omit<AntigravityRecord, "at" | "since"> | null {
  if (!isRecord(raw)) return null;
  const { hookEventName: name, conversationId, rootConversationId, cwd, workspacePaths } = raw;
  const kind = typeof name === "string" && Object.hasOwn(events, name) ? events[name] : undefined;
  const own = text(conversationId, 200);
  const id = text(rootConversationId, 200) ?? own;
  if (!kind || !id) return null;
  // A helper's conversation belongs to the one that started it, and only shows that it's alive.
  if (own && own !== id) return kind === "turn" ? { id, kind: "helper" } : null;
  const first = Array.isArray(workspacePaths) ? workspacePaths[0] : undefined;
  // "Required. false if active background tasks are still running."
  const busy = kind === "stop" && raw.fullyIdle === false;
  return {
    ...{ kind, ...kept(id, folder(cwd) ?? first, raw.modelName) },
    ...(busy ? { busy } : {}),
  };
}
/** A record as Hub finds it again, checked once more, since any program can write there. */
export function antigravityRecord(raw: unknown, kind: AntigravityKind): AntigravityRecord | null {
  if (!isRecord(raw) || typeof raw.at !== "number") return null;
  const id = text(raw.id, 200);
  if (!id) return null;
  return {
    ...kept(id, raw.cwd, raw.model),
    ...{ kind, at: raw.at },
    ...(typeof raw.since === "number" ? { since: raw.since } : {}),
    ...(kind === "stop" && raw.busy === true ? { busy: true } : {}),
  };
}
