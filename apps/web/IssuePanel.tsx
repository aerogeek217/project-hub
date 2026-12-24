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
import type { WorkInput } from "../../packages/contracts/work";
import { refusalText } from "../../packages/core/control";
import { leftWaiting } from "../../packages/core/coordinatorPage";
import { inboxRows } from "../../packages/core/inboxPage";
import { isBug, typeName } from "../../packages/core/issuePanel";
import { itemKeys } from "../../packages/core/keys";
import type { NeedRow } from "../../packages/core/now";
import { drawnAsIdea } from "../../packages/core/picture";
import { agentMark } from "../../packages/core/project";
import { waitsInTriage } from "../../packages/core/tiers";
import { triageRows } from "../../packages/core/triagePage";
import { waitsOn } from "../../packages/core/whatNext";
import { workspace } from "../../packages/core/work";
import { load, openedAt, submitWork } from "./catalog";
import { forget } from "./DiscussionForm";
import { FoldsOf } from "./Fold";
import { type Asks, IssueView } from "./IssueView";
import { type KeyPlace, Keys } from "./KeyText";
import { messages, refusedWith } from "./refusals";
import { Changes } from "./SessionBoard";
import { Config, Mark } from "./Settings";
import type { Navigation, Page, Shown } from "./Shell";
import { ProjectDot } from "./TopBar";
import { useNow } from "./useNow";
import { Checked, Connected } from "./Waiting";
import { WhatItIs } from "./WhatNext";
import { useAsRead, WhileWriting } from "./WhileWriting";
import { WorkForm } from "./WorkForm";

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
  /** It lies over the page, which has no room to give. */
  over: boolean;
  /** What of Issues it covers in a narrow window, such as "list". */
  covers: string;
  /** An idea that belongs to no project, or undefined when the journal has no such one. */
  idea: (id: string) => ReactNode;
};
/**
 * One issue beside any page, or the form for a new one (B127, W21). The frame holds it, so the page
 * stays as it is. What is typed in it is kept when it closes.
 */
export function IssuePanel({ nav, keys, changes, projects, over, covers, idea, ...props }: Props) {
  const shown = nav.beside.at(-1);
  const project = projects.find((p) => p.id === shown?.project);
  const panel = useRef<HTMLElement>(null);
  const latest = useRef(nav);
  latest.current = nav;
  const { turn, left, fold } = shown ?? {};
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
    const link =
      left && panel.current?.querySelector<HTMLElement>(`[data-nav="${CSS.escape(left)}"]`);
    if (link) link.focus();
    if (!link || document.activeElement !== link)
      (
        panel.current?.querySelector<HTMLElement>(".work-form [name=title]") ??
        panel.current?.querySelector<HTMLElement>("h2")
      )?.focus({ preventScroll: true });
  }, [turn, left, fold]);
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
            />
          ) : (
            <Loose key={shown.idea} nav={nav} back={back} close={close}>
              {idea(shown.idea)}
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
const question = { says: "Waiting for your answer", go: "Answer" };
const check = { says: "Waiting for you", go: "Check" };
/** How the panel says that the issue waits for the owner, and what the way there is called. */
const asksWords: Partial<Record<string, typeof check>> & { other: typeof check } = {
  ...{ decide: question, verify: check, review: check },
  plan: { says: "Waiting for you", go: "Read the plan" },
  other: { says: "Waiting for you", go: "Open in the Inbox" },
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
  project: latest,
  shown,
  back,
  nav,
  put,
  needs,
  openNeed,
  openProject,
  openDetails,
  openTopic,
  close,
}: Omit<Props, "projects" | "keys" | "changes" | "over" | "covers" | "idea"> & {
  project: Project | undefined;
  shown: Shown;
  /** Goes back to a list that the panel covers. */
  back: ReactNode;
  close: () => void;
}) {
  const prefs = useContext(Config);
  const there = useContext(Connected);
  const coordinator = useContext(Checked);
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refused, setRefused] = useState<Parameters<typeof WorkForm>[0]["refused"]>();
  const [reloads, reload] = useState(0);
  const body = useRef<HTMLFieldSetElement>(null);
  const had = useRef<Element | null>(null);
  const [, look] = useReducer((n: number) => n + 1, 0);
  const asRead = useAsRead(latest, shown.item, !!shown.editing || writesInPanel());
  const { project } = asRead;
  const item =
    project && shown.item !== undefined ? workspace(project).items.get(shown.item) : undefined;
  const entry = useMemo(
    () =>
      project && item && waitsInTriage(item)
        ? triageRows([project], { standard: prefs.review, there })
            .flatMap((row) => (row.kind === "entry" ? [row] : []))
            .find((row) => row.item.id === item.id)
        : undefined,
    [project, item, prefs.review, there],
  );
  // What waits on it, in the words of the Inbox (B139).
  const is = useMemo(() => {
    if (!project || !item) return undefined;
    const projects = [project];
    const standard = prefs.review;
    const left = leftWaiting(projects, { standard, coordinator, now });
    const triage = entry ? [entry] : [];
    return waitsOn(inboxRows({ projects, triage, left, standard, now }), item.id);
  }, [project, item, entry, prefs.review, coordinator, now]);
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
  async function send(action: WorkInput, opened?: number) {
    had.current = document.activeElement;
    setBusy(true);
    const result = await submitWork(openedAt(p, opened), action);
    setBusy(false);
    if (!result.ok) {
      setRefused({ reason: result.reason });
      // A question, a hold or a reservation names the item in the way (B70, B72).
      const named =
        "id" in action && action.id ? refusalText(p, action.id, result.reason) : undefined;
      setError(named ?? refusedWith(action, result));
      return false;
    }
    setError("");
    asRead.close();
    put(result.project);
    const work = result.project.history.at(-1)?.work;
    if (work && "item" in work && (action.type === "create" || shown.editing))
      nav.turn({ project: p.id, item: work.item.id }, shown);
    return true;
  }
  async function readAgain() {
    try {
      const fresh = (await load()).find((one) => one.id === p.id);
      if (!fresh) throw Error();
      put(fresh);
      asRead.reread(fresh);
      // What is typed is kept, and the form takes up the rest anew.
      reload((n) => n + 1);
      setError("");
    } catch {
      setError(messages.storage);
    }
  }
  const { items } = workspace(p);
  const form = !item || shown.editing;
  const mark = item && agentMark(p, item);
  // What a new bug or an idea asks is what the panel itself asks below, so nothing leads away from there.
  const idea = !!item && drawnAsIdea(item);
  const need =
    item &&
    needs.find((row) => row.projectId === p.id && row.itemId === item.id && row.kind !== "triage");
  const asks: Asks | undefined = need
    ? { ...(asksWords[need.kind] ?? asksWords.other), open: () => openNeed(need) }
    : undefined;
  return (
    <>
      <header className="panel-head">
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
        <p role="alert" className="panel-alert">
          {error}{" "}
          <button type="button" className="text-link" onClick={() => void readAgain()}>
            Reload
          </button>
        </p>
      )}
      <fieldset
        className="panel-body work"
        disabled={busy}
        ref={body}
        key={reloads}
        // What was typed can be gone again, and then nothing holds the issue.
        onInput={asRead.held ? look : undefined}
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
            {is && <WhatItIs is={is} id={panelId} />}
            <h2 tabIndex={-1} aria-describedby={is && panelId}>
              <bdi>{item.title}</bdi>
            </h2>
            <IssueView
              project={p}
              item={item}
              now={now}
              entry={entry}
              asks={asks}
              send={send}
              select={(id) => nav.show({ project: p.id, item: id })}
              openTopic={(topic) => openTopic(p.id, topic)}
            />
          </FoldsOf.Provider>
        )}
      </fieldset>
      <WhileWriting
        news={asRead.news}
        close={asRead.close}
        show={() => {
          asRead.show();
          setError("");
          // The form takes up the change, and keeps what was typed.
          if (form) reload((n) => n + 1);
        }}
      />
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
