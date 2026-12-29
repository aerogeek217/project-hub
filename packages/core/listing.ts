import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { letGo } from "./assignments";
import { markedAt } from "./computerOnly";
import { fold } from "./discussions";
import { holderOf } from "./issuePanel";
import { formatKey, itemKeys, itemNumbers, parseKey } from "./keys";
import { namesOf } from "./names";
import { isInEpic } from "./picture";
import { quoted } from "./requests";
import { agentTasks, takenIn } from "./tiers";
import { putAway } from "./undo";
import { wakeWait } from "./wakeUps";
import { claimsAbove, workspace } from "./work";

/*
 * Which of a project's items an agent asks `list` for, and what a short row says (B161, ADR 0083).
 * Pure.
 */

/** What an agent asks for. False and an empty text count as left out, since some programs send them. */
export type Wanted = {
  offset?: number | undefined;
  stage?: string | undefined;
  epic?: string | undefined;
  who?: string | undefined;
  ready?: boolean | undefined;
  short?: boolean | undefined;
};
type Stage = { id: string; name: string; semantic?: string };
type Here = {
  /** The name of the agent that asks. */
  me: string;
  /** The owner's statuses, for the names they gave them. */
  stages?: readonly Stage[] | undefined;
  /** An item by its key or ID, when it is in this project. */
  find: (ref: string) => string | undefined;
  /** What could be started now, by ID. */
  ready: () => ReadonlySet<string>;
  /** Whether finished work is in it too, for a connector that knows no `stage` to ask for it by. */
  whole?: boolean | undefined;
  now: Date;
};

const stages = ["To do", "Doing", "Review", "Done"] as const;
/** The name that asks for what isn't planned: reports, ideas, and what was dropped or merged. */
const triage = "Triage";
const plain = (text: string) => fold(text).replace(/[\s_-]+/g, "");

export type Refusal = { reason: "invalid" | "unavailable"; why: string };
type Test = (item: Item) => boolean;
/** The owner's name for a stage with the one the tools take. */
const bothNames = (name: string, id: string) => `${name} (${id})`;

/**
 * The test for a stage, by Hub's name or the owner's own, or by both as the refusal writes them. The
 * owner can call one like another, but for a capital or a hyphen, or like one of Hub's. The name as
 * it is written comes first, and where several fit all of them count, so that no work is left out
 * unseen.
 */
function ofStage(asked: string, own: readonly Stage[] = []): Test | Refusal {
  const all = [
    ...[...stages, triage].map((id) => ({ id, name: id })),
    ...own.map(({ id, name }) => ({ id, name })),
  ];
  const those = (fits: (text: string) => boolean) =>
    all
      .filter(({ id, name }) => fits(name) || fits(id) || fits(bothNames(name, id)))
      .map(({ id }) => id);
  const exact = those((text) => text === asked);
  const found = new Set(exact.length ? exact : those((text) => plain(text) === plain(asked)));
  if (found.size)
    return (item) =>
      takenIn(item) ? found.has(item.stage) || found.has(item.stageId ?? "") : found.has(triage);
  const names = namesOf({ stages: own });
  const said = new Set([
    ...stages.map((id) => (names[id] === id ? id : bothNames(names[id], id))),
    ...own.filter(({ id }) => !stages.some((one) => one === id)).map(({ name }) => name),
  ]);
  said.delete(triage);
  return {
    reason: "invalid",
    why: `There is no stage ${quoted(asked, 60)}. The stages are ${listed([...said])}, and ${triage} is for what isn't planned.`,
  };
}
const listed = (all: readonly string[]) =>
  all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : (all[0] ?? "");

/** So many epics or names go in a refusal, which has to stay short. */
const namedMost = 20;
function epicAt(p: Project, asked: string, find: Here["find"]): Item | Refusal {
  const { items } = workspace(p);
  const item = items.get(find(asked) ?? "");
  if (item?.kind === "Epic") return item;
  const keys = itemKeys(p);
  const epics = [...items.values()]
    .filter((i) => i.kind === "Epic" && takenIn(i))
    .sort((a, b) => Number(a.stage === "Done") - Number(b.stage === "Done"));
  const some = epics.slice(0, namedMost).map((i) => `${keys.get(i.id)} ${quoted(i.title, 60)}`);
  const more = epics.length - some.length;
  const there = epics.length
    ? `The epics here are ${listed(more ? [...some, `${more} more`] : some)}.`
    : "There are no epics here.";
  // Only an item of this project is called by what it is.
  const what = item
    ? `${keys.get(item.id)} is no epic.`
    : `There is no epic ${quoted(parseKey(asked) ? asked.toUpperCase() : asked, 60)} here.`;
  return { reason: "unavailable", why: `${what} ${there}` };
}

/** Whether some work is in an epic, or anywhere under one that is only an idea so far. */
function inside(p: Project, item: Item, epic: string) {
  if (isInEpic(p, item.id, epic)) return true;
  const { items } = workspace(p);
  const seen = new Set<string>();
  for (let at = item.parent; at && !seen.has(at); at = items.get(at)?.parent ?? null) {
    if (at === epic) return true;
    seen.add(at);
  }
  return false;
}

/** Nobody works on it now. A step stays with whoever has the work above it. */
const isFree = (p: Project, item: Item, now: Date) =>
  letGo(p, item, now.getTime()) &&
  !(agentTasks(p).has(item.id) && claimsAbove(item, workspace(p).items, now).length);
const isMe = (who: Item["assignee"], me: string) => who?.kind === "Agent" && who.name === me;
function ofWho(p: Project, asked: string, { me, now }: Here): Test {
  const like = fold(asked);
  if (like === "nobody") return (item) => !holderOf(item) || isFree(p, item, now);
  if (like === "me") return (item) => isMe(holderOf(item), me);
  return (item) => fold(holderOf(item)?.name ?? "") === like;
}
/** For a name that has nothing here, whose names there are: a slip would look like no work. */
function whoSays(p: Project, asked: string) {
  const like = fold(asked);
  if (like === "nobody" || like === "me") return undefined;
  const names = new Map<string, string>();
  for (const item of workspace(p).items.values()) {
    const name = holderOf(item)?.name;
    if (name) names.set(fold(name), name);
  }
  if (names.has(like)) return undefined;
  const some = [...names.values()].sort((a, b) => a.localeCompare(b));
  const more = some.length - namedMost;
  const said = some.slice(0, namedMost).map((name) => quoted(name, 40));
  return `Nobody called ${quoted(asked, 60)} has anything here. ${
    some.length
      ? `These do: ${listed(more > 0 ? [...said, `${more} more`] : said)}.`
      : "Nobody has anything here yet."
  }`;
}

/** What isn't in the reply, and how to ask for it. */
function leftSays({ finished = 0, unplanned = 0 }) {
  const parts = [
    ...(finished ? [`${finished} finished (stage: "Done")`] : []),
    ...(unplanned
      ? [`${unplanned} that ${unplanned === 1 ? "isn't" : "aren't"} planned (stage: "${triage}")`]
      : []),
  ];
  return parts.length ? `Left out: ${listed(parts)}.` : undefined;
}

export type Narrowed = {
  /** The items asked for, each with its place among all of the project's. */
  rows: { at: number; item: Item }[];
  /** What the reply says beside them. */
  about: {
    /** How many there are, on all pages. */
    count: number;
    /** Finished work that fits the question and isn't in it. */
    finished?: number;
    epic?: { key: string; title: string; stage: string; lane: string };
    says?: string;
  };
};
/**
 * What an agent asked for, in the order the items were made. Without a stage that is everything but
 * what is finished. What was dropped or merged stays, since nobody should report it again. What went
 * away with an answer that was taken back doesn't, since nobody decided against it. A place
 * never moves, since no item is ever taken away, so a page goes on at the right one also when
 * something was finished meanwhile.
 */
export function narrowed(p: Project, asked: Wanted, here: Here): Narrowed | Refusal {
  const away = putAway(p);
  const tests: Test[] = [(item) => !away.has(item.id)];
  let epic: Item | undefined;
  if (asked.epic?.trim()) {
    const found = epicAt(p, asked.epic.trim(), here.find);
    if ("why" in found) return found;
    epic = found;
    tests.push((item) => inside(p, item, found.id));
  }
  const who = asked.who?.trim();
  if (who) tests.push(ofWho(p, who, here));
  if (asked.ready) {
    const ready = here.ready();
    tests.push((item) => ready.has(item.id));
  }
  const stage = asked.stage?.trim();
  const at = stage ? ofStage(stage, here.stages) : undefined;
  if (at && "why" in at) return at;
  const left = { finished: 0, unplanned: 0 };
  const rows = [...workspace(p).items.values()].flatMap((item, place) => {
    if (!tests.every((fits) => fits(item))) return [];
    if (at ? at(item) : here.whole || !takenIn(item) || item.stage !== "Done")
      return [{ at: place, item }];
    // Of a stage it would be, were it planned.
    if (at) left.unplanned += Number(!takenIn(item) && at({ ...item, suggestion: undefined }));
    else left.finished++;
    return [];
  });
  const says = [leftSays(left), who && !rows.length ? whoSays(p, who) : undefined]
    .filter(Boolean)
    .join(" ");
  return {
    rows,
    about: {
      count: rows.length,
      ...(left.finished ? { finished: left.finished } : {}),
      ...(epic
        ? {
            epic: {
              key: itemKeys(p).get(epic.id) ?? epic.id,
              ...{ title: epic.title, stage: epic.stage, lane: epic.lane },
            },
          }
        : {}),
      ...(says ? { says } : {}),
    },
  };
}

/** How many full rows a page has, and how many characters the short ones come to at most. */
export const listPage = { rows: 25, characters: 4_500 } as const;
/** So much of the rows from a place on as fits on one page, and where the next one begins. */
export function onePage<T>(
  rows: Narrowed["rows"],
  offset: number,
  short: boolean,
  row: (item: Item) => T,
): { items: T[]; next: number | null } {
  const rest = rows.filter(({ at }) => at >= offset);
  const items: T[] = [];
  let size = 0;
  for (const { at, item } of rest) {
    const made = row(item);
    size += short ? JSON.stringify(made).length + 1 : 0;
    if (items.length && (short ? size > listPage.characters : items.length >= listPage.rows))
      return { items, next: at };
    items.push(made);
  }
  return { items, next: null };
}

/**
 * What it is, where it stands and who has it. What isn't an issue says so, and so does what isn't
 * planned. Everything else about it is in `inspect`.
 */
export function shortRow(p: Project, item: Item, now: Date) {
  const numbers = itemNumbers(p);
  const key = (id: string) => formatKey(p.key, numbers.get(id), id);
  const task = agentTasks(p).has(item.id) && item.parent;
  const wait = wakeWait(item, now.getTime());
  return {
    key: key(item.id),
    // Without a prefix a key names nothing that a tool takes.
    ...(p.key ? {} : { id: item.id }),
    title: item.title,
    stage: item.stage,
    who: holderOf(item)?.name ?? null,
    // It still says who had it, but others can take it up.
    ...(isFree(p, item, now) ? { free: true } : {}),
    ...(markedAt(item, workspace(p).items) ? { computerOnly: true } : {}),
    // What it waits for is in `inspect` (B182).
    ...(wait ? { waits: wait.over ? "over" : "wake-up" } : {}),
    ...(task ? { taskOf: key(task) } : item.kind === "Issue" ? {} : { kind: item.kind }),
    ...(item.kind === "Epic" ? { lane: item.lane } : {}),
  };
}
