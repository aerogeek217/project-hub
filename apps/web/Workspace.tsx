import { useContext, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Item, WorkInput } from "../../packages/contracts/work";
import { refusalText } from "../../packages/core/control";
import { holdText } from "../../packages/core/focus";
import { holderLane, holderLanes } from "../../packages/core/harness";
import { itemKeys } from "../../packages/core/keys";
import { agentMark } from "../../packages/core/project";
import { rollupOf, rollupWords } from "../../packages/core/rollup";
import { agentTasks } from "../../packages/core/tiers";
import { awayWords } from "../../packages/core/triagePage";
import { blockedBy, reservedBy, scopeRequired, sharing, workspace } from "../../packages/core/work";
import { load, openedAt, submitWork } from "./catalog";
import { useSessionViews } from "./Harness";
import { HoldMark } from "./Hold";
import { Inspector } from "./Inspector";
import { Knowledge } from "./Knowledge";
import { Config, Mark } from "./Settings";
import { AgentWorkSwitch } from "./Shell";
import { WorkForm } from "./WorkForm";

export const messages = {
  claimed:
    "This item has an active claim. Release it before changing its worker or narrowing what it writes.",
  cycle: "That link creates a cycle. Choose a different parent or dependency.",
  blocked:
    "Resolve dependencies before starting work: each prerequisite must be Done, or in Review for a retest.",
  held: "This item is on hold. Lift the hold before starting it or marking it Done.",
  reserved:
    "Another item in Doing or Review writes the same files. Finish that item or release its reservation first.",
  unscoped: "This project needs to know what the work writes. Edit the item and fill in Writes.",
  mismatch: "The retest names another candidate now. Reload current work before changing it.",
  started: "This check has started. Record a new retest for another candidate.",
  open: "A work session is already open in this project. Finish it before starting another.",
  over: "The time for this has ended.",
  sessionPaused: "This item belongs to a paused work session. Resume the session first.",
  expired: "The claim has expired. Claim again before reporting.",
  conflict: "The project changed. Reload current work and check the worker before retrying.",
  invalid: "Check the fields, dates, parent and links. Subtasks need a parent.",
  storage: "Could not confirm the change. Reload before trying again.",
  forbidden: "This change is not yours to make.",
  limited: "Too many requests are open. Answer some before adding more.",
};
/** Why a write was refused. About triage Hub says it in whole sentences, for the owner as well (B64). */
export const refusedWith = (
  { type }: WorkInput,
  { reason, why }: { reason: keyof typeof messages; why?: string | undefined },
) => (type === "triage" && why ? why : messages[reason]);
/** Items as a tree. An item whose parent is not listed, such as one under a hidden agent task, is a root. */
function hierarchy(items: Item[]) {
  const rows: { item: Item; depth: number }[] = [];
  const listed = new Set(items.map((x) => x.id));
  const stack = items
    .filter((x) => !x.parent || !listed.has(x.parent))
    .reverse()
    .map((item) => ({ item, depth: 0 }));
  const children = new Map<string, Item[]>();
  for (const item of items)
    if (item.parent) {
      const list = children.get(item.parent) ?? [];
      list.push(item);
      children.set(item.parent, list);
    }
  while (stack.length) {
    const row = stack.pop();
    if (!row) break;
    rows.push(row);
    for (const child of (children.get(row.item.id) ?? []).reverse())
      stack.push({ item: child, depth: row.depth + 1 });
  }
  return rows;
}
export function Workspace({
  project,
  update,
  initial,
  selected: initialSelection,
  lanes,
  agentWork = false,
  showAgentWork,
  openDiscussion,
  requirement,
}: {
  project: Project;
  update: (p: Project) => void;
  /** The project page's links own the title and switch between All work and Docs (B58). */
  initial: "Work" | "Knowledge";
  /** Item to select on open, from the project page or Plan; on Docs, a note (B66). */
  selected?: string;
  /** Opens by lane, not by stage. */
  lanes?: boolean | undefined;
  /** Show agent work: agent tasks are listed only with it on, and open by key either way (B59). */
  agentWork?: boolean;
  showAgentWork?: (shown: boolean) => void;
  /** Open a discussion an item is linked to (PH-12). */
  openDiscussion?: (id: string) => void;
  /** On Docs: opens the form for a requirement from this note, or one made from it (B62). */
  requirement?: (note: string, made?: string) => void;
}) {
  const prefs = useContext(Config);
  const page = initial;
  const [view, setView] = useState(lanes ? "Roadmap" : "Board");
  const [selected, select] = useState(initialSelection);
  const [mode, setMode] = useState<"create" | "edit">();
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { items, documents } = workspace(project);
  const list = [...items.values()];
  // Views list the owner's work, and agent tasks too with Show agent work on (B59).
  const hidden = agentWork ? null : agentTasks(project);
  const shown = hidden ? list.filter((i) => !hidden.has(i.id)) : list;
  const keys = itemKeys(project);
  /** "Agent task · Builder" on an agent's task; its agent tasks in words on the owner's work. */
  const tier = (item: Item) => agentMark(project, item) ?? rollupWords(rollupOf(project, item));
  const current = selected ? items.get(selected) : undefined;
  const sessions = useSessionViews(project.id);
  const [rows, setRows] = useState<"none" | "holder">("none");
  const sessionsOf = (id: string) => sessions.filter((v) => v.link.itemId === id);
  const withSessions = new Set(sessions.flatMap((v) => (v.link.itemId ? [v.link.itemId] : [])));
  function choose(id: string) {
    select(id);
    setError("");
    setMode(undefined);
  }
  async function send(action: WorkInput, opened?: number) {
    setBusy(true);
    const result = await submitWork(openedAt(project, opened), action);
    setBusy(false);
    if (!result.ok) {
      // A hold or a reservation names the item in the way (B70, B72).
      const named =
        "id" in action && action.id ? refusalText(project, action.id, result.reason) : undefined;
      setError(named ?? refusedWith(action, result));
      return false;
    }
    const work = result.project.history.at(-1)?.work;
    if (work && "item" in work) choose(work.item.id);
    update(result.project);
    setError("");
    return true;
  }
  function ticket(item: Item) {
    const blockers = blockedBy(item, items);
    const hold = holdText(item);
    const taken =
      item.stage === "Done" ? [] : reservedBy(item, items, sharing(project, Date.now(), true));
    return (
      <button
        key={item.id}
        type="button"
        className="ticket"
        aria-pressed={current?.id === item.id}
        onClick={() => choose(item.id)}
      >
        <small>
          <span className="key">{keys.get(item.id)}</span> ·{" "}
          <Mark rows={prefs.kinds} id={item.kindId ?? item.kind} /> ·{" "}
          <Mark
            rows={view === "Board" ? prefs.lanes : prefs.stages}
            id={view === "Board" ? item.lane : (item.stageId ?? item.stage)}
          />
        </small>
        <b>{item.title}</b>
        {item.parent && <small>↳ {items.get(item.parent)?.title}</small>}
        {item.milestone && <small>{items.get(item.milestone)?.title}</small>}
        {item.assignee && <span>{item.assignee.name}</span>}
        {item.due && <small>Due {item.due}</small>}
        {hold && (
          <em>
            <HoldMark hold={hold} title={item.hold} dot={false} />
          </em>
        )}
        {!!blockers.length && <em>Blocked · {blockers.length}</em>}
        {!!taken.length && <em>Reserved · {taken.length}</em>}
        {tier(item) && <small className="agent-mark">{tier(item)}</small>}
        {awayWords(item) && <em>{awayWords(item)}</em>}
        {sessionsOf(item.id).map((v) => (
          <small key={v.session.id} className={`session-chip${v.presence.needsYou ? " wait" : ""}`}>
            {v.harness} · {v.presence.text}
          </small>
        ))}
      </button>
    );
  }
  function columns(group: Item[]) {
    return (
      <div className={view === "Board" ? "columns" : "columns roadmap"}>
        {(view === "Board" ? prefs.stages : prefs.lanes).map(({ id, name, color }) => {
          const all = group.filter(
            (item) => (view === "Board" ? (item.stageId ?? item.stage) : item.lane) === id,
          );
          // What waits in triage or was merged, dropped or parked can still be found here, below
          // the rest. It isn't work to do, so it isn't counted (B64, B88).
          const cards = all.filter((item) => !awayWords(item));
          const away = all.filter((item) => awayWords(item));
          return (
            <div className="lane" key={name}>
              <h3>
                <i className="dot" style={{ background: color }} />
                {name}
                <span>{cards.length}</span>
              </h3>
              {[...cards, ...away].map(ticket)}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <section className="work">
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            type="button"
            className="text-link"
            onClick={async () => {
              try {
                const p = (await load()).find((p) => p.id === project.id);
                if (!p) throw Error();
                update(p);
                setReload((v) => v + 1);
                setMode(undefined);
                setError("");
              } catch {
                setError(messages.storage);
              }
            }}
          >
            Reload work
          </button>
        </p>
      )}
      <fieldset key={reload} className="workspace-body" disabled={busy}>
        {page === "Knowledge" ? (
          <Knowledge
            project={project}
            documents={documents}
            send={send}
            selected={initialSelection}
            requirement={requirement}
          />
        ) : mode ? (
          <WorkForm
            project={project}
            item={mode === "edit" ? current : undefined}
            revision={project.revision}
            items={list}
            send={send}
            cancel={() => {
              setMode(undefined);
              setError("");
            }}
          />
        ) : (
          <>
            <div className="row">
              <div className="switches">
                {["Board", "Roadmap", "Table", "Hierarchy"].map((name) => (
                  <button
                    type="button"
                    key={name}
                    aria-pressed={view === name}
                    onClick={() => setView(name)}
                  >
                    {name}
                  </button>
                ))}
              </div>
              {showAgentWork && <AgentWorkSwitch shown={agentWork} show={showAgentWork} />}
              {view === "Board" && (
                <label className="rows-choice">
                  Rows
                  <select
                    value={rows}
                    onChange={(e) => setRows(e.target.value as "none" | "holder")}
                  >
                    <option value="none">None</option>
                    <option value="holder">By holder</option>
                  </select>
                </label>
              )}
              <label className="rule-choice">
                <input
                  type="checkbox"
                  checked={scopeRequired(project)}
                  onChange={(e) => void send({ type: "scope", required: e.target.checked })}
                />
                Require Writes
              </label>
              <button type="button" className="primary" onClick={() => setMode("create")}>
                New item
              </button>
            </div>
            <div className={current ? "work-layout split" : "work-layout"}>
              <div>
                {!list.length && (
                  <p className="blank">
                    Start with an epic, milestone or issue. Link subtasks as you go.
                  </p>
                )}
                {view === "Table" ? (
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          {["Work item", "Stage", "Lane", "Assignee", "Due"].map((t) => (
                            <th key={t}>{t}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((item) => (
                          <tr key={item.id} className={current?.id === item.id ? "highlight" : ""}>
                            <td>
                              <button
                                type="button"
                                className="text-link"
                                onClick={() => choose(item.id)}
                              >
                                {item.title}
                              </button>
                              <small>
                                <Mark rows={prefs.kinds} id={item.kindId ?? item.kind} />
                                {item.parent && ` · ${items.get(item.parent)?.title}`}
                                {tier(item) && ` · ${tier(item)}`}
                                {awayWords(item) && ` · ${awayWords(item)}`}
                              </small>
                            </td>
                            <td>
                              <Mark rows={prefs.stages} id={item.stageId ?? item.stage} />
                            </td>
                            <td>
                              <Mark rows={prefs.lanes} id={item.lane} />
                            </td>
                            <td>{item.assignee?.name ?? "—"}</td>
                            <td>{item.due ?? "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : view === "Hierarchy" ? (
                  hierarchy(shown).map(({ item, depth }) => (
                    <div key={item.id} style={{ marginLeft: Math.min(depth * 18, 100) }}>
                      {ticket(item)}
                    </div>
                  ))
                ) : view === "Board" && rows === "holder" ? (
                  holderLanes.map((lane) => {
                    const group = shown.filter((i) => holderLane(i, withSessions) === lane.id);
                    if (!group.length) return null;
                    return (
                      <section key={lane.id} className="swimlane" aria-label={lane.label}>
                        <h3>
                          {lane.label} <span>{group.length}</span>
                        </h3>
                        {columns(group)}
                      </section>
                    );
                  })
                ) : (
                  columns(shown)
                )}
              </div>
              {current && (
                <div key={current.id}>
                  <button type="button" className="text-link" onClick={() => select(undefined)}>
                    Close item
                  </button>
                  <Inspector
                    key={current.id}
                    item={current}
                    items={items}
                    project={project}
                    send={send}
                    select={choose}
                    edit={() => setMode("edit")}
                    sessions={sessionsOf(current.id)}
                    openDiscussion={openDiscussion}
                  />
                </div>
              )}
            </div>
          </>
        )}
      </fieldset>
    </section>
  );
}
