import type { Project } from "../contracts";
import {
  type DiscussionCommand,
  type DiscussionEntry,
  type DiscussionResult,
  type DiscussionsWaiting,
  discussionRequest,
  type Voice,
} from "../contracts/discussions";
import { hiddenIn } from "./clients";
import { type Notice, namesIn, notices, readerKey } from "./discussionInbox";
import { type DiscussionShelf, dealtWith, readable } from "./discussionReading";
import { DiscussionError, reopeningsIn, voiceName, whoFrom } from "./discussions";
import type { Thread } from "./discussionTools";
import { Conflict, clip, storageWhy } from "./index";
import { spotOf } from "./issueTalk";
import { agentName } from "./requests";
import { WorkError } from "./work";

/**
 * What keeps discussions: the catalog, or the browser demo's own storage, which
 * keeps nothing beside them for the owner (PH-15).
 */
export interface DiscussionStore extends DiscussionShelf {
  get(projectId: string): Project | undefined;
  discussions(projectId: string, only?: string): DiscussionEntry[][];
  discuss(command: DiscussionCommand, client: string, by: Voice): { project?: Project };
}
const owner = { kind: "Owner" } as const satisfies Voice;
const me = readerKey(owner);
/** What is kept beside a project's discussions, and beside each one shared with it. */
function keptFor(store: DiscussionStore, projectId: string, all: readonly Thread[]) {
  const { receipts, watches } = store;
  if (!receipts || !watches || !store.alertAcknowledgements) return undefined;
  const guests = all.filter((t) => t.project);
  const ids = new Set(guests.map((t) => t.d.id));
  return {
    receipts: [...receipts(projectId), ...guests.flatMap((t) => receipts(t.home, t.d.id))],
    dealt: dealtWith(store, projectId, all),
    watches: [
      ...watches(projectId, me),
      ...[...new Set(guests.map((t) => t.home))]
        .flatMap((home) => watches(home, me))
        .filter((w) => ids.has(w.discussion)),
    ],
  };
}
/**
 * Discussions for the app's own window (ADR 0052, PH-12). Whoever writes there is
 * the owner, whatever the request says. It is not a client method, so no agent
 * reaches it.
 */
export function discussionDesk(store: DiscussionStore) {
  /** The owner has read it up to a revision, or only these entries of it (PH-15, B148). */
  const markSeen = ({ d, home }: Thread, revision: number, entries?: readonly string[]) => {
    const told = [...d.messages, ...d.resolutions, ...reopeningsIn(d)].filter(
      (e) =>
        e.revision <= revision && e.by.kind !== "Owner" && (!entries || entries.includes(e.id)),
    );
    store.receive?.(
      home,
      me,
      told.map((e) => ({ discussion: d.id, entry: e.id, revision })),
    );
  };
  return (input: unknown): DiscussionResult => {
    const parsed = discussionRequest.safeParse(input);
    if (!parsed.success) {
      const why = hiddenIn(parsed.error);
      return { ok: false, reason: "invalid", ...(why ? { why } : {}) };
    }
    const request = parsed.data;
    try {
      const { projectId } = request.type === "write" ? request.command : request;
      if (!store.get(projectId)) return { ok: false, reason: "conflict" };
      if (request.type === "watch" || request.type === "seen") {
        const [t] = readable(store, projectId, null, request.discussion);
        if (!t) return { ok: false, reason: "conflict" };
        if (request.type === "watch") store.watch?.(t.home, me, request.discussion, request.how);
        else markSeen(t, request.revision, request.entries);
      }
      const project =
        request.type === "write"
          ? store.discuss(request.command, "desktop-owner", owner).project
          : undefined;
      const all = readable(store, projectId, null);
      const kept = keptFor(store, projectId, all);
      const shared = all.flatMap(({ project, home, entries }) =>
        project ? [{ projectId: home, entries: [...entries] }] : [],
      );
      return {
        ok: true,
        discussions: all.flatMap((t) => (t.project ? [] : [[...t.entries]])),
        ...(shared.length ? { shared } : {}),
        ...(project ? { project } : {}),
        ...(kept ? { kept } : {}),
      };
    } catch (e) {
      // The words agents get for these are for them. The window has its own for the owner.
      if (e instanceof DiscussionError) return { ok: false, reason: e.reason };
      // A follow-up the rules for work refuse: nothing was written.
      if (e instanceof WorkError) return { ok: false, reason: "invalid" };
      if (e instanceof Conflict) return { ok: false, reason: "conflict" };
      return { ok: false, reason: "storage", ...storageWhy(e) };
    }
  };
}

/** The message, the outcome or the reopening a row is about, and what it says. */
function aboutOf({ kind, message, resolution, discussion }: Notice) {
  const ended = kind === "reopened" ? resolution?.ended : undefined;
  if (ended) return { id: ended.id, text: ended.reason ?? "" };
  if (message) return { id: message.id, text: message.body };
  return { id: resolution?.id ?? discussion.id, text: resolution?.text ?? "" };
}
/**
 * What waits in the discussions of a project, for as long as nothing changes in them. Where some of
 * them are on issues, what becomes of those counts too, so `revision` is the project's (B150).
 */
type Waits = {
  /** It couldn't be read, so more can wait there than is known. */
  unread?: true;
  of: string[];
  talked: string;
  revision?: number | undefined;
  rows: (Omit<Row, "who"> & { by: Voice })[];
};
type Row = DiscussionsWaiting[number];
/** The revision of a project that couldn't be read, which none has. */
const unknown = -1;
const known = new WeakMap<DiscussionStore, Map<string, Waits>>();
/** A project, or undefined for one that can't be read. That holds up nothing that waits in the others. */
function projectIn(store: DiscussionStore, projectId: string) {
  try {
    return store.get(projectId);
  } catch {
    return undefined;
  }
}
/** The same for all that waits in one. Without its project a topic says what it asks, and not on which issue. */
function waitsOrLast(store: DiscussionStore, projectId: string, last: Waits | undefined): Waits {
  try {
    return waitsIn(store, projectId);
  } catch {
    // Its messages can't be read either. What waited there when they last could still does, and the
    // next look tries again.
    return { unread: true, of: [], talked: "unread", rows: last?.rows ?? [] };
  }
}
function waitsIn(store: DiscussionStore, projectId: string): Waits {
  // One that is shared is in the Inbox once, in its own project.
  const threads = readable({ discussions: store.discussions }, projectId, null);
  // An agent of a project it is shared with can deal with it as well.
  const guests = threads.flatMap(({ d }) => d.shares.map((s) => s.project));
  const of = [...new Set([projectId, ...guests])];
  const talked = store.talked?.(of) ?? "";
  const kept = keptFor(store, projectId, threads);
  if (!kept) return { of, talked, rows: [] };
  const all = threads.map((t) => t.d);
  const onIssues = all.some((d) => d.about);
  const p = onIssues ? projectIn(store, projectId) : undefined;
  const spot = (d: Thread["d"]) => p && spotOf(p, d);
  const onIssue = (d: Thread["d"]) => {
    const id = spot(d)?.item.id;
    return id ? { item: id } : {};
  };
  const rows = notices(all, owner, namesIn(all), { ...kept, spot })
    .filter((n) => n.state === "waiting")
    .map((n) => ({
      projectId,
      ...onIssue(n.discussion),
      event: n.event,
      discussion: n.discussion.id,
      message: aboutOf(n).id,
      subject: n.discussion.subject,
      line: clip(aboutOf(n).text.replace(/\s+/g, " "), 200),
      by: n.by,
      since: n.at,
    }));
  const revision = onIssues ? (p?.revision ?? unknown) : undefined;
  return { of, talked, revision, rows, ...(revision === unknown ? { unread: true as const } : {}) };
}
/**
 * What waits on the owner in discussions: questions and decisions put to them, mentions, answers
 * for them to settle, and what came of a question of theirs until they have read it (PH-15, B148).
 * Oldest first. Only the discussions of a project where something changed are read again (B141).
 * `sure` is a project whose questions somebody is about to go by, so it fails when that one can't be
 * read (B150).
 */
export function waitingForOwner(
  store: DiscussionStore,
  projects: Iterable<string>,
  sure?: string,
): DiscussionsWaiting {
  const titleOf = (id: string) => projectIn(store, id)?.title;
  const had = known.get(store) ?? new Map<string, Waits>();
  known.set(store, had);
  return [...projects]
    .flatMap((projectId) => {
      const last = had.get(projectId);
      const same =
        last &&
        store.talked?.(last.of) === last.talked &&
        (last.revision === undefined || projectIn(store, projectId)?.revision === last.revision);
      const waits = same ? last : waitsOrLast(store, projectId, last);
      had.set(projectId, waits);
      if (waits.unread && projectId === sure) throw Error("The messages can't be read");
      return waits.rows.map(({ by, since, ...row }) => ({
        ...row,
        who: whoFrom(by, titleOf, (by) =>
          by.kind === "Agent" ? agentName(by.name) : voiceName(by),
        ),
        since,
      }));
    })
    .sort((a, b) => a.since.localeCompare(b.since));
}
