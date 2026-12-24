import { ChevronsLeft, Plus } from "lucide-react";
import { type DragEvent, type KeyboardEvent, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Choice } from "../../packages/core/choice";
import { type IdeaNow, type IdeasIn, ideaFrom, theirsLine } from "../../packages/core/ideasColumn";
import { oldWords } from "../../packages/core/oldIdeas";
import { AddIdea } from "./AddIdea";
import { useKept } from "./DiscussionForm";
import { MoveMenu } from "./MoveMenu";
import { tell, untell, wasTold } from "./once";
import type { PictureDesk } from "./Picture";
import { Named } from "./Said";
import { ProjectDot } from "./TopBar";
import { agoFrom } from "./time";
import "./ideasColumn.css";

/** How many ideas show at first, and how many more each time. */
const ideasShown = 30;
/** Whether the ideas of agents show that nobody has put to the owner, on every page alike. */
export const useTheirs = () => useKept("picture:theirs", false);
const foldedKey = "hub.ideas.folded.v1";

/** What can be done with an idea without opening it. A page has other columns to put it in. */
export type IdeaPlaces<Id extends string> = {
  /** Where it can go, for its menu. Without any it isn't dragged either. */
  places: (idea: IdeaNow) => { id: Id; name: string }[];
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
  searched,
  now,
  isOpen,
  open,
  look,
  places,
  move,
  held,
  hold,
  take,
  anew,
  alone,
  several,
  ...add
}: IdeaPlaces<Id> & {
  /** What stands here, as it is by now. */
  column: IdeasIn;
  /** How many of the owner's there are now, whatever still stands here. */
  count: number;
  theirs: readonly [boolean, (shown: boolean) => void];
  /** The owner looks for something, so all that has it shows. */
  searched: boolean;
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
  /** Of more than one project, so a card says which it is in. */
  several: boolean;
  projects: Project[];
  today: (p: Project) => Project;
  choice: Choice;
  desk: PictureDesk;
}) {
  const [folded, setFolded] = useState(() => wasTold(foldedKey));
  const [adds, setAdds] = useState(false);
  const [most, setMost] = useState(ideasShown);
  const [over, setOver] = useState(false);
  const strip = useRef<HTMLButtonElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const { ideas, theirs, old } = column;
  const shownTheirs = unfolded || searched;
  function fold(on: boolean) {
    if (on) tell(foldedKey);
    else untell(foldedKey);
    anew();
    setFolded(on);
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
              <MoveMenu title={title} at="" places={to} move={(place) => move(idea, place)} />
            )}
          </div>
          {waits && <p className="waits">Waiting for you</p>}
          {moved && <p className="moved">{moved}</p>}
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
  // The one that is open shows, however far down it stands.
  const at = ideas.findIndex(({ project, of }) => isOpen(project, of));
  const shown = Math.max(most, at + 1);
  return (
    <section
      className="ideas-column"
      aria-labelledby={`${id}-name`}
      data-alone={alone || undefined}
      data-folded={folded || undefined}
      {...drops}
    >
      <button
        type="button"
        className="ideas-strip"
        ref={strip}
        aria-expanded={false}
        aria-label={`Show the ideas, ${count}`}
        title="Show the ideas"
        onClick={() => fold(false)}
      >
        <span aria-hidden="true">
          Ideas <span>{count}</span>
        </span>
        {ideas.some(({ waits }) => waits) && <i aria-hidden="true" />}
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
            aria-label="Fold the ideas to the side"
            title="Fold to the side"
            onClick={() => fold(true)}
          >
            <ChevronsLeft size={16} aria-hidden="true" />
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
                Look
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
        {ideas.length > 0 && <ul>{cards(ideas.slice(0, shown))}</ul>}
        {ideas.length > shown && (
          <button
            type="button"
            className="soft ideas-more"
            onClick={() => {
              anew();
              setMost(shown + ideasShown);
            }}
          >
            Show {Math.min(ideas.length - shown, ideasShown)} more
          </button>
        )}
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
            {shownTheirs && cards(theirs)}
          </ul>
        )}
      </div>
    </section>
  );
}
