import type { Project } from "../contracts";
import {
  type GroomAction,
  type GroomChange,
  type GroomField,
  groomFields,
} from "../contracts/groom";
import { type Item, orderMost, type WorkInput, workFields } from "../contracts/work";
import { dayOf } from "./dates";
import { itemKeys } from "./keys";
import { plannedWork } from "./next";
import { listed } from "./requests";
import { agentTasks, perProject, waitsInTriage } from "./tiers";
import { nextUpOrder, orderKept, workspace } from "./work";

/**
 * Grooming (B115, ADR 0065): one small change to the backlog, turned into the `order` or `edit`
 * that says the same in full. So every rule of those holds, and history has nothing new in it.
 */
export const groomWords = {
  shape:
    "Give groom an item and a note of up to 2,000 characters that says why, and either place, which is top, or before or after with another item, or change, with field, from and to. A lane is for an epic, and is Now, Next or Later, or its ID, a priority High, Normal, Low, its ID or null, a due date like 2027-01-31 or null, dependencies a list, a reviewer the name of an agent or null, and computerOnly true or false.",
  elsewhere: "One of the items you named isn't in this project.",
  one: "Pass either place, to move the item in the backlog, or change, to set one field.",
  unplanned:
    "Only planned work that nobody has started is in the backlog, and nothing in an epic whose turn hasn't come is.",
  idea: "This is an idea, so it has no place in the backlog until it becomes an issue. If you know why it should, add that with comment.",
  triage:
    "This is still in triage, so it has no place in the backlog yet. inspect says what you can do about it.",
  beside:
    "The item you named to place it by is no longer in the backlog. Read next again and name another.",
  lane: "Only an epic has a lane. Set the priority of this, or the lane of the epic it's in.",
  itself: "An item can't be placed before or after itself.",
  far: `Only the first ${orderMost} places of the backlog are kept in order. Move it further up, or set its priority.`,
  back: (agent: string) => `Undid what ${agent} changed.`,
  same: "That is what it already is, so nothing changes.",
  stale: (field: GroomField, now: string) =>
    `Its ${field} isn't what you read: it is ${now} now. Read it again before you change it.`,
};
/** A groomed change that can't be made, in words an agent can act on. */
export class GroomRefused extends Error {
  constructor(readonly why: string) {
    super(why);
  }
}

export type GroomValue = GroomChange["to"];
/** What an item has in a field now, as a coordinator reads and sends it. */
export function groomValue(item: Item, field: GroomField): GroomValue {
  if (field === "dependencies") return item.dependencies;
  if (field === "reviewer") return item.reviewer?.name ?? null;
  if (field === "computerOnly") return !!item.computerOnly;
  return item[field] ?? null;
}
/** The same value, whatever the order of a list. */
export const sameValue = (a: GroomValue, b: GroomValue) =>
  Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((id) => b.includes(id))
    : a === b;
/** An edit that changes one field and keeps every other as it is. */
export function setField(item: Item, field: GroomField, to: GroomValue): WorkInput {
  const fields: Record<string, unknown> = {};
  for (const key of workFields.keyof().options)
    if (item[key] !== undefined) fields[key] = item[key];
  if (to === null && field === "priority") delete fields.priority;
  else if (field === "reviewer" && to !== null) fields.reviewer = { kind: "Agent", name: to };
  else fields[field] = to;
  // A retest names one of the prerequisites, so it goes with that one.
  if (Array.isArray(to)) fields.retests = item.retests.filter((r) => to.includes(r.dependency));
  return {
    type: "edit",
    id: item.id,
    fields: fields as Extract<WorkInput, { type: "edit" }>["fields"],
  };
}
function saidOf(p: Project, value: GroomValue) {
  if (value === null || (Array.isArray(value) && !value.length)) return "none";
  const keys = itemKeys(p);
  return [value]
    .flat()
    .map((one) => (typeof one === "boolean" ? one : (keys.get(one) ?? one)))
    .join(", ");
}

/**
 * The order to write down so that an item comes to stand at a place among `shown`, which is
 * everything there is to do. All that shows ahead of the place is written down as well, so that
 * nothing else moves.
 */
export function orderWith(p: Project, shown: readonly string[], id: string, at: number) {
  const others = shown.filter((one) => one !== id);
  const placed = new Set(orderKept(p));
  const next = [...others.slice(0, at), id, ...others.slice(at)];
  // Behind the last one someone has placed, the ordinary rule goes on deciding.
  const last = next.reduce((far, one, i) => (i <= at || placed.has(one) ? i : far), 0);
  return next.slice(0, Math.min(last + 1, orderMost));
}

export type Groomed = {
  action: WorkInput;
  /** For a move in the backlog: what it did, in Hub's words, since `order` has no room for any. */
  moved?: string;
};
/** What one groomed change comes to. `priorities` is their order in Settings, highest first. */
export function groomed(
  p: Project,
  a: GroomAction,
  priorities: readonly string[] = ["High", "Normal", "Low"],
): Groomed {
  if (!a.place === !a.change) throw new GroomRefused(groomWords.one);
  const { items } = workspace(p);
  const item = items.get(a.id);
  if (!item) throw new GroomRefused(groomWords.unplanned);
  if (a.change) {
    const { field, from, to } = a.change;
    const now = groomValue(item, field);
    if (field === "lane" && (item.kind === "Issue" || item.kind === "Subtask"))
      throw new GroomRefused(groomWords.lane);
    if (!sameValue(now, from)) throw new GroomRefused(groomWords.stale(field, saidOf(p, now)));
    if (sameValue(now, to)) throw new GroomRefused(groomWords.same);
    return { action: setField(item, field, to) };
  }
  const place = a.place ?? "top";
  const rank = (priority: string) => {
    const at = priorities.indexOf(priority);
    return at < 0 ? priorities.length : at;
  };
  const shown = plannedWork(p, rank).map((i) => i.id);
  if (!shown.includes(item.id)) {
    const { idea, triage, unplanned } = groomWords;
    throw new GroomRefused(
      waitsInTriage(item) ? triage : item.suggestion === "parked" ? idea : unplanned,
    );
  }
  const others = shown.filter((id) => id !== item.id);
  const beside = place === "top" ? undefined : "before" in place ? place.before : place.after;
  if (beside === item.id) throw new GroomRefused(groomWords.itself);
  const found = beside === undefined ? 0 : others.indexOf(beside);
  if (found < 0) throw new GroomRefused(groomWords.beside);
  const at = place !== "top" && "after" in place ? found + 1 : found;
  if (at >= orderMost) throw new GroomRefused(groomWords.far);
  if (shown.indexOf(item.id) === at) throw new GroomRefused(groomWords.same);
  const name = beside === undefined ? "" : (itemKeys(p).get(beside) ?? "another item");
  return {
    action: { type: "order", ids: orderWith(p, shown, item.id, at) },
    moved:
      place === "top"
        ? "Moved to the top of the backlog."
        : `Moved ${"before" in place ? "before" : "after"} ${name} in the backlog.`,
  };
}

/** How the comment of a groomed move begins. Until B153 it called the backlog Up next. */
const movedSays = /^Moved .+ (?:the backlog|Up next)\.$/;
/** How far back the owner sees what agents changed. */
export const groomedDays = 7;
export type GroomedRow = {
  /** The revision of the entry, which names the row. */
  revision: number;
  at: string;
  agent: string;
  session?: string;
  id: string;
  key: string;
  title: string;
  /** What the agent did, as it follows its name. */
  says: string;
  /** Why, in the agent's words. */
  note?: string;
  /**
   * The owner's write that puts it back, while it is still as the agent left it. For a field it
   * is a groomed change too, so it touches nothing else and is refused if that has moved since.
   */
  back?: WorkInput;
  /** Why it can't be put back, for the owner. */
  stays?: string;
};
const stays = {
  changed: "Changed since",
  done: "Done since",
  claimed: "An agent is working on this now",
  retest: "To undo this, edit the issue and fill in the version to review again",
};
/** What an agent did to a field, as it follows its name: "changed the priority from Low to High". */
function changeWords(field: GroomField, from: string, to: string) {
  switch (field) {
    case "lane":
      return `moved it from ${from} to ${to}`;
    case "parent":
      if (!to) return `removed it from ${from}`;
      return from ? `moved it from ${from} to ${to}` : `moved it to ${to}`;
    case "dependencies":
      if (!to) return `marked it as no longer blocked by ${from}`;
      return `marked it as blocked by ${to}${from ? ` instead of ${from}` : ""}`;
    case "reviewer":
      if (!to) return `removed ${from} as its reviewer`;
      return `asked ${to} to review it${from ? ` instead of ${from}` : ""}`;
    case "computerOnly":
      return to ? "limited it to agents on your computer" : "opened it to agents in the cloud too";
    default: {
      const name = field === "due" ? "due date" : "priority";
      if (!to) return `removed the ${name}, which was ${from}`;
      return from ? `changed the ${name} from ${from} to ${to}` : `set the ${name} to ${to}`;
    }
  }
}
type Moved = Project["history"][number] & { agent: string };
/** What agents moved or changed with a reason, with how it was before. It reads the whole history. */
const changesOf = perProject((p) => {
  const found: (
    | { entry: Moved; to: string[]; was: string[]; id: string; note: string }
    | { entry: Moved; to: Item; was: Item; note: string }
  )[] = [];
  const before = new Map<string, Item>();
  let order: string[] = [];
  for (const [i, h] of p.history.entries()) {
    const w = h.work;
    if (!w) continue;
    const entry = h.agent === undefined ? undefined : { ...h, agent: h.agent };
    if (w.type === "order") {
      // The comment that `groom` writes with a move says which item it was about, and why.
      const beside = p.history[i + 1];
      if (entry && beside?.work?.type === "comment" && beside.agent === h.agent)
        found.push({
          ...{ entry, to: w.ids, was: order },
          ...{ id: beside.work.item.id, note: beside.work.note ?? "" },
        });
      order = w.ids;
    } else if ("item" in w) {
      const was = before.get(w.item.id);
      before.set(w.item.id, w.item);
      if (entry && was && w.type === "edit" && w.note)
        found.push({ entry, to: w.item, was, note: w.note });
    }
  }
  return found;
});
/**
 * What agents groomed in the owner's work, the newest first (B115): those entries of history that
 * carry a reason, as `groom` writes them. A change that is no longer there, because it was put
 * back or changed again, has no `back` and says so. Of several moves the last can be put back,
 * and then the one before it.
 */
export function groomedRows(p: Project, now = Date.now(), label = (id: string) => id) {
  const since = now - groomedDays * 86_400_000;
  const recent = changesOf(p).filter(({ entry }) => Date.parse(entry.at) >= since);
  if (!recent.length) return [];
  const { items } = workspace(p);
  const own = agentTasks(p);
  const keys = itemKeys(p);
  const rows: GroomedRow[] = [];
  // Work that has been begun or is gone has no place in the backlog, so it makes no difference.
  const places = (ids: readonly string[]) =>
    ids.filter((id) => items.get(id)?.stage === "To do").join();
  const current = places(nextUpOrder(p));
  const say = (field: GroomField, value: GroomValue) => {
    if (typeof value === "boolean") return value ? "yes" : "";
    return listed(
      [value ?? []]
        .flat()
        .map((one) =>
          field === "due" ? dayOf(`${one}T12:00`, { now }) : (keys.get(one) ?? label(one)),
        ),
    );
  };
  for (const one of recent) {
    const { entry: h, note } = one;
    const { agent } = h;
    const of = (item: Item) => ({
      ...{ revision: h.revision, at: h.at, agent },
      ...(h.session ? { session: h.session } : {}),
      ...{ id: item.id, key: keys.get(item.id) ?? item.id, title: item.title },
    });
    if ("id" in one) {
      const item = items.get(one.id);
      const [said = "", ...why] = note.split("\n\n");
      if (!item || !movedSays.test(said)) continue;
      rows.push({
        ...of(item),
        says: said
          .replace("Moved", "moved it")
          .replace(/(?:the backlog|Up next)\.$/, "the backlog"),
        ...(why.length ? { note: why.join("\n\n") } : {}),
        ...(places(one.to) === current
          ? { back: { type: "order", ids: one.was.filter((id) => items.has(id)) } }
          : { stays: stays.changed }),
      });
      continue;
    }
    const { was, to: is } = one;
    const item = items.get(is.id);
    if (!item || own.has(item.id)) continue;
    for (const field of groomFields) {
      const [from, to] = [groomValue(was, field), groomValue(is, field)];
      if (sameValue(from, to)) continue;
      // The lane that an issue had once says nothing now.
      if (field === "lane" && item.kind !== "Epic") continue;
      // Only while it is as the agent left it, and nothing it would name again is gone.
      const named = field === "parent" || field === "dependencies" ? [from ?? []].flat() : [];
      const lost = was.retests.some((r) => !is.retests.some((s) => s.dependency === r.dependency));
      const why =
        item.stage === "Done"
          ? stays.done
          : !sameValue(groomValue(item, field), to) || !named.every((id) => items.has(String(id)))
            ? stays.changed
            : item.lease && Date.parse(item.lease.until) > now
              ? stays.claimed
              : field === "dependencies" && lost
                ? stays.retest
                : undefined;
      rows.push({
        ...of(item),
        says: changeWords(field, say(field, from), say(field, to)),
        note,
        ...(why
          ? { stays: why }
          : {
              back: {
                type: "groom",
                id: item.id,
                change: { field, from: to, to: from } as GroomChange,
                note: groomWords.back(agent),
              },
            }),
      });
    }
  }
  return rows.reverse();
}
