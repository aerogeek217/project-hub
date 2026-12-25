import { ChevronDown, X } from "lucide-react";
import { type FormEvent, useContext, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import type { Choice } from "../../packages/core/choice";
import {
  boardType,
  epicChoices,
  type Filters,
  isEpicType,
  isFiltered,
  noFilters,
  ownerId,
  type Sort,
  typeOption,
  whoIn,
} from "../../packages/core/issuesPage";
import {
  nameMost,
  openSaved,
  readSaved,
  type SavedIssues,
  withSaved,
} from "../../packages/core/savedIssues";
import { awayWords } from "../../packages/core/triagePage";
import { Config } from "./Settings";
import { usePopup } from "./usePopup";

/** What a new bug or idea is called until somebody has sorted it. */
const fresh = awayWords({ suggestion: "open" } as Item);
const sorts: { id: `${Sort["by"]}:${boolean}`; name: string }[] = [
  { id: "changed:true", name: "Last changed first" },
  { id: "priority:false", name: "Highest priority first" },
  { id: "status:false", name: "By status" },
  { id: "who:false", name: "By who has it" },
  { id: "title:false", name: "By title" },
  { id: "key:false", name: "Oldest first" },
];

/** What narrows the list and the board down, in one line, and the views the owner saved (W21, B133). */
export function IssueFilters({
  projects,
  choice,
  board,
  filters,
  set,
  sort,
  setSort,
  steps,
  use,
}: {
  projects: Project[];
  choice: Choice;
  /** The board has a column for each status, and no ideas. */
  board: boolean;
  filters: Filters;
  set: (filters: Filters) => void;
  sort: Sort;
  setSort: (sort: Sort) => void;
  steps: boolean;
  /** Shows one the owner saved. */
  use: (view: SavedIssues) => void;
}) {
  const prefs = useContext(Config);
  const words = useRef<HTMLInputElement>(null);
  const people = useMemo(() => whoIn(projects), [projects]);
  // Whoever is chosen stays there to be seen, also once they have nothing any more.
  const gone =
    ![...people.map(({ id }) => id), "anyone", "nobody", ownerId].includes(filters.who) &&
    filters.who;
  const [first, ...others] = [
    ...prefs.kinds.filter(({ id }) => id === "Issue"),
    ...prefs.kinds.filter(({ id }) => id !== "Issue"),
  ];
  const change = (some: Partial<Filters>) => set({ ...filters, ...some });
  const epics = !board && isEpicType(filters.type, prefs.kinds);
  // Of the statuses epics have the last one, and before that the owner puts them in a lane.
  const statuses = epics
    ? [...prefs.lanes, ...prefs.stages.filter(({ semantic }) => semantic === "Done")]
    : prefs.stages;
  const toType = (type: string) => {
    const lane = prefs.lanes.some(({ id }) => id === filters.status);
    const stage = prefs.stages.find(({ id }) => id === filters.status);
    const fits = isEpicType(type, prefs.kinds) ? !stage || stage.semantic === "Done" : !lane;
    change({ type, ...(fits ? {} : { status: noFilters.status }) });
  };
  return (
    <search className="issue-filters">
      <select
        aria-label="Type"
        value={board ? boardType(filters.type, prefs.kinds) : filters.type}
        onChange={(e) => toType(e.target.value)}
      >
        <option value="work">Tasks and bugs</option>
        {first && <option value={first.id}>{typeOption(first)}</option>}
        <option value="bug">Bugs</option>
        {others
          .filter(({ id }) => !board || !isEpicType(id, prefs.kinds))
          .map((kind) => (
            <option key={kind.id} value={kind.id}>
              {typeOption(kind)}
            </option>
          ))}
        {!board && (
          <>
            <option value="idea">Ideas</option>
            <option value="all">Everything</option>
          </>
        )}
      </select>
      {!board && (
        <select
          aria-label={epics ? "When" : "Status"}
          value={filters.status}
          onChange={(e) => change({ status: e.target.value })}
        >
          <option value="open">Not done</option>
          <option value="any">{epics ? "All of them" : "Every status"}</option>
          {statuses.map((stage) => (
            <option key={stage.id} value={stage.id}>
              {stage.name}
            </option>
          ))}
          <option value="triage">{fresh}</option>
          <optgroup label="Not done, and">
            <option value="blocked">Waiting for another issue</option>
            <option value="held">On hold</option>
            <option value="overdue">Past the due date</option>
          </optgroup>
        </select>
      )}
      <select
        aria-label="Who"
        value={filters.who}
        onChange={(e) => change({ who: e.target.value })}
      >
        <option value="anyone">Anyone</option>
        <option value="nobody">Nobody yet</option>
        <option value={ownerId}>You</option>
        {people.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
        {gone && <option value={gone}>{gone.slice(gone.indexOf(":") + 1)}</option>}
      </select>
      <EpicFilter {...{ projects, choice, filters, set }} />
      <input
        ref={words}
        type="search"
        aria-label="Find in issues"
        placeholder="Find in issues"
        value={filters.words}
        onChange={(e) => change({ words: e.target.value })}
      />
      {!board && (
        <select
          className="issue-order"
          aria-label="Order"
          value={`${sort.by}:${sort.down}`}
          onChange={(e) => {
            const [by, down] = e.target.value.split(":");
            setSort({ by: by as Sort["by"], down: down === "true" });
          }}
        >
          {!sorts.some(({ id }) => id === `${sort.by}:${sort.down}`) && (
            <option value={`${sort.by}:${sort.down}`}>As you sorted it</option>
          )}
          {sorts.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      )}
      {isFiltered(filters, board, prefs.kinds) && (
        <button
          type="button"
          className="text-link"
          onClick={() => {
            set(noFilters);
            // The button is gone then.
            words.current?.focus();
          }}
        >
          Clear filters
        </button>
      )}
      <Saved now={{ tab: board ? "board" : "list", filters, sort, steps }} {...{ projects, use }} />
    </search>
  );
}
/** Which epic the issues are of. It is there once a project has one, and holds for the backlog too. */
export function EpicFilter({
  projects,
  choice,
  filters,
  set,
}: {
  projects: Project[];
  choice: Choice;
  filters: Filters;
  set: (filters: Filters) => void;
}) {
  const { lanes } = useContext(Config);
  const { epic } = filters;
  const choices = useMemo(
    () => epicChoices(projects, choice, epic, lanes),
    [projects, choice, epic, lanes],
  );
  if (!choices.length && epic === "any") return null;
  const gone =
    !["any", "none"].includes(epic) &&
    !choices.some(({ epics }) => epics.some(({ id }) => id === epic));
  const options = (epics: { id: string; title: string }[]) =>
    epics.map(({ id, title }) => (
      <option key={id} value={id}>
        {title}
      </option>
    ));
  return (
    <select
      className="issue-of-epic"
      aria-label="Epic"
      value={epic}
      onChange={(e) => set({ ...filters, epic: e.target.value })}
    >
      <option value="any">Any epic</option>
      <option value="none">No epic</option>
      {(choice.size || projects.length) > 1
        ? choices.map(({ project, epics }) => (
            <optgroup key={project.id} label={project.title}>
              {options(epics)}
            </optgroup>
          ))
        : options(choices.flatMap(({ epics }) => epics))}
      {gone && <option value={epic}>An epic that's gone</option>}
    </select>
  );
}

const key = "hub.issues.v1";
function stored() {
  try {
    return readSaved(localStorage.getItem(key));
  } catch {
    return [];
  }
}
/** The views the owner saved under a name. This window keeps them, and never the store. */
function Saved({
  now,
  projects,
  use,
}: {
  now: Omit<SavedIssues, "name">;
  projects: Project[];
  use: (view: SavedIssues) => void;
}) {
  const prefs = useContext(Config);
  const [views, setViews] = useState(stored);
  const [name, type] = useState("");
  const [said, say] = useState("");
  const list = usePopup();
  const naming = usePopup();
  const [listId, formId] = [useId(), useId()];
  const field = useRef<HTMLInputElement>(null);
  function write(next: SavedIssues[]) {
    setViews(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage is full or blocked: they last until the window closes.
    }
  }
  function save(e: FormEvent) {
    e.preventDefault();
    const called = name.trim();
    if (!called) return field.current?.focus();
    write(withSaved(views, { ...now, name: called }));
    type("");
    naming.pick(() => say(`Saved. ${called} is under Your views.`));
  }
  return (
    <>
      {views.length > 0 && (
        <div className="popup-place" ref={list.box}>
          <button
            type="button"
            className="text-link"
            ref={list.toggle}
            aria-expanded={list.open}
            aria-controls={listId}
            onClick={() => list.setOpen(!list.open)}
          >
            Your views <ChevronDown size={14} aria-hidden="true" />
          </button>
          <ul id={listId} className="popup saved-list" hidden={!list.open}>
            {views.map((view) => (
              <li key={view.name}>
                <button
                  type="button"
                  onClick={() =>
                    list.pick(() => {
                      const { view: there, gone = "" } = openSaved(view, prefs, projects);
                      say(gone);
                      use(there);
                    })
                  }
                >
                  <bdi>{view.name}</bdi>
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${view.name}`}
                  title="Delete"
                  onClick={() => {
                    write(views.filter((one) => one !== view));
                    // The last one takes the list with it.
                    if (views.length === 1) list.setOpen(false);
                    say(`Deleted ${view.name}.`);
                    (views.length > 1 ? list : naming).toggle.current?.focus();
                  }}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="popup-place" ref={naming.box}>
        <button
          type="button"
          className="text-link"
          ref={naming.toggle}
          aria-expanded={naming.open}
          aria-controls={formId}
          onClick={() => {
            say("");
            naming.setOpen(!naming.open);
            requestAnimationFrame(() => field.current?.focus());
          }}
        >
          Save this view
        </button>
        <form id={formId} className="popup save-view" hidden={!naming.open} onSubmit={save}>
          <label htmlFor={`${formId}-name`}>Name of the view</label>
          <input
            id={`${formId}-name`}
            ref={field}
            maxLength={nameMost}
            value={name}
            onChange={(e) => type(e.target.value)}
          />
          <button type="submit">Save</button>
        </form>
      </div>
      <span role="status" className="dim">
        {said}
      </span>
    </>
  );
}
