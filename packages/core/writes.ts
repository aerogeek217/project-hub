import { extended, type Project } from "../contracts";
import type { DiscussionCommand } from "../contracts/discussions";
import type { Location } from "../contracts/locations";
import type { Preferences } from "../contracts/preferences";
import type { Image } from "../contracts/requests";
import { type WorkCommand, workCommand } from "../contracts/work";
import { updateList } from "./locations";
import { namesOf, toolNames } from "./names";
import { checkItem } from "./preferences";
import type { There } from "./trail";
import { lostPriority, undoable, undoWords } from "./undo";
import { applyWork, refused, WorkError } from "./work";

/*
 * One write to a project's work, from the command as it came to the project as it is after it. The
 * catalog on a computer and the server (B102, ADR 0094) both write through this, so that one can't
 * allow what the other refuses. They store what comes out, and nothing here knows how.
 */

/**
 * A work command as it arrived, with the images Hub read for it added, or wrote for
 * a bug the owner reports (B64). Nobody sends an image's folder or digest, so a
 * command that brings any is refused, whoever sent it, and so is `keep`, which
 * comes only with its bytes (B61).
 */
export function workOf(input: unknown, agent?: string, images?: readonly Image[]): WorkCommand {
  const cmd = workCommand.parse(input);
  const { action } = cmd;
  if (action.type === "keep") throw new WorkError(agent === undefined ? "invalid" : "forbidden");
  if ("images" in action && action.images)
    throw refused("invalid", "Only Hub names images in a write, from the files it read.");
  if (!images?.length) return cmd;
  if (action.type !== "review" && action.type !== "ask" && action.type !== "create")
    throw new WorkError("invalid");
  return workCommand.parse({ ...cmd, action: { ...action, images } });
}
/**
 * A retried work command matches its first attempt by grant and command (B50).
 * The revision it was sent at and the session that sent it may differ: the
 * request ID already names the one intended change (ADR 0043).
 */
export function sameWork(payload: string) {
  const value: unknown = JSON.parse(payload);
  if (!Array.isArray(value) || typeof value[0] !== "string" || typeof value[1] !== "object")
    return payload;
  const { expectedRevision: _, ...rest } = value[1] as Record<string, unknown>;
  return JSON.stringify([value[0].split("/")[0], rest]);
}

/**
 * A retried discussion write matches its first attempt by grant and command.
 * As for work, a follow-up's project revision and the session may differ.
 */
export function sameDiscussion(payload: string) {
  const [client, cmd] = JSON.parse(payload) as [string, DiscussionCommand];
  return JSON.stringify([client.split("/")[0], { ...cmd, item: cmd.item?.fields }]);
}

/** Who writes, and what the rules go by that isn't in the project. */
export type Writer = {
  client: string;
  /** The agent's name, or undefined for the owner. */
  agent?: string;
  /** That the agent has full access. Without it what it decides in triage is kept as advice (B64). */
  full: boolean;
  now: Date;
  /** The owner's lists and defaults, read in the same transaction, so that none changes between. */
  lists: Preferences;
  /** Whether a finished piece of work is drawn for a spot check. Drawn for every write of an agent (B63). */
  pick: boolean;
  /** Whether an agent that may check is there. Without one, finished work goes to the owner. */
  coordinator: boolean;
  there?: There;
  /** After how many returns by agents a project's work goes to the owner, if they said so (B117). */
  returns?: number;
  /** What agents wrote on the issues of a project, which decides whether the owner can take back an answer. */
  wrote(p: Project): Parameters<typeof undoable>[2];
};
/** The project with what a command does to it, or it throws and nothing happened. */
export function writeWork(current: Project, cmd: WorkCommand, writer: Writer): Project {
  const { agent, client, full, lists, now, pick, coordinator, there, returns } = writer;
  const { action } = cmd;
  if (action.type === "undo" && agent === undefined) {
    const found = undoable(current, action.event, writer.wrote(current));
    if ("why" in found) throw refused("invalid", found.why);
    if (lostPriority(found.answer, lists.priorities)) throw refused("invalid", undoWords.priority);
  }
  if (action.type === "create" || action.type === "edit") checkItem(lists, action.fields);
  const next = applyWork(current, cmd, client, now, agent, {
    standard: lists.review,
    pick: agent !== undefined && pick,
    coordinator: agent !== undefined && coordinator,
    there: agent === undefined ? undefined : there,
    full,
    priorities: lists.priorities.map((r) => r.id),
    names: agent === undefined ? namesOf(lists) : toolNames(lists),
    returns: agent === undefined ? undefined : returns,
  });
  const added = next.history.slice(current.history.length);
  // What a groomed field becomes meets the same definitions as an edit's (B115).
  if (action.type === "groom" && action.change)
    for (const { work } of added) if (work?.type === "edit") checkItem(lists, work.item);
  // A composed write stores every entry, and the items it creates ahead
  // of its own, a Fail's bug or a Pass's follow-ups, meet the same
  // definitions as a create (B60).
  for (const { work } of added.slice(0, -1))
    if (work?.type === "create") checkItem(lists, work.item);
  return next;
}
/** The project as a write left it, for the same request sent again. The history goes on after that. */
export function asWritten(p: Project, revision: number): Project {
  const item = p.history[revision - 1];
  if (!item) throw Error("Missing history");
  const history = p.history.slice(0, revision);
  // Where one of these was lost, the folders as they are now say more than what is left (B104).
  const locations = history.some(({ computer }) => computer === "location")
    ? p.locations
    : history.reduce<Location[]>(
        (items, e) => (e.location ? updateList(items, e.location) : items),
        [],
      );
  const then = { ...item.after, key: item.after.key ?? p.key, id: p.id, revision, locations };
  return extended(history, then, []);
}
