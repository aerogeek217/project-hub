import type { Project } from "../contracts";
import {
  type DiscussionCommand,
  type DiscussionEntry,
  type DiscussionResult,
  discussionRequest,
  type Voice,
} from "../contracts/discussions";
import { hiddenIn } from "./clients";
import { DiscussionError, discussionWords } from "./discussions";
import { Conflict } from "./index";
import { WorkError } from "./work";

/** What keeps discussions: the catalog, or the browser demo's own storage. */
export interface DiscussionStore {
  get(projectId: string): Project | undefined;
  discussions(projectId: string): DiscussionEntry[][];
  discuss(command: DiscussionCommand, client: string, by: Voice): { project?: Project };
}
const owner: Voice = { kind: "Owner" };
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
      const { projectId } = request.type === "read" ? request : request.command;
      if (!store.get(projectId)) return { ok: false, reason: "conflict" };
      const project =
        request.type === "write"
          ? store.discuss(request.command, "desktop-owner", owner).project
          : undefined;
      return {
        ok: true,
        discussions: store.discussions(projectId),
        ...(project ? { project } : {}),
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
