import type { Project } from "../contracts";
import type { SyncStatus } from "../contracts/syncing";
import type { Item } from "../contracts/work";
import { atTime } from "./dates";
import { handedAt, shutAt } from "./fromCloud";
import { named } from "./joined";
import { listed, quoted } from "./requests";
import { nameList } from "./runningWork";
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
    return "This computer is no longer connected to your server, so you can only read your synced projects here.";
  return differs
    ? "Some lists on this computer, such as statuses or priorities, are different from the ones on your server. Until you choose which ones to use, you can't start syncing another project here."
    : undefined;
}
/** Whether the server can't be reached or only answers with errors, which can be over in a moment. */
export const isUnanswered = ({ projects }: SyncStatus) =>
  projects.some(({ state }) => state.is === "offline" || (state.is === "closed" && state.failing));
/** What the owner should know on every page while the server gives nothing new, and until when. */
export function unansweredNote({ projects }: SyncStatus, now = Date.now()): string | undefined {
  const can = "You can read synced projects, but not change them.";
  for (const { state } of projects) {
    if (state.is === "offline") return `Hub can't reach your server. ${can}`;
    if (state.is === "limit")
      return `You've reached today's free limit on Cloudflare. ${can} Syncing continues ${atTime(state.until, { now })}.`;
    if (state.is === "closed" && state.failing)
      return "Your server answers with errors right now, so changes from your other computers and the cloud may be missing here. If you paused all agents on another computer, the ones here may still be running. Hub keeps trying.";
  }
  return undefined;
}
/** What the owner changes for all computers counts here at once, and elsewhere through the server. */
export function unsentNote({ unsent, held }: SyncStatus): string | undefined {
  const later = "Hub tells your server as soon as it can.";
  switch (unsent) {
    case "paused":
      return `Your agents are only paused on this computer so far. The ones in the cloud and on your other computers can keep working. ${later}`;
    case "resumed":
      return `Your agents are only running again on this computer so far. Everywhere else they're still paused. ${later}`;
    case "lists":
      return "Your latest changes to your lists or limits haven't been saved on your server yet, so your other computers still have the older ones. If you've only just added this computer, confirm it on the others too. Otherwise Hub keeps trying.";
    case "alone":
      return "You haven't confirmed this computer on your other ones yet, so changes you make here, such as Pause all agents, don't reach them. Enter this computer's code on one of them, in Settings under Sync.";
    case "large":
      return "Your lists have become too long for your server, so your other computers still have the older ones. Remove some entries that you don't need, such as old tags.";
    default:
      return held === undefined
        ? undefined
        : `Your agents are paused because ${named(held)} changed something that all your computers share after you removed it. Check your lists in Settings and Escalate to me after in your projects. Then press Resume agents on the Agents page.`;
  }
}
/** Whom Pause all agents doesn't reach. While it doesn't get anywhere, `unsentNote` says so. */
export function unreachedNote({ unsent, unreached = [] }: SyncStatus): string | undefined {
  if (!unreached.length || unsent === "paused" || unsent === "alone") return undefined;
  const names = nameList(unreached.map(named));
  // It doesn't say that agents are working there: they may be paused by the owner or another computer.
  return unreached.length === 1
    ? `You haven't confirmed this computer on ${names} yet, so pausing here won't stop the agents there. Enter this computer's code there, in Settings under Sync, or remove ${names} if you no longer use it.`
    : `You haven't confirmed this computer on ${names} yet, so pausing here won't stop the agents there. Enter this computer's code on each of them, in Settings under Sync, or remove any you no longer use.`;
}
/** A code that stands anywhere else can come from somebody who got into the server. */
const onItsScreen = "Read each code on the screen of the computer it belongs to.";
/** Which other computers nobody has confirmed here, and what that means. */
export function unconfirmedNote({ unconfirmed = [] }: SyncStatus): string | undefined {
  if (!unconfirmed.length) return undefined;
  const names = nameList(unconfirmed.map(named));
  return unconfirmed.length === 1
    ? `You haven't confirmed ${names} on this computer yet, so pausing agents on one may not stop them on the other. Enter each computer's code on the other one, in Settings under Sync, or remove ${names} if you no longer use it. ${onItsScreen}`
    : `You haven't confirmed ${names} on this computer yet, so pausing agents on one may not stop them on the others. Enter their codes here and this computer's code on each of them, in Settings under Sync, or remove any you no longer use. ${onItsScreen}`;
}
/** In which projects something wasn't saved, whose texts are at the top of each. */
export function unsavedNote({ unsaved = [] }: SyncStatus): string | undefined {
  const titles = [...new Set(unsaved.map(({ title }) => title))];
  if (!titles.length) return undefined;
  const more = titles.length - 3;
  const names = [
    ...titles.slice(0, 3).map((one) => quoted(one)),
    ...(more > 0 ? [`${more} more`] : []),
  ];
  return `Something in ${listed(names)} wasn't saved, because it never got to your server. You'll see what it was at the top of ${titles.length === 1 ? "that project" : "each project"}.`;
}
export type Elsewhere = SyncStatus["others"][number];
/** Beside a project that is on the owner's other computers and doesn't go on with them here. */
export const elsewhereWords = ({ computer, text }: Elsewhere) =>
  [
    ...(computer ? [`Only on ${computer} for now, so you could only read it here.`] : []),
    ...(text ? [text] : []),
  ].join(" ") || undefined;
/** Before an idea is put in a project that syncs. Until then it's on this computer alone (H38). */
export const leavesWords =
  "This project syncs, so all of this also goes to your server, to your other computers that have the project, and to agents in the cloud.";
