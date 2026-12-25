import type { Project } from "../contracts";
import {
  type Action,
  type PlanningEntry,
  type PlanningResult,
  planningCommand,
} from "../contracts/planning";
import { wontDo } from "./answerNames";
import type { Ended } from "./planning";
import { sortedByHub } from "./tiers";
import { changedWords, nameOf } from "./triagePage";

/*
 * What the owner's screens show of ideas and how they say it (H38, B65, ADR 0064): what became of
 * one that was in no project, what Hub sorted when it was updated, and how a write to the journal
 * is sent. The list itself is in ideas.ts, and what can become of an idea in planning.ts.
 */

/** What became of an idea that was in no project. */
export type Became = {
  /** For its row in the list. */
  short: string;
  words: string;
  /** What of both isn't Hub's: the title of the project. */
  name?: string;
  /** Where it went on. Undefined when it was dropped, or when that can't be found any more. */
  to?: { project: Project; item?: string; label: string };
};
export function becameWords({ how, entry }: Ended, projects: readonly Project[]): Became {
  if (how === "dropped") return { short: wontDo, words: "You decided not to do this." };
  const id = how === "moved" ? entry.into?.projectId : entry.projectId;
  const project = projects.find((p) => p.id === id);
  if (!project)
    return how === "moved"
      ? { short: "Put in a project", words: "This was put in a project." }
      : { short: "Became a project", words: "This became a project." };
  const name = project.title;
  const item = entry.into?.item;
  if (!item)
    return {
      short: `Became ${name}`,
      words: `This became the project ${name}.`,
      name,
      to: { project, label: "Open project" },
    };
  const key = nameOf(project, item);
  return {
    short: `Put in ${name}, as ${key}`,
    words: `You put this in ${name}. It goes on there as ${key}.`,
    name,
    to: { project, item, label: `Open ${key}` },
  };
}
/** Said once an idea with no project is one in this project (B153). */
export const putWords = (p: Project, item: string) =>
  `You put this idea in ${p.title}. It's ${nameOf(p, item)} there.`;

/**
 * What the owner is told once, where Hub sorted Later when it was updated, since fewer ideas are
 * there now and more work is planned. `later` is how much is planned for later in these projects.
 */
export function sortedWords(projects: readonly Project[], later: number, lane = "Later") {
  const n = projects.reduce((sum, p) => sum + p.history.filter(sortedByHub).length, 0);
  if (!n) return undefined;
  const kept =
    n === 1 ? `1 issue from ${lane} into an idea` : `${n} issues from ${lane} into ideas`;
  const rest =
    later === 1
      ? ` The other one in ${lane} counts as planned now.`
      : ` The other ${later} in ${lane} count as planned now.`;
  return `When Hub was updated, it turned ${kept}.${later ? rest : ""}`;
}

/**
 * The journal a read gave, unless the window has a longer one. It only ever grows, so a read that
 * started before a write can't take that away again. The same as `freshest` for projects.
 */
export const longest = (read: PlanningEntry[], had: PlanningEntry[] | undefined) =>
  had && had.length >= read.length ? had : read;

/** What a page writes to the journal of ideas with. */
export type PlanDesk = {
  store: (entries: PlanningEntry[], action: Action, id: string) => Promise<PlanningResult>;
  /** The journal as it is stored now, or undefined when that can't be read. */
  read: () => Promise<PlanningEntry[] | undefined>;
};
/** What came of a write, with the journal as far as the page knows it now. */
export type Planned = { entries: PlanningEntry[] } & (
  | { ok: true; entry: PlanningEntry }
  /** `unsure` when nobody can say. `was` is what the same ID was saved as before. */
  | { ok: false; text: string; unsure?: true; was?: PlanningEntry }
);
export const unsureWords =
  "Hub couldn't confirm that this was saved. Try again: it's never saved twice.";
/** Whether a write means the same after all that was written since the owner looked. */
function stands(action: Action, since: readonly PlanningEntry[]) {
  if (action.type === "idea") return true;
  if (action.type === "publish") return !since.some(({ publication }) => publication);
  // One more message is as good after another as before it. All else decides on what was read.
  return !since.some(
    ({ action: a }) =>
      "ideaId" in a && a.ideaId === action.ideaId && (action.type !== "turn" || a.type !== "turn"),
  );
}
/**
 * Sends one of the owner's writes to the journal. The catalog takes it only when nobody wrote
 * there meanwhile, and agents may at any time. So it goes again after what they wrote, but not
 * when that was about the same idea: the owner reads that first. When the answer gets lost, the
 * same write is asked about under its own ID, and never becomes a second one.
 */
export async function sendPlan(
  desk: PlanDesk,
  had: PlanningEntry[],
  what: Action,
  id: string = crypto.randomUUID(),
): Promise<Planned> {
  const cmd = planningCommand.safeParse({ requestId: id, expected: had.length, action: what });
  const invalid =
    "Nothing was saved. Something is missing or too long. Research needs to say where it's from.";
  if (!cmd.success) return { ok: false, entries: had, text: invalid };
  const { action } = cmd.data;
  let entries = had;
  for (let tries = 1; ; tries++) {
    let result = await desk.store(entries, action, id);
    if (!result.ok && result.reason === "storage") result = await desk.store(entries, action, id);
    if (result.ok) return { ok: true, entries: [...entries, result.entry], entry: result.entry };
    const { reason, why } = result;
    if (reason === "invalid" || reason === "forbidden")
      return { ok: false, entries, text: why ?? invalid };
    const now = await desk.read();
    const mine = now?.find((e) => e.requestId === id);
    if (now && mine)
      return JSON.stringify(mine.action) === JSON.stringify(action)
        ? { ok: true, entries: now, entry: mine }
        : { ok: false, entries: now, text: changedWords, was: mine };
    if (reason === "storage" && why) return { ok: false, entries: now ?? entries, text: why };
    if (!now || reason === "storage")
      return { ok: false, entries: now ?? entries, text: unsureWords, unsure: true };
    const since = now.slice(entries.length);
    if (!since.length || tries === 3 || !stands(action, since))
      return { ok: false, entries: now, text: changedWords };
    entries = now;
  }
}
/**
 * The IDs the owner's writes go out under. One that nobody could confirm keeps its ID, so the same
 * again is never saved twice, and a changed one is new. Once another write about the same idea is
 * saved, the owner means it anew: a drop after a drop that they took back is a second one.
 */
export class PlanIds {
  private unsure: { idea: string | undefined; said: string; id: string }[] = [];
  of(action: Action): string {
    const said = JSON.stringify(action);
    return this.unsure.find((one) => one.said === said)?.id ?? crypto.randomUUID();
  }
  heard(action: Action, id: string, sent: Planned) {
    const idea = "ideaId" in action ? action.ideaId : undefined;
    const rest = this.unsure.filter((one) => one.id !== id && !(sent.ok && one.idea === idea));
    const again = { idea, said: JSON.stringify(action), id };
    this.unsure = !sent.ok && sent.unsure ? [...rest, again] : rest;
  }
}
