import { ArrowLeft, Lightbulb, X } from "lucide-react";
import {
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import { fieldsOf } from "../../packages/core/control";
import { hasPage } from "../../packages/core/epicPage";
import type { NeedRow } from "../../packages/core/now";
import type { IdeaAt } from "../../packages/core/oldIdeas";
import type { Waiting } from "../../packages/core/topics";
import { asksIn } from "../../packages/core/whatNext";
import { workspace } from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { AsksLine, useAsks, writtenOn } from "./Asks";
import { lastPressed, titleIn } from "./answerFocus";
import { forget, useKept } from "./DiscussionForm";
import { Divider } from "./Divider";
import { FoldsOf } from "./Fold";
import { type CameBy, whoseId } from "./IdeaView";
import { IssueSheet, KindMark, keyOf } from "./IssueSheet";
import { useMarkRead } from "./IssueTalk";
import { IssueView } from "./IssueView";
import { type KeyPlace, Keys } from "./KeyText";
import { RowOpen, useOpenRow } from "./RowOpen";
import { Changes } from "./SessionBoard";
import { Config } from "./Settings";
import { type Beside, epicPage, type Navigation, type Page, type Shown } from "./Shell";
import { ProjectDot } from "./TopBar";
import { useIssueSend } from "./useIssueSend";
import { useKeepsPlace } from "./useKeepsPlace";
import { useNow } from "./useNow";
import type { OpenTopic, Topics } from "./useTopics";
import { WhatItIs } from "./WhatNext";
import { useNews, WhileWriting } from "./WhileWriting";
import { type Clash, WorkForm } from "./WorkForm";

/** The line above the title of the issue, which that is described by. */
const panelId = "what-waits";
/** Below this the panel covers the page, which then takes no focus. */
const narrow = "(max-width: 899px)";
/** The page. Where the open panel covers it, nothing in it takes the focus. */
export function Main({
  keys,
  covered,
  children,
}: {
  keys: KeyPlace;
  /** The panel is open. */
  covered: boolean;
  children: ReactNode;
}) {
  const [small, setSmall] = useState(() => window.matchMedia(narrow).matches);
  useEffect(() => {
    const query = window.matchMedia(narrow);
    const heard = () => setSmall(query.matches);
    query.addEventListener("change", heard);
    return () => query.removeEventListener("change", heard);
  }, []);
  const [wide] = useKept(widePanel, false);
  return (
    <Keys.Provider value={keys}>
      <main className="wrap paged" inert={covered && (small || wide)}>
        {children}
      </main>
    </Keys.Provider>
  );
}
/** Whether the panel takes the whole width, until it closes (B181). */
const widePanel = "wide:panel";
/** The pages that give the panel room beside their list. The epics need all of their own. */
const hasRoom = (page: Page) => page.kind === "issues" || page.kind === "epic";

const fields = "textarea, input:not([type=checkbox], [type=radio], [type=file])";
/** Whether something in the panel is typed and not saved. */
function typedIn(panel: Element) {
  return [...panel.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(fields)].some(
    (field) => {
      // A form that starts full says itself whether anything in it was changed.
      const typed = field.closest<HTMLElement>("[data-typed]")?.dataset.typed;
      if (typed) return typed === "true";
      return (
        field.value !==
        (field.dataset.saved ?? (field.closest(".work-form") ? field.defaultValue : ""))
      );
    },
  );
}

/** Whether the open panel holds something typed and not saved, which another issue would take away. */
export function writesInPanel() {
  const panel = document.querySelector(".issue-panel");
  return !!panel && typedIn(panel);
}

type Props = {
  projects: Project[];
  nav: Navigation;
  keys: KeyPlace;
  /** How often agents have written. */
  changes: number;
  put: (p: Project) => void;
  /** What needs the owner, and the way to a row of it. */
  needs: readonly NeedRow[];
  openNeed: (row: NeedRow) => void;
  openProject: (p: Project) => void;
  /** What is known about it that isn't work (B134). */
  openDetails: (p: Project) => void;
  openTopic: OpenTopic;
  /** Opens other work: an issue here, and an epic as a page. */
  openItem: (p: Project, item: string) => void;
  /** What was said in every project, for the topics the issue is linked to. */
  topics: Topics;
  /** It lies over the page, which has no room to give. */
  over: boolean;
  /** What of Issues it covers in a narrow window, such as "list". */
  covers: string;
  /** An idea that belongs to no project, or undefined when the journal has no such one. */
  idea: (id: string, work: CameBy) => ReactNode;
  /** The next of the ideas the owner goes through (B153), while there is one. */
  nextIdea: (rest: readonly IdeaAt[]) => Beside | undefined;
};
/**
 * One issue beside any page, or the form for a new one (B127, W21). The frame holds it, so the page
 * stays as it is. What is typed in it is kept when it closes.
 */
export function IssuePanel({
  nav,
  keys,
  changes,
  projects,
  over,
  covers,
  idea,
  nextIdea,
  ...props
}: Props) {
  const shown = nav.beside.at(-1);
  const project = projects.find((p) => p.id === shown?.project);
  const panel = useRef<HTMLElement>(null);
  const latest = useRef(nav);
  latest.current = nav;
  const { turn, left, fold } = shown ?? {};
  const work = !!shown?.work;
  /** Its messages show what of them led here, and take the focus (B150). */
  const talk = !!shown?.talk && !left;
  const shownItem = project && shown?.item ? workspace(project).items.get(shown.item) : undefined;
  /** An issue has a sheet of its own (B181), which scrolls by itself. An epic has a page. */
  const sheet = !!shownItem && !hasPage(shownItem) && !shown?.editing;
  const [wide, setWide] = useKept(widePanel, false);
  /** What led on from here, where it isn't drawn yet. */
  const late = useRef<string>(undefined);
  const answered = useKeepsPlace(panel, sheet ? undefined : turn);
  const { turn: answer } = useAnswerDesk();
  useLayoutEffect(() => {
    if (answer && lastPressed() === "panel") answered();
  }, [answer, answered]);
  // What opened the next one, on the way back to it. Else its heading.
  useEffect(() => {
    if (turn === undefined || talk) return;
    panel.current?.scrollTo(0, 0);
    const part =
      fold && panel.current?.querySelector<HTMLElement>(`[data-fold="${CSS.escape(fold)}"]`);
    if (part) {
      if (part instanceof HTMLDetailsElement) part.open = true;
      part.querySelector<HTMLElement>("summary, h3")?.focus();
      return;
    }
    const step = work && panel.current?.querySelector<HTMLElement>(".work-on h3");
    if (step && !left) {
      step.focus({ preventScroll: true });
      step.closest(".work-on")?.scrollIntoView({ block: "nearest" });
      return;
    }
    const link =
      left && panel.current?.querySelector<HTMLElement>(`[data-nav="${CSS.escape(left)}"]`);
    if (link) link.focus();
    late.current = left && !link ? left : undefined;
    if (!link || document.activeElement !== link)
      (
        panel.current?.querySelector<HTMLElement>(".work-form [name=title]") ??
        titleIn(panel.current)
      )?.focus({ preventScroll: true });
  }, [turn, left, fold, work, talk]);
  /** The answer to it is there a moment after the rest, and what led on can be in that (B181). */
  function drawn() {
    const to = latest.current.lateIn() ?? late.current;
    late.current = undefined;
    const link = to && panel.current?.querySelector<HTMLElement>(`[data-nav="${CSS.escape(to)}"]`);
    if (link && panel.current?.contains(document.activeElement)) link.focus();
  }
  const open = turn !== undefined;
  /** What was open in it is closed again the next time. */
  function close() {
    forget("fold:issue");
    forget(widePanel);
    latest.current.hide();
  }
  // On the body: after a menu, a form or a field in it has heard the key, and before the page does.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || !panel.current) return;
      if (document.querySelector("dialog[open]")) return;
      const target = e.target as HTMLElement;
      const field = target.closest("input, textarea, select, [contenteditable=true]");
      if (field && !panel.current.contains(field)) return;
      e.preventDefault();
      if (!typedIn(panel.current)) close();
    }
    document.body.addEventListener("keydown", onKey);
    return () => document.body.removeEventListener("keydown", onKey);
  }, [open]);
  if (!shown) return null;
  const { rest = [] } = shown.work ?? {};
  /**
   * What comes once an idea is answered, unless the owner has gone somewhere else since. One that
   * had no project goes on `at` the one it was put in.
   */
  function done(at?: Beside) {
    const next = nextIdea(rest) ?? at;
    if (next && shown) latest.current.turn(next, shown);
  }
  // On this page an issue takes the place of the list where there is no room for both (W21).
  const back = hasRoom(nav.page) && (
    <button type="button" className="soft panel-list" onClick={close}>
      <ArrowLeft size={16} aria-hidden="true" /> Back to {covers}
    </button>
  );
  return (
    <>
      {!wide && <Divider side="panel" label="Width of the panel" />}
      <aside
        className="issue-panel"
        aria-label={shown.idea ? "Idea" : shown.item ? "Issue" : "New issue"}
        data-beside={(hasRoom(nav.page) && !over && !wide) || undefined}
        data-sheet={sheet || undefined}
        data-wide={wide || undefined}
        data-about={`${shown.project}:${shown.item}`}
        ref={panel}
      >
        <Keys.Provider value={keys}>
          <Changes.Provider value={changes}>
            {shown.idea === undefined ? (
              <Content
                key={`${shown.project}:${shown.item}`}
                {...props}
                nav={nav}
                shown={shown}
                project={project}
                back={back}
                close={close}
                done={done}
                wide={wide}
                setWide={setWide}
                drawn={drawn}
              />
            ) : (
              <Loose key={shown.idea} nav={nav} back={back} close={close}>
                {idea(shown.idea, { left: rest.length, done })}
              </Loose>
            )}
          </Changes.Provider>
        </Keys.Provider>
      </aside>
    </>
  );
}

const StepBack = ({ nav }: { nav: Navigation }) =>
  nav.beside.length > 1 && (
    <button
      type="button"
      className="back"
      aria-label="Back to the previous issue"
      title="Back to the previous issue"
      onClick={nav.stepBack}
    >
      <ArrowLeft size={17} />
    </button>
  );
/** What stands above an idea, in place of its kind. */
const IdeaMark = () => (
  <span className="idea-mark">
    <Lightbulb size={16} aria-hidden="true" />
    <span className="sr-only">Idea</span>
  </span>
);
/** The panel with an idea that has no project, and so no key (B132). */
function Loose({
  nav,
  back,
  close,
  children,
}: {
  nav: Navigation;
  back: ReactNode;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <header className="panel-head">
        {back}
        <StepBack nav={nav} />
        <p>
          <IdeaMark />
          <b aria-hidden="true">Idea</b>
          <span>No project yet</span>
        </p>
        <CloseButton close={close} />
      </header>
      {children || <h2 tabIndex={-1}>This idea is no longer available.</h2>}
    </>
  );
}

function Content({
  project,
  shown,
  back,
  nav,
  put,
  needs,
  openNeed,
  openProject,
  openDetails,
  openTopic,
  openItem,
  topics,
  close,
  done,
  wide,
  setWide,
  drawn,
}: Omit<Props, "projects" | "keys" | "changes" | "over" | "covers" | "idea" | "nextIdea"> & {
  project: Project | undefined;
  shown: Shown;
  /** Goes back to a list that the panel covers. */
  back: ReactNode;
  close: () => void;
  /** An idea was answered. */
  done: () => void;
  wide: boolean;
  setWide: (wide: boolean) => void;
  drawn: () => void;
}) {
  const _prefs = useContext(Config);
  const now = useNow();
  const [refused, setRefused] = useState<Parameters<typeof WorkForm>[0]["refused"]>();
  const body = useRef<HTMLFieldSetElement>(null);
  const [, look] = useReducer((n: number) => n + 1, 0);
  // It is always as it is now. What they write about it stays as they typed it (B141).
  const news = useNews(project, shown.item, !!shown.editing || writesInPanel());
  const item =
    project && shown.item !== undefined ? workspace(project).items.get(shown.item) : undefined;
  const { entry, is, asks, rows } = useAsks({ project, item, needs, openNeed, now });
  const open = useOpenRow(project, item, rows);
  const answers = useAnswerDesk();
  const markRead = useMarkRead(topics);
  const { busy, error, send } = useIssueSend({
    ...{ project, item: item?.id, put, within: body },
    refuse: (action, sent) => {
      const fields = action.type === "edit" && workspace(sent.project).items.get(action.id);
      // The form asks about these itself, beside what is typed.
      const clash =
        shown.editing && sent.clash && fields
          ? ({ names: sent.clash, now: fieldsOf(fields) } as Clash)
          : undefined;
      setRefused({ reason: sent.reason, ...(clash ? { clash } : {}) });
      return !!clash;
    },
    saved: (action, sent) => {
      news.close();
      const made = action.type === "create" ? sent.requestId : shown.editing && shown.item;
      if (made && hasPage(workspace(sent.project).items.get(made))) toPage(sent.project.id, made);
      else if (made) nav.turn({ project: sent.project.id, item: made }, shown);
    },
  });
  /** An epic has a page (B152), which is under the form for it where that was opened from there. */
  function toPage(of: string, id: string) {
    if (nav.page.kind === "epic" && nav.page.id === id) close();
    else nav.goOn(epicPage(of, id, nav.page), shown);
  }
  if (!project || (shown.item !== undefined && !item))
    return (
      <>
        <header className="panel-head">
          {back}
          <span />
          <CloseButton close={close} />
        </header>
        <h2 tabIndex={-1}>This issue is no longer in Hub.</h2>
      </>
    );
  const p = project;
  const at = { project: p.id, ...(item ? { item: item.id } : {}) };
  const epic = hasPage(item);
  const { items } = workspace(p);
  const form = !item || shown.editing;
  const projectLink = (
    <button
      type="button"
      className="text-link"
      data-nav={`panel-project:${p.id}`}
      aria-label={`Open ${p.title}`}
      onClick={() => openProject(p)}
    >
      <ProjectDot id={p.id} /> <bdi>{p.title}</bdi>
    </button>
  );
  const mark = item && (
    <>
      <KindMark project={p} item={item} />
      <b className="key">{keyOf(p, item.id)}</b>
    </>
  );
  if (item && !form && !epic) {
    const { row, stop, ended, pick } = open;
    const work = shown.work && { epic: shown.work.epic, left: shown.work.rest?.length, done };
    const to = (topic: string, message?: string) => openTopic(p.id, topic, message);
    /** To what was asked there, with a form, or clears what only has to be read (B184). */
    const toWritten = (waiting: Waiting) =>
      asksIn(waiting.event)
        ? writtenOn(answers, p.id, item.id, waiting)
        : {
            label: "Mark as read",
            go: async () => {
              if (await markRead(p, item.id, waiting))
                // The button is gone, and the title says where the issue stands now.
                body.current?.querySelector("h2")?.focus({ preventScroll: true });
            },
          };
    return (
      <IssueSheet
        project={p}
        item={item}
        now={now}
        send={send}
        select={(id) => openItem(p, id)}
        row={row}
        stop={stop}
        ended={ended}
        also={open.rows.filter((one) => one.id !== row?.id)}
        openRow={({ id }) => pick(id)}
        head={
          <>
            {back}
            <StepBack nav={nav} />
            <p>
              {mark} {projectLink}
            </p>
          </>
        }
        tail={<CloseButton close={close} />}
        whatId={panelId}
        where="panel"
        wide={wide}
        setWide={setWide}
        drawn={drawn}
        busy={busy}
        error={error}
        asks={asks && !open.given(asks.id) ? asks : undefined}
        answer={row?.opens.pane === "discuss" ? toWritten(row.opens.waiting) : undefined}
        work={work}
        topics={topics}
        openTopic={to}
        talk={shown.talk && !shown.left ? { ...shown.talk, turn: shown.turn } : undefined}
        fold={shown.fold}
        back={!!shown.left}
        turn={shown.turn}
        edit={() => nav.turn({ ...at, editing: true }, shown)}
        openDetails={() => openDetails(p)}
        within={body}
        onInput={news.missed.length ? look : undefined}
        news={<WhileWriting project={p} news={news} asks={undefined} />}
      >
        {row && row.opens.pane !== "discuss" ? (
          <RowOpen
            key={row.id}
            {...{ project: p, item, row, ended, now, send, busy, put, work }}
            openTopic={to}
            within={body}
          />
        ) : undefined}
      </IssueSheet>
    );
  }
  return (
    <>
      <header className="panel-head" data-frame>
        {back}
        <StepBack nav={nav} />
        <p>
          {mark}
          {projectLink}
          <button
            type="button"
            className="text-link"
            data-nav={`panel-details:${p.id}`}
            aria-label={`Details of ${p.title}`}
            onClick={() => openDetails(p)}
          >
            Details
          </button>
        </p>
        {item && !form && (
          <button
            type="button"
            className="text-link"
            onClick={() => nav.turn({ ...at, editing: true }, shown)}
          >
            Edit
          </button>
        )}
        <CloseButton close={close} />
      </header>
      {error && (
        <p role="alert" className="panel-alert" data-frame>
          {error}
        </p>
      )}
      <fieldset
        className="panel-body work"
        disabled={busy}
        ref={body}
        // What was typed can be gone again, and then there is nothing to say of it.
        onInput={news.missed.length ? look : undefined}
      >
        {form ? (
          <WorkForm
            project={p}
            {...(item ? { item } : {})}
            revision={p.revision}
            items={[...items.values()]}
            send={send}
            refused={refused}
            cancel={() => (item && !epic ? nav.turn(at, shown) : close())}
          />
        ) : (
          <FoldsOf.Provider value={`issue:${p.id}:${item.id}`}>
            {/* A new bug or an idea says below its text whose it is (B153). */}
            {!asks && !entry && is && <WhatItIs is={is} id={panelId} />}
            <h2 tabIndex={-1} aria-describedby={entry ? whoseId : asks || is ? panelId : undefined}>
              <bdi>{item.title}</bdi>
            </h2>
            {/* Drawn above the title, where the focus starts, so Tab goes from there to the answer. */}
            {asks && <AsksLine asks={asks} item={item.id} id={panelId} />}
            {epic && (
              <p>
                <button type="button" className="soft" onClick={() => toPage(p.id, item.id)}>
                  Open this epic
                </button>
              </p>
            )}
            <IssueView
              project={p}
              item={item}
              now={now}
              entry={entry}
              work={shown.work && { epic: shown.work.epic, left: shown.work.rest?.length, done }}
              asks={asks}
              send={send}
              select={(id) => openItem(p, id)}
              openTopic={(topic, message) => openTopic(p.id, topic, message)}
              topics={topics}
              talk={shown.talk && !shown.left ? { ...shown.talk, turn: shown.turn } : undefined}
            />
          </FoldsOf.Provider>
        )}
      </fieldset>
      <WhileWriting project={p} news={news} asks={form ? undefined : asks} />
    </>
  );
}

function CloseButton({ close }: { close: () => void }) {
  return (
    <button
      type="button"
      className="panel-close"
      aria-label="Close"
      title="Close (Esc)"
      onClick={close}
    >
      <X size={17} aria-hidden="true" />
    </button>
  );
}
