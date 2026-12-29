import type { Project } from "../contracts";
import type { DiscussionEntry } from "../contracts/discussions";
import type { Item } from "../contracts/work";
import { workSaid } from "./activity";
import { voiceName } from "./discussions";
import { quoted, whoDid } from "./requests";

/*
 * What a change was that Hub sent to the owner's server and that never got there (B106, ADR 0099).
 * Whoever made it has stopped waiting by then, so its texts are kept and the owner sees them. Pure.
 */

/** The parts of a command that somebody wrote in their own words. */
const typed = new Set([
  ...["title", "subject", "description", "body", "note", "text", "brief", "nextAction"],
  ...["resumeConditions", "reason", "rationale", "question", "why", "for", "against", "fallback"],
  ...["statement", "objective", "objectives", "verification", "changed", "test", "expected"],
  ...["build", "evidence", "checks", "remaining", "content"],
]);
function textsIn(value: unknown, key = ""): string[] {
  if (typeof value === "string") return typed.has(key) && value.trim() ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((one) => textsIn(one, key));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, one]) => textsIn(one, key));
}
/** All that was typed in these commands, in their order. */
export const typedIn = (commands: readonly string[]): string =>
  commands.flatMap((one) => textsIn(JSON.parse(one))).join("\n\n");

const names = new Set(["requestId", "expectedRevision", "seen"]);
/** The same for two commands that ask for the same thing, whenever and with whatever number. */
export const askedIn = (command: string): string =>
  JSON.stringify(JSON.parse(command), (key, value) => (names.has(key) ? undefined : value));

type Entry = Project["history"][number];
const talked: Record<DiscussionEntry["type"], string> = {
  start: "started the topic",
  reply: "wrote in the topic",
  resolve: "resolved the topic",
  reopen: "reopened the topic",
  acknowledge: "read the topic",
  link: "linked an issue to the topic",
  followUp: "added an issue from the topic",
  move: "moved the topic",
  share: "shared the topic",
  unshare: "stopped sharing the topic",
};
/** How many of its parts are named, since one change can be of many issues. */
const most = 3;
/** Who did what, as history would say it. `subject` is that of the topic. */
export function didNotGo(
  entries: readonly Entry[],
  items: ReadonlyMap<string, Item>,
  said: readonly { entry: DiscussionEntry; subject: string | undefined }[],
): string {
  const all = [
    ...entries.map((one) => workSaid(one, items) ?? `${whoDid(one)} changed the project's details`),
    ...said.map(
      ({ entry: { by, type }, subject }) =>
        `${by.kind === "Owner" ? "You" : voiceName(by)} ${talked[type]}${subject ? ` ${quoted(subject)}` : ""}`,
    ),
  ];
  const more = all.length - most;
  const some = [...new Set(all.slice(0, most))].map((one) => `${one}.`);
  return [...some, ...(more > 0 ? [`And ${more} more.`] : [])].join(" ");
}
