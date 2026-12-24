import { useMemo } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { itemKeys } from "../../packages/core/keys";
import { agentMark, type InWorkRow, inWork, stageText } from "../../packages/core/project";
import { rollupWords } from "../../packages/core/rollup";
import { workspace } from "../../packages/core/work";
import { NextUp, PlanView, useAct } from "./Focus";
import { Groomed } from "./Groomed";
import type { ProjectPageState } from "./RequirementsPart";
import { AgentWorkSwitch, type Navigation } from "./Shell";
import { agoFrom } from "./time";
import { useFocus } from "./useFocus";
import { Workspace } from "./Workspace";

/*
 * The lists of work the page of a project had (B58). Issues has them from B133 on, and this file
 * goes with them. Until then Details leads to them.
 */

type Lists = {
  project: Project;
  agentWork: boolean;
  showAgentWork: (shown: boolean) => void;
  openItem: (item: string) => void;
  update: (p: Project) => void;
};
export function WorkLists({
  project,
  now,
  agentWork,
  showAgentWork,
  openItem,
  openLater,
  update,
}: Lists & { now: number; openLater: () => void }) {
  const data = useFocus(project);
  const { items } = workspace(project);
  const keys = useMemo(() => itemKeys(project), [project]);
  const work = useAct(project, update);
  const rows = useMemo(() => inWork(project, data.areas, now, data.sessions), [project, data, now]);
  return (
    <>
      <InWork
        project={project}
        rows={rows}
        items={items}
        keys={keys}
        agentWork={agentWork}
        showAgentWork={showAgentWork}
        now={now}
        open={openItem}
      />
      {work.alert}
      <div className="project-next">
        <NextUp data={data} keys={keys} work={work} openLater={openLater}>
          <Groomed project={project} work={work} />
        </NextUp>
      </div>
    </>
  );
}

export function AllWork({
  project,
  page,
  nav,
  agentWork,
  showAgentWork,
  openItem,
  update,
}: Lists & { page: ProjectPageState; nav: Navigation }) {
  return (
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
}

/** The areas side by side. An epic opens beside the page, as an issue does. */
export function Plan({
  project,
  openItem,
  openPicture,
}: Pick<Lists, "project" | "openItem"> & { openPicture: () => void }) {
  const { items } = workspace(project);
  return (
    <PlanView
      project={project}
      openItem={openItem}
      openArea={(id) => (items.has(id) ? openItem(id) : openPicture())}
    />
  );
}

/** Top-level work in progress: who holds it, its tasks, when it was last heard from and its state. */
function InWork({
  project,
  rows,
  items,
  keys,
  agentWork,
  showAgentWork,
  now,
  open,
}: {
  project: Project;
  rows: InWorkRow[];
  items: Map<string, Item>;
  keys: Map<string, string>;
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
    </section>
  );
}
