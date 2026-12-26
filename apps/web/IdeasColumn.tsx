import { ChevronDown, ChevronsLeft, ChevronUp, Plus } from "lucide-react";
import { type DragEvent, type KeyboardEvent, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Choice } from "../../packages/core/choice";
import { type IdeaNow, type IdeasIn, ideaFrom, theirsLine } from "../../packages/core/ideasColumn";
import { oldWords } from "../../packages/core/oldIdeas";
import { AddIdea } from "./AddIdea";
import { useKept } from "./DiscussionForm";
import { focusRow } from "./focusRow";
import { useUnsaved } from "./ideaTyping";
import { MoreMenu } from "./MoreMenu";
import { tell, untell, wasTold } from "./once";
import type { PictureDesk } from "./Picture";
import { Named } from "./Said";
import { ProjectDot } from "./TopBar";
import { agoFrom } from "./time";
import { useNarrow } from "./useNarrow";
import "./ideasColumn.css";

/** How many ideas show at first, and how many more each time. */
const ideasShown = 30;
/** Whether the ideas of agents show that nobody has put to the owner, on every page alike. */
export const useTheirs = () => useKept("picture:theirs", false);
const foldedKey = "hub.ideas.folded.v1";

/** That something about an idea is typed and not saved, which only its panel shows otherwise (B91). */
function Unsaved({ id }: { id: string }) {
  const what = useUnsaved(id);
  return what ? <p className="unsaved">{what}</p> : null;
}

/** What can be done with an idea without opening it. A page has other columns to put it in. */
export type IdeaPlaces<Id extends string> = {
  /** Where it can go, as its menu says it. Without any it isn't dragged either. */
  places: (idea: IdeaNow) => { id: Id; name: string }[];
  /** What stands above those in the menu, where their names alone don't say what happens. */
  heading?: string;
  move: (idea: IdeaNow, to: Id) => void;
  /** The one the owner drags. */
  held: IdeaNow | undefined;
  hold: (idea: IdeaNow | undefined) => void;
};
/**
 * The ideas as the first column of a page (B153, ADR 0077): the owner's and those passed on to them,
 * with a line for what agents had and nobody has put to them. It says what each is by now and keeps
 * its place, as the page does. The page says where an idea can go from here, and what can come.
 */
export function IdeasColumn<Id extends string>({
  column,
  count,
  theirs: [unfolded, unfold],
  searched = false,
  now,
  isOpen,
  open,
  look,
  places,
  heading,
  move,
  held,
  hold,
  take,
  anew,
  alone,
  above,
  several,
  ...add
}: IdeaPlaces<Id> & {
  /** What stands here, as it is by now. */
  column: Pick<IdeasIn, "ideas" | "theirs" | "old">;
  /** How many of the owner's there are now, whatever still stands here. */
  count: number;
  theirs: readonly [boolean, (shown: boolean) => void];
  /** The owner looks for something, so all that has it shows. */
  searched?: boolean;
  now: number;
  isOpen: (project: Project | undefined, id: string) => boolean;
  open: (idea: IdeaNow) => void;
  /** Opens the first of those that nobody has touched for a month, and the others after it. */
  look: () => void;
  /** What the owner drags and could drop here, with what that does. */
  take?: { words: string; drop: () => void } | undefined;
  /** The owner folds something open or shut, so everything is put in its place anew. */
  anew: () => void;
  /** It shows where there is room for only one column. */
  alone?: boolean;
  /** Where there is no room beside the others it is a line above them, folded until it is pressed. */
  above?: boolean;
  /** Of more than one project, so a card says which it is in. */
  several: boolean;
  projects: Project[];
  today: (p: Project) => Project;
  choice: Choice;
  desk: PictureDesk;
}) {
  const [folded, setFolded] = useState(() => wasTold(foldedKey));
  const narrow = useNarrow();
  const [shut, setShut] = useState(true);
  const [adds, setAdds] = useState(false);
  const [most, setMost] = useState({ ideas: ideasShown, theirs: ideasShown });
  const [over, setOver] = useState(false);
  const strip = useRef<HTMLButtonElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const { ideas, theirs, old } = column;
  const shownTheirs = unfolded || searched;
  const waiting = ideas.filter(({ waits }) => waits).length;
  /** Folded it still says that something in it waits: in words where there is room for them. */
  const asLine = above && narrow;
  function fold(on: boolean) {
    anew();
    if (asLine) setShut(on);
    else {
      if (on) tell(foldedKey);
      else untell(foldedKey);
      setFolded(on);
    }
    // The button that was pressed is gone, and the other one does the opposite.
    requestAnimationFrame(() =>
      (on ? strip.current : list.current?.querySelector<HTMLElement>("[data-fold]"))?.focus(),
    );
  }
  function closeForm(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault();
    setAdds(false);
    anew();
    plus.current?.focus();
  }
  const drops = {
    "data-over": (over && !!take) || undefined,
    "data-drop": take?.words,
    onDragOver: (e: DragEvent) => {
      if (!take) return;
      e.preventDefault();
      if (!over) setOver(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(false);
      take?.drop();
    },
  };
  const cards = (rows: readonly IdeaNow[]) =>
    rows.map((idea) => {
      const { project, of, title, waits, gone, moved } = idea;
      const to = gone || moved ? [] : places(idea);
      const current = isOpen(project, of) || undefined;
      const from = ideaFrom(idea);
      const since = Date.parse(from.since);
      return (
        <li
          key={idea.id}
          className="idea-note"
          data-row={idea.id}
          data-keeps
          data-current={current}
          data-held={held?.id === idea.id || undefined}
          draggable={to.length > 0}
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move";
            // Without any text some systems don't start a drag at all.
            e.dataTransfer.setData("text/plain", title);
            hold(idea);
          }}
          onDragEnd={() => hold(undefined)}
        >
          <div className="idea-note-top">
            <h3>
              <button
                type="button"
                className="pick"
                data-pick
                data-nav={`item:${of}`}
                aria-current={current}
                aria-disabled={gone}
                onClick={() => gone || open(idea)}
              >
                <bdi>{title}</bdi>
              </button>
            </h3>
            {to.length > 0 && (
              <MoreMenu
                label={`Move ${title}`}
                title="Move"
                heading={heading}
                choices={to.map((one) => ({ ...one, run: () => move(idea, one.id) }))}
              />
            )}
          </div>
          {waits && <p className="waits">Waiting for you</p>}
          {moved && <p className="moved">{moved}</p>}
          {!project && <Unsaved id={of} />}
          <p className="dim">
            <Named
              text={`${from.words}${Number.isNaN(since) ? "" : `, ${agoFrom(since, now)}`}`}
              name={from.who}
            />
          </p>
          {several && (
            <p className="dim">
              {project ? (
                <span className="idea-of">
                  <ProjectDot id={project.id} /> <bdi>{project.title}</bdi>
                </span>
              ) : (
                "No project yet"
              )}
            </p>
          )}
        </li>
      );
    });
  const line = theirsLine(theirs, ideas.length > 0);
  /** The first of them, with a button for more. The one that is open shows, however far down it stands. */
  function few(which: "ideas" | "theirs") {
    const rows = column[which];
    const at = rows.findIndex(({ project, of }) => isOpen(project, of));
    const shown = Math.max(most[which], at + 1);
    const show = () => {
      anew();
      setMost({ ...most, [which]: shown + ideasShown });
    };
    return {
      cards: cards(rows.slice(0, shown)),
      more: rows.length > shown && (
        <button
          type="button"
          className="soft ideas-more"
          onClick={() => focusRow(list, show, rows[shown]?.id)}
        >
          Show {Math.min(rows.length - shown, ideasShown)} more
        </button>
      ),
    };
  }
  const own = few("ideas");
  const agents = shownTheirs ? few("theirs") : undefined;
  return (
    <section
      className="ideas-column"
      aria-labelledby={`${id}-name`}
      data-alone={alone || undefined}
      data-above={above || undefined}
      data-folded={(asLine ? shut : folded) || undefined}
      {...drops}
    >
      <button
        type="button"
        className="ideas-strip"
        ref={strip}
        aria-expanded={false}
        aria-label={`Show the ideas, ${count}${waiting ? `, ${waiting} waiting for you` : ""}`}
        title="Show the ideas"
        onClick={() => fold(false)}
      >
        <span aria-hidden="true">
          Ideas <span>{count}</span>
        </span>
        {waiting > 0 &&
          (asLine ? (
            <span className="waits" aria-hidden="true">
              {waiting} waiting for you
            </span>
          ) : (
            <i aria-hidden="true" />
          ))}
        {asLine && <ChevronDown size={16} aria-hidden="true" />}
      </button>
      <div className="ideas-in" ref={list}>
        <div className="ideas-top">
          <h2 id={`${id}-name`}>
            Ideas <span>{count}</span>
          </h2>
          <button
            type="button"
            data-fold
            aria-expanded={true}
            aria-label="Collapse ideas"
            title="Collapse"
            onClick={() => fold(true)}
          >
            {asLine ? (
              <ChevronUp size={16} aria-hidden="true" />
            ) : (
              <ChevronsLeft size={16} aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            ref={plus}
            aria-label="Add an idea"
            title="Add an idea"
            aria-expanded={adds}
            aria-controls={`${id}-add`}
            onClick={() => {
              setAdds(!adds);
              anew();
            }}
          >
            <Plus size={18} aria-hidden="true" />
          </button>
        </div>
        {old && (
          <p className="dim">
            {oldWords(old.length)}.{" "}
            {old.length > 0 && (
              <button type="button" className="text-link" data-nav="ideas:old" onClick={look}>
                {old.length === 1 ? "Show idea" : "Show ideas"}
              </button>
            )}
          </p>
        )}
        {adds && (
          // biome-ignore lint/a11y/noStaticElementInteractions: it only hears Escape from the field in it
          <div id={`${id}-add`} onKeyDown={closeForm}>
            <AddIdea {...add} starts />
          </div>
        )}
        {ideas.length > 0 && <ul>{own.cards}</ul>}
        {own.more}
        {!ideas.length && (
          <p className="dim">
            {searched ? "No idea has this." : "Nothing here. Write one down, however rough."}
          </p>
        )}
        {theirs.length > 0 &&
          (searched ? (
            <p className="dim">{line}</p>
          ) : (
            <button
              type="button"
              className="ideas-theirs-line"
              aria-expanded={unfolded}
              aria-controls={`${id}-theirs`}
              onClick={() => {
                unfold(!unfolded);
                anew();
              }}
            >
              {line}
            </button>
          ))}
        {theirs.length > 0 && (
          <ul id={`${id}-theirs`} hidden={!shownTheirs} aria-label="Ideas of agents">
            {agents?.cards}
          </ul>
        )}
        {agents?.more}
      </div>
    </section>
  );
}
