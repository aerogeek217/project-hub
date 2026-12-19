import type { Project } from "../contracts";
import {
  type HarnessLink,
  type HarnessSession,
  type HarnessSource,
  type HarnessState,
  harnessCapabilities,
  lookoutHealth,
  lookoutSnapshot,
} from "../contracts/harness";
import { itemByNumber, prefixesOf } from "./keys";
import { workspace } from "./work";

/**
 * Read-only harness sessions (ADR 0028). Pure: validates Agent Lookout's
 * answers, links sessions to projects and items, and words their state.
 */
export class HarnessInvalid extends Error {}

export function readHealth(body: unknown) {
  const parsed = lookoutHealth.safeParse(body);
  if (!parsed.success) throw new HarnessInvalid();
  return parsed.data.version;
}

/** Validate a snapshot and keep only the projection Hub uses. */
export function readSnapshot(
  body: unknown,
): Pick<HarnessState, "sources" | "sessions"> & { generatedAt: number } {
  const parsed = lookoutSnapshot.safeParse(body);
  if (!parsed.success) throw new HarnessInvalid();
  const { generatedAt, sources, sessions } = parsed.data;
  const ids = new Set<string>();
  return {
    generatedAt,
    sources: sources.map((s) => ({
      id: s.id,
      label: s.label,
      state: s.state,
      ...(s.machine ? { machine: s.machine } : {}),
      ...(s.detail ? { detail: s.detail } : {}),
      ...(s.advice ? { advice: s.advice } : {}),
      reportsWaits: s.capabilities?.["needs-you"]?.level === "yes",
      capabilities: Object.fromEntries(
        harnessCapabilities.map(({ id, key }) => {
          const c = s.capabilities?.[key];
          return [
            id,
            c
              ? { level: c.level, ...(c.reason ? { reason: c.reason } : {}) }
              : { level: "unknown" },
          ];
        }),
      ) as HarnessSource["capabilities"],
    })),
    sessions: sessions
      .filter((s) => !ids.has(s.id) && ids.add(s.id))
      .map((s) => ({
        id: s.id,
        source: s.source,
        ...(s.agent ? { agent: s.agent } : {}),
        ...(s.machine ? { machine: s.machine } : {}),
        ...(s.surface ? { surface: s.surface } : {}),
        name: s.name || "Unnamed session",
        cwd: s.cwd,
        ...(s.git?.branch ? { branch: s.git.branch } : {}),
        status: s.status,
        ...(s.status === "needs-you" && s.waitingReason ? { waitingReason: s.waitingReason } : {}),
        ...(s.status === "needs-you" && s.waitingText ? { waitingText: s.waitingText } : {}),
        startedAt: s.startedAt,
        statusSince: s.statusSince,
        ...(s.lastWriteAt !== undefined ? { lastWriteAt: s.lastWriteAt } : {}),
        stale: s.stale ?? false,
      })),
  };
}

/** Same comparison rules as linked locations: case-insensitive on Windows. */
export function normalizeFolder(path: string, platform: string) {
  const win = platform === "win32";
  let p = win ? path.replaceAll("/", "\\") : path;
  const root = win ? /^[a-z]:\\$/i : /^\/$/;
  while (p.length > 1 && !root.test(p) && p.endsWith(win ? "\\" : "/")) p = p.slice(0, -1);
  return win ? p.toLowerCase() : p;
}
export function inside(folder: string, parent: string, platform: string) {
  const f = normalizeFolder(folder, platform);
  const p = normalizeFolder(parent, platform);
  const sep = platform === "win32" ? "\\" : "/";
  return f === p || f.startsWith(p.endsWith(sep) ? p : p + sep);
}

export type SessionLink = HarnessLink & { by: "key" | "id" | "folder" | "manual" };
const keyToken = /(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]{1,5})-([1-9][0-9]{0,5})(?![A-Za-z0-9])/g;
const idToken = /(?<![0-9A-Fa-f])([0-9A-Fa-f]{8})(?![0-9A-Fa-f])/g;

type Index = {
  prefixes: Map<string, Project>;
  ids: Map<string, { project: Project; itemId: string }[]>;
};
function index(projects: Project[]): Index {
  const prefixes = new Map<string, Project>();
  const ids = new Map<string, { project: Project; itemId: string }[]>();
  for (const p of projects) {
    for (const prefix of prefixesOf(p)) prefixes.set(prefix.toUpperCase(), p);
    for (const itemId of workspace(p).items.keys()) {
      const head = itemId.slice(0, 8).toLowerCase();
      if (!/^[0-9a-f]{8}$/.test(head)) continue;
      ids.set(head, [...(ids.get(head) ?? []), { project: p, itemId }]);
    }
  }
  return { prefixes, ids };
}
function byKey(text: string, { prefixes }: Index): SessionLink | null {
  for (const [, prefix, number] of text.matchAll(keyToken)) {
    const project = prefix && prefixes.get(prefix.toUpperCase());
    const itemId = project && itemByNumber(project, Number(number));
    if (project && itemId) return { projectId: project.id, itemId, by: "key" };
  }
  return null;
}
function byId(text: string, { ids }: Index): SessionLink | null {
  for (const [, head] of text.matchAll(idToken)) {
    const found = head ? ids.get(head.toLowerCase()) : undefined;
    // Only an unambiguous prefix links; two items sharing it link neither.
    const only = found?.length === 1 ? found[0] : undefined;
    if (only) return { projectId: only.project.id, itemId: only.itemId, by: "id" };
  }
  return null;
}
function byFolder(cwd: string, projects: Project[], platform: string): SessionLink | null {
  let best: { projectId: string; depth: number } | null = null;
  let tie = false;
  for (const p of projects)
    for (const l of p.locations) {
      if (l.platform !== platform || !inside(cwd, l.path, platform)) continue;
      const depth = normalizeFolder(l.path, platform).length;
      if (!best || depth > best.depth) {
        best = { projectId: p.id, depth };
        tie = false;
      } else if (depth === best.depth && best.projectId !== p.id) tie = true;
    }
  return best && !tie ? { projectId: best.projectId, by: "folder" } : null;
}

/**
 * Link order (ADR 0028): an issue key in the branch or name, then an
 * eight-character ID prefix, then the working folder inside a linked
 * location on this computer, then a manual link. Never a grant.
 */
export function linkSessions(
  sessions: HarnessSession[],
  projects: Project[],
  manual: Record<string, HarnessLink>,
  platform: string,
) {
  const links = new Map<string, SessionLink>();
  const idx = index(projects);
  const known = new Set(projects.map((p) => p.id));
  for (const s of sessions) {
    const texts = [s.branch, s.name].filter((t): t is string => !!t);
    const own = manual[s.id];
    const link: SessionLink | null =
      texts.map((t) => byKey(t, idx)).find((l) => l !== null) ??
      texts.map((t) => byId(t, idx)).find((l) => l !== null) ??
      (s.cwd && !s.machine ? byFolder(s.cwd, projects, platform) : null) ??
      (own && known.has(own.projectId) ? { ...own, by: "manual" } : null);
    if (link) links.set(s.id, link);
  }
  return links;
}

/** Manual links for sessions the source no longer lists are forgotten. */
export function pruneLinks(manual: Record<string, HarnessLink>, sessions: HarnessSession[]) {
  const listed = new Set(sessions.map((s) => s.id));
  return Object.fromEntries(Object.entries(manual).filter(([id]) => listed.has(id)));
}

export function duration(ms: number) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} d`;
}

export type Presence = { text: string; needsYou: boolean };
/**
 * How a session reads. Needs you only when the source reports it; for a
 * source that cannot report every wait, quiet time instead of a guessed wait.
 */
export function presence(
  s: HarnessSession,
  source: Pick<HarnessSource, "reportsWaits"> | undefined,
  now: number,
): Presence {
  if (s.status === "needs-you")
    return {
      text: s.waitingReason ? `Needs you · ${s.waitingReason}` : "Needs you",
      needsYou: true,
    };
  const since = s.statusSince ?? s.startedAt;
  const last = s.lastWriteAt ?? since;
  const label = { working: "Working", idle: "Idle", finished: "Finished", failed: "Failed" }[
    s.status as "working"
  ];
  if (!source?.reportsWaits && (s.status === "working" || s.status === "idle") && last !== null)
    return { text: `${label} · quiet ${duration(now - last)}`, needsYou: false };
  if (!label) return { text: "Status unknown", needsYou: false };
  return {
    text: since !== null ? `${label} · ${duration(now - since)}` : label,
    needsYou: false,
  };
}

/** A linked session as Focus shows it. */
export type SessionHold = {
  id: string;
  name: string;
  itemId?: string;
  needsYou: boolean;
  text: string;
  waitingText?: string;
};
/** Sessions linked to one project, needing you first. */
export function holdsFor(
  projectId: string,
  state: Pick<HarnessState, "sessions" | "sources">,
  links: Map<string, SessionLink>,
  now: number,
): SessionHold[] {
  const sources = new Map(state.sources.map((s) => [s.id, s]));
  const holds: SessionHold[] = [];
  for (const s of state.sessions) {
    const link = links.get(s.id);
    if (link?.projectId !== projectId) continue;
    const p = presence(s, sources.get(s.source), now);
    holds.push({
      id: s.id,
      name: s.name,
      ...(link.itemId ? { itemId: link.itemId } : {}),
      needsYou: p.needsYou,
      text: p.text,
      ...(s.waitingText ? { waitingText: s.waitingText } : {}),
    });
  }
  return holds.sort((a, b) => Number(b.needsYou) - Number(a.needsYou));
}

/** Everything the inspector and session lists show of one linked session (ADR 0030). */
export type SessionView = {
  session: HarnessSession;
  link: SessionLink;
  presence: Presence;
  /** The source's own label, such as Claude Code. */
  harness: string;
};
/** Linked sessions of one project, needing you first, then newest status. */
export function sessionViews(
  projectId: string,
  state: Pick<HarnessState, "sessions" | "sources">,
  links: Map<string, SessionLink>,
  now: number,
): SessionView[] {
  const sources = new Map(state.sources.map((s) => [s.id, s]));
  return state.sessions
    .flatMap((session) => {
      const link = links.get(session.id);
      if (link?.projectId !== projectId) return [];
      const source = sources.get(session.source);
      return [
        {
          session,
          link,
          presence: presence(session, source, now),
          harness: source?.label ?? session.agent ?? session.source,
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(b.presence.needsYou) - Number(a.presence.needsYou) ||
        (b.session.statusSince ?? 0) - (a.session.statusSince ?? 0),
    );
}

export type HolderLane = "sessions" | "agents" | "people" | "open";
export const holderLanes: { id: HolderLane; label: string }[] = [
  { id: "people", label: "People" },
  { id: "agents", label: "Agents" },
  { id: "sessions", label: "Harness sessions" },
  { id: "open", label: "Unassigned" },
];
/** Board rows by who holds an item: a linked session first, then worker or assignee. */
export function holderLane(
  item: { id: string; worker: { kind: string } | null; assignee: { kind: string } | null },
  withSessions: Set<string>,
): HolderLane {
  if (withSessions.has(item.id)) return "sessions";
  const who = item.worker ?? item.assignee;
  if (!who) return "open";
  return who.kind === "Agent" ? "agents" : "people";
}

/** A working session from a source that cannot report waits counts as quiet after this. */
export const quietAfterMs = 10 * 60_000;
/** One row of the Sessions page (ADR 0030): every session, linked or not. */
export type SessionRow = {
  session: HarnessSession;
  link?: SessionLink;
  presence: Presence;
  harness: string;
  /** Time since the session last wrote, only where its source cannot report waits. */
  quietMs: number | null;
};
export function sessionRows(
  state: Pick<HarnessState, "sessions" | "sources">,
  links: Map<string, SessionLink>,
  now: number,
): SessionRow[] {
  const sources = new Map(state.sources.map((s) => [s.id, s]));
  return state.sessions.map((session) => {
    const source = sources.get(session.source);
    const link = links.get(session.id);
    const last = session.lastWriteAt ?? session.statusSince ?? session.startedAt;
    return {
      session,
      ...(link ? { link } : {}),
      presence: presence(session, source, now),
      harness: source?.label ?? session.agent ?? session.source,
      quietMs:
        !source?.reportsWaits && session.status === "working" && last !== null
          ? Math.max(0, now - last)
          : null,
    };
  });
}

/**
 * Needs you first by longest wait, then quiet sessions by longest quiet.
 * Quiet never means waiting: those sources cannot say.
 */
export function sessionBoard(rows: SessionRow[], now: number) {
  const waitedFor = (r: SessionRow) => now - (r.session.statusSince ?? now);
  return {
    needsYou: rows.filter((r) => r.presence.needsYou).sort((a, b) => waitedFor(b) - waitedFor(a)),
    quiet: rows
      .filter((r) => !r.presence.needsYou && (r.quietMs ?? 0) >= quietAfterMs)
      .sort((a, b) => (b.quietMs ?? 0) - (a.quietMs ?? 0)),
  };
}

export const sessionGroupings = ["project", "harness", "machine", "status"] as const;
export type SessionGrouping = (typeof sessionGroupings)[number];
const statusWords: Record<HarnessSession["status"], string> = {
  "needs-you": "Needs you",
  working: "Working",
  idle: "Idle",
  finished: "Finished",
  failed: "Failed",
  unknown: "Status unknown",
};
export const notLinked = "Not linked";
/** Table groups by label; Not linked last, and in each group unlinked then stale rows last. */
export function groupRows(
  rows: SessionRow[],
  by: SessionGrouping,
  titles: Map<string, string>,
): { label: string; rows: SessionRow[] }[] {
  const label = (r: SessionRow) =>
    by === "project"
      ? r.link
        ? (titles.get(r.link.projectId) ?? notLinked)
        : notLinked
      : by === "harness"
        ? r.harness
        : by === "machine"
          ? (r.session.machine ?? "This computer")
          : statusWords[r.session.status];
  const groups = new Map<string, SessionRow[]>();
  for (const r of rows) groups.set(label(r), [...(groups.get(label(r)) ?? []), r]);
  const rank = (r: SessionRow) => (r.session.stale ? 2 : r.link ? 0 : 1);
  return [...groups.entries()]
    .sort(([a], [b]) => Number(a === notLinked) - Number(b === notLinked) || a.localeCompare(b))
    .map(([label, rows]) => ({
      label,
      rows: rows.sort(
        (a, b) => rank(a) - rank(b) || (b.session.statusSince ?? 0) - (a.session.statusSince ?? 0),
      ),
    }));
}

/** How many sessions each link rule linked, for the Sources page. */
export function linkCounts(links: Map<string, SessionLink>) {
  const counts: Record<SessionLink["by"], number> = { key: 0, id: 0, folder: 0, manual: 0 };
  for (const l of links.values()) counts[l.by]++;
  return counts;
}
