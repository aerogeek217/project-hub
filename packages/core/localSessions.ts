import {
  type HarnessSession,
  type HarnessSource,
  type HarnessStatus,
  harnessSessionId,
  inert,
} from "../contracts/harness";
import { type AntigravityKind, type AntigravityRecord, antigravitySilentMs } from "./antigravity";

/**
 * The built-in session reader (ADR 0035). Pure: maps what Claude Code's session
 * registry and Codex's session files say onto the projection ADR 0028 defined
 * for Agent Lookout, with the same ids, so dedupe and manual links carry over.
 * Every field is optional; anything that does not fit is dropped, not guessed.
 */
export const claudeSourceId = "claude-code";
export const codexSourceId = "codex";
export const antigravitySourceId = "antigravity";

/** A status written a moment before the start is the same moment. */
const slackMs = 1000;
/** A gone Claude Code process is shown as finished for this long after its last status. */
export const finishedForMs = 24 * 3_600_000;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 4096) =>
  typeof v === "string" && v !== "" && v.length <= max ? v : undefined;
/** A time that could be right: a positive epoch millisecond not far in the future. */
export function plausible(v: unknown, now: number) {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= now + 60_000 ? v : null;
}
function basename(cwd: string | null) {
  return cwd ? (cwd.split(/[\\/]/).filter(Boolean).pop() ?? "") : "";
}
function since(statusSince: number | null, startedAt: number | null) {
  return statusSince !== null && startedAt !== null && statusSince < startedAt - slackMs
    ? null
    : statusSince;
}
/** What a session is called: its own name, or one of Hub's, which no agent goes by. */
function nameOf(name: unknown, cwd: string | null, id: string) {
  const own = typeof name === "string" ? inert(name, 120) : "";
  return own ? { name: own } : { name: inert(basename(cwd), 120) || id, unnamed: true as const };
}
function idOf(prefix: string, value: string) {
  const id = `${prefix}:${value}`;
  return harnessSessionId.safeParse(id).success ? id : null;
}

const claudeStatus: Record<string, HarnessStatus> = {
  busy: "working",
  shell: "working",
  waiting: "needs-you",
  idle: "idle",
};
const backgroundStatus: Record<string, HarnessStatus> = {
  working: "working",
  blocked: "needs-you",
  done: "finished",
  stopped: "finished",
  failed: "failed",
};
const surfaces: Record<string, HarnessSession["surface"]> = {
  "claude-vscode": "vscode",
  "claude-desktop": "desktop",
};

/**
 * One entry of `<claude home>/sessions/<pid>.json`, or null when it is not a
 * session: malformed, or a daemon. `alive` is whether its process exists.
 */
export function claudeSession(raw: unknown, alive: boolean, now: number): HarnessSession | null {
  if (!isRecord(raw)) return null;
  const pid = raw.pid;
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return null;
  const kind = raw.kind;
  if (kind !== undefined && kind !== "interactive" && kind !== "bg") return null;
  if (raw.cwd !== undefined && raw.cwd !== null && typeof raw.cwd !== "string") return null;
  const cwd = str(raw.cwd) ?? null;
  const id = idOf(claudeSourceId, str(raw.sessionId, 200) ?? str(raw.jobId, 200) ?? String(pid));
  if (!id) return null;

  let status: HarnessStatus = claudeStatus[String(raw.status)] ?? "unknown";
  const job = kind === "bg" ? backgroundStatus[String(raw.state)] : undefined;
  if (status === "idle" && job && raw.state !== "working") status = job;
  if (!alive) status = "finished";
  const startedAt = plausible(raw.startedAt, now);
  const session: HarnessSession = {
    id,
    source: claudeSourceId,
    ...(typeof raw.entrypoint === "string"
      ? { surface: surfaces[raw.entrypoint] ?? "terminal" }
      : {}),
    ...nameOf(raw.name, cwd, id),
    cwd,
    status,
    startedAt,
    statusSince: since(plausible(raw.statusUpdatedAt, now), startedAt),
    stale: false,
  };
  if (status === "needs-you" && raw.status === "waiting") {
    const w = raw.waitingFor;
    session.waitingReason =
      w === "permission prompt" ? "permission" : w === "input needed" ? "question" : "other";
  }
  return session;
}

/** The kept fields of a Codex `session_meta` line. */
export type CodexMeta = {
  id?: string;
  timestamp?: string;
  cwd?: string;
  source?: string;
  originator?: string;
};
function parse(line: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(line);
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}
/** The first line of a Codex session file, when it is a `session_meta` line. Nothing else is kept. */
export function codexMeta(line: string): CodexMeta | null {
  if (!line.includes('"session_meta"')) return null;
  const v = parse(line);
  if (v?.type !== "session_meta" || !isRecord(v.payload)) return null;
  const p = v.payload;
  const out: CodexMeta = {
    id: str(p.id, 100),
    timestamp: str(p.timestamp, 64),
    cwd: str(p.cwd),
    source: str(p.source, 64),
    originator: str(p.originator, 64),
  };
  for (const k of Object.keys(out) as (keyof CodexMeta)[]) if (out[k] === undefined) delete out[k];
  return out;
}

const codexTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
export function parseCodexTime(v: unknown) {
  if (typeof v !== "string" || !codexTime.test(v)) return null;
  const at = Date.parse(v);
  return Number.isSafeInteger(at) ? at : null;
}
const lineTime = /^\{"timestamp":"([^"]{1,64})"/;
const turnHint = /"type":"(?:task|turn)_/;
const turnType = /^(?:task|turn)_/;

export type CodexTail = {
  /** The newest turn event; null when the whole file holds none, undefined when not found in the tail. */
  lastTurn: string | null | undefined;
  lastTurnAt: number | null;
  lastLineAt: number | null;
};
/**
 * The newest turn event and the time of the last complete line, from the end
 * of a session file. `whole` says the text starts at the file's start; when it
 * does not, the first, partial line is skipped. Only turn lines are parsed:
 * the conversation is never read into objects.
 */
export function codexTail(text: string, whole: boolean): CodexTail {
  const lines = text.split("\n");
  lines.pop(); // the part after the last newline is still being written
  if (!whole) lines.shift();
  const out: CodexTail = { lastTurn: whole ? null : undefined, lastTurnAt: null, lastLineAt: null };
  let found = false;
  for (let i = lines.length - 1; i >= 0 && !(found && out.lastLineAt !== null); i--) {
    const line = lines[i] ?? "";
    out.lastLineAt ??= parseCodexTime(lineTime.exec(line)?.[1]);
    if (found || !line.includes('"event_msg"') || !turnHint.test(line)) continue;
    const v = parse(line);
    const type = v && isRecord(v.payload) ? v.payload.type : undefined;
    if (v?.type === "event_msg" && typeof type === "string" && turnType.test(type)) {
      out.lastTurn = type;
      out.lastTurnAt = parseCodexTime(v.timestamp);
      found = true;
    }
  }
  return out;
}

/** Names by thread id, lowercase, from `session_index.jsonl`; the newest line wins. */
export function parseSessionIndex(text: string) {
  const names = new Map<string, string>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const v = parse(line);
    if (!v || typeof v.id !== "string" || !v.id || typeof v.thread_name !== "string") continue;
    const name = v.thread_name.trim();
    if (name) names.set(v.id.toLowerCase(), name);
  }
  return names;
}

const underWay = new Set(["task_started", "turn_started"]);
const over = new Set(["task_complete", "turn_complete", "turn_aborted"]);
function codexSurface(meta: CodexMeta | null): HarnessSession["surface"] {
  if (meta?.originator === "Codex Desktop") return "desktop";
  if (meta?.source === "vscode") return "vscode";
  if (meta?.source === "cli" || meta?.source === "exec") return "terminal";
  return undefined;
}

/**
 * One Codex session. `open` is whether its writer lock is there: "unknown"
 * when the lock folder is missing, as with Codex before 0.155. Never "needs
 * you": Codex does not record approval waits.
 */
export function codexSession(input: {
  threadId: string;
  meta: CodexMeta | null;
  tail: CodexTail;
  open: boolean | "unknown";
  name?: string;
  writtenAt?: number;
  now: number;
}): HarnessSession {
  const { tail, meta, now } = input;
  const id = `${codexSourceId}:${input.threadId}`;
  const cwd = meta?.cwd ?? null;
  let status: HarnessStatus;
  if (tail.lastTurn === null) status = "idle";
  else if (typeof tail.lastTurn !== "string") status = "unknown";
  else if (underWay.has(tail.lastTurn)) status = "working";
  else if (over.has(tail.lastTurn)) status = "idle";
  else status = "unknown";
  if (status !== "unknown" && input.open === false) status = "finished";

  const startedAt = plausible(parseCodexTime(meta?.timestamp), now);
  let statusSince: number | null = null;
  if (status === "working" || (status === "idle" && tail.lastTurn !== null))
    statusSince = plausible(tail.lastTurnAt, now);
  else if (status === "idle" || status === "finished")
    statusSince = plausible(tail.lastLineAt, now);
  const written =
    input.writtenAt === undefined ? null : plausible(Math.floor(input.writtenAt), now);
  const surface = codexSurface(meta);
  return {
    id,
    source: codexSourceId,
    ...(surface ? { surface } : {}),
    ...nameOf(input.name, cwd, id),
    cwd,
    status,
    startedAt,
    statusSince: since(statusSince, startedAt),
    ...(written !== null && (startedAt === null || written >= startedAt - slackMs)
      ? { lastWriteAt: written }
      : {}),
    stale: false,
  };
}

/**
 * The conversations Antigravity's hooks told Hub of (ADR 0073), each named for its folder, since a
 * hook gives no title. It works from a call of the model until it stops, and on while something runs
 * in the background or a helper calls the model. A start alone is no work, and what was before it
 * doesn't count, since Antigravity may have been closed meanwhile. Never "needs you": no hook says
 * that. `named` gives an ID the name its connection to Hub speaks for.
 */
export function antigravitySessions(
  records: readonly AntigravityRecord[],
  now: number,
  named: (id: string) => string = (id) => id,
): HarnessSession[] {
  const byId = new Map<string, Partial<Record<AntigravityKind, AntigravityRecord>>>();
  for (const record of records) {
    if (plausible(record.at, now) === null) continue;
    byId.set(record.id, { ...byId.get(record.id), [record.kind]: record });
  }
  return [...byId].flatMap(([conversation, { start, turn, stop, helper }]) => {
    const id = idOf(antigravitySourceId, named(conversation));
    const own = [start, turn, stop].flatMap((r) => r ?? []).sort((a, b) => b.at - a.at);
    if (!id || !own[0]) return [];
    const last = Math.max(own[0].at, helper?.at ?? 0);
    const started = start?.at ?? 0;
    const ended = stop && !stop.busy ? stop.at : 0;
    const goesOn = (at = 0) => at >= started && at > ended;
    const working = goesOn(Math.max(turn?.at ?? 0, stop?.busy ? stop.at : 0, helper?.at ?? 0));
    const from =
      working && turn && goesOn(turn.at)
        ? (plausible(turn.since, now) ?? turn.at)
        : Math.max(started, ended) || last;
    const silent = working && now - last > antigravitySilentMs;
    const cwd = own.find((r) => r.cwd)?.cwd ?? null;
    const model = inert(own.find((r) => r.model)?.model ?? "", 60);
    const startedAt = start?.at ?? null;
    return [
      {
        ...{ id, source: antigravitySourceId },
        ...nameOf(undefined, cwd, "Antigravity"),
        ...(model ? { model } : {}),
        cwd,
        status: silent ? "unknown" : working ? "working" : "idle",
        startedAt,
        statusSince: silent ? null : since(from, startedAt),
        lastWriteAt: last,
        stale: false,
      } satisfies HarnessSession,
    ];
  });
}

/** What Hub can say of Antigravity, and what it can't see there. */
export function antigravitySource(heard: boolean): HarnessSource {
  return {
    ...{ id: antigravitySourceId, label: "Antigravity", local: true, reportsWaits: false },
    state: heard ? "ok" : "not heard",
    detail: heard
      ? "Antigravity tells Hub about its sessions."
      : "Hub has heard nothing from Antigravity in the last day.",
    capabilities: {
      status: { level: "yes" },
      needsYou: { level: "no", reason: "Antigravity doesn't tell Hub when it waits for you" },
      quietFor: { level: "yes" },
    },
  };
}

/** The state words a built-in source shows. */
export type LocalSourceState = "ok" | "not found" | "unreadable";
/** What the owner reads about each app before they turn it on. Another app begins here. */
export const appWords: Record<string, { name: string; about: string; note?: string }> = {
  [claudeSourceId]: {
    name: "Claude Code",
    about:
      "While a window is open, Hub reads the session files every five seconds. It never starts, stops or answers a session, and saves nothing it reads. Claude Code also says when a session waits for you.",
  },
  [codexSourceId]: {
    name: "Codex",
    about:
      "While a window is open, Hub reads the session files every five seconds. It never starts, stops or answers a session, and saves nothing it reads. Codex doesn't say when a session waits for you, so Hub shows how long it's been quiet.",
  },
  [antigravitySourceId]: {
    name: "Antigravity",
    about:
      "Antigravity tells Hub when a session starts, goes on and stops, once you've added a few lines to its settings. For a day Hub keeps the conversation's ID, the folder, the model and the times, and nothing that you or Antigravity write. Hub can't see a session's title there, or when it waits for you.",
    note: "These steps follow Google's documentation.",
  },
};
export const appName = (id: string) => appWords[id]?.name ?? id;
export function localSource(id: string, state: LocalSourceState, folder: string): HarnessSource {
  const claude = id === claudeSourceId;
  return {
    id,
    label: appName(id),
    state,
    local: true,
    detail:
      state === "ok"
        ? `Hub reads ${folder}.`
        : state === "not found"
          ? `There's no ${folder} on this computer.`
          : `Hub couldn't read ${folder}.`,
    reportsWaits: claude,
    capabilities: claude
      ? {
          status: { level: "yes" },
          needsYou: { level: "yes" },
          quietFor: { level: "no", reason: "Claude Code only writes down when its status changes" },
        }
      : {
          status: { level: "yes" },
          needsYou: { level: "no", reason: "Codex doesn't write down when it waits for you" },
          quietFor: { level: "yes" },
        },
  };
}

type Read = { sources: HarnessSource[]; sessions: HarnessSession[] };
/**
 * Built-in sessions first. A session Agent Lookout also reports, by harness
 * and session id, is shown once, from the built-in reader; so is a source for
 * this computer that both read.
 */
export function mergeSources(local: Read, lookout: Read): Read {
  const ids = new Set(local.sessions.map((s) => s.id));
  const sources = new Set(local.sources.map((s) => s.id));
  return {
    sources: [...local.sources, ...lookout.sources.filter((s) => s.machine || !sources.has(s.id))],
    sessions: [...local.sessions, ...lookout.sessions.filter((s) => !ids.has(s.id))],
  };
}
