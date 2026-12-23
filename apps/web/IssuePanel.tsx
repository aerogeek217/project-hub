import { ArrowLeft, X } from "lucide-react";
import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { WorkInput } from "../../packages/contracts/work";
import { refusalText } from "../../packages/core/control";
import { itemKeys } from "../../packages/core/keys";
import type { NeedRow } from "../../packages/core/now";
import { agentMark } from "../../packages/core/project";
import { waitsInTriage } from "../../packages/core/tiers";
import { triageRows } from "../../packages/core/triagePage";
import { workspace } from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { load, openedAt, submitWork } from "./catalog";
import { forget } from "./DiscussionForm";
import { FoldsOf } from "./Fold";
import { IssueView } from "./IssueView";
import { type KeyPlace, Keys } from "./KeyText";
import { messages, refusedWith } from "./refusals";
import { Changes } from "./SessionBoard";
import { Config, Mark } from "./Settings";
import type { Navigation, Page, Shown } from "./Shell";
import { ProjectDot } from "./TopBar";
import { useNow } from "./useNow";
import { Connected } from "./Waiting";
import { WorkForm } from "./WorkForm";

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
/** The pages that give the panel room beside their list. */
const hasRoom = (page: Page) =>
  page.kind === "issues" || (page.kind === "project" && page.view === "work");

const fields = "textarea, input:not([type=checkbox], [type=radio], [type=file])";
/** Whether something in the panel is typed and not saved. */
function typedIn(panel: Element) {
  return [...panel.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(fields)].some(
    (field) =>
      field.value !==
      (field.dataset.saved ?? (field.closest(".work-form") ? field.defaultValue : "")),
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
};
/**
 * One issue beside any page, or the form for a new one (B127, W21). The frame holds it, so the page
 * stays as it is. What is typed in it is kept when it closes.
 */
export function IssuePanel({ nav, keys, changes, projects, ...props }: Props) {
  const shown = nav.beside.at(-1);
  const project = projects.find((p) => p.id === shown?.project);
  const panel = useRef<HTMLElement>(null);
  const latest = useRef(nav);
  latest.current = nav;
  const { turn, left } = shown ?? {};
  // What opened the next one, on the way back to it. Else its heading.
  useEffect(() => {
    if (turn === undefined) return;
    panel.current?.scrollTo(0, 0);
    const link =
      left && panel.current?.querySelector<HTMLElement>(`[data-nav="${CSS.escape(left)}"]`);
    if (link) link.focus();
    if (!link || document.activeElement !== link)
      (
        panel.current?.querySelector<HTMLElement>(".work-form [name=title]") ??
        panel.current?.querySelector<HTMLElement>("h2")
      )?.focus({ preventScroll: true });
  }, [turn, left]);
  const open = turn !== undefined;
  /** What was open in it is closed again the next time. */
  function close() {
    forget("fold");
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
  return (
    <aside
      className="issue-panel"
      aria-label={shown.item ? "Issue" : "New issue"}
      data-beside={hasRoom(nav.page) || undefined}
      ref={panel}
    >
      <Keys.Provider value={keys}>
        <Changes.Provider value={changes}>
          <Content
            key={`${shown.project}:${shown.item}`}
            {...props}
            nav={nav}
            shown={shown}
            project={project}
            close={close}
          />
        </Changes.Provider>
      </Keys.Provider>
    </aside>
  );
}

function Content({
  project,
  shown,
  nav,
  put,
  needs,
  openNeed,
  openProject,
  close,
}: Omit<Props, "projects" | "keys" | "changes"> & {
  project: Project | undefined;
  shown: Shown;
  close: () => void;
}) {
  const prefs = useContext(Config);
  const answers = useAnswerDesk();
  const coordinator = useContext(Connected);
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refused, setRefused] = useState<Parameters<typeof WorkForm>[0]["refused"]>();
  const [reloads, reload] = useState(0);
  const body = useRef<HTMLFieldSetElement>(null);
  const had = useRef<Element | null>(null);
  const item =
    project && shown.item !== undefined ? workspace(project).items.get(shown.item) : undefined;
  const entry = useMemo(
    () =>
      project && item && waitsInTriage(item)
        ? triageRows([project], { standard: prefs.review, there: coordinator })
            .flatMap((row) => (row.kind === "entry" ? [row] : []))
            .find((row) => row.item.id === item.id)
        : undefined,
    [project, item, prefs.review, coordinator],
  );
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
          <span />
          <CloseButton close={close} />
        </header>
        <h2 tabIndex={-1}>This issue is no longer in the catalog.</h2>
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
  const need = item && needs.find((row) => row.projectId === p.id && row.itemId === item.id);
  // Several entries of one project are a single row there, which names none of them.
  const asks = need
    ? () => openNeed(need)
    : entry?.waits === "owner"
      ? () => answers.open(p.id, { entry: entry.item.id, label: "Open" })
      : undefined;
  return (
    <>
      <header className="panel-head">
        {nav.beside.length > 1 && (
          <button
            type="button"
            className="back"
            aria-label="Back to the issue before"
            title="Back to the issue before"
            onClick={nav.stepBack}
          >
            <ArrowLeft size={17} />
          </button>
        )}
        <p>
          {item && (
            <>
              <span>{mark ?? <Mark rows={prefs.kinds} id={item.kindId ?? item.kind} />}</span>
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
            Reload work
          </button>
        </p>
      )}
      <fieldset className="panel-body work" disabled={busy} ref={body} key={reloads}>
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
          <FoldsOf.Provider value={`${p.id}:${item.id}`}>
            <h2 tabIndex={-1}>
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
              openDiscussion={(discussion) =>
                nav.go({ kind: "project", id: p.id, view: "discussions", discussion })
              }
            />
          </FoldsOf.Provider>
        )}
      </fieldset>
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
