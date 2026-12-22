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
import {
  type Dealt,
  namesIn,
  notices,
  type Receipt,
  readerKey,
  type Watch,
} from "./discussionInbox";
import { DiscussionError, discussionWords, readDiscussion, voiceName } from "./discussions";
import { Conflict, clip } from "./index";
import { WorkError } from "./work";

/** What keeps discussions: the catalog, or the browser demo's own storage. */
export interface DiscussionStore {
  get(projectId: string): Project | undefined;
  discussions(projectId: string): DiscussionEntry[][];
  discuss(command: DiscussionCommand, client: string, by: Voice): { project?: Project };
  /** What is kept for the owner beside them (PH-15). The demo keeps none of it. */
  receipts?(projectId: string): Receipt[];
  receive?(
    projectId: string,
    reader: string,
    given: { discussion: string; entry: string; revision: number }[],
  ): void;
  watches?(projectId: string, reader: string): Watch[];
  watch?(projectId: string, reader: string, discussion: string, how: Watch["how"] | null): void;
  alertAcknowledgements?(projectId: string): (Dealt & { id: string })[];
}
const owner = { kind: "Owner" } as const satisfies Voice;
const me = readerKey(owner);
function keptFor(store: DiscussionStore, projectId: string, all: readonly DiscussionEntry[][]) {
  if (!store.receipts || !store.watches || !store.alertAcknowledgements) return undefined;
  const ids = new Set(all.map(([first]) => first?.id));
  return {
    receipts: store.receipts(projectId),
    dealt: store.alertAcknowledgements(projectId).filter((k) => ids.has(k.id)),
    watches: store.watches(projectId, me),
  };
}
/**
 * Discussions for the app's own window (ADR 0052, PH-12). Whoever writes there is
 * the owner, whatever the request says. It is not a client method, so no agent
 * reaches it.
 */
export function discussionDesk(store: DiscussionStore) {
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
      if (request.type === "watch") store.watch?.(projectId, me, request.discussion, request.how);
      if (request.type === "seen") {
        const { discussion, revision } = request;
        const [entries = []] = store.discussions(projectId).filter(([d]) => d?.id === discussion);
        const told = entries.filter(
          ({ type, by, ...e }) =>
            e.revision <= revision &&
            by.kind !== "Owner" &&
            (type === "start" || type === "reply" || type === "resolve"),
        );
        store.receive?.(
          projectId,
          me,
          told.map((e) => ({ discussion, entry: e.id, revision })),
        );
      }
      const project =
        request.type === "write"
          ? store.discuss(request.command, "desktop-owner", owner).project
          : undefined;
      const discussions = store.discussions(projectId);
      const kept = keptFor(store, projectId, discussions);
      return {
        ok: true,
        discussions,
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
      const entries = store.discussions(projectId);
      const kept = keptFor(store, projectId, entries);
      if (!kept) return [];
      const all = entries.map(readDiscussion);
      return notices(all, owner, namesIn(all), kept)
        .filter((n) => n.state === "waiting")
        .map((n) => ({
          projectId,
          event: n.event,
          discussion: n.discussion.id,
          message: n.message?.id ?? n.discussion.id,
          subject: n.discussion.subject,
          line: clip((n.message?.body ?? "").replace(/\s+/g, " "), 200),
          who: voiceName(n.by),
          since: n.at,
        }));
    })
    .sort((a, b) => a.since.localeCompare(b.since));
}
