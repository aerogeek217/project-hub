import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Project } from "../../packages/contracts";
import {
  type ContextResult,
  contextResult,
  type DroppedNote,
} from "../../packages/contracts/context";
import {
  type InboxRequest,
  type InboxResult,
  inboxResult,
  type PendingRequest,
} from "../../packages/contracts/inbox";
import { display } from "../../packages/contracts/preferences";
import type { WorkInput } from "../../packages/contracts/work";
import { type OwnerRow, ownerRows } from "../../packages/core/attention";
import {
  type AgentReviewRow,
  agentReviews,
  type Check,
  picturesIn,
  type SpotCheckRow,
  spotChecks,
} from "../../packages/core/checks";
import { changesRequested } from "../../packages/core/control";
import type { LeftWaiting, LeftWhy } from "../../packages/core/coordinatorPage";
import { pictureCount } from "../../packages/core/images";
import { waitLine } from "../../packages/core/levelPage";
import { gist } from "../../packages/core/now";
import { isPlan } from "../../packages/core/plans";
import {
  forCoordinator,
  isSpot,
  quoted,
  type Request,
  requests,
  uncheckedWords,
} from "../../packages/core/requests";
import type { Sends } from "../../packages/core/sends";
import {
  advised,
  answerMany,
  type EntryAnswered,
  type EntryRow,
  fromWords,
  type GroupRow,
  gathered,
  type Many,
  manyCalls,
  notedBefore,
  ownWords,
  readAgainWords,
  type TriageRow,
  tickOf,
  triageId,
  undoneWords,
  waitsForOwner,
} from "../../packages/core/triagePage";
import { type Read, readOf, sameRead, shares } from "../../packages/core/wholeCheck";
import { localDay, workspace } from "../../packages/core/work";
import { focusPlace, useAnswerDesk } from "./Answers";
import { load, submitWork } from "./catalog";
import { Markdown } from "./Markdown";
import { PlanPane } from "./Plans";
import { OwnerOpened } from "./Pulls";
import { AgentReviewPane, alone, DecidePane, EndedPane, VerifyPane } from "./Requests";
import { useSendAny } from "./Requirements";
import { Named, Parts, Said } from "./Said";
import { Config } from "./Settings";
import {
  AfterLine,
  DecidedFold,
  EntryPane,
  GroupPane,
  linkOn,
  ManyBar,
  ProposalPane,
  putBack,
  SettledPane,
  settle,
  takeBack,
  telling,
  type Undo,
  unsaved,
} from "./Triage";
import { age } from "./time";
import { WholeCheck } from "./WholeCheck";

/**
 * Agent reviews and spot checks come last: they wait on nobody, so they have no count and are
 * not in All (B60, B63).
 */
export const inboxTabs = [
  { id: "decide", label: "Decide" },
  { id: "verify", label: "Verify" },
  { id: "approvals", label: "Approve" },
  { id: "triage", label: "Triage" },
  { id: "reviews", label: "Review" },
  { id: "handoffs", label: "Handoffs" },
  { id: "revisits", label: "Revisits" },
  { id: "all", label: "All" },
  { id: "agents", label: "Agent reviews" },
  { id: "spots", label: "Spot checks" },
] as const;
export type InboxTab = (typeof inboxTabs)[number]["id"];
/** The tab that has a request to itself, or All. */
export const tabFor = (r: Request | undefined) =>
  !r ? "all" : r.kind === "review" ? "agents" : isSpot(r) ? "spots" : "all";
const apart = (tab: InboxTab) => tab === "agents" || tab === "spots";
const pollMs = 2000;

/**
 * Agent requests held by the desktop (ADR 0032), polled while a window is open.
 * The demo has no agents, so it has no approvals.
 */
export function useInbox() {
  const [pending, setPending] = useState<PendingRequest[]>([]);
  const [drops, setDrops] = useState<DroppedNote[]>([]);
  const [error, setError] = useState(false);
  const available = !!window.portfolio?.inbox;
  const folder = !!window.portfolio?.context;
  /** Notes dropped in the context folder's handoffs folders (ADR 0037, B43). */
  async function note(
    request: { type: "status" } | { type: "accept" | "dismiss"; id: string },
  ): Promise<ContextResult | undefined> {
    try {
      const result = contextResult.parse(await window.portfolio?.context?.(request));
      setDrops(result.state.drops);
      return result;
    } catch {
      return undefined;
    }
  }
  const noting = useRef(note);
  noting.current = note;
  useEffect(() => {
    if (!folder) return;
    void noting.current({ type: "status" });
    const timer = setInterval(() => void noting.current({ type: "status" }), pollMs * 2);
    return () => clearInterval(timer);
  }, [folder]);
  async function send(request: InboxRequest): Promise<InboxResult | undefined> {
    try {
      const result = inboxResult.parse(await window.portfolio?.inbox?.(request));
      setPending(result.state.pending);
      setError(false);
      return result;
    } catch {
      setError(true);
      return undefined;
    }
  }
  const sending = useRef(send);
  sending.current = send;
  useEffect(() => {
    if (!available) return;
    void sending.current({ type: "list" });
    const timer = setInterval(() => void sending.current({ type: "list" }), pollMs);
    return () => clearInterval(timer);
  }, [available]);
  return { pending, drops, error, send, note, available };
}

export function useOwnerRows(projects: Project[] | undefined) {
  const [day, setDay] = useState(() => localDay(new Date()));
  useEffect(() => {
    const timer = setInterval(() => setDay(localDay(new Date())), 60_000);
    return () => clearInterval(timer);
  }, []);
  // Recomputed when the day changes, so a revisit due today appears.
  return useMemo(() => ownerRows(projects ?? [], new Date()), [projects, day]);
}

type AgentRow = {
  kind: "agents";
  title: string;
  line: string;
  /** Why the owner may want to look, on work no coordinator has come for (B63). */
  why?: LeftWhy | undefined;
} & AgentReviewRow;
/** A close Hub picked for the owner to look at, answered like any check of one piece of work (B63). */
type SpotRow = { kind: "spot"; title: string; line: string; check: Check } & SpotCheckRow;
type Row =
  | { kind: "approval"; id: string; request: PendingRequest }
  | { kind: "drop"; id: string; note: DroppedNote }
  | OwnerRow
  | AgentRow
  | SpotRow
  | TriageRow
  | GroupRow;
const tabOf: Record<Row["kind"], InboxTab> = {
  approval: "approvals",
  drop: "triage",
  entry: "triage",
  proposal: "triage",
  group: "triage",
  decide: "decide",
  verify: "verify",
  review: "reviews",
  handoff: "handoffs",
  revisit: "revisits",
  agents: "agents",
  spot: "spots",
};
/** A row that is a request with an ID of its own, answered in its pane (B60). */
const typed = (row: Row | undefined) =>
  row?.kind === "decide" || row?.kind === "verify" || row?.kind === "spot" ? row : undefined;
/** Work that waits for a coordinator, which the owner can settle in its pane too (B63). */
const waits = (row: Row | undefined) =>
  row?.kind === "agents" && !!row.request && forCoordinator(row.request);
/** The request whose answer the pane of a row gives. */
const answered = (row: Row) =>
  typed(row)?.request ?? (row.kind === "agents" ? row.request : undefined);
/** Turns to somebody rather than asks something: after triage, as on the Inbox. */
const handedOver = ({ kind }: OwnerRow) => kind === "handoff" || kind === "revisit";
const checkOf = (row: Row | undefined) =>
  row?.kind === "verify" || row?.kind === "spot" ? row.check : undefined;
/** What a row is called. A plan is among the questions to decide, and says what it is (B63). */
const labelOf = (row: Row) =>
  row.kind === "decide" && row.request && isPlan(row.request)
    ? "Plan"
    : waits(row)
      ? "Waiting"
      : row.kind === "entry" && row.origin === "idea"
        ? "Idea"
        : kindLabel[row.kind];
/** Something in triage, with the project it is in. */
const inTriage = (row: Row | undefined): row is TriageRow | GroupRow =>
  row?.kind === "entry" || row?.kind === "proposal" || row?.kind === "group";
/** One column, where the pane is below the list. */
const narrow = () => window.matchMedia("(max-width: 1100px)").matches;
const kindLabel: Record<Row["kind"], string> = {
  approval: "Approval",
  drop: "Dropped note",
  entry: "Report",
  proposal: "Requirement",
  group: "Triage",
  decide: "Decide",
  verify: "Verify",
  review: "Review",
  handoff: "Handoff",
  revisit: "Revisit",
  agents: "In review",
  spot: "Spot check",
};

function since(row: Row, now: number) {
  if (row.kind === "approval") return age(row.request.created, now);
  if (row.kind === "drop") return age(row.note.receivedAt, now);
  if (!row.since) return "";
  return row.kind === "revisit" ? `since ${row.since}` : age(Date.parse(row.since), now);
}
/** What a row says in the list, whatever it is about. `more` are the lines of its own below that. */
function rowSays(row: Row, p: Project | undefined): RowSays {
  if (row.kind === "approval") {
    const { message, action, project, agent } = row.request;
    return { title: message, line: action, parts: [p?.title ?? project, agent] };
  }
  if (row.kind === "drop") {
    const { file, text, project, key } = row.note;
    const parts = [p?.title ?? project, key, "Author unverified"];
    return { title: file, line: text.split(/\r?\n/, 1)[0], parts };
  }
  if (row.kind === "group") return { title: row.title, line: "", parts: [p?.title] };
  if (row.kind === "proposal") {
    const line = `${row.view.record.pending ? "A change to it: " : ""}${gist(row.why)}`;
    return { title: row.title, line, parts: [p?.title, row.key, row.who] };
  }
  if (row.kind === "entry") {
    const { item, project, key, title, mine, who } = row;
    const from = <Named text={fromWords(row)} name={mine ? undefined : who} />;
    const advice = advised(project, item);
    const own = ownWords(project, item);
    const more = [
      advice ? (
        <Named text={advice.words} name={advice.by} />
      ) : (
        { owner: "", coordinator: "Waits for a coordinator", nobody: "Nobody has sorted this yet" }[
          row.waits
        ]
      ),
      own && <Said text={own} />,
    ];
    return { title, line: gist(item.description), parts: [p?.title, key, from], more };
  }
  const check = checkOf(row);
  const pictures = check ? picturesIn(check.requests) : pictureCount(row.request);
  const more = [row.kind === "verify" && row.part];
  return {
    title: row.title,
    line: row.line,
    parts: [p?.title, row.key, row.requester, pictures],
    more,
  };
}
type RowSays = {
  title: string;
  line: string | undefined;
  parts: ReactNode[];
  more?: ReactNode[];
};
const said = {
  approved: "Approved. The agent's request goes ahead.",
  cancelled: "Cancelled at the confirmation. The request is still waiting.",
  denied: "Denied. The agent was told.",
  gone: "This request is no longer waiting.",
} as const;
const noted = {
  accepted: "Accepted. The note is recorded and its file moved to done/.",
  dismissed: "Dismissed. Its file was moved to done/ and nothing was recorded.",
  gone: "This note changed or is no longer in the folder. Hub reads it again shortly.",
  failed: "Could not record the note. It is still waiting.",
} as const;
const workErrors: Record<string, string> = {
  claimed: "An agent holds this item. Open it to release the claim, or wait for its lease to end.",
  conflict: "This project changed. It has been reloaded; try again.",
  invalid: "This item can no longer be changed that way.",
  held: "This item is on hold. Open it to lift the hold first.",
  reserved: "Another item holds the files this one writes. Open it to see which.",
  unscoped: "This project needs to know what the work writes. Open the item and fill in Writes.",
  forbidden: "Hub wouldn't accept this change. Nothing was saved.",
  limited: "Too many requests are open in this project. Nothing was saved.",
  mismatch: "The retest names another candidate now. Open the item to see it.",
  started: "This check has started. Record a new retest for another candidate.",
};

export function Inbox({
  projects,
  inbox,
  rows: owner,
  triage,
  left,
  refresh,
  update,
  open,
  openRequirement,
  openSessions,
  sessionsWaiting,
  tab,
  only,
  keep,
  choose,
  crumbs,
  id,
  again,
}: {
  projects: Project[];
  inbox: ReturnType<typeof useInbox>;
  rows: OwnerRow[];
  /** What waits in triage, for whoever it is (B64). */
  triage: TriageRow[];
  /** Finished work no coordinator has come for (B63). */
  left: LeftWaiting[];
  refresh: (projects: Project[]) => void;
  /** One project as a write left it. */
  update: (p: Project) => void;
  open: (p: Project, item?: string) => void;
  openRequirement: (p: Project, requirement: string) => void;
  openSessions: () => void;
  sessionsWaiting: number;
  tab: InboxTab;
  /** The only project whose entries Triage lists, when it was opened from there (B64). */
  only?: string | undefined;
  /** The row that shows now, which Back opens again after the owner has been elsewhere. */
  keep: (id: string | undefined) => void;
  choose: (tab: InboxTab, only?: string) => void;
  crumbs: React.ReactNode;
  /** The row to open with, selected and focused (B58). */
  id?: string;
  /** Changes when the answer bar opens a row on the page already open (B60). */
  again?: number;
}) {
  const prefs = useContext(Config);
  const answers = useAnswerDesk();
  const [selected, select] = useState<string | undefined>(id);
  /**
   * What the owner typed for an entry, which they ticked to answer together, what is being saved
   * and what the last answer did (`after`). All of it goes on while they are on another page.
   */
  const { triage: desk } = answers;
  const [{ ticks, under, running, line: after }, showDesk] = useState(desk.state);
  const say = (text: string) => desk.say({ text });
  useEffect(() => {
    const show = () => showDesk(desk.state());
    // One of many can have been answered between drawing this and listening.
    show();
    return desk.listen(show);
  }, [desk]);
  // What the owner has seen goes as they leave. What comes of an answer after that waits for them.
  useEffect(
    () => () => {
      desk.settled.clear();
      desk.say(undefined);
    },
    [desk],
  );
  /** Whether the fold with what agents decided is open. */
  const looking = useState(false);
  const sends = useSendAny(projects, update);
  /** Counts the owner's picks of a row, so that picking the same one again shows it afresh. */
  const [, setTaken] = useState(0);
  const [denying, setDenying] = useState<string>();
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const list = useRef<HTMLUListElement>(null);
  const detail = useRef<HTMLElement>(null);
  /** Focus is on this page, and the selected row's place in the list, for when either goes. */
  const within = useRef(false);
  const place = useRef(0);
  /**
   * The row the owner brought up, by opening the page or a tab, picking it or
   * settling the one before. An agent can put another in the pane, and Hub then
   * asks GitHub nothing about it (B67).
   */
  const [mine, setMine] = useState(id);
  const turned = useRef(true);
  const settling = useRef<string>(undefined);
  /**
   * The check in the pane, as it was when the owner picked its row (B62). Work that is linked,
   * sent or closed later joins or splits the row, and the pane says so instead of changing. It
   * is taken afresh only when the owner picks the row again, and `was` is what they had read
   * by then, so the pane can say what is new in it.
   */
  const held = useRef<{ id: string; turn: number; check: Check; read: Read; was?: Read }>(
    undefined,
  );
  const renew = useRef(false);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  const drops = inbox.drops.map((note) => ({ kind: "drop" as const, id: `drop:${note.id}`, note }));
  const needs: Row[] = [
    ...inbox.pending.map((request) => ({ kind: "approval" as const, id: request.id, request })),
    ...owner.filter((r) => !handedOver(r)),
    ...gathered(triage),
    ...drops,
    ...owner.filter(handedOver),
  ];
  // The entry the owner has open stays, also once it is one of many or waits for a coordinator.
  const beside = selected && !needs.some((r) => r.id === selected) ? selected : undefined;
  const all: Row[] = [...needs, ...triage.filter((r) => r.id === beside)];
  // What came up in the pane last. It says whether what comes up next is the owner's doing.
  const up = useRef<{ row?: string | undefined; requests?: (string | undefined)[] }>({});
  // One the owner has in front of them stays past its two weeks, for as long as it is.
  const onSpot = tab === "spots" ? selected : undefined;
  const picked = useMemo<SpotRow[]>(
    () =>
      spotChecks(projects, now, onSpot).map((r) => ({
        ...r,
        kind: "spot",
        title: r.item.title,
        line: uncheckedWords(r.closer, r.request.doneBy),
        check: alone(r.request),
      })),
    [projects, now, onSpot],
  );
  // Older reviews and spot checks have their tab only while there are any. The owner can answer
  // the last spot check there, and stays until they leave.
  const some = {
    reviews: all.some((r) => r.kind === "review"),
    spots: picked.length > 0 || tab === "spots",
  };
  const tabs = inboxTabs.filter(({ id }) => (id === "reviews" || id === "spots" ? some[id] : true));
  const shown = tabs.some((t) => t.id === tab) ? tab : "all";
  const reviewing = useMemo<AgentRow[]>(
    () =>
      shown !== "agents"
        ? []
        : agentReviews(projects).map((r) => {
            const { why } = left.find((one) => one.request.id === r.request?.id) ?? {};
            const line =
              r.request && forCoordinator(r.request)
                ? waitLine(r.project, r.item, why)
                : `In review by ${r.reviewer}`;
            return { ...r, kind: "agents", title: r.item.title, line, why };
          }),
    [shown, projects, left],
  );
  const rows: Row[] =
    shown === "agents"
      ? reviewing
      : shown === "spots"
        ? picked
        : shown === "all"
          ? all
          : shown === "triage"
            ? [
                ...triage.filter((r) => !only || r.project.id === only),
                ...drops.filter((r) => !only || r.note.projectId === only),
              ]
            : all.filter((r) => tabOf[r.kind] === shown);
  /**
   * The request the owner had open, once it has left the list without an answer
   * from this window: another request must not take its place under their hands.
   */
  const kept = held.current?.id === selected ? held.current?.check : undefined;
  /** Where the owner's pick is in a list: its own row, or the one that asks about its work now. */
  const placeIn = (list: Row[]) => {
    const own = list.findIndex((r) => r.id === selected);
    if (own >= 0 || !kept) return own;
    return list.findIndex((r) => {
      const check = checkOf(r);
      return !!check && shares(check, kept);
    });
  };
  const savedAny = (check: Check | undefined) =>
    !!check?.requests.some((r) => answers.savedHere(r.id));
  const ended = (() => {
    if (!selected || placeIn(rows) >= 0 || placeIn(all) >= 0) return undefined;
    for (const project of projects) {
      if (!selected.startsWith(`${project.id}:`)) continue;
      const request = requests(project).get(selected.slice(project.id.length + 1));
      if (!request || answers.savedHere(request.id) || savedAny(kept)) return undefined;
      return tabFor(request) === (apart(shown) ? shown : "all") ? { project, request } : undefined;
    }
    return undefined;
  })();
  /**
   * The same for an entry in triage (B64): an agent answered it while the owner had it open, or
   * their own answer has been saved and the reply isn't here yet.
   */
  const away = (() => {
    if (shown !== "triage" && shown !== "all") return undefined;
    if (!selected || placeIn(rows) >= 0 || desk.settled.has(selected)) return undefined;
    for (const project of projects) {
      const before = triageId(project, "");
      if (!selected.startsWith(before)) continue;
      const item = workspace(project).items.get(selected.slice(before.length));
      return item && placeIn(all) < 0 ? { project, item } : undefined;
    }
    return undefined;
  })();
  const gone = !!ended || !!away;
  const folded = useMemo(
    () => (only ? projects.filter((p) => p.id === only) : projects),
    [projects, only],
  );
  const at = placeIn(rows);
  if (at >= 0) place.current = at;
  // The selected row, else the one that took its place in the list.
  const current = gone
    ? undefined
    : (rows[at] ?? rows[selected ? Math.min(place.current, rows.length - 1) : 0]);
  const asked = typed(current);
  // What is in the pane goes by the owner's pick, also when its row has another ID by now.
  const here = at >= 0 ? selected : current?.id;
  const live = checkOf(asked);
  if (selected && live && asked && at >= 0) {
    const had = held.current?.id === selected ? held.current : undefined;
    const fresh = () => ({ id: selected, check: live, read: readOf(asked.project, live) });
    // Picking what shows already must not build its pane anew, so the first turn is that of no pick.
    if (!had) held.current = { ...fresh(), turn: 0 };
    else if (renew.current) {
      const next = fresh();
      if (!sameRead(had.read, next.read))
        held.current = { ...next, turn: had.turn + 1, was: had.read };
    }
  } else if (!selected) held.current = undefined;
  renew.current = false;
  // When the picked row has gone, the next one comes up with its own check and not with what was held.
  const pane = here && held.current?.id === here ? held.current : undefined;
  // What shows is picked, also the first row when the owner picked none. They may be reading it
  // without touching anything, and an agent's write must not put another under their hands.
  useEffect(() => {
    if (here && here !== selected) select(here);
  }, [selected, here]);
  useEffect(() => keep(here ?? selected));
  // What comes up because of the owner is theirs. What was up before says whether it was, also
  // while its pane still says that it ended, until the reply to the owner's answer is here.
  useEffect(() => {
    const before = up.current;
    const request = current && "request" in current ? current.request?.id : ended?.request.id;
    // With nothing in the pane there is nothing of the owner's to carry over to what an agent sends next.
    const check = pane?.check ?? live ?? (ended && kept);
    up.current = { row: here, requests: [request, ...(check?.requests.map((r) => r.id) ?? [])] };
    const settled =
      (!!before.row && settling.current === before.row) ||
      !!before.requests?.some((one) => one && answers.savedHere(one));
    if (turned.current || (before.row !== here && settled)) setMine(here);
    // Pushed aside by an agent's write, and back by another: that is not opening it again.
    else if (before.row !== here && mine !== here) setMine(undefined);
    turned.current = false;
  });
  // Approving, denying or snoozing it came to nothing, so whatever takes its place is not theirs.
  useEffect(() => {
    if (!busy && rows.some((r) => r.id === settling.current)) settling.current = undefined;
  });
  // A row or a button that goes takes focus with it, without a blur: put it where the owner is.
  useEffect(() => {
    if (!within.current) return;
    if (!document.activeElement || document.activeElement === document.body) focusPlace();
  });
  /** What can be ticked: the reports and ideas on the tab. A requirement or a note is answered by itself. */
  const entries = shown === "triage" ? rows.filter((r): r is EntryRow => r.kind === "entry") : [];
  const ticked = entries.filter((r) => tickOf(ticks, r) === "on");
  /**
   * Answers all that is ticked. What was refused, and what Do what's advised skips, stays
   * ticked, but for what has changed: that is read again before it is ticked again.
   */
  async function answerAll(what: Many) {
    const ids = manyCalls(ticked, what).map(({ row }) => row.id);
    if (running || !ids.length) return;
    let done = 0;
    const tell = telling(desk);
    desk.run({ done, of: ids.length });
    desk.onWay(ids, true);
    let refused: { project: Project; item: string } | undefined;
    try {
      const { text, saved } = await answerMany(
        sends,
        ticked,
        ticks,
        what,
        (row, sent) => {
          if (sent.ok) {
            desk.settled.add(row.id);
            desk.done(row.id);
          } else refused ??= { project: sent.project, item: row.item.id };
          desk.onWay([row.id], false);
          done += 1;
          desk.run({ done, of: ids.length });
        },
        desk.notes,
      );
      const undo = saved.map(({ row, answer }) => ({
        project: row.project.id,
        item: row.item.id,
        answer,
      }));
      tell({ text, ...(undo.length ? { undo } : {}) });
      if (refused && !desk.watched) answers.tell(unsaved(refused.project, refused.item, text));
    } finally {
      desk.run(undefined);
    }
  }
  /**
   * Sends what the owner does with one entry, and says above the list what came of it. `back`
   * puts it in the list again. `quiet` is for one of many, which are told together.
   */
  async function sendOn(
    project: Project,
    item: string,
    write: (sends: Sends) => ReturnType<typeof settle>,
    { back = false, quiet = false } = {},
  ): Promise<EntryAnswered | undefined> {
    const row = triageId(project, item);
    if (under.has(row)) return undefined;
    const tell = telling(desk);
    desk.onWay([row], true);
    const { sent, after } = await write(sends(project));
    if (sent.ok && !back) {
      desk.settled.add(row);
      desk.done(row);
    } else if (sent.ok || !back) desk.settled.delete(row);
    desk.onWay([row], false);
    if (quiet) return sent;
    if (sent.ok || desk.watched) tell(after);
    else answers.tell(unsaved(sent.project, item, sent.text));
    return sent;
  }
  /** Hub answers or takes back one lot of several at a time. A single answer can go back meanwhile. */
  const canUndo = !running || after?.undo?.length === 1;
  async function undoIn(all: Undo[]) {
    const many = all.length > 1;
    const tell = telling(desk);
    if (many) desk.run({ done: 0, of: all.length });
    const back: string[] = [];
    const left: string[] = [];
    try {
      for (const [i, one] of all.entries()) {
        const project = projects.find((p) => p.id === one.project);
        const sent =
          project &&
          (await sendOn(project, one.item, (to) => putBack(to, project, one), {
            back: true,
            quiet: many,
          }));
        if (sent?.ok) back.push(triageId(sent.project, one.item));
        else if (sent) left.push(sent.text);
        if (many) desk.run({ done: i + 1, of: all.length });
      }
    } finally {
      if (many) desk.run(undefined);
    }
    if (many) tell({ text: undoneWords(back.length, all.length, left) });
    // Back where the owner can see it, and answer it another way.
    if (back[0] && (shown === "triage" || shown === "all")) select(back[0]);
  }
  /** In one column the pane is far below the list, so what opens it moves there. */
  const toPane = () => detail.current?.querySelector<HTMLElement>("h2")?.focus();
  // The page opening on a row focuses it by itself. Opened again, it does so here.
  const mounted = useRef(false);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      // One that has ended has no row to take the focus, only its pane.
      if (id && (narrow() || gone))
        detail.current?.querySelector("h2")?.setAttribute("data-initial-focus", "");
    } else if (id) {
      renew.current = true;
      select(id);
      setMine(id);
      setTurn((n) => n + 1);
    }
  }, [id, again]);
  useEffect(() => {
    if (!turn) return;
    if (narrow()) toPane();
    else focusPlace();
    // Opened to read again, so what changed has to be in sight, wherever the page was.
    detail.current?.querySelector(".whole-changed")?.scrollIntoView({ block: "nearest" });
  }, [turn]);
  const projectOf = (row: Row) =>
    row.kind === "approval"
      ? projects.find((p) => p.id === row.request.projectId)
      : row.kind === "drop"
        ? projects.find((p) => p.id === row.note.projectId)
        : projects.find((p) => p.id === row.project.id);
  /** Accept records the note with the ordinary work commands; dismiss records nothing. */
  async function handleNote(row: Row, accept: boolean) {
    if (row.kind !== "drop" || busy) return;
    setBusy(true);
    const result = await inbox.note({ type: accept ? "accept" : "dismiss", id: row.note.id });
    setBusy(false);
    say(result?.outcome ? noted[result.outcome] : "Could not reach Hub. Try again.");
    if (result?.outcome === "accepted") {
      try {
        refresh(await load());
      } catch {
        // The next load shows it.
      }
    }
  }

  async function work(p: Project, action: WorkInput, done: string) {
    setBusy(true);
    try {
      const result = await submitWork(p, action);
      if (result.ok) {
        refresh(projects.map((row) => (row.id === p.id ? result.project : row)));
        say(done);
        return true;
      }
      say(workErrors[result.reason] ?? "Could not save. Check available storage.");
      if (result.reason === "conflict") refresh(await load());
      return false;
    } catch {
      say("Could not save. Reload to check the catalog.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function approve(row: Row) {
    if (busy) return;
    settling.current = row.id;
    if (row.kind === "drop") await handleNote(row, true);
    else if (row.kind === "approval") {
      setBusy(true);
      say("Waiting for the confirmation…");
      const result = await inbox.send({ type: "approve", id: row.id });
      setBusy(false);
      say(result?.outcome ? said[result.outcome] : "Could not reach Hub. Try again.");
    } else if (row.kind === "review" && row.item) {
      // Only the stage moves, so nothing of the item has to be resent (B73).
      await work(
        row.project,
        { type: "close", id: row.item.id },
        `Marked ${row.key ?? quoted(row.item.title)} done.`,
      );
    }
  }
  function startDeny(row: Row) {
    if (row.kind === "drop") {
      settling.current = row.id;
      void handleNote(row, false);
      return;
    }
    if (row.kind !== "approval" && row.kind !== "review") return;
    setDenying(row.id);
    setComment("");
  }
  async function deny(row: Row) {
    if (busy) return;
    settling.current = row.id;
    if (row.kind === "approval") {
      setBusy(true);
      const result = await inbox.send({
        type: "deny",
        id: row.id,
        comment: comment.trim() || undefined,
      });
      setBusy(false);
      say(result?.outcome ? said[result.outcome] : "Could not reach Hub. Try again.");
      setDenying(undefined);
    } else if (row.kind === "review" && row.item && comment.trim()) {
      if (
        await work(
          row.project,
          // Back to Doing with the reason, for its worker to claim (B73).
          { type: "return", id: row.item.id, note: `${changesRequested} ${comment.trim()}` },
          `Asked for changes on ${row.key ?? quoted(row.item.title)}.`,
        )
      )
        setDenying(undefined);
    }
  }
  async function snooze(row: Row) {
    if (row.kind !== "revisit" || busy) return;
    settling.current = row.id;
    const p = row.project;
    const today = localDay(new Date());
    const from =
      p.revisitDate && p.revisitDate > today ? new Date(`${p.revisitDate}T12:00:00`) : new Date();
    await work(p, { type: "snooze", date: localDay(from, 7) }, `Snoozed ${p.title} for 7 days.`);
  }
  function openRow(row: Row) {
    const p = projectOf(row);
    if (!p) return;
    if (row.kind === "drop") open(p, row.note.itemId);
    else if (row.kind === "proposal") openRequirement(p, row.view.record.id);
    else if (row.kind === "group") {
      turned.current = true;
      place.current = 0;
      choose("triage", p.id);
    } else open(p, row.kind === "approval" || row.kind === "revisit" ? undefined : row.item?.id);
  }
  function move(from: HTMLElement, step: number) {
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>(".inbox-row") ?? [])];
    // Focus selects the row.
    buttons[buttons.indexOf(from as HTMLButtonElement) + step]?.focus();
  }
  /**
   * On a request, `a` goes to its answer and `d` opens its form. In triage `d` goes to Drop,
   * which has no form. One key never answers.
   */
  const reach = (what: "answer" | "refuse") => {
    const button = detail.current?.querySelector<HTMLElement>(`[data-${what}]`);
    if (what === "answer" || button?.dataset.refuse === "focus") button?.focus();
    else if (button) button.click();
    // Its form is open already.
    else detail.current?.querySelector("textarea")?.focus();
  };
  // What a coordinator sorts, or nobody has yet, is listed under Triage and counted nowhere (B129).
  const counts = (id: InboxTab) =>
    id === "all"
      ? needs.length
      : id === "triage"
        ? triage.filter(waitsForOwner).length + drops.length
        : needs.filter((r) => tabOf[r.kind] === id).length;
  const waited = (iso: string | null) => (iso ? age(Date.parse(iso), now) : "");
  const fold = shown === "triage" && (
    <DecidedFold
      projects={folded}
      now={now}
      shown={looking}
      under={(row) => under.has(row.id)}
      undo={(row) =>
        void sendOn(row.project, row.item.id, (to) => takeBack(to, row), { back: true })
      }
      open={(row) => open(row.project, row.item.id)}
    />
  );
  return (
    <section
      className="page inbox"
      aria-label="Requests"
      onFocus={() => {
        within.current = true;
      }}
      onBlur={() => {
        within.current = false;
      }}
    >
      <div className="row inbox-head">
        {crumbs}
        <nav aria-label="Request filters">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={shown === t.id}
              onClick={() => {
                if (gone) select(undefined);
                place.current = 0;
                turned.current = t.id !== shown || gone;
                choose(t.id);
              }}
            >
              {t.label}
              {!apart(t.id) && (
                <>
                  {" "}
                  <span>{counts(t.id)}</span>
                </>
              )}
            </button>
          ))}
        </nav>
      </div>
      {sessionsWaiting > 0 && (
        <p className="inbox-sessions" data-tone="wait">
          {sessionsWaiting} harness {sessionsWaiting === 1 ? "session needs" : "sessions need"} you.
          Hub answers only Claude Code permission requests, when answering is on.{" "}
          <button type="button" className="link" onClick={openSessions}>
            Open Sessions
          </button>
        </p>
      )}
      {inbox.error && (
        <p role="alert">Could not read held agent requests. Hub keeps them until they expire.</p>
      )}
      {shown === "triage" ? (
        <p className="inbox-keys">
          <kbd>j</kbd> <kbd>k</kbd> move · <kbd>x</kbd> tick · <kbd>a</kbd> go to Accept ·{" "}
          <kbd>d</kbd> go to Drop · <kbd>Enter</kbd> read
        </p>
      ) : (
        <p className="inbox-keys">
          <kbd>j</kbd> <kbd>k</kbd> move · <kbd>a</kbd> answer or approve · <kbd>d</kbd> dismiss,
          fail or deny · <kbd>e</kbd> snooze · <kbd>Enter</kbd> open
        </p>
      )}
      <AfterLine
        after={after}
        undo={canUndo ? () => after?.undo && void undoIn(after.undo) : undefined}
        link={() => {
          const p = projects.find((one) => one.id === after?.link?.project);
          if (p && after?.link) void linkOn(sends(p), after.link).then((done) => desk.say(done));
        }}
      />
      {shown === "triage" && only && (
        <p className="inbox-only">
          Only {projects.find((p) => p.id === only)?.title ?? "one project"}.{" "}
          <button type="button" className="text-link" onClick={() => choose("triage")}>
            Show every project
          </button>
        </p>
      )}
      {(entries.length > 1 || running) && (
        <ManyBar
          rows={entries}
          ticked={ticked}
          tickAll={(on) => desk.tick(entries, on)}
          running={running}
          answer={(what) => void answerAll(what)}
        />
      )}
      {!rows.length && !gone ? (
        <p className="empty">
          {shown === "agents"
            ? "No agent is reviewing anything."
            : shown === "spots"
              ? "There are no more spot checks."
              : shown === "triage"
                ? "Nothing in triage."
                : "Nothing is waiting on you here."}
        </p>
      ) : (
        <div
          className="inbox-body"
          data-request={
            gone || asked || current?.kind === "agents" || inTriage(current) ? "" : undefined
          }
        >
          <ul
            className="inbox-list"
            ref={list}
            aria-label={inboxTabs.find((t) => t.id === shown)?.label}
          >
            {rows.map((row) => {
              const says = rowSays(row, projectOf(row));
              const sent = answers.of(answered(row)?.id ?? "")?.state;
              const saving = sent === "waiting" || sent === "sending" || under.has(row.id);
              const inPane = !!typed(row) || waits(row) || row.kind === "entry";
              // These keep Enter for opening them, but no key answers one unread (B64).
              const reached = inPane || inTriage(row) || row.kind === "drop";
              const canTick = shown === "triage" && row.kind === "entry" && entries.length > 1;
              const tick = canTick ? tickOf(ticks, row) : undefined;
              // Ticked, or given a reason, for what it said before.
              const before =
                row.kind === "entry" &&
                (tick === "changed" || (!tick && notedBefore(desk.notes.get(row.id), row)));
              const more = [...(says.more ?? []), before && readAgainWords];
              return (
                <li key={row.id} data-tick={canTick || undefined}>
                  {canTick && (
                    <label className="inbox-tick">
                      <input
                        type="checkbox"
                        aria-label={`Tick ${row.title}`}
                        checked={tick === "on"}
                        disabled={!!running}
                        onChange={(e) => desk.tick([row], e.target.checked)}
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    className="inbox-row"
                    data-kind={row.kind}
                    data-nav={row.id}
                    data-initial-focus={(row.id === id && !narrow()) || undefined}
                    aria-current={current?.id === row.id ? "true" : undefined}
                    onClick={() => {
                      flushSync(() => {
                        // Picked again, it shows what the row asks now.
                        renew.current = true;
                        select(row.id);
                        setMine(row.id);
                        setTaken((n) => n + 1);
                      });
                      if (narrow()) toPane();
                    }}
                    onFocus={() => {
                      // Focus on the row that shows already can be Hub's, or the window's when it
                      // comes back to the front. A click or a key on it says that the owner is there.
                      if (row === current) return;
                      select(row.id);
                      setMine(row.id);
                    }}
                    onKeyDown={(event) => {
                      if (event.ctrlKey || event.metaKey || event.altKey) return;
                      const k = event.key;
                      if (k === "Enter" || k === "a" || k === "d")
                        setMine(row === current ? here : row.id);
                      if (k === "j" || k === "ArrowDown") move(event.currentTarget, 1);
                      else if (k === "k" || k === "ArrowUp") move(event.currentTarget, -1);
                      else if (k === "a") reached ? reach("answer") : void approve(row);
                      else if (k === "d") reached ? reach("refuse") : startDeny(row);
                      else if (k === "x" && canTick) {
                        if (!event.repeat && !running) desk.tick([row], tick !== "on");
                      } else if (k === "e") void snooze(row);
                      else if (k === "Enter") inPane ? toPane() : openRow(row);
                      else return;
                      event.preventDefault();
                    }}
                  >
                    <span
                      className="inbox-kind"
                      data-tone={row.kind === "approval" ? "wait" : undefined}
                    >
                      {labelOf(row)}
                    </span>
                    <span className="inbox-main">
                      <strong>{says.title}</strong>
                      <small>
                        <Parts parts={says.parts} />
                      </small>
                      {says.line && <span className="inbox-line">{says.line}</span>}
                      {more.map(
                        (one, i) =>
                          one && (
                            <span className="inbox-part" key={i}>
                              {one}
                            </span>
                          ),
                      )}
                    </span>
                    <span className="inbox-age">{saving ? "Saving…" : since(row, now)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {ended && (
            <aside className="inbox-detail" aria-label="Details" ref={detail}>
              <EndedPane
                key={ended.request.id}
                project={ended.project}
                request={ended.request}
                check={kept}
                now={now}
                open={() => open(ended.project, ended.request.on)}
              />
            </aside>
          )}
          {away && (
            <aside className="inbox-detail" aria-label="Details" ref={detail}>
              <SettledPane
                key={away.item.id}
                {...away}
                under={under.has(triageId(away.project, away.item.id))}
                back={(answer) => {
                  const { project, item } = away;
                  const undo = { item: item.id, answer };
                  void sendOn(project, item.id, (to) => putBack(to, project, undo), { back: true });
                }}
                open={() => open(away.project, away.item.id)}
              />
            </aside>
          )}
          {inTriage(current) && (
            <aside className="inbox-detail" aria-label="Details" data-nav={current.id} ref={detail}>
              {current.kind === "entry" ? (
                <EntryPane
                  key={current.id}
                  project={current.project}
                  row={current}
                  now={now}
                  note={desk.notes.get(current.id)}
                  keep={(note) => desk.note(current.id, note)}
                  under={under.has(current.id)}
                  answer={(call, still) =>
                    sendOn(current.project, current.item.id, (to) =>
                      settle(to, current.project, current.item.id, call, still),
                    )
                  }
                  open={(item) => open(current.project, item)}
                />
              ) : current.kind === "proposal" ? (
                <ProposalPane row={current} now={now} open={() => openRow(current)} />
              ) : (
                <GroupPane row={current} open={() => openRow(current)} />
              )}
            </aside>
          )}
          {current?.kind === "agents" && (
            <aside className="inbox-detail" aria-label="Details" ref={detail}>
              <OwnerOpened.Provider value={mine === here}>
                <AgentReviewPane
                  key={current.id}
                  row={current}
                  why={current.why}
                  when={waited(current.since)}
                  now={now}
                  open={() => openRow(current)}
                />
              </OwnerOpened.Provider>
            </aside>
          )}
          {asked && (
            <aside className="inbox-detail" aria-label="Details" ref={detail}>
              <OwnerOpened.Provider value={mine === here}>
                <RequestPane
                  key={`${here}:${pane?.turn ?? 0}`}
                  row={asked}
                  check={pane?.check ?? live}
                  was={pane?.was}
                  looked={(check) => {
                    const had = held.current;
                    if (had && had.id === here)
                      held.current = { ...had, check, read: readOf(asked.project, check) };
                  }}
                  now={now}
                  open={(item) => open(asked.project, item)}
                />
              </OwnerOpened.Provider>
            </aside>
          )}
          {current &&
            !asked &&
            !inTriage(current) &&
            current.kind !== "agents" &&
            current.kind !== "spot" && (
              <aside className="inbox-detail" aria-label="Details" ref={detail}>
                {current.kind === "approval" ? (
                  <>
                    <h2 tabIndex={-1}>{current.request.message}</h2>
                    <dl>
                      <dt>Agent</dt>
                      <dd>{current.request.agent}</dd>
                      <dt>Action</dt>
                      <dd>{current.request.action}</dd>
                      <dt>Project</dt>
                      <dd>{current.request.project ?? "None named"}</dd>
                      <dt>Waiting</dt>
                      <dd>{age(current.request.created, now)}</dd>
                      <dt>Expires</dt>
                      <dd>in {age(now, current.request.expires)}</dd>
                    </dl>
                    <h3>What the confirmation will show</h3>
                    <pre className="inbox-request">{current.request.detail || "No details."}</pre>
                    <p className="hint">
                      Approve opens the native confirmation. Nothing happens unless you confirm
                      there.
                    </p>
                  </>
                ) : current.kind === "drop" ? (
                  <>
                    <h2 tabIndex={-1}>{current.note.file}</h2>
                    <dl>
                      <dt>Project</dt>
                      <dd>{current.note.project}</dd>
                      <dt>About</dt>
                      <dd>{current.note.key ?? "No item named: accepting adds a To do issue"}</dd>
                      <dt>Author</dt>
                      <dd>Unverified: anyone who can write to the folder</dd>
                      <dt>Size</dt>
                      <dd>{current.note.size.toLocaleString()} bytes</dd>
                    </dl>
                    <h3>Note text</h3>
                    {current.note.text ? (
                      <Markdown className="inbox-note" text={current.note.text} />
                    ) : (
                      <p>Empty note.</p>
                    )}
                    <p className="hint">
                      Accept records it as a labelled{" "}
                      {current.note.key ? "comment on the item" : "new issue"}. Both move the file
                      to done/.
                    </p>
                  </>
                ) : current.kind === "revisit" ? (
                  <>
                    <h2 tabIndex={-1}>{current.project.title}</h2>
                    <dl>
                      <dt>Revisit</dt>
                      <dd>{current.project.revisitDate}</dd>
                      <dt>Status</dt>
                      <dd>{display(prefs.statuses, current.project.status)}</dd>
                    </dl>
                    {current.project.nextAction && (
                      <p>
                        Next action: <Markdown inline text={current.project.nextAction} />
                      </p>
                    )}
                    {current.project.resumeConditions && (
                      <p>Resume when: {current.project.resumeConditions}</p>
                    )}
                  </>
                ) : (
                  <>
                    <h2 tabIndex={-1}>
                      {current.key && <span className="key">{current.key}</span>} {current.title}
                    </h2>
                    <dl>
                      <dt>Project</dt>
                      <dd>{current.project.title}</dd>
                      <dt>{current.kind === "review" ? "Sent by" : "Handed over by"}</dt>
                      <dd>{current.requester ?? "Unknown"}</dd>
                      {current.kind === "handoff" && (
                        <>
                          <dt>Now with</dt>
                          <dd>{current.item?.worker?.name}</dd>
                        </>
                      )}
                    </dl>
                    <p className="inbox-note">{current.line}</p>
                  </>
                )}
                <div className="actions">
                  {current.kind === "approval" && (
                    <>
                      <button
                        type="button"
                        className="primary"
                        disabled={busy || current.request.confirming}
                        onClick={() => void approve(current)}
                      >
                        Approve…
                      </button>
                      <button type="button" disabled={busy} onClick={() => startDeny(current)}>
                        Deny…
                      </button>
                    </>
                  )}
                  {current.kind === "review" && (
                    <>
                      <button
                        type="button"
                        className="primary"
                        disabled={busy}
                        onClick={() => void approve(current)}
                      >
                        Mark done
                      </button>
                      <button type="button" disabled={busy} onClick={() => startDeny(current)}>
                        Request changes…
                      </button>
                    </>
                  )}
                  {current.kind === "drop" && (
                    <>
                      <button
                        type="button"
                        className="primary"
                        data-answer
                        disabled={busy}
                        onClick={() => void handleNote(current, true)}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        data-refuse="focus"
                        disabled={busy}
                        onClick={() => void handleNote(current, false)}
                      >
                        Dismiss
                      </button>
                    </>
                  )}
                  {current.kind === "revisit" && (
                    <button type="button" disabled={busy} onClick={() => void snooze(current)}>
                      Snooze 7 days
                    </button>
                  )}
                  {projectOf(current) && (
                    <button type="button" onClick={() => openRow(current)}>
                      Open
                    </button>
                  )}
                </div>
                {denying === current.id && (
                  <form
                    className="inbox-deny"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void deny(current);
                    }}
                  >
                    <label>
                      {current.kind === "approval"
                        ? "Comment for the agent (optional)"
                        : "What needs to change"}
                      <textarea
                        // biome-ignore lint/a11y/noAutofocus: the field opens on request, from d or Deny.
                        autoFocus
                        maxLength={1000}
                        required={current.kind === "review"}
                        value={comment}
                        onChange={(event) => setComment(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            event.preventDefault();
                            setDenying(undefined);
                          }
                        }}
                      />
                    </label>
                    <div className="actions">
                      <button type="submit" className="danger" disabled={busy}>
                        {current.kind === "approval" ? "Deny" : "Send back"}
                      </button>
                      <button type="button" onClick={() => setDenying(undefined)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </aside>
            )}
          {fold}
        </div>
      )}
      {!rows.length && !gone && fold}
    </section>
  );
}

const stay = () => {};
/** The pane of a question or a check, of one piece of work or of whole requirements (B62). */
function RequestPane({
  row,
  check,
  was,
  looked,
  now,
  open,
}: {
  row: OwnerRow | SpotRow;
  check: Check | undefined;
  /** What the owner had read of it when they picked it again. */
  was: Read | undefined;
  /** They asked to see it as it is now. */
  looked: (check: Check) => void;
  now: number;
  open: (item: string) => void;
}) {
  const { project } = row;
  // An answer that is on its way keeps its place here, and the next row comes up once it is saved.
  if (check?.requirements.length)
    return <WholeCheck project={project} check={check} was={was} looked={looked} done={stay} />;
  const picked = check?.requests[0] ?? row.request;
  // The newest copy of what the pane was opened on: it says when it has been settled since.
  const request = picked && (requests(project).get(picked.id) ?? picked);
  const item = request && workspace(project).items.get(request.on);
  if (!item) return null;
  const Pane = isPlan(request) ? PlanPane : row.kind === "decide" ? DecidePane : VerifyPane;
  return (
    <Pane
      project={project}
      request={request}
      item={item}
      when={age(Date.parse(request.at), now)}
      now={now}
      open={() => open(item.id)}
    />
  );
}
