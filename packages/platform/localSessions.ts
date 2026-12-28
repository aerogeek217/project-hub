import { constants, type Dirent } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import type { HarnessSession, HarnessSource } from "../contracts/harness";
import {
  type CodexMeta,
  type CodexTail,
  claudeSession,
  claudeSourceId,
  codexMeta,
  codexSession,
  codexSourceId,
  codexTail,
  finishedForMs,
  type LocalSourceState,
  localSource,
  parseSessionIndex,
} from "../core/localSessions";
import { validBranch } from "./github";

/**
 * Reads Claude Code's session registry and Codex's session files on this
 * computer (ADR 0035). Only regular files are opened, never through a link,
 * every read is capped and so is the number of files per poll. Nothing is
 * written and no program is run.
 */
export const claudeEntryLimit = 64 * 1024;
export const claudeEntriesPerPoll = 256;
export const codexHeadLimit = 1024 * 1024;
export const codexTailBytes = 64 * 1024;
export const codexIndexLimit = 4 * 1024 * 1024;
export const codexSessionsPerPoll = 200;
const listLimit = 2000;
const walkDirLimit = 3000;
const walkEveryMs = 60_000;

type Env = Record<string, string | undefined>;
export type LocalReaderOptions = {
  home?: string;
  env?: Env;
  /** Whether a process exists. Defaults to a zero signal, which only tests for it. */
  alive?: (pid: number) => boolean;
  now?: () => number;
};
export type LocalRead = { sources: HarnessSource[]; sessions: HarnessSession[] };
export type LocalReader = {
  /** The apps it can read, each by the ID of its source, with the folder of its session files. */
  apps: readonly { id: string; folder: string }[];
  /** Reads those the owner turned on, and opens no file of another one. */
  read(ids: readonly string[]): Promise<LocalRead>;
};

export function localFolders(o: Pick<LocalReaderOptions, "home" | "env"> = {}) {
  const home = o.home ?? homedir();
  const env = o.env ?? process.env;
  const own = (v: string | undefined) => (v && isAbsolute(v) ? v : undefined);
  return {
    claude: own(env.CLAUDE_CONFIG_DIR) ?? join(home, ".claude"),
    codex: own(env.CODEX_HOME) ?? join(home, ".codex"),
  };
}

export function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // The process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

const missing = (error: unknown) =>
  ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");
// No link is followed, and a FIFO swapped in after the check cannot block the open.
const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

type Piece = { text: string; whole: boolean; size: number; mtimeMs: number; ino: number };
/**
 * At most `max` bytes of a regular file, from its start or its end. With
 * `all`, a larger file is not read at all.
 */
async function readPiece(
  path: string,
  max: number,
  how: { from?: "start" | "end"; all?: boolean } = {},
): Promise<Piece | null> {
  const info = await lstat(path);
  if (!info.isFile() || (how.all && info.size > max)) return null;
  const file = await open(path, flags);
  try {
    const st = await file.stat();
    if (!st.isFile() || st.ino !== info.ino || (how.all && st.size > max)) return null;
    const length = Math.min(st.size, max);
    const position = how.from === "end" ? st.size - length : 0;
    const data = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
      const { bytesRead } = await file.read(data, offset, length - offset, position + offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return {
      text: data.subarray(0, offset).toString("utf8"),
      whole: position === 0,
      size: st.size,
      mtimeMs: st.mtimeMs,
      ino: st.ino,
    };
  } finally {
    await file.close();
  }
}

/** The first line of a file, read a piece at a time up to `max` bytes; null when it is longer. */
async function firstLine(path: string, max: number) {
  const file = await open(path, flags);
  try {
    if (!(await file.stat()).isFile()) return null;
    const chunks: Buffer[] = [];
    let read = 0;
    while (read < max) {
      const chunk = Buffer.alloc(Math.min(64 * 1024, max - read));
      const { bytesRead } = await file.read(chunk, 0, chunk.length, read);
      if (!bytesRead) break;
      const end = chunk.subarray(0, bytesRead).indexOf(0x0a);
      if (end >= 0) {
        chunks.push(chunk.subarray(0, end));
        return Buffer.concat(chunks).toString("utf8");
      }
      chunks.push(chunk.subarray(0, bytesRead));
      read += bytesRead;
    }
    return null;
  } finally {
    await file.close();
  }
}

async function list(dir: string): Promise<Dirent[]> {
  return (await readdir(dir, { withFileTypes: true })).slice(0, listLimit);
}

/** The branch a folder has checked out, from `.git/HEAD` or a worktree's `gitdir`. */
async function branchOf(cwd: string): Promise<string | undefined> {
  if (!isAbsolute(cwd)) return undefined;
  try {
    const dot = join(cwd, ".git");
    const info = await lstat(dot);
    let dir = dot;
    if (info.isFile()) {
      const pointer = await readPiece(dot, 4096, { all: true });
      const path = pointer && /^gitdir: (.+)$/m.exec(pointer.text)?.[1]?.trim();
      if (!path) return undefined;
      dir = resolve(cwd, path);
    } else if (!info.isDirectory()) return undefined;
    const head = await readPiece(join(dir, "HEAD"), 4096, { all: true });
    const branch = head && /^ref: refs\/heads\/(\S+)\s*$/.exec(head.text)?.[1];
    return branch && validBranch(branch) ? branch : undefined;
  } catch {
    return undefined;
  }
}

/** The sessions with the branch their folder has checked out. */
export async function withBranches(sessions: HarnessSession[]) {
  const branches = new Map<string, Promise<string | undefined>>();
  for (const s of sessions) {
    if (!s.cwd) continue;
    if (!branches.has(s.cwd)) branches.set(s.cwd, branchOf(s.cwd));
    const branch = await branches.get(s.cwd);
    if (branch) s.branch = branch;
  }
  return sessions;
}

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const rolloutName = new RegExp(
  `^rollout-\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-(${uuid})(?:_${uuid})?\\.jsonl$`,
  "i",
);
const lockName = new RegExp(`^(${uuid})\\.lock$`, "i");
const two = (n: number) => String(n).padStart(2, "0");
/** Codex files sessions by the local date they were made. */
function recentDays(sessions: string, now: number) {
  const today = new Date(now);
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  return [today, yesterday].map((d) =>
    join(sessions, String(d.getFullYear()), two(d.getMonth() + 1), two(d.getDate())),
  );
}

export function localReader(o: LocalReaderOptions = {}): LocalReader {
  const folders = localFolders(o);
  const alive = o.alive ?? processAlive;
  const now = o.now ?? Date.now;
  const heads = new Map<string, { ino: number; meta: CodexMeta | null }>();
  const tails = new Map<string, { size: number; mtimeMs: number; tail: CodexTail }>();
  let index: { size: number; mtimeMs: number; names: Map<string, string> } | null = null;
  let walked: { at: number; paths: Map<string, string> } | null = null;

  async function exists(path: string) {
    try {
      await lstat(path);
      return true;
    } catch {
      return false;
    }
  }
  async function stateOf(error: unknown, root: string): Promise<LocalSourceState> {
    return missing(error) && !(await exists(root)) ? "not found" : "unreadable";
  }

  async function readClaude(): Promise<{ state: LocalSourceState; sessions: HarnessSession[] }> {
    const root = folders.claude;
    let entries: Dirent[];
    try {
      entries = await list(join(root, "sessions"));
    } catch (error) {
      if (missing(error) && (await exists(root))) return { state: "ok", sessions: [] };
      return { state: await stateOf(error, root), sessions: [] };
    }
    const sessions: HarnessSession[] = [];
    const t = now();
    const files = entries.filter((e) => e.isFile() && e.name.endsWith(".json"));
    for (const e of files.slice(0, claudeEntriesPerPoll)) {
      try {
        const piece = await readPiece(join(root, "sessions", e.name), claudeEntryLimit, {
          all: true,
        });
        if (!piece) continue;
        const raw: unknown = JSON.parse(piece.text);
        const pid = (raw as { pid?: unknown })?.pid;
        const session = claudeSession(raw, typeof pid === "number" && alive(pid), t);
        if (!session) continue;
        const last = session.statusSince ?? session.startedAt ?? 0;
        if (session.status === "finished" && last < t - finishedForMs) continue;
        sessions.push(session);
      } catch {
        // A file that does not parse, or went away, is skipped.
      }
    }
    return { state: "ok", sessions };
  }

  async function names(root: string) {
    try {
      const file = join(root, "session_index.jsonl");
      const info = await lstat(file);
      if (index && index.size === info.size && index.mtimeMs === info.mtimeMs) return index.names;
      const piece = await readPiece(file, codexIndexLimit, { from: "end" });
      if (!piece) return new Map<string, string>();
      index = { size: piece.size, mtimeMs: piece.mtimeMs, names: parseSessionIndex(piece.text) };
      return index.names;
    } catch {
      return new Map<string, string>();
    }
  }
  async function rollouts(dir: string, into: Map<string, string>) {
    let entries: Dirent[];
    try {
      entries = await list(dir);
    } catch {
      return;
    }
    // Newest name first, so a reverted session's later file wins.
    for (const e of entries.sort((a, b) => b.name.localeCompare(a.name))) {
      const thread = e.isFile() ? rolloutName.exec(e.name)?.[1]?.toLowerCase() : undefined;
      if (thread && !into.has(thread)) into.set(thread, join(dir, e.name));
    }
  }
  /** Every day folder, for open sessions made before yesterday; at most once a minute. */
  async function walk(sessionsDir: string, t: number) {
    if (walked && t - walked.at < walkEveryMs) return walked.paths;
    const paths = new Map<string, string>();
    let dirs = 0;
    const subdirs = async (dir: string, pattern: RegExp) => {
      try {
        return (await list(dir))
          .filter((e) => e.isDirectory() && pattern.test(e.name))
          .map((e) => join(dir, e.name));
      } catch {
        return [];
      }
    };
    outer: for (const year of await subdirs(sessionsDir, /^\d{4}$/))
      for (const month of await subdirs(year, /^\d{2}$/))
        for (const day of await subdirs(month, /^\d{2}$/)) {
          if (++dirs > walkDirLimit) break outer;
          await rollouts(day, paths);
        }
    walked = { at: t, paths };
    return paths;
  }

  async function readCodex(): Promise<{ state: LocalSourceState; sessions: HarnessSession[] }> {
    const root = folders.codex;
    try {
      if (!(await lstat(root)).isDirectory()) return { state: "unreadable", sessions: [] };
    } catch (error) {
      return { state: await stateOf(error, root), sessions: [] };
    }
    const t = now();
    // Listed, never opened: opening a lock could disturb the one Codex holds.
    let open: Set<string> | null = null;
    try {
      open = new Set(
        (await list(join(root, "thread-writer-locks")))
          .map((e) => lockName.exec(e.name)?.[1]?.toLowerCase())
          .filter((id): id is string => !!id),
      );
    } catch {
      open = null;
    }
    const sessionsDir = join(root, "sessions");
    const paths = new Map<string, string>();
    for (const day of recentDays(sessionsDir, t)) await rollouts(day, paths);
    const away = [...(open ?? [])].filter((id) => !paths.has(id));
    if (away.length) {
      const all = await walk(sessionsDir, t);
      for (const id of away) {
        const path = all.get(id);
        if (path) paths.set(id, path);
      }
    }
    const named = await names(root);
    const sessions: HarnessSession[] = [];
    const seen = new Set<string>();
    for (const [threadId, path] of [...paths].slice(0, codexSessionsPerPoll)) {
      try {
        const info = await lstat(path);
        if (!info.isFile()) continue;
        seen.add(path);
        let head = heads.get(path);
        if (!head || head.ino !== info.ino) {
          const line = await firstLine(path, codexHeadLimit);
          head = { ino: info.ino, meta: line === null ? null : codexMeta(line) };
          heads.set(path, head);
        }
        let tail = tails.get(path);
        if (!tail || tail.size !== info.size || tail.mtimeMs !== info.mtimeMs) {
          const piece = await readPiece(path, codexTailBytes, { from: "end" });
          if (!piece) continue;
          tail = {
            size: piece.size,
            mtimeMs: piece.mtimeMs,
            tail: codexTail(piece.text, piece.whole),
          };
          tails.set(path, tail);
        }
        sessions.push(
          codexSession({
            threadId,
            meta: head.meta,
            tail: tail.tail,
            open: open === null ? "unknown" : open.has(threadId),
            name: named.get(threadId),
            writtenAt: info.mtimeMs,
            now: t,
          }),
        );
      } catch {
        // Gone or unreadable: skipped this poll.
      }
    }
    for (const cache of [heads, tails])
      for (const path of cache.keys()) if (!seen.has(path)) cache.delete(path);
    return { state: "ok", sessions };
  }

  const apps = [
    { id: claudeSourceId, folder: folders.claude, read: readClaude },
    { id: codexSourceId, folder: folders.codex, read: readCodex },
  ];
  return {
    apps: apps.map(({ id, folder }) => ({ id, folder })),
    async read(ids) {
      const wanted = apps.filter((app) => ids.includes(app.id));
      const found = await Promise.all(wanted.map((app) => app.read()));
      return {
        sources: wanted.map((app, i) =>
          localSource(app.id, found[i]?.state ?? "unreadable", app.folder),
        ),
        sessions: await withBranches(found.flatMap((one) => one.sessions)),
      };
    },
  };
}

/**
 * One Claude Code session's registry entry, read fresh, for the approval
 * checks of ADR 0036: whether it waits for permission, and since when.
 */
export async function claudeEntry(
  claudeHome: string,
  sessionId: string,
  o: { alive?: (pid: number) => boolean; now?: () => number } = {},
): Promise<HarnessSession | null> {
  const dir = join(claudeHome, "sessions");
  const alive = o.alive ?? processAlive;
  const t = (o.now ?? Date.now)();
  let entries: Dirent[];
  try {
    entries = await list(dir);
  } catch {
    return null;
  }
  const want = `${claudeSourceId}:${sessionId}`;
  for (const e of entries
    .filter((d) => d.isFile() && d.name.endsWith(".json"))
    .slice(0, claudeEntriesPerPoll)) {
    try {
      const piece = await readPiece(join(dir, e.name), claudeEntryLimit, { all: true });
      if (!piece?.text.includes(sessionId)) continue;
      const raw: unknown = JSON.parse(piece.text);
      const pid = (raw as { pid?: unknown })?.pid;
      const session = claudeSession(raw, typeof pid === "number" && alive(pid), t);
      if (session?.id === want) return session;
    } catch {}
  }
  return null;
}
