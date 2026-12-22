import {
  type DiscussionResult,
  discussionRequest,
  type Voice,
} from "../../packages/contracts/discussions";
import { Conflict } from "../../packages/core";
import { hiddenIn } from "../../packages/core/clients";
import { DiscussionError, discussionWords } from "../../packages/core/discussions";
import { WorkError } from "../../packages/core/work";
import type { openCatalog } from "../../packages/sqlite";

type Store = Pick<Awaited<ReturnType<typeof openCatalog>>, "get" | "discussions" | "discuss">;
const owner: Voice = { kind: "Owner" };
/**
 * Discussions for the app's own window (ADR 0052, PH-12). Whoever writes there is
 * the owner, whatever the request says. It is not a client method, so no agent
 * reaches it.
 */
export function discussionDesk(store: Store) {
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
