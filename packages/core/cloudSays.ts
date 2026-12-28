import type { Project } from "../contracts";
import type { SyncStatus } from "../contracts/syncing";
import type { Item } from "../contracts/work";
import { handedAt, shutAt } from "./fromCloud";
import { workspace } from "./work";

/*
 * What the owner reads of work that was handed out in the cloud, and of what waits for them before a
 * project comes to this computer (B106, PH-23). Agents get their own words (fromCloud.ts).
 */
const isWork = ({ kind, stage, suggestion }: Item) =>
  (kind === "Issue" || kind === "Subtask") &&
  stage !== "Done" &&
  (suggestion === undefined || suggestion === "accepted");

/** What an issue says of it, and whether agents on this computer still leave it alone. */
export function cloudSays(p: Project, item: Item): { shut: boolean; line: string } | undefined {
  if (!isWork(item) || handedAt(p, item) === undefined) return undefined;
  return shutAt(p, item) === undefined
    ? {
        shut: false,
        line: "An agent in the cloud created or changed this. Agents on this computer may work on it too.",
      }
    : {
        shut: true,
        line: "An agent in the cloud created or changed this, so agents on this computer leave it alone until you allow it. Read it first, because they'll do what it says.",
      };
}
export const cloudBox = {
  title: "Comes from the cloud",
  allow: "Allow it here…",
  choice: "Work from the cloud",
  ask: "Ask me first",
  yes: "Agents here do it",
} as const;

/** How many issues of a project agents on this computer leave alone, as a line for its page. */
export function cloudWaits(p: Project): string | undefined {
  if (p.cloudWork?.all) return undefined;
  const { items } = workspace(p);
  const n = [...items.values()].filter(
    (item) => item.kind === "Issue" && isWork(item) && shutAt(p, item) !== undefined,
  ).length;
  if (!n) return undefined;
  const them = n === 1 ? "it" : "them";
  return `Agents in the cloud created or changed ${n === 1 ? "1 issue" : `${n} issues`} here. Agents on this computer leave ${them} alone until you allow ${them}.`;
}

/** What keeps projects from being the same everywhere until the owner does something about it. */
export function syncNote({ out, differs }: SyncStatus): string | undefined {
  if (out)
    return "This computer isn't connected to your server any more, so the projects that sync can only be read here.";
  return differs
    ? "This computer has other lists than your server, such as statuses or stages. Until you've chosen which ones to use, no other project can start syncing here."
    : undefined;
}
/** Pause all agents counts on this computer at once, and everywhere else once the server has it. */
export function pauseNote({ unsent }: SyncStatus): string | undefined {
  const later = "Hub tells your server as soon as it can.";
  if (unsent === "paused")
    return `Your agents are only paused on this computer so far. The ones in the cloud and on your other computers go on. ${later}`;
  return (
    unsent &&
    `Your agents are only running again on this computer so far. Everywhere else they're still paused. ${later}`
  );
}
export type Elsewhere = SyncStatus["others"][number];
/** Beside a project that is on the owner's other computers and doesn't go on with them here. */
export const elsewhereWords = ({ computer, text }: Elsewhere) =>
  [
    ...(computer ? [`Only on ${computer} for now, so here you could only read it.`] : []),
    ...(text ? [text] : []),
  ].join(" ") || undefined;
/** Before an idea is put in a project that syncs. Until then it's on this computer alone (H38). */
export const leavesWords =
  "This project syncs, so it all goes to your server too, to your other computers that have the project, and to agents in the cloud.";
