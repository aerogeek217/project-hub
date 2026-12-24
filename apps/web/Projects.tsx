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
import type { Project } from "../../packages/contracts";
import { type Facets, indexPortfolio } from "../../packages/core";
import { type Direction, nearest, type Patch, runBulk } from "../../packages/core/bulk";
import { theirsWords } from "../../packages/core/picture";
import {
  everyStatus,
  hiddenWords,
  type Order,
  orders,
  type ProjectCard,
  placesOf,
  placesWords,
  type ShelfFrom,
  shelfOf,
  waitsThere,
} from "../../packages/core/projectsPage";
import { ChangeSeveral } from "./ChangeSeveral";
import { submit } from "./catalog";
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
  limit: number;
};
const start: Look = {
  ...{ query: "", status: undefined, order: "name", facets: {}, limit: shownFirst },
};
const typing = "input:not([type=checkbox]), textarea, select, [contenteditable=true]";

/** What the owner set on the page. The app keeps it, so the page comes back as they left it. */
export function useProjectsPage() {
  const [look, set] = useState(start);
  const [sorting, showSorting] = useState(false);
  /** Those ticked while several are changed, or nothing while none are. */
  const [ticked, tick] = useState<ReadonlySet<string>>();
  /** Counts what the owner did to the projects themselves, which shows at once. */
  const [turn, count] = useState(0);
  return {
    ...{ look, sorting, showSorting, ticked, tick, turn },
    set: (patch: Partial<Look>) => set((had) => ({ ...had, limit: shownFirst, ...patch })),
    changed: () => count((n) => n + 1),
    /** Takes every filter off. The order stays. */
    reset: () => set((had) => ({ ...start, order: had.order })),
    /** Shows a project the owner has just made, whatever they looked for before. */
    made: (p: Project) => {
      count((n) => n + 1);
      const status = p.status === "Active" ? undefined : everyStatus;
      set((had) => ({ ...start, order: had.order, status }));
    },
  };
}
export type ProjectsState = ReturnType<typeof useProjectsPage>;

type Props = Pick<ShelfFrom, "choice" | "entries" | "needs" | "triage" | "agents"> & {
  state: ProjectsState;
  projects: Project[];
  now: number;
  /** The last try to read the projects failed. */
  failed: boolean;
  crumbs: ReactNode;
  showAll: () => void;
  /** The search field, which / goes to. */
  input: RefObject<HTMLInputElement | null>;
  /** Where a card leads, with only its project chosen: the big picture, or what it counts. */
  open: (p: Project, to: "picture" | "inbox" | "agents" | "issues") => void;
  details: (p: Project) => void;
  openIdea: (id: string) => void;
  newProject: () => void;
  find: () => void;
  put: (...saved: Project[]) => void;
};

/**
 * Projects (W21, B134): a card for each with what it is heading for and what waits, and the ideas
 * that belong to none. What a card says is always as it is now. Which cards there are and where
 * they stand waits while the owner is in the page.
 */
export function Projects(props: Props) {
  const { state, projects, choice, entries, needs, triage, agents, now, input } = props;
  const { open, details } = props;
  const { look, set, ticked, turn } = state;
  const prefs = useContext(Config);
  const { statuses, lanes } = prefs;
  const { query, facets, order, status, limit } = look;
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
    const from = { projects, choice, found, status, order, statuses, lanes };
    const shelf = shelfOf({ ...from, entries, needs, triage, agents });
    return { look, choice, turn, shelf };
  }, [projects, choice, look, found, statuses, lanes, entries, needs, triage, agents, turn]);
  const { value, newer, show, within } = useStill(latest, {
    own: (had, is) =>
      had.look !== is.look ||
      had.choice !== is.choice ||
      had.turn !== is.turn ||
      !had.shelf.cards.length,
    same: (had, is) => placesOf(had.shelf) === placesOf(is.shelf),
  });
  const { shelf } = value;
  const box = within.ref;
  const live = useMemo(
    () => new Map(latest.shelf.cards.map((card) => [card.project.id, card])),
    [latest],
  );
  const cards = shelf.cards.map((card) => live.get(card.project.id) ?? card);
  const shown = cards.slice(0, limit);
  const [health, check] = useHealth();
  const ids = shown.map(({ project }) => project.id).join();
  useEffect(() => check(shown.map(({ project }) => project)), [ids, projects]);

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
    );
    props.put(...outcomes.flatMap((o) => o.project ?? []));
    state.changed();
    return outcomes;
  }
  const menu = usePopup();
  const set1 = Object.values(facets).filter(Boolean).length + Number(order !== start.order);
  const hidden = hiddenWords({ ...shelf, hiddenWaits: latest.shelf.hiddenWaits });
  const [theirs, showTheirs] = useState(false);
  const theirsLine = theirsWords(shelf.theirs);
  const ideas = theirs ? [...shelf.ideas, ...shelf.theirs] : shelf.ideas;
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
              <option value={everyStatus}>All of them</option>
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
            <button
              type="button"
              className="soft"
              aria-expanded={state.sorting}
              onClick={() => state.showSorting(!state.sorting)}
            >
              Sort and filter{set1 > 0 && ` (${set1})`}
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
              Find projects on this computer
            </button>
            {projects.length > 1 && (
              <button
                type="button"
                onClick={() => menu.pick(() => state.tick(ticked ? undefined : new Set()))}
              >
                {ticked ? "Stop changing several" : "Change several projects"}
              </button>
            )}
          </div>
        </div>
      </header>
      {state.sorting && projects.length > 0 && (
        <div className="projects-sort">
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
          apply={change}
          close={() => {
            state.tick(undefined);
            menu.toggle.current?.focus();
          }}
        />
      )}
      {props.failed && (
        <p className="projects-alert" role="alert">
          Hub couldn't read your projects just now, so what you see may be out of date.
        </p>
      )}
      <div className="projects-says">
        {shelf.left && <LeftOutLine words={shelf.left} all={props.showAll} />}
        <span role="status">
          <button
            type="button"
            className="text-link"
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
          <h2>No projects yet</h2>
          <p>Start one with just a name, or let Hub find those on this computer.</p>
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
              status={shelf.status === everyStatus}
              gone={placesWords(card.project, health)}
              ticked={ticked?.has(card.project.id)}
              select={() => select(card.project.id)}
              open={(to) => open(card.project, to)}
              details={() => details(card.project)}
              arrows={arrows}
            />
          ))}
        </ul>
      )}
      {cards.length > limit && (
        <p className="projects-rest">
          <button type="button" className="soft" onClick={() => set({ limit: limit + shownFirst })}>
            Show {Math.min(shownFirst, cards.length - limit)} more
          </button>{" "}
          {waitsThere(cards.slice(limit))}
        </p>
      )}
      {(hidden || looks) && projects.length > 0 && (
        <p className="projects-rest">
          {hidden}{" "}
          {hidden && (
            <button
              type="button"
              className="text-link"
              onClick={() => set({ status: everyStatus })}
            >
              Show all of them
            </button>
          )}
          {looks && (
            <button
              type="button"
              className="text-link"
              onClick={() => {
                state.reset();
                input.current?.focus();
              }}
            >
              Clear the search and filters
            </button>
          )}
        </p>
      )}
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
              <li key={idea.id} data-row={idea.id}>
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

const counts = {
  inbox: ["waiting for you", "waiting for you"],
  agents: ["agent", "agents"],
  issues: ["open", "open"],
} as const;
function OneCard({
  card,
  status,
  gone,
  ticked,
  select,
  open,
  details,
  arrows,
}: {
  card: ProjectCard;
  /** Projects of every status show, so each says its own. */
  status: boolean;
  /** That its folders can't be reached. */
  gone: string | undefined;
  /** Whether it is ticked, while several are changed. */
  ticked: boolean | undefined;
  select: () => void;
  open: (to: "picture" | "inbox" | "agents" | "issues") => void;
  details: () => void;
  arrows: (e: KeyPress<HTMLElement>) => void;
}) {
  const prefs = useContext(Config);
  const { project, goal, now, ahead } = card;
  const { id, title } = project;
  const count = (to: keyof typeof counts, n: number) => (
    <button
      type="button"
      data-nav={`${to}:${id}`}
      data-tone={to === "inbox" && n > 0 ? "wait" : undefined}
      onClick={() => open(to)}
    >
      <b>{n}</b> <span>{counts[to][n === 1 ? 0 : 1]}</span>
    </button>
  );
  return (
    <li className="project-card" data-row={id} data-ticked={ticked || undefined}>
      <div className="project-card-head">
        <ProjectDot id={id} />
        <h2>
          <button
            type="button"
            data-pick
            data-nav={`card:${id}`}
            onClick={() => open("picture")}
            onKeyDown={arrows}
          >
            {title}
          </button>
        </h2>
        {ticked === undefined ? (
          <button
            type="button"
            className="text-link"
            aria-label={`Details of ${title}`}
            data-nav={`details:${id}`}
            onClick={details}
          >
            Details…
          </button>
        ) : (
          <input
            type="checkbox"
            aria-label={`Change ${title}`}
            checked={ticked}
            onChange={select}
          />
        )}
        <p data-short={!!gone || undefined}>
          {goal ? <bdi>{goal}</bdi> : "Nothing here yet about where it stands."}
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
      <button type="button" className="project-now" onClick={() => open("picture")}>
        <span className="project-now-line">
          <span>{now ? <>Now: </> : "Nothing planned for now"}</span>
          {now && <b>{now.title}</b>}
          {now && now.total > 0 && (
            <small>
              {now.done} of {now.total} done
            </small>
          )}
        </span>
        <span className="epic-bar" aria-hidden="true">
          <i style={{ width: now?.total ? `${(now.done / now.total) * 100}%` : 0 }} />
        </span>
        <small>{ahead || (now ? "Nothing planned after that" : "No plans or ideas yet")}</small>
      </button>
      <div className="project-counts">
        {count("inbox", card.waits)}
        {count("agents", card.agents)}
        {count("issues", card.open)}
      </div>
    </li>
  );
}
