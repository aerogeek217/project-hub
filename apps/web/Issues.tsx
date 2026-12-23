import { RefreshCw } from "lucide-react";
import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import type { Item } from "../../packages/contracts/work";
import { type Choice, chosenOnly, leftOutWords, nothingMore } from "../../packages/core/choice";
import { holdText } from "../../packages/core/focus";
import { itemKeys } from "../../packages/core/keys";
import { agentMark } from "../../packages/core/project";
import { rollupOf, rollupWords } from "../../packages/core/rollup";
import { lastTouched } from "../../packages/core/tiers";
import { awayWords } from "../../packages/core/triagePage";
import { blockedBy, localDay, workspace } from "../../packages/core/work";
import { load } from "./catalog";
import { HoldMark } from "./Hold";
import { IssuesHead, type IssuesView } from "./IssuesHead";
import { Picture, type PictureDesk } from "./Picture";
import { messages } from "./refusals";
import { Config, Mark, Options } from "./Settings";
import { AgentWorkSwitch, type Beside } from "./Shell";
import { LeftOutLine } from "./TopBar";

function person(i: Item) {
  return i.assignee ? `${i.assignee.name} · ${i.assignee.kind}` : "";
}
/** What the owner set on Issues. The app keeps it, so the page comes back as they left it. */
export function useIssues() {
  const [filters, set] = useState({
    query: "",
    stage: "",
    priority: "",
    kind: "",
    assignee: "",
    sort: "Due date",
    blocked: false,
    overdue: false,
    review: false,
    unassigned: false,
  });
  const [limit, more] = useState(100);
  const [view, show] = useState<IssuesView>("list");
  return { filters, set, limit, more, view, show };
}
/**
 * All work across projects (W21 calls it Issues), as a list or as the big picture of what it is for
 * (B132). A row opens its issue in the panel (B127).
 */
export function Issues({
  state,
  choice,
  showAll,
  projects,
  refresh,
  open,
  beside,
  openItem,
  agentWork,
  showAgentWork,
  picture,
  crumbs,
}: {
  state: ReturnType<typeof useIssues>;
  /** The projects to list, and the way back to all of them. */
  choice: Choice;
  showAll: () => void;
  projects: Project[];
  refresh: (ps: Project[]) => void;
  open: (p: Project) => void;
  /** What the panel shows, which is marked here. */
  beside: Beside | undefined;
  openItem: (p: Project, item: string) => void;
  /** Agent tasks are listed only with Show agent work on; the owner's work shows their roll-up (B59). */
  agentWork: boolean;
  showAgentWork: (shown: boolean) => void;
  picture: PictureDesk;
  crumbs: ReactNode;
}) {
  const prefs = useContext(Config);
  const { filters: f, set, limit, more } = state;
  const [busy, wait] = useState(false);
  const [error, say] = useState("");
  async function reload() {
    wait(true);
    try {
      refresh(await load());
      say("");
    } catch {
      say(messages.storage);
    } finally {
      wait(false);
    }
  }
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    let live = true;
    load().then(
      (rows) => live && latest.current(rows),
      () => live && say(messages.storage),
    );
    return () => {
      live = false;
    };
  }, []);
  const all = useMemo(
    () =>
      projects.flatMap((p) => {
        const { items } = workspace(p);
        const keys = itemKeys(p);
        return [...items.values()].map((i) => ({
          p,
          i,
          key: keys.get(i.id) ?? "",
          agent: agentMark(p, i),
          rollup: rollupWords(rollupOf(p, i)),
          priority: i.priority ?? p.priority,
          stage: i.stageId ?? i.stage,
          kind: i.kindId ?? i.kind,
          blocked: !!blockedBy(i, items).length,
          hold: holdText(i),
          updated: lastTouched(p, i) ?? "",
        }));
      }),
    [projects],
  );
  const today = localDay(new Date());
  const options = { stage: prefs.stages, priority: prefs.priorities, kind: prefs.kinds };
  const found = all
    .filter(
      ({ p, i, key, priority, stage, kind, blocked, agent }) =>
        (agentWork || !agent) &&
        (!f.stage || f.stage === stage) &&
        (!f.priority || f.priority === priority) &&
        (!f.kind || f.kind === kind) &&
        (!f.assignee || f.assignee === person(i)) &&
        (!f.unassigned || !i.assignee) &&
        (!f.review || i.stage === "Review") &&
        (!f.overdue || (i.stage !== "Done" && i.due && i.due < today)) &&
        (!f.blocked || blocked) &&
        [
          i.title,
          i.description,
          i.id,
          key,
          person(i),
          p.title,
          display(prefs.kinds, kind),
          display(prefs.stages, stage),
        ]
          .join(" ")
          .toLowerCase()
          .includes(f.query.trim().toLowerCase()),
    )
    .sort((a, b) => {
      switch (f.sort) {
        case "Recently updated":
          return b.updated.localeCompare(a.updated);
        case "Project":
          return a.p.title.localeCompare(b.p.title);
        case "Title":
          return a.i.title.localeCompare(b.i.title);
        case "Priority":
          return (
            prefs.priorities.findIndex((r) => r.id === a.priority) -
            prefs.priorities.findIndex((r) => r.id === b.priority)
          );
        case "Stage":
          return (
            prefs.stages.findIndex((r) => r.id === a.stage) -
            prefs.stages.findIndex((r) => r.id === b.stage)
          );
        case "Assignee":
          return person(a.i).localeCompare(person(b.i));
        default:
          return (a.i.due ?? "9999-99-99").localeCompare(b.i.due ?? "9999-99-99");
      }
    });
  const { rows, left } = chosenOnly(found, choice, (r) => r.p.id);
  const failed = error && <p role="alert">{error}</p>;
  if (state.view === "picture")
    return (
      <section className="issues-page" aria-label="Issues">
        <Picture
          {...picture}
          projects={projects}
          choice={choice}
          showAll={showAll}
          beside={beside}
          openItem={openItem}
          head={(hint, size) => (
            <>
              <IssuesHead
                crumbs={crumbs}
                view={state.view}
                show={state.show}
                hint={hint}
                size={size}
              />
              {failed}
            </>
          )}
        />
      </section>
    );
  return (
    <section className="issues-page" aria-label="Issues">
      <IssuesHead
        crumbs={crumbs}
        view={state.view}
        show={state.show}
        actions={
          <button type="button" disabled={busy} onClick={reload}>
            <RefreshCw size={15} />
            Reload work
          </button>
        }
      />
      <div className="issues-body">
        {choice.size > 0 && <LeftOutLine words={leftOutWords(left) || nothingMore} all={showAll} />}
        <div className="page studio work issues">
          {failed}
          <fieldset className="workspace-body" disabled={busy}>
            <div className="row">
              <input
                type="search"
                placeholder="Search issues…"
                aria-label="Search issues"
                value={f.query}
                onChange={(e) => set({ ...f, query: e.target.value })}
              />
            </div>
            <div className="issue-filters">
              {(["stage", "priority", "kind"] as const).map((key) => (
                <select
                  key={key}
                  aria-label={key === "kind" ? "Type" : key === "stage" ? "Status" : "Priority"}
                  value={f[key]}
                  onChange={(e) => set({ ...f, [key]: e.target.value })}
                >
                  <option value="">
                    All {key === "kind" ? "types" : key === "stage" ? "stages" : "priorities"}
                  </option>
                  <Options rows={options[key]} />
                </select>
              ))}
              <select
                aria-label="Assignee"
                value={f.assignee}
                onChange={(e) => set({ ...f, assignee: e.target.value })}
              >
                <option value="">All assignees</option>
                {Array.from(new Set(all.map((r) => person(r.i)).filter(Boolean)))
                  .sort()
                  .map((name) => (
                    <option key={name}>{name}</option>
                  ))}
              </select>
            </div>
            <div className="row">
              <div className="switches">
                {(["blocked", "overdue", "unassigned", "review"] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={f[key]}
                    onClick={() => set({ ...f, [key]: !f[key] })}
                  >
                    {key === "review"
                      ? "Awaiting review"
                      : key.charAt(0).toUpperCase() + key.slice(1)}
                  </button>
                ))}
              </div>
              <AgentWorkSwitch shown={agentWork} show={showAgentWork} />
              <label className="gate">
                Sort
                <select value={f.sort} onChange={(e) => set({ ...f, sort: e.target.value })}>
                  {[
                    "Due date",
                    "Recently updated",
                    "Priority",
                    "Stage",
                    "Project",
                    "Title",
                    "Assignee",
                  ].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
            </div>
            {!rows.length ? (
              <p className="blank">
                {!projects.length
                  ? "Create a project first."
                  : all.length
                    ? "No issues match these filters."
                    : "No issues yet. Choose New issue to get started."}
              </p>
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      {[
                        `Work item · ${rows.length}`,
                        "Project",
                        "Stage",
                        "Priority",
                        "Assignee",
                        "Due",
                      ].map((x) => (
                        <th key={x}>{x}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, limit).map(({ p, i, key, stage, priority, kind, ...r }) => (
                      <tr
                        key={p.id + i.id}
                        className={
                          beside?.item === i.id && beside.project === p.id ? "highlight" : ""
                        }
                      >
                        <td>
                          <button
                            type="button"
                            className="text-link"
                            data-nav={`item:${i.id}`}
                            aria-current={
                              (beside?.item === i.id && beside.project === p.id) || undefined
                            }
                            onClick={() => openItem(p, i.id)}
                          >
                            {i.title}
                          </button>
                          <small>
                            <span className="key">{key}</span> ·{" "}
                            <Mark rows={prefs.kinds} id={kind} />
                            <HoldMark hold={r.hold} title={i.hold} />
                            {r.blocked && " · Blocked"}
                            {(r.agent ?? r.rollup) && ` · ${r.agent ?? r.rollup}`}
                            {awayWords(i) && ` · ${awayWords(i)}`}
                          </small>
                        </td>
                        <td>
                          <button type="button" className="text-link" onClick={() => open(p)}>
                            {p.title}
                          </button>
                        </td>
                        <td>
                          <Mark rows={prefs.stages} id={stage} />
                        </td>
                        <td>
                          <Mark rows={prefs.priorities} id={priority} />
                        </td>
                        <td>{person(i) || "Unassigned"}</td>
                        <td
                          className={i.stage !== "Done" && i.due && i.due < today ? "warning" : ""}
                        >
                          {i.due ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {limit < rows.length && (
                  <button className="more" type="button" onClick={() => more(limit + 100)}>
                    Show more
                  </button>
                )}
              </div>
            )}
          </fieldset>
        </div>
      </div>
    </section>
  );
}
