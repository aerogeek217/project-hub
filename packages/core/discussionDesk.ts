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
import { namesIn, notices, readerKey } from "./discussionInbox";
import { type DiscussionShelf, dealtWith, readable } from "./discussionReading";
import { DiscussionError, discussionWords, voiceName, whoFrom } from "./discussions";
import type { Thread } from "./discussionTools";
import { Conflict, clip } from "./index";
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
  /** The owner has what they can see of it open, up to a revision (PH-15). */
  const markSeen = ({ d, home }: Thread, revision: number) => {
    const told = [...d.messages, ...d.resolutions].filter(
      (e) => e.revision <= revision && e.by.kind !== "Owner",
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
        else markSeen(t, request.revision);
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
      if (e instanceof DiscussionError)
        return { ok: false, reason: e.reason, why: discussionWords[e.reason] };
      // A follow-up the rules for work refuse: nothing was written.
      if (e instanceof WorkError)
        return { ok: false, reason: "invalid", ...(e.why ? { why: e.why } : {}) };
      return { ok: false, reason: e instanceof Conflict ? "conflict" : "storage" };
    }
  };
}

/**
 * What waits on the owner in discussions: questions and decisions put to them,
 * mentions, and answers for them to settle (PH-15). Oldest first.
 */
export function waitingForOwner(
  store: DiscussionStore,
  projects: Iterable<string>,
): DiscussionsWaiting {
  return [...projects]
    .flatMap((projectId) => {
      // One that is shared is in the Inbox once, in its own project.
      const threads = readable({ discussions: store.discussions }, projectId, null);
      const kept = keptFor(store, projectId, threads);
      if (!kept) return [];
      const all = threads.map((t) => t.d);
      return notices(all, owner, namesIn(all), kept)
        .filter((n) => n.state === "waiting")
        .map((n) => ({
          projectId,
          event: n.event,
          discussion: n.discussion.id,
          message: n.message?.id ?? n.discussion.id,
          subject: n.discussion.subject,
          line: clip((n.message?.body ?? "").replace(/\s+/g, " "), 200),
          who: whoFrom(
            n.by,
            (id) => store.get(id)?.title,
            (by) => (by.kind === "Agent" ? agentName(by.name) : voiceName(by)),
          ),
          since: n.at,
        }));
    })
    .sort((a, b) => a.since.localeCompare(b.since));
}
