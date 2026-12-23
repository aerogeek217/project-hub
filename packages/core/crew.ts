import type { Project } from "../contracts";
import { type Me, type Told, toldKept, toldKeptMs, toldPerName } from "../contracts/crew";
import type { Run } from "../contracts/runs";
import type { Item } from "../contracts/work";
import { entriesOf, stints } from "./assignments";
import { holderSession } from "./index";
import { itemKeys } from "./keys";
import { plannedWork, rankBy } from "./next";
import { requests, spelled } from "./requests";
import { runStands } from "./runs";
import { agentTasks, ownerOf, setAside, takenIn } from "./tiers";
import { returned, workspace } from "./work";
import { openSession, projectSessions } from "./workSession";

/*
 * Who is who among the agents (B130, W24, ADR 0066): which model each says it is, what it works
 * on, and who coordinates whom. Pure and for display only: no rule asks this file, so nothing an
 * agent says of itself here gives it a right, moves a count or changes who checks its work.
 */

const minute = 60_000;
/** One agent, or one run, among what was said. */
const own = ({ by, session, from }: Pick<Told, "by" | "session" | "from">) =>
  JSON.stringify([by, session ?? null, from ?? null]);
/** What was said, without what is too old or too much. The newest first. */
export function keptTold(list: readonly Told[], now: number): Told[] {
  const names = new Map<string, number>();
  return list
    .filter((one) => now - one.at < toldKeptMs)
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
  waits: "Waits for you",
  silent: "No sign of life",
  working: "Working",
  idle: "Idle",
};
export type CrewWork = { project: Project; item: Item; key?: string };
/** Who coordinates an agent: the owner, or an agent by name, with its row when it has one. */
export type Lead = { owner: true } | { owner?: never; name: string; row?: string };
export type CrewRow = {
  id: string;
  name: string;
  session?: string;
  /** Its own word, or with `run` what the settings of the program that started it say. */
  model?: { text: string; by: "agent" | "run" };
  /** Where it works, or else where it was heard last. */
  project?: Project;
  /** What it has a claim on. A step of its own shows as the owner's work it is for. */
  works: CrewWork[];
  state: CrewState;
  /** Since when it is in that state. Undefined when nobody knows. */
  since?: number;
  /** What it does after that: corrections first, then what follows, then what is assigned to it. */
  next?: CrewWork;
  /** The owner's work it sent to review today, or closed for a helper of its own, as it stands now. */
  finished: CrewWork[];
  coordinator: Lead;
  /** The rows of those it coordinates. */
  coordinates: string[];
  /** How far down it is among those who coordinate, with 0 at the top. */
  depth: number;
};
/** "Claude Opus 5.6" as the agent said it, or that nobody did. */
export const modelWords = ({ model }: Pick<CrewRow, "model">) => model?.text ?? "not said";
export const leadWords = (lead: Lead) => (lead.owner ? "You" : lead.name);

export type CrewInput = {
  projects: readonly Project[];
  told: readonly Told[];
  runs?: readonly Run[];
  /** Who is connected. Each has a row, also with no work, so leave them out for an agent's eyes. */
  grants?: readonly { name: string; scope?: { projectId: string } | undefined }[];
  /** What agents have waiting for the owner's approval. */
  held?: readonly { agent: string; created: number }[];
  now: number;
  /** When the owner's day began. */
  today: number;
  /** The owner's priorities, highest first, which what is next goes by. */
  priorities?: readonly { id: string }[];
  order?: "stuck" | "coordinator";
};
const day = 24 * 60 * minute;
const rank: Record<CrewState, number> = { waits: 0, silent: 1, working: 2, idle: 3 };
/** A row while it is worked out. */
type Draft = Omit<CrewRow, "state" | "coordinator" | "coordinates" | "depth" | "finished"> & {
  last: number;
  finished: Map<string, CrewWork>;
  /** Claims that ran out, and since when. */
  lapsed: { work: CrewWork; at: number }[];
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
const ownerNames = new Set(["you", "user", "the user", "human", "the human"]);
/** A name that means the owner, whoever says it, so that no agent passes for them. */
const isOwner = (name: string) => {
  const read = spelled(name);
  return ownerNames.has(read) || read.split(" ").includes("owner");
};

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
  const { projects, told, runs = [], grants = [], held = [], now, today } = input;
  const drafts = new Map<string, Draft>();
  const of = (name: string, session?: string) => {
    const id = JSON.stringify(session ? [name, session] : [name]);
    let row = drafts.get(id);
    if (!row) {
      row = {
        ...{ id, name, ...(session ? { session } : {}), works: [], last: 0 },
        ...{ finished: new Map(), lapsed: [], asked: [] },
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
  const rankOf = rankBy(input.priorities ?? []);
  const given: { name: string; session?: string | null; work: CrewWork; at: number }[] = [];
  for (const p of projects) {
    const keys = itemKeys(p);
    const { items } = workspace(p);
    const tasks = agentTasks(p);
    const back = returned(p);
    const order = new Map(plannedWork(p, rankOf).map((item, i) => [item.id, i]));
    const workOf = (item: Item): CrewWork => {
      const shown = ownerOf(item, items, tasks);
      const key = keys.get(shown.id);
      return { project: p, item: shown, ...(key ? { key } : {}) };
    };
    for (let i = p.history.length - 1; i >= 0; i--) {
      const { at, actor, agent, session, work } = p.history[i] as Project["history"][number];
      const time = Date.parse(at);
      if (time < from) break;
      if (actor !== "Agent" || !agent) continue;
      const row = of(agent, session);
      heard(row, p, time);
      if (time < today || !work || !("item" in work) || tasks.has(work.item.id)) continue;
      // What it closes for others is a check, and not work it finished.
      if (work.type !== "review" && !(work.type === "close" && work.doneBy)) continue;
      const item = items.get(work.item.id);
      if (item && (item.stage === "Review" || item.stage === "Done") && !setAside(item))
        row.finished.set(item.id, workOf(item));
    }
    for (const item of items.values()) {
      if (item.stage === "Done" || setAside(item)) continue;
      const { worker, lease, assignee } = item;
      const add = (list: CrewWork[]) => {
        const work = workOf(item);
        if (!list.some((w) => w.item.id === work.item.id)) list.push(work);
      };
      const until = lease ? Date.parse(lease.until) : 0;
      if (worker?.kind === "Agent" && lease && !back.has(item.id)) {
        const row = of(worker.name, holderSession(lease.client));
        const began = Date.parse(stints(p, item.id, new Date(now)).at(-1)?.from ?? "") || until;
        if (until > now) {
          add(row.works);
          row.from = Math.min(row.from ?? began, began);
          heard(row, p, began);
        } else if (item.stage === "Doing") {
          row.lapsed.push({ work: workOf(item), at: until });
          heard(row, p, began);
        }
      }
      const sent = back.get(item.id);
      if (sent?.to.worker && worker?.kind === "Agent")
        given.push({
          name: sent.to.worker,
          session: sent.to.session,
          work: workOf(item),
          at: -1,
        });
      else if (
        assignee?.kind === "Agent" &&
        item.stage === "To do" &&
        takenIn(item) &&
        until <= now
      )
        given.push({
          name: assignee.name,
          work: workOf(item),
          at: order.get(item.id) ?? order.size,
        });
    }
    for (const r of requests(p).values()) {
      if (r.kind !== "decide" || r.resolution || !r.by.agent) continue;
      const on = items.get(r.on);
      if (!on || on.stage === "Done" || setAside(on)) continue;
      const row = of(r.by.agent, r.by.session);
      const at = Date.parse(r.at);
      heard(row, p, at);
      row.asked.push({ at, stops: !!on.hold || !!r.raise.decide?.plan });
    }
  }
  for (const r of runs) {
    const project = projects.find((p) => p.id === r.projectId);
    const stands = runStands(r, now);
    if (!project || (stands !== "running" && stands !== "silent")) continue;
    if (stands === "silent" && r.ended !== undefined) continue;
    const known = [...drafts.values()].find((row) => row.session === r.run);
    const row = known ?? of(r.by, r.run);
    heard(row, project, r.seen);
    if (stands === "silent") row.quiet = r.seen;
    else row.running = true;
    // A check claims nothing, so only the run says what it is on.
    const on = r.item ? workspace(project).items.get(r.item) : undefined;
    if (on && !row.works.length) {
      const key = itemKeys(project).get(on.id);
      const work = { project, item: on, ...(key ? { key } : {}) };
      if (stands === "running") row.works.push(work);
      else row.lapsed.push({ work, at: r.seen });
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
  for (const { agent, created } of held)
    (newest(agent) ?? of(agent)).asked.push({ at: created, stops: true });
  for (const { name, session, work } of given.sort((a, b) => a.at - b.at)) {
    const row = (session ? drafts.get(JSON.stringify([name, session])) : undefined) ?? newest(name);
    const to = row ?? of(name);
    to.project ??= work.project;
    to.next ??= work;
  }

  const rows = [...drafts.values()].map((d): CrewRow => {
    const { last, finished, lapsed, asked, from: began, quiet, running, ...row } = d;
    const said = saidBy(told, d.name, d.session);
    const [work] = d.works;
    // What was sent back comes first. After that, what the assignment says comes next.
    const follow = work?.item.assignment?.followUp;
    const after = follow ? workspace(work.project).items.get(follow) : undefined;
    const sent = d.next && returned(d.next.project).has(d.next.item.id);
    if (work && after?.stage === "To do" && takenIn(after) && !sent) {
      const key = itemKeys(work.project).get(after.id);
      row.next = { project: work.project, item: after, ...(key ? { key } : {}) };
    }
    const works = d.works.length > 0 || !!running;
    const stops = asked.filter((one) => one.stops || !works).map((one) => one.at);
    const gone = [...lapsed.map((one) => one.at), ...(quiet === undefined ? [] : [quiet])];
    const state: CrewState = stops.length
      ? "waits"
      : works
        ? "working"
        : gone.length
          ? "silent"
          : "idle";
    const since = {
      waits: Math.min(...stops),
      working: began,
      silent: Math.min(...gone),
      idle: last || undefined,
    }[state];
    const project = work?.project ?? d.project;
    return {
      ...row,
      ...(project ? { project } : {}),
      works: works ? d.works : lapsed.map((one) => one.work),
      ...(said.model ? { model: { text: said.model, by: said.by ?? "agent" } } : {}),
      state,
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
  const stuck = (a: CrewRow, b: CrewRow) =>
    rank[a.state] - rank[b.state] ||
    // Who has been stuck or at it longest, and of the idle who stopped last.
    (a.state === "idle"
      ? (b.since ?? 0) - (a.since ?? 0)
      : (a.since ?? Infinity) - (b.since ?? Infinity)) ||
    a.id.localeCompare(b.id);
  rows.sort(stuck);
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
      const open = project && openSession(projectSessions(project), new Date(now));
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
export function crewIn(p: Project, o: Pick<CrewInput, "told" | "runs" | "now">) {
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
