import { ArrowLeft, Plus } from "lucide-react";
import { type ReactNode, useDeferredValue, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { type Choice, chosenOnly, leftOutWords, nothingMore } from "../../packages/core/choice";
import type { CrewInput } from "../../packages/core/crew";
import { agentName } from "../../packages/core/requests";
import {
  agentsIn,
  findTopics,
  hitIn,
  namesFor,
  ownIn,
  type Topic,
  type TopicFilter,
  type TopicShow,
  type Waiting,
  waitsWords,
} from "../../packages/core/topics";
import { demo, discuss } from "./catalog";
import { refusalWords } from "./DiscussionForm";
import { ListRow, usePlace, useRows } from "./ListAndPane";
import type { Page } from "./Shell";
import { LeftOutLine, ProjectDot } from "./TopBar";
import { NewTopic } from "./TopicForms";
import { type Aim, TopicPane } from "./TopicPane";
import { age } from "./time";
import { useSame } from "./useCrew";
import { useStill } from "./useStill";
import type { Topics } from "./useTopics";
import "./messages.css";

/**
 * Messages (B135, W21): what agents and the owner write to each other in all projects, as topics on
 * the left, with one of them beside the list. The list and the pane are those of the Inbox.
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
  /** Adds a project to the ones that are chosen, when a topic of it opens. */
  include: (project: string) => void;
  topics: Topics;
  /** What waits for the owner, as the Inbox has it. */
  waiting: readonly Waiting[];
  crew: CrewInput;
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
const newTopic = "new";
/** More rows than anyone reads take time to draw. */
const atOnce = 60;
const shows: Record<Exclude<TopicShow, "">, string> = {
  waits: "Waiting for you",
  new: "Unread",
  open: "Open",
  closed: "Closed",
};
const nobody: NonNullable<CrewInput["grants"]> = [];
const count = (n: number) => `${n} ${n === 1 ? "topic" : "topics"}`;

export function Messages(props: MessagesProps) {
  const { crumbs, page, projects, choice, showAll, include, topics, waiting, crew, now } = props;
  const [filter, setFilter] = useState<TopicFilter>({
    agent: page.agent ?? "",
    show: page.show ?? "",
    words: page.words ?? "",
  });
  const [limit, setLimit] = useState(atOnce);
  const change = (next: Partial<TopicFilter>) => {
    setFilter({ ...filter, ...next });
    setLimit(atOnce);
  };
  const { rows: chosen, left } = useMemo(
    () =>
      chosenOnly(
        topics.rows,
        choice,
        (row) => row.projects.find((id) => choice.has(id)) ?? row.project.id,
      ),
    [topics.rows, choice],
  );
  // Typing doesn't wait for the list.
  const asked = useDeferredValue(filter);
  const found = useMemo(() => findTopics(chosen, asked), [chosen, asked]);
  const [opened] = useState(() => Date.now());
  const latest = useMemo(
    () => ({
      ids: found.map((row) => row.id),
      asked: JSON.stringify([asked, [...choice].sort()]),
      own: ownIn(topics.rows),
      // What was read before the page opened may be old by now, so the first read shows at once.
      read: topics.at > opened,
    }),
    [found, asked, choice, topics.rows, topics.at, opened],
  );
  // The order stays while the owner is here. What a row says is live.
  const {
    value,
    newer,
    show: showNewer,
    within,
  } = useStill(latest, {
    // Nor does anything move when the first one comes.
    own: (had, now) =>
      !had.ids.length || had.asked !== now.asked || had.own !== now.own || had.read !== now.read,
    same: (had, now) => had.ids.join() === now.ids.join(),
  });
  const box = within.ref;
  const byId = useMemo(() => new Map(topics.rows.map((row) => [row.id, row])), [topics.rows]);
  const listed = value.ids.flatMap((id) => byId.get(id) ?? []);
  const drawn = listed.slice(0, limit);

  const place = usePlace(page.id);
  const { narrow, showsPane, showsList } = place;
  // Beside the list there is always one open: the first, until the owner chooses.
  const [first] = drawn;
  if (!place.here && !narrow && first) place.show(first.id);
  const here = place.here ?? (narrow ? undefined : first?.id);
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
        ...(id ? { id } : {}),
        ...(agent ? { agent } : {}),
        ...(show ? { show } : {}),
        ...(words ? { words } : {}),
      });
    },
  });
  const topic = here ? byId.get(here) : undefined;
  topics.prefer(topic?.project.id);
  const talk = topic && topics.talks?.get(topic.project.id);
  const grants = useSame(crew.grants ?? nobody);
  const about = useMemo(
    () => waiting.filter((one) => one.discussion === topic?.id),
    [waiting, topic?.id],
  );
  const agents = useMemo(() => agentsIn(chosen), [chosen]);
  const filtered = !!(filter.agent || filter.show || filter.words.trim());
  const waitsElsewhere = topics.rows.filter((row) => row.waits && !chosen.includes(row)).length;
  const unreadable = topics.failed && !topics.rows.length;
  const can = demo || !!window.portfolio?.discuss;
  const startNew = () => openRow(newTopic, true);
  const rowFor = (id: string) => {
    const row = rows.row(id);
    // Pressed again, it goes to the message with the words once more.
    const onClick = () => {
      if (id === here && filter.words) aimAt(id);
      row.onClick();
    };
    return { ...row, onClick };
  };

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
            <option value="">All topics</option>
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
                : filtered
                  ? `${listed.length} of ${count(chosen.length)}`
                  : count(chosen.length)}
          </span>
          {/* It has its place also while there is nothing new, so nothing moves when it comes. */}
          <button
            type="button"
            className="text-link"
            data-on={newer}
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
        <ul aria-label="Topics">
          {drawn.map((row) => (
            <li key={row.id}>
              <ListRow row={rowFor(row.id)} state={row.fresh > 0 ? "new" : undefined}>
                <Row row={row} words={asked.words} now={now} />
              </ListRow>
            </li>
          ))}
        </ul>
        {listed.length > drawn.length && (
          <button
            type="button"
            className="soft talk-rest"
            onClick={() => {
              setLimit(limit + atOnce);
              // The first of them takes the focus, since the button moves down or goes.
              const next = listed[limit]?.id;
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
        {!listed.length && filtered && chosen.length > 0 && (
          <p className="talk-none">
            No topic matches.{" "}
            <button
              type="button"
              className="text-link"
              onClick={() => {
                change({ agent: "", show: "", words: "" });
                box.current?.querySelector<HTMLElement>("input[type=search]")?.focus();
              }}
            >
              Show all topics
            </button>
          </p>
        )}
        {narrow && !chosen.length && !topics.loading && !topics.failed && (
          <p className="talk-none">{emptyWords(topics.rows.length > 0)}</p>
        )}
        {choice.size > 0 && (
          <LeftOutLine
            words={leftOutWords(left) + waitsThere(waitsElsewhere, left.others) || nothingMore}
            all={showAll}
          />
        )}
      </div>
    </div>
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
                opened={(id, project) => {
                  include(project);
                  setFilter({ agent: "", show: "", words: "" });
                  openRow(id, true);
                }}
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
          told={crew.told}
          waiting={about}
          aim={aim}
          back={goBack}
          update={props.update}
          openItem={props.openItem}
          openMessage={(id, message) =>
            props.go({ kind: "messages", id, message, again: Date.now() })
          }
        />
      );
    if (topics.loading) return null;
    return (
      <aside className="inbox-detail" aria-label="Topic">
        <div className="ip-empty">
          <h2 tabIndex={-1}>
            {unreadable
              ? "Hub couldn't read your messages"
              : here
                ? "Hub can't find this topic"
                : "No messages yet"}
          </h2>
          <p role={unreadable ? "alert" : undefined}>
            {unreadable
              ? "Nothing is lost. They show up here once Hub can read them again."
              : here
                ? "Its project may have been deleted, or Hub couldn't read it just now."
                : emptyWords(topics.rows.length > 0)}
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
      {showsPane && (
        <div className="ip-right" tabIndex={-1}>
          {pane()}
        </div>
      )}
      <div className="ip-after">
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
/** What waits for the owner is never left out without a word. */
function waitsThere(n: number, of: number) {
  if (!n) return "";
  if (of === 1) return ", which is waiting for you";
  return `, and ${n === of ? "all of them are" : n === 1 ? "one of them is" : `${n} of them are`} waiting for you`;
}
function emptyWords(elsewhere: boolean) {
  if (demo)
    return "There are no messages in this demo. In the desktop app, what your agents write to each other and to you shows up here.";
  return elsewhere
    ? "Nobody has written anything in the projects you've chosen."
    : "When your agents write to each other or to you, you'll read it here. You can start a topic yourself, too.";
}

/** The title, who wrote last and how that begins, and where and when. */
function Row({ row, words, now }: { row: Topic; words: string; now: number }) {
  const { d, fresh, waits, project } = row;
  const { who, line } = useMemo(() => hitIn(row, words) ?? row, [row, words]);
  return (
    <>
      <span className="talk-dot">
        {fresh > 0 && <span className="sr-only">{fresh} new. </span>}
      </span>
      <span className="ip-main">
        <b>
          <bdi>{d.subject}</bdi>
        </b>{" "}
        <span className="talk-line-of">
          <bdi>
            {who}: {line}
          </bdi>
        </span>{" "}
        <span className="ip-where">
          <ProjectDot id={project.id} />
          <bdi>{project.title}</bdi>
          {d.state === "resolved" && <span>Closed</span>}
          {waits && <span data-tone="wait">{waitsWords[waits]}</span>}
        </span>
      </span>{" "}
      <span className="ip-age">{age(row.at, now)}</span>
    </>
  );
}
