import type { Project } from "../contracts";
import type { PendingRequest } from "../contracts/inbox";
import type { Item, Note } from "../contracts/work";
import { adviceIn } from "./advice";
import { ownEntries } from "./assignments";
import { cutText, rowOf, sinceWords } from "./checks";
import { type Choice, chosenOnly, type LeftOut, leftOutWords } from "./choice";
import { changesRequested } from "./control";
import {
  byStuck,
  type CrewInput,
  type CrewRow,
  type CrewState,
  type CrewWork,
  crew,
  crewSays,
  crewStates,
  leadWords,
} from "./crew";
import { holdText, reviewText, waiting } from "./focus";
import type { SessionRow } from "./harness";
import { sessionMark } from "./index";
import { itemKeys } from "./keys";
import { startOf } from "./notes";
import { agentsWorking, sessionWork } from "./now";
import { plainWords } from "./plainWords";
import { agentName, listed, optionTitle, requests, spelled } from "./requests";
import { facts, tasksOf } from "./rollup";
import { perProject } from "./tiers";
import { outcomeWords } from "./wakeUps";
import { workspace } from "./work";

/*
 * What the page of the agents shows (B131, W24, H27): the list with who is stuck, what comes
 * next and what they finished, and what one of them reported. Who does what comes from `crew`
 * and is never worked out again here. Pure.
 */

/** One row of the list: an agent, or a session of a program that no agent's name covers. */
export type AgentRow = {
  id: string;
  /** Its name as the owner reads it (`agentName`). */
  name: string;
  state: CrewState;
  /** The state in a word. */
  says: string;
  since?: number;
  project?: Project;
  /** What it works on, or what it stopped on, in the chosen projects. */
  works: CrewWork[];
  /** In a chosen project it has nothing in hand, but in another one it does. */
  away: boolean;
  /** Its own word for what it is, which stays apart from what Hub says in the same line. */
  model?: string;
  /** Who coordinates it, or what program it is a session of. */
  about: string;
  /** Tells it from others of its name. */
  mark?: string;
  /** How much of what it has is in projects that aren't chosen. */
  elsewhere: number;
  /** What it has in the chosen projects, and `whole` in all of them. */
  agent?: CrewRow;
  whole?: CrewRow;
  session?: SessionRow;
  /** The session of a program that asks the owner for this agent. */
  asks?: SessionRow;
  /** It has work, and access to no project that is in. */
  noAccess?: true;
  /** It is no longer in the list, and still stands where it was. */
  gone?: true;
};
/** Who may connect, and to which project. Left out where Hub doesn't know. */
export type AgentAccess = readonly {
  name: string;
  scope?: { projectId: string } | undefined;
}[];
/** Whether an agent that has work in a project has no access to it, so that it can't go on. */
export const cutOff = (access: AgentAccess | undefined, name: string, projectId: string) =>
  !!access && !access.some((g) => g.name === name && (!g.scope || g.scope.projectId === projectId));
export type AgentGroup = {
  id: string;
  name: string;
  rows: AgentRow[];
  /** How many belong here now, once that can differ from those that stand here. */
  count?: number;
};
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

/** The work a session of a program is linked to, as the owner's work it is for. */
function workIn(s: SessionRow, projects: readonly Project[]): CrewWork | undefined {
  const project = projects.find((p) => p.id === s.link?.projectId);
  const { itemId, key } = sessionWork(s, project);
  const item = project && itemId ? workspace(project).items.get(itemId) : undefined;
  return project && item && { project, item, ...(key ? { key } : {}) };
}
/**
 * How surely a session of a program is this agent, the surest first: by its session, its name, what
 * it has in hand, or what it stopped on, since a program can go on or ask for longer than a claim
 * holds. Undefined when it isn't. A name that Hub made up for the session says nothing.
 */
function covers(row: CrewRow, s: SessionRow, projects: readonly Project[]) {
  const { session } = s;
  if (row.session && (session.id === row.session || session.id.endsWith(`:${row.session}`)))
    return 0;
  if (!session.unnamed && spelled(row.name) === spelled(session.name)) return 1;
  const on = s.link?.itemId ? workIn(s, projects)?.item.id : undefined;
  const has = (works: readonly CrewWork[]) => works.some(({ item }) => item.id === on);
  if (!on) return undefined;
  if (has(row.lapsed) || has(row.rests)) return 3;
  return has(row.works) ? 2 : undefined;
}
const waitedFrom = ({ session: s }: SessionRow, now: number) =>
  s.statusSince ?? s.lastWriteAt ?? s.startedAt ?? now;

/** Every agent, and the sessions that work or need the owner and that no agent covers. */
function everyone(input: CrewInput, sessions: readonly SessionRow[]) {
  const { projects, now } = input;
  const going = sessions.filter((s) => s.presence.needsYou || s.session.status === "working");
  let agents = crew(input);
  const alone: SessionRow[] = [];
  const held: NonNullable<CrewInput["held"]>[number][] = [];
  const busy: NonNullable<CrewInput["busy"]>[number][] = [];
  /** The session that asks for an agent, the one that has asked longest. */
  const asks = new Map<string, SessionRow>();
  for (const s of going) {
    const [own] = agents
      .flatMap((row) => {
        const by = covers(row, s, projects);
        return by === undefined ? [] : [{ row, by }];
      })
      .sort((a, b) => a.by - b.by);
    if (!own) {
      alone.push(s);
      continue;
    }
    const { id, name: agent, session } = own.row;
    const since = waitedFrom(s, now);
    // What a program asks the owner stops the agent it runs, and one that works is at work.
    if (s.presence.needsYou) {
      held.push({ agent, session, created: since });
      const had = asks.get(id);
      if (!had || since < waitedFrom(had, now)) asks.set(id, s);
    } else {
      const on = workIn(s, projects);
      busy.push({ agent, session, since, ...(on ? { on } : {}) });
    }
  }
  if (held.length || busy.length)
    agents = crew({ ...input, held: [...(input.held ?? []), ...held], busy });
  return { agents, alone, asks };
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
  input: CrewInput & { access?: AgentAccess | undefined },
  sessions: readonly SessionRow[],
  choice: Choice,
): AgentsView {
  const { agents, alone, asks } = everyone(input, sessions);
  const { projects, now, access } = input;
  const names = new Map<string, number>();
  for (const { name } of agents) names.set(name, (names.get(name) ?? 0) + 1);
  const byId = new Map(agents.map((row) => [row.id, row]));
  const chosen = (w: CrewWork) => !choice.size || choice.has(w.project.id);

  const agentRow = (row: CrewRow): AgentRow => {
    const toDo = [...row.works, ...row.lapsed, ...row.rests, ...comesNext(row)];
    const has = [...toDo, ...row.finished];
    const own = new Set(has.map((w) => w.item.id));
    const here = new Set(has.filter(chosen).map((w) => w.item.id));
    const only = <T extends CrewWork>(list: T[]) => list.filter(chosen);
    const helpers = row.coordinates.flatMap((id) => agentName(byId.get(id)?.name ?? "") || []);
    const lead = row.coordinator.owner
      ? helpers.length
        ? `coordinates ${some(helpers)}`
        : row.coordinator.named
          ? "coordinated by you"
          : "no coordinator"
      : `coordinated by ${leadWords(row.coordinator)}`;
    const mark =
      (names.get(row.name) ?? 0) > 1 && row.session ? sessionMark(row.session) : undefined;
    const works = only(row.works);
    const elsewhere = own.size - here.size;
    const asked = asks.get(row.id);
    const cut = (w: CrewWork) => cutOff(access, row.name, w.project.id);
    return {
      ...{ id: row.id, name: agentName(row.name), state: row.state, says: crewSays(row) },
      ...(row.since === undefined ? {} : { since: row.since }),
      ...(row.project ? { project: row.project } : {}),
      ...{ works, elsewhere },
      away: !works.length && elsewhere > 0 && row.state !== "idle",
      ...(row.model ? { model: row.model.text } : {}),
      about: row.model ? lead : `Model unknown, ${lead}`,
      ...(mark ? { mark } : {}),
      agent: {
        ...row,
        works,
        lapsed: only(row.lapsed),
        rests: only(row.rests),
        later: only(row.later),
        finished: only(row.finished),
        ...(row.next && !chosen(row.next) ? { next: undefined } : {}),
      } as CrewRow,
      whole: row,
      ...(asked ? { asks: asked } : {}),
      ...(toDo.length > 0 && toDo.every(cut) ? { noAccess: true as const } : {}),
    };
  };
  const sessionRow = (s: SessionRow): AgentRow => {
    const project = projects.find((p) => p.id === s.link?.projectId);
    const work = workIn(s, projects);
    const state = s.presence.needsYou ? "waits" : "working";
    return {
      ...{ id: `session:${s.session.id}`, name: agentName(s.session.name) },
      ...{ state, says: crewStates[state], since: waitedFrom(s, now) },
      ...(project ? { project } : {}),
      ...{ works: work ? [work] : [], elsewhere: 0, away: false },
      ...(s.session.model ? { model: s.session.model } : {}),
      about: [`session in ${s.harness}`, s.session.machine].filter(Boolean).join(" on "),
      session: s,
    };
  };
  const all = [...agents.map(agentRow), ...alone.map(sessionRow)];
  const among = (row: AgentRow) =>
    choice.size === 0 ||
    (row.project && choice.has(row.project.id)) ||
    (!!row.agent && has(row.agent));
  const has = (row: CrewRow) =>
    [row.works, row.lapsed, row.rests, row.later, row.finished, row.next ?? []].some(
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
/**
 * How many agents are at work in each project, by the count the menu has of them all. `rows` are
 * those of all projects. Who works in another project isn't at work in this one.
 */
export function agentsByProject(rows: readonly AgentRow[]): ReadonlyMap<string, number> {
  const here = new Map<string, AgentRow[]>();
  for (const row of rows) {
    const works = row.works.map((w) => w.project.id);
    // Of a program that is linked to a project alone, that is all Hub knows.
    const at = works.length || !row.project ? works : [row.project.id];
    for (const id of new Set(at)) here.set(id, [...(here.get(id) ?? []), row]);
  }
  return new Map([...here].map(([id, all]) => [id, agentsWorking(all)]));
}
/** "3 more in other projects. 1 of them is waiting for you." */
function leftWords(left: LeftOut, out: readonly AgentRow[]) {
  const waits = out.filter((row) => row.state === "waits").length;
  const words = leftOutWords(left);
  if (!waits) return words;
  if (out.length === 1) return `${words}, waiting for you`;
  return `${words}. ${waits} of them ${waits === 1 ? "is" : "are"} waiting for you`;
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
/**
 * Each coordinator with those below it, then those the owner coordinates, those nobody does, and
 * the sessions.
 */
function teams(rows: AgentRow[], byId: ReadonlyMap<string, CrewRow>): AgentGroup[] {
  const groups = new Map<string, AgentGroup>();
  const add = (id: string, name: string, row: AgentRow) => {
    const group = groups.get(id) ?? { id, name, rows: [] };
    groups.set(id, group);
    group.rows.push(row);
  };
  const yours: AgentRow[] = [];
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
    // Named by someone, but not there itself.
    const team = (name: string) => `${agentName(name)}'s team`;
    if (!coordinator.owner) add(`team:${coordinator.name}`, team(coordinator.name), row);
    else if (top.coordinates.length) add(`team:${top.id}`, team(top.name), row);
    else (coordinator.named ? yours : alone).push(row);
  }
  return [
    ...groups.values(),
    ...(yours.length ? [{ id: "you", name: "Coordinated by you", rows: yours }] : []),
    ...(alone.length ? [{ id: "none", name: "No coordinator", rows: alone }] : []),
    ...(sessions.length ? [{ id: "sessions", name: "Sessions", rows: sessions }] : []),
  ];
}

/** When an agent was heard last, for which of a name goes on with something. */
const lately = ({ state, since = 0 }: AgentRow) =>
  state === "working" ? Number.POSITIVE_INFINITY : since;
/**
 * The row an ID stands for. An agent Hub knew only by its name goes on as its session once it has
 * one, so that it isn't gone from under the owner.
 */
export function rowAt(rows: readonly AgentRow[], id: string): AgentRow | undefined {
  const same = rows.find((row) => row.id === id);
  const who = same ? undefined : whoIs(id);
  if (!who || who.session) return same;
  return rows
    .filter(({ whole }) => whole?.name === who.name)
    .sort((a, b) => lately(b) - lately(a))[0];
}
/**
 * The same rows where they stood, for while the owner is in the list: each says what is so now, also
 * that it is no longer in the list, and nothing comes or goes (B141).
 */
export function steady(
  had: readonly AgentGroup[],
  { groups, all }: Pick<AgentsView, "groups" | "all">,
): AgentGroup[] {
  return had.map((group) => ({
    ...group,
    count: groups.find(({ id }) => id === group.id)?.rows.length ?? 0,
    rows: group.rows.map((row) => {
      const now = rowAt(all, row.id);
      return now ? { ...now, id: row.id } : { ...row, works: [], away: false, gone: true };
    }),
  }));
}

/** Where the owner answers what an agent waits for: the row in the Inbox, and its project. */
export function answerPlace(
  { whole: agent, session, since }: AgentRow,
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
      .filter((s) => s.presence.needsYou && covers(agent, s, projects) !== undefined)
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

/** A piece of work with the agent that has it, as the owner reads its name. */
export type AgentWork = CrewWork & {
  row: string;
  agent: string;
  noAccess?: boolean;
  /** Why it is no longer in this list, while it still stands where it was. */
  left?: string;
  /** Its issue is no longer in Hub, so there is nothing to open. */
  gone?: true;
};
const once = (list: AgentWork[]) => {
  const seen = new Set<string>();
  return list.filter(({ item }) => !seen.has(item.id) && seen.add(item.id));
};
/** What comes next for all of them: first the next thing of each, then what follows that. */
export function nextUp(rows: readonly AgentRow[], access?: AgentAccess): AgentWork[] {
  const lists = rows.flatMap(({ id, name, agent }) => {
    if (!agent) return [];
    const noAccess = (w: CrewWork) => cutOff(access, agent.name, w.project.id);
    return [comesNext(agent).map((w) => ({ ...w, row: id, agent: name, noAccess: noAccess(w) }))];
  });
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
const weekMs = 7 * 86_400_000;
/** Work an agent closed before the owner checked it (B60). */
export type ClosedRow = {
  project: Project;
  item: Item;
  key?: string;
  at: string;
  /** The agent that closed it, by its plain name. */
  unchecked: string;
  /** The helper that did the work, on the word of the agent that closed it (B63). */
  doneBy?: string;
  /** The spot check on that close, by its request, while the owner hasn't answered it (B63). */
  spot?: string;
};
/**
 * Work agents closed in the last seven days that the owner hasn't checked, subtasks and epics
 * included, newest first (B60). What Hub picked for them to look at comes before the rest, but for
 * one they have looked at since with all it is for (B63). A project keeps its own closes newest
 * first, so one with nothing in the window costs one comparison.
 */
export function closedUnchecked(projects: readonly Project[], now: number): ClosedRow[] {
  const rows: ClosedRow[] = [];
  for (const project of projects) {
    const f = facts(project);
    for (const { item, close, at } of f.unchecked) {
      if (at < now - weekMs) break;
      if (at > now || sinceWords(project, close)) continue;
      const key = f.keys.get(item.id);
      rows.push({
        project,
        item,
        ...(key ? { key } : {}),
        at: close.at,
        unchecked: close.agent ?? "an agent",
        ...(close.doneBy ? { doneBy: close.doneBy } : {}),
        ...(close.spot ? { spot: close.spot } : {}),
      });
    }
  }
  return rows.sort(
    (a, b) =>
      Number(!!b.spot) - Number(!!a.spot) ||
      b.at.localeCompare(a.at) ||
      a.project.title.localeCompare(b.project.title),
  );
}

/** What some work in hand stands still on, or who checks it, and whether that is a person. */
export const standOf = (item: Item) =>
  item.stage === "Review" && !item.hold
    ? { text: reviewText(item), wait: waiting(item) }
    : holdText(item);

type Who = { name: string; session?: string | undefined };
/**
 * What an agent did, or what someone did with its work. `says` is Hub's sentence, with the names in
 * it, and `quote` is what someone wrote, which never stands as if Hub said it. `it` is the work.
 */
export type Report = { id: string; at: string; says?: string; names?: string[]; quote?: string };
/** The same of work that stands nowhere else on the page, so its key goes before it. */
export type LastReport = Report & { key?: string };
type Words = Pick<Report, "says" | "names" | "quote">;
type Entry = Project["history"][number];
const reportMost = 280;
/** Someone's own text, cut short. The marks around it are Hub's, so nothing in it closes them. */
function quoteOf(note: Note | undefined): Pick<Report, "quote"> {
  const [has, more] = typeof note === "object" ? [note.start, true] : [note, false];
  const text = plainWords(has ?? "")
    .trim()
    .replace(/[\u201c\u201d]/g, '"');
  return text ? { quote: cutText(text, reportMost, 4, more) ?? text } : {};
}
const said = (says: string, note?: Note, names: string[] = []): Words => ({
  says,
  ...(names.length ? { names } : {}),
  ...quoteOf(note),
});
const mine = ({ agent, session }: Entry, who: Who) =>
  agent === who.name && (!who.session || !session || session === who.session);

/** What an agent wrote, on work of the owner's or on a step of its own. */
function ownWords(entry: Entry, before: Item | undefined, step: boolean): Words | undefined {
  const { work, at } = entry;
  if (!work || !("item" in work)) return undefined;
  const { item, note, raise, resolve } = work;
  const it = step ? "one of its subtasks" : "it";
  switch (work.type) {
    case "claim": {
      // Claiming again while it still holds the work only gives it more time.
      const had = before?.lease;
      const again = had && had.client === item.lease?.client && had.until > at;
      return again || step ? undefined : said("Started on it");
    }
    case "endWait": {
      const ended = item.wait?.kind === "wake" && item.wait.over && outcomeWords(item.wait.over);
      return said(`Said that ${ended ? `the wait ${ended}` : "it can continue"}`, note);
    }
    case "progress":
    case "comment": {
      const wrote = quoteOf(note);
      return wrote.quote ? wrote : undefined;
    }
    case "review": {
      if (step) return undefined;
      const by = raise?.for && raise.for.kind !== "Coordinator" ? raise.for.name : undefined;
      const to =
        raise?.kind === "verify"
          ? "to you for review"
          : by
            ? `to ${agentName(by)} for review`
            : raise?.for
              ? "to a coordinator for review"
              : "in for review";
      return said(`Sent it ${to}`, note, by ? [agentName(by)] : []);
    }
    case "ask":
      if (raise?.decide?.plan) return said("Sent you its plan");
      if (raise?.decide) return said("Asked you", raise.decide.question);
      return said("Asked for a review", note);
    case "handoff": {
      const to = item.worker ? workerName(item.worker) : "someone";
      return said(`Handed ${it} to ${to}`, note, [to]);
    }
    case "release":
      if (item.wait?.kind === "wake")
        return said(`Stopped working on ${it} to wait for this`, item.wait.for);
      return said(`Stopped working on ${it}`, note);
    case "return":
      return said(`Sent ${it} back`, work.note?.replace(changesRequested, ""));
    case "close":
      return step ? undefined : said("Closed it", note);
    case "answer":
      if (resolve?.[0]?.outcome !== "approved") return said("Answered", note);
      return adviceIn(startOf(work.note))
        ? said(
            `Reviewed ${it} and advised against approving it`,
            adviceIn(startOf(work.note))?.reason,
          )
        : said(`Reviewed ${it} and passed it`, note);
    case "create":
      if (step) return undefined;
      return said(
        item.origin === "idea" ? "Suggested it" : item.origin ? "Reported it" : "Added it",
      );
    case "triage": {
      const { left, advice, outcome } = work.triage ?? {};
      if (left) return said("Left the decision to you", note);
      if (advice || !outcome) return said("Made a recommendation", note);
      const did = {
        ...{ accept: "Added it to the plan", merge: "Merged it", drop: "Decided not to do it" },
        ...{ park: "Kept it for later", back: "Moved it back to New" },
      };
      return said(did[outcome], note);
    }
    default:
      return undefined;
  }
}
/** Who has some work, as the owner reads it. */
export const workerName = ({ kind, name }: { kind: string; name: string }) =>
  kind === "Agent" ? agentName(name) : name === "Owner" ? "you" : name;
/** What someone else did with work that this agent has. */
function othersWords(p: Project, entry: Entry, before: Item | undefined, who: Who) {
  const { work, actor, agent } = entry;
  if (!work || !("item" in work)) return undefined;
  const by = actor === "Agent" ? agentName(agent ?? "An agent") : "You";
  const { item, resolve } = work;
  if (work.type === "return")
    return said(`${by} sent it back`, work.note?.replace(changesRequested, ""), [by]);
  // How corrections were asked for before B73.
  if (work.type === "comment" && work.note?.startsWith(changesRequested))
    return said(`${by} asked for changes`, work.note.slice(changesRequested.length), [by]);
  if (work.type === "answer") {
    const r = resolve?.[0] && requests(p).get(resolve[0].id);
    if (r?.kind !== "decide" || r.by.agent !== who.name) return undefined;
    const choice = resolve?.[0]?.choice;
    const title =
      choice === undefined ? undefined : optionTitle(r.raise.decide?.options ?? [], choice);
    return said(`${by} answered`, [title, work.note].filter(Boolean).join(". "), [by]);
  }
  const to = (one: Item | undefined) =>
    one?.assignee?.kind === "Agent" ? one.assignee.name : undefined;
  const name = agentName(who.name);
  return to(item) === who.name && to(before) !== who.name
    ? said(`${by} assigned it to ${name}`, undefined, [by, name])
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
      const words = mine(entry, who)
        ? ownWords(entry, before, step)
        : step
          ? undefined
          : othersWords(p, entry, before, who);
      return words
        ? [{ id: `${entry.revision}`, at: entry.at, ...words, revision: entry.revision }]
        : [];
    });
  });
  return found
    .sort((a, b) => b.revision - a.revision)
    .slice(0, most)
    .map(({ revision: _r, ...one }) => one);
}
/**
 * What each agent wrote about work, by its name, the newest first, with that work as it is and
 * its keys. Read once for a project as it is.
 */
const written = perProject((p) => {
  const all = new Map<string, Entry[]>();
  for (let i = p.history.length - 1; i >= 0; i--) {
    const entry = p.history[i] as Entry;
    if (entry.actor !== "Agent" || !entry.agent || !entry.work || !("item" in entry.work)) continue;
    const had = all.get(entry.agent);
    if (had) had.push(entry);
    else all.set(entry.agent, [entry]);
  }
  return { by: all, items: workspace(p).items, keys: itemKeys(p) };
});
/** What an agent did last in any project, for one that has nothing in hand or is no longer listed. */
export function lastOf(projects: readonly Project[], who: Who, most = 5): LastReport[] {
  const found = projects.flatMap((p) => {
    const rows: LastReport[] = [];
    const { by, items, keys } = written(p);
    for (const entry of by.get(who.name) ?? []) {
      if (rows.length >= most) break;
      if (!mine(entry, who) || !entry.work || !("item" in entry.work)) continue;
      const item = items.get(entry.work.item.id);
      const words = item && ownWords(entry, undefined, false);
      if (!item || !words) continue;
      const key = keys.get(item.id);
      const id = `${p.id}:${entry.revision}`;
      rows.push({ id, at: entry.at, ...words, ...(key ? { key } : {}) });
    }
    return rows;
  });
  return found.sort((a, b) => b.at.localeCompare(a.at)).slice(0, most);
}
/** The name and session in the ID of a row, for an agent that is no longer in the list. */
export function whoIs(id: string): Who | undefined {
  try {
    const [name, session] = JSON.parse(id) as unknown[];
    if (typeof name !== "string") return undefined;
    return { name, ...(typeof session === "string" ? { session } : {}) };
  } catch {
    return undefined;
  }
}
