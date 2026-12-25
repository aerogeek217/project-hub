import { ArrowLeft, Plus, X } from "lucide-react";
import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Told } from "../../packages/contracts/crew";
import { type Choice, chosenOnly, leftOutWords, nothingMore } from "../../packages/core/choice";
import { agentName, quoted } from "../../packages/core/requests";
import {
  agentsIn,
  findTopics,
  hitIn,
  liftTopics,
  namesFor,
  newsIn,
  ownIn,
  type Topic,
  type TopicFilter,
  type TopicShow,
  type Waiting,
  type Whose,
  waitsWords,
} from "../../packages/core/topics";
import { useAnswerDesk } from "./Answers";
import { demo, discuss } from "./catalog";
import { isUnsure, refusalWords, typedText } from "./DiscussionForm";
import { Divider } from "./Divider";
import { ListRow, usePlace, useRows } from "./ListAndPane";
import { replyIn, useTypedAt } from "./ownReply";
import { useHere } from "./Requirements";
import { Said } from "./Said";
import type { Page } from "./Shell";
import { LeftOutLine, ProjectDot } from "./TopBar";
import { NewTopic } from "./TopicForms";
import { type Aim, TopicPane } from "./TopicPane";
import { age } from "./time";
import { useSame } from "./useCrew";
import { useStill } from "./useStill";
import type { Grant, TopicNote, Topics } from "./useTopics";
import { WentTo } from "./WentTo";
import "./messages.css";

/**
 * Messages (B135, W21): what agents and the owner write to each other in all projects, as topics on
 * the left, with one of them beside the list. The list and the pane are those of the Inbox. What is
 * written to the owner stands first, and apart from what agents say to each other (B148).
 */
export type MessagesPage = Extract<Page, { kind: "messages" }>;
type MessagesProps = {
  /** The page's name, with a way back when something on another page led here. */
  crumbs: ReactNode;
  /** What to open, and what of it to show. */
  page: MessagesPage;
  projects: Project[];
  choice: Choice;
  showAll: () => void;
  topics: Topics;
  /** What waits for the owner, as the Inbox has it. */
  waiting: readonly Waiting[];
  /** What agents said of themselves, such as their model (B130). */
  told: readonly Told[];
  /** Every agent with access, also one that Hub hasn't heard from lately. */
  grants: readonly Grant[];
  /** The clock the pages share. */
  now: number;
  update: (p: Project) => void;
  openItem: (p: Project, item: string) => void;
  /** Goes to another message, with a way back. */
  go: (page: MessagesPage) => void;
  /** What Back opens again. */
  keep: (page: MessagesPage) => void;
};
/** The form for a new one, which has its place in the page like a topic. */
export const newTopic = "new";
/** More rows than anyone reads take time to draw. */
const atOnce = 60;
const shows: Record<Exclude<TopicShow, "">, string> = {
  waits: "Waiting for you",
  new: "Unread",
  open: "Open",
  closed: "Closed",
};
const openIt = "Open the topic";
const nothing: TopicFilter = { agent: "", show: "", words: "" };
const whoseWords: Record<Whose, string> = { you: "For you", all: "All topics" };
const key = "hub.messages.v1";
/** Which topics the owner chose to see. This window keeps it, and never the store. */
function chosenWhose(): Whose | undefined {
  try {
    const had = localStorage.getItem(key);
    return had === "you" || had === "all" ? had : undefined;
  } catch {
    return undefined;
  }
}
function keepWhose(whose: Whose) {
  try {
    localStorage.setItem(key, whose);
  } catch {
    // Storage is full or blocked: it lasts until the page closes.
  }
}
const count = (n: number) => `${n} ${n === 1 ? "topic" : "topics"}`;
/** What Hub says of something in a topic that the owner has gone on from. */
function noteWords({ what, subject, unsure }: TopicNote) {
  const it = quoted(subject, 60);
  if (what === "started") return `You started ${it}.`;
  const [of, not] =
    what === "start"
      ? [`${it} was started`, `${it} wasn't started`]
      : what === "reply"
        ? [`your reply to ${it} was sent`, `Your reply to ${it} wasn't sent`]
        : [`your change to ${it} was saved`, `Your change to ${it} wasn't saved`];
  return unsure ? `Hub can't tell whether ${of}.` : `${not}.`;
}

export function Messages(props: MessagesProps) {
  const { crumbs, page, projects, choice, showAll, topics, waiting, now } = props;
  const chosenIds = [...choice].sort().join();
  /**
   * What led here opens whatever is chosen. What was open when the owner left does so too, unless
   * they have chosen other projects since.
   */
  const [start] = useState(() => {
    const row = topics.rows.find((one) => one.id === page.id);
    const back = page.chosen !== undefined;
    const others = back && page.chosen !== chosenIds;
    const left = others && row && choice.size && !row.projects.some((id) => choice.has(id));
    // One on an issue that they have read by then isn't among these topics any more, unless they
    // have a reply in it that wasn't sent.
    const over = back && row && !row.listed && !page.words && !typedText(replyIn(row.id));
    return left || over ? undefined : page.id;
  });
  const [came] = useState<TopicFilter>({
    agent: page.agent ?? "",
    show: page.show ?? "",
    words: page.words ?? "",
  });
  const [filter, setFilter] = useState(came);
  const [limit, setLimit] = useState(atOnce);
  const change = (next: Partial<TopicFilter>) => {
    setFilter({ ...filter, ...next });
    setLimit(atOnce);
  };
  const { rows: chosen, left } = useMemo(() => {
    const of = (row: Topic) => row.projects.find((id) => choice.has(id)) ?? row.project.id;
    // What is on an issue is found among them, and isn't left out of the list.
    const { rows } = chosenOnly(topics.rows, choice, of);
    return {
      rows,
      left: chosenOnly(
        topics.rows.filter(({ listed }) => listed),
        choice,
        of,
      ).left,
    };
  }, [topics.rows, choice]);
  /** Whose topics they chose, unless what led here is about one agent or project. */
  const [cameFor] = useState(() => page.whose ?? (page.of || page.agent ? "all" : chosenWhose()));
  const [picked, pick] = useState(cameFor);
  const [opened] = useState(() => Date.now());
  const place = usePlace(start);
  const { narrow, showsPane, showsList } = place;
  const at = useRef<HTMLElement | null>(null);
  /** Nothing changes by itself once the owner is in the list. */
  const inList = () => {
    const rows = at.current?.querySelector(".ip-rows");
    return !!rows && (rows.matches(":hover") || rows.contains(document.activeElement));
  };
  /**
   * Until they choose it's theirs, or everything when there are none as the page opens. What was
   * read before that may lack what was only just written to them. So everything shows until the next
   * read says whether there is any, and nothing is open by itself before.
   */
  const [usual, settle] = useState<Whose>();
  const undecided = !picked && !usual;
  if (undecided && !topics.loading) {
    const yours = chosen.some((row) => row.listed && row.yours);
    const busy = place.here !== start || inList();
    if (yours && !busy) settle("you");
    else if (yours || topics.readSince(opened)) settle("all");
  }
  const whose = picked ?? usual ?? (topics.loading ? "you" : "all");
  // Typing doesn't wait for the list.
  const asked = useDeferredValue(filter);
  const found = useMemo(() => {
    const rows = findTopics(chosen, { ...asked, whose });
    // What is open is in the list, also if it was unread when it was chosen from there.
    const asCame = asked === came && picked === cameFor;
    if (!asCame || !start || rows.some((row) => row.id === start)) return rows;
    const all = new Set(rows);
    return chosen.filter((row) => all.has(row) || row.id === start);
  }, [chosen, asked, whose, came, picked, cameFor, start]);
  const latest = useMemo(
    () => ({
      ids: found.map((row) => row.id),
      /** Those with something new to the owner, which stand above the others. */
      first: found.flatMap((row) => (row.toYou ? [row.id] : [])),
      asked: JSON.stringify([asked, whose, chosenIds]),
      own: ownIn(topics.rows),
      // What was read before the page opened may be old by now.
      read: topics.at >= opened,
    }),
    [found, asked, whose, choice, topics.rows, topics.at, opened],
  );
  const caughtUp = useRef(false);
  // The order stays while the owner is here. What a row says is live.
  const {
    value,
    newer,
    show: showNewer,
    within,
  } = useStill(latest, {
    // Nor does anything move when the first one comes.
    own: (had, now) =>
      !had.ids.length ||
      had.asked !== now.asked ||
      had.own !== now.own ||
      // The first read shows its order at once.
      (now.read && !caughtUp.current && !inList()),
    same: (had, now) => had.ids.join() === now.ids.join() && had.first.join() === now.first.join(),
  });
  const byId = useMemo(() => new Map(topics.rows.map((row) => [row.id, row])), [topics.rows]);
  // Reading one is no news: it keeps its place for now, and nothing says that there are changes.
  // Neither does it when one from an issue isn't listed any more after that.
  const stays = new Set(latest.ids);
  const still = value.ids.filter((id) => stays.has(id) || byId.get(id)?.listed !== false);
  const changes =
    newer &&
    (still.join() !== latest.ids.join() || latest.first.some((id) => !value.first.includes(id)));
  const box = within.ref;
  useEffect(() => {
    at.current = box.current;
    if (latest.read) caughtUp.current = true;
  });
  const listed = liftTopics(
    value.ids.flatMap((id) => byId.get(id) ?? []),
    new Set(value.first),
  );

  // Beside the list there is always one open: the first, until the owner chooses.
  const first = undecided ? undefined : listed[0];
  if (!place.here && !narrow && first) place.show(first.id);
  const here = place.here ?? (narrow ? undefined : first?.id);
  // As many as it takes for the one that is open to be among them.
  const until = listed.findIndex((row) => row.id === here) + 1;
  const most = Math.max(limit, Math.ceil(until / atOnce) * atOnce);
  const drawn = listed.slice(0, most);
  /** The message to show in what is open: what led here, or where the words were found. */
  const [aim, setAim] = useState<Aim | undefined>(
    page.message ? { message: page.message, focus: true } : undefined,
  );
  const aimAt = (id: string) => {
    const row = byId.get(id);
    const hit = row && hitIn(row, filter.words);
    setAim(hit && { message: hit.id });
  };
  const before = useRef<string>(undefined);
  const { openRow, back, ...rows } = useRows({
    place: { ...place, here },
    ...{ box, aim: !!page.message },
    line: drawn.map((row) => row.id),
    leave: (next) => {
      before.current = here;
      aimAt(next);
    },
    keep: (id) => {
      const { agent, show, words } = filter;
      props.keep({
        kind: "messages",
        chosen: chosenIds,
        ...(page.of ? { of: page.of } : {}),
        ...(id ? { id } : {}),
        ...(picked ? { whose: picked } : {}),
        ...(agent ? { agent } : {}),
        ...(show ? { show } : {}),
        ...(words ? { words } : {}),
      });
    },
  });
  const topic = here ? byId.get(here) : undefined;
  topics.prefer(topic?.project.id);
  const talk = topic && topics.talks?.get(topic.project.id);
  const grants = useSame(props.grants);
  const answers = useAnswerDesk();
  const onPage = useHere();
  /** Says what came of something the owner has gone on from: here, or in the bar on another page. */
  const tell = (note: TopicNote) => {
    const told = !onPage.current;
    topics.say({ ...note, told });
    if (!told) return;
    const { id, project: projectId, what, why = "" } = note;
    if (what === "started")
      answers.say({ id, projectId, text: noteWords(note), open: { topic: id, label: openIt } });
    else answers.tell({ about: noteWords(note), text: why, projectId, item: id, topic: true });
  };
  const shown = showsPane ? here : undefined;
  const noted = topics.notes.find((one) => one.id === shown);
  // Once they are there again, the form or the topic says it itself.
  useEffect(() => {
    if (shown) topics.hush(shown);
  }, [shown, topics.hush]);
  const note = topics.notes.filter((one) => !one.told).at(-1);
  const asks = useMemo(
    () => waiting.filter((one) => one.discussion === topic?.id),
    [waiting, topic?.id],
  );
  const agents = useMemo(() => agentsIn(chosen), [chosen]);
  const filtered = !!(filter.agent || filter.show || filter.words.trim());
  /** Those that these are of. Words are looked for on every issue too. */
  const among = filter.words.trim()
    ? chosen
    : chosen.filter((row) => row.listed || value.ids.includes(row.id));
  const elsewhere = topics.rows.filter(
    (row) => row.listed && !chosen.includes(row) && (row.waits || row.toYou),
  );
  /** Those they have a reply in that they wrote here and never sent, and that are on an issue now. */
  const typedHere = useTypedAt("messages");
  const gone = topics.rows.filter(
    ({ id, on }) => on && typedHere.has(id) && id !== here && !drawn.some((row) => row.id === id),
  );
  const news = newsIn(chosen);
  /** Agents wrote something new where the owner has no part, which "For you" leaves out. */
  const newElsewhere = chosen.some((row) => row.listed && !row.yours && row.fresh > 0);
  /** How many more match among all topics, while For you is chosen. */
  const beyond = useMemo(() => {
    if (whose !== "you" || !filtered) return 0;
    const had = new Set(found);
    return findTopics(chosen, asked).filter((row) => !had.has(row)).length;
  }, [whose, filtered, found, chosen, asked]);
  /** They took part on some issue, and have read what is there. */
  const readOnIssues = chosen.some((row) => row.yours && !row.listed);
  const unreadable = topics.failed && !topics.rows.length;
  const can = demo || !!window.portfolio?.discuss;
  const startNew = () => openRow(newTopic, true);
  const showWhose = (next: Whose) => {
    pick(next);
    setLimit(atOnce);
  };
  const toSearch = () => {
    if (showsList) box.current?.querySelector<HTMLElement>("input[type=search]")?.focus();
  };
  const clear = () => {
    change(nothing);
    showWhose("all");
    toSearch();
  };
  /** Shows what matches among everything, with the words and the choices as they are. */
  const showBeyond = () => {
    showWhose("all");
    toSearch();
  };
  const rowFor = (id: string) => {
    const row = rows.row(id);
    // Pressed again, it goes to the message with the words once more, or to what has come for them.
    const onClick = () => {
      const news = byId.get(id)?.first;
      if (id === here && filter.words) aimAt(id);
      else if (id === here && news) setAim({ message: news.id });
      row.onClick();
    };
    return { ...row, onClick };
  };

  const empty = emptyWords({
    ...{ elsewhere: topics.rows.length > 0, onIssues: chosen.length > 0, of: page.of },
    some: choice.size > 0,
  });
  const list = showsList && (
    <div className="ip-list">
      <div className="ip-list-head">
        <div className="ip-title">
          {crumbs}
          {can && projects.length > 0 && (
            <button type="button" className="soft" data-nav="new-topic" onClick={startNew}>
              <Plus size={16} aria-hidden="true" /> New topic
            </button>
          )}
        </div>
        <fieldset className="talk-whose" aria-label="Which topics">
          {(["you", "all"] as const).map((one) => (
            <button
              key={one}
              type="button"
              aria-pressed={whose === one}
              aria-label={
                one === "all" && newElsewhere
                  ? `${whoseWords[one]}, agents wrote something new`
                  : undefined
              }
              onClick={() => {
                keepWhose(one);
                showWhose(one);
              }}
            >
              {whoseWords[one]}
              {one === "you" && news.toYou > 0 && (
                <span className="talk-n">
                  {news.toYou}
                  <span className="sr-only"> new</span>
                </span>
              )}
              {one === "all" && newElsewhere && <span className="talk-quiet" />}
            </button>
          ))}
        </fieldset>
        <input
          type="search"
          aria-label="Search messages"
          placeholder="Search messages"
          value={filter.words}
          onChange={(e) => change({ words: e.target.value })}
        />
        <div className="ip-filters">
          <select
            aria-label="Agent"
            value={filter.agent}
            onChange={(e) => change({ agent: e.target.value })}
          >
            <option value="">Every agent</option>
            {[...new Set([...agents, ...(filter.agent ? [filter.agent] : [])])].map((name) => (
              <option key={name} value={name}>
                {agentName(name)}
              </option>
            ))}
          </select>
          <select
            aria-label="Show"
            value={filter.show}
            onChange={(e) => change({ show: e.target.value as TopicShow })}
          >
            <option value="">Open and closed</option>
            {Object.entries(shows).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="talk-count">
          <span role="status">
            {topics.loading
              ? "Getting your messages…"
              : unreadable
                ? ""
                : filtered || listed.length < among.length
                  ? `${listed.length} of ${count(among.length)}`
                  : count(among.length)}
            {topics.reading && !topics.loading && ", looking for new messages…"}
          </span>
          {/* It has its place also while there is nothing new, so nothing moves when it comes. */}
          <button
            type="button"
            className="newer"
            data-on={changes}
            onClick={() => {
              showNewer();
              // It is gone then, and the focus stays in the page.
              rows.rest();
            }}
          >
            Show new changes
          </button>
        </div>
      </div>
      <div className="ip-rows">
        {gone.map(({ id, d, project, on }) => (
          <div key={id} className="talk-none">
            <WentTo {...{ project, d, on: on?.spot.item }} unsent />
          </div>
        ))}
        <ul aria-label="Topics">
          {drawn.map((row) => (
            <li key={row.id}>
              <ListRow
                row={rowFor(row.id)}
                state={row.toYou ? "yours" : row.fresh ? "new" : undefined}
              >
                <Row
                  {...{ row, now }}
                  words={asked.words}
                  note={topics.notes.find((one) => one.id === row.id)}
                />
              </ListRow>
            </li>
          ))}
        </ul>
        {listed.length > drawn.length && (
          <button
            type="button"
            className="soft talk-rest"
            onClick={() => {
              setLimit(most + atOnce);
              // The first of them takes the focus, since the button moves down or goes.
              const next = listed[most]?.id;
              requestAnimationFrame(() =>
                box.current
                  ?.querySelector<HTMLElement>(`.ip-rows [data-nav="${CSS.escape(next ?? "")}"]`)
                  ?.focus(),
              );
            }}
          >
            Show {Math.min(atOnce, listed.length - drawn.length)} more
          </button>
        )}
        {!listed.length && among.length > 0 && (
          <p className="talk-none">
            {!filtered
              ? readOnIssues
                ? "Nothing new for you here."
                : "Nobody has written to you here yet."
              : beyond
                ? `Nothing for you matches. ${beyondWords(beyond)}`
                : "No topics match."}{" "}
            <button
              type="button"
              className="text-link"
              onClick={filtered && beyond ? showBeyond : clear}
            >
              {filtered && beyond ? showWords(beyond) : "Show all topics"}
            </button>
          </p>
        )}
        {listed.length > 0 && beyond > 0 && (
          <p className="talk-none">
            {beyond} more {beyond === 1 ? "topic matches" : "topics match"} under All topics.{" "}
            <button type="button" className="text-link" onClick={showBeyond}>
              {showWords(beyond)}
            </button>
          </p>
        )}
        {narrow && !among.length && !topics.loading && !topics.failed && (
          <p className="talk-none">{empty}</p>
        )}
        {can && !topics.loading && !unreadable && projects.length > 0 && !filter.words.trim() && (
          <p className="talk-none">{elsewhereWords}</p>
        )}
        {choice.size > 0 && (
          <LeftOutLine
            words={
              leftOutWords(left) +
                forThemThere(
                  elsewhere.length,
                  left.others,
                  elsewhere.every((row) => row.waits),
                ) || nothingMore
            }
            all={showAll}
          />
        )}
      </div>
    </div>
  );
  /** What came of something in a topic that isn't open, with the way there. */
  const after = (note: TopicNote) => (
    <p className="talk-after">
      <span>
        <Said text={noteWords(note)} />
      </span>
      <button
        type="button"
        className="text-link"
        onClick={() => {
          openRow(note.id, true);
        }}
      >
        {note.id === newTopic ? "Go back to it" : openIt}
      </button>
      <button
        type="button"
        className="talk-dots"
        aria-label="Close this message"
        onClick={() => {
          topics.hush(note.id);
          rows.rest();
        }}
      >
        <X size={15} aria-hidden="true" />
      </button>
    </p>
  );
  const goBack = narrow ? back : undefined;
  function pane() {
    if (here === newTopic)
      return (
        <aside className="inbox-detail talk" aria-label="New topic" data-nav={newTopic}>
          <div className="ip-scroll">
            <div className="ip-body talk-new">
              {goBack && (
                <button type="button" className="soft ip-back" onClick={goBack}>
                  <ArrowLeft size={16} aria-hidden="true" /> Back to the list
                </button>
              )}
              <NewTopic
                draft="topic:new"
                projects={projects}
                start={choice.size === 1 ? [...choice][0] : undefined}
                reaches={topics.reaches}
                agents={(id) => {
                  const p = projects.find((one) => one.id === id);
                  const talk = topics.talks?.get(id);
                  const there = grants.filter((g) => !g.scope || g.scope.projectId === id);
                  const names = new Set(there.map((g) => g.name));
                  if (p && talk) for (const name of namesFor(p, talk)) names.add(name);
                  return [...names].sort((a, b) => a.localeCompare(b));
                }}
                write={async (projectId, command) => {
                  const request = { type: "write", command: { projectId, ...command } } as const;
                  const result = await discuss(request);
                  if (result.ok) return undefined;
                  return {
                    reason: result.reason,
                    why: refusalWords(result.reason, result.why),
                  };
                }}
                opened={({ id }) => {
                  setFilter(nothing);
                  openRow(id, true);
                }}
                // They have gone on to something else, so it doesn't take them away from that.
                started={(made) => tell({ ...made, what: "started" })}
                missed={(refused, subject, project) =>
                  tell({
                    ...{ id: newTopic, subject, project, what: "start", why: refused.why },
                    unsure: isUnsure(refused),
                  })
                }
                cancel={() => {
                  if (narrow) back();
                  else openRow(before.current ?? first?.id ?? "", true);
                }}
              />
            </div>
          </div>
        </aside>
      );
    if (topic && talk)
      return (
        <TopicPane
          key={topic.id}
          {...{ topic, talk, topics, projects, grants, now }}
          told={props.told}
          waiting={asks}
          note={noted}
          tell={tell}
          aim={aim}
          back={goBack}
          update={props.update}
          openItem={props.openItem}
          openMessage={(id, message) =>
            props.go({ kind: "messages", id, message, again: Date.now() })
          }
        />
      );
    if (topics.loading || undecided) return null;
    if (!here && among.length)
      return (
        <aside className="inbox-detail" aria-label="Topic">
          <div className="ip-empty">
            <h2 tabIndex={-1}>
              {!filtered
                ? "Nothing for you here"
                : beyond
                  ? "Nothing for you matches"
                  : "No topics match"}
            </h2>
            <p>
              {!filtered
                ? readOnIssues
                  ? "You've read what was written to you. What is about an issue is on that issue."
                  : "So far your agents have only written to each other."
                : beyond
                  ? beyondWords(beyond)
                  : "Nothing fits both what you searched for and what you chose on the left."}
            </p>
            <div className="actions">
              <button
                type="button"
                className="soft"
                onClick={filtered && beyond ? showBeyond : clear}
              >
                {filtered && beyond ? showWords(beyond) : "Show all topics"}
              </button>
            </div>
          </div>
        </aside>
      );
    return (
      <aside className="inbox-detail" aria-label="Topic">
        <div className="ip-empty">
          <h2 tabIndex={-1}>
            {unreadable
              ? "Hub couldn't read your messages"
              : here
                ? "Hub can't find this topic"
                : chosen.length
                  ? "No topics here"
                  : "No messages yet"}
          </h2>
          <p role={unreadable ? "alert" : undefined}>
            {unreadable
              ? "Nothing is lost. They show up here once Hub can read them again."
              : here
                ? "Its project may have been deleted, or Hub couldn't read it just now."
                : empty}
          </p>
          {(here || unreadable) && (
            <div className="actions">
              {goBack && (
                <button type="button" className="soft" onClick={goBack}>
                  Back to the list
                </button>
              )}
              <button type="button" className="soft" onClick={() => void topics.refresh()}>
                Try again
              </button>
            </div>
          )}
        </div>
      </aside>
    );
  }
  return (
    <section
      className="page ip messages"
      aria-label="Messages"
      data-pane={showsPane ? "" : undefined}
      ref={box}
      {...rows.page}
      onBlur={(e) => {
        rows.page.onBlur(e);
        within.onBlur();
      }}
      onPointerLeave={within.onPointerLeave}
    >
      {list || <h1 className="sr-only">Messages</h1>}
      {list && !narrow && <Divider side="list" label="Width of the list" />}
      {showsPane && (
        <div className="ip-right" tabIndex={-1}>
          {pane()}
        </div>
      )}
      <div className="ip-after">
        {/* It is there from the start, so that what comes in it is read out. */}
        <div role="status">{note?.what === "started" && after(note)}</div>
        {note && note.what !== "started" && <div role="alert">{after(note)}</div>}
        {topics.failed && !(unreadable && showsPane) && (
          <p role="alert">
            {unreadable
              ? "Hub couldn't read your messages. Nothing is lost."
              : "Hub couldn't read all of your messages, so some may be missing or old."}{" "}
            <button type="button" className="text-link" onClick={() => void topics.refresh()}>
              Try again
            </button>
          </p>
        )}
      </div>
    </section>
  );
}
/** What matches among the agents' own topics, while For you is chosen. */
const beyondWords = (n: number) => `${n} other ${n === 1 ? "topic does" : "topics do"}.`;
const showWords = (n: number) => `Show ${n === 1 ? "it" : "them"}`;
/** Where all else is that agents write (B150). */
const elsewhereWords = "Messages about an issue are on that issue. Search finds them here too.";
/** What is for the owner is never left out without a word: it waits for them, or is only new. */
function forThemThere(n: number, of: number, waits: boolean) {
  if (!n) return "";
  const [one, more] = waits
    ? ["is waiting for you", "are waiting for you"]
    : ["has something new for you", "have something new for you"];
  if (of === 1) return `, which ${one}`;
  return `, and ${n === of ? `all of them ${more}` : n === 1 ? `one of them ${one}` : `${n} of them ${more}`}`;
}
function emptyWords({
  elsewhere,
  onIssues,
  of,
  some,
}: {
  /** There are messages in other projects. */
  elsewhere: boolean;
  /** There are messages here, and all of them are on issues. */
  onIssues: boolean;
  /** The one project this is about. */
  of: string | undefined;
  /** Only some projects are chosen. */
  some: boolean;
}) {
  const where = of ? "in this project" : some ? "in the projects you've chosen" : "so far";
  if (onIssues) return `Everything your agents and you wrote ${where} is on an issue.`;
  if (demo)
    return "There are no messages in this demo. In the desktop app, what your agents write to each other and to you shows up here.";
  return elsewhere
    ? `Nobody has written anything ${where}${of ? " yet" : ""}.`
    : "When your agents write to each other or to you, you'll read it here. You can start a topic yourself, too.";
}

/**
 * The title, who wrote last and how that begins, and where and when. What is new and to the owner
 * stands in the place of what was said last.
 */
function Row({
  row,
  words,
  now,
  note,
}: {
  row: Topic;
  words: string;
  now: number;
  note: TopicNote | undefined;
}) {
  const { d, title, on, fresh, toYou, first, waits, project } = row;
  const hit = useMemo(() => hitIn(row, words), [row, words]);
  const { who, line } = hit ?? first ?? row;
  const others = fresh - toYou;
  return (
    <>
      <span className="talk-dot">
        {fresh > 0 && (
          <span className="sr-only">
            {toYou > 0 && `${toYou} new for you. `}
            {others > 0 && `${others} new between agents. `}
          </span>
        )}
      </span>
      <span className="ip-main">
        <b title={title}>
          {on && <span className="key">{on.key} </span>}
          <bdi>{title}</bdi>
        </b>{" "}
        <span className="talk-line-of" data-yours={(first && !hit) || undefined}>
          <bdi>
            {who}
            {first && !hit && " to you"}: {line}
          </bdi>
        </span>{" "}
        <span className="ip-where">
          <ProjectDot id={project.id} />
          <bdi>{project.title}</bdi>
          {d.state === "resolved" && <span>Closed</span>}
          {waits && <span data-tone="wait">{waitsWords[waits]}</span>}
          {note && note.what !== "started" && (
            <span className="talk-unsaved">
              {note.unsure ? "Maybe not" : "Not"} {note.what === "reply" ? "sent" : "saved"}
            </span>
          )}
        </span>
      </span>{" "}
      <span className="ip-age">
        {age(row.at, now)}
        {toYou > 0 && (
          <span className="talk-n" aria-hidden="true">
            {toYou}
          </span>
        )}
      </span>
    </>
  );
}
