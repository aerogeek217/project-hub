import { useContext, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Item, WorkInput } from "../../packages/contracts/work";
import { blockedBy, workspace } from "../../packages/core/work";
import { load, submitWork } from "./catalog";
import { Inspector } from "./Inspector";
import { Knowledge } from "./Knowledge";
import { Config, Mark } from "./Settings";
import { WorkForm } from "./WorkForm";

export const messages = {
  claimed: "This item has an active claim. Release it before changing worker.",
  cycle: "That link creates a cycle. Choose a different parent or dependency.",
  blocked:
    "Resolve dependencies before starting work. Completed prerequisites must stay done while their dependents are active.",
  expired: "The claim has expired. Claim again before reporting.",
  conflict: "The project changed. Reload current work and check the worker before retrying.",
  invalid: "Check the fields, dates, parent and links. Subtasks need a parent.",
  storage: "Could not confirm the change. Reload before trying again.",
};
function hierarchy(items: Item[]) {
  const rows: { item: Item; depth: number }[] = [];
  const stack = items
    .filter((x) => !x.parent)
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
  back,
}: {
  project: Project;
  update: (p: Project) => void;
  initial: "Work" | "Knowledge";
  back: () => void;
}) {
  const prefs = useContext(Config);
  const [page, setPage] = useState(initial);
  const [view, setView] = useState("Board");
  const [selected, select] = useState<string>();
  const [mode, setMode] = useState<"create" | "edit">();
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { items, documents } = workspace(project);
  const list = [...items.values()];
  const current = selected ? items.get(selected) : undefined;
  function choose(id: string) {
    select(id);
    setError("");
    setMode(undefined);
  }
  async function send(action: WorkInput) {
    setBusy(true);
    const result = await submitWork(project, action);
    setBusy(false);
    if (!result.ok) {
      setError(messages[result.reason]);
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
    return (
      <button
        key={item.id}
        type="button"
        className="ticket"
        aria-pressed={current?.id === item.id}
        onClick={() => choose(item.id)}
      >
        <small>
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
        {!!blockers.length && <em>Blocked · {blockers.length}</em>}
      </button>
    );
  }
  return (
    <section className="work">
      <button type="button" className="text-link" onClick={back}>
        ← Project overview
      </button>
      <h2>{project.title}</h2>
      <nav aria-label="Project workspace">
        {(["Work", "Knowledge"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            aria-pressed={page === tab}
            onClick={() => {
              setPage(tab);
              setMode(undefined);
              setError("");
            }}
          >
            {tab}
          </button>
        ))}
      </nav>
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
          <Knowledge project={project} documents={documents} send={send} />
        ) : mode ? (
          <WorkForm
            item={mode === "edit" ? current : undefined}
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
                        {list.map((item) => (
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
                  hierarchy(list).map(({ item, depth }) => (
                    <div key={item.id} style={{ marginLeft: Math.min(depth * 18, 100) }}>
                      {ticket(item)}
                    </div>
                  ))
                ) : (
                  <div className={view === "Board" ? "columns" : "columns roadmap"}>
                    {(view === "Board" ? prefs.stages : prefs.lanes).map(({ id, name, color }) => {
                      const cards = list.filter(
                        (item) =>
                          (view === "Board" ? (item.stageId ?? item.stage) : item.lane) === id,
                      );
                      return (
                        <div className="lane" key={name}>
                          <h3>
                            <i className="dot" style={{ background: color }} />
                            {name}
                            <span>{cards.length}</span>
                          </h3>
                          {cards.map(ticket)}
                        </div>
                      );
                    })}
                  </div>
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
