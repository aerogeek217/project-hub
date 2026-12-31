import { ArrowDown, ArrowLeft, ArrowUp, CircleCheck } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Project } from "../../packages/contracts";
import type { InboxRequest, InboxResult } from "../../packages/contracts/inbox";
import type { Item, WorkInput } from "../../packages/contracts/work";
import { type Check, requestRowId, spotChecks } from "../../packages/core/checks";
import { type Choice, chosenOnly, leftOutWords } from "../../packages/core/choice";
import { changesRequested } from "../../packages/core/control";
import { hasPage } from "../../packages/core/epicPage";
import {
  after,
  type InboxInput,
  type InboxOrder,
  type InboxPart,
  type InboxRow,
  type InboxView,
  type InboxWord,
  inboxCount,
  inboxRows,
  inboxView,
  inboxWords,
  inThese,
  partOf,
} from "../../packages/core/inboxPage";
import { nearIn, stopWords } from "../../packages/core/inboxPane";
import { heldRow, issueStands, rowsOf } from "../../packages/core/issueStands";
import { itemKeys } from "../../packages/core/keys";
import { waitLine } from "../../packages/core/levelPage";
import { aloneWords, stoppedBy, stoppedWork } from "../../packages/core/newer";
import { amount, type NeedRow } from "../../packages/core/now";
import type { OldIdea } from "../../packages/core/oldIdeas";
import { forCoordinator, quoted, type Request, requests } from "../../packages/core/requests";
import { requirementKey } from "../../packages/core/requirements";
import type { Sends } from "../../packages/core/sends";
import { topicWith } from "../../packages/core/topics";
import {
  answerMany,
  decidedWords,
  type EntryAnswered,
  type EntryRow,
  type GroupRow,
  type Many,
  manyCalls,
  notedBefore,
  readAgainWords,
  tickOf,
  triageId,
} from "../../packages/core/triagePage";
import { givenBy } from "../../packages/core/undoDesk";
import { cameWhy, ownersWhy, reviewerNote, whatItIs } from "../../packages/core/whatNext";
import { type Read, readOf, sameRead, shares } from "../../packages/core/wholeCheck";
import { localDay, workspace } from "../../packages/core/work";
import { Slots } from "./AnswerForm";
import { aboutOf, manyId, useAnswerDesk } from "./Answers";
import { askedWords, askIn, useAsked } from "./AskFirst";
import { focusPlace, lastPressed } from "./answerFocus";
import { NewLine, openedAsNew, type Stop, StopLine } from "./asRead";
import { forget, hear, noteOf, textIn, typedText, useKept } from "./DiscussionForm";
import { Divider } from "./Divider";
import { HoldsUp } from "./HoldsUp";
import { InboxList } from "./InboxList";
import type { Settles } from "./InboxPanes";
import {
  AgentsOpen,
  ApproveOpen,
  DecideOpen,
  HandoffOpen,
  PlanOpen,
  ProposalOpen,
  ReviewOpen,
  RevisitOpen,
  SessionOpen,
  VerifyOpen,
} from "./InboxPanes";
import { InboxSheet, wideInbox } from "./InboxSheet";
import { KindMark, keyOf } from "./IssueSheet";
import { MessageOpen } from "./MessageOpen";
import { OldIdeas } from "./OldIdeas";
import { replyIn } from "./ownReply";
import { OwnerOpened } from "./Pulls";
import { alone, EndedPane, KeptNote, keptOf, OwnNote } from "./Requests";
import { useSendAny } from "./Requirements";
import { onItsWay, requestOf, workRow } from "./RowOpen";
import { ConfirmInInbox, confirmRow } from "./RuleConfirm";
import { editSuggestion, suggestionRow } from "./RuleEditor";
import { SuggestionOpen } from "./RuleSuggestion";
import type { Rules } from "./rulesData";
import { Named, Said } from "./Said";
import { EndedSessions } from "./SessionResult";
import { TalkLines } from "./TalkLines";
import { LeftOutLine } from "./TopBar";
import { AfterLine, EntryPane, ManyBar, putBack, SettledPane, settle, unsaved } from "./Triage";
import { age, ago } from "./time";
import { hasUnsent, leftWith, noteNames } from "./unsent";
import { barFollows, useFoot } from "./useFoot";
import { useHeldBack } from "./useHeldBack";
import { useInSight } from "./useInSight";
import { useKeepsPlace } from "./useKeepsPlace";
import { useNarrow } from "./useNarrow";
import { useNow } from "./useNow";
import { lineOf } from "./useSaving";
import type { Topics } from "./useTopics";
import { useWrite } from "./useWrite";
import { Connected } from "./Waiting";
import { placeOf } from "./WentTo";
import { WhatItIs, whatId } from "./WhatNext";
import { WholeCheck } from "./WholeCheck";

/**
 * The Inbox (B126, W22, ADR 0066): one list of everything that waits for the owner, and beside it
 * what is open, with its answer in a bar that stays. An answer opens the next one. An agent's
 * write never puts another in the place of the open one, and loses nothing the owner typed. Once
 * nothing waits any more, what an agent took back goes from the page as well (B211).
 */

/** What the desktop holds for the owner: calls of agents. */
export type InboxDesk = {
  error: boolean;
  send: (request: InboxRequest) => Promise<InboxResult | undefined>;
};
export type InboxPageProps = Omit<InboxInput, "now" | "open" | "rules"> & {
  /** The page's name, with a way back when something on another page led here. */
  crumbs: ReactNode;
  inbox: InboxDesk;
  /** The projects of the bar above, which filter this page as any other. */
  choice: Choice;
  showAll: () => void;
  /** One project as a write left it. */
  update: (p: Project) => void;
  open: (p: Project, item?: string, edit?: boolean) => void;
  /** Opens a requirement, or its form: for it, or for the change an agent proposes to it. */
  openRequirement: (p: Project, requirement: string, write?: { change?: true }) => void;
  openDiscussion: (projectId: string, discussion: string, message?: string) => void;
  /** What was said in every project, for a message that is open. */
  topics: Topics;
  /** The owner's rules for agents, and the page of them with one open (B156). */
  rules: Rules;
  openRules: (row?: string) => void;
  openSessions: () => void;
  /** What needs the owner, as every page has it, and the work sessions of a project (B138). */
  needs: readonly NeedRow[];
  openWorkSessions: (p: Project) => void;
  openAgents: () => void;
  /** Goes through these ideas, one after the other. */
  look: (ideas: readonly OldIdea[]) => void;
  newProject: () => void;
  /** The projects that are out of Hub, when there are any (B145). */
  removed: (() => void) | undefined;
  /** The row that shows now, which Back opens again after the owner has been elsewhere. */
  keep: (id: string | undefined, listed: Listed) => void;
  /** Hub opened on this page by itself, so for the row that shows then it asks GitHub nothing (B67). */
  start: boolean;
  /** The row to open with. */
  id?: string | undefined;
  /** How that row was in the list when the owner left the page with it open (B211). */
  wasListed: Listed;
  /** Changes when something opens a row on the page that is open already. */
  again?: number | undefined;
};

const said = {
  approved: "You allowed it. The agent goes ahead now.",
  cancelled: "You didn't confirm it, so nothing happened. The request is still waiting for you.",
  denied: "You said no, and the agent knows.",
  gone: "This request is no longer waiting for you.",
} as const;
/** The same where they choose a folder or a program for an agent. */
const saidChosen = {
  ...said,
  approved: "Hub is checking what you chose.",
  cancelled: "You didn't choose anything, so the request is still waiting for you.",
} as const;
/** It is read again before this is said, so there is nothing to reload. */
const unreached = "Hub didn't answer. Try again in a moment.";

/** The check a row asks for. A spot check is one of one piece of work. */
function checkOf({ opens }: InboxRow): Check | undefined {
  if (opens.pane === "spot") return alone(opens.row.request);
  return opens.pane === "verify" ? opens.row.check : undefined;
}
/** What the outbox calls the answer to a row, and the requests it settles. */
function asksOf(row: InboxRow): { about: string; all: string[]; whole: boolean } | undefined {
  const { opens } = row;
  const check = checkOf(row);
  if (check)
    return {
      about: aboutOf(check).request,
      all: check.requests.map((r) => r.id),
      whole: check.requirements.length > 0,
    };
  if (!("row" in opens) || !("request" in opens.row) || !opens.row.request) return undefined;
  const { id } = opens.row.request;
  return { about: id, all: [id], whole: false };
}
/** Everything the list goes through: each row, and in place of a group its entries. */
const lineUp = ({ groups }: InboxView) =>
  groups.flatMap((g) =>
    g.rows.flatMap((row) =>
      (row.opens.pane === "group" ? row.opens.row.entries.map((e) => e.id) : [row.id]).map(
        (id) => ({ id, part: partOf(g) }),
      ),
    ),
  );
const groupsIn = ({ groups }: InboxView) =>
  groups.flatMap((g) => g.rows).flatMap(({ opens }) => (opens.pane === "group" ? opens.row : []));
const inGroup = (view: InboxView, id: string) =>
  groupsIn(view).find((g) => g.entries.some((entry) => entry.id === id));
const typing = "input:not([type=checkbox],[type=radio]),textarea,select";

const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

type Listed = "waits" | "look" | undefined;
type Held = { id: string; turn: number; check: Check; read: Read; was?: Read };

export function InboxPage({
  crumbs,
  projects,
  owner,
  triage,
  pending,
  sessions,
  discussions,
  topics,
  rules,
  openRules,
  left,
  owners,
  old,
  look,
  standard,
  inbox,
  choice,
  showAll,
  update,
  open,
  openRequirement,
  openDiscussion,
  openSessions,
  needs,
  openWorkSessions,
  openAgents,
  newProject,
  removed,
  keep,
  start,
  id,
  wasListed,
  again,
}: InboxPageProps) {
  const answers = useAnswerDesk();
  const there = useContext(Connected);
  const { triage: desk } = answers;
  const now = useNow();
  const narrow = useNarrow();
  const [kind, setKind] = useKept<InboxWord | undefined>("inbox:kind", undefined);
  const [order, setOrder] = useKept<InboxOrder>("inbox:order", "stops");
  const [unfolded, setUnfolded] = useKept<readonly string[]>("inbox:unfolded", []);
  const [looking, setLooking] = useKept<InboxPart[]>("inbox:looking", []);
  const [openId, setOpenId] = useState(id);
  /** In one column, whether the pane stands in the place of the list. */
  const [up, setUp] = useState(!!id);
  /** Rows that were answered here and are in the list until Hub has read it again. */
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  /** The row that was just answered, so the next one opens. A new object each time it is. */
  const [leaving, setLeaving] = useState<{ id: string }>();
  const leave = (id: string) => setLeaving({ id });
  /** Where the focus goes once that shows, unless the owner has it somewhere by then. */
  const [turning, turn] = useState<{ taken: boolean }>();
  /** The row the owner brought up. Of what an agent put there Hub asks GitHub nothing (B67). */
  const [mine, setMine] = useState(id);
  const [busy, setBusy] = useState(false);
  const [{ ticks, under, running, line: told }, showDesk] = useState(desk.state);
  const say = (text: string) => desk.say({ text });
  /** What came of an answer, in the bar with its Undo, in place of what this page said before. */
  const tell: typeof answers.say = (line) => {
    desk.say(undefined);
    answers.say(line);
  };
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
  const sends = useSendAny(projects, update);
  const box = useRef<HTMLElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const within = useRef(false);

  const every = useMemo(
    () =>
      inboxRows({
        projects,
        owner,
        triage,
        pending,
        sessions,
        discussions,
        rules: rules.state,
        left,
        owners,
        old,
        standard,
        there,
        now,
        open: openId,
      }),
    [
      ...[projects, owner, triage, pending, sessions, discussions, left, owners, old],
      ...[rules.state, standard, there, now, openId],
    ],
  );
  /** Whether the owner answered it in this window, and it isn't undone. */
  const answered = (row: InboxRow) => {
    const asks = asksOf(row);
    if (!asks) return false;
    const state = answers.of(asks.about)?.state;
    if (state === "waiting" || state === "sending") return true;
    return asks.whole
      ? answers.wholeHere(asks.all)
      : asks.all.some((one) => answers.savedHere(one));
  };
  /** Whether it asks for what they are answering on the same issue already. */
  const asksTwice = (row: InboxRow) =>
    !!row.itemId &&
    onItsWay(
      answers.list,
      projects.find((p) => p.id === row.projectId),
      row.itemId,
    ).again(row);
  const rows = every.filter((row) => !answered(row) && !asksTwice(row) && !gone.has(row.id));
  const view = inboxView(rows, { projects: [...choice], kind, order });
  const line = lineUp(view);
  const all = inboxCount(rows);

  /**
   * The check in the pane, as it was when the owner opened its row (B62). Work that is linked,
   * sent or closed later joins or splits the row, and the pane says so instead of changing. It is
   * taken afresh only when the owner opens the row again, and `was` is what they had read by then.
   */
  const held = useRef<Held>(undefined);
  const renew = useRef(false);
  const kept = held.current?.id === openId ? held.current?.check : undefined;
  /** A row by its ID, one of a group's entries, or the one that asks about the same work now. */
  const find = (one: string): InboxRow | undefined => {
    const own = every.find((r) => r.id === one);
    if (own) return inThese(own, choice)[0] ?? own;
    for (const { opens } of every) {
      const entry = opens.pane === "group" && opens.row.entries.find((e) => e.id === one);
      if (entry) return inboxRows({ projects: [], owner: [], triage: [entry], now })[0];
    }
    if (!kept || one !== openId) return undefined;
    return every.find((r) => {
      const check = checkOf(r);
      return !!check && shares(check, kept);
    });
  };
  const first = line.find((one) => one.part === "waits")?.id;
  // What shows is open, also the first row when the owner opened none. They may be reading it
  // without touching anything, and an agent's write must not put another under their hands.
  const here = openId ?? (narrow ? undefined : first);
  const found = here ? find(here) : undefined;
  /** The row as it was last, for when it goes while the owner has it open or looks elsewhere. */
  const last = useRef(wasListed && desk.last?.id === id ? desk.last : undefined);
  if (here && found) desk.last = last.current = { id: here, row: found };
  /** What is open has waited for the owner while it was, or has ended since they left the page (B211). */
  const waited = useRef(wasListed === "waits" || (wasListed && !found) ? id : undefined);
  /** What they opened themselves while it didn't wait, which no agent takes from the page. */
  const chose = useRef(wasListed === "look" ? id : undefined);
  if (here && found && !found.look && !found.unsorted && chose.current !== here)
    waited.current = here;
  /** What they opened though it had ended, such as from the bar, to see what became of it. */
  const wanted = useRef<string>(undefined);
  if (found) wanted.current = undefined;
  /** It went on hold while they have it open, so it waits no more, and they can still answer it. */
  const rests =
    here && !found && !(held.current?.id === here && held.current.check.requirements.length)
      ? restsAs(projects, here)
      : undefined;
  const stays = found ?? rests;
  const row = stays ?? (last.current?.id === here ? last.current?.row : undefined);
  /** What it asked as the owner last had it, also where it ended while they were elsewhere. */
  const checked = kept ?? (row && !stays ? checkOf(row) : undefined);
  const live = stays && checkOf(stays);
  const at = stays && projects.find((p) => p.id === stays.projectId);
  if (here && live && at) {
    const had = held.current?.id === here ? held.current : undefined;
    const fresh = () => ({ id: here, check: live, read: readOf(at, live) });
    if (!had) held.current = { ...fresh(), turn: 0 };
    else if (renew.current) {
      const next = fresh();
      if (!sameRead(had.read, next.read))
        held.current = { ...next, turn: had.turn + 1, was: had.read };
    }
  }
  renew.current = false;
  const pane = held.current?.id === here ? held.current : undefined;

  /**
   * The list as it was while the open row was in it, for what comes after that once it is
   * answered or ends.
   */
  const had = useRef(view);
  const isIn = (list: InboxView, id: string) => lineUp(list).some((one) => one.id === id);
  /** What opens once a row is answered: the next one in its group, or in the list. */
  const follows = (one: string) => {
    // They came to the question from what they can approve only after it, so that is next (B144).
    const { opens } = every.find((r) => r.id === one) ?? {};
    const on = opens?.pane === "decide" ? opens.row.request?.on : undefined;
    const check = on && rows.find((r) => checkOf(r)?.requests.some((asks) => asks.on === on));
    if (check && isIn(view, check.id)) return check.id;
    const group = inGroup(had.current, one);
    const others = group?.entries.map((entry) => entry.id) ?? [];
    const near = nearIn(others, others.indexOf(one), (other) => isIn(view, other));
    if (near) return near;
    return after(had.current, group?.id ?? one, view)?.id;
  };
  /** Answers on their way, by what the outbox calls them, with the row that Undo opens again. */
  const sent = useRef(new Map<string, { id: string; all: string[]; whole: boolean }>());
  /**
   * Whether what is open came up by itself, after an answer. Only then does Undo open what was
   * answered in its place (B166): what the owner opened, or went on with, stays.
   */
  const cameUp = useRef(false);
  const mayReopen = () => (cameUp.current || !here) && lastPressed() === "page";
  const show = (next: string | undefined, by: "owner" | "agent" = "owner") => {
    late.current = undefined;
    wanted.current = next && !find(next) ? next : undefined;
    setOpenId(next);
    if (by !== "owner") return;
    setMine(next);
    const to = next ? find(next) : undefined;
    chose.current = to?.look || to?.unsorted ? next : undefined;
  };
  /** The line about what became of the last one goes once that waits for the owner again (PH-172). */
  const saidOf = useRef<{ words: string; id: string; item: string | undefined }>(undefined);
  useEffect(() => {
    const { words, id, item } = saidOf.current ?? {};
    const again = line.some(
      (one) =>
        one.part === "waits" &&
        (one.id === id || (item && every.find(({ id }) => id === one.id)?.itemId === item)),
    );
    if (!again) return;
    saidOf.current = undefined;
    if (desk.state().line?.text === words) desk.say(undefined);
  }, [every, line, desk]);
  const away = !!stays && answered(stays);
  // Before anything is drawn, so the next row comes up at once and nothing flashes between.
  useLayoutEffect(() => {
    const asks = stays && asksOf(stays);
    if (!away || !here || !asks) return;
    sent.current.set(asks.about, { id: here, all: asks.all, whole: asks.whole });
    leave(here);
  }, [away, here]);
  useLayoutEffect(() => {
    if (!leaving || leaving.id !== here) return;
    const next = follows(here);
    turn({ taken: false });
    show(next && unfoldedAt(next));
    cameUp.current = true;
    if (!next) setUp(false);
  }, [leaving]);
  useLayoutEffect(() => {
    for (const [about, { id, all, whole }] of sent.current) {
      const entry = answers.of(about);
      if (entry?.state === "waiting" || entry?.state === "sending") continue;
      sent.current.delete(about);
      const done = whole ? answers.wholeHere(all) : all.some((one) => answers.savedHere(one));
      // Undone, it is open again. A refused one is in the list, and the bar says so. With a
      // picture open the owner looks at that, so then it is only in the list.
      if (entry || done || document.querySelector("dialog[open]") || !mayReopen()) continue;
      // An agent can have split or joined the check since, so it asks what it would ask now.
      held.current = undefined;
      show(id);
      setUp(true);
      turn({ taken: true });
    }
  }, [answers.list]);
  useEffect(() => {
    if (here && isIn(had.current, here) && !isIn(view, here)) return;
    had.current = view;
  });
  useEffect(() => {
    if (openId || !here) return;
    // Nothing was open, so this came with the page, a filter or an answer. Or it is there as Hub
    // starts, or an agent sent it.
    show(here, turned.current ? "owner" : "agent");
  }, [openId, here]);
  const turned = useRef(!start);
  useEffect(() => {
    turned.current = false;
  });
  // A spot check past its time is here only for as long as the owner stays with it (B63).
  const lapsed =
    row?.opens.pane === "spot" &&
    !spotChecks([row.opens.row.project], now).some((one) => one.id === here);
  // Answered and out of the list by now, so one of the same ID is a new one.
  useEffect(() => {
    if (![...gone].some((one) => !every.some((r) => r.id === one))) return;
    setGone(new Set([...gone].filter((one) => every.some((r) => r.id === one))));
  }, [every, gone]);
  // With other filters the owner looks for something else, so the first of those opens.
  const filters = `${[...choice].sort().join()}/${kind ?? ""}`;
  const filtered = useRef(filters);
  useEffect(() => {
    if (filtered.current === filters) return;
    filtered.current = filters;
    if (!here || line.some((one) => one.id === here)) return;
    // What went on hold while they have it open stays, unless they look for something else.
    const fits = (r: InboxRow) =>
      (!choice.size || choice.has(r.projectId ?? "")) && (!kind || r.word === kind);
    if (rests && fits(rests)) return;
    turned.current = true;
    cameUp.current = false;
    show(undefined);
    setUp(false);
  });

  /** The group's first entry, with the group unfolded. */
  function unfoldedAt(group: string) {
    const { opens } = every.find((r) => r.id === group) ?? {};
    if (opens?.pane !== "group") return group;
    if (!unfolded.includes(group)) setUnfolded([...unfolded, group]);
    return opens.row.entries[0]?.id ?? group;
  }
  /** What the owner took back, as the rows it can have, until one of them is in the list again. */
  const reopens = useRef<readonly string[]>([]);
  /** Focus goes to the title of what opens, where the list is gone or the owner asked to read it. */
  const reading = useRef(false);
  const [, setTurn] = useState(0);
  function read() {
    reading.current = true;
    setTurn((n) => n + 1);
  }
  // At once. Later, a next key could come first, and the focus would go to a title that leaves.
  useLayoutEffect(() => {
    if (!reading.current) return;
    const title = box.current?.querySelector<HTMLElement>(".inbox-detail h2");
    if (!title) return;
    reading.current = false;
    title.focus();
  });
  function openRow(next: string) {
    reopens.current = [];
    cameUp.current = false;
    if (next !== here) barFollows();
    // Opened again, it shows what the row asks now.
    renew.current = next === here;
    show(next);
    setUp(true);
    if (narrow) read();
    else setTurn((n) => n + 1);
  }
  const shows = useRef(here);
  shows.current = here;
  const place = line.findIndex((one) => one.id === here);
  const part = line[place]?.part ?? (row?.unsorted ? "unsorted" : row?.look ? "look" : "waits");
  const near = (step: 1 | -1) => {
    if (place < 0) return step > 0 && here ? follows(here) : undefined;
    const next = line[place + step];
    return next && next.part === part ? next.id : undefined;
  };
  function step(by: 1 | -1) {
    const next = near(by);
    if (!next) return false;
    const group = inGroup(view, next);
    if (group && !unfolded.includes(group.id)) setUnfolded([...unfolded, group.id]);
    reopens.current = [];
    cameUp.current = false;
    barFollows();
    // What had the focus goes with what was open. The next key is heard all the same.
    if (right.current?.contains(document.activeElement)) right.current.focus();
    show(unfoldedAt(next));
    setUp(true);
    return true;
  }
  const backTo = useRef<string>(undefined);
  function back() {
    backTo.current = here;
    cameUp.current = false;
    setUp(false);
  }
  useEffect(() => {
    if (!backTo.current || up) return;
    const place = box.current?.querySelector<HTMLElement>(
      `[data-nav="${CSS.escape(backTo.current)}"]`,
    );
    backTo.current = undefined;
    (place ?? box.current?.querySelector<HTMLElement>("h1"))?.focus();
  });

  // The page opening on a row focuses it by itself. Opened again, it does so here.
  const mounted = useRef(false);
  useLayoutEffect(() => {
    const opened = mounted.current;
    mounted.current = true;
    if (!id) return;
    // Back where the owner was, and gone since without a word to say about it, or one of theirs.
    // On a narrow page it would hide the list, which says where their reply to a message is.
    const said = narrow && row?.opens.pane === "discuss";
    if (!opened && !found && (!unsent || said) && !recordOf(projects, id)) {
      show(undefined);
      setUp(false);
      return;
    }
    const to = unfoldedAt(id);
    const group = inGroup(inboxView(rows), to);
    if (group && !unfolded.includes(group.id)) setUnfolded([...unfolded, group.id]);
    // What leads here shows the row, whatever kind the list was left with.
    if (kind && find(to)?.word !== kind) setKind(undefined);
    if (opened) openRow(to);
    else {
      show(to);
      if (wasListed) wanted.current = undefined;
      if (wasListed) chose.current = wasListed === "look" ? to : undefined;
      // One that ended has no row to take the focus.
      if (narrow || !found) read();
    }
    if (opened && !narrow) requestAnimationFrame(focusPlace);
  }, [id, again]);
  // What the owner answered takes the focus with it, or the bar has put it back in the list already.
  useEffect(() => {
    if (!turning) return;
    const frame = requestAnimationFrame(() => {
      const on = document.activeElement;
      // A row in a fold that has closed over it loses the focus next.
      const lost = !on?.checkVisibility() || on === document.body;
      if (lost || (turning.taken && on?.matches(".inbox-row"))) focusPlace();
    });
    return () => cancelAnimationFrame(frame);
  }, [turning]);
  /** What the pane has drawn. Its bar is there a moment before the rest, and the title with that. */
  const drawn = useRef<string>(undefined);
  const late = useRef<"answer" | "refuse">(undefined);
  useEffect(() => {
    if (late.current && drawn.current === key) reach(late.current);
  });
  // A row or a button that goes takes focus with it, without a blur: put it where the owner is.
  useEffect(() => {
    if (!within.current || reading.current || (showsPane && drawn.current !== key)) return;
    if (!document.activeElement || document.activeElement === document.body) focusPlace();
  });

  /** It was answered, so it leaves the list and the next one opens. */
  function finish(one: string) {
    forget(noteOf(one));
    forget(`denying:${one}`);
    setGone((had) => new Set(had).add(one));
    leave(one);
  }
  const act = async (job: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await job();
    } finally {
      setBusy(false);
    }
  };
  const write = useWrite(projects, update);
  const heldBack = useHeldBack();
  async function work(one: string, p: Project, action: WorkInput, done: string) {
    const once = async (anyway: boolean) => {
      const sent = await write(p, action, undefined, anyway);
      if (sent.ok) {
        const line = "id" in action && action.id ? lineOf(sent.project, action.id) : undefined;
        const about = line ?? { id: p.id, projectId: p.id };
        tell({ ...about, text: done, ...givenBy(sent.project, sent.requestId) });
        finish(one);
        // Where it's held, the bar says why, and what they press there goes on from here.
      } else say(sent.held ? "" : sent.text);
      return sent;
    };
    const sent = await once(false);
    if (!sent.ok && sent.held) void heldBack(p, action, sent.held, once);
    return sent.ok;
  }
  const settleCall = (
    one: string,
    request: Extract<InboxRequest, { id: string }>,
    chooses = false,
  ) =>
    act(async () => {
      // It is the last thing they answer, and it has no Undo, so none stands there for one before it.
      answers.pass();
      if (request.type === "approve")
        say(
          chooses
            ? "Choose it in the window that has just opened."
            : "Answer in the window that Hub has just opened.",
        );
      const result = await inbox.send(request);
      say(result?.outcome ? (chooses ? saidChosen : said)[result.outcome] : unreached);
      if (result?.outcome && result.outcome !== "cancelled") finish(one);
    });
  const settleWork = (one: string, p: Project, action: WorkInput, done: string) =>
    act(async () => void (await work(one, p, action, done)));
  const snooze = (one: string, p: Project) => {
    const today = localDay(new Date());
    const from =
      p.revisitDate && p.revisitDate > today ? new Date(`${p.revisitDate}T12:00:00`) : new Date();
    const words = `${quoted(p.title)} is snoozed for 7 days.`;
    void settleWork(one, p, { type: "snooze", date: localDay(from, 7) }, words);
  };

  /**
   * Sends what the owner does with one entry, and says what came of it. `back` puts it in the list
   * again.
   */
  async function sendOn(
    project: Project,
    item: string,
    write: (sends: Sends) => ReturnType<typeof settle>,
    { back = false } = {},
  ): Promise<EntryAnswered | undefined> {
    const entry = triageId(project, item);
    if (desk.state().under.has(entry)) return undefined;
    desk.onWay([entry], true);
    const { sent, after } = await write(sends(project));
    if (sent.ok && !back) {
      desk.settled.add(entry);
      desk.done(entry);
      leave(entry);
    } else if (sent.ok || !back) desk.settled.delete(entry);
    desk.onWay([entry], false);
    // The pane says it while it is there. Else the line has to name what it was about.
    if (sent.ok) tell({ ...lineOf(sent.project, item), ...after });
    else if (back || (desk.watched && shows.current === entry)) say(after.text);
    else answers.tell(unsaved(sent.project, item, sent.text));
    return sent;
  }
  /**
   * Answers all that is ticked. What was refused, and what Apply suggestions skips, stays ticked,
   * but for what has changed: that is read again before it is ticked again.
   */
  async function answerAll(ticked: EntryRow[], what: Many) {
    const ids = manyCalls(ticked, what).map(({ row }) => row.id);
    if (running || !ids.length) return;
    let done = 0;
    const id = manyId;
    const projectId = ticked[0]?.project.id ?? "";
    const step = () => {
      desk.run({ done, of: ids.length });
      const text = `Saving ${Math.min(done + 1, ids.length)} of ${ids.length}…`;
      tell({ id, projectId, text, busy: true });
    };
    step();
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
          step();
        },
        desk.notes,
      );
      const given = saved.flatMap(({ row, event }) =>
        event === undefined ? [] : [{ projectId: row.project.id, event }],
      );
      tell({ id, projectId, text, ...(given.length ? { given } : {}) });
      if (refused && !desk.watched) answers.tell(unsaved(refused.project, refused.item, text));
    } finally {
      desk.run(undefined);
    }
  }
  // One of several that were answered together was open.
  const settled = !!here && !found && !running && desk.settled.has(here);
  useLayoutEffect(() => {
    if (settled) leave(here);
  }, [settled, here]);
  // What the owner took back waits for them again, so that opens, where they can answer it another way.
  const cameBack = useRef(answers.back);
  const ticksBack = useRef<readonly string[]>([]);
  useLayoutEffect(() => {
    if (answers.back && cameBack.current !== answers.back) {
      cameBack.current = answers.back;
      const { rows: ids, ticks: had } = answers.back;
      reopens.current = mayReopen() ? ids : [];
      ticksBack.current = had ?? [];
      for (const one of ids) desk.settled.delete(one);
      setGone((had) => (ids.some((one) => had.has(one)) ? new Set() : had));
    }
    // What was answered together was ticked, and is again.
    const ticked = groupsIn(view)
      .flatMap((group) => group.entries)
      .filter((entry) => ticksBack.current.includes(entry.id));
    if (ticked.length) {
      ticksBack.current = ticksBack.current.filter((one) => !ticked.some(({ id }) => id === one));
      desk.tick(ticked, true);
    }
    const next = reopens.current.find((one) => find(one));
    // With a picture open the owner looks at that, so then it is only in the list.
    if (!next || document.querySelector("dialog[open]")) return;
    reopens.current = [];
    if (!mayReopen()) return;
    held.current = undefined;
    show(unfoldedAt(next));
    setUp(true);
    turn({ taken: true });
  }, [answers.back, every]);

  const asked = useAsked(every, discussions);
  const stands = { standard: { review: standard, now }, there };
  const rowOf = useMemo(() => new Map(every.map((r) => [r.id, r])), [every]);
  const notes = (one: string) => {
    if (under.has(one)) return "Saving…";
    const own = rowOf.get(one);
    const question = own && asked(own);
    if (question) return askedWords(question, now);
    if (own?.opens.pane === "verify") {
      const { project, item, check } = own.opens.row;
      const [request, ...more] = check?.requests ?? [];
      if (!item || !request || more.length || check?.requirements.length) return undefined;
      return cameWhy(project, item, request, stands)?.note;
    }
    if (own?.opens.pane === "review") {
      const { row } = own.opens;
      const { item, waits } = row;
      if (item && waits)
        return ownersWhy({ ...row, item, waits, reviewer: "" }, stands.standard).note;
    }
    if (own?.opens.pane === "agents") {
      const { project, item, request, reviewer } = own.opens.row;
      const { why, waits } = own.opens;
      if (waits) return ownersWhy({ ...own.opens.row, waits }, stands.standard).note;
      if (!request || !forCoordinator(request)) return reviewerNote(reviewer);
      return waitLine(project, item, why, stands.standard);
    }
    const entry =
      own?.opens.pane === "entry"
        ? own.opens.row
        : groupsIn(view)
            .flatMap((g) => g.entries)
            .find((e) => e.id === one);
    if (!entry) return undefined;
    const tick = tickOf(ticks, entry);
    // Ticked, or given a reason, for what it said before.
    if (tick === "changed" || (!tick && notedBefore(desk.notes.get(one), entry)))
      return readAgainWords;
    return {
      owner: undefined,
      coordinator: "Waiting for your coordinator",
      nobody: "Not decided yet",
    }[entry.waits];
  };

  /**
   * `a` goes to the answer and `d` opens the form of a no, or goes to it where there is none. One
   * key never answers.
   */
  function reach(what: "answer" | "refuse") {
    setMine(here);
    // Pressed as it opens, so the answer isn't there yet.
    late.current = drawn.current === key ? undefined : what;
    if (late.current) return;
    const detail = box.current?.querySelector<HTMLElement>(".inbox-detail");
    const button = detail?.querySelector<HTMLElement>(`[data-${what}]`);
    if (button) reading.current = false;
    if (what === "answer" || button?.dataset.refuse === "focus") button?.focus();
    else if (button) button.click();
    // Its form is open already.
    else detail?.querySelector<HTMLElement>('.ip-foot textarea,[data-place="note"]')?.focus();
  }
  function move(from: HTMLElement, by: number) {
    const buttons = [...(box.current?.querySelectorAll<HTMLElement>(".inbox-row") ?? [])].filter(
      (one) => one.checkVisibility(),
    );
    // Focus opens the row.
    buttons[buttons.indexOf(from) + by]?.focus();
  }
  function rowKeys(event: KeyboardEvent<HTMLButtonElement>, one: string) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const { key } = event;
    const group = groupsIn(view).find((g) => g.id === one);
    if (key === "j" || key === "ArrowDown") move(event.currentTarget, 1);
    else if (key === "k" || key === "ArrowUp") move(event.currentTarget, -1);
    // On a group the pane shows something else, so only Enter does anything there.
    else if (group) return;
    else if (key === "a" || key === "d") reach(key === "a" ? "answer" : "refuse");
    else if (key === "x") {
      const entry = inGroup(view, one)?.entries.find((e) => e.id === one);
      if (!entry) return;
      if (!event.repeat && !running) desk.tick([entry], tickOf(ticks, entry) !== "on");
    } else if (key === "e") {
      const opens = find(one)?.opens;
      if (opens?.pane !== "revisit") return;
      snooze(one, opens.row.project);
    } else if (key === "Enter") {
      openRow(one);
      read();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
  /**
   * The same keys where the pane has the focus, but for those that something there needs. Undo has
   * it after an answer, in a bar outside this page, so they work from there as well.
   */
  function paneKeys(event: KeyboardEvent<HTMLElement> | globalThis.KeyboardEvent) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const { key, target } = event;
    if (!(target instanceof HTMLElement)) return;
    const bar = !!target.closest(".answers");
    if (!bar && !target.closest(".ip-right")) return;
    // On a narrow page an issue covers this one, and nobody would see what a key did here.
    if (bar && box.current?.closest("[inert]")) return;
    if (key === "Escape" && narrow && !bar) back();
    else if (target.closest(typing)) return;
    else if (key === "j" || key === "k") {
      if (!step(key === "j" ? 1 : -1)) return;
      if (narrow) read();
      else
        requestAnimationFrame(() => {
          if (bar || document.activeElement === right.current) focusPlace();
        });
    } else if (key === "a" || key === "d") reach(key === "a" ? "answer" : "refuse");
    else return;
    event.preventDefault();
  }
  const barKeys = useRef(paneKeys);
  barKeys.current = paneKeys;
  useEffect(() => {
    const heard = (event: globalThis.KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest(".answers"))
        barKeys.current(event);
    };
    document.addEventListener("keydown", heard);
    return () => document.removeEventListener("keydown", heard);
  }, []);
  // The row that is open stays in sight, however it came to be. An agent's write moves nothing.
  useEffect(() => {
    const row = box.current?.querySelector<HTMLElement>('.ip-rows [aria-current="true"]');
    const rows = row?.closest<HTMLElement>(".ip-rows");
    if (!row || !rows) return;
    const [one, all] = [row.getBoundingClientRect(), rows.getBoundingClientRect()];
    if (one.top < all.top) rows.scrollTop -= all.top - one.top + 8;
    else if (one.bottom > all.bottom) rows.scrollTop += one.bottom - all.bottom + 8;
  }, [here, narrow, up]);

  const outside = view.outside.projects + view.outside.kind;
  const showRest = () => {
    turned.current = true;
    setKind(undefined);
    if (view.outside.projects) showAll();
  };
  const leftOut = leftOutWords(
    chosenOnly(
      rows.filter((r) => !r.look),
      choice,
      (r) => r.projectId,
      (r) => amount([r]),
    ).left,
  );
  const words = inboxWords.filter((word) => word === kind || rows.some((r) => r.word === word));
  const listed = !narrow || !up || !row;
  const list = listed && (
    <InboxList
      crumbs={crumbs}
      view={view}
      all={all}
      words={words}
      kind={kind}
      setKind={setKind}
      order={order}
      setOrder={setOrder}
      now={now}
      current={narrow ? undefined : here}
      first={narrow ? undefined : id && here}
      open={openRow}
      reach={(one) => {
        // On the row that shows already the focus can be Hub's, or the window's as it comes back.
        if (!narrow && one !== here) show(one);
      }}
      keys={rowKeys}
      notes={notes}
      unfolded={unfolded}
      unfold={(group: GroupRow) => {
        if (unfolded.includes(group.id)) {
          setUnfolded(unfolded.filter((one) => one !== group.id));
          return;
        }
        setUnfolded([...unfolded, group.id]);
        const [entry] = group.entries;
        if (!narrow && entry && !group.entries.some((e) => e.id === here)) show(entry.id);
      }}
      many={(group) => {
        const ticked = group.entries.filter((e) => tickOf(ticks, e) === "on");
        return (
          <ManyBar
            rows={group.entries}
            ticked={ticked}
            tickAll={(on) => desk.tick(group.entries, on)}
            running={running}
            answer={(what) => void answerAll(ticked, what)}
          />
        );
      }}
      tick={(entry) => (
        <label className="inbox-tick">
          <input
            type="checkbox"
            aria-label={`Select ${entry.title}`}
            checked={tickOf(ticks, entry) === "on"}
            disabled={!!running}
            onChange={(e) => desk.tick([entry], e.target.checked)}
          />
        </label>
      )}
      looking={openId && !narrow ? [...looking, part] : looking}
      look={(one, on) =>
        setLooking([...looking.filter((other) => other !== one), ...(on ? [one] : [])])
      }
      above={
        <EndedSessions
          projects={choice.size ? projects.filter((p) => choice.has(p.id)) : projects}
          needs={needs}
          now={now}
          open={openWorkSessions}
        />
      }
      rest={
        (view.groups.length > 0 || narrow) && (
          <>
            {leftOut && view.count > 0 && <LeftOutLine words={leftOut} all={showAll} />}
            {view.outside.kind > 0 && view.count > 0 && (
              <p className="left-out">
                {view.outside.kind} more of another kind{" "}
                <button
                  type="button"
                  className="text-link"
                  aria-label="Show all kinds"
                  onClick={() => setKind(undefined)}
                >
                  Show all
                </button>
              </p>
            )}
          </>
        )
      }
    />
  );

  /** The line above the title, also of a row that ended before this page had it. */
  const about = row ?? (here ? aboutRecord(projects, here) : undefined);
  const titleIn = (id: string) => projects.find((p) => p.id === id)?.title;
  const project = projects.find((p) => p.id === about?.projectId);
  const ended = !!here && !stays && !under.has(here) && !settled;
  /** Work that was theirs to go on with, or to wake an agent for, and isn't: the top of its page says so. */
  const taken =
    ended && ["handoff", "wake"].includes(row?.opens.pane ?? "") && row?.itemId !== undefined;
  /** The row that ended and that the owner has asked about, so its pane says what became of it. */
  const [lookedAt, lookAt] = useState<string>();
  /**
   * What the owner reads stays when an agent takes it back, sends another or settles it (B141):
   * the line by the buttons says so, and they do nothing then. What the owner answered themselves
   * needs no such line.
   */
  function stopped(): Stop | undefined {
    if (!ended || !row || taken || lookedAt === here) return undefined;
    // With its project out of Hub nothing in it can be answered, only read (PH-172).
    if (row.projectId && !project) return undefined;
    const record = recordOf(projects, here);
    if (!record) {
      const { opens } = row;
      const item = row.itemId && project && workspace(project).items.get(row.itemId);
      if (item && workRow(row) && "row" in opens && "project" in opens.row) {
        const { text, by, next } = stoppedWork(project, item, opens.row.project.revision);
        const request = next?.slice(project.id.length + 1);
        return {
          text: <Named text={text} name={by} />,
          ...(by && { said: text }),
          ...(next &&
            request && {
              next,
              show: () => {
                openedAsNew(project.id, request);
                answers.open(project.id, { request, label: "Show it" });
              },
            }),
        };
      }
      const topic = opens.pane === "discuss" ? opens.waiting.discussion : "";
      const at = typedText(replyIn(topic)) && topics.rows.find(({ id }) => id === topic);
      return {
        text: goneWords(row),
        ...(at && {
          show: () => answers.open(at.project.id, placeOf(at.d, at.on?.spot.item)),
          label: "Open draft",
        }),
      };
    }
    if (record.item) {
      const said = decidedWords(record.project, record.item.id);
      return said?.by
        ? {
            text: <Named text={said.words} name={said.by} />,
            said: said.words,
            show: () => lookAt(here),
          }
        : undefined;
    }
    const { project: p, request: r } = record;
    if (!byAgents(r) || answered(row)) return undefined;
    const whole = checked?.requirements.length ? checked : undefined;
    const { text, next } = stoppedBy(p, r, whole, now);
    const note = keptOf(answers, p, r, whole, next);
    return {
      text: <Said text={`${text}${note.kept && note.along ? " Your note is kept." : ""}`} />,
      said: text,
      ...(next && {
        next: requestRowId(p, next),
        show: () => {
          openedAsNew(p.id, next);
          answers.open(p.id, { request: next, label: "Show it" });
        },
      }),
    };
  }
  const stop = stopped();
  const over = ended && !stop;
  /** What became of it, for whoever no longer has its page to read that on (B211). */
  function became(): string | undefined {
    if (!row || !project) return undefined;
    const key = row.key ?? itemKeys(project).get(row.itemId ?? "");
    const name = key ?? quoted(row.title);
    const item = row.itemId && workspace(project).items.get(row.itemId);
    if (item && (taken || rests)) {
      const { says, tone } = issueStands(project, item, stands);
      const nothing = /, so there's nothing for you to do\.$/;
      return tone === "you" ? undefined : aloneWords(says.text.replace(nothing, "."), name);
    }
    if (found?.unsorted) return `A coordinator will look at ${name} first.`;
    const said = stop?.said && aloneWords(stop.said, name);
    // An agent has it to review now, the same work or what was sent in its place.
    const next = found ?? every.find(({ id }) => id === stop?.next);
    if (!next?.look || next.opens.pane !== "agents") return said;
    const { waits, row: review } = next.opens;
    const goes = waits
      ? ownersWhy({ ...review, waits }, stands.standard).says.text
      : `${review.reviewer || "an agent"} will review it.`;
    if (!said) return capital(goes.replace(/\bit\b/i, name));
    return said.includes("will review") ? said : `${said} ${capital(goes)}`;
  }
  /** The issue that what is open is about, which then has the sheet it has everywhere (B181). */
  const sheetIs =
    // The row can be a whole requirement by now, while they are on one piece of it (B62).
    (checked?.requirements.length === 0 ? checked.requests[0]?.on : undefined) ?? about?.itemId;
  const sheetOf = project && sheetIs ? issueOf(project, row, sheetIs, checked) : undefined;
  /**
   * Nothing waits, so nothing stands beside the empty list (B211): not what ended while it was
   * open or while the owner was on another page, nor what an agent decides on or reviews now. It
   * stays while something of theirs shows in it that isn't sent or the cursor is in one of its
   * fields, and so does what they opened themselves when it didn't wait. What they answer goes by
   * itself.
   */
  const idle = !all;
  const ofRecord = here ? recordOf(projects, here) : undefined;
  const asks = ofRecord?.request ?? (row && requestOf(row));
  const unsent =
    !!here &&
    hasUnsent({
      ...{ answers, topics, here, row, project, sheet: sheetOf },
      check: checked ?? (asks && alone(asks)),
      drawn: !over && !taken,
    });
  const types =
    !!right.current?.contains(document.activeElement) && !!document.activeElement?.matches(typing);
  const goes =
    idle &&
    !!here &&
    waited.current === here &&
    (ended || !!rests || !!found?.look || !!found?.unsorted) &&
    ![wanted.current, lookedAt].includes(here) &&
    !(away || busy || running || gone.has(here)) &&
    !(unsent || types);
  useLayoutEffect(() => {
    if (!goes) return;
    const words = became();
    if (words) {
      say(words);
      saidOf.current = { words, id: here, item: row?.itemId };
    }
    // Its title is no place for the focus any more. What had it goes with the page.
    reading.current = false;
    waited.current = undefined;
    show(undefined, "agent");
    setUp(false);
    turn({ taken: false });
  }, [goes]);
  useEffect(() => {
    const listed = waited.current === here ? "waits" : "look";
    // What they opened to see what became of it is seen by the time they come back.
    const seen = idle && ended && [wanted.current, lookedAt].includes(here) && !unsent;
    keep(
      (narrow && !up) || lapsed || seen ? undefined : here,
      row && ![wanted.current, lookedAt].includes(here) ? listed : undefined,
    );
  });
  const showsPane = here && (row || ended) && (!narrow || up);
  const key = `${here}:${pane?.turn ?? 0}:${over}`;
  /** The same number as at the top of the list, since each entry of a group counts. */
  const among = line.filter((one) => one.part === part);
  const nth = among.findIndex((one) => one.id === here) + 1;

  /** Approves work in review that has no request for the owner, or sends it back. */
  function settles(p: Project, item: Item, key: string | undefined): Settles {
    const what = key ?? quoted(item.title);
    const one = here ?? "";
    const { id } = item;
    return {
      busy,
      // Only the stage moves, so nothing of the item has to be resent (B73).
      close: () => void settleWork(one, p, { type: "close", id }, `You approved ${what}.`),
      // Back to Doing with the reason, for its worker to claim (B73).
      back: (why) => {
        const note = `${changesRequested} ${why}`;
        void settleWork(one, p, { type: "return", id, note }, `You sent ${what} back.`);
      },
    };
  }
  const sheetFor = showsPane ? sheetOf : undefined;
  const [wide] = useKept(wideInbox, false);

  function body(): ReactNode {
    if (!here) return null;
    if (over || !row)
      return <Gone {...{ here, row, projects, topics, now, idle }} check={checked} />;
    const { opens } = row;
    const ask = { asked: asked(row), now, openDiscussion };
    switch (opens.pane) {
      case "decide":
      case "plan": {
        const { request, item, project: p } = opens.row;
        // The newest copy of what the pane was opened on: it says when it has been settled since.
        const r = request && (requests(p).get(request.id) ?? request);
        if (!r || !item) return null;
        const Open = opens.pane === "plan" ? PlanOpen : DecideOpen;
        return <Open project={p} request={r} item={item} {...ask} />;
      }
      case "verify":
      case "spot": {
        const { project: p } = opens.row;
        const check = pane?.check ?? checkOf(row);
        if (check?.requirements.length)
          return (
            <WholeCheck
              project={p}
              check={check}
              was={pane?.was}
              looked={(check) => {
                const had = held.current;
                if (had && had.id === here)
                  held.current = { ...had, check, read: readOf(p, check) };
              }}
              done={() => {}}
            />
          );
        const picked = check?.requests[0] ?? opens.row.request;
        const r = picked && (requests(p).get(picked.id) ?? picked);
        const item = r && workspace(p).items.get(r.on);
        return item ? <VerifyOpen project={p} request={r} item={item} now={now} /> : null;
      }
      case "agents":
        return (
          <AgentsOpen
            row={opens.row}
            why={opens.why}
            waits={opens.waits}
            now={now}
            open={() => open(opens.row.project, opens.row.item.id)}
            settle={sheetFor && settles(opens.row.project, opens.row.item, opens.row.key)}
            ended={ended}
          />
        );
      case "entry": {
        const { project: p, item } = opens.row;
        return (
          <EntryPane
            project={p}
            row={opens.row}
            now={now}
            note={desk.notes.get(here)}
            keep={(note) => desk.note(here, note)}
            under={under.has(here)}
            answer={(call, still) =>
              sendOn(p, item.id, (to) => settle(to, p, item.id, call, still))
            }
            ended={!!stop}
          />
        );
      }
      case "proposal": {
        const { project: p, view } = opens.row;
        return (
          <ProposalOpen
            row={opens.row}
            now={now}
            sends={sends(p)}
            edit={() =>
              openRequirement(
                p,
                view.record.id,
                view.record.state === "proposed" ? {} : { change: true },
              )
            }
            done={(told) => {
              tell(told);
              finish(here);
            }}
          />
        );
      }
      case "approve": {
        const { request } = opens;
        return (
          <ApproveOpen
            request={request}
            now={now}
            busy={busy}
            approve={() =>
              void settleCall(here, { type: "approve", id: request.id }, request.choose)
            }
            deny={(comment) =>
              void settleCall(here, {
                type: "deny",
                id: request.id,
                ...(comment ? { comment } : {}),
              })
            }
          />
        );
      }
      case "session":
        return <SessionOpen row={opens.row} openSessions={openSessions} />;
      case "discuss": {
        const { projectId, discussion, message } = opens.waiting;
        return (
          <MessageOpen
            waiting={opens.waiting}
            topics={topics}
            now={now}
            open={() => openDiscussion(projectId, discussion, message)}
            stays={(text) => {
              say(text);
              // The button they pressed is off now, and the keys need a place to start from.
              if (shows.current === here) read();
            }}
            done={(text) => {
              say(text);
              finish(here);
            }}
          />
        );
      }
      case "rules":
        return opens.one ? (
          <SuggestionOpen
            one={opens.one}
            state={opens.state}
            project={row.projectId ? (row.project ?? undefined) : undefined}
            only={opens.one.only === undefined ? undefined : titleIn(opens.one.only)}
            confirm={() => openRules(confirmRow)}
            send={rules.send}
            edit={(one, read) => {
              editSuggestion(one, opens.state, read);
              openRules(suggestionRow(one.id));
            }}
            done={() => {
              desk.say(undefined);
              finish(here);
            }}
          />
        ) : (
          <ConfirmInInbox state={opens.state} nameOf={titleIn} read={() => openRules(confirmRow)} />
        );
      case "review": {
        const { project: p, item, key: name } = opens.row;
        if (!item) return null;
        return <ReviewOpen row={opens.row} {...settles(p, item, name)} />;
      }
      case "handoff":
        return (
          <HandoffOpen row={opens.row} open={() => open(opens.row.project, opens.row.item?.id)} />
        );
      case "revisit":
        return (
          <RevisitOpen
            project={opens.row.project}
            busy={busy}
            snooze={() => snooze(here, opens.row.project)}
            open={() => open(opens.row.project)}
          />
        );
      case "ideas":
        return <OldIdeas ideas={opens.ideas} now={now} look={look} />;
      // Its entries open, each on its own, and the page of an issue says what it waits for.
      case "wake":
      case "group":
        return null;
    }
  }
  const stops = row && !ended ? stopWords(row) : undefined;
  const holds = project && stops?.text ? row?.holds : undefined;
  const is = row && !over ? whatItIs(row.opens, stands, pane?.check) : undefined;
  const ofRequest = over ? undefined : ofRecord;
  const steps = {
    place: nth > 0 ? `${nth} of ${among.length}` : "",
    prev: near(-1) ? () => step(-1) : undefined,
    next: near(1) ? () => step(1) : undefined,
  };
  const isDrawn = () => {
    drawn.current = key;
    setTurn((n) => n + 1);
  };
  /** What the sheet has of it, which says by itself what became of a new bug or an idea. */
  function sheetBody() {
    // What they typed for it is on the page as their note.
    if (taken || (over && !ofRecord?.request)) return undefined;
    return (
      <>
        {ofRequest?.request && (
          <NewLine project={ofRequest.project} id={ofRequest.request.id} now={now} />
        )}
        {body()}
        {(stop || idle) && ofRequest?.request && (
          <KeptNote {...ofRequest} request={ofRequest.request} check={checked} idle={idle} />
        )}
        {stop && ofRequest?.request && <Unasked request={ofRequest.request} />}
      </>
    );
  }
  const empty = (
    <Empty
      outside={outside}
      showAll={showRest}
      openAgents={openAgents}
      newProject={projects.length ? undefined : newProject}
      removed={removed}
    />
  );
  return (
    <section
      className="page ip"
      aria-label="Inbox"
      data-pane={showsPane ? "" : undefined}
      data-wide={(wide && !!sheetFor) || undefined}
      ref={box}
      onFocus={() => {
        within.current = true;
      }}
      onBlur={() => {
        within.current = false;
      }}
      onKeyDown={paneKeys}
      // What stayed only for the cursor, or for what they just took out, can go now (B211).
      onClick={() => {
        if (idle) setTurn((n) => n + 1);
      }}
    >
      {list || <h1 className="sr-only">Inbox</h1>}
      {list && !narrow && <Divider side="list" label="Width of the list" />}
      {(!narrow || showsPane) && (
        <div
          className="ip-right"
          tabIndex={-1}
          ref={right}
          // They went on with it, so it stays.
          onPointerDownCapture={() => {
            cameUp.current = false;
          }}
          onInputCapture={() => {
            cameUp.current = false;
          }}
        >
          {showsPane ? (
            <OwnerOpened.Provider value={mine === here}>
              {sheetFor && project ? (
                <InboxSheet
                  key={key}
                  project={project}
                  item={sheetFor}
                  row={over || taken ? undefined : row && rowsOf([row], sheetFor.id)[0]}
                  ended={ended}
                  idle={idle}
                  every={every}
                  here={here}
                  put={update}
                  open={(item, edit) => open(project, item, edit)}
                  openTopic={(topic, message) => openDiscussion(project.id, topic, message)}
                  wrote={(text, waits) => {
                    say(text);
                    if (!waits) finish(here);
                  }}
                  now={now}
                  stop={stop}
                  holds={
                    holds && (
                      <HoldsUp project={project} ids={holds} open={(id) => open(project, id)} />
                    )
                  }
                  head={
                    <>
                      {narrow && <BackToList back={back} />}
                      <p>
                        <KindMark project={project} item={sheetFor} />
                        <b className="key">{keyOf(project, sheetFor.id)}</b>
                        <span>
                          <bdi>{project.title}</bdi>
                          <Since at={about?.since} now={now} />
                        </span>
                      </p>
                    </>
                  }
                  tail={<Steps {...steps} />}
                  topics={topics}
                  openRow={({ id }) => openRow(id)}
                  drawn={isDrawn}
                >
                  {over || row?.opens.pane !== "discuss" ? sheetBody() : undefined}
                </InboxSheet>
              ) : (
                <Pane
                  key={key}
                  nav={here}
                  stops={stops}
                  holds={
                    project &&
                    holds && (
                      <HoldsUp project={project} ids={holds} open={(id) => open(project, id)} />
                    )
                  }
                  stop={stop}
                  drawn={isDrawn}
                  head={
                    <Head
                      row={about}
                      project={project}
                      now={now}
                      back={narrow ? back : undefined}
                      {...steps}
                      open={(p, target) =>
                        "requirement" in target
                          ? openRequirement(p, target.requirement)
                          : open(p, target.item)
                      }
                    />
                  }
                >
                  {is && <WhatItIs is={is} id={whatId} />}
                  {ofRequest?.request && (
                    <NewLine project={ofRequest.project} id={ofRequest.request.id} now={now} />
                  )}
                  {body()}
                  {stop && ofRequest?.request && (
                    <>
                      <KeptNote
                        project={ofRequest.project}
                        request={ofRequest.request}
                        check={checked}
                        idle={idle}
                      />
                      <Unasked request={ofRequest.request} />
                    </>
                  )}
                  {/* A message has its text in it. */}
                  {stop && !ofRecord && row?.opens.pane !== "discuss" && (
                    <Noted names={noteNames(here, row)} />
                  )}
                </Pane>
              )}
            </OwnerOpened.Provider>
          ) : (
            !narrow && empty
          )}
        </div>
      )}
      {narrow && !showsPane && !view.count && empty}
      <div className="ip-after">
        {listed && (
          <TalkLines
            projects={choice.size ? projects.filter((p) => choice.has(p.id)) : projects}
            topics={topics}
            rows={every}
            shows={sheetFor?.id}
            edit={(p, item) => open(p, item, true)}
          />
        )}
        {inbox.error && (
          <p role="alert">
            Hub couldn't load what agents want your permission for. They stay open until they
            expire, so try again in a moment.
          </p>
        )}
        <AfterLine after={told} />
      </div>
    </section>
  );
}

/** Nothing waits, or nothing with these filters. */
function Empty({
  outside,
  showAll,
  openAgents,
  newProject,
  removed,
}: {
  outside: number;
  showAll: () => void;
  openAgents: () => void;
  /** Only while there are no projects. */
  newProject: (() => void) | undefined;
  /** Only while there are removed ones, which the owner can put back. */
  removed: (() => void) | undefined;
}) {
  if (newProject && !outside)
    return (
      // The desktop smoke test waits for this marker on a new, empty catalog.
      <div className="ip-empty" data-empty="local">
        <h2>{removed ? "You have no projects in Hub" : "No projects yet"}</h2>
        <p>
          {removed
            ? "Start one, or restore a removed one."
            : "A title is all a project needs. What your agents ask you will show up here."}
        </p>
        <div className="actions">
          <button type="button" className="primary" onClick={newProject}>
            New project
          </button>
          {removed && (
            <button type="button" onClick={removed}>
              Removed projects
            </button>
          )}
        </div>
      </div>
    );
  return (
    <div className="ip-empty">
      <CircleCheck size={56} strokeWidth={1.6} aria-hidden="true" />
      <h2>{outside ? "Nothing here with these filters" : "You've answered everything"}</h2>
      <p>
        {outside
          ? `${outside} ${outside === 1 ? "other is" : "others are"} waiting for you.`
          : "No agent is waiting for you."}
      </p>
      <div className="actions">
        {outside > 0 && (
          <button type="button" className="primary" onClick={showAll}>
            Show all
          </button>
        )}
        <button type="button" className="soft" onClick={openAgents}>
          Open Agents
        </button>
      </div>
    </div>
  );
}

/** What is open: it scrolls by itself, over the bar with its answer. */
function Pane({
  nav,
  head,
  stops,
  holds,
  stop,
  drawn,
  children,
}: {
  nav: string;
  head: ReactNode;
  stops: { text: string; wait: boolean } | undefined;
  /** The issues that wait for it, in place of the words that some do. */
  holds: ReactNode;
  /** Why its buttons do nothing now. */
  stop: Stop | undefined;
  /** Its content is there, so its title can take the focus. */
  drawn: () => void;
  children: ReactNode;
}) {
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const [more, setMore] = useState<HTMLElement | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  useInSight(scroll);
  useKeepsPlace(scroll, nav);
  useFoot(scroll, "inbox");
  const slots = useMemo(() => (bar && more ? { bar, more } : undefined), [bar, more]);
  useEffect(() => {
    if (slots) drawn();
  }, [slots]);
  return (
    <aside className="inbox-detail" aria-label="Details" data-nav={nav} data-stops>
      <div className="ip-scroll" ref={scroll}>
        <div className="ip-body">
          {head}
          {slots && <Slots.Provider value={slots}>{children}</Slots.Provider>}
          <details className="ip-more">
            <summary>More about this</summary>
            <div ref={setMore} />
          </details>
        </div>
      </div>
      <div className="ip-foot">
        <div>
          <StopLine stop={stop} />
          <div className="ip-bar" ref={setBar} />
          {stops?.text && (
            <div className="ip-stops" data-tone={stops.wait ? "wait" : undefined}>
              {holds || <bdi>{stops.text}</bdi>}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

type Target = { item: string } | { requirement: string };
type About = Omit<Partial<InboxRow>, "projectId"> & { projectId: string | null };
/** Which one it is, whose, and the way to the one before and after it. */
function Head({
  row,
  project,
  now,
  back,
  place,
  prev,
  next,
  open,
}: {
  row: About | undefined;
  project: Project | undefined;
  now: number;
  back: (() => void) | undefined;
  place: string;
  prev: (() => void) | undefined;
  next: (() => void) | undefined;
  open: (p: Project, target: Target) => void;
}) {
  const { opens, itemId, key } = row ?? {};
  const links: { label: string; to: Target }[] = [];
  if (project && opens?.pane === "verify" && opens.row.check?.requirements.length)
    for (const view of opens.row.check.requirements)
      links.push({ label: requirementKey(project, view), to: { requirement: view.record.id } });
  else if (project && opens?.pane === "proposal")
    links.push({ label: key ?? "Open", to: { requirement: opens.row.view.record.id } });
  else if (itemId) links.push({ label: key ?? "Open", to: { item: itemId } });
  return (
    <div className="ip-head">
      {back && <BackToList back={back} />}
      <p>
        {project &&
          links.map(({ label, to }) => (
            <button key={label} type="button" className="ip-key" onClick={() => open(project, to)}>
              {label}
            </button>
          ))}
        <span>
          <bdi>{row?.project ?? "No project"}</bdi>
          <Since at={row?.since} now={now} />
        </span>
      </p>
      <Steps {...{ place, prev, next }} />
    </div>
  );
}

const BackToList = ({ back }: { back: () => void }) => (
  <button type="button" className="soft ip-back" data-initial-focus onClick={back}>
    <ArrowLeft size={16} aria-hidden="true" /> Back to list
  </button>
);
/** Since when it waits. */
const Since = ({ at, now }: { at: number | null | undefined; now: number }) =>
  at != null && <span className="ip-when">, {ago(age(at, now))}</span>;
/** Which of how many it is, and the way to the one before and after it. */
const Steps = ({
  place,
  prev,
  next,
}: {
  place: string;
  prev: (() => void) | undefined;
  next: (() => void) | undefined;
}) => (
  <span className="ip-steps">
    <span className="ip-place">{place}</span>
    <button
      type="button"
      className="soft"
      aria-label="Previous"
      title="Previous (K)"
      disabled={!prev}
      onClick={prev}
    >
      <ArrowUp size={16} aria-hidden="true" />
    </button>
    <button
      type="button"
      className="soft"
      aria-label="Next"
      title="Next (J)"
      disabled={!next}
      onClick={next}
    >
      <ArrowDown size={16} aria-hidden="true" />
    </button>
  </span>
);
/**
 * The issue that a row is about, where the row is about nothing else: whole requirements, a project
 * and an epic have pages of their own.
 */
function issueOf(p: Project, row: InboxRow | undefined, id: string, check: Check | undefined) {
  const item = workspace(p).items.get(id);
  if (!item || hasPage(item) || check?.requirements.length) return undefined;
  return !row || rowsOf([row], id).length ? item : undefined;
}

/** The request, report or idea a row is about, from its ID alone. */
function recordOf(projects: readonly Project[], here: string) {
  for (const project of projects) {
    const before = triageId(project, "");
    const item = here.startsWith(before) && workspace(project).items.get(here.slice(before.length));
    if (item) return { project, item };
    const request: Request | undefined = here.startsWith(`${project.id}:`)
      ? requests(project).get(here.slice(project.id.length + 1))
      : undefined;
    if (request) return { project, request };
  }
  return undefined;
}
/** The row of finished work that is on hold, from the ID that it had before. */
function restsAs(projects: readonly Project[], here: string): InboxRow | undefined {
  for (const project of projects) {
    if (!here.startsWith(`${project.id}:`)) continue;
    // Work that was moved to Review by hand has no request, and its row goes by its own ID.
    const id = here.slice(project.id.length + 1);
    const item = workspace(project).items.get(requests(project).get(id)?.on ?? id);
    const row = item && heldRow(project, item);
    if (row?.id === here) return row;
  }
  return undefined;
}
function aboutRecord(projects: readonly Project[], here: string): About | undefined {
  const record = recordOf(projects, here);
  if (!record) return undefined;
  const { project, item } = record;
  const itemId = item?.id ?? record.request?.on ?? "";
  const key = itemKeys(project).get(itemId);
  return { projectId: project.id, project: project.title, itemId, ...(key ? { key } : {}) };
}
/** Whether an agent ended it, and not the owner in this window or another. */
const byAgents = ({ resolution }: Request) => !!resolution?.by.agent || !resolution;
/** What became of something with no record of its own. */
const goneWords = (row: InboxRow | undefined) =>
  row?.opens.pane === "approve"
    ? "This request is no longer waiting. Its time ran out, or you answered it somewhere else."
    : row?.opens.pane === "session"
      ? "The session continues, so it is no longer waiting for you."
      : row?.opens.pane === "ideas"
        ? "You've been through all of these."
        : "This is no longer waiting for you.";
/** What became of the row that was open, rather than another in its place. */
function Gone({
  here,
  row,
  check,
  projects,
  topics,
  now,
  idle,
}: {
  here: string;
  row: InboxRow | undefined;
  check: Check | undefined;
  projects: Project[];
  topics: Topics;
  now: number;
  /** Nothing waits in the Inbox. */
  idle: boolean;
}) {
  const answers = useAnswerDesk();
  // Their reply to a message is kept with its topic, and is there and on the issue as well (B150).
  const [, from = "", event = ""] = here.split(":");
  const topic = topicWith(topics.talks, from, event.split("@")[1]);
  const names = [...noteNames(here, row), ...(topic ? [replyIn(topic)] : [])];
  const [, drawn] = useState(0);
  const sends = useSendAny(projects, answers.show);
  const record = recordOf(projects, here);
  /** The project left Hub with it (PH-172). */
  const left = !!row?.projectId && !projects.some(({ id }) => id === row.projectId);
  if (record?.item) {
    const { project, item } = record;
    const { triage: desk } = answers;
    const under = desk.state().under.has(here);
    return (
      <>
        <SettledPane
          project={project}
          item={item}
          under={under}
          back={(answer) => {
            desk.onWay([here], true);
            void putBack(sends(project), project, { item: item.id, answer }).then(({ after }) => {
              desk.onWay([here], false);
              desk.say({ text: after.text });
            });
          }}
        />
        {!under && (
          <OwnNote
            text={desk.notes.get(here)?.text ?? ""}
            drop={() => {
              desk.note(here, undefined);
              drawn((n) => n + 1);
            }}
          />
        )}
      </>
    );
  }
  if (record?.request) {
    const { project, request } = record;
    return (
      <>
        <EndedPane {...{ project, request, check, now, idle }} />
        <Unasked request={request} />
      </>
    );
  }
  return (
    <>
      <h2 tabIndex={-1}>{row ? <Said text={row.title} /> : "No longer available"}</h2>
      <p>{left ? "This project isn't in Hub any more." : goneWords(row)}</p>
      <Noted names={names} />
      {left &&
        leftWith(answers, row).map(({ id, text, drop }) => (
          <OwnNote
            key={id}
            text={text}
            drop={() => {
              drop();
              drawn((n) => n + 1);
            }}
          />
        ))}
    </>
  );
}
/** What the owner had typed under one of these names for something that has ended. */
function Noted({ names }: { names: readonly string[] }) {
  const name = useSyncExternalStore(hear, () => names.find(textIn));
  return name && <OwnNote text={textIn(name)} drop={() => forget(name)} />;
}
/** What the owner had begun to ask about a request when that ended. */
function Unasked({ request: { id } }: { request: Request }) {
  const text = useSyncExternalStore(hear, () => textIn(askIn(id)));
  return <OwnNote title="What you wanted to ask" text={text} drop={() => forget(askIn(id))} />;
}
