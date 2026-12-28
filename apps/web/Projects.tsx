import { Ellipsis, Lightbulb, Plus, Search } from "lucide-react";
import {
  type KeyboardEvent as KeyPress,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { Project } from "../../packages/contracts";
import { type Facets, indexPortfolio } from "../../packages/core";
import { type Direction, nearest, type Patch, runBulk } from "../../packages/core/bulk";
import type { Choice } from "../../packages/core/choice";
import { asPlaced } from "../../packages/core/detailsPage";
import { theirsWords } from "../../packages/core/picture";
import {
  type CardThere,
  cardsNow,
  everyStatus,
  hiddenWords,
  lostWords,
  type Order,
  orders,
  placesOf,
  placesWords,
  type ShelfFrom,
  shelfOf,
  waitsThere,
} from "../../packages/core/projectsPage";
import { ChangeSeveral, noChange } from "./ChangeSeveral";
import { OnOtherComputers } from "./CloudWork";
import { load, submit } from "./catalog";
import { KeepsSize } from "./KeepsSize";
import { Config, Mark, Options } from "./Settings";
import { LeftOutLine, ProjectDot } from "./TopBar";
import { age } from "./time";
import { useHealth } from "./useHealth";
import { usePopup } from "./usePopup";
import { useStill } from "./useStill";
import "./projects.css";

/** Cards shown before "Show more". */
const shownFirst = 48;
const facetNames = [
  ["category", "Category", "categories", "Every category"],
  ["tag", "Tag", "tags", "Every tag"],
  ["priority", "Priority", "priorities", "Every priority"],
] as const;
type Look = {
  query: string;
  status: string | undefined;
  order: Order;
  facets: Facets;
  /** Only those with a folder that Hub can't find. */
  lost: boolean;
  /** One the owner has just made. It shows for as long as they choose no other projects. */
  made?: { id: string; choice: Choice } | undefined;
  limit: number;
};
const start: Look = {
  ...{ query: "", status: undefined, order: "waits", facets: {}, lost: false, made: undefined },
  limit: shownFirst,
};
const typing = "input:not([type=checkbox]), textarea, select, [contenteditable=true]";

/** What the owner set on the page. The app keeps it, so the page comes back as they left it. */
export function useProjectsPage() {
  const [look, set] = useState(start);
  const [sorting, showSorting] = useState(false);
  /** Those ticked while several are changed, or nothing while none are. */
  const [ticked, tick] = useState<ReadonlySet<string>>();
  const [change, setChange] = useState(noChange);
  /** What their folders were like when Hub last looked. */
  const [health, check] = useHealth();
  /** Counts what the owner did to the projects themselves, which shows at once. */
  const [turn, count] = useState(0);
  return {
    ...{ look, sorting, showSorting, ticked, change, setChange, turn, health, check },
    /** Ticks these while several are changed, or stops that. */
    tick: (next: ReadonlySet<string> | undefined) => {
      if (!next) setChange(noChange);
      tick(next);
    },
    set: (patch: Partial<Look>) => set((had) => ({ ...had, limit: shownFirst, ...patch })),
    changed: () => count((n) => n + 1),
    /** Takes every filter off. The order stays. */
    reset: () => set((had) => ({ ...start, order: had.order })),
    /** Shows a project the owner has just made, whatever they looked for or chose before. */
    made: (p: Project, choice: Choice) => {
      count((n) => n + 1);
      const status = p.status === "Active" ? undefined : everyStatus;
      set((had) => ({ ...start, order: had.order, status, made: { id: p.id, choice } }));
    },
  };
}
export type ProjectsState = ReturnType<typeof useProjectsPage>;

type Props = Pick<ShelfFrom, "choice" | "entries" | "needs" | "triage" | "agents"> & {
  state: ProjectsState;
  projects: Project[];
  now: number;
  crumbs: ReactNode;
  showAll: () => void;
  /** The search field, which / goes to. */
  input: RefObject<HTMLInputElement | null>;
  /** The page of a project. */
  open: (p: Project) => void;
  /** What a card counts, with only its project chosen. */
  count: (p: Project, to: Counted) => void;
  details: (p: Project) => void;
  openIdea: (id: string) => void;
  newProject: () => void;
  find: () => void;
  /** The projects that are out of Hub, when there are any (B145). */
  removed: (() => void) | undefined;
  put: (...saved: Project[]) => void;
};

/**
 * Projects (W21, B134): a card for each with what it is heading for and what waits, and the ideas
 * that belong to none. What a card says is always as it is now. Which cards there are and where they
 * stand waits while the owner is in the page, and each keeps its height until then (B141).
 */
export function Projects(props: Props) {
  const { state, projects, choice, entries, needs, triage, agents, now, input } = props;
  const { open, details } = props;
  const { look, set, ticked, turn, health, check } = state;
  const prefs = useContext(Config);
  const { statuses, lanes } = prefs;
  const { query, facets, order, status, limit } = look;
  const made = look.made?.choice === choice ? look.made.id : undefined;
  const looks = !!query.trim() || Object.values(facets).some(Boolean);
  const index = useMemo(
    () => (looks ? indexPortfolio(projects, prefs) : undefined),
    [looks, projects, prefs],
  );
  const found = useMemo(
    () => index && new Set(index.search(query, facets).map(({ id }) => id)),
    [index, query, facets],
  );
  const latest = useMemo(() => {
    const from = { projects, choice, made, found, status, order, statuses, lanes };
    const every = { ...from, entries, needs, triage, agents };
    const shelf = shelfOf(every);
    const lost = shelf.cards.flatMap(({ project }) =>
      placesWords(project, health) ? project.id : [],
    );
    /** Hub has looked at every folder once. */
    const looked = shelf.cards.every(({ project }) => project.locations.every((l) => health[l.id]));
    return { look, choice, turn, from: every, shelf, lost, looked };
  }, [
    ...[projects, choice, look, made, found, statuses, lanes, entries, needs, triage, agents],
    ...[turn, health],
  ]);
  const at = useRef<HTMLElement | null>(null);
  /** The first look at the folders shows at once, unless the owner is at a card by then. */
  const catchesUp = () => {
    const list = at.current?.querySelector(".project-cards");
    return !list?.matches(":hover") && !list?.contains(document.activeElement);
  };
  const {
    value,
    newer,
    reads,
    turn: anew,
    show,
    within,
  } = useStill(latest, {
    own: (had, is) =>
      had.look !== is.look ||
      had.choice !== is.choice ||
      had.turn !== is.turn ||
      !had.shelf.cards.length ||
      (!had.looked && is.looked && catchesUp()),
    same: (had, is) =>
      placesOf(had.shelf) === placesOf(is.shelf) &&
      (had.lost.join() === is.lost.join() || (!look.lost && !had.lost.length === !is.lost.length)),
  });
  const { shelf } = value;
  const { lost } = look.lost ? value : latest;
  const box = within.ref;
  useEffect(() => {
    at.current = box.current;
  });
  const there = useMemo(() => cardsNow(shelf.cards, latest.shelf, latest.from), [shelf, latest]);
  // The filter is off by itself once there is no such folder any more.
  const lostOnly = look.lost && lost.length > 0;
  const cards = there.filter(({ project }) => !lostOnly || lost.includes(project.id));
  const shown = cards.slice(0, limit);
  const all = latest.shelf.cards;
  const live = new Set(all.map(({ project }) => project.id));
  const ids = all.map(({ project }) => project.id).join();
  useEffect(() => check(all.map(({ project }) => project)), [ids, projects]);
  useEffect(() => () => check([]), []);

  /** The name on every card, which the keys go through. */
  const names = () => [...(box.current?.querySelectorAll<HTMLElement>("[data-pick]") ?? [])];
  const pressed = useRef<(e: KeyboardEvent) => void>(undefined);
  pressed.current = (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (e.key !== "j" && e.key !== "k") return;
    const target = e.target as HTMLElement;
    if (target.closest(`${typing}, .issue-panel, .popup`)) return;
    if (document.querySelector("dialog[open]") || box.current?.closest("[inert]")) return;
    const all = names();
    const here = target.closest("[data-row]")?.querySelector<HTMLElement>("[data-pick]");
    const at = here ? all.indexOf(here) : -1;
    const next = all[at < 0 ? 0 : at + (e.key === "j" ? 1 : -1)];
    e.preventDefault();
    next?.focus();
    next?.scrollIntoView({ block: "nearest" });
  };
  useEffect(() => {
    const heard = (e: KeyboardEvent) => pressed.current?.(e);
    window.addEventListener("keydown", heard);
    return () => window.removeEventListener("keydown", heard);
  }, []);
  /** An arrow goes to the card that is there on the screen. */
  function arrows(e: KeyPress<HTMLElement>) {
    if (!e.key.startsWith("Arrow") || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const all = names();
    const boxes = all.map((one) => {
      const {
        left: x,
        top: y,
        width,
        height,
      } = (one.closest("[data-row]") ?? one).getBoundingClientRect();
      return { x, y, width, height };
    });
    const next = all[nearest(boxes, all.indexOf(e.currentTarget), e.key as Direction)];
    next?.focus();
    next?.scrollIntoView({ block: "nearest" });
  }
  const select = (id: string) => {
    const next = new Set(ticked);
    if (!next.delete(id)) next.add(id);
    state.tick(next);
  };
  // Each project is saved on its own. None of its folders is moved for it.
  async function change(patch: Patch) {
    const outcomes = await runBulk(
      projects.filter(({ id }) => ticked?.has(id)),
      patch,
      submit,
      async (id) => (await load()).find((p) => p.id === id),
    );
    props.put(...outcomes.flatMap((o) => o.project ?? []));
    state.changed();
    return outcomes;
  }
  const menu = usePopup();
  const filters = Object.values(facets).filter(Boolean).length;
  // Whether it says something of them is as it was, and what it says is as it is now.
  const hidden =
    shelf.hidden.length > 0 &&
    (hiddenWords(latest.shelf) ?? "None of your projects has another status now.");
  const [theirs, showTheirs] = useState(false);
  const theirsLine = theirsWords(shelf.theirs);
  const ideas = asPlaced(theirs ? [...shelf.ideas, ...shelf.theirs] : shelf.ideas, [
    ...latest.shelf.ideas,
    ...latest.shelf.theirs,
  ]);
  return (
    <section className="projects-page" aria-label="Projects" {...within}>
      <header className="projects-head">
        {props.crumbs}
        {projects.length > 0 && (
          <>
            <select
              aria-label="Status"
              value={shelf.status}
              onChange={(e) => set({ status: e.target.value })}
            >
              <Options rows={statuses} />
              <option value={everyStatus}>All</option>
            </select>
            <label className="search">
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                ref={input}
                maxLength={240}
                placeholder="Search projects…"
                aria-label="Search projects"
                value={query}
                onChange={(e) => set({ query: e.target.value })}
              />
              <kbd>/</kbd>
            </label>
            <select
              aria-label="Order"
              value={order}
              onChange={(e) => set({ order: e.target.value as Order })}
            >
              {(Object.keys(orders) as Order[]).map((one) => (
                <option key={one} value={one}>
                  {orders[one]}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="soft"
              aria-expanded={state.sorting}
              onClick={() => state.showSorting(!state.sorting)}
            >
              Filter{filters > 0 && ` (${filters})`}
            </button>
          </>
        )}
        <button type="button" className="soft new-project" onClick={props.newProject}>
          <Plus size={17} aria-hidden="true" /> New project
        </button>
        <div className="projects-more" ref={menu.box}>
          <button
            type="button"
            className="soft"
            aria-label="More for projects"
            aria-expanded={menu.open}
            ref={menu.toggle}
            onClick={() => menu.setOpen(!menu.open)}
          >
            <Ellipsis size={17} aria-hidden="true" />
          </button>
          <div className="popup" hidden={!menu.open}>
            <button type="button" onClick={() => menu.pick(props.find)}>
              Import projects…
            </button>
            {props.removed && (
              <button type="button" onClick={() => props.removed && menu.pick(props.removed)}>
                Removed projects
              </button>
            )}
            {projects.length > 1 && (
              <button
                type="button"
                onClick={() => menu.pick(() => state.tick(ticked ? undefined : new Set()))}
              >
                {ticked ? "Stop bulk edit" : "Bulk edit…"}
              </button>
            )}
          </div>
        </div>
      </header>
      {state.sorting && projects.length > 0 && (
        <div className="projects-sort">
          {facetNames.map(([key, name, group, all]) => (
            <select
              key={key}
              aria-label={name}
              value={facets[key] ?? ""}
              onChange={(e) => set({ facets: { ...facets, [key]: e.target.value } })}
            >
              <option value="">{all}</option>
              <Options rows={prefs[group]} />
            </select>
          ))}
        </div>
      )}
      {ticked && (
        <ChangeSeveral
          projects={projects.filter(({ id }) => ticked.has(id))}
          away={projects.filter(({ id }) => ticked.has(id) && !live.has(id)).length}
          change={state.change}
          set={state.setChange}
          apply={change}
          close={() => {
            state.tick(undefined);
            menu.toggle.current?.focus();
          }}
        />
      )}
      <KeepsSize box={box} on={reads} turn={anew} />
      <div className="projects-says" data-keeps>
        {shelf.left && <LeftOutLine words={latest.shelf.left ?? shelf.left} all={props.showAll} />}
        {hidden && (
          <p>
            {hidden}{" "}
            <button
              type="button"
              className="text-link"
              onClick={() => set({ status: everyStatus })}
            >
              Show all
            </button>
          </p>
        )}
        {lost.length > 0 && (
          <p className="projects-lost">
            {lostWords(lost.length)}{" "}
            <button
              type="button"
              className="text-link"
              // The line above can have a Show all of its own.
              aria-label={lostOnly ? "Show all, also those whose folder is there" : undefined}
              onClick={() => set({ lost: !lostOnly })}
            >
              {lostOnly ? "Show all" : `Show only ${lost.length === 1 ? "that" : "those"}`}
            </button>
          </p>
        )}
        {looks && projects.length > 0 && (
          <p>
            <button
              type="button"
              className="text-link"
              onClick={() => {
                state.reset();
                input.current?.focus();
              }}
            >
              Clear filters
            </button>
          </p>
        )}
        <span role="status">
          <button
            type="button"
            className="newer"
            data-on={newer}
            onClick={() => {
              show();
              // It is gone then, and the focus stays in the page.
              box.current?.querySelector<HTMLElement>("h1")?.focus();
            }}
          >
            Show new changes
          </button>
        </span>
      </div>
      {!projects.length ? (
        <div className="empty" data-empty="local">
          <h2>{props.removed ? "You have no projects in Hub" : "No projects yet"}</h2>
          <p>
            {props.removed
              ? "Start one, or restore a removed one from the three dots."
              : "Start one with just a name, or import those you have on this computer."}
          </p>
        </div>
      ) : !cards.length ? (
        <div className="empty">
          <p>
            {hidden || !looks
              ? "None of your projects has this status."
              : "No project matches what you're looking for."}
          </p>
        </div>
      ) : (
        <ul className="project-cards" aria-label="Your projects">
          {shown.map((card) => (
            <OneCard
              key={card.project.id}
              card={card}
              status={shelf.status === everyStatus || card.project.status !== shelf.status}
              gone={placesWords(card.project, health)}
              ticked={ticked?.has(card.project.id)}
              select={() => select(card.project.id)}
              open={() => !card.gone && open(card.project)}
              count={(to) => !card.gone && props.count(card.project, to)}
              details={() => !card.gone && details(card.project)}
              arrows={arrows}
            />
          ))}
        </ul>
      )}
      {cards.length > limit && (
        <p className="projects-rest">
          <button
            type="button"
            className="soft"
            onClick={() => {
              flushSync(() => set({ limit: limit + shownFirst }));
              // The first new one takes the focus, since the button moves down or goes.
              names()[limit]?.focus();
            }}
          >
            Show {Math.min(shownFirst, cards.length - limit)} more
          </button>{" "}
          {waitsThere(cards.slice(limit))}
        </p>
      )}
      {!looks && <OnOtherComputers />}
      {!looks && (ideas.length > 0 || theirsLine) && (
        <section className="free-ideas" aria-labelledby="free-ideas">
          <h2 id="free-ideas">Ideas without a project</h2>
          {theirsLine && (
            <label className="check">
              <input
                type="checkbox"
                checked={theirs}
                onChange={(e) => showTheirs(e.target.checked)}
              />
              {theirsLine}
            </label>
          )}
          <ul>
            {ideas.map((idea) => (
              <li key={idea.id} data-row={idea.id} data-keeps>
                <button
                  type="button"
                  data-pick
                  data-nav={`item:${idea.of}`}
                  onClick={() => props.openIdea(idea.of)}
                >
                  <Lightbulb size={16} aria-hidden="true" />
                  <bdi>{idea.title}</bdi> <small>{age(Date.parse(idea.at), now)}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

type Counted = "inbox" | "agents" | "issues";
/** Says how many there are, as the page it leads to does. Of none it says nothing. */
const countWords: Record<Counted, string> = {
  inbox: "waiting for you",
  agents: "working",
  issues: "open",
};
function OneCard({
  card,
  status,
  gone,
  ticked,
  select,
  open,
  count,
  details,
  arrows,
}: {
  card: CardThere;
  /** Projects of every status show, so each says its own. */
  status: boolean;
  /** That Hub can't find its folders. */
  gone: string | undefined;
  /** Whether it is selected, while several are changed. */
  ticked: boolean | undefined;
  select: () => void;
  open: () => void;
  count: (to: Counted) => void;
  details: () => void;
  arrows: (e: KeyPress<HTMLElement>) => void;
}) {
  const prefs = useContext(Config);
  const { project, goal, now, ahead } = card;
  const away = card.gone ? { "aria-disabled": true } : {};
  const { id, title } = project;
  const counts = [
    ["inbox", card.waits],
    ["agents", card.agents],
    ["issues", card.open],
  ] as const;
  return (
    <li className="project-card" data-row={id} data-ticked={ticked || undefined} data-keeps>
      <div className="project-card-head">
        <ProjectDot id={id} />
        <h2>
          <button
            type="button"
            data-pick
            data-nav={`card:${id}`}
            {...away}
            onClick={open}
            onKeyDown={arrows}
          >
            <bdi>{title}</bdi>
          </button>
        </h2>
        {ticked === undefined ? (
          <button
            type="button"
            className="text-link"
            aria-label={`Details of ${title}`}
            data-nav={`details:${id}`}
            {...away}
            onClick={details}
          >
            Details…
          </button>
        ) : (
          <input
            type="checkbox"
            aria-label={`Select ${title}`}
            checked={ticked && !card.gone}
            disabled={card.gone}
            onChange={select}
          />
        )}
        <p
          data-short={!!gone || undefined}
          data-folders={project.locations.length > 0 || undefined}
        >
          {card.gone ? (
            "This project is no longer in Hub."
          ) : goal ? (
            <bdi>{goal}</bdi>
          ) : (
            "No description yet."
          )}
        </p>
        {gone && (
          // It takes the second line of the summary, so the cards below stay where they are.
          <button type="button" className="text-link project-gone" onClick={details}>
            {gone}
          </button>
        )}
        {status && (
          <small>
            <Mark rows={prefs.statuses} id={project.status} />
          </small>
        )}
      </div>
      {!card.gone && (now || ahead) && (
        <button type="button" className="project-now" onClick={open}>
          {now && (
            <>
              <span className="project-now-line">
                <span>Now: </span>
                <b>
                  <bdi>{now.title}</bdi>
                </b>
                {now.total > 0 && (
                  <small>
                    {now.done} of {now.total} done
                  </small>
                )}
              </span>
              {now.total > 0 && (
                <span className="epic-bar" aria-hidden="true">
                  <i style={{ width: `${(now.done / now.total) * 100}%` }} />
                </span>
              )}
            </>
          )}
          {ahead && <small>{ahead}</small>}
        </button>
      )}
      {!card.gone && counts.some(([, n]) => n > 0) && (
        <div className="project-counts">
          {counts.map(
            ([to, n]) =>
              n > 0 && (
                <button
                  key={to}
                  type="button"
                  data-nav={`${to}:${id}`}
                  data-tone={to === "inbox" ? "wait" : undefined}
                  onClick={() => count(to)}
                >
                  <b>{n}</b> {countWords[to]}
                </button>
              ),
          )}
        </div>
      )}
    </li>
  );
}
