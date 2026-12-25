import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { dayOf } from "./dates";
import { formatKey, itemNumbers } from "./keys";
import { isPlan } from "./plans";
import { isSpot, listed, quoted, requests } from "./requests";
import { requirementKey, requirements } from "./requirements";
import { tookBack } from "./undo";
import { workspace } from "./work";

/*
 * What agents hear of an answer that the owner took back (B166, ADR 0082): what it was and what
 * holds now, in a sentence. It gives nobody a right and names work by its key alone, so any grant
 * may read it. Pure.
 */

type Entry = Project["history"][number];
const keyOf = (p: Project, id: string) => {
  const need = requirements(p).get(id);
  return need ? requirementKey(p, need) : formatKey(p.key, itemNumbers(p).get(id), id);
};
/** The same for the owner, who reads titles. */
const nameOf = (p: Project, id: string) =>
  requirements(p).has(id) || itemNumbers(p).has(id)
    ? keyOf(p, id)
    : quoted(workspace(p).items.get(id)?.title ?? "this", 60);
/** Who reads it: whose answer it is that something waits for, and what they call a status. */
type Reader = { whose: string; status: (item: Item) => string };
const agents: Reader = { whose: "their", status: ({ stage }) => stage };
/** What the answer made, which was put away with it. */
const putAway = (p: Project, { part }: Entry, id: string) =>
  !!part &&
  p.history.some((e) => e.part === part && e.work?.type === "dismiss" && e.work.item.id === id);
/** How something stands now that the answer about it is gone, as a sentence without its full stop. */
function holds(p: Project, id: string, it: string, { whose, status }: Reader): string {
  const is = it === "it" ? "it's" : `${it} is`;
  const the = (what: string, how: string) => `the ${what}${it === "it" ? "" : ` ${how} ${it}`}`;
  const checks = (on: string) => {
    const [check] = [...requests(p).values()].filter(
      (r) => r.on === on && !r.resolution && !isSpot(r) && r.kind !== "decide",
    );
    if (!check) return undefined;
    const by = check.for;
    const who = !by ? whose : by.kind === "Agent" ? `${by.name}'s` : "a coordinator's";
    return `${it} waits for ${who} check again`;
  };
  const need = requirements(p).get(id);
  if (need) {
    const { pending, state } = need.record;
    if (pending) return `${the("change", "to")} waits for ${whose} answer again`;
    if (state === "proposed") return `${it} waits for ${whose} answer again`;
    if (state === "dropped") return `${is} dropped again`;
    if (state === "deferred") return `${is} kept for later again`;
    const [check] = need.work.flatMap((on) => checks(on) ?? []);
    return check ?? `${it} stands as it did before`;
  }
  const item = workspace(p).items.get(id);
  if (!item) return `${is} as it was before`;
  const asked = [...requests(p).values()].find(
    (r) => r.on === id && !r.resolution && r.kind === "decide",
  );
  if (asked)
    return isPlan(asked)
      ? `${the("plan", "for")} waits for ${whose} answer again`
      : `${the("question", "about")} waits for ${whose} answer again`;
  const check = checks(id);
  if (check) return check;
  if (item.suggestion === "open")
    return `${is} ${whose === "your" ? "waiting for you" : "in triage"} again`;
  if (item.suggestion === "parked")
    return `${is} ${whose === "your" ? "an idea" : "kept for later"} again`;
  if (item.suggestion === "dismissed") return `${is} marked as won't do again`;
  if (item.hold) return `${is} on hold again`;
  if (item.kind === "Epic" && item.stage !== "Done") return `${is} open again`;
  return `${is} back in ${status(item)}`;
}
/** Until when a project is put off now, as the end of a sentence about it. */
const offUntil = (p: Project) =>
  p.revisitDate ? `off until ${dayOf(`${p.revisitDate}T00:00:00`)}` : "on";
/** Three things by name, and how many more there are. */
const most = 3;
/** What an `undo` entry took back and what holds now, for an agent. */
export function undoSays(p: Project, entry: Entry) {
  const back = tookBack(p, entry);
  if (!back) return undefined;
  const [id, ...rest] = back.ids;
  if (id === undefined) {
    return `The owner took back that they ${back.words("it")}, so it's ${offUntil(p)} again.`;
  }
  if (back.wrote) return `The owner took back what they wrote about ${keyOf(p, id)}.`;
  const others = rest.map((one) => keyOf(p, one));
  const more = others.length - most;
  const named = others.slice(0, most).join(", ") + (more > 0 ? ` and ${more} more` : "");
  return `The owner took back that they ${back.words(keyOf(p, id))}, so ${putAway(p, entry, id) ? "it's put away" : holds(p, id, "it", agents)}.${
    named ? ` What that did to ${named} is gone too.` : ""
  }`;
}
/** The same for the owner, who has just done it, in the bar. `status` is what they call one. */
export function undoneText(p: Project, entry: Entry, status: Reader["status"]) {
  const { ids: [id, ...rest] = [], wrote } = tookBack(p, entry) ?? {};
  if (id === undefined) return `Undone. ${quoted(p.title)} is ${offUntil(p)} again.`;
  if (wrote) return `Undone. The comment on ${nameOf(p, id)} is gone again.`;
  const now = putAway(p, entry, id)
    ? `${nameOf(p, id)} is put away`
    : holds(p, id, nameOf(p, id), { whose: "your", status });
  const names = rest.slice(0, most).map((one) => nameOf(p, one));
  if (rest.length > most) names.push(`${rest.length - most} more`);
  return `Undone. ${now.charAt(0).toUpperCase()}${now.slice(1)}.${
    names.length ? ` ${listed(names)} ${rest.length > 1 ? "are" : "is"} as before too.` : ""
  }`;
}
/** How many of them one reply tells of. */
const told = 10;
/**
 * What the owner took back that somebody can have read, who last read the project at `seen`: it was
 * there then, and is gone since. Oldest first.
 */
export function undoneSince(p: Project, seen: number): { revision: number; says: string }[] {
  const out: { revision: number; says: string }[] = [];
  for (let i = p.history.length - 1; i >= 0 && out.length < told; i--) {
    const entry = p.history[i] as Entry;
    if (entry.revision <= seen) break;
    if (entry.work?.type !== "undo") continue;
    const { answer, takes } = entry.work;
    const says = Math.min(answer, ...takes) <= seen && undoSays(p, entry);
    if (says) out.unshift({ revision: entry.revision, says });
  }
  return out;
}
/** The same for whoever asks about one thing and was never here before: only if nothing came after. */
export function undoneOn(p: Project, id: string) {
  const last = p.history
    .filter(({ work }) => {
      if (!work) return false;
      if ("item" in work) return work.item.id === id;
      return work.type === "undo" || (work.type === "requirement" && work.requirement.id === id);
    })
    .filter((e) => e.work?.type !== "undo" || tookBack(p, e)?.ids.includes(id))
    .at(-1);
  const says = last?.work?.type === "undo" ? undoSays(p, last) : undefined;
  return last && says ? [{ revision: last.revision, says }] : [];
}
