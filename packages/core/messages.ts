import type { Project } from "../contracts";
import type { DiscussionResult } from "../contracts/discussions";
import { type Receipt, unread, type Watch } from "./discussionInbox";
import { readDiscussion, sharedWith, whoFrom } from "./discussions";

type Read = Extract<DiscussionResult, { ok: true }>;
/** A discussion on the Messages page (W21). */
export type MessageRow = {
  id: string;
  /** The project it lives in, where a press opens it. */
  project: Project;
  /** That project and those it is shared with, for the choice of projects. */
  projects: string[];
  subject: string;
  /** Who wrote last, and the start of what they wrote, on one line. */
  who: string;
  line: string;
  at: string;
  /** Messages the owner has not seen. A muted discussion has none. */
  fresh: number;
};
const lineLimit = 200;
const owner = { kind: "Owner" } as const;

/** Every discussion of the projects that were read, the one last written to first. */
export function messageRows(
  read: readonly { project: Project; result: Pick<Read, "discussions" | "kept"> }[],
): MessageRow[] {
  const titles = new Map(read.map(({ project }) => [project.id, project.title]));
  return read
    .flatMap(({ project, result: { discussions, kept } }) => {
      const given = new Set(
        (kept?.receipts ?? ([] as Receipt[]))
          .filter((r) => r.reader === "owner")
          .map((r) => r.entry),
      );
      const muted = new Set(
        (kept?.watches ?? ([] as Watch[])).filter((w) => w.how === "mute").map((w) => w.discussion),
      );
      return discussions.flatMap((entries): MessageRow[] => {
        const d = readDiscussion(entries);
        const last = d.messages.at(-1);
        if (!last) return [];
        return [
          {
            id: d.id,
            project,
            projects: [project.id, ...sharedWith(d).map((s) => s.project)],
            subject: d.subject,
            who: last.by.kind === "Owner" ? "You" : whoFrom(last.by, (id) => titles.get(id)),
            line: last.body.replace(/\s+/g, " ").trim().slice(0, lineLimit),
            at: d.last,
            // The browser demo keeps nothing of who has seen what, and has no agents.
            fresh: kept && !muted.has(d.id) ? unread(d, owner, given) : 0,
          },
        ];
      });
    })
    .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}
/** How many messages are new for the owner, for the note in the menu. */
export const freshMessages = (rows: readonly MessageRow[]) =>
  rows.reduce((sum, row) => sum + row.fresh, 0);
