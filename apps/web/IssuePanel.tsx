import { ArrowLeft, Bug, Lightbulb, X } from "lucide-react";
import {
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import { requestRowId } from "../../packages/core/checks";
import { fieldsOf } from "../../packages/core/control";
import { leftWaiting, ownersNow } from "../../packages/core/coordinatorPage";
import { inboxRows } from "../../packages/core/inboxPage";
import { isBug, typeName } from "../../packages/core/issuePanel";
import { itemKeys } from "../../packages/core/keys";
import { heldLine } from "../../packages/core/levelPage";
import type { NeedRow } from "../../packages/core/now";
import type { IdeaAt } from "../../packages/core/oldIdeas";
import { drawnAsIdea } from "../../packages/core/picture";
import { startLine } from "../../packages/core/planPage";
import { agentMark } from "../../packages/core/project";
import { quoted } from "../../packages/core/requests";
import { waitsInTriage } from "../../packages/core/tiers";
import { triageRows } from "../../packages/core/triagePage";
import { type Told, waitsOn } from "../../packages/core/whatNext";
import { workspace } from "../../packages/core/work";
import { forget } from "./DiscussionForm";
import { FoldsOf } from "./Fold";
import { type CameBy, whoseId } from "./IdeaView";
import { type Asks, IssueView } from "./IssueView";
import { type KeyPlace, Keys } from "./KeyText";
import { Said } from "./Said";
import { Changes } from "./SessionBoard";
import { Config, Mark } from "./Settings";
import type { Beside, Navigation, Page, Shown } from "./Shell";
import { ProjectDot } from "./TopBar";
import { useKeepsPlace } from "./useKeepsPlace";
import { useNow, useStandard } from "./useNow";
import type { Topics } from "./useTopics";
import { useWrite } from "./useWrite";
import { Checked, Connected } from "./Waiting";
import { WhatItIs } from "./WhatNext";
import { useNews, WhileWriting } from "./WhileWriting";
import { type Clash, type Send, WorkForm } from "./WorkForm";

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
  return (
    <Keys.Provider value={keys}>
      <main className="wrap paged" inert={covered && small}>
        {children}
      </main>
    </Keys.Provider>
  );
}
/** The pages that give the panel room beside their list. The big picture needs all of its own. */
const hasRoom = (page: Page) => page.kind === "issues";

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
  openTopic: (projectId: string, topic: string) => void;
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
  useKeepsPlace(panel, turn);
  // What opened the next one, on the way back to it. Else its heading.
  useEffect(() => {
    if (turn === undefined) return;
    panel.current?.scrollTo(0, 0);
    const part =
      fold && panel.current?.querySelector<HTMLDetailsElement>(`[data-fold="${CSS.escape(fold)}"]`);
    if (part) {
      part.open = true;
      part.querySelector("summary")?.focus();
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
    if (!link || document.activeElement !== link)
      (
        panel.current?.querySelector<HTMLElement>(".work-form [name=title]") ??
        panel.current?.querySelector<HTMLElement>("h2")
      )?.focus({ preventScroll: true });
  }, [turn, left, fold, work]);
  const open = turn !== undefined;
  /** What was open in it is closed again the next time. */
  function close() {
    forget("fold:issue");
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
  const back = nav.page.kind === "issues" && (
    <button type="button" className="soft panel-list" onClick={close}>
      <ArrowLeft size={16} aria-hidden="true" /> Back to the {covers}
    </button>
  );
  return (
    <aside
      className="issue-panel"
      aria-label={shown.idea ? "Idea" : shown.item ? "Issue" : "New issue"}
      data-beside={(hasRoom(nav.page) && !over) || undefined}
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
            />
          ) : (
            <Loose key={shown.idea} nav={nav} back={back} close={close}>
              {idea(shown.idea, { left: rest.length, done })}
            </Loose>
          )}
        </Changes.Provider>
      </Keys.Provider>
    </aside>
  );
}

const StepBack = ({ nav }: { nav: Navigation }) =>
  nav.beside.length > 1 && (
    <button
      type="button"
      className="back"
      aria-label="Back to the issue before"
      title="Back to the issue before"
      onClick={nav.stepBack}
    >
      <ArrowLeft size={17} />
    </button>
  );
/** What waits is a session of a program or a note, which no project has. */
const asksElse = ({ kind }: NeedRow): Told => ({
  text:
    kind === "note"
      ? "A note someone left for you."
      : "A session that works on this is waiting for you.",
  names: [],
});
/** What the way to where the owner answers is called. */
const goWords: Partial<Record<NeedRow["kind"], string>> = {
  ...{ decide: "Answer", verify: "Check", review: "Check", plan: "Read the plan" },
};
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
      {children || <h2 tabIndex={-1}>This idea isn't here any more.</h2>}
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
  topics,
  close,
  done,
}: Omit<Props, "projects" | "keys" | "changes" | "over" | "covers" | "idea" | "nextIdea"> & {
  project: Project | undefined;
  shown: Shown;
  /** Goes back to a list that the panel covers. */
  back: ReactNode;
  close: () => void;
  /** An idea was answered. */
  done: () => void;
}) {
  const prefs = useContext(Config);
  const there = useContext(Connected);
  const coordinator = useContext(Checked);
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refused, setRefused] = useState<Parameters<typeof WorkForm>[0]["refused"]>();
  const body = useRef<HTMLFieldSetElement>(null);
  const had = useRef<Element | null>(null);
  const [, look] = useReducer((n: number) => n + 1, 0);
  // It is always as it is now. What they write about it stays as they typed it (B141).
  const news = useNews(project, shown.item, !!shown.editing || writesInPanel());
  const write = useWrite(project ? [project] : [], put);
  const item =
    project && shown.item !== undefined ? workspace(project).items.get(shown.item) : undefined;
  const standard = useStandard(project ? [project] : [], prefs.review, now);
  const entry = useMemo(
    () =>
      project && item && waitsInTriage(item)
        ? triageRows([project], { standard, there })
            .flatMap((row) => (row.kind === "entry" ? [row] : []))
            .find((row) => row.item.id === item.id)
        : undefined,
    [project, item, standard, there],
  );
  // What a new bug or an idea asks is what the panel itself asks below, so nothing leads away from there.
  const own = needs.filter(
    (row) => row.projectId === project?.id && row.itemId === shown.item && row.kind !== "triage",
  );
  const need = own.find(({ kind }) => goWords[kind]) ?? own[0];
  // What waits on it, in the words of the Inbox (B139).
  const { is, asked } = useMemo(() => {
    if (!project || !item) return {};
    const projects = [project];
    const review = prefs.review;
    const left = leftWaiting(projects, { standard: review, coordinator, now });
    const owners = ownersNow(projects, { standard: review, there, now });
    const triage = entry ? [entry] : [];
    const rows = inboxRows({ projects, triage, left, owners, standard: review, there, now });
    // The one the button leads to, before any other.
    const first = rows.filter(({ id }) => id === need?.id);
    const is = waitsOn([...first, ...rows], item.id, { standard, there });
    return { is, asked: first.length ? is : undefined };
  }, [project, item, entry, prefs.review, standard, there, coordinator, now, need?.id]);
  // A field that saves is off for a moment, and a button can be gone after it: the focus stays here.
  useEffect(() => {
    const from = had.current;
    if (busy || !from) return;
    had.current = null;
    const at = document.activeElement;
    if (at && at !== document.body && at !== from) return;
    if (from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true });
    if (document.activeElement !== from)
      body.current
        ?.closest("aside")
        ?.querySelector<HTMLElement>("h2")
        ?.focus({ preventScroll: true });
  }, [busy]);
  if (!project || (shown.item !== undefined && !item))
    return (
      <>
        <header className="panel-head">
          {back}
          <span />
          <CloseButton close={close} />
        </header>
        <h2 tabIndex={-1}>This issue isn't in Hub any more.</h2>
      </>
    );
  const p = project;
  const at = { project: p.id, ...(item ? { item: item.id } : {}) };
  const send: Send = async (action, opened) => {
    had.current = document.activeElement;
    setBusy(true);
    const sent = await write(p, action, opened);
    setBusy(false);
    if (!sent.ok) {
      const fields = action.type === "edit" && workspace(sent.project).items.get(action.id);
      // The form asks about these itself, beside what is typed.
      const clash =
        shown.editing && sent.clash && fields
          ? ({ names: sent.clash, now: fieldsOf(fields) } as Clash)
          : undefined;
      setRefused({ reason: sent.reason, ...(clash ? { clash } : {}) });
      setError(clash ? "" : sent.text);
      return false;
    }
    setError("");
    news.close();
    const made = action.type === "create" ? sent.requestId : shown.editing && shown.item;
    if (made) nav.turn({ project: p.id, item: made }, shown);
    return true;
  };
  const { items } = workspace(p);
  const form = !item || shown.editing;
  const mark = item && agentMark(p, item);
  const idea = !!item && drawnAsIdea(item);
  const holds = !!item?.heldFor && need?.id === requestRowId(p, item.heldFor);
  const asks: Asks | undefined = item &&
    need && {
      id: need.id,
      ...{ holds, plan: need.kind === "plan" },
      is: asked ?? asksElse(need),
      // What stops until they answer, or else the question itself.
      more:
        need.kind === "plan"
          ? startLine(p, item, workspace(p).items, standard)?.text
          : holds
            ? heldLine(p, item)
            : need.kind === "decide"
              ? quoted(need.title)
              : undefined,
      go: goWords[need.kind] ?? "Open in the Inbox",
      open: () => openNeed(need),
    };
  return (
    <>
      <header className="panel-head" data-frame>
        {back}
        <StepBack nav={nav} />
        <p>
          {item && (
            <>
              {idea ? (
                <IdeaMark />
              ) : isBug(item) && !mark ? (
                <span className="bug-mark">
                  <Bug size={16} aria-hidden="true" /> {typeName(item, prefs.kinds)}
                </span>
              ) : (
                <span>{mark ?? <Mark rows={prefs.kinds} id={item.kindId ?? item.kind} />}</span>
              )}
              <b className="key">{itemKeys(p).get(item.id) ?? item.id.slice(0, 8)}</b>
            </>
          )}
          <button
            type="button"
            className="text-link"
            data-nav={`panel-project:${p.id}`}
            aria-label={`Open ${p.title}`}
            onClick={() => openProject(p)}
          >
            <ProjectDot id={p.id} /> <bdi>{p.title}</bdi>
          </button>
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
            cancel={() => (item ? nav.turn(at, shown) : close())}
          />
        ) : (
          <FoldsOf.Provider value={`issue:${p.id}:${item.id}`}>
            {/* A new bug or an idea says below its text whose it is (B153). */}
            {!asks && !entry && is && <WhatItIs is={is} id={panelId} />}
            <h2 tabIndex={-1} aria-describedby={entry ? whoseId : asks || is ? panelId : undefined}>
              <bdi>{item.title}</bdi>
            </h2>
            {/* Drawn above the title, where the focus starts, so Tab goes from there to the answer. */}
            {asks && <AsksLine asks={asks} item={item.id} />}
            <IssueView
              project={p}
              item={item}
              now={now}
              entry={entry}
              work={shown.work && { epic: shown.work.epic, left: shown.work.rest?.length, done }}
              asks={asks}
              send={send}
              select={(id) => nav.show({ project: p.id, item: id })}
              openTopic={(topic) => openTopic(p.id, topic)}
              topics={topics}
            />
          </FoldsOf.Provider>
        )}
      </fieldset>
      <WhileWriting project={p} news={news} asks={form ? undefined : asks} />
    </>
  );
}

/** That the issue waits for the owner, said once: what it is, and the way to where they answer it. */
const AsksLine = ({ asks: { is, more, go, open }, item }: { asks: Asks; item: string }) => (
  <div className="panel-asks" data-tone="wait">
    <div>
      <WhatItIs is={is} id={panelId} />
      {more && (
        <p>
          <Said text={more} />
        </p>
      )}
    </div>
    <button type="button" className="primary" data-nav={`asks:${item}`} onClick={open}>
      {go}
    </button>
  </div>
);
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
