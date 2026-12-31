import {
  ArrowLeft,
  Command,
  FileText,
  FolderKanban,
  ListChecks,
  Search,
  StickyNote,
  TextSearch,
} from "lucide-react";
import {
  Fragment,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import type { DocHit } from "../../packages/contracts/docs";
import type { FindReply } from "../../packages/contracts/find";
import type { Item } from "../../packages/contracts/work";
import type { TalkAt } from "../../packages/core/answers";
import { dayOf } from "../../packages/core/dates";
import { itemKeys } from "../../packages/core/keys";
import { namesOf } from "../../packages/core/names";
import type { IdeaAt } from "../../packages/core/oldIdeas";
import { whenName, whenOf } from "../../packages/core/picture";
import { agentMark, stageText } from "../../packages/core/project";
import { requirementKey, requirements } from "../../packages/core/requirements";
import {
  noteSearch,
  type PaletteHit,
  paletteSearch,
  type RequirementHit,
  requirementSearch,
} from "../../packages/core/shell";
import { isAgentTask } from "../../packages/core/tiers";
import { awayWords } from "../../packages/core/triagePage";
import { workspace } from "../../packages/core/work";
import { Config } from "./Settings";
import { showDialog } from "./showDialog";
import { useHeldRows } from "./useHeldRows";

/** The pages that belong to a project's Details (B134). */
export type ProjectView = "edit" | "docs" | "history" | "release";

/** Pages in the main pane (ADR 0031). Settings and confirmations stay dialogs. */
export type Page =
  /** Projects in the menu. */
  | { kind: "portfolio" }
  /** The Details of a project (B134). */
  | {
      kind: "project";
      id: string;
      /** A page that belongs to them; none is Details itself. */
      view?: ProjectView;
      /** The requirement that is open there (B62). */
      requirement?: string;
      /**
       * The form for a requirement is open there (B62): for the chosen one, or for a
       * new one when none is. `change` edits what an agent proposes for it before accepting that.
       * `note` is the note in Docs a new one starts from, and `rest` goes on to the other notes
       * that wait. `entry` is what it starts from in triage (B64).
       */
      write?: { change?: true; note?: string; rest?: true; entry?: string };
      /** On Docs: a linked-folder document open in the reader, by its opaque ID (B66). */
      doc?: string;
      /** On Docs: one of Hub's own notes to select (B66). */
      note?: string;
      /** Git and GitHub open there, or its private repositories and keys (B67). */
      github?: "open" | "key";
    }
  | {
      kind: "issues";
      /** The project whose page it is (B134). None is Issues in the menu, of those that are chosen. */
      of?: string;
    }
  /** One epic, with its issues (B152). */
  | {
      kind: "epic";
      id: string;
      project: string;
      /** Set when the page or the Details of its project led here, which it then belongs to. */
      of?: string;
      /** What of its messages it opens at (B150), and set anew to show that once more. */
      talk?: TalkAt;
      again?: number;
    }
  | {
      kind: "agents";
      /** The row to open, by its ID. */
      id?: string | undefined;
      /**
       * What is set up for them, each a page of its own that belongs to it. `rules` is how they
       * work (B156): the owner's rules and documents, how to run work with them and the workflows
       * that were saved, where `id` is what is open.
       */
      view?: "access" | "sessions" | "rules";
      /** The project whose access it is. */
      projectId?: string;
    }
  /** Everything that waits for the owner (W22). */
  | {
      kind: "inbox";
      /** The project whose Details led here, which it is about alone. */
      of?: string;
      /** The row to open, by its ID. */
      id?: string;
      /**
       * It was in the list as the owner left it open, so it can be gone when they return (B211):
       * something that waited for them, or that was only there to look at.
       */
      listed?: "waits" | "look" | undefined;
      /** Set anew to open a row on the page that is open already, as the answer bar does (B60). */
      again?: number;
      /** Hub opened on it by itself. */
      start?: true;
    }
  /** What agents and the owner write to each other, across projects (W21, B135). */
  | {
      kind: "messages";
      /** The project whose Details led here, which it is about alone. */
      of?: string;
      /** The topic to open, and a message in it to show first (PH-12). */
      id?: string;
      message?: string;
      /** The projects that were chosen as the owner left it, for a topic that was open then. */
      chosen?: string;
      /**
       * What the list shows: the owner's topics or all of them, and of those the ones of one agent,
       * of one kind, or with these words.
       */
      whose?: "you" | "all";
      agent?: string;
      show?: "new" | "waits" | "open" | "closed";
      words?: string;
      /** Set anew to open a message that was opened before. */
      again?: number;
    };
/** The pages the menu has an entry for (W21). */
export type MenuPage = "inbox" | "agents" | "issues" | "portfolio" | "messages";
/** The project a page is about, whatever is chosen in the top bar. */
export const projectOf = (page: Page) =>
  page.kind === "epic" ? page.project : "of" in page ? page.of : undefined;
/** The one project a page belongs to or is about, which the top bar names in place of the choice. */
export const onlyOn = (page: Page) =>
  page.kind === "project" ? page.id : page.kind === "agents" ? page.projectId : projectOf(page);
/** The page of an epic, which stands under Projects where the owner was there with its project. */
export const epicPage = (project: string, id: string, from: Page, talk?: TalkAt): Page => ({
  ...{ kind: "epic", project, id },
  ...(talk ? { talk, again: Date.now() } : {}),
  ...(menuOf(from) === "portfolio" && onlyOn(from) === project ? { of: project } : {}),
});
/** The menu entry a page stands under. */
export function menuOf(page: Page): MenuPage {
  if (page.kind === "epic") return page.of ? "portfolio" : "issues";
  return page.kind === "project" || onlyOn(page) ? "portfolio" : page.kind;
}
/** Whether it is that entry's own page, and not one that belongs to it. */
export const isMenuPage = (page: Page) =>
  page.kind === menuOf(page) && !projectOf(page) && !(page.kind === "agents" && page.view);

/** What the panel beside the page shows: an issue, or without `item` the form for a new one (B127). */
export type Beside = {
  project: string;
  item?: string;
  /** The form for all of its fields. */
  editing?: true;
  /** The fold of it that opens and takes the focus, by its name (B133). */
  fold?: string;
  /** What of its messages it opens at (B150). */
  talk?: TalkAt;
  /**
   * An idea opens at "Work on this?" (B153): with the epic it was dropped on, or as the first of
   * several the owner goes through, with the `rest` of them.
   */
  work?: { epic?: string; rest?: IdeaAt[] };
  /** In place of both: an idea that belongs to no project, by its entry in the journal (B132). */
  idea?: string;
};
export type Shown = Beside & {
  /** New each time the panel shows something, so that it takes the focus again. */
  turn: number;
  /** What the owner opened the next one with, for the way back to it. */
  left?: string | null;
};
type Opener = { opener: Element | null; nav: string | null };
type Entry = Opener & {
  page: Page;
  scroll: number;
  /** What the panel showed there, what opened it, and whether the way on was in it. */
  beside?: readonly Shown[];
  from?: Opener;
  within?: boolean;
  /** What else the way back takes back, such as a choice of projects (B134). The menu doesn't. */
  undo?: (() => void) | undefined;
};
const none: readonly Shown[] = [];
const panelOf = (el: Element | null) => el?.closest<HTMLElement>(".issue-panel") ?? null;
const openedBy = (opener: Element | null): Opener => ({
  opener,
  nav: opener?.closest("[data-nav]")?.getAttribute("data-nav") ?? null,
});
/** What opened something, or what stands in its place by now. */
function openerOf({ opener, nav }: Opener, inside: ParentNode = document) {
  if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body)
    return opener;
  return nav ? inside.querySelector<HTMLElement>(`[data-nav="${CSS.escape(nav)}"]`) : null;
}
/** Focuses it, or else what it leads to in its row, or else the heading. */
function focusFirst(target: HTMLElement | null, heading: string) {
  target?.focus({ preventScroll: true });
  if (target && document.activeElement === target) return;
  const place = (target && startOf(target)) ?? document.querySelector<HTMLElement>(heading);
  place?.focus({ preventScroll: true });
}
const same = (a: Page, b: Page) => JSON.stringify(a) === JSON.stringify(b);

/** The page without what is chosen on it. */
const placeOf = (page: Page) =>
  JSON.stringify([
    ...[page.kind, projectOf(page)],
    ...["id" in page && page.id, "view" in page && page.view],
  ]);

/** Where the focus goes in a row that can't take it: what it is read from, else its first button. */
export const startOf = (row: Element) => row.querySelector("button");
/**
 * In-memory Back stack. No URL routes, so the desktop navigation lock is unchanged.
 * Going back restores the scroll position and focuses the control that opened the page.
 * Hub opens on the Inbox, at its top, and leaves focus where the browser puts it until the
 * owner moves (W21).
 */
export function useNavigation() {
  const [page, setPage] = useState<Page>({ kind: "inbox", start: true });
  const trail = useRef<Entry[]>([]);
  /** The page as Back should open it again, where that says more than `page`. */
  const kept = useRef<Page>(undefined);
  const restore = useRef<Entry | null>(null);
  /** What led away from the panel, where it isn't drawn again yet (B181). */
  const late = useRef<string>(undefined);
  const [depth, setDepth] = useState(0);
  /** A change within the page, such as a tab: no Back entry and no focus move. */
  const still = useRef(false);
  /** How the owner left each page of the menu. */
  const left = useRef(new Map<MenuPage, Entry>());
  const mounted = useRef(false);
  const [beside, setBeside] = useState(none);
  const turns = useRef(0);
  const from = useRef<Opener>(undefined);
  const closing = useRef(false);
  /** Opens the panel. From inside it, what it showed before is one step back. */
  function show(next: Beside) {
    const opener = document.activeElement;
    const top = panelOf(opener) ? beside.at(-1) : undefined;
    const shown = { ...next, turn: ++turns.current };
    if (!top) from.current = openedBy(opener);
    const left = { ...top, left: openedBy(opener).nav } as Shown;
    const again = top?.project === next.project && top.item === next.item && top.idea === next.idea;
    setBeside(top ? [...beside.slice(0, -1), ...(again ? [] : [left]), shown] : [shown]);
  }
  /** The same step with something else on it, such as the form for `was`, if it still shows that. */
  function turn(next: Beside, was: Shown) {
    const shown = { ...next, turn: ++turns.current };
    setBeside((had) => (had.at(-1)?.turn === was.turn ? [...had.slice(0, -1), shown] : had));
  }
  function stepBack() {
    const before = beside.at(-2);
    if (before) setBeside([...beside.slice(0, -2), { ...before, turn: ++turns.current }]);
  }
  /** Opens a page in place of what the panel has, such as the form that made it, so Back skips that. */
  function goOn(next: Page, was: Shown) {
    go(next, null, undefined, undefined, was);
  }
  /** Closes the panel and gives the page back. */
  function hide() {
    closing.current = true;
    setBeside(none);
  }
  useEffect(() => {
    if (!closing.current || beside.length) return;
    closing.current = false;
    focusFirst(from.current ? openerOf(from.current) : null, "[data-page-focus]");
  }, [beside]);
  function replace(next: Page) {
    still.current = true;
    kept.current = undefined;
    // A tab leaves the panel open. Another place, or a way there from inside it, doesn't.
    const { again } = next as { again?: number };
    if (again || placeOf(next) !== placeOf(page) || panelOf(document.activeElement))
      setBeside(none);
    setPage(next);
  }
  /**
   * For a page on which the owner chooses again and again, such as a row in the Inbox: what Back
   * opens, whichever way they leave it. Nothing is drawn again for it.
   */
  function keep(here: Page) {
    kept.current = here;
  }
  /**
   * Opens a page. Back returns focus to `by`, else to what had focus. It returns to `here`,
   * for a page that keeps what the owner chose on it to itself, such as a note in Docs. `undo` runs
   * when the owner is there again.
   */
  function go(
    next: Page,
    by?: Element | null,
    here: Page = kept.current ?? page,
    undo?: () => void,
    over?: Shown,
  ) {
    const opener = by ?? document.activeElement;
    const left = over ? beside.filter(({ turn }) => turn !== over.turn) : beside;
    if (same(next, page)) {
      // It is under the panel already.
      if (!panelOf(opener)) return;
      from.current = undefined;
      return hide();
    }
    kept.current = undefined;
    trail.current.push({
      page: here,
      ...openedBy(opener),
      scroll: window.scrollY,
      beside: left,
      within: left.length > 0 && !!panelOf(opener),
      undo,
      ...(from.current ? { from: from.current } : {}),
    });
    restore.current = null;
    setDepth(trail.current.length);
    setBeside(none);
    setPage(next);
  }
  function back() {
    const entry = trail.current.pop();
    if (!entry) return;
    kept.current = undefined;
    restore.current = entry;
    from.current = entry.from;
    setDepth(trail.current.length);
    setBeside(entry.beside ?? none);
    setPage(entry.page);
    entry.undo?.();
  }
  /** Goes to the top of the page that is open, which then has nothing behind it. */
  function top() {
    trail.current = [];
    setBeside(none);
    setDepth(0);
    window.scrollTo(0, 0);
    document.querySelector<HTMLElement>("[data-page-focus]")?.focus({ preventScroll: true });
  }
  /**
   * Opens a page of the menu with a clear Back stack, as the owner left it, or at its top when
   * it is the page they are on (W21).
   */
  function open(next: MenuPage | Page) {
    const kind = typeof next === "string" ? next : menuOf(next);
    const here = kept.current ?? page;
    for (const entry of [
      ...trail.current,
      { page: here, opener: null, nav: null, scroll: window.scrollY },
    ])
      if (isMenuPage(entry.page)) left.current.set(menuOf(entry.page), entry);
    const at = isMenuPage(page) && page.kind === kind;
    if (at && (typeof next === "string" || same(next, page))) return top();
    const had = left.current.get(kind);
    const entry = !at && had && (typeof next === "string" || same(had.page, next)) ? had : null;
    trail.current = [];
    kept.current = undefined;
    restore.current = entry;
    setDepth(0);
    setBeside(none);
    setPage(typeof next === "string" ? (entry?.page ?? { kind: next }) : next);
  }
  // Before the page is drawn, so that nobody sees it jump. Hub itself opens at the top.
  useLayoutEffect(() => {
    if (!still.current) window.scrollTo(0, restore.current?.scroll ?? 0);
  }, [page]);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    if (still.current) {
      still.current = false;
      return;
    }
    const entry = restore.current;
    restore.current = null;
    if (entry) {
      // Again, for a page that had to work out its rows first.
      window.scrollTo(0, entry.scroll);
      const panel = entry.within && document.querySelector(".issue-panel");
      if (panel) {
        const opener = openerOf(entry, panel);
        if (!opener) late.current = entry.nav ?? undefined;
        focusFirst(opener, ".issue-panel h2");
        document.activeElement?.scrollIntoView({ block: "nearest" });
      }
      // Back in the Inbox from a button beside the list, the row that is open is where they were.
      else
        focusFirst(
          openerOf(entry),
          entry.opener && document.querySelector("[data-initial-focus]")
            ? "[data-initial-focus]"
            : "[data-page-focus]",
        );
      return;
    }
    window.scrollTo(0, 0);
    // A page may name what takes focus first, such as the request the Inbox opened; else its heading.
    const first = document.querySelector<HTMLElement>("[data-initial-focus]");
    if (first) first.focus();
    else document.querySelector<HTMLElement>("[data-page-focus]")?.focus({ preventScroll: true });
  }, [page]);
  /** What takes the focus in the panel once all of it is drawn, told once. */
  function lateIn() {
    const nav = late.current;
    late.current = undefined;
    return nav;
  }
  /** The page Back would return to. */
  const previous = () => trail.current.at(-1)?.page;
  return {
    page,
    go,
    keep,
    replace,
    back,
    open,
    previous,
    canGoBack: depth > 0,
    beside,
    show,
    turn,
    stepBack,
    goOn,
    hide,
    lateIn,
  };
}
export type Navigation = ReturnType<typeof useNavigation>;

export type Crumb = { label: string; onClick?: () => void };
/**
 * Back, then the path to the current page, which is the page heading. A page of the menu has no
 * path (W21), and Back only when something on another page led to it.
 */
export function Crumbs({
  path,
  current,
  back,
  children,
}: {
  path: Crumb[];
  current: string;
  back?: () => void;
  children?: ReactNode;
}) {
  const heading = (
    <h1 tabIndex={-1} data-page-focus>
      <bdi>{current}</bdi>
    </h1>
  );
  const leave = back && (
    <button type="button" className="back" aria-label="Back" title="Back (Esc)" onClick={back}>
      <ArrowLeft size={17} />
    </button>
  );
  if (!path.length)
    return (
      <div className="crumbs">
        {leave}
        {heading}
        {children}
      </div>
    );
  return (
    <div className="crumbs">
      {leave}
      <nav aria-label="Breadcrumb">
        <ol>
          {path.map((c) => (
            <li key={c.label}>
              {c.onClick ? (
                <button type="button" className="text-link" onClick={c.onClick}>
                  {c.label}
                </button>
              ) : (
                c.label
              )}
            </li>
          ))}
          <li aria-current="page">{heading}</li>
        </ol>
      </nav>
      {children}
    </div>
  );
}

/**
 * The one switch for the issues agents make for themselves (B59, ADR 0044): off at every launch, kept
 * while the app is open, and the same on every page that lists work.
 */
export function AgentWorkSwitch({
  shown,
  show,
}: {
  shown: boolean;
  show: (shown: boolean) => void;
}) {
  return (
    <label className="check agent-switch">
      <input type="checkbox" checked={shown} onChange={(e) => show(e.target.checked)} />
      Show agent subtasks
    </label>
  );
}

/**
 * `hint` says what kind of thing it is, when that isn't a command. `also` holds other words
 * that find it, such as the name a page had before.
 */
export type PaletteCommand = { label: string; hint?: string; also?: string; run: () => void };
/** Doc and note rows the palette shows after projects and items (B66). */
const docRowsShown = 4;
/** Projects at most whose Details it offers for a few letters. */
const detailsShown = 3;
/** Projects and items listed at most; the list scrolls, so a bare prefix such as "AI-" shows plenty. */
const itemRowsShown = 30;

/** An item's stage for its palette row, in the words the issue panel uses. What isn't planned says so. */
function paletteStage(p: Project, item: Item, places: Parameters<typeof whenName>[1]) {
  const away = awayWords(item);
  if (away) return away;
  if (item.kind === "Epic") return `Epic, ${whenName(whenOf(item, places.lanes), places)}`;
  if (item.kind !== "Issue" && item.kind !== "Subtask") return item.kind;
  return stageText(item, workspace(p).items, undefined, isAgentTask(p, item), namesOf(places));
}

/** The pause after typing before docs are searched. */
const docSearchDelayMs = 150;
/** The same before it goes through all that is written. */
const textSearchDelayMs = 300;
/**
 * Ctrl+K palette over projects, items by key or title, docs, notes and safe commands. A
 * command does only what its button does; delete, move, launch and grant actions are never
 * offered here.
 */
export function Palette({
  projects,
  commands,
  ask,
  agentWork,
  close,
  openProject,
  openDetails,
  openItem,
  searchDocs,
  searchTexts,
  chosen,
  openTopic,
  openDoc,
  openNote,
  openRequirement,
}: {
  projects: Project[];
  commands: PaletteCommand[];
  /** What it asks when it lists only `commands` to choose one of, such as a project (B64). */
  ask?: string;
  /** Title search finds agents' own issues only with their switch on; an exact key always does. */
  agentWork: boolean;
  close: () => void;
  openProject: (p: Project) => void;
  /** What is known about a project, found by its name as well (B134). */
  openDetails?: (p: Project) => void;
  openItem: (p: Project, item: string) => void;
  /**
   * Docs from linked folders, desktop only: searches projects indexed this session
   * and the open project, never every project (B66).
   */
  searchDocs?: (query: string) => Promise<DocHit[]>;
  /** What is written in descriptions, decisions and messages, desktop only (PH-107). */
  searchTexts?: (query: string) => Promise<FindReply>;
  /** Whether that looks only in the projects that are chosen. */
  chosen?: boolean;
  openTopic?: (p: Project, topic: string, message?: string) => void;
  openDoc?: (p: Project, doc: string) => void;
  /** Hub's own notes, the Knowledge documents, searched in memory. */
  openNote?: (p: Project, note: string) => void;
  /** Requirements by key, by the owner's own ID or by title (B62). */
  openRequirement?: (p: Project, requirement: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const prefs = useContext(Config);
  const id = useId();
  const [query, setQuery] = useState("");
  /**
   * The row that is marked, by what it is and not by its place. Undefined is the first. `for` is
   * the answer in which Hub marked it, and it has none once the owner went to it.
   */
  const [active, setActive] = useState<{ id: string | undefined; for?: string }>();
  const [found, setFound] = useState<{ query: string; hits: DocHit[] }>();
  const [searching, setSearching] = useState(false);
  const [texts, setTexts] = useState<{ query: string } & FindReply>();
  const [reading, setReading] = useState(false);
  useEffect(() => {
    showDialog(ref.current);
  }, []);
  // After a pause, from three characters; an answer for an older query is dropped.
  const asked = query.trim();
  useEffect(() => {
    setSearching(false);
    if (!searchDocs || asked.length < 3) return;
    let live = true;
    const timer = setTimeout(() => {
      setSearching(true);
      searchDocs(asked)
        .then(
          (hits) => live && setFound({ query: asked, hits }),
          () => live && setFound({ query: asked, hits: [] }),
        )
        .finally(() => live && setSearching(false));
    }, docSearchDelayMs);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [asked, searchDocs]);
  // What is written is longer to go through, so it waits until the owner stops for a moment.
  useEffect(() => {
    setReading(false);
    if (!searchTexts || asked.length < 3) return;
    let live = true;
    const timer = setTimeout(() => {
      setReading(true);
      searchTexts(asked)
        .then(
          (reply) => live && setTexts({ query: asked, ...reply }),
          () => live && setTexts({ query: asked, hits: [] }),
        )
        .finally(() => live && setReading(false));
    }, textSearchDelayMs);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [asked, searchTexts]);
  type Row = {
    id: string;
    label: string;
    hint: string;
    kind: "project" | "requirement" | "doc" | "note" | "command" | "text";
    /** The words in what is written, for a result from there. */
    line?: string | undefined;
    run: () => void;
  };
  const all = useMemo<Row[]>(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = paletteSearch(projects, query, itemRowsShown, { agentWork }).map(
      (h: PaletteHit) =>
        h.kind === "project"
          ? {
              id: `p${h.project.id}`,
              label: h.project.title,
              hint: h.project.key ? `Project, ${h.project.key}` : "Project",
              kind: "project" as const,
              run: () => openProject(h.project),
            }
          : {
              id: `i${h.project.id}:${h.item.id}`,
              label: `${h.key} ${h.item.title}`,
              hint: [
                h.project.title,
                agentMark(h.project, h.item),
                paletteStage(h.project, h.item, prefs),
              ]
                .filter(Boolean)
                .join(", "),
              kind: "project" as const,
              run: () => openItem(h.project, h.item.id),
            },
    );
    // One whose key was typed comes first. Those found by their words come after the work.
    const needs = openRequirement ? requirementSearch(projects, query) : [];
    const needRow = (h: RequirementHit): Row => ({
      id: `r${h.id}`,
      label: `${h.key} ${h.title}`,
      hint: `Requirement in ${h.project.title}: ${h.text}`,
      kind: "requirement",
      run: () => openRequirement?.(h.project, h.id),
    });
    // "Details of Pocket Synth", by its name, by the word, or by both.
    const isWord = (w: string) => w.length > 3 && "details".startsWith(w);
    const names = words.filter((w) => w !== "of" && !isWord(w));
    const wanted = !!openDetails && (names.length > 0 || words.some(isWord));
    const about: Row[] = (wanted ? projects : [])
      .filter((p) => names.every((w) => `${p.title} ${p.key ?? ""}`.toLowerCase().includes(w)))
      .slice(0, detailsShown)
      .map((p) => ({
        id: `a${p.id}`,
        label: `Details of ${p.title}`,
        hint: "Project",
        kind: "project",
        run: () => openDetails?.(p),
      }));
    const byId = new Map(projects.map((p) => [p.id, p]));
    const docs: Row[] = (openDoc && found?.query === query.trim() ? found.hits : []).flatMap(
      (h) => {
        const p = byId.get(h.projectId);
        return p
          ? [
              {
                id: `d${h.projectId}:${h.id}:${h.heading ?? ""}`,
                label: h.title,
                hint: [`Document in ${p.title}`, h.heading].filter(Boolean).join(": "),
                kind: "doc" as const,
                run: () => openDoc?.(p, h.id),
              },
            ]
          : [];
      },
    );
    const notes: Row[] = openNote
      ? noteSearch(projects, query, docRowsShown).map((n) => ({
          id: `n${n.project.id}:${n.id}`,
          label: n.title,
          hint: `Note in ${n.project.title}`,
          kind: "note" as const,
          run: () => openNote(n.project, n.id),
        }))
      : [];
    const matching = commands
      .filter((c) => {
        const said = `${c.label} ${c.hint ?? ""} ${c.also ?? ""}`.toLowerCase();
        return words.every((w) => said.includes(w));
      })
      .map((c) => ({
        id: `c${c.label}:${c.hint ?? ""}`,
        label: c.label,
        hint: c.hint ?? "Command",
        kind: c.hint === undefined ? ("command" as const) : ("project" as const),
        run: c.run,
      }));
    const known = new Set(hits.map(({ id }) => id));
    const written = (texts?.query === query.trim() ? texts.hits : []).flatMap((h): Row[] => {
      const p = byId.get(h.project);
      if (!p) return [];
      const { at } = h;
      const date = h.date && dayOf(h.date);
      const row = (id: string, label: string, run: () => void, also?: string): Row[] => [
        {
          ...{ id, label, run, line: h.line, kind: "text" },
          hint: [p.title, also, date].filter(Boolean).join(", "),
        },
      ];
      if ("item" in at) {
        const item = workspace(p).items.get(at.item);
        if (!item || known.has(`i${p.id}:${at.item}`)) return [];
        const key = itemKeys(p).get(at.item);
        return row(
          `t${p.id}:${at.item}:${h.title ?? ""}`,
          `${key ? `${key} ` : ""}${h.title ?? item.title}`,
          () => (at.topic && openTopic ? openTopic(p, at.topic, at.message) : openItem(p, at.item)),
          paletteStage(p, item, prefs),
        );
      }
      if ("requirement" in at) {
        if (!openRequirement || needs.some(({ id }) => id === at.requirement)) return [];
        const view = requirements(p).get(at.requirement);
        if (!view) return [];
        const label = `${requirementKey(p, view)} ${view.record.title}`;
        return row(`t${at.requirement}`, label, () => openRequirement(p, at.requirement));
      }
      if ("document" in at) {
        const doc = workspace(p).documents.get(at.document);
        if (!openNote || !doc || notes.some(({ id }) => id === `n${p.id}:${doc.id}`)) return [];
        return row(`t${doc.id}`, doc.title, () => openNote(p, doc.id), "Note");
      }
      if (!openTopic) return [];
      return row(
        `t${at.topic}`,
        h.title ?? "Message",
        () => openTopic(p, at.topic, at.message),
        "Message",
      );
    });
    return [
      ...needs.filter((h) => h.exact).map(needRow),
      ...hits,
      ...about,
      ...needs.filter((h) => !h.exact).map(needRow),
      ...[...docs, ...notes].slice(0, docRowsShown),
      ...matching,
      ...written,
    ];
  }, [
    projects,
    commands,
    agentWork,
    query,
    openProject,
    openDetails,
    openItem,
    found,
    texts,
    prefs,
    openTopic,
    openDoc,
    openNote,
    openRequirement,
  ]);
  const answer = `${query}\n${found?.query === query.trim()}\n${texts?.query === query.trim()}`;
  const rows = useHeldRows(all, answer);
  const stays = active?.for === undefined || active.for === answer;
  const current = Math.max(
    0,
    rows.findIndex((row) => stays && row.id === active?.id),
  );
  const marked = rows[current]?.id;
  // The first one stays marked too, whatever an agent puts before it.
  useEffect(() => {
    if (!stays || active?.id !== marked) setActive({ id: marked, for: answer });
  }, [active, marked, stays, answer]);
  // Close now: the dialog's close event arrives later, and a quick Ctrl+K can come first. The
  // browser may run that key press before the event, so a late close would leave nothing open.
  function dismiss() {
    close();
    ref.current?.close();
  }
  function choose(row: Row | undefined) {
    if (!row) return;
    dismiss();
    row.run();
  }
  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label={ask ?? "Search"}
      // Escape and a click outside fire cancel at once; close them the same way as a choice.
      onCancel={dismiss}
      onClose={close}
    >
      <label className="palette-input">
        <Search size={16} />
        <input
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls={`${id}-list`}
          aria-activedescendant={rows[current] ? `${id}-${current}` : undefined}
          aria-autocomplete="list"
          aria-label={ask ?? "Search projects, issues, documents and commands"}
          placeholder={ask ?? "Search by name or number, or type what you want to do"}
          maxLength={240}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(undefined);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActive({
                id: rows[(current + step + rows.length) % Math.max(rows.length, 1)]?.id,
              });
            } else if (e.key === "Enter") {
              e.preventDefault();
              choose(rows[current]);
            }
          }}
        />
      </label>
      <div className="palette-list" role="listbox" id={`${id}-list`} aria-label="Results">
        {rows.map((row, i) => (
          <Fragment key={row.id}>
            {row.kind === "text" && rows[i - 1]?.kind !== "text" && (
              <small className="palette-group" role="presentation">
                {texts?.some
                  ? "Texts with some of these words"
                  : "In descriptions, decisions and messages"}
                {chosen ? ", in the projects you've chosen" : ""}
              </small>
            )}
            <button
              id={`${id}-${i}`}
              type="button"
              tabIndex={-1}
              role="option"
              aria-selected={i === current}
              onMouseMove={() => setActive({ id: row.id })}
              onClick={() => choose(row)}
            >
              {row.kind === "command" ? (
                <Command size={14} />
              ) : row.kind === "doc" ? (
                <FileText size={14} />
              ) : row.kind === "note" ? (
                <StickyNote size={14} />
              ) : row.kind === "text" ? (
                <TextSearch size={14} />
              ) : row.kind === "requirement" ? (
                <ListChecks size={14} />
              ) : (
                <FolderKanban size={14} />
              )}
              <span>
                {row.label}
                {row.line && <span className="palette-line">{row.line}</span>}
              </span>
              <small>{row.hint}</small>
            </button>
          </Fragment>
        ))}
        {!rows.length && !searching && !reading && (
          <small className="empty-row">Nothing found.</small>
        )}
        {(searching || reading) && (
          <small className="empty-row" role="status">
            {searching && !reading ? "Searching documents…" : "Searching…"}
          </small>
        )}
      </div>
    </dialog>
  );
}
