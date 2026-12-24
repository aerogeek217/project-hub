import { Lightbulb } from "lucide-react";
import {
  type ComponentProps,
  type DragEvent,
  type FormEvent,
  type ReactNode,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import type { Action, PlanningEntry } from "../../packages/contracts/planning";
import type { Item } from "../../packages/contracts/work";
import type { Becomes } from "../../packages/core/becomes";
import { type Choice, nothingMore } from "../../packages/core/choice";
import { ideaAction } from "../../packages/core/focus";
import { becameWords, type Planned } from "../../packages/core/ideaPage";
import type { MovingRow, NeedRow } from "../../packages/core/now";
import {
  type Column,
  columnsOf,
  doneDays,
  doneHere,
  type IdeaCard,
  ideaWords,
  isLaneHere,
  type LaneHere,
  lanesHere,
  looseWords,
  olderEpics,
  pictureId,
  recentOf,
  startedWords,
  theirsWords,
  whenName,
  withoutWords,
} from "../../packages/core/picture";
import {
  type CardNow,
  countsOf,
  laneList,
  type PictureNow,
  pictureNow,
  placesOfPicture,
  type Stands,
} from "../../packages/core/pictureNow";
import { pictureView, showsAtOnce } from "../../packages/core/pictureView";
import { chipState, stageText } from "../../packages/core/project";
import { freeIdea, reported } from "../../packages/core/report";
import { quoted } from "../../packages/core/requests";
import type { Sends } from "../../packages/core/sends";
import type { TriageRow } from "../../packages/core/triagePage";
import { workspace } from "../../packages/core/work";
import { useBecomingDesk } from "./Becoming";
import { useKept } from "./DiscussionForm";
import { EpicGoing, useEpicsDesk } from "./Epics";
import { focusRow } from "./focusRow";
import { KeepsSize } from "./KeepsSize";
import { MoreMenu } from "./MoreMenu";
import { Named } from "./Said";
import { Config } from "./Settings";
import type { Beside } from "./Shell";
import { LeftOutLine, ProjectDot } from "./TopBar";
import { useFollow } from "./useFollow";
import { useNow } from "./useNow";
import { useRows } from "./useRows";
import { useStill } from "./useStill";

/** What the frame knows and does for the epics. */
export type PictureDesk = {
  entries: PlanningEntry[] | undefined;
  needs: readonly NeedRow[];
  triage: readonly TriageRow[];
  moves: readonly MovingRow[];
  openIdea: (id: string) => void;
  openRequirement: (p: Project, requirement: string) => void;
  plan: (action: Action) => Promise<Planned>;
  sendsFor: (p: Project) => Sends;
  /** Says in the bar that an idea was added, with Undo. */
  added: (p: Project, id: string) => void;
  addedFree: (idea: { id: string; title: string }) => void;
};
type Newer = { on: boolean; show: () => void };
type Head = (newer: Newer) => ReactNode;
type Props = PictureDesk & {
  projects: Project[];
  choice: Choice;
  /** Not there on the page of a project, which is about that alone. */
  showAll: (() => void) | undefined;
  beside: Beside | undefined;
  openItem: (p: Project, item: string) => void;
  head: Head;
};
/** What the owner drags. */
type Held = { kind: "card"; card: CardNow } | { kind: "idea"; idea: IdeaCard & Stands };
/** How many rows a list at the end shows at first, and how many cards a column and the ideas do. */
const rowsShown = 50;
const cardsShown = 30;
const noLists: ReadonlyMap<string, number> = new Map();
const endedWords = (n: number) => `Earlier ideas without a project (${n})`;

/** One clock tick an hour is enough to say what was closed in the last week. */
const hour = 3_600_000;

/**
 * The epics of the chosen projects (W21, B132, B152) in Now, Next, Later and Done, the ideas below,
 * and what belongs to no epic. All of it is worked out in picture.ts. Hub's own Done column goes by
 * what it is: a lane of the owner's own can have that name too.
 */
export function Picture({ projects, choice, showAll, beside, openItem, head, ...desk }: Props) {
  const { entries, needs, triage, moves } = desk;
  const { lanes, stages } = useContext(Config);
  const { doing: placing, become, move, refuse } = useBecomingDesk();
  const { doing: closing, close, reopen } = useEpicsDesk();
  const doing = useMemo(() => new Map([...placing, ...closing]), [placing, closing]);
  const at = Math.floor(useNow() / hour) * hour;
  const [theirs, showTheirs] = useKept("picture:theirs", false);
  /** The lists at the end that are folded open, with how many rows each shows. */
  const [opened, openLists] = useState(noLists);
  const [told, setTold] = useState(sortedTold);
  const [grabbed, hold] = useState<Held>();
  const [moved, setMoved] = useState<string>();
  /** The column or the card what is dragged is over. */
  const [over, setOver] = useState<string>();
  const latest = useMemo(() => {
    const from = { projects, choice, entries, needs, triage, moves, lanes, stages, doing };
    return { ...from, at, view: pictureView(from) };
  }, [projects, choice, entries, needs, triage, moves, lanes, stages, doing, at]);
  // Without an epic there is nothing to plan by yet, so the issues stand there in the open.
  const lists = latest.view.cards.length
    ? opened
    : new Map(opened).set("loose", Math.max(rowsShown, opened.get("loose") ?? 0));
  const isOpen = (p: Project | undefined, id: string) =>
    p ? beside?.project === p.id && beside.item === id : beside?.idea === id;
  /** How many cards of a list are drawn: the first ones, up to the open one and the one that was moved. */
  const besideId =
    beside?.project && beside.item ? pictureId({ id: beside.project }, beside.item) : beside?.idea;
  const most = (name: string, cards: readonly { id: string; closed?: number }[]) =>
    Math.max(
      lists.get(name) ?? (name === laneList(doneHere) ? recentOf(cards, at) : cardsShown),
      ...[moved, besideId].map((one) => cards.findIndex(({ id }) => id === one) + 1),
    );
  const folds = { lists, most, theirs, told };
  // What everything says is as it is now, and while the owner is here it stands where it was (B141).
  const { value, newer, reads, turn, show, within } = useStill(latest, {
    own: showsAtOnce,
    same: (had, now) =>
      placesOfPicture(had.view, folds, had) === placesOfPicture(now.view, folds, now),
    busy: !!grabbed,
  });
  const view = useMemo(() => pictureNow(value.view, latest.view, latest), [value.view, latest]);
  const { projects: chosen, several } = view;
  const count = countsOf(latest.view, theirs, at);
  /** What is dragged, as it is now. */
  const held = grabbed && heldNow(grabbed, view);
  const box = within.ref;
  const loose = useId();
  const laneName = (id: string) => whenName(id, { lanes, stages });
  const follow = useFollow(box);
  useRows(box);

  /** The project as it is now, and not as it was when the page was drawn. */
  const today = (p: Project) => projects.find(({ id }) => id === p.id) ?? p;
  const openHere = (p: Project, id: string) => openItem(today(p), id);
  const open = (row: { project?: Project; of: string }) =>
    row.project ? openHere(row.project, row.of) : desk.openIdea(row.of);
  function drag(what: Held) {
    return {
      draggable: true,
      onDragStart: (e: DragEvent) => {
        e.dataTransfer.effectAllowed = "move";
        // Without any text some systems don't start a drag at all.
        e.dataTransfer.setData(
          "text/plain",
          what.kind === "card" ? what.card.title : what.idea.title,
        );
        hold(what);
      },
      onDragEnd: () => {
        hold(undefined);
        setOver(undefined);
      },
    };
  }
  const drop = (e: DragEvent, go: (what: Held) => void) => {
    e.preventDefault();
    e.stopPropagation();
    // It goes as they picked it up: what has changed since they haven't read.
    if (grabbed) go(grabbed);
    // What the owner did is what the page goes by from here on.
    show();
    hold(undefined);
    setOver(undefined);
  };
  /**
   * A column takes an epic from any other, and an idea as a new epic, but in the owner's own lanes.
   * Nothing starts in Done, and an epic that is dropped there is closed, with what that asks.
   */
  const takes = (lane: string) => {
    if (held?.kind === "card") return !held.card.gone && laneOf(held.card) !== lane;
    return !!held?.idea.item && !held.idea.gone && isLaneHere(lane);
  };
  const onColumn = ({ id: lane, is }: Column) => ({
    "data-over": (over === lane && takes(lane)) || undefined,
    "data-drop":
      held?.kind === "idea"
        ? `An epic under ${laneName(lane)}`
        : is === "done"
          ? "Closes the epic"
          : undefined,
    onDragOver: (e: DragEvent) => {
      if (!held || !takes(lane)) return;
      e.preventDefault();
      if (over !== lane) setOver(lane);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(undefined);
    },
    onDrop: (e: DragEvent) =>
      drop(e, (what) => {
        if (what.kind === "card") return void moveCard(what.card, lane);
        if (isLaneHere(lane)) make(what.idea, { to: "epic", lane });
      }),
  });
  const onCard = (card: CardNow) =>
    held?.kind === "idea" &&
    held.idea.item &&
    !held.idea.gone &&
    !card.gone &&
    laneOf(card) !== doneHere
      ? {
          "data-over": over === card.id || undefined,
          "data-drop":
            held.idea.project?.id === card.project.id
              ? "An issue in this epic"
              : "This epic is in another project",
          onDragOver: (e: DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            if (over !== card.id) setOver(card.id);
          },
          onDrop: (e: DragEvent) =>
            drop(e, (what) => {
              if (what.kind !== "idea" || !what.idea.project) return;
              const { project, of, title } = what.idea;
              if (project.id === card.project.id)
                return make(what.idea, { to: "issue", epic: card.item.id });
              refuse(
                today(project),
                of,
                `${quoted(title, 60)} is an idea in ${quoted(project.title, 60)}, so it can't go in an epic of ${quoted(card.project.title, 60)}.`,
              );
            }),
        }
      : {};
  // Each goes by the project as it is now, and says so when it isn't what the page showed.
  const moveCard = (card: CardNow, lane: string): Promise<unknown> => {
    const { project, item } = card;
    if (lane === doneHere) return Promise.resolve(close(today(project), item.id));
    return laneOf(card) === doneHere
      ? reopen(today(project), item.id, lane)
      : move(today(project), item.id, lane, project);
  };
  function make({ project, of }: IdeaCard, to: Becomes) {
    if (project) void become(today(project), of, to, project);
  }
  /** What the owner folds open or shut changes what they look at, so it is all from now. */
  function fold(change: () => void) {
    change();
    show();
  }
  const list = (name: string) => ({
    shows: lists.get(name) ?? 0,
    show: (rows: number) => fold(() => openLists(new Map(lists).set(name, rows))),
  });

  const more = (name: string, all: readonly { id: string }[], drawn: number) =>
    all.length > drawn && (
      <button
        type="button"
        className="soft issue-more"
        onClick={() => focusRow(box, () => list(name).show(drawn + cardsShown), all[drawn]?.id)}
      >
        Show {Math.min(all.length - drawn, cardsShown)} more
      </button>
    );
  /** In Done those of the last week show, and a button shows the others and hides them again. */
  const older = (cards: readonly CardNow[], drawn: number) => {
    const recent = recentOf(cards, value.at);
    const rest = cards.length - recent;
    const name = laneList(doneHere);
    const open = lists.has(name);
    if (!rest) return null;
    return (
      <>
        {open && more(name, cards, drawn)}
        <button
          type="button"
          className="text-link epic-older"
          aria-expanded={open}
          onClick={() =>
            fold(() => {
              const next = new Map(lists);
              if (open) next.delete(name);
              else next.set(name, recent + cardsShown);
              openLists(next);
            })
          }
        >
          {open ? `Hide ${olderEpics(rest)}` : olderEpics(rest)}
        </button>
      </>
    );
  };
  const shown = theirs ? [...view.ideas, ...view.theirs] : view.ideas;
  const ideasShown = most("ideas", shown);
  const theirsLine =
    theirsWords(latest.view.theirs) ??
    (value.view.theirs.length ? "Show those from agents, which are none now" : undefined);
  const byId = new Map(view.cards.map((card) => [card.id, card]));
  const drawn = columnsOf(value.view.cards, value).map((column) => {
    const cards = column.cards.flatMap(({ id }) => byId.get(id) ?? []);
    const list = laneList(column.id);
    return { ...column, cards, rows: cards.slice(0, most(list, cards)) };
  });
  const itemRow = ({ project, item, key, title, gone, moved }: (typeof view.loose)[number]) => (
    <ItemRow
      {...{ project, item, title, several, gone, moved }}
      label={key}
      current={isOpen(project, item.id)}
      open={openItem}
    />
  );
  return (
    <section className="issues-page" aria-label="Issues" {...within}>
      {head({ on: newer, show })}
      <div className="big-picture">
        {showAll && view.left !== undefined && (
          <LeftOutLine words={view.left || nothingMore} all={showAll} />
        )}
        <div className="picture-body">
          <div className="epic-lanes" data-lanes={drawn.length}>
            {drawn.map(({ rows, ...column }) => {
              const { id, is, name, cards } = column;
              return (
                <section
                  key={id}
                  className="epic-lane"
                  aria-label={name}
                  data-column={id}
                  data-is={is}
                  {...onColumn(column)}
                >
                  <h2>
                    {name} <span>{count.columns.get(id) ?? 0}</span>
                  </h2>
                  {rows.map((card) => (
                    <EpicCard
                      key={card.id}
                      card={card}
                      several={several}
                      current={isOpen(card.project, card.item.id)}
                      held={held?.kind === "card" && held.card.id === card.id}
                      open={() => openHere(card.project, card.item.id)}
                      lanes={lanesHere.map((lane) => ({ id: lane, name: laneName(lane) }))}
                      move={(lane, button) => {
                        show();
                        setMoved(card.id);
                        void follow(card.id, [button, ".pick"], () => moveCard(card, lane));
                      }}
                      close={() => {
                        show();
                        setMoved(card.id);
                        close(today(card.project), card.item.id);
                      }}
                      {...drag({ kind: "card", card })}
                      on={onCard(card)}
                    />
                  ))}
                  {!rows.length && (
                    <p className="epic-none">
                      {is === "lane" ? (
                        <>
                          Nothing here.<span> Drag an epic or an idea in.</span>
                        </>
                      ) : cards.length ? (
                        `Nothing was closed in the last ${doneDays} days.`
                      ) : (
                        "Nothing yet."
                      )}
                    </p>
                  )}
                  {is === "lane"
                    ? more(laneList(id), cards, rows.length)
                    : older(cards, rows.length)}
                </section>
              );
            })}
          </div>
          {!view.cards.length && view.loose.length > 0 && (
            <section className="picture-loose" aria-labelledby={loose}>
              <h2 id={loose}>
                Issues <span>{count.loose}</span>
              </h2>
              <p className="dim">
                An epic groups the issues that work towards one goal. Drag an idea into Now, Next or
                Later to start one.
              </p>
              <Rows rows={view.loose} {...list("loose")}>
                {itemRow}
              </Rows>
            </section>
          )}
          <Ideas
            projects={chosen}
            today={today}
            choice={choice}
            count={count.ideas}
            desk={desk}
            sorted={told ? undefined : view.sorted}
            tell={() => {
              tellSorted();
              fold(() => setTold(true));
            }}
            line={
              theirsLine && (
                <label className="ideas-theirs">
                  <input
                    type="checkbox"
                    checked={theirs}
                    onChange={(e) => fold(() => showTheirs(e.target.checked))}
                  />
                  {theirsLine}
                </label>
              )
            }
          >
            {shown.length ? (
              <ul className="idea-cards">
                {shown.slice(0, ideasShown).map((idea) => (
                  <li
                    key={idea.id}
                    className="idea-card"
                    data-row={idea.id}
                    data-keeps
                    data-current={isOpen(idea.project, idea.of) || undefined}
                    data-held={(held?.kind === "idea" && held.idea.id === idea.id) || undefined}
                    {...(idea.item && !idea.gone ? drag({ kind: "idea", idea }) : {})}
                  >
                    <Lightbulb size={16} aria-hidden="true" />
                    <div>
                      <button
                        type="button"
                        className="pick"
                        data-pick
                        data-nav={`item:${idea.of}`}
                        aria-current={isOpen(idea.project, idea.of) || undefined}
                        aria-disabled={idea.gone}
                        onClick={() => idea.gone || open(idea)}
                      >
                        <bdi>{idea.title}</bdi>
                      </button>
                      <IdeaWhere idea={idea} several={several} />
                      {idea.waits && <p className="waits">Waiting for you</p>}
                      {idea.moved && <p className="moved">{idea.moved}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="dim">No ideas yet. Write one down, however rough.</p>
            )}
            {more("ideas", shown, ideasShown)}
          </Ideas>
          <div className="picture-end">
            <End
              words={withoutWords}
              count={count.without}
              rows={view.without}
              {...list("without")}
              hint="Open one to give it an epic."
            >
              {({ project, view, key, title, met, gone, moved }) => (
                <>
                  <button
                    type="button"
                    className="pick"
                    data-pick
                    data-nav={`requirement:${view.record.id}`}
                    aria-disabled={gone}
                    onClick={() => gone || desk.openRequirement(today(project), view.record.id)}
                  >
                    <span className="key">{key}</span> <bdi>{title}</bdi>
                  </button>
                  <small>{moved ?? met}</small>
                  {several && <Whose project={project} />}
                </>
              )}
            </End>
            <End words={endedWords} count={count.ended} rows={view.ended} {...list("ended")}>
              {(row) => {
                const { short, name } = becameWords(row.ended, projects);
                return (
                  <>
                    <button
                      type="button"
                      className="pick"
                      data-pick
                      data-nav={`item:${row.id}`}
                      onClick={() => desk.openIdea(row.id)}
                    >
                      <bdi>{row.title}</bdi>
                    </button>
                    <small>
                      <Named text={short} name={name} />
                    </small>
                  </>
                );
              }}
            </End>
            {view.cards.length > 0 && (
              <End words={looseWords} count={count.loose} rows={view.loose} {...list("loose")}>
                {itemRow}
              </End>
            )}
          </div>
        </div>
      </div>
      <KeepsSize box={box} on={reads} turn={turn} />
    </section>
  );
}
/** The lane an epic is in, wherever it stands. */
const laneOf = (card: CardNow) => card.lane ?? card.column;
function heldNow(held: Held, { cards, ideas, theirs }: PictureNow): Held {
  if (held.kind === "card")
    return { ...held, card: cards.find(({ id }) => id === held.card.id) ?? held.card };
  const idea = [...ideas, ...theirs].find(({ id }) => id === held.idea.id);
  return { ...held, idea: idea ?? held.idea };
}

const Whose = ({ project }: { project: Project }) => (
  <small className="whose">
    <ProjectDot id={project.id} /> <bdi>{project.title}</bdi>
  </small>
);

function EpicCard({
  card,
  several,
  current,
  held,
  open,
  lanes,
  move,
  close,
  on,
  ...drag
}: {
  card: CardNow;
  several: boolean;
  current: boolean;
  held: boolean;
  open: () => void;
  lanes: { id: LaneHere; name: string }[];
  /** To another lane, where one that is closed is opened again. */
  move: (lane: LaneHere, button: string) => void;
  close: () => void;
  /** What it does with an idea that is dragged over it. */
  on: object;
  draggable: boolean;
  onDragStart: (e: DragEvent) => void;
  onDragEnd: () => void;
}) {
  const { project, item, title, total, done, agents, gone, moved, starts } = card;
  const over = card.column === doneHere;
  const closed = laneOf(card) === doneHere;
  const now = lanes.find(({ id }) => id === "Now");
  return (
    <article
      className="epic-card"
      data-row={card.id}
      data-keeps
      data-done={over || undefined}
      data-current={current || undefined}
      data-held={held || undefined}
      {...drag}
      draggable={!gone}
      {...on}
    >
      <div className="epic-top">
        <h3>
          <button
            type="button"
            className="pick"
            data-pick
            data-nav={`item:${item.id}`}
            aria-current={current || undefined}
            aria-disabled={gone}
            onClick={() => gone || open()}
          >
            <bdi>{title}</bdi>
          </button>
        </h3>
        {!gone && (
          <MoreMenu
            label={`More for ${title}`}
            choices={[
              ...lanes
                .filter(({ id }) => id !== laneOf(card))
                .map(({ id, name }) => ({
                  id,
                  name: closed ? `Open again under ${name}` : `Move to ${name}`,
                  run: () => move(id, ".more-menu>button"),
                })),
              ...(closed ? [] : [{ id: "close", name: "Close epic", run: close }]),
            ]}
          />
        )}
      </div>
      <div className="epic-says">
        {several && (
          <p className="dim epic-where">
            <ProjectDot id={project.id} /> <bdi>{project.title}</bdi>
          </p>
        )}
        {total > 0 && (
          <div className="epic-bar" aria-hidden="true">
            <i style={{ width: `${Math.round((done / total) * 100)}%` }} />
          </div>
        )}
        <p>
          <EpicGoing going={card} works={!starts && !closed} over={over} />
        </p>
        {moved && <p className="moved">{moved}</p>}
        {starts && !closed && (
          <p className="epic-starts">
            <span>
              <Named text={startedWords(agents) ?? ""} name={agents} />
            </span>
            {now && laneOf(card) !== now.id && (
              <button type="button" className="soft" onClick={() => move("Now", ".pick")}>
                Move to {now.name}
              </button>
            )}
          </p>
        )}
      </div>
    </article>
  );
}

/** Where an idea is and whom it came from. */
function IdeaWhere({ idea, several }: { idea: IdeaCard; several: boolean }) {
  const { at, from } = ideaWords(idea);
  const { project } = idea;
  return (
    <p className="dim">
      {project && <ProjectDot id={project.id} />}
      <span>
        {at}
        {several && project && idea.key && (
          <>
            {", "}
            <bdi>{project.title}</bdi>
          </>
        )}
        {from && (
          <>
            {", "}
            <Named text={from} name={idea.from} />
          </>
        )}
      </span>
    </p>
  );
}

const sortedKey = "hub.sorted.v1";
/** Whether the owner closed what Hub says about sorting Later. Closed once, it is for every project. */
function sortedTold() {
  try {
    return !!localStorage.getItem(sortedKey);
  } catch {
    return false;
  }
}
function tellSorted() {
  try {
    localStorage.setItem(sortedKey, "told");
  } catch {
    // Storage blocked: it stays closed until the page is left.
  }
}
/** The ideas under the columns, with the field that writes one down (H38). */
function Ideas({
  count,
  sorted,
  tell,
  line,
  children,
  ...add
}: ComponentProps<typeof AddIdea> & {
  count: number;
  /** What Hub kept as ideas when it was updated, until the owner has closed it. */
  sorted: string | undefined;
  tell: () => void;
  line: ReactNode;
  children: ReactNode;
}) {
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <section className="picture-ideas" aria-labelledby={title}>
      <div className="ideas-head">
        <h2 id={title} ref={heading} tabIndex={-1}>
          Ideas <span>{count}</span>
        </h2>
        <p className="dim">Agents don't work on these until you plan them.</p>
        <AddIdea {...add} />
      </div>
      {sorted && (
        <p className="sorted-note">
          {sorted}{" "}
          <button
            type="button"
            className="text-link"
            onClick={() => {
              tell();
              heading.current?.focus();
            }}
          >
            Got it
          </button>
        </p>
      )}
      {line}
      {children}
    </section>
  );
}

/** Adds an idea from one line. All else about it can come later, or never. */
function AddIdea({
  projects,
  today,
  choice,
  desk: { plan, sendsFor, added, addedFree },
}: {
  projects: Project[];
  today: (p: Project) => Project;
  choice: Choice;
  desk: PictureDesk;
}) {
  const [what, type] = useKept("picture:idea", "");
  const typed = useRef(what);
  typed.current = what;
  const [at, setAt] = useState<string>("");
  const [error, say] = useState("");
  const [busy, wait] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const several = projects.length > 1;
  // The field is for the project that is chosen, and for one of several only once they say so.
  const to = several ? projects.find((p) => p.id === at) : projects[0];
  async function add(e: FormEvent) {
    e.preventDefault();
    if (!what.trim() || busy) return field.current?.focus();
    const text = { what, should: "", steps: "", more: "", first: false };
    wait(true);
    try {
      if (to) {
        const action = ideaAction(reported("idea", text));
        const sent = await sendsFor(today(to)).send(() => ({ action }));
        if (!sent.ok) return say(sent.text);
        added(sent.project, sent.requestId);
      } else {
        const idea = freeIdea(text);
        const sent = await plan(idea);
        if (!sent.ok) return say(sent.text);
        addedFree({ id: sent.entry.requestId, title: idea.title });
      }
      say("");
      // What was typed while this one was saved is the next one.
      if (typed.current === what) type("");
    } finally {
      wait(false);
      field.current?.focus();
    }
  }
  return (
    <form className="idea-add" onSubmit={(e) => void add(e)}>
      <input
        ref={field}
        aria-label="Add an idea"
        placeholder="Add an idea"
        value={what}
        onChange={(e) => type(e.target.value)}
      />
      {several && (
        <select
          aria-label="Project of the idea"
          value={to?.id ?? ""}
          onChange={(e) => setAt(e.target.value)}
        >
          <option value="">No project yet</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      )}
      <button type="submit" aria-disabled={busy || undefined}>
        Add
      </button>
      {error && <p role="alert">{error}</p>}
      {choice.size > 1 && !to && (
        <p className="dim">You'll see it here when you show all projects.</p>
      )}
    </form>
  );
}

/** A list that is folded until the owner wants it. It isn't there when it would be empty. */
function End<Row extends { id: string }>({
  words,
  count,
  rows,
  shows,
  show,
  hint,
  children,
}: {
  words: (n: number) => string;
  /** How many there are now, whatever still stands here. */
  count: number;
  rows: readonly Row[];
  /** How many rows show, which is none while it is folded. */
  shows: number;
  show: (rows: number) => void;
  hint?: string;
  children: (row: Row) => ReactNode;
}) {
  if (!rows.length) return null;
  return (
    <details
      open={shows > 0}
      onToggle={(e) => {
        const { open } = e.currentTarget;
        if (open !== shows > 0) show(open ? rowsShown : 0);
      }}
    >
      <summary>{words(count)}</summary>
      {hint && <p className="dim">{hint}</p>}
      <Rows {...{ rows, shows, show, children }} />
    </details>
  );
}
function Rows<Row extends { id: string }>({
  rows,
  shows,
  show,
  children,
}: {
  rows: readonly Row[];
  shows: number;
  show: (rows: number) => void;
  children: (row: Row) => ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  return (
    <>
      <ul className="end-rows" ref={list}>
        {rows.slice(0, shows).map((row) => (
          <li key={row.id} data-row={row.id} data-keeps>
            {children(row)}
          </li>
        ))}
      </ul>
      {shows > 0 && rows.length > shows && (
        <button
          type="button"
          className="soft issue-more"
          onClick={() => focusRow(list, () => show(shows + rowsShown), rows[shows]?.id)}
        >
          Show {Math.min(rows.length - shows, rowsShown)} more
        </button>
      )}
    </>
  );
}
/** Amber where it waits for the owner, as in the list and on the board. */
const toneOf = (...of: Parameters<typeof chipState>) =>
  chipState(...of) === "waiting" ? "wait" : undefined;
function ItemRow({
  project,
  item,
  label,
  title,
  several,
  current,
  open,
  gone,
  moved,
}: Stands & {
  project: Project;
  item: Item;
  label: string | undefined;
  title: string;
  several: boolean;
  current: boolean;
  open: (p: Project, item: string) => void;
}) {
  const { items } = workspace(project);
  return (
    <>
      <button
        type="button"
        className="pick"
        data-pick
        data-nav={`item:${item.id}`}
        aria-current={current || undefined}
        aria-disabled={gone}
        onClick={() => gone || open(project, item.id)}
      >
        <span className="key">{label}</span> <bdi>{title}</bdi>
      </button>
      <small data-tone={gone ? undefined : toneOf(item, items)}>
        {gone ? moved : [stageText(item, items), moved].filter(Boolean).join(", ")}
      </small>
      {several && <Whose project={project} />}
    </>
  );
}
