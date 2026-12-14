import "@fontsource-variable/inter/index.css";
import "./style.css";
import { ArrowUpRight, Boxes, Database, LayoutGrid, List, Plus, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Project } from "../../packages/contracts";
import { filterProjects } from "../../packages/core";
import { demo, load } from "./catalog";
import { Editor } from "./Editor";
import { samples } from "./fixtures";

function Artwork({ project }: { project: Project }) {
  return (
    <div className="art">
      {demo && samples.some((s) => s.id === project.id) ? (
        <img src={`./${project.id}.svg`} alt="" />
      ) : (
        <Boxes size={50} />
      )}
    </div>
  );
}
function Detail({
  project,
  close,
  edit,
}: {
  project: Project;
  close: () => void;
  edit: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={close} aria-label={project.title}>
      <button
        type="button"
        className="close"
        aria-label="Close"
        onClick={() => ref.current?.close()}
      >
        <X />
      </button>
      <Artwork project={project} />
      <section>
        <small>
          {project.categories.join(" · ") || "Uncategorized"} · {project.status} ·{" "}
          {project.priority} priority
        </small>
        <h2>{project.title}</h2>
        <p>{project.brief || "No status brief yet."}</p>
        {project.tags.length > 0 && <p>{project.tags.map((t) => `#${t}`).join(" ")}</p>}
        {project.nextAction && (
          <p>
            <b>Next action</b> {project.nextAction}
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
        {!!project.history.length && (
          <details>
            <summary>Change history ({project.history.length})</summary>
            {project.history
              .slice()
              .reverse()
              .map((item) => (
                <article key={item.revision}>
                  <small>
                    {item.actor} · {new Date(item.at).toLocaleString()} · v{item.revision}
                  </small>
                  <p>
                    {item.after.title} · {item.after.status} · {item.after.priority}
                  </p>
                  <p>
                    {[
                      item.after.brief,
                      item.after.nextAction,
                      item.after.resumeConditions,
                      item.after.revisitDate,
                      ...item.after.categories,
                      ...item.after.tags,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </article>
              ))}
          </details>
        )}
        <button className="primary" type="button" onClick={edit}>
          Edit project
        </button>
      </section>
    </dialog>
  );
}
function App() {
  const [projects, setProjects] = useState<Project[]>();
  const [failed, setFailed] = useState(false);
  const [query, search] = useState("");
  const [status, filter] = useState("All");
  const [grid, setGrid] = useState(true);
  const [editing, setEditing] = useState(false);
  const [backup, setBackup] = useState("");
  function close() {
    setEditing(false);
    select(undefined);
  }
  const [selected, select] = useState<Project>();
  useEffect(() => {
    load()
      .then(setProjects)
      .catch(() => setFailed(true));
  }, []);
  const visible = filterProjects(projects ?? [], status, query);
  return (
    <>
      <header>
        <div className="wrap">
          <span className="logo">
            <Boxes size={24} />
          </span>
          Project Hub
          {!demo && (
            <button
              className="backup"
              type="button"
              disabled={!projects || backup === "Saving…"}
              onClick={async () => {
                setBackup("Saving…");
                try {
                  setBackup((await window.portfolio?.backup()) ? "Backup saved" : "Backup failed");
                } catch {
                  setBackup("Backup failed");
                }
              }}
            >
              Back up
            </button>
          )}
          <small role="status">{backup}</small>
          <span className="badge">
            <Database size={14} />
            {demo ? "Demo workspace" : "Local workspace"}
          </span>
        </div>
      </header>
      <main className="wrap">
        <div className="row">
          <h1>Projects</h1>
          <label className="search">
            <Search size={18} />
            <input
              type="search"
              placeholder="Search projects…"
              aria-label="Search projects"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          {projects && (
            <button className="primary" type="button" onClick={() => setEditing(true)}>
              <Plus size={17} />
              New project
            </button>
          )}
        </div>
        <div className="row bar">
          <nav aria-label="Project status">
            {["All", "Active", "Planned", "Paused"].map((s) => (
              <button key={s} type="button" aria-pressed={status === s} onClick={() => filter(s)}>
                {s} <span>{filterProjects(projects ?? [], s, "").length}</span>
              </button>
            ))}
          </nav>
          <div className="views">
            <button
              type="button"
              aria-label="Grid view"
              aria-pressed={grid}
              onClick={() => setGrid(true)}
            >
              <LayoutGrid size={18} />
            </button>
            <button
              type="button"
              aria-label="List view"
              aria-pressed={!grid}
              onClick={() => setGrid(false)}
            >
              <List size={19} />
            </button>
          </div>
        </div>
        {failed ? (
          <p role="alert">
            Could not open the local catalog. Check the database version and permissions.
          </p>
        ) : !projects ? (
          <p>Loading projects…</p>
        ) : !projects.length ? (
          <div className="empty" data-empty="local">
            <Boxes size={44} />
            <h2>No projects yet</h2>Create a project with just a title. You can add the details
            later.
          </div>
        ) : !visible.length ? (
          <div className="empty">
            No matching projects.{" "}
            <button
              type="button"
              onClick={() => {
                filter("All");
                search("");
              }}
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className={grid ? "grid" : "list"}>
            {visible.map((p) => (
              <button type="button" className="card" key={p.id} onClick={() => select(p)}>
                <Artwork project={p} />
                <div className="info">
                  <small>{p.categories.join(" · ") || "Uncategorized"}</small>
                  <strong>{p.title}</strong>
                </div>
                <span className={`state ${p.status}`}>{p.status}</span>
                <ArrowUpRight className="arrow" size={18} />
              </button>
            ))}
          </div>
        )}
        {editing ? (
          <Editor
            project={selected}
            close={close}
            saved={(p) => {
              setProjects((old) => [p, ...(old ?? []).filter((item) => item.id !== p.id)]);
              filter("All");
              search("");
              close();
            }}
          />
        ) : (
          selected && <Detail project={selected} close={close} edit={() => setEditing(true)} />
        )}
      </main>
    </>
  );
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
