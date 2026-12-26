import type { Project } from "../contracts";
import type { DroppedNote } from "../contracts/context";
import type { DiscussionsWaiting } from "../contracts/discussions";
import type { PendingRequest } from "../contracts/inbox";
import type { RuleSuggested, RulesState } from "../contracts/rules";
import type { Item } from "../contracts/work";
import { type OwnerRow, ownerRows } from "./attention";
import { landed } from "./blockers";
import {
  type AgentReviewRow,
  agentReviews,
  requestRowId,
  type SpotCheckRow,
  spotChecks,
} from "./checks";
import { checkerOf, type LeftWaiting, type LeftWhy, type OwnersNow } from "./coordinatorPage";
import { forNextUp } from "./focus";
import type { SessionRow } from "./harness";
import { planWaits, type Standard } from "./levels";
import {
  amount,
  type NeedKind,
  type NeedsInput,
  onIssue,
  ownersOnce,
  sessionWork,
  waitingId,
} from "./now";
import { type OldIdea, oldTitle, whereWords } from "./oldIdeas";
import { isPlan } from "./plans";
import { facts } from "./rollup";
import { unconfirmed } from "./rulesPage";
import { ruleWaits } from "./ruleWaits";
import { type There, waitsAbove } from "./trail";
import {
  type EntryRow,
  type GroupRow,
  gathered,
  type Passed,
  type ProposalRow,
  type TriageRow,
  triageRows,
  unsortedWords,
  waitedLong,
  waitsForOwner,
} from "./triagePage";
import type { WaitsOn } from "./waits";
import { type WakeRow, wakeRows } from "./wakePage";
import { blockedBy, reservedBy, sharing } from "./work";

/**
 * The Inbox (B126, W22, ADR 0066): everything that waits for the owner in one list, whatever kind
 * it is, and apart from that what they may want to look at. Pure read projections. Nothing here
 * writes.
 */

/** What a row opens, with what that pane needs. `pane` is the kind of thing it is. */
export type Opens =
  | { pane: "approve"; request: PendingRequest }
  | { pane: "session"; row: SessionRow }
  | { pane: "plan" | OwnerRow["kind"]; row: OwnerRow }
  /** `key` is that of the issue it stands on (B150). */
  | { pane: "discuss"; waiting: DiscussionsWaiting[number]; key?: string }
  | { pane: "entry"; row: EntryRow }
  | { pane: "proposal"; row: ProposalRow }
  /** The reports and ideas of one project that has more than three, all in `row.entries` (B64). */
  | { pane: "group"; row: GroupRow }
  | { pane: "note"; note: DroppedNote }
  /** Work for which the owner has to wake an agent (B182). */
  | { pane: "wake"; row: WakeRow }
  /** What an agent suggests for the owner's rules, or without `one` rules they have to confirm (B156). */
  | { pane: "rules"; state: RulesState; one?: RuleSuggested }
  /**
   * Work an agent reviews, and why the owner may want to look when nobody has come for it (B63).
   * `waits` is why it is theirs by now, where they chose who closes work, and then it counts, or
   * that other work comes before it (B138).
   */
  | { pane: "agents"; row: AgentReviewRow; why?: LeftWhy; waits?: WaitsOn }
  | { pane: "spot"; row: SpotCheckRow }
  /** The owner's ideas that nobody has touched for a month, all in one row (B153). */
  | { pane: "ideas"; ideas: readonly OldIdea[] };
export type InboxKind = Opens["pane"];

export const inboxWords = [
  "Decision",
  "Review",
  "New",
  "Permission",
  "Session",
  "Message",
  "Handoff",
  "Wake-up",
] as const;
/** The one word a row goes by, which the owner can filter by. */
export type InboxWord = (typeof inboxWords)[number];
const wordOf = {
  approve: "Permission",
  session: "Session",
  plan: "Review",
  decide: "Decision",
  discuss: "Message",
  verify: "Review",
  review: "Review",
  entry: "New",
  group: "New",
  note: "New",
  rules: "Decision",
  // The owner says yes or no to a new wording, and what becomes of a project whose date has come.
  proposal: "Decision",
  revisit: "Decision",
  ideas: "Decision",
  handoff: "Handoff",
  wake: "Wake-up",
  agents: "Review",
  spot: "Review",
} as const satisfies Record<InboxKind, InboxWord>;

export type InboxRow = {
  /** The same wherever Hub links to it, and the same for as long as it waits. */
  id: string;
  opens: Opens;
  word: InboxWord;
  title: string;
  projectId: string | null;
  project: string | null;
  itemId?: string;
  /** The item's key, or those of the requirements a check is about. */
  key?: string;
  /** Who asks. */
  who: string | null;
  /** When it started waiting, in milliseconds, where that is known. */
  since: number | null;
  /** Work or an agent can't go on until somebody answers, as far as Hub can tell. */
  stops: boolean;
  /** The IDs of the issues that can't start before somebody has answered, where those are what stops. */
  holds?: string[];
  /** When an approval runs out by itself. */
  expires?: number;
  /** It asks for nothing, so it is in no count and comes after what does. */
  look?: true;
  /** A report or an idea nobody has put to the owner yet: apart from "Worth a look" as well (B129). */
  unsorted?: true;
  /** One of those that a coordinator could have sorted for more than a day. */
  late?: true;
  /** The agent that passed a report or an idea on to the owner, and why. */
  passed?: Passed;
  /** How many things it gathers, when it is one row for several. */
  many?: number;
};

export type InboxInput = NeedsInput & {
  now: number;
  /** Finished work no coordinator has come for, as `leftWaiting` gives it. */
  left?: LeftWaiting[];
  /** The owner's ideas that nobody has touched for a month, the longest first (B153). */
  old?: readonly OldIdea[] | undefined;
  /** The row that is open now: a spot check stays past its two weeks for as long as it is. */
  open?: string | undefined;
};
type Read = {
  [K in "pending" | "drops" | "sessions" | "discussions" | "left" | "owners"]-?: NonNullable<
    InboxInput[K]
  >;
} & {
  /** Finished epics that other work comes before. */
  later: OwnersNow[];
  there: There | undefined;
  projects: Project[];
  byId: ReadonlyMap<string, Project>;
  rules: RulesState | undefined;
  owner: OwnerRow[];
  triage: TriageRow[];
  old: readonly OldIdea[];
  open: string | undefined;
  now: number;
  standard: Standard;
  /** Whether other work waits until the owner has answered on one of these items, and which. */
  holdsUp: (p: Project, items: readonly string[]) => Pick<InboxRow, "stops" | "holds">;
};

/**
 * Whether a report or an idea isn't the owner's yet: a coordinator sorts it first, or nobody is
 * there to (B129, W23). `decides` in triage.ts says so, and every count goes by it.
 */
export const unsorted = (row: TriageRow) => !waitsForOwner(row);

/**
 * What the planned work that comes next can't start without: what it comes after, whatever holds the
 * files it writes, an entry in triage that it is under, and what each of those needs in turn,
 * wherever it is planned, each with what waits for it directly. Work on hold stands still because
 * of that, and a question that holds it has a row of its own.
 */
function neededFirst(p: Project, now: number): ReadonlyMap<string, ReadonlySet<string>> {
  const { items } = facts(p);
  const share = sharing(p, now);
  const needed = new Map<string, Set<string>>();
  const next = [...items.values()].filter((item) => forNextUp(p, item, now));
  const add = (id: string, waits: Item) => {
    const item = items.get(id);
    const had = needed.get(id);
    if (had) return had.add(waits.id);
    needed.set(id, new Set([waits.id]));
    if (item) next.push(item);
  };
  for (const item of next) {
    if (item.hold) continue;
    const above = waitsAbove(p, item, items);
    if (above) {
      add(above.id, item);
      continue;
    }
    for (const id of blockedBy(item, items)) add(landed(id, items), item);
    // Only work that hasn't begun still waits for files.
    if (item.stage === "To do") for (const { id } of reservedBy(item, items, share)) add(id, item);
  }
  return needed;
}

const time = (at: string | null | undefined) => {
  const ms = Date.parse(at ?? "");
  return Number.isNaN(ms) ? null : ms;
};
const row = (opens: Opens, rest: Omit<InboxRow, "opens" | "word">): InboxRow => ({
  opens,
  word: wordOf[opens.pane],
  ...rest,
});
function ownerRow(
  pane: "plan" | OwnerRow["kind"],
  r: OwnerRow,
  stops: boolean | ReturnType<Read["holdsUp"]>,
  { title = r.title, since = time(r.since) }: { title?: string; since?: number | null } = {},
) {
  // A check of whole requirements goes by their keys, so no one item belongs to its key.
  const item = r.check?.requirements.length ? undefined : r.item;
  return row(
    { pane, row: r },
    {
      id: r.id,
      title,
      projectId: r.project.id,
      project: r.project.title,
      ...(item ? { itemId: item.id } : {}),
      ...(r.key ? { key: r.key } : {}),
      who: r.requester,
      since,
      ...(typeof stops === "boolean" ? { stops } : stops),
    },
  );
}
function triageRow(r: TriageRow | GroupRow, { holdsUp, now }: Read): InboxRow {
  const common = {
    id: r.id,
    projectId: r.project.id,
    project: r.project.title,
    since: time(r.since),
    ...(r.kind !== "group" && r.key ? { key: r.key } : {}),
  };
  switch (r.kind) {
    // Whoever reported it has gone on. Only what the owner planned after or under it stands still.
    case "entry": {
      const { item, mine, who = null, origin, passed } = r;
      return row(
        { pane: r.kind, row: r },
        {
          ...common,
          title: origin === "idea" ? `Idea: ${r.title}` : r.title,
          itemId: item.id,
          who: mine ? "You" : who,
          ...holdsUp(r.project, [item.id]),
          ...(passed ? { passed } : {}),
          ...(unsorted(r) ? { unsorted: true as const } : {}),
          ...(waitedLong([r], now).length ? { late: true as const } : {}),
        },
      );
    }
    case "group": {
      const ids = r.entries.map(({ item }) => item.id);
      return row(
        { pane: r.kind, row: r },
        { ...common, title: r.title, who: null, ...holdsUp(r.project, ids), many: ids.length },
      );
    }
    // Agents may wait for one, but nothing in Hub says so, and no work is refused for it.
    case "proposal": {
      const what = r.view.record.pending ? "Change to a requirement" : "New requirement";
      const title = `${what}: ${r.title}`;
      return row({ pane: r.kind, row: r }, { ...common, title, who: r.who, stops: false });
    }
  }
}
const of = ({ owner }: Read, kind: OwnerRow["kind"]) => owner.filter((r) => r.kind === kind);

/** Finished work that an agent is to check. */
const agentsRow = (
  { holdsUp }: Read,
  r: AgentReviewRow,
  says: Pick<Extract<Opens, { pane: "agents" }>, "why" | "waits">,
) =>
  row(
    { pane: "agents", row: r, ...says },
    {
      id: r.id,
      title: r.item.title,
      projectId: r.project.id,
      project: r.project.title,
      itemId: r.item.id,
      ...(r.key ? { key: r.key } : {}),
      who: r.requester,
      since: time(r.since),
      ...holdsUp(r.project, [r.item.id]),
    },
  );

/** Where the rows of each kind that is counted come from, and why each stops an agent or not. */
const waits = {
  // The agent's call stays open until the owner answers, and is refused once its time is over.
  approve: ({ pending, byId }) =>
    pending.map((request) =>
      row(
        { pane: "approve", request },
        {
          id: request.id,
          title: request.message,
          projectId: request.projectId,
          project: byId.get(request.projectId ?? "")?.title ?? request.project,
          who: request.agent,
          since: request.created,
          stops: true,
          expires: request.expires,
        },
      ),
    ),
  // The harness itself reports that the session waits for the owner. Nothing is guessed.
  session: ({ sessions, byId }) =>
    sessions
      .filter((r) => r.presence.needsYou)
      .map((r) => {
        const p = byId.get(r.link?.projectId ?? "");
        return row(
          { pane: "session", row: r },
          {
            id: `session:${r.session.id}`,
            title: r.session.name,
            projectId: p?.id ?? null,
            project: p?.title ?? null,
            ...sessionWork(r, p),
            who: r.harness,
            since: r.session.statusSince,
            stops: true,
          },
        );
      }),
  // Nobody starts before a go-ahead, but only where the owner checks everything by now.
  plan: (read) =>
    of(read, "decide").flatMap((r) => {
      if (!r.request || !isPlan(r.request)) return [];
      const { project: p, item } = r;
      const stops = !!item && planWaits(p, item, facts(p).items, read.standard) === "waiting";
      return ownerRow("plan", r, stops, { title: `Plan: ${item?.title ?? r.title}` });
    }),
  // Only a question that holds its item. Of any other the agent said what it does without an answer.
  decide: (read) =>
    of(read, "decide").flatMap((r) =>
      r.request && isPlan(r.request) ? [] : ownerRow("decide", r, !!r.blocks),
    ),
  // It holds up no work, and doesn't say whether whoever wrote it goes on meanwhile.
  discuss: ({ discussions, byId }) =>
    discussions.map((waiting) => {
      const p = byId.get(waiting.projectId);
      const { key, ...on } = onIssue(p, waiting);
      const known = key ? { key } : {};
      return row(
        { pane: "discuss", waiting, ...known },
        {
          id: waitingId(waiting),
          title: waiting.subject,
          projectId: waiting.projectId,
          project: p?.title ?? null,
          ...on,
          ...known,
          who: waiting.who,
          since: time(waiting.since),
          stops: false,
        },
      );
    }),
  // The work itself is finished. What comes after it, or writes the same files, can't start.
  verify: (read) =>
    of(read, "verify").map((r) => {
      const { requests = [], closes = [] } = r.check ?? {};
      const pieces = [...requests.map(({ on }) => on), ...closes];
      return ownerRow("verify", r, read.holdsUp(r.project, pieces));
    }),
  // The same for a review from before there were requests.
  review: (read) =>
    of(read, "review").map((r) =>
      ownerRow("review", r, read.holdsUp(r.project, r.item ? [r.item.id] : [])),
    ),
  triage: (read) => gathered(read.triage).map((r) => triageRow(r, read)),
  // The agent let go of it, so it waits for nothing. Work that comes after it does.
  handoff: (read) =>
    of(read, "handoff").map((r) =>
      ownerRow("handoff", r, read.holdsUp(r.project, r.item ? [r.item.id] : [])),
    ),
  // Hub wakes nobody, so it stands still until they do. Until it's time to look that is no hurry.
  wake: ({ projects, standard, there, holdsUp }) =>
    wakeRows(projects, { standard, there }).map((r) => {
      const { project: p, item, wait } = r;
      const stops = holdsUp(p, [item.id]);
      return row(
        { pane: "wake", row: r },
        {
          ...{ id: r.id, title: item.title, projectId: p.id, project: p.title, itemId: item.id },
          ...(r.key ? { key: r.key } : {}),
          who: wait.over?.by.kind === "Agent" ? wait.over.by.name : wait.from.name,
          since: time(r.since),
          ...(r.due ? { ...stops, stops: true } : stops),
        },
      );
    }),
  // An agent was to check it, and it is the owner's by now.
  owners: (read) => read.owners.map(({ waits, ...r }) => agentsRow(read, r, { waits })),
  // A file somebody left. Hub doesn't know who, nor whether they wait.
  // Its project can be out of Hub before Hub is asked for the notes again (B145).
  note: ({ drops, byId }) =>
    drops.flatMap((note) => {
      const project = byId.get(note.projectId)?.title;
      if (project === undefined) return [];
      return row(
        { pane: "note", note },
        {
          id: `drop:${note.id}`,
          title: `Note: ${note.file}`,
          projectId: note.projectId,
          project,
          ...(note.itemId ? { itemId: note.itemId } : {}),
          ...(note.key ? { key: note.key } : {}),
          who: "unknown sender",
          since: note.receivedAt,
          stops: false,
        },
      );
    }),
  // Agents go on by what counts now. With rules to confirm they ask before every change, but not
  // where only the choice of the owner's messages is to be confirmed.
  rules: ({ rules, byId }) =>
    ruleWaits(rules, byId).flatMap(({ id, title, project, who, since, one }) =>
      rules
        ? row(
            { pane: "rules", state: rules, ...(one ? { one } : {}) },
            {
              ...{ id, title, who, since },
              projectId: project?.id ?? null,
              project: project?.title ?? "Every project",
              stops: !one && unconfirmed(rules),
            },
          )
        : [],
    ),
  // The owner's own date.
  revisit: (read) =>
    of(read, "revisit").map((r) =>
      ownerRow("revisit", r, false, {
        title: `Revisit ${r.title}`,
        // A day begins where the owner is.
        since: time(r.since && `${r.since}T00:00:00`),
      }),
    ),
} satisfies Record<NeedKind | "owners", (read: Read) => InboxRow[]>;

/** The ideas that lie there for a month, as one row wherever they are. */
function ideasRow(ideas: readonly OldIdea[]): InboxRow {
  const [first] = ideas;
  const where = whereWords(ideas);
  const alone = ideas.every(({ project }) => project?.id === first?.project?.id);
  return row(
    { pane: "ideas", ideas },
    {
      id: "ideas:old",
      title: oldTitle(ideas.length),
      projectId: (alone && first?.project?.id) || null,
      project: where ?? null,
      who: null,
      since: time(first?.touched),
      stops: false,
    },
  );
}
/** A row when it is about one of these projects, or what of it is, where it gathers several. */
export function inThese(one: InboxRow, chosen: ReadonlySet<string>): InboxRow[] {
  const { opens, projectId } = one;
  if (!chosen.size) return [one];
  if (opens.pane !== "ideas") return projectId !== null && chosen.has(projectId) ? [one] : [];
  const ideas = opens.ideas.filter(({ project }) => project && chosen.has(project.id));
  return ideas.length ? [{ ...one, ...ideasRow(ideas) }] : [];
}

/** What nothing counts today: it waits for somebody else or for nobody, and the owner can answer it. */
const looks = {
  // Those nobody has come for say so.
  agents: (read) => {
    const whys = new Map(read.left.map(({ request, why }) => [request.id, why]));
    const theirs = new Set([
      ...[...read.owners, ...read.later].map(({ item }) => item.id),
      ...of(read, "review").map(({ item }) => item?.id),
    ]);
    const said = new Set<string>();
    return agentReviews(read.projects)
      .filter(({ item }) => !theirs.has(item.id))
      .flatMap((r) => {
        const why = whys.get(r.request?.id ?? "");
        const reviewer = checkerOf(r, read);
        // Two reviews that wait for the same one by now would be the same row twice (B89).
        const same = `${r.item.id} ${reviewer}`;
        if (said.has(same) && !why) return [];
        said.add(same);
        return [agentsRow(read, { ...r, reviewer }, why ? { why } : {})];
      });
  },
  // Not even the owner can finish these yet.
  later: (read) => read.later.map(({ waits, ...r }) => agentsRow(read, r, { waits })),
  // Spot checks have a tab and a line on Agents, and leave after two weeks.
  spot: ({ projects, now, open }) =>
    spotChecks(projects, now, open).map((r) =>
      row(
        { pane: "spot", row: r },
        {
          id: r.id,
          title: r.item.title,
          projectId: r.project.id,
          project: r.project.title,
          itemId: r.item.id,
          ...(r.key ? { key: r.key } : {}),
          who: r.closer,
          since: time(r.since),
          stops: false,
        },
      ),
    ),
  ideas: ({ old }) => (old.length ? [ideasRow(old)] : []),
  // What nobody has sorted yet comes after all that waits for the owner.
  sorting: (read) => read.triage.filter(unsorted).map((r) => triageRow(r, read)),
} satisfies Record<string, (read: Read) => InboxRow[]>;

/** Everything in the Inbox, in no order: `inboxView` sorts and filters it. */
export function inboxRows(input: InboxInput): InboxRow[] {
  const { projects, now } = input;
  const standard = { review: input.standard, now };
  const once = ownersOnce(input, input.owner ?? ownerRows(projects, new Date(now)), now);
  const needed = new Map<string, ReturnType<typeof neededFirst>>();
  const read: Read = {
    projects,
    now,
    standard,
    open: input.open,
    byId: new Map(projects.map((p) => [p.id, p])),
    ...once,
    there: input.there,
    triage: input.triage ?? triageRows(projects, { standard, there: undefined }),
    pending: input.pending ?? [],
    drops: input.drops ?? [],
    sessions: input.sessions ?? [],
    discussions: input.discussions ?? [],
    rules: input.rules,
    left: input.left ?? [],
    old: input.old ?? [],
    holdsUp: (p, items) => {
      const first = needed.get(p.id) ?? neededFirst(p, now);
      needed.set(p.id, first);
      const all = new Set(items.flatMap((id) => [...(first.get(id) ?? [])]));
      // What is answered together with it waits for nothing else.
      const holds = [...all].filter((id) => !items.includes(id));
      return holds.length ? { stops: true, holds } : { stops: false };
    },
  };
  const counted = Object.values(waits).flatMap((rows) => rows(read));
  // An agent can review work that was handed to a person since. It has one row, which counts.
  const handed = new Set(
    counted.flatMap((r) => (r.opens.pane === "handoff" ? [`${r.projectId} ${r.itemId}`] : [])),
  );
  const rest = Object.values(looks)
    .flatMap((rows) => rows(read))
    .filter((r) => r.opens.pane !== "agents" || !handed.has(`${r.projectId} ${r.itemId}`));
  return [...counted, ...rest.map((r) => ({ ...r, look: true as const }))];
}

/** How much waits for the owner with nothing filtered: the number in the menu. */
export const inboxCount = (rows: readonly InboxRow[]) => amount(rows.filter((r) => !r.look));

export type InboxOrder = "stops" | "newest";
export type InboxGroup = {
  id: keyof typeof groupWords;
  rows: InboxRow[];
  count: number;
  /** What the one quiet line says for what isn't sorted yet. */
  says?: string;
};
export const groupWords = {
  stops: "Blocking work",
  waits: "Can wait",
  /** Everything that waits, when the newest come first. */
  all: "Waiting for you",
  look: "Worth a look",
  unsorted: "New bugs and ideas",
} as const;
export type InboxView = {
  /** Those with rows, in the order they show. */
  groups: InboxGroup[];
  /** How many things in these rows wait for the owner. What is only worth a look isn't in it. */
  count: number;
  /**
   * How many things that wait for the owner are left out: by the choice of projects, and of those
   * it keeps by the kind. With `count` they are all there are.
   */
  outside: { projects: number; kind: number };
};
export type InboxFilter = {
  /** The projects to show, or none for all of them. A row of no project is in none of them. */
  projects?: readonly string[];
  kind?: InboxWord | undefined;
  order?: InboxOrder;
};

const compare = <T extends number | string>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);
/** Two rows of the same time keep one order, whichever project was written to last. */
const tie = (a: InboxRow, b: InboxRow) => compare(a.id, b.id);
/** One of an unknown time comes last either way. */
const unknown = Number.POSITIVE_INFINITY;
const oldest = (a: InboxRow, b: InboxRow) =>
  // Every approval runs out within minutes, so those come first, the soonest before the rest.
  compare(a.expires ?? unknown, b.expires ?? unknown) ||
  compare(a.since ?? unknown, b.since ?? unknown) ||
  tie(a, b);
const newest = (a: InboxRow, b: InboxRow) =>
  compare(b.since ?? -unknown, a.since ?? -unknown) || tie(a, b);

/** The parts of the list that the owner goes through one by one. The last two are folded. */
export type InboxPart = "waits" | "look" | "unsorted";
export const partOf = ({ id }: Pick<InboxGroup, "id">): InboxPart =>
  id === "look" || id === "unsorted" ? id : "waits";

/** The list as the owner has it: some projects or all, one kind or every kind, in one of two orders. */
export function inboxView(
  rows: readonly InboxRow[],
  { projects = [], kind, order = "stops" }: InboxFilter = {},
): InboxView {
  const chosen = new Set(projects);
  const inside = rows.flatMap((one) => inThese(one, chosen));
  const shown = inside
    .filter((r) => !kind || r.word === kind)
    .sort(order === "stops" ? oldest : newest);
  const waiting = shown.filter((r) => !r.look);
  const group = (id: InboxGroup["id"], list: InboxRow[]): InboxGroup[] =>
    list.length ? [{ id, rows: list, count: amount(list) }] : [];
  const later = group(
    "unsorted",
    shown.filter((r) => r.unsorted),
  ).map((g) => {
    const entries = (list: InboxRow[]) =>
      list.flatMap(({ opens }) => (opens.pane === "entry" ? [opens.row] : []));
    const says = unsortedWords(entries(g.rows), entries(g.rows.filter((r) => r.late)));
    return { ...g, ...(says ? { says } : {}) };
  });
  return {
    groups: [
      ...group("stops", order === "stops" ? waiting.filter((r) => r.stops) : []),
      ...group("waits", order === "stops" ? waiting.filter((r) => !r.stops) : []),
      ...group("all", order === "newest" ? waiting : []),
      ...group(
        "look",
        shown.filter((r) => r.look && !r.unsorted),
      ),
      ...later,
    ],
    count: amount(waiting),
    outside: {
      projects: inboxCount(rows) - inboxCount(inside),
      kind: inboxCount(inside) - amount(waiting),
    },
  };
}

/** Everything a row stands for, by ID: a check can gain a piece, and entries can be gathered. */
function standsFor({ id, opens }: InboxRow): string[] {
  if (opens.pane === "group") return [id, ...opens.row.entries.map((entry) => entry.id)];
  if (opens.pane !== "verify") return [id];
  const { project, check } = opens.row;
  return [id, ...(check?.requests.map((r) => requestRowId(project, r.id)) ?? [])];
}
/**
 * The row that opens once one is answered: the next in the order the owner had, else the one
 * before it, else none. `was` is the list as they had it and `is` as it is by now, since an agent
 * can write at the same time: what is gone is passed over, and what an agent changed is found
 * under its new ID. With nothing left of the old list it is the first there is. What is only worth
 * a look, or isn't sorted yet, never comes up by itself after something that waited.
 */
export function after(was: InboxView, id: string, is: InboxView = was): InboxRow | undefined {
  const at = was.groups.find((g) => g.rows.some((r) => r.id === id));
  const part = at ? partOf(at) : "waits";
  const list = ({ groups }: InboxView) =>
    groups.filter((g) => partOf(g) === part).flatMap(({ rows }) => rows);
  const [before, now] = [list(was), list(is).filter((r) => r.id !== id)];
  const place = before.findIndex((r) => r.id === id);
  const found = new Map(now.flatMap((r) => standsFor(r).map((one) => [one, r] as const)));
  const near = [...before.slice(place + 1), ...before.slice(0, Math.max(place, 0)).reverse()];
  for (const one of near.flatMap(standsFor)) {
    const next = found.get(one);
    if (next) return next;
  }
  return now[0];
}
