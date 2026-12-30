import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import type { CommitsResult } from "../../packages/contracts/commits";
import type { PlanningEntry } from "../../packages/contracts/planning";
import { display, type Preferences } from "../../packages/contracts/preferences";
import { details } from "../../packages/core";
import { namesIn } from "../../packages/core/activity";
import { cloudBox } from "../../packages/core/cloudSays";
import { dayOf, moment } from "../../packages/core/dates";
import {
  asPlaced,
  type DetailsFrom,
  type DetailsOpen,
  detailsPlaces,
  looseSessions,
  noneWanted,
  sessionNote,
} from "../../packages/core/detailsPage";
import type { Focus } from "../../packages/core/focus";
import { openCount } from "../../packages/core/issuesPage";
import { itemKeys } from "../../packages/core/keys";
import type { NeedRow } from "../../packages/core/now";
import { ownerWrote } from "../../packages/core/pictureView";
import { type FieldName, fieldNames, fieldText } from "../../packages/core/projectFields";
import { quoted } from "../../packages/core/requests";
import { mapsRequirements, requirementCounts } from "../../packages/core/requirementPage";
import { rulesFor } from "../../packages/core/standard";
import { workspace } from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { Artwork, hasCover } from "./Artwork";
import { CloudChoice, CloudLine, useCloudChoice } from "./CloudWork";
import { CommitList, commitsFold } from "./Commits";
import { demo } from "./catalog";
import { copyText } from "./copy";
import { CoverDesigner, Repository } from "./Discovery";
import { keep, keptAs } from "./DiscussionForm";
import { DocsPage, docsBridge } from "./Docs";
import { EditProject, useEditLabel } from "./EditProject";
import { Fold, FoldsOf } from "./Fold";
import { SessionsPanel } from "./Harness";
import { KeepsSize } from "./KeepsSize";
import { entryLine } from "./Knowledge";
import { Locations } from "./Locations";
import { Markdown } from "./Markdown";
import { ProjectTop } from "./ProjectTop";
import { Publishing } from "./Publishing";
import { ReleaseNotes } from "./ReleaseNotes";
import { MapCounts } from "./Requirements";
import { type ProjectPageState, RequirementsPart } from "./RequirementsPart";
import { Named } from "./Said";
import { SessionPanel } from "./Session";
import type { Sync } from "./SessionBoard";
import { Config, Mark, Options } from "./Settings";
import { type Crumb, Crumbs, type Navigation, type ProjectView } from "./Shell";
import { Shortcuts } from "./Shortcuts";
import { SyncLine } from "./SyncSwitch";
import { saveFields } from "./saveFields";
import { useFocus } from "./useFocus";
import { useStill } from "./useStill";

const historyShown = 50;
const sessionsFold = "Work sessions";
/** Opens that part of a project's Details, for a link that leads to it. */
export const unfoldSessions = (project: string) =>
  keep(`fold:project:${project}:${sessionsFold}`, true);
/**
 * What is known about a project and isn't work (W21, B134): what it is for, its folders, what
 * the owner wants of it and checks, and its records. Its work is in Issues. Everything but
 * what it is for is folded, and docs, release notes and history are pages of their own. It says
 * what is so now, and while the owner is in the page everything stays where it was put (B141).
 */
export function ProjectDetails({
  project,
  page,
  nav,
  path,
  waits,
  openWaits,
  needs,
  openNeed,
  now,
  sync,
  agents,
  rules,
  promotion,
  openIdea,
  openWorkflow,
  openItem,
  openPicture,
  openIssues,
  openMessages,
  openProposal,
  removed,
  update: put,
  removal,
}: {
  project: Project;
  page: ProjectPageState;
  nav: Navigation;
  path: Crumb[];
  /** How much in it waits for the owner, as the Inbox counts it. */
  waits: number;
  /** The Inbox, with only this project chosen. */
  openWaits: () => void;
  /** What waits for the owner in every project, and a row of it in the Inbox (B138). */
  needs: readonly NeedRow[];
  openNeed: (row: string) => void;
  /** The clock the pages share. */
  now: number;
  /** When Hub last answered this window, in the app (PH-5). */
  sync?: Sync | undefined;
  agents: () => void;
  /** The owner's rules for agents, on this project's own (B156). */
  rules: (() => void) | undefined;
  promotion?: PlanningEntry | undefined;
  /** The idea a project was made from, and its workflow. */
  openIdea: (id: string) => void;
  openWorkflow: (id: string) => void;
  /** Opens an issue beside the page (B127). */
  openItem: (item: string) => void;
  /** The epics, the list of issues and Messages, with only this project chosen. */
  openPicture: () => void;
  openIssues: () => void;
  openMessages: () => void;
  /** The Inbox, on what an agent proposes for a requirement. */
  openProposal: (requirement: string) => void;
  /** Whether any project is out of Hub. */
  removed: boolean;
  update: (p: Project) => void;
  /** The way to take the project out of Hub (B145), at the end. */
  removal: ReactNode;
}) {
  const prefs = useContext(Config);
  const { view } = page;
  /** How often the owner did something here, whose outcome shows at once. */
  const [turn, count] = useState(0);
  const update = (p: Project) => {
    put(p);
    count((n) => n + 1);
  };
  const data = useFocus(project);
  /** What the owner asked for themselves shows at once, and what else was read waits (W21, B164). */
  const [commits, setCommits] = useState<CommitsResult>();
  const found = useCallback((got: CommitsResult | undefined, asked: boolean) => {
    setCommits(got);
    if (asked) count((n) => n + 1);
  }, []);
  const latest = useMemo(
    () => ({ project, data, waits, needs, commits, now, view, turn }),
    [project, data, waits, needs, commits, now, view, turn],
  );
  const folds = `project:${project.id}`;
  const open: DetailsOpen = {
    view,
    requirements: keptAs(`fold:${folds}:Requirements`, !!(page.requirement || page.write)),
    sessions: keptAs(`fold:${folds}:Work sessions`, false),
    commits: keptAs(`fold:${folds}:${commitsFold}`, false),
  };
  const places = (one: DetailsFrom) => detailsPlaces(one, open, prefs.review);
  const {
    value,
    newer,
    reads,
    turn: anew,
    show,
    within,
  } = useStill(latest, {
    own: (had, is) =>
      had.view !== is.view || had.turn !== is.turn || ownerWrote([had.project], [is.project]),
    same: (had, is) => places(had) === places(is),
  });
  const drawn = value.project;
  // What a link shows of itself. Linked folders aren't counted: Hub reads them when Docs opens.
  const counts = useMemo(
    () => ({
      docs:
        docsBridge() && project.locations.length ? "" : ` (${workspace(project).documents.size})`,
      issues: openCount(project),
      // Release notes are made of requirements, so there are none without (B68).
      notes: mapsRequirements(drawn),
    }),
    [project, drawn],
  );
  /** Back when Details is the page before, or else Details in place. */
  function start() {
    const before = nav.previous();
    if (before?.kind === "project" && before.id === project.id && !before.view) nav.back();
    else nav.replace({ kind: "project", id: project.id });
  }
  // From Details another page of it is a step forward. Between those it replaces the last.
  function turnTo(next: ProjectView | undefined) {
    if (next === view) return;
    if (!next) start();
    else if (!view) nav.go({ kind: "project", id: project.id, view: next });
    else nav.replace({ kind: "project", id: project.id, view: next });
  }
  const editLabel = useEditLabel(project.id);
  const link = (label: string, press: () => void, to?: ProjectView | "details" | "issues") => (
    // What the owner types changes what Edit is called, so that takes the room it needs.
    <li key={to ?? label} data-keeps={to === "edit" ? undefined : "size"}>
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
    edit: () => <EditProject key={project.id} project={project} removed={removed} saved={update} />,
    docs: () => (
      <DocsPage
        key="docs"
        project={project}
        drawn={drawn}
        doc={page.doc}
        note={page.note}
        nav={nav}
        update={update}
      />
    ),
    history: () => <History project={project} drawn={drawn} />,
    release: () => <ReleaseNotes key={project.id} project={project} />,
  };
  return (
    <section className="project-page page" aria-label={project.title} {...within}>
      <KeepsSize box={within.ref} on={reads} turn={anew} />
      <div className="project-bar">
        <Crumbs path={path} current={project.title} back={nav.back}>
          {project.key && <small className="prefix">{project.key}</small>}
          <Status project={project} update={update} />
        </Crumbs>
        <ProjectTop project={project} now={now} update={update} />
      </div>
      <nav className="project-links" aria-label="More about this project">
        <ul>
          {link("Details", () => turnTo(undefined), "details")}
          {link(editLabel, () => turnTo("edit"), "edit")}
          {link(`Docs${counts.docs}`, () => turnTo("docs"), "docs")}
          {counts.notes && link("Release notes", () => turnTo("release"), "release")}
          {link("History", () => turnTo("history"), "history")}
          {link("Epics", openPicture)}
          {link(`Issues (${counts.issues} open)`, openIssues, "issues")}
          {link("Messages", openMessages)}
        </ul>
        <p role="status">
          {/* It has its place also while there is nothing new, so nothing moves when it comes. */}
          <button
            type="button"
            className="newer"
            data-on={newer}
            onClick={() => {
              show();
              // It is gone then, and the focus stays in the page.
              within.ref.current?.querySelector<HTMLElement>("h1")?.focus();
            }}
          >
            Show new changes
          </button>
        </p>
      </nav>
      <SyncLine project={project} />
      <CloudLine project={project} />
      {view ? (
        <div className="project-sub">{pages[view]()}</div>
      ) : (
        <Details
          project={project}
          data={data}
          drawn={value}
          waits={waits}
          needs={needs}
          page={page}
          nav={nav}
          openWaits={openWaits}
          openNeed={openNeed}
          now={now}
          sync={sync}
          agents={agents}
          rules={rules}
          promotion={promotion}
          openIdea={openIdea}
          openWorkflow={openWorkflow}
          openItem={openItem}
          openPicture={openPicture}
          openProposal={openProposal}
          found={found}
          edit={() => turnTo("edit")}
          update={update}
          removal={removal}
        />
      )}
    </section>
  );
}

/** The status, which the owner sets right there (B134). The bar says what they set, with Undo. */
function Status({ project, update }: { project: Project; update: (p: Project) => void }) {
  const prefs = useContext(Config);
  const answers = useAnswerDesk();
  /** What they chose, while Hub saves it. */
  const [chosen, choose] = useState<string>();
  const latest = useRef(project);
  latest.current = project;
  const line = { id: `status:${project.id}`, projectId: project.id };
  const named = (id: string) => display(prefs.statuses, id);
  const name = quoted(project.title, 60);
  async function set(status: string, from: string) {
    const { ok, project: saved, text } = await save(status, from);
    const back = saved && (() => again(from, status, saved));
    answers.say({ ...line, text, ...(ok && back ? { undo: back } : {}) });
  }
  const again = (status: string, from: string, known: Project) =>
    answers.goBack(line, async () => {
      const { ok, text } = await save(status, from, known);
      return ok ? { ok, text: `Undone. ${name} is ${named(status)} again.` } : { ok, text };
    });
  /** `known` is the project as the last change here left it, which the page may not have yet. */
  async function save(status: string, from: string, known?: Project) {
    choose(status);
    const now = known && known.revision > latest.current.revision ? known : latest.current;
    const saved = await saveFields({ ...details(now), status: from }, now, { status }).catch(
      () => undefined,
    );
    choose(undefined);
    if (saved?.ok) {
      update(saved.project);
      return { ok: true, project: saved.project, text: `${name} is now ${named(status)}.` };
    }
    if (saved?.reason !== "clash")
      return { ok: false, text: `Hub couldn't change the status of ${name}. Try again.` };
    update(saved.now);
    const text = `Someone else already set ${name} to ${named(saved.now.status)}, so your change wasn't saved.`;
    return { ok: false, text };
  }
  return (
    <select
      className="project-status"
      aria-label="Status"
      value={chosen ?? project.status}
      disabled={!!chosen}
      onChange={(e) => void set(e.target.value, project.status)}
    >
      <Options rows={prefs.statuses} />
    </select>
  );
}

function Details({
  project,
  data,
  drawn,
  waits,
  needs,
  page,
  nav,
  openWaits,
  openNeed,
  now,
  sync,
  agents,
  rules,
  promotion,
  openIdea,
  openWorkflow,
  openItem,
  openPicture,
  openProposal,
  found,
  edit,
  update,
  removal,
}: {
  project: Project;
  data: Focus;
  /** The state by which everything was put in its place. */
  drawn: DetailsFrom;
  waits: number;
  needs: readonly NeedRow[];
  page: ProjectPageState;
  nav: Navigation;
  /** The Inbox, about this project alone. */
  openWaits: () => void;
  openNeed: (row: string) => void;
  now: number;
  sync: Sync | undefined;
  agents: () => void;
  rules: (() => void) | undefined;
  promotion: PlanningEntry | undefined;
  openIdea: (id: string) => void;
  openWorkflow: (id: string) => void;
  openItem: (item: string) => void;
  openPicture: () => void;
  openProposal: (requirement: string) => void;
  /** Takes what Hub read of its commits, and whether the owner asked for it. */
  found: (commits: CommitsResult | undefined, asked: boolean) => void;
  edit: () => void;
  update: (p: Project) => void;
  removal: ReactNode;
}) {
  const keys = useMemo(() => itemKeys(project), [project]);
  const counts = useMemo(() => requirementCounts(project), [project]);
  const from = useMemo(
    () => ({ project, data, waits, needs, now }),
    [project, data, waits, needs, now],
  );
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
          edit={edit}
        />
        <div className="folds">
          <Fold
            name="Requirements"
            note={counts.total ? <MapCounts counts={counts} /> : noneWanted(project)}
            start={asks}
            at={asked}
          >
            <RequirementsPart
              project={project}
              data={data}
              drawn={drawn}
              page={page}
              nav={nav}
              now={now}
              openItem={openItem}
              openPicture={openPicture}
              toProposal={openProposal}
              update={update}
            />
          </Fold>
          <Fold name={sessionsFold} note={sessionNote(project, new Date(now))}>
            <SessionPanel
              project={project}
              drawn={drawn}
              keys={keys}
              now={now}
              sync={sync}
              waits={waits}
              openWaits={openWaits}
              needs={needs}
              openNeed={openNeed}
              openItem={openItem}
              update={update}
            />
            <SessionsPanel
              holds={asPlaced(looseSessions(drawn), looseSessions(from))}
              keys={keys}
            />
          </Fold>
          <div className="project-forms">
            <Fold
              name="Folders and repositories"
              note={folders ? `${folders} ${folders === 1 ? "folder" : "folders"}` : "none yet"}
            >
              <Locations project={project} update={update} />
            </Fold>
            <Publishing key={project.id} project={project} />
            <Repository
              key={JSON.stringify(project.locations)}
              project={project}
              opened={page.github}
              update={update}
            />
            <CommitList
              project={project}
              result={drawn.commits}
              found={found}
              now={now}
              openItem={openItem}
            />
            {!demo && <Shortcuts project={project} />}
            {!demo && <CoverDesigner project={project} update={update} />}
          </div>
          <Fold name="For agents">
            <ForAgents guide={rulesFor(project)} access={agents} rules={rules} />
          </Fold>
        </div>
        {removal}
      </div>
    </FoldsOf.Provider>
  );
}

/**
 * Hub's guide, to give to an agent that isn't connected, which shows only if copying fails. The
 * owner's own rules are on their page (B156).
 */
function ForAgents({
  guide,
  access,
  rules,
}: {
  guide: string;
  access: () => void;
  rules: (() => void) | undefined;
}) {
  const [copied, setCopied] = useState<boolean>();
  return (
    <>
      <p>
        Every agent you connect gets Hub's guide for working on issues. Copy it here for any other
        agent.
      </p>
      <div className="actions">
        <button type="button" className="soft" onClick={() => setCopied(copyText(guide))}>
          Copy the guide
        </button>
        {rules && (
          <button type="button" className="text-link" data-nav="project:rules" onClick={rules}>
            Project rules
          </button>
        )}
        {!demo && (
          <button type="button" className="text-link" onClick={access}>
            Agent access
          </button>
        )}
        <small role="status">
          {copied && "Copied"}
          {copied === false && "Couldn't copy. Select the text below instead."}
        </small>
      </div>
      {copied === false && (
        <div className="req-copy">
          <code>{guide}</code>
        </div>
      )}
    </>
  );
}

/** What the owner wrote about it, and where it came from. */
function About({
  project,
  promotion,
  openIdea,
  openWorkflow,
  edit,
}: {
  project: Project;
  promotion: PlanningEntry | undefined;
  openIdea: (id: string) => void;
  openWorkflow: (id: string) => void;
  /** The tab where the owner writes all of this. */
  edit: () => void;
}) {
  const prefs = useContext(Config);
  const syncs = useCloudChoice(project.id);
  const facts: [string, ReactNode][] = [
    [
      fieldNames.nextAction,
      project.nextAction && (
        <bdi>
          <Markdown inline text={project.nextAction} />
        </bdi>
      ),
    ],
    [
      fieldNames.resumeConditions,
      project.resumeConditions && <bdi>{project.resumeConditions}</bdi>,
    ],
    [fieldNames.revisitDate, project.revisitDate && dayOf(`${project.revisitDate}T00:00:00`)],
    [fieldNames.priority, <Mark key="priority" rows={prefs.priorities} id={project.priority} />],
    [
      fieldNames.categories,
      project.categories.length > 0 && marks(prefs.categories, project.categories),
    ],
    [fieldNames.tags, project.tags.length > 0 && marks(prefs.tags, project.tags)],
    [cloudBox.choice, syncs && <CloudChoice key="cloud" project={project} />],
  ];
  return (
    <section className="project-about" data-keeps aria-label="About this project">
      <div>
        {project.brief ? (
          <Markdown className="brief" text={project.brief} />
        ) : (
          <p className="quiet">
            No description yet.{" "}
            <button type="button" className="text-link" onClick={edit}>
              Add one
            </button>
          </p>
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
              Original idea
            </button>
            <button
              type="button"
              className="text-link"
              onClick={() => openWorkflow(promotion.requestId)}
            >
              Workflow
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

/** What an entry changed in the project's own fields, each by the name it has on Edit. */
function changedFields({ before, after }: Project["history"][number], prefs: Preferences) {
  return (Object.keys(fieldNames) as FieldName[]).flatMap((field) => {
    const name = fieldNames[field];
    const now = fieldText(prefs, after, field);
    const was = before ? fieldText(prefs, before, field) : "";
    return field === "cover" || now === was ? [] : [{ name, now, was }];
  });
}
/** Every change to the project, newest first. What came while the owner is there waits (B141). */
function History({ project, drawn }: { project: Project; drawn: Project }) {
  const prefs = useContext(Config);
  const [limit, setLimit] = useState(historyShown);
  const entries = drawn.history.slice().reverse();
  const { items } = workspace(project);
  return (
    <section className="project-history" aria-labelledby="project-history">
      <h2 id="project-history">Change history ({project.history.length})</h2>
      {entries.slice(0, limit).map((entry) => {
        const { github, location, computer } = entry;
        // A plain folder that is linked as the repository it is stays where it was (PH-186).
        const became = location?.before?.kind === "folder" && location.after?.kind === "git";
        const paths = [became ? null : location?.before?.path, location?.after?.path].filter(
          (path) => !!path,
        );
        return (
          <article key={entry.revision}>
            <small>{moment(entry.at)}</small>
            <p>
              <Named text={entryLine(entry, items, project)} name={namesIn(entry)} />
            </p>
            {github !== undefined && (
              <p>{github ? `Linked to ${github.repo} on GitHub` : "No longer linked to GitHub"}</p>
            )}
            {location && (
              <p>
                {location.before
                  ? location.after
                    ? became
                      ? "Now linked as a Git repository: "
                      : "Linked folder changed: "
                    : "No longer linked: "
                  : "Linked: "}
                <bdi>{paths.join(" → ")}</bdi>
              </p>
            )}
            {computer && <p>This computer doesn't have the details.</p>}
            {changedFields(entry, prefs).map(({ name, now, was }) => (
              <p key={name}>
                {name}: <bdi>{now || "nothing now"}</bdi>
                {now && was && short(was) && (
                  <>
                    {" "}
                    (<bdi>{was}</bdi> before)
                  </>
                )}
              </p>
            ))}
          </article>
        );
      })}
      {entries.length > limit && (
        <button type="button" className="more" onClick={() => setLimit(limit + historyShown)}>
          Show more ({entries.length - limit} older)
        </button>
      )}
    </section>
  );
}
const short = (text: string) => text.length <= 60 && !text.includes("\n");
