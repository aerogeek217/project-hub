import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { PlanningEntry } from "../../packages/contracts/planning";
import { display, historical } from "../../packages/contracts/preferences";
import { author } from "../../packages/core";
import { itemKeys } from "../../packages/core/keys";
import { mapsRequirements, requirementCounts } from "../../packages/core/requirementPage";
import { openWork } from "../../packages/core/shell";
import { issueStandard } from "../../packages/core/standard";
import { workspace } from "../../packages/core/work";
import { projectSessions, sessionClock } from "../../packages/core/workSession";
import { Artwork, hasCover } from "./Artwork";
import { demo } from "./catalog";
import { CoverDesigner, Repository } from "./Discovery";
import { DocsPage, docsBridge } from "./Docs";
import { Draft } from "./Draft";
import { Fold, FoldsOf } from "./Fold";
import { SessionsPanel } from "./Harness";
import { entryLine, summary } from "./Knowledge";
import { ChecksButton } from "./Levels";
import { Locations } from "./Locations";
import { Markdown } from "./Markdown";
import { AllWork, Plan, WorkLists } from "./Project";
import { ReleaseNotes } from "./ReleaseNotes";
import { MapCounts } from "./Requirements";
import { type ProjectPageState, RequirementsPart } from "./RequirementsPart";
import { HoldRefresh } from "./refreshHold";
import { SessionPanel } from "./Session";
import type { Sync } from "./SessionBoard";
import { Config, Mark } from "./Settings";
import { type Crumb, Crumbs, type Navigation, type ProjectView } from "./Shell";
import { Shortcuts } from "./Shortcuts";
import { moment } from "./time";
import { useFocus } from "./useFocus";

const historyShown = 50;

/**
 * What is known about a project and isn't work (W21, B134): its summary, its places on disk, what
 * the owner wants of it and checks, and its records. Its work is in Issues. Everything but the
 * summary is folded, and docs, release notes and history are pages of their own.
 */
export function ProjectDetails({
  project,
  page,
  nav,
  path,
  waits,
  openWaits,
  now,
  sync,
  agentWork,
  showAgentWork,
  agents,
  promotion,
  openIdea,
  openWorkflow,
  openItem,
  openPicture,
  openMessages,
  openProposal,
  edit,
  update,
}: {
  project: Project;
  page: ProjectPageState;
  nav: Navigation;
  path: Crumb[];
  /** How much in it waits for the owner, as the Inbox counts it. */
  waits: number;
  /** The Inbox, with only this project chosen. */
  openWaits: () => void;
  /** The clock the pages share. */
  now: number;
  /** When Hub last answered this window, in the app (PH-5). */
  sync?: Sync | undefined;
  agentWork: boolean;
  showAgentWork: (shown: boolean) => void;
  agents: () => void;
  promotion?: PlanningEntry | undefined;
  /** The idea a project was made from, and its workflow. */
  openIdea: (id: string) => void;
  openWorkflow: (id: string) => void;
  /** Opens an issue beside the page (B127). */
  openItem: (item: string) => void;
  /** The big picture and Messages, with only this project chosen. */
  openPicture: () => void;
  openMessages: () => void;
  /** The Inbox, on what an agent proposes for a requirement. */
  openProposal: (requirement: string) => void;
  edit: () => void;
  update: (p: Project) => void;
}) {
  const prefs = useContext(Config);
  const { view } = page;
  // What a link shows of itself. Linked folders aren't counted: Hub reads them when Docs opens.
  const counts = useMemo(
    () => ({
      docs:
        docsBridge() && project.locations.length ? "" : ` (${workspace(project).documents.size})`,
      work: openWork(project),
      // Release notes are made of requirements, so there are none without (B68).
      notes: mapsRequirements(project),
    }),
    [project],
  );
  /** Back when Details is the page before, or else Details in place. */
  function details() {
    const before = nav.previous();
    if (before?.kind === "project" && before.id === project.id && !before.view) nav.back();
    else nav.replace({ kind: "project", id: project.id });
  }
  // From Details another page of it is a step forward. Between those it replaces the last.
  function show(next: ProjectView | undefined) {
    if (next === view) return;
    if (!next) details();
    else if (!view) nav.go({ kind: "project", id: project.id, view: next });
    else nav.replace({ kind: "project", id: project.id, view: next });
  }
  const link = (label: string, press: () => void, to?: ProjectView | "details") => (
    <li key={label}>
      {/* biome-ignore lint/a11y/useSemanticElements: navigates in memory, with no URL */}
      <button
        type="button"
        role="link"
        aria-current={to === (view ?? "details") ? "page" : undefined}
        data-nav={`project-link:${to ?? label}`}
        onClick={press}
      >
        {label}
      </button>
    </li>
  );
  const pages: Record<ProjectView, () => ReactNode> = {
    docs: () => (
      <DocsPage
        key="docs"
        project={project}
        doc={page.doc}
        note={page.note}
        nav={nav}
        update={update}
      />
    ),
    history: () => <History project={project} />,
    release: () => <ReleaseNotes key={project.id} project={project} />,
    // Until the lists of work are only in Issues (B133).
    work: () => (
      <AllWork
        project={project}
        page={page}
        nav={nav}
        agentWork={agentWork}
        showAgentWork={showAgentWork}
        openItem={openItem}
        update={update}
      />
    ),
    plan: () => <Plan project={project} openItem={openItem} openPicture={openPicture} />,
  };
  return (
    <section className="project-page page" aria-label={project.title}>
      <div className="project-bar">
        <Crumbs path={path} current={project.title} back={nav.back}>
          {project.key && <small className="prefix">{project.key}</small>}
          <small className="project-status">
            <Mark rows={prefs.statuses} id={project.status} />
          </small>
        </Crumbs>
        <ChecksButton project={project} standard={prefs.review} update={update} />
        <button type="button" className="soft" onClick={edit}>
          Edit project
        </button>
      </div>
      <nav className="project-links" aria-label="More about this project">
        <ul>
          {link("Details", () => show(undefined), "details")}
          {link(`Docs${counts.docs}`, () => show("docs"), "docs")}
          {counts.notes && link("Release notes", () => show("release"), "release")}
          {link("History", () => show("history"), "history")}
          {link("Big picture", openPicture)}
          {link("Messages", openMessages)}
          {link(`All work (${counts.work} open)`, () => show("work"), "work")}
          {link("Plan", () => show("plan"), "plan")}
        </ul>
      </nav>
      {view ? (
        <div className="project-sub">{pages[view]()}</div>
      ) : (
        <Details
          project={project}
          page={page}
          nav={nav}
          waits={waits}
          openWaits={openWaits}
          now={now}
          sync={sync}
          agents={agents}
          promotion={promotion}
          openIdea={openIdea}
          openWorkflow={openWorkflow}
          openItem={openItem}
          openPicture={openPicture}
          openProposal={openProposal}
          update={update}
          work={
            <WorkLists
              project={project}
              now={now}
              agentWork={agentWork}
              showAgentWork={showAgentWork}
              openItem={openItem}
              openLater={() =>
                nav.go({ kind: "project", id: project.id, view: "work", lanes: true })
              }
              update={update}
            />
          }
        />
      )}
    </section>
  );
}

function Details({
  project,
  page,
  nav,
  waits,
  openWaits,
  now,
  sync,
  agents,
  promotion,
  openIdea,
  openWorkflow,
  openItem,
  openPicture,
  openProposal,
  update,
  work,
}: {
  project: Project;
  page: ProjectPageState;
  nav: Navigation;
  waits: number;
  /** The Inbox, with only this project chosen. */
  openWaits: () => void;
  now: number;
  sync: Sync | undefined;
  agents: () => void;
  promotion: PlanningEntry | undefined;
  openIdea: (id: string) => void;
  openWorkflow: (id: string) => void;
  openItem: (item: string) => void;
  openPicture: () => void;
  openProposal: (requirement: string) => void;
  update: (p: Project) => void;
  work: ReactNode;
}) {
  const data = useFocus(project);
  const keys = useMemo(() => itemKeys(project), [project]);
  const counts = useMemo(() => requirementCounts(project), [project]);
  // Sessions with no open issue of this project to show them on.
  const { items } = workspace(project);
  const loose = data.sessions.filter((h) => {
    const held = h.itemId ? items.get(h.itemId) : undefined;
    return !held || held.stage === "Done";
  });
  const asked = useRef<HTMLDetailsElement>(null);
  // What leads to a requirement opens the fold it is in.
  const asks = !!(page.requirement || page.write);
  useEffect(() => {
    if (asks && asked.current) asked.current.open = true;
  }, [asks]);
  const folders = project.locations.length;
  return (
    <FoldsOf.Provider value={`project:${project.id}`}>
      <div className="project-details">
        <About
          project={project}
          promotion={promotion}
          openIdea={openIdea}
          openWorkflow={openWorkflow}
        />
        <div className="folds">
          <Fold
            name="Requirements"
            note={counts.total ? <MapCounts counts={counts} /> : "none yet"}
            start={asks}
            at={asked}
          >
            <RequirementsPart
              project={project}
              page={page}
              nav={nav}
              data={data}
              now={now}
              openItem={openItem}
              openPicture={openPicture}
              toProposal={openProposal}
              update={update}
            />
          </Fold>
          <Fold name="Work sessions" note={<SessionNote project={project} now={now} />}>
            <SessionPanel
              project={project}
              keys={keys}
              now={now}
              sync={sync}
              waits={waits}
              openWaits={openWaits}
              openItem={openItem}
              update={update}
            />
            <SessionsPanel holds={loose} keys={keys} />
          </Fold>
          <Forms>
            <Fold
              name="Places on disk"
              note={folders ? `${folders} ${folders === 1 ? "folder" : "folders"}` : "none yet"}
            >
              <Locations project={project} update={update} />
            </Fold>
            <Repository
              key={JSON.stringify(project.locations)}
              project={project}
              opened={page.github}
              update={update}
            />
            {!demo && <Shortcuts project={project} />}
            {!demo && <CoverDesigner project={project} update={update} />}
            <Draft key={project.revision} project={project} update={update} />
          </Forms>
          <Fold name="For agents">
            <h3>Agent issue standard</h3>
            <ol>
              {issueStandard.split("\n").map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
            {!demo && (
              <button type="button" className="text-link" onClick={agents}>
                CLI and MCP access
              </button>
            )}
          </Fold>
          {/* Until the lists of work are only in Issues (B133). */}
          <Fold name="In work and up next">{work}</Fold>
        </div>
      </div>
    </FoldsOf.Provider>
  );
}

/** What the owner wrote about it, and where it came from. */
function About({
  project,
  promotion,
  openIdea,
  openWorkflow,
}: {
  project: Project;
  promotion: PlanningEntry | undefined;
  openIdea: (id: string) => void;
  openWorkflow: (id: string) => void;
}) {
  const prefs = useContext(Config);
  const facts: [string, ReactNode][] = [
    ["Next action", project.nextAction && <Markdown inline text={project.nextAction} />],
    ["Resume when", project.resumeConditions],
    ["Come back on", project.revisitDate],
    ["Priority", <Mark key="priority" rows={prefs.priorities} id={project.priority} />],
    ["Categories", project.categories.length > 0 && marks(prefs.categories, project.categories)],
    ["Tags", project.tags.length > 0 && marks(prefs.tags, project.tags)],
  ];
  return (
    <section className="project-about" aria-label="About this project">
      <div>
        {project.brief ? (
          <Markdown className="brief" text={project.brief} />
        ) : (
          <p className="quiet">No summary yet. Edit the project to add one.</p>
        )}
        <dl>
          {facts
            .filter(([, value]) => value)
            .map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
        </dl>
        {promotion?.action.type === "promote" && (
          <p className="actions">
            <button
              type="button"
              className="text-link"
              onClick={() => {
                if (promotion.action.type === "promote") openIdea(promotion.action.ideaId);
              }}
            >
              The idea it came from
            </button>
            <button
              type="button"
              className="text-link"
              onClick={() => openWorkflow(promotion.requestId)}
            >
              Its workflow
            </button>
          </p>
        )}
      </div>
      {hasCover(project) && <Artwork id={project.id} title={project.title} cover={project.cover} />}
    </section>
  );
}
const marks = (rows: Parameters<typeof Mark>[0]["rows"], ids: readonly string[]) => (
  <ul>
    {ids.map((id) => (
      <li key={id}>
        <Mark rows={rows} id={id} />
      </li>
    ))}
  </ul>
);

/** How the last work session stands, for its closed fold. */
function SessionNote({ project, now }: { project: Project; now: number }) {
  const last = [...projectSessions(project).values()].at(-1);
  if (!last) return "none yet";
  const { phase } = sessionClock(last, new Date(now));
  if (phase !== "finished" && phase !== "over") return "one is open";
  return `the last ended ${moment(last.finished ?? last.end)}`;
}

/** Parts with forms of their own. While one is open, nothing refreshes the page under what is typed. */
function Forms({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const at = box.current;
    // It doesn't bubble, but whoever stands above hears it on its way down.
    const look = () => setOpen(!!at?.querySelector(":scope > details[open]"));
    look();
    at?.addEventListener("toggle", look, true);
    return () => at?.removeEventListener("toggle", look, true);
  }, []);
  return (
    <div className="project-forms" ref={box}>
      {open && <HoldRefresh />}
      {children}
    </div>
  );
}

/** Every change to the project, newest first. */
function History({ project }: { project: Project }) {
  const prefs = useContext(Config);
  const [limit, setLimit] = useState(historyShown);
  const entries = project.history.slice().reverse();
  const { items } = workspace(project);
  return (
    <section className="project-history" aria-labelledby="project-history">
      <h2 id="project-history">Change history ({project.history.length})</h2>
      {entries.slice(0, limit).map((item) => (
        <article key={item.revision}>
          <small>
            {author(item)} · {new Date(item.at).toLocaleString()} · v{item.revision}
          </small>
          {item.github !== undefined && (
            <p>{item.github ? `GitHub · ${item.github.repo}` : "GitHub unlinked"}</p>
          )}
          {item.work && <p>{entryLine(item, items)}</p>}
          {item.after.key && item.before?.key !== item.after.key && (
            <p>Key prefix · {[item.before?.key, item.after.key].filter(Boolean).join(" → ")}</p>
          )}
          {item.launch && <p>{summary(item)}</p>}
          {item.location && (
            <p>
              {item.location.before ? (item.location.after ? "Relinked" : "Detached") : "Attached"}{" "}
              ·{" "}
              {[item.location.before?.path, item.location.after?.path].filter(Boolean).join(" → ")}
            </p>
          )}
          <p>
            {item.after.title} · {historical(prefs, "statuses", item.after.status)} ·{" "}
            {historical(prefs, "priorities", item.after.priority)}
          </p>
          <p>
            {[
              item.after.brief,
              item.after.nextAction,
              item.after.resumeConditions,
              item.after.revisitDate,
              ...item.after.categories.map((x) => display(prefs.categories, x)),
              ...item.after.tags.map((x) => display(prefs.tags, x)),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </article>
      ))}
      {entries.length > limit && (
        <button type="button" className="more" onClick={() => setLimit(limit + historyShown)}>
          Show more ({entries.length - limit} older)
        </button>
      )}
    </section>
  );
}
