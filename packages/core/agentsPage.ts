import type { Project } from "../contracts";
import type { PendingRequest } from "../contracts/inbox";
import type { Item } from "../contracts/work";
import { ownEntries } from "./assignments";
import { cutText, rowOf } from "./checks";
import { type Choice, chosenOnly, type LeftOut, leftOutWords } from "./choice";
import { changesRequested } from "./control";
import {
  byStuck,
  type CrewInput,
  type CrewRow,
  type CrewState,
  type CrewWork,
  crew,
  crewStates,
  leadWords,
  modelWords,
} from "./crew";
import { holdText, reviewText, waiting } from "./focus";
import type { SessionRow } from "./harness";
import { itemKeys } from "./keys";
import { agentsWorking, landed, sessionWork } from "./now";
import { listed, optionTitle, requests, spelled } from "./requests";
import { tasksOf } from "./rollup";
import { workspace } from "./work";

/*
 * What the page of the agents shows (B131, W24, H27): the list with who is stuck, what comes
 * next and what they finished, and what one of them reported. Who does what comes from `crew`
 * and is never worked out again here. Pure.
 */

/** One row of the list: an agent, or a session of a program that no agent's name covers. */
export type AgentRow = {
  id: string;
  name: string;
  state: CrewState;
  /** The state in a word. */
  says: string;
  since?: number;
  project?: Project;
  /** What it works on, or what it stopped on, in the chosen projects. */
  works: CrewWork[];
  /** What it is and who coordinates it, in one line. */
  about: string;
  /** Tells it from others of its name. */
  mark?: string;
  /** How much of what it has is in projects that aren't chosen. */
  elsewhere: number;
  agent?: CrewRow;
  session?: SessionRow;
};
export type AgentGroup = { id: string; name: string; rows: AgentRow[] };
export type AgentsView = {
  /** Every row, whatever is chosen, so that one of them can open. */
  all: AgentRow[];
  groups: AgentGroup[];
  /** "6 agents, 2 stuck". */
  count: string;
  /** What the choice of projects leaves out, in words. Nothing when it leaves nothing out. */
  left: string;
};
export type AgentOrder = NonNullable<CrewInput["order"]>;

const isStuck = ({ state }: { state: CrewState }) => state === "waits" || state === "silent";
export function countWords(rows: readonly { state: CrewState }[]) {
  const stuck = rows.filter(isStuck).length;
  if (!rows.length) return "No agents";
  return `${rows.length} ${rows.length === 1 ? "agent" : "agents"}${stuck ? `, ${stuck} stuck` : ""}`;
}
/** What the menu says of them on every page: how many are stuck, or else how many are at work. */
export function menuWords(
  rows: readonly AgentRow[],
  events: Parameters<typeof agentsWorking>[1] = [],
) {
  const stuck = rows.filter(isStuck).length;
  const n = stuck || agentsWorking(rows, events);
  const text = `${n} ${stuck ? "stuck" : "working"}`;
  return n ? { text, short: `${n}`, says: text } : undefined;
}
/** Names in a sentence, the first few of many. */
const some = (names: string[], most = 3) =>
  listed(
    names.length > most ? [...names.slice(0, most - 1), `${names.length - most + 1} more`] : names,
  );
const short = (session: string) => session.slice(0, 8);

/** Whether a session of a program is this agent: by its name, its session or its work. */
function covers(row: CrewRow, { session, link }: SessionRow, projects: readonly Project[]) {
  if (spelled(row.name) === spelled(session.name)) return true;
  if (row.session && (session.id === row.session || session.id.endsWith(`:${row.session}`)))
    return true;
  if (!link?.itemId || (row.state !== "working" && row.state !== "waits")) return false;
  const { itemId } = sessionWork(
    { link } as SessionRow,
    projects.find((p) => p.id === link.projectId),
  );
  return row.works.some((w) => w.project.id === link.projectId && w.item.id === itemId);
}
const waitedFrom = ({ session: s }: SessionRow, now: number) =>
  s.statusSince ?? s.lastWriteAt ?? s.startedAt ?? now;

/** Every agent, and the sessions that work or need the owner and that no agent covers. */
function everyone(input: CrewInput, sessions: readonly SessionRow[]) {
  const { projects, now } = input;
  const going = sessions.filter((s) => s.presence.needsYou || s.session.status === "working");
  let agents = crew(input);
  const alone: SessionRow[] = [];
  const asks: NonNullable<CrewInput["held"]>[number][] = [];
  for (const s of going) {
    const found = agents.filter((row) => covers(row, s, projects));
    const own = found.find((row) => row.session && s.session.id.endsWith(row.session)) ?? found[0];
    if (!own) alone.push(s);
    // What a program asks the owner stops the agent it runs.
    else if (s.presence.needsYou)
      asks.push({ agent: own.name, session: own.session, created: waitedFrom(s, now) });
  }
  if (asks.length) agents = crew({ ...input, held: [...(input.held ?? []), ...asks] });
  return { agents, alone };
}

/** What an agent does after this: each piece of work once, without what it is on already. */
export function comesNext({ next, later, works }: CrewRow): CrewWork[] {
  const seen = new Set(works.map((w) => w.item.id));
  return [...(next ? [next] : []), ...later].filter(({ item }) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

/** The list, as the owner ordered it and for the projects they chose. */
export function agentsView(
  input: CrewInput,
  sessions: readonly SessionRow[],
  choice: Choice,
): AgentsView {
  const { agents, alone } = everyone(input, sessions);
  const { projects, now } = input;
  const names = new Map<string, number>();
  for (const { name } of agents) names.set(name, (names.get(name) ?? 0) + 1);
  const byId = new Map(agents.map((row) => [row.id, row]));
  const chosen = (w: CrewWork) => !choice.size || choice.has(w.project.id);

  const agentRow = (row: CrewRow): AgentRow => {
    const has = [...row.works, ...row.lapsed, ...comesNext(row), ...row.finished];
    const own = new Set(has.map((w) => w.item.id));
    const here = new Set(has.filter(chosen).map((w) => w.item.id));
    const only = <T extends CrewWork>(list: T[]) => list.filter(chosen);
    const helpers = row.coordinates.flatMap((id) => byId.get(id)?.name ?? []);
    const lead = row.coordinator.owner
      ? helpers.length
        ? `coordinates ${some(helpers)}`
        : "coordinated by you"
      : `coordinated by ${leadWords(row.coordinator)}`;
    const mark = (names.get(row.name) ?? 0) > 1 && row.session ? short(row.session) : undefined;
    return {
      ...{ id: row.id, name: row.name, state: row.state, says: crewStates[row.state] },
      ...(row.since === undefined ? {} : { since: row.since }),
      ...(row.project ? { project: row.project } : {}),
      works: only(row.works),
      about: [row.model ? modelWords(row) : "model not said", lead].join(" · "),
      ...(mark ? { mark } : {}),
      elsewhere: own.size - here.size,
      agent: {
        ...row,
        works: only(row.works),
        lapsed: only(row.lapsed),
        later: only(row.later),
        finished: only(row.finished),
        ...(row.next && !chosen(row.next) ? { next: undefined } : {}),
      } as CrewRow,
    };
  };
  const sessionRow = (s: SessionRow): AgentRow => {
    const project = projects.find((p) => p.id === s.link?.projectId);
    const { itemId, key } = sessionWork(s, project);
    const item = project && itemId ? workspace(project).items.get(itemId) : undefined;
    const state = s.presence.needsYou ? "waits" : "working";
    return {
      ...{ id: `session:${s.session.id}`, name: s.session.name, state, says: crewStates[state] },
      since: waitedFrom(s, now),
      ...(project ? { project } : {}),
      works: project && item ? [{ project, item, ...(key ? { key } : {}) }] : [],
      about: [`session in ${s.harness}`, s.session.machine].filter(Boolean).join(" · "),
      ...{ elsewhere: 0, session: s },
    };
  };
  const all = [...agents.map(agentRow), ...alone.map(sessionRow)];
  const among = (row: AgentRow) =>
    choice.size === 0 ||
    (row.project && choice.has(row.project.id)) ||
    (!!row.agent && has(row.agent));
  const has = (row: CrewRow) =>
    [row.works, row.lapsed, row.later, row.finished, row.next ?? []].some(
      (one) => [one].flat().length,
    );
  const rows = all.filter(among);
  const { left } = chosenOnly(
    all.filter((row) => !among(row)),
    choice,
    (row) => row.project?.id,
  );
  return {
    all,
    groups: input.order === "coordinator" ? teams(rows, byId) : byState(rows),
    count: countWords(rows),
    left: choice.size
      ? leftWords(
          left,
          all.filter((row) => !among(row)),
        )
      : "",
  };
}
/** "3 more in other projects. 1 of them waits for you." */
function leftWords(left: LeftOut, out: readonly AgentRow[]) {
  const waits = out.filter((row) => row.state === "waits").length;
  const words = leftOutWords(left);
  if (!waits) return words;
  if (out.length === 1) return `${words}, which waits for you`;
  return `${words}. ${waits} of them ${waits === 1 ? "waits" : "wait"} for you`;
}
function byState(rows: AgentRow[]): AgentGroup[] {
  const sorted = [...rows].sort(byStuck);
  const parts: [string, string, (row: AgentRow) => boolean][] = [
    ["stuck", "Stuck", isStuck],
    ["working", "Working", ({ state }) => state === "working"],
    ["idle", "Idle", ({ state }) => state === "idle"],
  ];
  return parts
    .map(([id, name, of]) => ({ id, name, rows: sorted.filter(of) }))
    .filter((group) => group.rows.length);
}
/** Each coordinator with those below it, then those the owner coordinates, then the sessions. */
function teams(rows: AgentRow[], byId: ReadonlyMap<string, CrewRow>): AgentGroup[] {
  const groups = new Map<string, AgentGroup>();
  const add = (id: string, name: string, row: AgentRow) => {
    const group = groups.get(id) ?? { id, name, rows: [] };
    groups.set(id, group);
    group.rows.push(row);
  };
  const alone: AgentRow[] = [];
  const sessions: AgentRow[] = [];
  for (const row of rows) {
    if (!row.agent) {
      sessions.push(row);
      continue;
    }
    let top: CrewRow = row.agent;
    for (let up = top.coordinator; !up.owner && up.row; up = top.coordinator) {
      const lead = byId.get(up.row);
      if (!lead) break;
      top = lead;
    }
    const { coordinator } = top;
    // Named by somebody, but not there itself.
    if (!coordinator.owner) add(`team:${coordinator.name}`, `${coordinator.name}'s team`, row);
    else if (top.coordinates.length) add(`team:${top.id}`, `${top.name}'s team`, row);
    else alone.push(row);
  }
  return [
    ...groups.values(),
    ...(alone.length ? [{ id: "you", name: "Coordinated by you", rows: alone }] : []),
    ...(sessions.length ? [{ id: "sessions", name: "Sessions", rows: sessions }] : []),
  ];
}

/**
 * The same rows where they stood, for while the owner is in the list: each says what is so now, and
 * what came since stands below all of them.
 */
export function steady(had: readonly AgentGroup[], next: readonly AgentGroup[]): AgentGroup[] {
  const fresh = new Map(next.flatMap((group) => group.rows).map((row) => [row.id, row]));
  const groups = had.map((group) => ({
    ...group,
    rows: group.rows.map((row) => {
      const now = fresh.get(row.id) ?? row;
      fresh.delete(row.id);
      return now;
    }),
  }));
  if (!fresh.size) return groups;
  const rows = [...fresh.values()];
  const last = groups.at(-1);
  if (last?.id === "new") last.rows.push(...rows);
  else groups.push({ id: "new", name: "New", rows });
  return groups;
}

/** Where the owner answers what an agent waits for: the row in the Inbox, and its project. */
export function answerPlace(
  { agent, session, since }: AgentRow,
  {
    projects,
    pending,
    sessions,
  }: {
    projects: readonly Project[];
    pending: readonly Pick<PendingRequest, "id" | "agent" | "created" | "projectId">[];
    sessions: readonly SessionRow[];
  },
): { id: string; project: string | null } | undefined {
  if (session) return sessionPlace(session);
  if (agent?.state !== "waits") return undefined;
  const places: { at: number; id: string; project: string | null }[] = [
    ...pending
      .filter((r) => r.agent === agent.name)
      .map((r) => ({ at: r.created, id: r.id, project: r.projectId })),
    ...projects.flatMap((p) =>
      [...requests(p).values()]
        .filter((r) => r.kind === "decide" && !r.resolution && r.by.agent === agent.name)
        .filter((r) => r.by.session === agent.session)
        .map((r) => ({ at: Date.parse(r.at), id: rowOf(p, r.id), project: p.id })),
    ),
    ...sessions
      .filter((s) => s.presence.needsYou && covers(agent, s, projects))
      .map((s) => ({ at: waitedFrom(s, Number.POSITIVE_INFINITY), ...sessionPlace(s) })),
  ].sort((a, b) => a.at - b.at);
  // The one it has waited for since then is what `crew` counts.
  const found = places.find((one) => one.at === since) ?? places[0];
  return found && { id: found.id, project: found.project };
}
const sessionPlace = ({ session, link }: SessionRow) => ({
  id: `session:${session.id}`,
  project: link?.projectId ?? null,
});

/** A piece of work with the agent that has it. */
export type AgentWork = CrewWork & { row: string; agent: string };
const once = (list: AgentWork[]) => {
  const seen = new Set<string>();
  return list.filter(({ item }) => !seen.has(item.id) && seen.add(item.id));
};
/** What comes next for all of them: first the next thing of each, then what follows that. */
export function nextUp(rows: readonly AgentRow[]): AgentWork[] {
  const lists = rows.flatMap(({ id, name, agent }) =>
    agent ? [comesNext(agent).map((w) => ({ ...w, row: id, agent: name }))] : [],
  );
  const most = Math.max(0, ...lists.map((list) => list.length));
  return once(Array.from({ length: most }, (_, i) => lists.flatMap((l) => l[i] ?? [])).flat());
}
/** What they finished today, the newest first. */
export function finishedToday(rows: readonly AgentRow[]): AgentWork[] {
  return once(
    rows
      .flatMap(({ id, name, agent }) =>
        (agent?.finished ?? []).map((w) => ({ ...w, row: id, agent: name })),
      )
      .sort((a, b) => b.at - a.at),
  );
}
/** Work agents closed this week that the owner hasn't checked, what Hub picked for them first (B63). */
export const closedUnchecked = (projects: readonly Project[], now: number) =>
  landed([...projects], now, Number.POSITIVE_INFINITY).rows.filter(
    (row) => row.item && (row.unchecked || row.spot),
  );

/** What some work in hand stands still on, or who checks it, and whether that is a person. */
export const standOf = (item: Item) =>
  item.stage === "Review" && !item.hold
    ? { text: reviewText(item), wait: waiting(item) }
    : holdText(item);

type Who = { name: string; session?: string | undefined };
/** What an agent did, or what somebody did with its work, in a sentence. `it` is the work. */
export type Report = { id: string; at: string; text: string };
export type LastReport = Report & { project: Project; item: Item; key?: string };
type Entry = Project["history"][number];
const reportMost = 280;
const said = (words: string, note: string | undefined) =>
  note ? `${words}: ${cutText(note, reportMost, 4) ?? note}` : words;
const mine = ({ agent, session }: Entry, who: Who) =>
  agent === who.name && (!who.session || !session || session === who.session);

/** What an agent wrote, on work of the owner's or on a step of its own. */
function ownWords(entry: Entry, before: Item | undefined, step: boolean) {
  const { work, at } = entry;
  if (!work || !("item" in work)) return undefined;
  const { item, note, raise, resolve } = work;
  const it = step ? "a task" : "it";
  switch (work.type) {
    case "claim": {
      // Claiming again while it still holds the work only gives it more time.
      const had = before?.lease;
      const again = had && had.client === item.lease?.client && had.until > at;
      return again || step ? undefined : "Took it";
    }
    case "progress":
    case "comment":
      return note && (cutText(note, reportMost, 4) ?? note);
    case "review": {
      if (step) return undefined;
      const to =
        raise?.kind === "verify"
          ? "to you to check"
          : raise?.for?.kind === "Coordinator"
            ? "to a coordinator to check"
            : raise?.for
              ? `to ${raise.for.name} to check`
              : "to review";
      return said(`Sent it ${to}`, note);
    }
    case "ask":
      if (raise?.decide?.plan) return "Sent you its plan";
      if (raise?.decide) return said("Asked you", raise.decide.question);
      return said("Asked for a review", note);
    case "handoff":
      return said(`Handed ${it} to ${item.worker?.name ?? "somebody"}`, note);
    case "release":
      return said(`Put ${it} back`, note);
    case "return":
      return said(`Sent ${it} back`, note?.replace(changesRequested, "").trim());
    case "close":
      return step ? undefined : said("Closed it", note);
    case "answer":
      return resolve?.[0]?.outcome === "approved"
        ? said(`Checked ${it} and found it right`, note)
        : said("Answered", note);
    case "create":
      if (step) return undefined;
      return item.origin === "idea" ? "Suggested it" : item.origin ? "Reported it" : "Added it";
    case "triage": {
      const { left, advice, outcome } = work.triage ?? {};
      if (left) return said("Passed it on to you", note);
      if (advice || !outcome) return said("Said what it would do", note);
      const did = { accept: "Accepted", merge: "Merged", park: "Parked", drop: "Dropped" };
      return said(outcome === "back" ? "Put it back in triage" : `${did[outcome]} it`, note);
    }
    default:
      return undefined;
  }
}
/** What somebody else did with work that this agent has. */
function othersWords(p: Project, entry: Entry, before: Item | undefined, who: Who) {
  const { work, actor, agent } = entry;
  if (!work || !("item" in work)) return undefined;
  const by = actor === "Agent" ? (agent ?? "An agent") : "You";
  const { item, note, resolve } = work;
  if (work.type === "return")
    return said(`${by} sent it back`, note?.replace(changesRequested, "").trim());
  // How corrections were asked for before B73.
  if (work.type === "comment" && note?.startsWith(changesRequested))
    return said(`${by} asked for changes`, note.slice(changesRequested.length).trim());
  if (work.type === "answer") {
    const r = resolve?.[0] && requests(p).get(resolve[0].id);
    if (r?.kind !== "decide" || r.by.agent !== who.name) return undefined;
    const choice = resolve?.[0]?.choice;
    const title =
      choice === undefined ? undefined : optionTitle(r.raise.decide?.options ?? [], choice);
    return said(`${by} answered`, [title, note].filter(Boolean).join(". "));
  }
  const to = (one: Item | undefined) =>
    one?.assignee?.kind === "Agent" ? one.assignee.name : undefined;
  return to(item) === who.name && to(before) !== who.name
    ? `${by} gave it to ${who.name}`
    : undefined;
}
/** An agent's last few reports on some work, the newest first, those on its own steps with them. */
export function reportsOn(p: Project, item: Item, who: Who, most = 5): Report[] {
  const steps = tasksOf(p, item).map((one) => one.id);
  const found = [item.id, ...steps].flatMap((id) => {
    const entries = ownEntries(p, id);
    return entries.flatMap((entry, i) => {
      const before = entries[i - 1]?.work.item;
      const step = id !== item.id;
      const text = mine(entry, who)
        ? ownWords(entry, before, step)
        : step
          ? undefined
          : othersWords(p, entry, before, who);
      return text
        ? [{ id: `${entry.revision}`, at: entry.at, text, revision: entry.revision }]
        : [];
    });
  });
  return found
    .sort((a, b) => b.revision - a.revision)
    .slice(0, most)
    .map(({ revision: _r, ...one }) => one);
}
/** What an agent did last in any project, for one that has nothing in hand or isn't listed any more. */
export function lastOf(projects: readonly Project[], who: Who, most = 5): LastReport[] {
  const found = projects.flatMap((p) => {
    const rows: LastReport[] = [];
    const { items } = workspace(p);
    const keys = itemKeys(p);
    for (let i = p.history.length - 1; i >= 0 && rows.length < most; i--) {
      const entry = p.history[i] as Entry;
      const { work } = entry;
      if (entry.actor !== "Agent" || !mine(entry, who) || !work || !("item" in work)) continue;
      const item = items.get(work.item.id);
      const text = item && ownWords(entry, undefined, false);
      if (!item || !text) continue;
      const key = keys.get(item.id);
      rows.push({
        id: `${p.id}:${entry.revision}`,
        ...{ at: entry.at, text, project: p, item },
        ...(key ? { key } : {}),
      });
    }
    return rows;
  });
  return found.sort((a, b) => b.at.localeCompare(a.at)).slice(0, most);
}
/** The name and session in the ID of a row, for an agent that isn't in the list any more. */
export function whoIs(id: string): Who | undefined {
  try {
    const [name, session] = JSON.parse(id) as unknown[];
    if (typeof name !== "string") return undefined;
    return { name, ...(typeof session === "string" ? { session } : {}) };
  } catch {
    return undefined;
  }
}
