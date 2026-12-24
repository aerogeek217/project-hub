import { Ellipsis, Lightbulb } from "lucide-react";
import {
  type ComponentProps,
  type DragEvent,
  type FormEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import type { Action, PlanningEntry } from "../../packages/contracts/planning";
import { display } from "../../packages/contracts/preferences";
import type { Item } from "../../packages/contracts/work";
import type { Becomes } from "../../packages/core/becomes";
import { type Choice, nothingMore } from "../../packages/core/choice";
import { ideaAction } from "../../packages/core/focus";
import { becameWords, type Planned } from "../../packages/core/ideaPage";
import type { MovingRow, NeedRow } from "../../packages/core/now";
import {
  type Card,
  columnsOf,
  doneWords,
  type IdeaCard,
  ideaWords,
  isLaneHere,
  issuesWords,
  type LaneHere,
  lanesHere,
  looseWords,
  overWords,
  sizeWords,
  theirsWords,
  waitsForYou,
  withoutWords,
  worksWords,
} from "../../packages/core/picture";
import { pictureView, seenOf, showsAtOnce } from "../../packages/core/pictureView";
import { stageText } from "../../packages/core/project";
import { freeIdea, reported } from "../../packages/core/report";
import { quoted } from "../../packages/core/requests";
import { facts } from "../../packages/core/rollup";
import type { Sends } from "../../packages/core/sends";
import type { TriageRow } from "../../packages/core/triagePage";
import { workspace } from "../../packages/core/work";
import { useBecomingDesk } from "./Becoming";
import { useKept } from "./DiscussionForm";
import { Named } from "./Said";
import { Config } from "./Settings";
import type { Beside } from "./Shell";
import { LeftOutLine, ProjectDot } from "./TopBar";
import { usePopup } from "./usePopup";
import { useStill } from "./useStill";

/** What the frame knows and does for the big picture. */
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
type Head = (hint: ReactNode, size: string, newer: Newer) => ReactNode;
type Props = PictureDesk & {
  projects: Project[];
  choice: Choice;
  showAll: () => void;
  beside: Beside | undefined;
  openItem: (p: Project, item: string) => void;
  head: Head;
};
/** What the owner drags. */
type Held = { kind: "card"; card: Card } | { kind: "idea"; idea: IdeaCard };
const typing = "input:not([type=checkbox]), textarea, select, [contenteditable=true]";
/** How many rows a list at the end shows at first. */
const rowsShown = 50;
const nobody: ReadonlySet<string> = new Set();
const noLists: ReadonlyMap<string, number> = new Map();
const endedWords = (n: number) =>
  `What became of ${n} ${n === 1 ? "idea" : "ideas"} with no project`;

/**
 * The big picture of the chosen projects (W21, B132): what each is heading for in Now, Next and
 * Later, the ideas below, and what belongs to no epic. All of it is worked out in picture.ts.
 */
export function Picture({ projects, choice, showAll, beside, openItem, head, ...desk }: Props) {
  const { entries, needs, triage, moves } = desk;
  const { lanes } = useContext(Config);
  const { doing, become, move, refuse } = useBecomingDesk();
  const [cardsOpen, openCards] = useKept("picture:open", nobody);
  const [theirs, showTheirs] = useKept("picture:theirs", false);
  /** The lists at the end that are folded open, with how many rows each shows. */
  const [lists, openLists] = useState(noLists);
  const [told, setTold] = useState(sortedTold);
  const [held, hold] = useState<Held>();
  /** The column or the card what is dragged is over. */
  const [over, setOver] = useState<string>();
  const latest = useMemo(() => {
    const from = { projects, choice, entries, needs, triage, moves, lanes, doing };
    return { ...from, view: pictureView(from) };
  }, [projects, choice, entries, needs, triage, moves, lanes, doing]);
  const folds = { cards: cardsOpen, lists, theirs, told };
  const { value, newer, show, within } = useStill(latest, {
    own: showsAtOnce,
    same: (had, now) => seenOf(had.view, folds, had) === seenOf(now.view, folds, now),
    busy: !!held,
  });
  const { view } = value;
  const { projects: chosen, several } = view;
  const box = within.ref;
  const laneName = (id: string) => display(lanes, id);
  /** A card the menu moved is drawn in another column, and the focus goes with it, there and back. */
  const follow = useRef<{ card: string; done?: true }>(undefined);
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    const { card, done } = follow.current ?? {};
    if (!card) return;
    if (done) follow.current = undefined;
    // The owner can be somewhere else by now.
    if (document.activeElement && document.activeElement !== document.body) return;
    box.current
      ?.querySelector<HTMLElement>(`[data-row="${CSS.escape(card)}"] .epic-menu>button`)
      ?.focus();
  });
  const pressed = useRef<(e: KeyboardEvent) => void>(undefined);
  pressed.current = (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (e.key !== "j" && e.key !== "k") return;
    const target = e.target as HTMLElement;
    if (target.closest(`${typing}, .issue-panel, .popup`)) return;
    if (document.querySelector("dialog[open]") || box.current?.closest("[inert]")) return;
    const rows = [...(box.current?.querySelectorAll<HTMLElement>("[data-pick]") ?? [])].filter(
      (row) => row.offsetParent,
    );
    const on = target.closest("[data-row]")?.querySelector<HTMLElement>("[data-pick]");
    const at = rows.indexOf(
      target.closest<HTMLElement>("[data-pick]") ??
        on ??
        box.current?.querySelector<HTMLElement>("[data-pick][aria-current]") ??
        target,
    );
    const next = rows[at < 0 ? 0 : at + (e.key === "j" ? 1 : -1)];
    e.preventDefault();
    next?.focus();
    next?.scrollIntoView({ block: "nearest" });
  };
  useEffect(() => {
    const heard = (e: KeyboardEvent) => pressed.current?.(e);
    window.addEventListener("keydown", heard);
    return () => window.removeEventListener("keydown", heard);
  }, []);

  const isOpen = (p: Project | undefined, id: string) =>
    p ? beside?.project === p.id && beside.item === id : beside?.idea === id;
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
    if (held) go(held);
    // What the owner did is what the page goes by from here on.
    show();
    hold(undefined);
    setOver(undefined);
  };
  /** A column takes an epic from any other, and an idea as a new epic, but in the owner's own lanes. */
  const takes = (lane: string) =>
    held?.kind === "card" ? held.card.column !== lane : !!held?.idea.item && isLaneHere(lane);
  const onColumn = (lane: string) => ({
    "data-over": (over === lane && takes(lane)) || undefined,
    "data-drop": held?.kind === "idea" ? `An epic under ${laneName(lane)}` : undefined,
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
  const onCard = (card: Card) =>
    held?.kind === "idea" && held.idea.item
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
  const moveCard = ({ project, item }: Card, lane: string) =>
    move(today(project), item.id, lane, project);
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

  const shown = theirs ? [...view.ideas, ...view.theirs] : view.ideas;
  const theirsLine = theirsWords(view.theirs);
  const drawn = columnsOf(view.cards, value.lanes);
  const size = sizeWords({ cards: view.cards, ideas: shown });
  return (
    <section className="issues-page" aria-label="Issues" {...within}>
      {head(<bdi>{view.hint}</bdi>, size, { on: newer, show })}
      <div className="big-picture">
        {view.left !== undefined && <LeftOutLine words={view.left || nothingMore} all={showAll} />}
        <div className="picture-body">
          <div className="epic-lanes" data-lanes={drawn.length}>
            {drawn.map(({ id, name, cards }) => (
              <section key={id} className="epic-lane" aria-label={name} {...onColumn(id)}>
                <h2>
                  {name} <span>{cards.length}</span>
                </h2>
                {cards.map((card) => (
                  <EpicCard
                    key={card.id}
                    card={card}
                    several={several}
                    current={isOpen(card.project, card.item.id)}
                    unfolded={cardsOpen.has(card.id)}
                    unfold={(on) =>
                      fold(() => {
                        const next = new Set(cardsOpen);
                        if (on) next.add(card.id);
                        else next.delete(card.id);
                        openCards(next);
                      })
                    }
                    held={held?.kind === "card" && held.card.id === card.id}
                    open={() => openHere(card.project, card.item.id)}
                    openIssue={(item) => openHere(card.project, item)}
                    isOpen={(item) => isOpen(card.project, item)}
                    lanes={lanesHere.map((lane) => ({ id: lane, name: laneName(lane) }))}
                    move={async (lane) => {
                      follow.current = { card: card.id };
                      show();
                      await moveCard(card, lane);
                      // By now it stands where it stays, which is where it was if it wasn't saved.
                      if (follow.current?.card !== card.id) return;
                      follow.current.done = true;
                      draw();
                    }}
                    {...drag({ kind: "card", card })}
                    on={onCard(card)}
                  />
                ))}
                {!cards.length && (
                  <p className="epic-none">
                    Nothing here.<span> Drag an epic or an idea in.</span>
                  </p>
                )}
              </section>
            ))}
          </div>
          <Ideas
            projects={chosen}
            today={today}
            choice={choice}
            count={shown.length}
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
                {shown.map((idea) => (
                  <li
                    key={idea.id}
                    className="idea-card"
                    data-row={idea.id}
                    data-current={isOpen(idea.project, idea.of) || undefined}
                    data-held={(held?.kind === "idea" && held.idea.id === idea.id) || undefined}
                    {...(idea.item ? drag({ kind: "idea", idea }) : {})}
                  >
                    <Lightbulb size={16} aria-hidden="true" />
                    <div>
                      <button
                        type="button"
                        className="pick"
                        data-pick
                        data-nav={`item:${idea.of}`}
                        aria-current={isOpen(idea.project, idea.of) || undefined}
                        onClick={() => open(idea)}
                      >
                        <bdi>{idea.title}</bdi>
                      </button>
                      <IdeaWhere idea={idea} several={several} />
                      {idea.waits && <p className="waits">Waits for you</p>}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="dim">No ideas yet. Write one down, however rough.</p>
            )}
          </Ideas>
          <div className="picture-end">
            <End words={overWords} rows={view.over} {...list("over")}>
              {({ project, item, key, title }) => (
                <ItemRow
                  project={project}
                  item={item}
                  label={key}
                  title={title}
                  several={several}
                  current={isOpen(project, item.id)}
                  open={openItem}
                />
              )}
            </End>
            <End
              words={withoutWords}
              rows={view.without}
              {...list("without")}
              hint="Each opens on the page of its project, where you can give it an epic."
            >
              {({ project, view, key, title, met }) => (
                <>
                  <button
                    type="button"
                    className="pick"
                    data-pick
                    data-nav={`requirement:${view.record.id}`}
                    onClick={() => desk.openRequirement(today(project), view.record.id)}
                  >
                    <span className="key">{key}</span> <bdi>{title}</bdi>
                  </button>
                  <small>{met}</small>
                  {several && <Whose project={project} />}
                </>
              )}
            </End>
            <End words={endedWords} rows={view.ended} {...list("ended")}>
              {(row) => {
                const { short, name } = becameWords(row.ended, value.projects);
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
            <End words={looseWords} rows={view.loose} {...list("loose")}>
              {({ project, item, key, title }) => (
                <ItemRow
                  project={project}
                  item={item}
                  label={key}
                  title={title}
                  several={several}
                  current={isOpen(project, item.id)}
                  open={openItem}
                />
              )}
            </End>
          </div>
        </div>
      </div>
    </section>
  );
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
  unfolded,
  unfold,
  held,
  open,
  openIssue,
  isOpen,
  lanes,
  move,
  on,
  ...drag
}: {
  card: Card;
  several: boolean;
  current: boolean;
  unfolded: boolean;
  unfold: (on: boolean) => void;
  held: boolean;
  open: () => void;
  openIssue: (item: string) => void;
  isOpen: (item: string) => boolean;
  lanes: { id: LaneHere; name: string }[];
  move: (lane: LaneHere) => void;
  /** What it does with an idea that is dragged over it. */
  on: object;
  draggable: boolean;
  onDragStart: (e: DragEvent) => void;
  onDragEnd: () => void;
}) {
  const { project, item, key, title, part, issues, done, met, waits, agents } = card;
  const { items } = workspace(project);
  const list = useId();
  const count = issuesWords(issues.length);
  const works = worksWords(agents);
  return (
    <article
      className="epic-card"
      data-row={card.id}
      data-current={current || undefined}
      data-held={held || undefined}
      {...drag}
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
            onClick={open}
          >
            <bdi>{title}</bdi>
          </button>
        </h3>
        <CardMenu title={title} at={card.column} lanes={lanes} move={move} />
      </div>
      <p className="dim epic-where">
        <ProjectDot id={project.id} />
        <span>
          {key}
          {several && (
            <>
              {key && " · "}
              <bdi>{project.title}</bdi>
            </>
          )}
          {part && (
            <>
              {(key || several) && " · "}part of <bdi>{part}</bdi>
            </>
          )}
        </span>
      </p>
      {issues.length ? (
        <div className="epic-done">
          <div className="epic-bar" aria-hidden="true">
            <i style={{ width: `${Math.round((done / issues.length) * 100)}%` }} />
          </div>
          <span>{doneWords(card)}</span>
        </div>
      ) : (
        <p className="dim">No issues yet</p>
      )}
      {met && <p className="dim">{met}</p>}
      {waits > 0 && <p className="waits">{waitsForYou(waits)}</p>}
      {works && (
        <p className="works">
          <Named text={works} name={agents} />
        </p>
      )}
      {issues.length > 0 && (
        <button
          type="button"
          className="epic-fold"
          aria-expanded={unfolded}
          aria-controls={list}
          aria-label={`${count} in ${title}`}
          onClick={() => unfold(!unfolded)}
        >
          <span aria-hidden="true">{unfolded ? "−" : "+"}</span> {count}
        </button>
      )}
      {issues.length > 0 && (
        <ul className="epic-rows" id={list} hidden={!unfolded}>
          {unfolded &&
            issues.map((one) => (
              <li key={one.id}>
                <button
                  type="button"
                  className="pick"
                  data-pick
                  data-nav={`item:${one.id}`}
                  aria-current={isOpen(one.id) || undefined}
                  onClick={() => openIssue(one.id)}
                >
                  <span className="key">{facts(project).keys.get(one.id)}</span>{" "}
                  <bdi>{one.title}</bdi>
                </button>
                <small>{stageText(one, items)}</small>
              </li>
            ))}
        </ul>
      )}
    </article>
  );
}

/** Moves a card without dragging it. */
function CardMenu({
  title,
  at,
  lanes,
  move,
}: {
  title: string;
  at: string;
  lanes: { id: LaneHere; name: string }[];
  move: (lane: LaneHere) => void;
}) {
  const { open, setOpen, box, toggle, pick } = usePopup();
  const id = useId();
  return (
    <div className="epic-menu" ref={box}>
      <button
        type="button"
        ref={toggle}
        aria-label={`Move ${title}`}
        title="Move"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Ellipsis size={17} aria-hidden="true" />
      </button>
      <ul id={id} className="popup" hidden={!open}>
        {lanes
          .filter((lane) => lane.id !== at)
          .map((lane) => (
            <li key={lane.id}>
              <button type="button" onClick={() => pick(() => move(lane.id))}>
                Move to {lane.name}
              </button>
            </li>
          ))}
      </ul>
    </div>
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
            {" · "}
            <bdi>{project.title}</bdi>
          </>
        )}
        {from && (
          <>
            {" · "}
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
        <p className="dim">Not planned, so no agent works on them.</p>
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
        <p className="dim">You see it here once all projects are shown.</p>
      )}
    </form>
  );
}

/** A list that is folded until the owner wants it. It isn't there when it would be empty. */
function End<Row extends { id: string }>({
  words,
  rows,
  shows,
  show,
  hint,
  children,
}: {
  words: (n: number) => string;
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
      <summary>{words(rows.length)}</summary>
      {hint && <p className="dim">{hint}</p>}
      <ul className="end-rows">
        {rows.slice(0, shows).map((row) => (
          <li key={row.id} data-row={row.id}>
            {children(row)}
          </li>
        ))}
      </ul>
      {shows > 0 && rows.length > shows && (
        <button type="button" className="text-link" onClick={() => show(shows + rowsShown)}>
          Show more
        </button>
      )}
    </details>
  );
}
function ItemRow({
  project,
  item,
  label,
  title,
  several,
  current,
  open,
}: {
  project: Project;
  item: Item;
  label: string | undefined;
  title: string;
  several: boolean;
  current: boolean;
  open: (p: Project, item: string) => void;
}) {
  return (
    <>
      <button
        type="button"
        className="pick"
        data-pick
        data-nav={`item:${item.id}`}
        aria-current={current || undefined}
        onClick={() => open(project, item.id)}
      >
        <span className="key">{label}</span> <bdi>{title}</bdi>
      </button>
      <small>{stageText(item, workspace(project).items)}</small>
      {several && <Whose project={project} />}
    </>
  );
}
