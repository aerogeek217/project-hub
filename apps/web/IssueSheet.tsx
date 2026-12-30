import {
  Bot,
  Bug,
  Check,
  CircleDashed,
  Info,
  Lightbulb,
  Maximize2,
  Minimize2,
  Pause,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import { waitLimits } from "../../packages/contracts/work";
import { hasNow } from "../../packages/core/assignments";
import { nameOf } from "../../packages/core/checks";
import { changesRequested } from "../../packages/core/control";
import { atTime } from "../../packages/core/dates";
import type { InboxRow } from "../../packages/core/inboxPage";
import { isBug, owner, partsOf, typeName } from "../../packages/core/issuePanel";
import {
  answeredNow,
  besides,
  issueStands,
  lastReport,
  lastReturn,
  type Stands,
  type Tone,
} from "../../packages/core/issueStands";
import { itemKeys } from "../../packages/core/keys";
import { inactiveStatuses } from "../../packages/core/next";
import { drawnAsIdea, pictureId } from "../../packages/core/picture";
import { agentMark } from "../../packages/core/project";
import { statusMoves } from "../../packages/core/statusMoves";
import { talkRows, wroteSince } from "../../packages/core/talkHere";
import { takenIn, waitsInTriage } from "../../packages/core/tiers";
import { awayWords } from "../../packages/core/triagePage";
import { sentBack } from "../../packages/core/work";
import { InSheet, Slots } from "./AnswerForm";
import { useAnswerDesk } from "./Answers";
import { AsksLine } from "./Asks";
import { lastPressed } from "./answerFocus";
import { type Stop, StopLine } from "./asRead";
import { FromCloud } from "./CloudWork";
import { CommitLine } from "./Commits";
import { forget, resultIn, useKept } from "./DiscussionForm";
import { FoldsOf, talkFold, useOpens } from "./Fold";
import { type CameBy, IdeaView } from "./IdeaView";
import { useMoves } from "./IssueMoves";
import { IssueTalk, type TalkAim, type Wrote } from "./IssueTalk";
import { type Asks, Facts, Folds, type IssueProps, isYou, Part, Rows, Troubles } from "./IssueView";
import { LeftNote } from "./LeftNote";
import { Markdown } from "./Markdown";
import { MoreMenu } from "./MoreMenu";
import { AnswersHere, useOwnerAsks } from "./OwnerAsks";
import { BugPictures } from "./Pictures";
import { firstClick } from "./press";
import { PlainText } from "./Requests";
import { OwnCheck, requestOf, useWorkNote } from "./RowOpen";
import { Named, Said } from "./Said";
import { Config, Mark, useNames } from "./Settings";
import { EntryStanding } from "./Triage";
import { LastAnswer, useLastAnswer } from "./Undo";
import { useCovers } from "./useCovers";
import { useFoot } from "./useFoot";
import { useKeepsFocus } from "./useKeepsFocus";
import { useKeepsPlace } from "./useKeepsPlace";
import { useNewSteps } from "./useNewSteps";
import { useNotes } from "./useNotes";
import { useStands } from "./useNow";
import type { Topics } from "./useTopics";
import { InMessages } from "./Waiting";
import { Line } from "./WhatNext";

/**
 * One issue, the same wherever it is open (B181, W30, ADR 0088): where it stands and who has to act
 * in a colored strip with the answers in it, then what was done or is to do, and the conversation
 * with a box that is always there. What is rarely needed is behind Details.
 */

/** From this width on the conversation stands beside the work and not below it. */
const sideFrom = 900;
/**
 * How wide it is, for its styles: `pairs` puts two fields side by side, and `row` the sentence beside
 * the status. A container query for the strip left it blank after an agent's write now and then.
 */
const roomIn = (width: number) =>
  width >= sideFrom ? "side" : width >= 684 ? "row" : width >= 484 ? "pairs" : "small";
const icons: Record<Tone, typeof Bot> = {
  you: UserRound,
  agent: Bot,
  idle: CircleDashed,
  done: Check,
  stuck: TriangleAlert,
};

/** What kind of issue it is, before its key. */
export function KindMark({ project, item }: Pick<IssueProps, "project" | "item">) {
  const { kinds } = useContext(Config);
  const mark = agentMark(project, item);
  if (drawnAsIdea(item))
    return (
      <span className="idea-mark">
        <Lightbulb size={16} aria-hidden="true" /> Idea
      </span>
    );
  if (isBug(item) && !mark)
    return (
      <span className="bug-mark">
        <Bug size={16} aria-hidden="true" /> {typeName(item, kinds)}
      </span>
    );
  return <span>{mark ?? <Mark rows={kinds} id={item.kindId ?? item.kind} />}</span>;
}
export const keyOf = (p: Project, id: string) => itemKeys(p).get(id) ?? id.slice(0, 8);

/** The status of an issue. It is only a label: what changes it is the button for what comes next, or Move. */
function Status({ project, item }: Pick<IssueProps, "project" | "item">) {
  const { stages } = useContext(Config);
  const { doing } = useMoves();
  const to = doing.get(pictureId(project, item.id)) ?? item.stageId ?? item.stage;
  const color = takenIn(item) ? stages.find(({ id }) => id === to)?.color : undefined;
  return (
    <b
      className="sheet-status"
      style={color ? ({ "--status": color } as React.CSSProperties) : undefined}
    >
      <span className="sr-only">Status: </span>
      {takenIn(item) ? <Mark rows={stages} id={to} /> : awayWords(item)}
    </b>
  );
}
/** Everything else the owner can do with the status from here, by what it does. */
function Move({ project, item, now }: Pick<IssueProps, "project" | "item" | "now">) {
  const { stages } = useContext(Config);
  const talk = useContext(InMessages);
  const { doing, make } = useMoves();
  const moves = statusMoves(project, item, { now, talk, prefs: { stages } });
  // It stays while Hub saves one, so that the focus stays on it. A second one waits for the first.
  const saving = doing.has(pictureId(project, item.id));
  if (!moves.length) return null;
  return (
    <MoreMenu
      label="Move"
      says="Move"
      choices={moves.map((move) => ({
        id: move.to.id,
        name: move.name,
        not: move.not,
        run: () => void (saving || make(project, item.id, move)),
      }))}
    />
  );
}

type Props = IssueProps & {
  /** What of it waits, the first thing first, and why that ended while they read it. */
  row: InboxRow | undefined;
  stop?: Stop | undefined;
  /** It has ended, so that where the issue stands no longer goes by it. */
  ended?: boolean;
  /** It stands beside an empty Inbox, so all that the owner typed in it shows (B211). */
  idle?: boolean;
  /** What else of it waits, and the way to that. */
  also?: readonly InboxRow[];
  openRow?: (row: InboxRow) => void;
  /** What there is to read and to answer of the row. */
  children?: ReactNode;
  /** What stands before and after the buttons at the very top. */
  head: ReactNode;
  tail: ReactNode;
  /** The ID of the sentence about where it stands, which the title is described by. */
  whatId: string;
  where: "panel" | "inbox";
  wide: boolean;
  setWide: (wide: boolean) => void;
  busy: boolean;
  error?: string | undefined;
  /** What waits for the answer. */
  holds?: ReactNode;
  /** Something about it that no row has, such as a session that waits. */
  asks?: Asks | undefined;
  /** The way to what was written to the owner, and the message that it is. */
  answer?:
    | {
        label: string;
        go: () => void;
        /** Its text, and the way to it, where the conversation can be folded (B184). */
        quote?: { text: string; go: () => void } | undefined;
      }
    | undefined;
  shows?: string | undefined;
  /** How the owner came to an idea. */
  work?: CameBy | undefined;
  topics: Topics;
  openTopic: (topic: string, message?: string) => void;
  talk?: TalkAim | undefined;
  /** Told once something in the conversation is answered. */
  wrote?: ((topic: string, what: Wrote) => void) | undefined;
  /** The part that led here asks for, such as its history. */
  fold?: string | undefined;
  /** Whether they came back to something in it, which can be in Details. */
  back?: boolean;
  /** Changes with each thing it is opened for. */
  turn: unknown;
  edit: () => void;
  openDetails?: (() => void) | undefined;
  /** Its content is there, so its title can take the focus. */
  drawn?: () => void;
  /** What came while the owner was writing. */
  news?: ReactNode;
  within?: RefObject<HTMLFieldSetElement | null>;
  onInput?: (() => void) | undefined;
};

export function IssueSheet({ where, ...props }: Props) {
  // What is open of it is kept for as long as the panel is open, and in the Inbox by itself.
  const { project, item } = props;
  return (
    <FoldsOf.Provider value={`${where === "panel" ? "issue" : "inbox"}:${project.id}:${item.id}`}>
      <InSheet.Provider value={true}>
        <Sheet where={where} {...props} />
      </InSheet.Provider>
    </FoldsOf.Provider>
  );
}

function Sheet({
  project,
  item,
  now,
  send,
  select,
  row,
  stop,
  ended = false,
  idle = false,
  also = [],
  openRow,
  children,
  head,
  tail,
  whatId,
  where,
  wide,
  setWide,
  busy,
  error,
  holds,
  asks,
  answer,
  shows,
  work,
  topics,
  openTopic,
  talk,
  wrote,
  fold,
  back = false,
  turn,
  edit,
  openDetails,
  drawn,
  news,
  within,
  onInput,
}: Props) {
  const { id } = item;
  const names = useNames();
  const { statuses } = useContext(Config);
  const inactive = useMemo(() => inactiveStatuses(statuses), [statuses]);
  const answers = useAnswerDesk();
  // The clock goes on while this is open, and what it waits for, or a claim, can be over by then.
  const { there, standard: goesBy } = useStands(project);
  const standard = { there, standard: { ...goesBy, now } };
  // What ended says no more where it stands. Something else of it can.
  const first = ended || !row ? also[0] : row;
  /** What the owner pressed is on its way, and nobody waits for them any more with that. */
  const onWay = answers.list.filter(
    (one) => one.projectId === project.id && (one.state === "waiting" || one.state === "sending"),
  );
  const answersTo = (one: InboxRow | undefined) => {
    const asked = one && requestOf(one)?.id;
    return !!asked && onWay.some((a) => a.request === asked || a.with?.includes(asked));
  };
  const sent = first ? answersTo(first) : onWay.some((one) => one.on === id);
  const last = useLastAnswer(project, id);
  const is = issueStands(project, item, { ...standard, names, inactive }, first);
  const waitsToo = also.some((one) => one.id !== first?.id && !one.look && !answersTo(one));
  const stands = sent ? answeredNow : waitsToo ? besides(is) : is;
  const about = { project, item, now, send, select };
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const [more, setMore] = useState<HTMLElement | null>(null);
  const slots = useMemo(() => (bar && more ? { bar, more } : undefined), [bar, more]);
  useEffect(() => {
    if (slots) drawn?.();
  }, [slots]);
  const box = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const claim = useRef<HTMLDetailsElement>(null);
  const strip = useRef<HTMLElement>(null);
  useCovers(box);
  const rest = useRef<HTMLElement>(null);
  useFoot(where === "panel" ? undefined : scroll, where, rest);
  useKeepsFocus(box);
  const answered = useKeepsPlace(scroll, turn);
  const { turn: given } = answers;
  useLayoutEffect(() => {
    if (given && where === "panel" && lastPressed() === "panel") answered();
  }, [given, answered]);

  /** Details, which shows in the place of the work. It is there from its first opening on. */
  const [had, keepDetails] = useOpens("Details");
  const leads = !!fold && fold !== talkFold;
  const opensAt = leads || (back && !!had);
  const [{ at, details }, show] = useState({ at: turn, details: opensAt });
  if (at !== turn) show({ at: turn, details: opensAt });
  const drew = useRef(false);
  drew.current ||= details;
  const setDetails = (details: boolean) => {
    show({ at: turn, details });
    keepDetails(details);
  };
  const steps = useNewSteps(project, id, details);
  const toggle = useRef<HTMLButtonElement>(null);
  const [, openTalk] = useOpens(talkFold);
  useEffect(() => {
    if (fold === talkFold) openTalk(true);
  }, [turn]);

  const [room, setRoom] = useState<ReturnType<typeof roomIn>>("small");
  const side = room === "side";
  useLayoutEffect(() => {
    const at = box.current;
    if (!at) return;
    const look = () => setRoom(roomIn(at.clientWidth));
    look();
    const watch = new ResizeObserver(look);
    watch.observe(at);
    return () => watch.disconnect();
  }, []);

  /** An agent has it to check, and the owner wants to do that instead. */
  const [self, setSelf] = useState(false);
  // It was theirs a moment ago, with the buttons, and those stay while they read it.
  const theirs = useRef<{ turn: unknown }>(undefined);
  if (children && stands.tone === "you") theirs.current = { turn };
  const stayed = !!theirs.current && theirs.current.turn === turn;
  const offers = stands.act === "checkSelf" && !self && !stayed;
  // What they wrote for the last version is in the form, which nobody would find behind a button.
  useLayoutEffect(() => {
    if (offers && bar?.querySelector("textarea")) setSelf(true);
  });
  /** How often they were led to the answer, which takes the focus once it shows. */
  const [led, lead] = useState(0);
  useEffect(() => {
    if (!led) return;
    // A question is answered by what they choose, which stands above the buttons for that.
    const choice = scroll.current?.querySelector<HTMLElement>(".ip-options input:enabled");
    const buttons = strip.current?.querySelectorAll<HTMLElement>("[data-answer], .actions button");
    const button = [...(buttons ?? [])].find((one) => one.getClientRects().length);
    (pane === "decide" && choice ? choice : button)?.focus();
  }, [led]);
  function toAnswer() {
    lead(led + 1);
    setSelf(true);
    setDetails(false);
  }
  function openClaim() {
    setDetails(true);
    requestAnimationFrame(() => {
      if (claim.current) claim.current.open = true;
      claim.current?.querySelector("summary")?.focus();
    });
  }
  /** To the list of who could have it, open. */
  function give() {
    setDetails(false);
    const list = scroll.current?.querySelector<HTMLSelectElement>(`#${CSS.escape(`${id}-who`)}`);
    if (!list) return openClaim();
    list.focus();
    try {
      list.showPicker();
    } catch {
      // Without a picker the list has the focus, which says enough.
    }
  }
  const claims = () => void send({ type: "claim", id, worker: owner });
  const has = hasNow(project, item);
  /** The strip stands above the title and comes after it, since what it asks is about that. */
  function toStrip(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== "Tab" || e.shiftKey || e.target !== e.currentTarget) return;
    const next = strip.current?.querySelector<HTMLElement>(":is(select, button, a):enabled");
    if (!next) return;
    e.preventDefault();
    next.focus();
  }
  const checks = !children && stands.act === "checkSelf";
  // The newer one is what the line by the buttons leads to.
  const inAll = also.filter((one) => one.id !== stop?.next && !answersTo(one));
  const waits = waitsInTriage(item);
  /** What a new one would get is asked with its answer, so not beside that as well. */
  const asksAll = waits || row?.opens.pane === "entry";
  const { bugs, issues } = useMemo(() => partsOf(project, item), [project, item]);
  const pane = !ended && row ? row.opens.pane : undefined;
  /** A new bug or an idea says what it is by itself, and a plan has the description with it. */
  const own = row && (row.opens.pane === "entry" || row.opens.pane === "plan");
  /** Its page says all of it, with what they can do. */
  const inStrip = pane === "handoff" || pane === "wake";
  const reads = !!children && pane !== "discuss" && !inStrip;
  const checked = pane === "verify" || pane === "agents" || pane === "review";
  /** What they are asked about finished work stands in boxes above that, so it is in no list here. */
  const boxes = !!row && ["verify", "agents", "review", "spot"].includes(row.opens.pane);
  const asked = useOwnerAsks(project, [], [id]);
  const boxed = new Set([
    ...asked.open.map((r) => r.id),
    ...(asked.talk ?? []).map((t) => t.topic),
  ]);
  const askOf = (one: InboxRow) =>
    one.opens.pane === "discuss" ? one.opens.waiting.discussion : requestOf(one)?.id;
  const others = boxes ? inAll.filter((one) => !boxed.has(askOf(one) ?? "")) : inAll;
  /** One in the conversation has a way of its own, which leads right to the field for the answer. */
  const here = (ask: string) => {
    const to = inAll.find((one) => one.opens.pane !== "discuss" && askOf(one) === ask);
    if (to) openRow?.(to);
    return !!to && !!openRow;
  };
  useWorkNote(project, item, ended ? undefined : row && requestOf(row));
  /** What somebody wrote since it was handed in, unless that is what they came for. */
  const talks = topics.talks?.get(project.id);
  const newer = useMemo(
    () => wroteSince(project, item, talkRows(project, talks, id)),
    [project, item, talks, id],
  );
  const [toward, setToward] = useState<{ aim: TalkAim; led: number | undefined }>();
  const aim = toward && toward.led === talk?.turn ? toward.aim : talk;
  const turns = useRef(0);
  function toNewer() {
    if (newer?.is !== "message") return setDetails(true);
    // Never a turn that something else led here with.
    turns.current -= 1;
    const { topic, message } = newer;
    setToward({ aim: { topic, message, turn: turns.current }, led: talk?.turn });
  }
  const Icon = sent ? Check : stands.turn === "On hold" ? Pause : icons[stands.tone];
  const facts = <Facts {...about} sheet when={false} openClaim={openClaim} />;
  return (
    <div
      className="sheet"
      ref={box}
      data-tone={stands.tone}
      data-room={room}
      data-side={side || undefined}
      data-details={details || undefined}
      data-reads={stands.about === "read" || undefined}
    >
      <header className="sheet-head" data-frame>
        {head}
        <button
          type="button"
          className="soft"
          ref={toggle}
          aria-expanded={details}
          aria-controls={`${whatId}-details`}
          // The head of the page has a Back of its own.
          aria-label={details ? "Back to issue" : undefined}
          onClick={() => setDetails(!details)}
        >
          <Info size={15} aria-hidden="true" /> {details ? "Back" : "Details"}
          {!details && steps > 0 && <span className="sheet-new">{steps} new</span>}
        </button>
        <button
          type="button"
          className="soft sheet-wide"
          title={wide ? undefined : "Full width"}
          onClick={() => setWide(!wide)}
        >
          {wide ? (
            <>
              <Minimize2 size={15} aria-hidden="true" />{" "}
              {where === "inbox" ? "Beside the list" : "Beside the page"}
            </>
          ) : (
            <>
              <Maximize2 size={15} aria-hidden="true" /> <span>Full width</span>
            </>
          )}
        </button>
        {tail}
      </header>
      {error && (
        <p role="alert" className="panel-alert sheet-alert">
          {error}
        </p>
      )}
      <fieldset className="sheet-all" disabled={busy} ref={within} onInput={onInput}>
        <div className="sheet-main" data-stops>
          <section className="sheet-strip" aria-label="Status" ref={strip}>
            <div className="sheet-state">
              <div className="sheet-labels">
                <Status project={project} item={item} />
                <span className="sheet-turn">
                  <Icon size={14} aria-hidden="true" />{" "}
                  <span>
                    <Named text={stands.turn} name={stands.says.names} />
                  </span>
                </span>
              </div>
              <p className="sheet-says" id={whatId}>
                <Says is={stands} project={project} select={select} all={() => setDetails(true)} />
              </p>
            </div>
            {pane === "discuss" && answer?.quote && (
              <p className="sheet-quote">
                <button type="button" className="text-link" onClick={answer.quote.go}>
                  {answer.quote.text}
                </button>
              </p>
            )}
            <StopLine stop={stop} />
            {/* These go by what is so now, and not by what they had read. */}
            <div className="sheet-acts" data-free>
              <LastAnswer
                {...{ project, id }}
                waits={reads || stands.about === "again"}
                told={stands.says.text}
                over={!takenIn(item)}
                quiet={stands.about === "claim"}
                wrote={row?.opens.pane === "discuss" ? row.opens.waiting.since : undefined}
              />
              {stands.act === "unhold" && (
                <button
                  type="button"
                  className="soft"
                  data-answer
                  onClick={() => void send({ type: "unhold", id })}
                >
                  Take off hold
                </button>
              )}
              {stands.act === "takeOver" && (
                <>
                  <button
                    type="button"
                    className={stands.tone === "stuck" ? "primary" : "soft"}
                    data-answer
                    onClick={give}
                  >
                    {has ? "Reassign…" : "Assign…"}
                  </button>
                  <button type="button" className="soft" onClick={claims}>
                    {has && !isYou(has) ? "Take over" : "Start work"}
                  </button>
                </>
              )}
              {stands.act === "ready" && item.wait && (
                <WakeOver key={item.wait.at} item={id} at={item.wait.at} send={send} />
              )}
              {stands.act === "stop" && (
                <button
                  type="button"
                  className="soft"
                  data-answer
                  onClick={() => void send({ type: "release", id })}
                >
                  Stop work
                </button>
              )}
              {stands.act === "goOn" && (
                <button type="button" className="primary" data-answer onClick={claims}>
                  Continue
                </button>
              )}
              {offers && (
                <button type="button" className="soft" data-answer onClick={toAnswer}>
                  Review it myself
                </button>
              )}
              {pane === "discuss" && answer && (
                <button
                  type="button"
                  className="primary"
                  data-answer
                  data-nav={`asks:${id}`}
                  onClick={firstClick(answer.go)}
                >
                  {answer.label}
                </button>
              )}
            </div>
            <Move project={project} item={item} now={now} />
            <div className="ip-bar" ref={setBar} hidden={offers} />
            {holds && <div className="ip-stops">{holds}</div>}
            {stands.more && (
              <p className="sheet-more">
                <Line is={stands.more} />
              </p>
            )}
            {newer && pane !== "discuss" && !sent && (
              <p className="sheet-more" data-newer>
                <Named
                  text={`${newer.by} wrote about this ${atTime(newer.at, { now })}, after it was handed in.`}
                  name={newer.by}
                />{" "}
                <button type="button" className="text-link" onClick={toNewer}>
                  {newer.is === "message" ? "Read the message" : "Open Details"}
                </button>
              </p>
            )}
          </section>
          <div className="ip-scroll sheet-work" ref={scroll} hidden={details}>
            <div className="ip-body">
              <h2 tabIndex={-1} aria-describedby={whatId} onKeyDown={toStrip}>
                <bdi>{item.title}</bdi>
              </h2>
              {!asksAll && item.suggestion !== "parked" && facts}
              <Troubles
                {...about}
                asks={{ holds: pane === "decide", plan: pane === "plan" }}
                but={stands.about}
                told={last?.event}
              />
              <FromCloud project={project} item={item} only="shut" />
              {asks && !row && <AsksLine asks={asks} item={id} id={`${whatId}-asks`} />}
              {others.length > 0 && openRow && <AlsoWaits rows={others} open={openRow} />}
              <LastWords
                {...about}
                waits={checked}
                told={item.stage !== "Review" && !!sentBack(project, id)}
              />
              {!row &&
                (item.suggestion === "dismissed" || (ended && item.suggestion !== "parked")) && (
                  <EntryStanding {...about} />
                )}
              {!row && !waits && item.suggestion === "parked" && (
                <IdeaView project={project} item={item} row={undefined} {...{ work, now, send }} />
              )}
              {slots && (
                <Slots.Provider value={slots}>
                  <AnswersHere.Provider value={here}>{children}</AnswersHere.Provider>
                  {checks && <OwnCheck {...{ project, item, send, busy }} />}
                  <LeftNote
                    {...{ project, item, row, checks, idle, result: stands.act === "ready" }}
                  />
                </Slots.Provider>
              )}
              {!own && item.description && (
                <section className="sheet-text">
                  <h3>Description</h3>
                  <Markdown className="panel-text" text={item.description} />
                </section>
              )}
              {!own && <BugPictures project={project} item={id} />}
              {!reads && !inStrip && <HowFar {...about} />}
              <CommitLine project={project} item={item} now={now} />
              {bugs.length > 0 && (
                <Part title={`Bugs (${bugs.length})`}>
                  <Rows project={project} rows={bugs} select={select} />
                </Part>
              )}
              {issues.length > 0 && (
                <Part title={`Child issues (${issues.length})`}>
                  <Rows project={project} rows={issues} select={select} />
                </Part>
              )}
            </div>
          </div>
        </div>
        <section
          className="sheet-details work"
          id={`${whatId}-details`}
          aria-label="Details"
          ref={rest}
          hidden={!details}
        >
          <div className="ip-body">
            <div className="ip-more">
              <h3>About this review</h3>
              <div ref={setMore} />
            </div>
            {drew.current && (
              <>
                <h2 tabIndex={-1}>
                  <bdi>{item.title}</bdi>
                </h2>
                <div className="sheet-edit">
                  <button type="button" className="soft" onClick={edit}>
                    Edit
                  </button>
                  {openDetails && (
                    <button
                      type="button"
                      className="text-link"
                      data-nav={`panel-details:${project.id}`}
                      onClick={openDetails}
                    >
                      Details of <bdi>{project.title}</bdi>
                    </button>
                  )}
                </div>
                <div className="folds">
                  <Folds
                    {...about}
                    sheet
                    stops={stands.act === "stop"}
                    claim={claim}
                    told={!!row}
                    about={asksAll && facts}
                  />
                </div>
              </>
            )}
          </div>
        </section>
        {news}
        <IssueTalk
          key={id}
          {...{ project, item, now, topics, openTopic, select, wrote }}
          sheet={{ side, shows: pane === "discuss" ? shows : undefined, inbox: where === "inbox" }}
          aim={aim}
          told={row?.id}
          lift={() => void send({ type: "unhold", id })}
        />
      </fieldset>
    </div>
  );
}

/** Says that what an issue waits for is over, with how it came out if they want to (B182). */
function WakeOver({ item, at, send }: { item: string; at: string } & Pick<IssueProps, "send">) {
  // What they typed is about this wait, and says nothing of the next one.
  const typed = resultIn(item, at);
  const [note, setNote] = useKept(typed, "");
  return (
    <form
      className="wake-over"
      onSubmit={async (e) => {
        e.preventDefault();
        const said = note.trim();
        if (await send({ type: "endWait", id: item, ...(said ? { note: said } : {}) }))
          forget(typed);
      }}
    >
      <input
        aria-label="Result"
        placeholder="Result (optional)"
        maxLength={waitLimits.note}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <button type="submit" className="soft" data-answer>
        Mark as ready
      </button>
    </form>
  );
}
/** Where it stands in a sentence. The issues it names open from there, and many of them in Details. */
function Says({
  is: { says, leads = [], about },
  project,
  select,
  all,
}: {
  is: Stands;
  project: Project;
  select: (id: string) => void;
  all: () => void;
}) {
  const many = leads.length > 3 && about === "blocked";
  const to = many
    ? [{ text: `${leads.length} other issues`, go: all }]
    : leads.map((id) => ({ text: nameOf(project, id), go: () => select(id) }));
  const parts: ReactNode[] = [];
  let left = says.text;
  for (const { text, go } of to) {
    const at = left.indexOf(text);
    if (at < 0) continue;
    parts.push(
      left.slice(0, at),
      <button type="button" className="text-link" key={text} onClick={go}>
        {text}
      </button>,
    );
    left = left.slice(at + text.length);
  }
  if (!parts.length) return <Line is={says} />;
  return (
    <>
      {parts}
      {left}
    </>
  );
}

/** What else there is of it, each a line that opens it here. An agent has some of it to do. */
function AlsoWaits({ rows, open }: { rows: readonly InboxRow[]; open: (row: InboxRow) => void }) {
  const parts = [
    { says: "Also waiting for you:", rows: rows.filter(({ look }) => !look) },
    { says: "Also here:", rows: rows.filter(({ look }) => look) },
  ];
  return parts.map(
    ({ says, rows }) =>
      rows.length > 0 && (
        <div className="sheet-also" key={says}>
          <p>{says}</p>
          <ul>
            {rows.map((row) => (
              <li key={row.id}>
                <button type="button" className="text-link" onClick={firstClick(() => open(row))}>
                  <Said text={`${row.word}: ${row.title}`} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ),
  );
}

/** What was written when it was sent back, for whoever fixes it and for the check of the next try. */
function LastWords({
  project,
  item,
  waits,
  told,
}: Pick<IssueProps, "project" | "item"> & {
  /** It is there to check again. */
  waits: boolean;
  /** It was sent back, and is with whoever fixes it. */
  told: boolean;
}) {
  const last = lastReturn(project, item.id);
  if (!last || !(waits || told)) return null;
  const note = last.note?.replace(changesRequested, "").trim();
  const tries = ["Second", "Third", "Fourth", "Fifth"][last.times - 1] ?? `${last.times + 1}th`;
  const who = last.by ?? "You";
  return (
    <div className="sheet-tries">
      <p>
        {waits && <b>{tries} try. </b>}
        <Named
          text={`${who} ${note ? "wrote" : "sent it back"} ${atTime(last.at)}${note ? ":" : "."}`}
          name={last.by}
        />
      </p>
      {note && <PlainText text={note} />}
    </div>
  );
}
/** The newest report of whoever works on it. */
function HowFar({ project, item }: Pick<IssueProps, "project" | "item">) {
  const id = useId();
  const last = item.stage === "Doing" ? lastReport(project, item.id) : undefined;
  const noteOf = useNotes(project.id, last ? [last] : []);
  if (!last) return null;
  return (
    <section className="sheet-text" aria-labelledby={id}>
      <h3 id={id}>Progress</h3>
      <PlainText text={noteOf(last) ?? ""} />
      <p className="ip-dim">
        <Named text={`${last.by ?? "You"}, ${atTime(last.at)}`} name={last.by} />
      </p>
    </section>
  );
}
