import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { AccessState } from "../../packages/contracts/clients";
import type { PlanningEntry } from "../../packages/contracts/planning";
import { display, historical } from "../../packages/contracts/preferences";
import type { Item } from "../../packages/contracts/work";
import { author } from "../../packages/core";
import { sentBy } from "../../packages/core/checks";
import type { LeftWaiting } from "../../packages/core/coordinatorPage";
import { awaitingDecision, holdWords } from "../../packages/core/focus";
import { itemKeys } from "../../packages/core/keys";
import { areaLine } from "../../packages/core/levelPage";
import { amount, type NeedRow, needWords } from "../../packages/core/now";
import { isPlan } from "../../packages/core/plans";
import {
  type AreaRow,
  agentMark,
  areaRows,
  chipState,
  type Held,
  type InWorkRow,
  inWork,
  ownerTasksOf,
  servedBy,
  stageText,
} from "../../packages/core/project";
import { type ReportKind, saveLabel } from "../../packages/core/report";
import { openOn } from "../../packages/core/requests";
import {
  mapsRequirements,
  requirementCounts,
  requirementNotes,
  requirementRows,
  waitingProposals,
} from "../../packages/core/requirementPage";
import { requirementKey, requirements } from "../../packages/core/requirements";
import { facts, rollUp, rollupWords, tasksOf } from "../../packages/core/rollup";
import { openWork } from "../../packages/core/shell";
import { issueStandard } from "../../packages/core/standard";
import type { EntryRow, TriageRow } from "../../packages/core/triagePage";
import { blockedBy, workspace } from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { Artwork } from "./Artwork";
import { demo } from "./catalog";
import { CoverDesigner, Repository } from "./Discovery";
import { DiscussionsPage } from "./Discussions";
import { DocsPage, docsBridge } from "./Docs";
import { Draft } from "./Draft";
import { type Act, type Adding, AreaPanel, NextUp, PlanView, QuickAdd, useAct } from "./Focus";
import { Groomed } from "./Groomed";
import { SessionsPanel } from "./Harness";
import { entryLine } from "./Knowledge";
import { describeLaunch, Launches } from "./Launches";
import { ChecksButton } from "./Levels";
import { Locations } from "./Locations";
import { Markdown } from "./Markdown";
import { OperationsView } from "./Operations";
import { Pulls } from "./Pulls";
import { ReleaseNotes } from "./ReleaseNotes";
import { DecisionHold } from "./Requests";
import {
  addIn,
  MapCounts,
  NotesLine,
  Proposals,
  RequirementForm,
  RequirementLine,
  RequirementPanel,
  spot,
  useSend,
} from "./Requirements";
import { HoldRefresh } from "./refreshHold";
import { SessionPanel } from "./Session";
import { ItemSession, type Sync } from "./SessionBoard";
import { Config, Mark } from "./Settings";
import {
  AgentWorkSwitch,
  type Crumb,
  Crumbs,
  type Navigation,
  type Page,
  type ProjectView,
  startOf,
} from "./Shell";
import { Shortcuts } from "./Shortcuts";
import { TriageSection } from "./Triage";
import { agoFrom } from "./time";
import { useFocus } from "./useFocus";
import { LeftLine } from "./Waiting";
import { Workspace } from "./Workspace";

type ProjectPageState = Extract<Page, { kind: "project" }>;
/** Chips shown per area before "n more" opens the whole area. */
const chipsShown = 12;
/** Needs shown in the strip before a link to the rest in the Inbox. */
const needsShown = 5;
const historyShown = 50;

/**
 * One scrolling page per project (B58, ADR 0044): what needs you here, the
 * requirements (B62), or the areas with their open work while there are none,
 * what is in work, Up next, Triage and Ideas, then links to Docs, All work,
 * History and Details. What is open beside the map is part of the page, so Back
 * keeps it; Escape closes it before going Back.
 */
export function ProjectPage({
  project,
  page,
  nav,
  path,
  needs,
  triage,
  left,
  late,
  now,
  openNeed,
  openLeft,
  openTriage,
  openNeeds,
  openItem,
  projects,
  sync,
  agentWork,
  showAgentWork,
  agents,
  promotion,
  openIdea,
  openWorkflow,
  openPicture,
  edit,
  report,
  update,
  access,
}: {
  project: Project;
  page: ProjectPageState;
  nav: Navigation;
  path: Crumb[];
  /** What needs the owner in every project, as the menu and the Inbox count it. The strip shows this project's. */
  needs: NeedRow[];
  /** What waits in triage, for whoever it is, across projects (B64). */
  triage: TriageRow[];
  /** Finished work no coordinator has come for, across projects (B63). */
  left: LeftWaiting[];
  /** Reports and ideas no coordinator has come for (B64). */
  late: EntryRow[];
  /** The clock the pages share. */
  now: number;
  openNeed: (row: NeedRow) => void;
  openLeft: (first: LeftWaiting) => void;
  /** Opens the Inbox on this project's entries, or on one of them. */
  openTriage: (row?: EntryRow) => void;
  /** Opens the Inbox, for what the strip has no room for. */
  openNeeds: () => void;
  /** Opens work in the panel beside the page (B127). */
  openItem: (item: string) => void;
  /** All of them, for a discussion shared between two (PH-14). */
  projects: readonly Project[];
  /** When Hub last answered this window, in the app (PH-5). */
  sync?: Sync | undefined;
  /** Show agent work: off by default, kept for the session. */
  agentWork: boolean;
  showAgentWork: (shown: boolean) => void;
  agents: () => void;
  promotion?: PlanningEntry;
  /** The idea a project was made from, and its workflow. */
  openIdea: (id: string) => void;
  openWorkflow: (id: string) => void;
  /** Issues with this project chosen, as the big picture (B132). */
  openPicture: () => void;
  edit: () => void;
  /** Opens the form to report a bug here or add an idea (B64). */
  report: (kind: ReportKind) => void;
  update: (p: Project) => void;
  /** Open grants, and a count of agents' writes, for what is kept outside the project (PH-13). */
  access?: AccessState;
}) {
  const prefs = useContext(Config);
  const view = page.view;
  const counts = useMemo(
    () => ({
      docs: workspace(project).documents.size,
      work: openWork(project),
      // Linked-folder docs are not counted: Hub reads them only when Docs opens (B66).
      linked: docsBridge() && project.locations.length > 0,
      // Notes are made of requirements, so there are none without (B68).
      notes: mapsRequirements(project),
    }),
    [project],
  );
  /** Back when the overview is the page before; else the overview in place. */
  function overview() {
    const before = nav.previous();
    if (before?.kind === "project" && before.id === project.id && !before.view) nav.back();
    else nav.replace({ kind: "project", id: project.id });
  }
  // From the overview a sub-page is a step forward; between sub-pages it replaces the last.
  function show(next?: ProjectView) {
    if (next === view) return;
    if (!next) overview();
    else if (!view) nav.go({ kind: "project", id: project.id, view: next });
    else nav.replace({ kind: "project", id: project.id, view: next });
  }
  // Returning to the overview in place removes the link that had focus: the heading takes it.
  const last = useRef(view);
  useEffect(() => {
    const from = last.current;
    last.current = view;
    if (from && !view && !document.activeElement?.closest("main"))
      document.querySelector<HTMLElement>("[data-page-focus]")?.focus({ preventScroll: true });
  }, [view]);
  let sub: ReactNode = null;
  if (view === "work")
    sub = (
      <Workspace
        key="work"
        project={project}
        initial="Work"
        lanes={page.lanes}
        agentWork={agentWork}
        showAgentWork={showAgentWork}
        beside={nav.beside.at(-1)}
        openItem={openItem}
        create={() => nav.show({ project: project.id })}
        update={update}
      />
    );
  else if (view === "discussions")
    sub = (
      <DiscussionsPage
        key="discussions"
        project={project}
        projects={projects}
        discussion={page.discussion}
        message={page.message}
        nav={nav}
        openItem={openItem}
        update={update}
        access={access}
      />
    );
  else if (view === "docs")
    sub = (
      <DocsPage
        key="docs"
        project={project}
        doc={page.doc}
        note={page.note}
        nav={nav}
        update={update}
      />
    );
  else if (view === "history") sub = <History project={project} />;
  else if (view === "plan")
    sub = (
      <PlanView
        project={project}
        openItem={openItem}
        openArea={(area) => nav.go({ kind: "project", id: project.id, area })}
      />
    );
  else if (view === "tools")
    sub = <OperationsView project={project} update={update} back={overview} />;
  else if (view === "release") sub = <ReleaseNotes key={project.id} project={project} />;
  else if (view === "details")
    sub = (
      <Details
        project={project}
        agents={agents}
        promotion={promotion}
        openIdea={openIdea}
        openWorkflow={openWorkflow}
        edit={edit}
        github={page.github}
        update={update}
      />
    );
  return (
    <section className="project-view project-page page" aria-label={project.title}>
      <div className="project-bar">
        <Crumbs path={path} current={project.title} back={nav.back}>
          {project.key && <small className="prefix">{project.key}</small>}
          <small className="project-status">
            <Mark rows={prefs.statuses} id={project.status} />
          </small>
        </Crumbs>
        <ChecksButton project={project} standard={prefs.review} update={update} />
        <div className="report-buttons">
          {(["bug", "idea"] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              className="soft"
              aria-haspopup="dialog"
              onClick={() => report(kind)}
            >
              {saveLabel[kind]}
            </button>
          ))}
        </div>
      </div>
      {view ? (
        <>
          {/* Their forms are in many places, so these two hold it for as long as they are open. */}
          {(view === "details" || view === "tools") && <HoldRefresh />}
          <ProjectLinks top current={view} counts={counts} show={show} />
          <div className="project-sub">{sub}</div>
        </>
      ) : (
        <Overview
          project={project}
          page={page}
          nav={nav}
          needs={needs}
          triage={triage}
          left={left}
          late={late}
          now={now}
          openNeed={openNeed}
          openLeft={openLeft}
          openTriage={openTriage}
          openNeeds={openNeeds}
          openItem={openItem}
          sync={sync}
          agentWork={agentWork}
          showAgentWork={showAgentWork}
          openPicture={openPicture}
          update={update}
          links={<ProjectLinks counts={counts} show={show} />}
        />
      )}
    </section>
  );
}

function Overview({
  project,
  page,
  nav,
  needs,
  triage: queue,
  left,
  late,
  now,
  openNeed,
  openLeft,
  openTriage,
  openNeeds,
  openItem,
  sync,
  agentWork,
  showAgentWork,
  openPicture,
  update,
  links,
}: {
  project: Project;
  page: ProjectPageState;
  nav: Navigation;
  needs: NeedRow[];
  triage: TriageRow[];
  left: LeftWaiting[];
  late: EntryRow[];
  now: number;
  openNeed: (row: NeedRow) => void;
  openLeft: (first: LeftWaiting) => void;
  openTriage: (row?: EntryRow) => void;
  openNeeds: () => void;
  openItem: (item: string) => void;
  sync?: Sync | undefined;
  agentWork: boolean;
  showAgentWork: (shown: boolean) => void;
  openPicture: () => void;
  update: (p: Project) => void;
  links: ReactNode;
}) {
  const data = useFocus(project);
  const { items } = useMemo(() => workspace(project), [project]);
  const keys = useMemo(() => itemKeys(project), [project]);
  const work = useAct(project, update);
  // The same rows and count as in the Inbox, for this project alone.
  const here = useMemo(() => needs.filter((r) => r.projectId === project.id), [needs, project]);
  const progress = useMemo(
    () => inWork(project, data.areas, now, data.sessions),
    [project, data, now],
  );
  // A chip and its detail say what In work says of the same work.
  const held = useMemo(
    () => new Map(progress.map((r) => [r.item.id, { wait: r.wait, text: r.text }])),
    [progress],
  );
  const rows = useMemo(() => areaRows(data.areas, items, held), [data, items, held]);
  // Sessions with no open item of this project to show them on.
  const loose = data.sessions.filter((h) => {
    const held = h.itemId ? items.get(h.itemId) : undefined;
    return !held || held.stage === "Done";
  });
  const { top } = facts(project);
  // Requirements take the areas' place once the owner has one (B62).
  const send = useSend(project, update);
  const byRequirement = mapsRequirements(project);
  const needRows = useMemo(
    () => (byRequirement ? requirementRows(project, data.areas) : []),
    [byRequirement, project, data.areas],
  );
  const needCounts = useMemo(() => requirementCounts(project), [project]);
  const proposals = useMemo(() => waitingProposals(project), [project]);
  const reported = useMemo(
    () => queue.flatMap((r) => (r.kind === "entry" && r.project.id === project.id ? [r] : [])),
    [queue, project],
  );
  const notes = useMemo(() => requirementNotes(project), [project]);
  const triage = useRef<HTMLHeadingElement>(null);
  const [saved, setSaved] = useState("");
  const [adding, setAdding] = useState<Adding>({ title: "", as: "idea" });

  const { write } = page;
  const view = page.requirement ? requirements(project).get(page.requirement) : undefined;
  const chosenItem = !write && page.item ? items.get(page.item) : undefined;
  const chosenArea =
    !chosenItem && !view && page.area ? (data.areas.find((a) => a.id === page.area) ?? null) : null;
  const note = write?.note ? workspace(project).documents.get(write.note) : undefined;
  const entry = write?.entry ? items.get(write.entry) : undefined;
  const nextNote = write?.rest ? notes[notes.findIndex((n) => n.id === write.note) + 1] : undefined;
  const areaTitle = new Map<string, string>();
  for (const a of data.areas) for (const i of a.items) areaTitle.set(i.id, a.title);
  const choose = (
    pick: Pick<ProjectPageState, "item" | "area" | "requirement" | "write">,
    /** Where focus goes, the first of these that is there. */
    ...to: string[]
  ) => {
    if (to.length) setRestore(to);
    nav.replace({ kind: "project", id: project.id, ...pick });
  };
  // Clearing a choice returns focus to the chip or area that made it.
  const [restore, setRestore] = useState<string[] | null>(null);
  useEffect(() => {
    if (!restore) return;
    const target = restore
      .map((spot) => document.querySelector<HTMLElement>(`[data-nav="${CSS.escape(spot)}"]`))
      .find((found) => found);
    (target ?? document.querySelector<HTMLElement>("[data-page-focus]"))?.focus();
    setRestore(null);
  }, [restore]);
  /** Closes what is open in the panel, back to what it was opened from. */
  function clear() {
    const { requirement, area } = page;
    const back = requirement ? { requirement } : area ? { area } : {};
    const before = nav.previous();
    // The form for a note that was open in Docs goes back to that note, and one for an entry to that.
    const docs = before?.kind === "project" && before.view === "docs";
    if ((write?.note && !write.rest && docs) || (write?.entry && before)) nav.back();
    else if (write?.change && requirement) choose(back, spot.change(requirement));
    else if (write)
      choose(
        back,
        requirement ? spot.edit(requirement) : write.note ? spot.notes : spot.add,
        spot.add,
      );
    else if (page.item && requirement) choose(back, spot.work(page.item), spot.chip(requirement));
    else if (page.item) choose({}, `chip:${page.item}`);
    else if (requirement) {
      const row = needRows.find((r) =>
        [...r.open, ...r.folded].some((c) => c.view.record.id === requirement),
      );
      // Its chip can be folded away, or behind "3 more".
      choose({}, spot.chip(requirement), ...(row ? [spot.fold(row.id), `area:${row.id}`] : []));
    } else if (page.area) choose({}, `area:${page.area}`);
  }
  /** Goes to a proposal in Triage, where it is read whole before it is answered. */
  function toProposal(id: string) {
    const row = document.querySelector<HTMLElement>(
      `[data-nav="${CSS.escape(spot.proposal(id))}"]`,
    );
    const place = row && startOf(row);
    place?.focus();
    return !!place;
  }
  // Escape clears a choice first, like focused help, and only then goes Back.
  const clearRef = useRef(clear);
  clearRef.current = clear;
  const chosen = !!(page.item || page.area || page.requirement || page.write);
  useEffect(() => {
    if (!chosen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (document.querySelector("dialog[open]")) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable=true]")) return;
      e.preventDefault();
      clearRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [chosen]);
  // The first few to triage are on this page already: go to one rather than away.
  function openHere(row: NeedRow) {
    if (row.kind === "triage") {
      const { itemId, requirement } = row;
      if (toProposal(requirement ?? itemId ?? "")) return;
      // One of many, behind Show more: choosing it shows its proposal too.
      if (requirement) return choose({ requirement });
    }
    openNeed(row);
  }

  const next = (
    <NextUp
      key="next"
      data={data}
      keys={keys}
      work={work}
      openLater={() => nav.go({ kind: "project", id: project.id, view: "work", lanes: true })}
    >
      <Groomed project={project} work={work} />
    </NextUp>
  );
  return (
    <div className="project-overview">
      <div className="project-summary">
        {project.brief ? (
          <Markdown className="brief" text={project.brief} />
        ) : (
          <p className="quiet">No status brief yet.</p>
        )}
        {project.nextAction && (
          <p>
            <b>Next action</b> <Markdown inline text={project.nextAction} />
          </p>
        )}
        <LeftLine left={left.filter((one) => one.project.id === project.id)} open={openLeft} />
      </div>
      <SessionPanel
        project={project}
        keys={keys}
        now={now}
        sync={sync}
        waits={amount(here)}
        openItem={openItem}
        update={update}
      />
      {here.length > 0 && (
        <section className="project-needs" data-tone="wait" aria-labelledby="project-needs">
          <h2 id="project-needs">
            {amount(here)} {amount(here) === 1 ? "needs" : "need"} you here
          </h2>
          <ul>
            {here.slice(0, needsShown).map((row) => (
              <li key={row.id}>
                <span className="need-kind">{needWords[row.kind]}</span>{" "}
                <button
                  type="button"
                  className="text-link"
                  data-nav={`need:${row.id}`}
                  onClick={() => openHere(row)}
                >
                  {row.key && (
                    <>
                      <span className="key">{row.key}</span>{" "}
                    </>
                  )}
                  {row.title}
                </button>
              </li>
            ))}
          </ul>
          {here.length > needsShown && (
            <button type="button" className="text-link" onClick={openNeeds}>
              {amount(here.slice(needsShown))} more in the Inbox
            </button>
          )}
        </section>
      )}
      <section className="project-map" aria-labelledby="project-areas">
        <div className="section-head">
          <h2 id="project-areas">{byRequirement ? "Requirements" : "Areas"}</h2>
          {byRequirement ? (
            <MapCounts counts={needCounts} />
          ) : (
            top.total > 0 && (
              <small>
                {top.done} of {top.total} done
              </small>
            )
          )}
          <button
            type="button"
            className="text-link map-add"
            data-nav={spot.add}
            onClick={() => {
              setSaved("");
              // One left half written goes on in the area it is added in now.
              if (chosenArea?.epic && !write) addIn(project, chosenArea.epic.id);
              choose({ write: {}, ...(chosenArea?.epic ? { area: chosenArea.id } : {}) });
            }}
          >
            Add requirement
          </button>
        </div>
        <div className="map">
          <div className="map-main">
            {byRequirement ? (
              needRows.length > 0 && (
                <ul className="map-rows">
                  {needRows.map((row) => (
                    <RequirementLine
                      key={row.id}
                      row={row}
                      checks={areaLine(project, row.id)}
                      chosen={view?.record.id}
                      area={chosenArea?.id}
                      choose={(pick) => (pick.requirement || pick.area ? choose(pick) : clear())}
                    />
                  ))}
                </ul>
              )
            ) : rows.length ? (
              <ul className="map-rows">
                {rows.map((row) => (
                  <AreaLine
                    key={row.area.id}
                    row={row}
                    checks={areaLine(project, row.area.id)}
                    items={items}
                    keys={keys}
                    item={chosenItem?.id}
                    area={chosenArea?.id}
                    choose={choose}
                    clear={clear}
                  />
                ))}
              </ul>
            ) : (
              <p className="quiet map-empty">
                No work yet. Create epics in All work to group work into areas, or add an idea here.
              </p>
            )}
            <NotesLine
              notes={notes}
              open={() => {
                setSaved("");
                choose({ write: { note: notes[0]?.id, rest: true } });
              }}
            />
          </div>
          <aside className="map-detail" aria-label="Selected">
            {write && (view || !page.requirement) ? (
              <RequirementForm
                key={`${page.requirement ?? "new"}:${write.change ?? ""}:${write.note ?? write.entry ?? ""}`}
                project={project}
                form={
                  view
                    ? { view, change: write.change }
                    : { note, entry, capability: chosenArea?.epic?.id ?? null }
                }
                epics={data.areas.flatMap((a) => a.epic ?? [])}
                send={send}
                before={write.rest ? saved : undefined}
                saved={(id, text) => {
                  setSaved(text);
                  if (nextNote) choose({ write: { note: nextNote.id, rest: true } });
                  else choose({ requirement: id });
                }}
                skip={
                  nextNote &&
                  (() => {
                    setSaved("");
                    choose({ write: { note: nextNote.id, rest: true } });
                  })
                }
                cancel={clear}
                readNote={(id) =>
                  nav.go({ kind: "project", id: project.id, view: "docs", note: id })
                }
              />
            ) : chosenItem ? (
              <WorkDetail
                key={chosenItem.id}
                project={project}
                item={chosenItem}
                items={items}
                keys={keys}
                area={areaTitle.get(chosenItem.id) ?? null}
                held={held}
                agentWork={agentWork}
                now={now}
                work={work}
                from={view && requirementKey(project, view)}
                close={clear}
                open={openItem}
                openRequirement={(id) => choose({ requirement: id })}
              />
            ) : view ? (
              <RequirementPanel
                key={view.record.id}
                project={project}
                view={view}
                held={held}
                now={now}
                send={send}
                close={clear}
                openWork={(item) => choose({ requirement: view.record.id, item })}
                edit={() => choose({ requirement: view.record.id, write: {} })}
                toProposal={() => toProposal(view.record.id)}
              />
            ) : chosenArea ? (
              <AreaPanel
                key={chosenArea.id}
                area={chosenArea}
                items={items}
                keys={keys}
                close={clear}
                openItem={openItem}
              />
            ) : byRequirement ? (
              <p className="quiet map-hint">Choose a requirement to see it here.</p>
            ) : (
              rows.length > 0 && (
                <p className="quiet map-hint">Choose an area or a piece of work to see it here.</p>
              )
            )}
            {!chosenItem && !view && !write && (
              <QuickAdd
                project={project}
                area={chosenArea}
                update={update}
                adding={adding}
                set={setAdding}
              />
            )}
          </aside>
        </div>
      </section>
      <InWork
        project={project}
        rows={progress}
        items={items}
        keys={keys}
        loose={<SessionsPanel holds={loose} keys={keys} />}
        agentWork={agentWork}
        showAgentWork={showAgentWork}
        now={now}
        open={openItem}
      />
      {work.alert}
      <div className="project-next">
        {/* Proposals are read whole, so Triage takes a row of its own, first, while there are any. */}
        {proposals.length === 0 && next}
        <TriageSection
          key="triage"
          project={project}
          rows={reported}
          late={late.filter((r) => r.project.id === project.id)}
          now={now}
          sends={send}
          heading={triage}
          open={openTriage}
          openAll={() => openTriage()}
          openItem={openItem}
          proposed={proposals.length}
          openNeed={(id) => choose({ requirement: id })}
          proposals={(say) => (
            <Proposals
              project={project}
              list={proposals}
              chosen={view?.record.id}
              now={now}
              send={send}
              edit={(one) => {
                const change = one.record.state === "proposed" ? {} : { change: true as const };
                choose({ requirement: one.record.id, write: change });
              }}
              say={say}
              heading={triage}
            />
          )}
        />
        {proposals.length > 0 && next}
      </div>
      <p className="to-picture">
        <button type="button" className="text-link" data-nav="picture" onClick={openPicture}>
          See its ideas in the big picture
        </button>
      </p>
      {links}
    </div>
  );
}

/** One area: its name, how much is done and its open work as chips with the stage in words. */
function AreaLine({
  row,
  checks,
  items,
  keys,
  item,
  area,
  choose,
  clear,
}: {
  row: AreaRow;
  /** What the owner checks here, when the area has its own setting (B63). */
  checks?: string;
  items: Map<string, Item>;
  keys: Map<string, string>;
  item?: string;
  area?: string;
  choose: (pick: { item?: string; area?: string }) => void;
  clear: () => void;
}) {
  const { area: a, chips, done } = row;
  const open = !item && area === a.id;
  const more = chips.length - chipsShown;
  return (
    <li className="map-row" data-open={open || undefined}>
      <div className="map-area">
        <button
          type="button"
          className="map-name"
          aria-pressed={open}
          data-nav={`area:${a.id}`}
          onClick={() => (open ? clear() : choose({ area: a.id }))}
        >
          {a.title}
        </button>
        <small>{done} done</small>
        {checks && <small>{checks}</small>}
      </div>
      {chips.length ? (
        <ul className="chips" aria-label={`${a.title}: open work`}>
          {chips.slice(0, chipsShown).map(({ item: work, state, held }) => {
            const pressed = item === work.id;
            return (
              <li key={work.id}>
                <button
                  type="button"
                  className="chip"
                  data-state={state}
                  aria-pressed={pressed}
                  data-nav={`chip:${work.id}`}
                  onClick={() => (pressed ? clear() : choose({ item: work.id }))}
                >
                  {keys.get(work.id) && <span className="key">{keys.get(work.id)}</span>}{" "}
                  <span className="chip-title">{work.title}</span>{" "}
                  <small data-tone={state === "waiting" ? "wait" : undefined}>
                    {stageText(work, items, held)}
                  </small>
                </button>
              </li>
            );
          })}
          {more > 0 && (
            <li>
              <button type="button" className="text-link" onClick={() => choose({ area: a.id })}>
                {more} more
              </button>
            </li>
          )}
        </ul>
      ) : (
        <p className="quiet">Nothing open</p>
      )}
    </li>
  );
}

/**
 * The chosen chip: its stage, the owner's hold, description, tasks and
 * blockers, with a way into All work. Its tasks are the owner's own subtasks,
 * then its agent tasks with Show agent work on; the roll-up of its agent tasks
 * shows either way (B59). The hold is set and lifted here as in the issue panel (B70).
 */
function WorkDetail({
  project,
  item,
  items,
  keys,
  area,
  held,
  agentWork,
  now,
  work,
  from,
  close,
  open,
  openRequirement,
}: {
  project: Project;
  item: Item;
  items: Map<string, Item>;
  keys: Map<string, string>;
  area: string | null;
  /** In work by item, so the detail says what In work says. */
  held: Map<string, Held>;
  agentWork: boolean;
  now: number;
  /** Sends the hold and its lifting, with the page's alert on failure. */
  work: Act;
  /** The key of the requirement it was opened from, which Close goes back to. */
  from?: string;
  close: () => void;
  open: (id: string) => void;
  openRequirement: (id: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const own = ownerTasksOf(project, item);
  const agents = tasksOf(project, item);
  const rollup = rollupWords(rollUp(agents, items));
  const tasks = agentWork ? [...own, ...agents] : own;
  const blockers = blockedBy(item, items).flatMap((id) => items.get(id) ?? []);
  const holder = item.worker ?? item.assignee;
  const answers = useAnswerDesk();
  // What waits on the owner here, besides the question that holds the work, shown below with its hold.
  const asked = openOn(project, item).filter((r) => !r.for && r.id !== item.heldFor);
  const line = (i: Item) => {
    // An agent task in Review is still the agent's: In review, not amber (B59).
    const mark = agentMark(project, i);
    const task = mark !== null;
    return (
      <li key={i.id}>
        <span className="item-row">
          <small className="key">{keys.get(i.id)}</small>
          <span>{i.title}</span>
          {mark && <small className="agent-mark">{mark}</small>}
          <small
            className="tile-status"
            data-tone={
              i.stage !== "Done" && chipState(i, items, held.get(i.id), task) === "waiting"
                ? "wait"
                : undefined
            }
          >
            {stageText(i, items, held.get(i.id), task)}
          </small>
        </span>
      </li>
    );
  };
  return (
    <section className="work-detail" aria-labelledby="work-detail">
      <header>
        <h3 id="work-detail" tabIndex={-1} ref={heading} data-initial-focus>
          {keys.get(item.id) && <span className="key">{keys.get(item.id)}</span>} {item.title}
        </h3>
        <button type="button" className="soft" onClick={close}>
          {from ? `Back to ${from}` : "Close"}
        </button>
      </header>
      <p className="work-stage">
        <span
          data-tone={chipState(item, items, held.get(item.id)) === "waiting" ? "wait" : undefined}
        >
          {stageText(item, items, held.get(item.id))}
        </span>
        {area && <span> · {area}</span>}
        {holder && (
          <span>
            {" "}
            · {holder.name}
            {holder.kind === "Agent" ? " (agent)" : ""}
          </span>
        )}
      </p>
      {servedBy(project, item).map((view) => {
        const key = requirementKey(project, view);
        const { id } = view.record;
        return (
          <p className="work-serves" key={id}>
            For{" "}
            <button type="button" className="text-link" onClick={() => openRequirement(id)}>
              <span className="key">{key}</span> <bdi>{view.record.title}</bdi>
            </button>{" "}
            <button
              type="button"
              className="text-link"
              aria-label={`Remove the link to ${key}`}
              onClick={async () => {
                if (await work.act({ type: "cite", id: item.id, remove: [id] }))
                  heading.current?.focus();
              }}
            >
              Remove
            </button>
          </p>
        );
      })}
      {awaitingDecision(item) ? (
        <DecisionHold
          project={project}
          item={item}
          busy={work.busy}
          lift={() => void work.act({ type: "unhold", id: item.id })}
        />
      ) : item.hold ? (
        <p className="work-hold">
          {holdWords} · {item.hold}{" "}
          <button
            type="button"
            className="text-link"
            disabled={work.busy}
            onClick={() => void work.act({ type: "unhold", id: item.id })}
          >
            Lift hold
          </button>
        </p>
      ) : (
        item.stage !== "Done" && (
          <form
            className="actions work-hold"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const reason = String(new FormData(form).get("reason")).trim();
              if (reason && (await work.act({ type: "hold", id: item.id, reason }))) form.reset();
            }}
          >
            <input
              name="reason"
              required
              maxLength={500}
              aria-label="Reason for a hold"
              placeholder="Reason for a hold"
            />
            <button type="submit" className="soft" disabled={work.busy}>
              Hold
            </button>
          </form>
        )
      )}
      {asked.map((r) => (
        <p className="work-request" key={r.id}>
          {r.kind === "decide" ? (
            <>
              <bdi>{r.by.agent ?? "An agent"}</bdi>{" "}
              {isPlan(r) ? "wants to start on this:" : "asks:"}{" "}
              <q>
                <bdi>{r.raise.decide?.question}</bdi>
              </q>{" "}
            </>
          ) : (
            `${sentBy(project, r) ?? "An agent"} sent this for you to check. `
          )}
          <button
            type="button"
            className="text-link"
            data-nav={`request:${r.id}`}
            onClick={() => answers.open(project.id, { request: r.id, label: "Open" })}
          >
            {isPlan(r) ? "Read the plan" : r.kind === "decide" ? "Answer" : "Check it"}
          </button>
        </p>
      ))}
      <ItemSession project={project} item={item} now={now} keys={keys} />
      {item.description.trim() ? (
        <Markdown className="description" text={item.description} />
      ) : (
        <p className="quiet">No description yet.</p>
      )}
      <Pulls project={project} items={[item.id]} now={now} />
      <h4>Tasks</h4>
      {rollup && <p className="work-rollup">{rollup}</p>}
      {tasks.length ? (
        <ul className="item-rows" aria-label={`Tasks under ${item.title}`}>
          {tasks.map(line)}
        </ul>
      ) : (
        !rollup && <p className="quiet">No tasks.</p>
      )}
      {blockers.length > 0 && (
        <>
          <h4>Blocked by</h4>
          <ul className="item-rows">{blockers.map(line)}</ul>
        </>
      )}
      <button
        type="button"
        className="soft"
        data-nav={`open-work:${item.id}`}
        onClick={() => open(item.id)}
      >
        Open {keys.get(item.id) ?? "it"}
      </button>
    </section>
  );
}

/** Top-level work in progress: who holds it, its tasks, when it was last heard from and its state. */
function InWork({
  project,
  rows,
  items,
  keys,
  loose,
  agentWork,
  showAgentWork,
  now,
  open,
}: {
  project: Project;
  rows: InWorkRow[];
  items: Map<string, Item>;
  keys: Map<string, string>;
  loose: ReactNode;
  agentWork: boolean;
  showAgentWork: (shown: boolean) => void;
  now: number;
  open: (id: string) => void;
}) {
  return (
    <section className="project-inwork" aria-labelledby="project-inwork">
      <div className="section-head">
        <h2 id="project-inwork">In work</h2>
        <AgentWorkSwitch shown={agentWork} show={showAgentWork} />
      </div>
      {rows.length ? (
        <ul className="inwork-rows">
          {rows.map((r) => {
            const total = r.tasks.length;
            return (
              <li key={r.item.id}>
                <div className="inwork-row">
                  <span className="inwork-main">
                    <button
                      type="button"
                      className="text-link"
                      data-nav={`inwork:${r.item.id}`}
                      onClick={() => open(r.item.id)}
                    >
                      {r.key && <span className="key">{r.key}</span>} {r.item.title}
                    </button>
                    {(r.area || r.serves) && (
                      <small>
                        {[r.area, r.serves && `for ${r.serves.join(", ")}`]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    )}
                  </span>
                  <span className="inwork-who">
                    {r.who ? `${r.who}${r.agent ? " (agent)" : ""}` : "Unclaimed"}{" "}
                    {r.session && <small>session {r.session.slice(0, 8)}</small>}
                  </span>
                  <span className="inwork-tasks">
                    {total > 0 && (
                      <span className="taskbar" aria-hidden="true">
                        <span style={{ width: `${(r.done / total) * 100}%` }} />
                      </span>
                    )}
                    <small>{rollupWords(r.rollup) ?? "No agent tasks"}</small>
                  </span>
                  <small className="inwork-heard">
                    {r.heard ? `Heard ${agoFrom(Date.parse(r.heard), now)}` : ""}
                  </small>
                  <span className="inwork-state" data-tone={r.wait ? "wait" : undefined}>
                    {r.text}
                  </span>
                </div>
                {agentWork && total > 0 && (
                  <ul className="agent-tasks" aria-label={`Tasks under ${r.item.title}`}>
                    {r.tasks.map((t) => (
                      <li key={t.id}>
                        <span className="key">{keys.get(t.id)}</span>{" "}
                        <span className="agent-task">{t.title}</span>{" "}
                        <small className="agent-mark">{agentMark(project, t)}</small>{" "}
                        {/* An agent task waits on nobody, so it is never amber (B59). */}
                        <small>{stageText(t, items, undefined, true)}</small>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="quiet">Nothing is in work right now.</p>
      )}
      {loose}
    </section>
  );
}

/** Links to the rest of the project. Sub-pages show them at the top with the current one marked. */
function ProjectLinks({
  top,
  current,
  counts,
  show,
}: {
  top?: boolean;
  current?: ProjectView;
  counts: { docs: number; work: number; linked: boolean; notes: boolean };
  show: (view?: ProjectView) => void;
}) {
  const link = (view: ProjectView | undefined, label: string) => (
    <li key={label}>
      {/* biome-ignore lint/a11y/useSemanticElements: navigates in memory, with no URL */}
      <button
        type="button"
        role="link"
        aria-current={current === view ? "page" : undefined}
        data-nav={`project-link:${view ?? "overview"}`}
        onClick={() => show(view)}
      >
        {label}
      </button>
    </li>
  );
  const more = current === "plan" || current === "tools" || current === "release";
  return (
    <nav
      className={top ? "project-links top" : "project-links"}
      aria-label="More about this project"
    >
      {!top && <h2>More about this project</h2>}
      <ul>
        {top && link(undefined, "Overview")}
        {link("docs", counts.linked ? "Docs" : `Docs (${counts.docs})`)}
        {link("work", `All work (${counts.work} open)`)}
        {link("discussions", "Discussions")}
        {link("history", "History")}
        {link("details", "Details and locations")}
        <li>
          <details className="project-more" open={more}>
            <summary>More</summary>
            <ul>
              {link("plan", "Plan")}
              {link("tools", "Tools & runs")}
              {counts.notes && link("release", "Release notes")}
            </ul>
          </details>
        </li>
      </ul>
    </nav>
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
          {item.launch && <p>{describeLaunch(item.launch)}</p>}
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

/** Everything else about the project: classification, drafts, folders, launches and access. */
function Details({
  project,
  agents,
  promotion,
  openIdea,
  openWorkflow,
  edit,
  github,
  update,
}: {
  project: Project;
  agents: () => void;
  promotion?: PlanningEntry;
  openIdea: (id: string) => void;
  openWorkflow: (id: string) => void;
  edit: () => void;
  github: ProjectPageState["github"];
  update: (p: Project) => void;
}) {
  const prefs = useContext(Config);
  return (
    <>
      <Artwork id={project.id} title={project.title} cover={project.cover} />
      <section className="project-details">
        <small className="classification">
          {project.categories.length
            ? project.categories.map((id) => (
                <span key={id}>
                  <Mark rows={prefs.categories} id={id} />
                </span>
              ))
            : "Uncategorized"}
          <span>
            <Mark rows={prefs.statuses} id={project.status} />
          </span>
          <span>
            <Mark rows={prefs.priorities} id={project.priority} /> priority
          </span>
        </small>
        <h2>Details and locations</h2>
        {project.brief ? (
          <Markdown className="brief" text={project.brief} />
        ) : (
          <p>No status brief yet.</p>
        )}
        {project.tags.length > 0 && (
          <p className="classification">
            {project.tags.map((id) => (
              <span key={id}>
                <Mark rows={prefs.tags} id={id} prefix="#" />
              </span>
            ))}
          </p>
        )}
        {project.nextAction && (
          <p>
            <b>Next action</b> <Markdown inline text={project.nextAction} />
          </p>
        )}
        {project.resumeConditions && (
          <p>
            <b>Resume when</b> {project.resumeConditions}
          </p>
        )}
        {project.revisitDate && (
          <p>
            <b>Revisit</b> {project.revisitDate}
          </p>
        )}
        {promotion && promotion.action.type === "promote" && (
          <div className="actions origin">
            <button
              type="button"
              onClick={() => {
                if (promotion.action.type === "promote") openIdea(promotion.action.ideaId);
              }}
            >
              Source idea
            </button>
            <button type="button" onClick={() => openWorkflow(promotion.requestId)}>
              Project workflow
            </button>
          </div>
        )}
        <Draft key={project.revision} project={project} update={update} />
        {!demo && <Shortcuts project={project} />}
        {!demo && <CoverDesigner project={project} update={update} />}
        <Locations project={project} update={update} />
        <Launches project={project} update={update} />
        <Repository
          key={JSON.stringify(project.locations)}
          project={project}
          opened={github}
          update={update}
        />
        <details className="locations">
          <summary>Agent issue standard</summary>
          <ol>
            {issueStandard.split("\n").map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </details>
        {!demo && (
          <button type="button" className="text-link" onClick={agents}>
            CLI and MCP access
          </button>
        )}
        <button className="primary" type="button" onClick={edit}>
          Edit project
        </button>
      </section>
    </>
  );
}
