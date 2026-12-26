import type { Project } from "../contracts";
import type { AgentPause } from "../contracts/clients";
import { type Me, type Told, toldKept, toldKeptMs, toldPerName } from "../contracts/crew";
import type { Run } from "../contracts/runs";
import type { Item } from "../contracts/work";
import { entriesOf, heardOn, ownEntries, runsOut, stepLeft, stints } from "./assignments";
import { holderSession } from "./index";
import { itemKeys } from "./keys";
import { plannedWork, rankBy } from "./next";
import { agentName, isOwner, requests, spelled } from "./requests";
import { runStands } from "./runs";
import { agentTasks, ownerOf, perProject, setAside, takenIn } from "./tiers";
import { leaseMs, returned, workspace } from "./work";
import { openSession, projectSessions } from "./workSession";

/*
 * Who is who among the agents (B130, W24, ADR 0066): which model each says it is, what it works
 * on, and who coordinates whom. Pure and for display only: no rule asks this file, so nothing an
 * agent says of itself here gives it a right, moves a count or changes who checks its work.
 */

const minute = 60_000;
const day = 24 * 60 * minute;
/** One agent, or one run, among what was said. */
const own = ({ by, session, from }: Pick<Told, "by" | "session" | "from">) =>
  JSON.stringify([by, session ?? null, from ?? null]);
/** Too far ahead for a clock that is a little off, so it would never be old. */
const ahead = ({ at }: Told, now: number) => at - now > day;
/** What was said, without what is too old, too much or dated ahead. The newest first. */
export function keptTold(list: readonly Told[], now: number): Told[] {
  const names = new Map<string, number>();
  return list
    .filter((one) => now - one.at < toldKeptMs && !ahead(one, now))
    .sort((a, b) => b.at - a.at)
    .filter(({ by }) => {
      const n = (names.get(by) ?? 0) + 1;
      names.set(by, n);
      return n <= toldPerName;
    })
    .slice(0, toldKept);
}
/** The same after an agent said something. What it leaves out stays as it said before. */
export function withTold(
  list: readonly Told[],
  who: Pick<Told, "by" | "session" | "from">,
  { model, coordinator }: Pick<Me, "model" | "coordinator">,
  now: number,
): Told[] {
  const key = own(who);
  const { coordinator: led, ...before } = list.find((one) => own(one) === key) ?? { ...who, at: 0 };
  const leads = coordinator === undefined ? led : coordinator;
  const next: Told = {
    ...before,
    ...(model ? { model } : {}),
    ...(leads ? { coordinator: leads } : {}),
    at: now,
  };
  return keptTold([next, ...list.filter((one) => own(one) !== key)], now);
}
/** How often what an agent says again is written once more, so that it isn't dropped as old. */
const refreshMs = 60 * minute;
/** Whether saying this again would change nothing that is kept. */
export function toldAlready(
  list: readonly Told[],
  who: Pick<Told, "by" | "session" | "from">,
  { model, coordinator }: Pick<Me, "model" | "coordinator">,
  now: number,
) {
  const key = own(who);
  const before = list.find((one) => own(one) === key);
  return (
    !!before &&
    now - before.at < refreshMs &&
    !ahead(before, now) &&
    (model === undefined || model === before.model) &&
    (coordinator === undefined || (coordinator ?? undefined) === before.coordinator)
  );
}
/** What one agent said, or what was said of its run, its own word first. */
export function saidBy(list: readonly Told[], name: string, session: string | undefined) {
  const said = list.find((one) => !one.from && one.by === name && one.session === session);
  const run = session ? list.find((one) => one.from && one.session === session) : undefined;
  const model = said?.model ?? run?.model;
  return {
    ...(model ? { model, by: said?.model ? ("agent" as const) : ("run" as const) } : {}),
    ...(said?.coordinator ? { coordinator: said.coordinator } : {}),
  };
}

/** `waits` has asked the owner and can't go on. `silent` had a claim or a run and says nothing. */
export type CrewState = "waits" | "silent" | "working" | "idle";
export const crewStates: Record<CrewState, string> = {
  waits: "Waiting for you",
  silent: "Stopped reporting",
  working: "Working",
  idle: "Idle",
};
/** Why an agent that had work rests, which is no silence: it is what the owner did. */
export type Rest = "paused" | "held";
const restWords: Record<Rest, string> = { paused: "Paused", held: "On hold" };
/** `back` marks what was sent back from review, for whoever puts it right. */
export type CrewWork = { project: Project; item: Item; key?: string; back?: true };
/**
 * What stopped without a word: a claim that ran out, or a run that was last heard from then. `heard`
 * is the last sign of that agent on that work, which is before its claim ran out.
 */
export type Lapsed = CrewWork & { at: number; heard: number; by: "claim" | "run" };
/** Work whose claim ran out through what the owner did: they paused all agents, or put it on hold. */
export type Resting = CrewWork & { at: number; heard: number; why: Rest };
/**
 * Who coordinates an agent: the owner, or an agent by name, with its row when it has one. The owner
 * stands in where nobody does, and only `named` when something says that it is them.
 */
export type Lead = { owner: true; named?: true } | { owner?: never; name: string; row?: string };
export type CrewRow = {
  id: string;
  name: string;
  session?: string;
  /** Its own word, or with `run` what the settings of the program that started it say. */
  model?: { text: string; by: "agent" | "run" };
  /** Where it works, or else where it was heard last. */
  project?: Project;
  /**
   * What it has a claim on, or else what it stopped on. A step of its own shows as the owner's
   * work it is for.
   */
  works: CrewWork[];
  /**
   * The owner's work on which something of its stopped without a word, also while it works on
   * something else. Each once, and never while it holds that work or a step of it.
   */
  lapsed: Lapsed[];
  /** The same where the owner stopped it, so that nobody is stuck. */
  rests: Resting[];
  state: CrewState;
  /** Why it is idle, when that is what the owner did. */
  rest?: Rest;
  /** Since when it is in that state, or was last heard from. Undefined when nobody knows. */
  since?: number;
  /** What it does after that: corrections first, then what follows, then what is assigned to it. */
  next?: CrewWork;
  /** What else it was given, in the order it comes. */
  later: CrewWork[];
  /** The owner's work it sent to review today, or closed for a helper of its own, as it stands now. */
  finished: (CrewWork & { at: number })[];
  coordinator: Lead;
  /** The rows of those it coordinates. */
  coordinates: string[];
  /** How far down it is among those who coordinate, with 0 at the top. */
  depth: number;
};
/** "Claude Opus 5.6" as the agent said it, or that nobody did. */
export const modelWords = ({ model }: Pick<CrewRow, "model">) => model?.text ?? "Unknown";
export const leadWords = (lead: Lead) =>
  lead.owner ? (lead.named ? "You" : "Nobody") : agentName(lead.name);
/** Its state in a word or two. */
export const crewSays = ({ state, rest }: Pick<CrewRow, "state" | "rest">) =>
  rest ? restWords[rest] : crewStates[state];

export type CrewInput = {
  projects: readonly Project[];
  told: readonly Told[];
  runs?: readonly Run[];
  /** Who is there. Each has a row, also with no work, so leave them out for an agent's eyes. */
  grants?: readonly { name: string; scope?: { projectId: string } | undefined }[];
  /** What agents have waiting for the owner's approval, or for their answer in a session. */
  held?: readonly { agent: string; session?: string | undefined; created: number }[];
  /** Agents whose program works now, and on what when Hub can tell. */
  busy?: readonly { agent: string; session?: string | undefined; since: number; on?: CrewWork }[];
  /** When agents were paused last. */
  pause?: AgentPause | undefined;
  now: number;
  /** When the owner's day began. */
  today: number;
  /** The owner's priorities, highest first, which what is next goes by. */
  priorities?: readonly { id: string }[];
  order?: "stuck" | "coordinator";
};
const rank: Record<CrewState, number> = { waits: 0, silent: 1, working: 2, idle: 3 };
type Placed = { id: string; state: CrewState; since?: number };
/** Those that are stuck first. Who has been stuck or at it longest, and of the idle who stopped last. */
export const byStuck = (a: Placed, b: Placed) =>
  rank[a.state] - rank[b.state] ||
  (a.state === "idle"
    ? (b.since ?? 0) - (a.since ?? 0)
    : (a.since ?? Number.POSITIVE_INFINITY) - (b.since ?? Number.POSITIVE_INFINITY)) ||
  a.id.localeCompare(b.id);
/** Some work, without the project, which is a new object each time it is loaded. */
type Work = { item: Item; key?: string };
/** Who somebody is among the agents: a name and, when Hub knows it, a session. */
type Who = { name: string; session?: string | undefined };
/** What a project says of its agents, whatever the time and whoever is connected. */
type Read = {
  items: ReadonlyMap<string, Item>;
  keys: ReadonlyMap<string, string>;
  back: ReturnType<typeof returned>;
  sessions: ReturnType<typeof projectSessions>;
  /** Who wrote in it, those that wrote last first, with what each finished. */
  wrote: (Who & { last: number; finished: (Work & { at: number })[] })[];
  /**
   * Claims that nobody ended, with when they began and run out. `lapses` marks those that then
   * stop without a word, `heard` is when that agent last wrote on the owner's work they are for,
   * and `held` says since when that work is on hold.
   */
  claims: (Who & { work: Work; lapses: boolean; held?: number } & Record<
      "began" | "until" | "heard",
      number
    >)[];
  /** What was sent back to somebody, and what waits for whom it is assigned to. */
  sent: (Who & { work: Work })[];
  given: { name: string; work: Work; id: string; until: number }[];
  /** Open questions to the owner, and whether the work stands still until they answer. */
  asked: (Who & { at: number; stops: boolean })[];
};
/**
 * The page asks who does what every few seconds, and reading a long history takes a while. So
 * each project is read once for as long as it stays as it is, and `crew` does the rest: what
 * depends on the time, on who is connected and on what was said.
 */
const readIn = perProject((p): Read => {
  const keys = itemKeys(p);
  const { items } = workspace(p);
  const tasks = agentTasks(p);
  const back = returned(p);
  const workOf = (item: Item): Work => {
    const shown = ownerOf(item, items, tasks);
    const key = keys.get(shown.id);
    return { item: shown, ...(key ? { key } : {}) };
  };
  const wrote = new Map<string, Read["wrote"][number]>();
  const told = new Set<string>();
  for (let i = p.history.length - 1; i >= 0; i--) {
    const { at, actor, agent, session, work } = p.history[i] as Project["history"][number];
    if (actor !== "Agent" || !agent) continue;
    const time = Date.parse(at);
    const id = idOf(agent, session);
    let one = wrote.get(id);
    if (!one) {
      one = { name: agent, session, last: time, finished: [] };
      wrote.set(id, one);
    }
    one.last = Math.max(one.last, time);
    if (!work || !("item" in work) || tasks.has(work.item.id)) continue;
    // What it closes for others is a check, and not work it finished.
    if (work.type !== "review" && !(work.type === "close" && work.doneBy)) continue;
    const item = items.get(work.item.id);
    if (!item || (item.stage !== "Review" && item.stage !== "Done") || setAside(item)) continue;
    const each = `${item.id} ${id}`;
    if (told.has(each)) continue;
    told.add(each);
    one.finished.push({ ...workOf(item), at: time });
  }
  const read: Read = {
    ...{ items, keys, back, sessions: projectSessions(p), wrote: [...wrote.values()] },
    ...{ claims: [], sent: [], given: [], asked: [] },
  };
  for (const item of items.values()) {
    if (item.stage === "Done" || setAside(item)) continue;
    const { id, worker, lease, assignee } = item;
    const until = lease ? Date.parse(lease.until) : 0;
    const sent = back.get(id);
    // Whether that time has come is for `crew` to say.
    // Whoever put back the work above a step has nothing in hand there.
    const above = ownerOf(item, items, tasks);
    if (item.stage === "Doing" && above !== item && stepLeft(p, item, above)) continue;
    const end = worker?.kind === "Agent" && !sent ? runsOut(p, item) : undefined;
    if (worker?.kind === "Agent" && (end || (lease && !sent))) {
      const work = workOf(item);
      const held = [item, work.item].find((one) => one.hold);
      read.claims.push({
        name: worker.name,
        session: (lease ? holderSession(lease.client) : end?.session) ?? undefined,
        ...{ work, until: end?.at ?? until, lapses: !!end },
        heard: Math.max(
          end?.heard ?? 0,
          heardOn(p, work.item.id, worker.name, end?.session ?? null),
        ),
        ...(held ? { held: heldFrom(p, held) } : {}),
        began:
          end?.from ?? (Date.parse(stints(p, id, new Date(until)).at(-1)?.from ?? "") || until),
      });
    }
    if (sent?.to.worker && worker?.kind === "Agent")
      read.sent.push({
        name: sent.to.worker,
        session: sent.to.session ?? undefined,
        work: workOf(item),
      });
    else if (assignee?.kind === "Agent" && item.stage === "To do" && takenIn(item))
      read.given.push({ name: assignee.name, work: workOf(item), id, until });
  }
  for (const r of requests(p).values()) {
    if (r.kind !== "decide" || r.resolution || !r.by.agent) continue;
    const on = items.get(r.on);
    if (!on || on.stage === "Done" || setAside(on)) continue;
    read.asked.push({
      ...{ name: r.by.agent, session: r.by.session ?? undefined, at: Date.parse(r.at) },
      stops: !!on.hold || !!r.raise.decide?.plan,
    });
  }
  return read;
});
/** Where each thing stands in Up next, kept for the priorities it was asked with last. */
const orders = perProject((): { by?: string; at: ReadonlyMap<string, number> } => ({
  at: new Map(),
}));
function orderIn(p: Project, priorities: readonly { id: string }[]) {
  const kept = orders(p);
  const by = JSON.stringify(priorities.map(({ id }) => id));
  if (kept.by === by) return kept.at;
  kept.by = by;
  kept.at = new Map(plannedWork(p, rankBy(priorities)).map((item, i) => [item.id, i]));
  return kept.at;
}
/** Since when some work is on hold, for the reason it has now. */
function heldFrom(p: Project, { id }: Item) {
  let from = 0;
  let was: string | undefined;
  for (const { at, work } of ownEntries(p, id)) {
    if (work.item.hold && work.item.hold !== was) from = Date.parse(at);
    was = work.item.hold ?? undefined;
  }
  return from;
}
const idOf = (name: string, session?: string) => JSON.stringify(session ? [name, session] : [name]);

/** A row while it is worked out. */
type Draft = Omit<CrewRow, "state" | "coordinator" | "coordinates" | "depth" | "finished"> & {
  last: number;
  finished: Map<string, CrewWork & { at: number }>;
  /** When it asked the owner, and whether its work stands still until they answer. */
  asked: { at: number; stops: boolean }[];
  from?: number;
  quiet?: number;
  running?: true;
};

/** Who gave some work to the agent that has it now, or undefined when nobody did. */
function gaveIt(p: Project, item: Item, name: string) {
  if (item.assignee?.kind !== "Agent" || item.assignee.name !== name) return undefined;
  let was: string | undefined;
  let by: { agent?: string | undefined; session?: string | undefined } | undefined;
  for (const { work, actor, agent, session } of entriesOf(p).get(item.id) ?? []) {
    if (work.item.id !== item.id) continue;
    const to = work.item.assignee?.kind === "Agent" ? work.item.assignee.name : undefined;
    if (to === name && (to !== was || work.type === "assign"))
      by = actor === "Agent" ? { agent: agent ?? "Agent", session } : {};
    was = to;
  }
  return by;
}
/** How many agents another one hears of at most. */
const crewMost = 50;

/** Whether what a silent run was for is over, on hold or somebody else's, so nobody waits for it. */
function runOver(r: Run, on: Item | undefined) {
  if (!on) return false;
  if (on.stage === "Done" || setAside(on) || on.hold) return true;
  // A check is always of somebody else's work. That work is back with them once it is in Doing.
  if (r.role === "reviewer") return on.stage === "Doing";
  const has = on.worker ?? on.assignee;
  return r.role === "worker" && !!has && !(has.kind === "Agent" && has.name === r.by);
}
/**
 * The runs whose silence counts. It doesn't when nobody waits for it, or when its agent has
 * written or said something since: that session, or one of the name that gave none.
 */
export function silentRuns({
  runs = [],
  projects,
  told,
  now,
}: Pick<CrewInput, "runs" | "projects" | "told" | "now">): Run[] {
  const there = new Map(projects.map((p) => [p.id, p]));
  const silent = runs.filter(
    (r) => there.has(r.projectId) && r.ended === undefined && runStands(r, now) === "silent",
  );
  if (!silent.length) return [];
  const spoke = new Map<string, number>();
  const said = (name: string, session: string | undefined, at: number) => {
    const id = idOf(name, session);
    spoke.set(id, Math.max(spoke.get(id) ?? 0, at));
  };
  for (const p of projects)
    for (const { name, session, last } of readIn(p).wrote) said(name, session, last);
  for (const { by, session, from, at } of told) if (!from) said(by, session, at);
  return silent.filter((r) => {
    const on = r.item ? readIn(there.get(r.projectId) as Project).items.get(r.item) : undefined;
    const last = Math.max(spoke.get(idOf(r.by, r.run)) ?? 0, spoke.get(idOf(r.by)) ?? 0);
    return last <= r.seen && !runOver(r, on);
  });
}
/**
 * Each of the owner's work once, with what stopped on it last, and a claim before a run. The last
 * sign of the agent counts, whichever of them it was.
 */
function onceEach(list: Lapsed[]): Lapsed[] {
  const found = new Map<string, Lapsed>();
  for (const one of list) {
    const had = found.get(one.item.id);
    const first = !had || (had.by === one.by ? one.at > had.at : one.by === "claim");
    const heard = Math.max(one.heard, had?.heard ?? 0);
    found.set(one.item.id, { ...(first ? one : had), heard });
  }
  return [...found.values()];
}

/**
 * One row for each agent, those that are stuck first, or each below the one that coordinates it.
 *
 * An agent is a name and a session here, as the history has them. Helpers that one session starts
 * use its connection, so Hub can't tell them apart: they are one agent, with one model and
 * everything any of them works on.
 *
 * Who coordinates one is the first of these that isn't the agent itself and doesn't lead back to
 * it: who gave it what it works on, the coordinator of the project's open work session, whom the
 * agent named, a coordinator run in the project, and else the owner. What Hub knows by itself
 * counts before what an agent says, for all of them, so a circle breaks at the weaker word.
 */
export function crew(input: CrewInput): CrewRow[] {
  const { projects, told, runs = [], grants = [], held = [], busy = [], pause, now } = input;
  const { today } = input;
  const drafts = new Map<string, Draft>();
  const of = (name: string, session?: string) => {
    const id = idOf(name, session);
    let row = drafts.get(id);
    if (!row) {
      row = {
        ...{ id, name, ...(session ? { session } : {}), works: [], later: [], last: 0 },
        ...{ finished: new Map(), lapsed: [], rests: [], asked: [] },
      };
      drafts.set(id, row);
    }
    return row;
  };
  /** The session of a name that was heard last, since work is given to a name. */
  const newest = (name: string) =>
    [...drafts.values()].filter((row) => row.name === name).sort((a, b) => b.last - a.last)[0];
  const heard = (row: Draft, project: Project, at: number) => {
    if (row.project && at <= row.last) return;
    row.project = project;
    row.last = at;
  };
  const from = Math.min(today, now - day);
  const given: { name: string; session?: string | undefined; work: CrewWork; at: number }[] = [];
  for (const project of projects) {
    const read = readIn(project);
    for (const { name, session, last, finished } of read.wrote) {
      if (last < from) continue;
      const row = of(name, session);
      heard(row, project, last);
      for (const { at, ...work } of finished)
        if (at >= today && !row.finished.has(work.item.id))
          row.finished.set(work.item.id, { project, ...work, at });
    }
    for (const { name, session, work, lapses, held, began, until, ...sign } of read.claims) {
      if (until <= now && !lapses) continue;
      const row = of(name, session);
      heard(row, project, began);
      if (until > now) {
        if (!row.works.some((had) => had.item.id === work.item.id))
          row.works.push({ project, ...work });
        row.from = Math.min(row.from ?? began, began);
      } else if (held !== undefined) {
        row.rests.push({ project, ...work, at: held, ...sign, why: "held" });
      } else if (pause && until >= pause.from && now < (pause.to ?? now) + leaseMs) {
        // It has its usual time again once the pause is over.
        row.rests.push({ project, ...work, at: until, ...sign, why: "paused" });
      } else row.lapsed.push({ project, ...work, at: until, ...sign, by: "claim" });
    }
    for (const { work, ...to } of read.sent)
      given.push({ ...to, work: { project, ...work, back: true }, at: -1 });
    const free = read.given.filter(({ until }) => until <= now);
    const order = free.length ? orderIn(project, input.priorities ?? []) : undefined;
    for (const { name, work, id } of free)
      given.push({ name, work: { project, ...work }, at: order?.get(id) ?? order?.size ?? 0 });
    for (const { name, session, at, stops } of read.asked) {
      const row = of(name, session);
      heard(row, project, at);
      row.asked.push({ at, stops });
    }
  }
  const silent = new Set(silentRuns(input));
  for (const r of runs) {
    const project = projects.find((p) => p.id === r.projectId);
    const goes = runStands(r, now) === "running";
    if (!project || !(goes || silent.has(r))) continue;
    const known = [...drafts.values()].find((row) => row.session === r.run);
    const row = known ?? of(r.by, r.run);
    heard(row, project, r.seen);
    if (goes) row.running = true;
    else row.quiet = r.seen;
    // A check claims nothing, so only the run says what it is on.
    const { items, keys } = readIn(project);
    const on = r.item ? items.get(r.item) : undefined;
    if (on) {
      const key = keys.get(on.id);
      const work = { project, item: on, ...(key ? { key } : {}) };
      if (!goes) row.lapsed.push({ ...work, at: r.seen, heard: r.seen, by: "run" });
      else if (!row.works.length) row.works.push(work);
    }
    row.from ??= r.started;
  }
  for (const { name, scope } of grants) {
    // One that has only said who it is so far has a session of its own already.
    for (const one of told)
      if (one.by === name && one.session && !one.from && one.at >= from) {
        const row = of(name, one.session);
        row.last = Math.max(row.last, one.at);
      }
    if (newest(name)) continue;
    const project = scope && projects.find((p) => p.id === scope.projectId);
    const row = of(name);
    if (project) row.project = project;
  }
  const rowOf = ({ agent, session }: { agent: string; session?: string | undefined }) =>
    session ? of(agent, session) : (newest(agent) ?? of(agent));
  for (const one of held) rowOf(one).asked.push({ at: one.created, stops: true });
  for (const { on, since, ...who } of busy) {
    const row = rowOf(who);
    row.running = true;
    row.from ??= since;
    const stopped = [...row.lapsed, ...row.rests].some((one) => one.item.id === on?.item.id);
    if (on && (stopped || !row.works.length)) row.works.push(on);
  }
  /** Who of a name was heard last, looked up once for each name. */
  const heardLast = new Map<string, Draft>();
  for (const { name, session, work } of given.sort((a, b) => a.at - b.at)) {
    const own = session ? drafts.get(idOf(name, session)) : undefined;
    const to = own ?? heardLast.get(name) ?? newest(name) ?? of(name);
    if (!own) heardLast.set(name, to);
    to.project ??= work.project;
    if (to.next) to.later.push(work);
    else to.next = work;
  }

  const rows = [...drafts.values()].map((d): CrewRow => {
    const { last, finished, asked, from: began, quiet, running, ...row } = d;
    const holds = (one: CrewWork) => d.works.some(({ item }) => item.id === one.item.id);
    const lapsed = onceEach(d.lapsed).filter((one) => !holds(one));
    const stopped = new Set(lapsed.map(({ item }) => item.id));
    const rests = d.rests.filter(
      (one, i, all) =>
        !holds(one) &&
        !stopped.has(one.item.id) &&
        all.findIndex(({ item }) => item.id === one.item.id) === i,
    );
    const said = saidBy(told, d.name, d.session);
    const [work] = d.works;
    // What was sent back comes first. After that, what the assignment says comes next.
    const follow = work?.item.assignment?.followUp;
    const there = work && readIn(work.project);
    const after = follow ? there?.items.get(follow) : undefined;
    const sent = d.next && readIn(d.next.project).back.has(d.next.item.id);
    if (work && after?.stage === "To do" && takenIn(after) && !sent) {
      const key = there?.keys.get(after.id);
      if (row.next) row.later = [row.next, ...row.later];
      row.next = { project: work.project, item: after, ...(key ? { key } : {}) };
    }
    const works = d.works.length > 0 || !!running;
    const stops = asked.filter((one) => one.stops || !works).map((one) => one.at);
    const gone = [...lapsed.map((one) => one.heard), ...(quiet === undefined ? [] : [quiet])];
    const state: CrewState = stops.length
      ? "waits"
      : works
        ? "working"
        : gone.length
          ? "silent"
          : "idle";
    const paused = pause && pause.to === undefined && rests.some(({ why }) => why === "paused");
    const put = rests.filter(({ why }) => why === "held");
    const rest: Rest | undefined =
      state !== "idle" ? undefined : paused ? "paused" : put.length ? "held" : undefined;
    const since = {
      waits: Math.min(...stops),
      working: began,
      silent: Math.min(...gone),
      idle:
        rest === "paused"
          ? pause?.from
          : rest
            ? Math.max(...put.map(({ at }) => at))
            : last || undefined,
    }[state];
    const project = work?.project ?? d.project;
    return {
      ...row,
      ...(project ? { project } : {}),
      works: works ? d.works : [...lapsed, ...rests],
      ...{ lapsed, rests },
      ...(said.model ? { model: { text: said.model, by: said.by ?? "agent" } } : {}),
      state,
      ...(rest ? { rest } : {}),
      ...(since === undefined ? {} : { since }),
      finished: [...finished.values()],
      ...{ coordinator: { owner: true }, coordinates: [], depth: 0 },
    };
  });
  // By ID, so that a circle breaks at the same place each time it is read.
  leads(
    [...rows].sort((a, b) => a.id.localeCompare(b.id)),
    input,
  );
  rows.sort(byStuck);
  if (input.order !== "coordinator") return rows;
  const byId = new Map(rows.map((row) => [row.id, row]));
  const below = (row: CrewRow): CrewRow[] => [
    row,
    ...row.coordinates.flatMap((id) => below(byId.get(id) as CrewRow)),
  ];
  return rows.filter((row) => row.depth === 0).flatMap(below);
}

/** Fills in who coordinates whom, by the rule of `crew`. */
function leads(rows: CrewRow[], { told, runs = [], now }: CrewInput) {
  type Named = { name: string; session?: string | undefined };
  const byId = new Map(rows.map((row) => [row.id, row]));
  /** The row a name stands for: that session, or the one of that name that was heard last. */
  const find = ({ name, session }: Named, self: CrewRow) => {
    const same = rows.filter((row) => spelled(row.name) === spelled(name));
    const there = session ? same.find((row) => row.session === session) : undefined;
    return there ?? same.filter((row) => row !== self).sort((a, b) => heard(b) - heard(a))[0];
  };
  const heard = (row: CrewRow) => (row.state === "working" ? now : (row.since ?? 0));
  const settled = new Set<CrewRow>();
  const circles = (from: CrewRow, self: CrewRow) => {
    const seen = new Set<CrewRow>();
    for (let at: CrewRow | undefined = from; at && !seen.has(at); ) {
      if (at === self) return true;
      seen.add(at);
      const { coordinator }: CrewRow = at;
      at = coordinator.owner || !coordinator.row ? undefined : byId.get(coordinator.row);
    }
    return false;
  };
  const ways: ((row: CrewRow) => Named | "owner" | undefined)[] = [
    (row) => {
      const [work] = row.works.length || !row.next ? row.works : [row.next];
      const by = work && gaveIt(work.project, work.item, row.name);
      return by && (by.agent ? { name: by.agent, session: by.session } : "owner");
    },
    ({ project }) => {
      const open = project && openSession(readIn(project).sessions, new Date(now));
      if (!open?.coordinator) return undefined;
      return open.coordinator.kind === "Agent" ? { name: open.coordinator.name } : "owner";
    },
    (row) => {
      const { coordinator } = saidBy(told, row.name, row.session);
      // Hub coordinates nobody, whoever says so.
      if (!coordinator || spelled(coordinator).split(" ").includes("hub")) return undefined;
      return isOwner(coordinator) ? "owner" : { name: coordinator };
    },
    ({ project }) => {
      const run = runs
        .filter((r) => r.role === "coordinator" && r.projectId === project?.id)
        .filter((r) => now - (r.ended ?? r.seen) < day)
        .sort((a, b) => b.started - a.started)[0];
      return run && { name: run.by, session: run.run };
    },
  ];
  for (const way of ways)
    for (const row of rows) {
      if (settled.has(row)) continue;
      const lead = way(row);
      if (!lead) continue;
      if (lead === "owner") {
        row.coordinator = { owner: true, named: true };
        settled.add(row);
        continue;
      }
      // Its own name is the agent itself, unless Hub knows that it was another session.
      if (!lead.session && spelled(lead.name) === spelled(row.name)) continue;
      const at = find(lead, row);
      if (at && (at === row || circles(at, row))) continue;
      row.coordinator = at ? { name: at.name, row: at.id } : { name: lead.name };
      settled.add(row);
    }
  for (const row of rows) {
    const { coordinator } = row;
    const up = coordinator.owner || !coordinator.row ? undefined : byId.get(coordinator.row);
    up?.coordinates.push(row.id);
    for (let at = up; at; row.depth++) {
      const { coordinator: over }: CrewRow = at;
      at = over.owner || !over.row ? undefined : byId.get(over.row);
    }
  }
}

/**
 * The agents of one project, for another agent that can read it: only those the project itself
 * shows, with what they said of themselves. Whatever else such an agent works on stays unsaid.
 */
export function crewIn(p: Project, o: Pick<CrewInput, "told" | "runs" | "pause" | "now">) {
  const runs = (o.runs ?? []).filter((r) => r.projectId === p.id);
  const rows = crew({ ...o, projects: [p], runs, today: o.now - day });
  return rows.slice(0, crewMost).map((row) => ({
    name: row.name,
    ...(row.session ? { session: row.session.slice(0, 8) } : {}),
    ...(row.model ? { model: row.model.text } : {}),
    state: row.state,
    works: row.works.map(({ item, key }) => key ?? item.id),
    coordinator: row.coordinator.owner ? "Owner" : row.coordinator.name,
  }));
}
