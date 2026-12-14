import "@fontsource-variable/inter/index.css";
import "./style.css";
import { ArrowUpRight, Boxes, Database, LayoutGrid, List, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { type Portfolio, type Project, snapshot } from "../../packages/contracts";
import { filterProjects } from "../../packages/core";
import { samples } from "./fixtures";

declare global {
  interface Window {
    portfolio?: Portfolio;
  }
}
const demo = location.protocol !== "file:" && !window.portfolio;
async function load() {
  const data = demo ? { version: 1, projects: samples } : await window.portfolio?.list();
  return snapshot.parse(data).projects;
}
function Artwork({ project }: { project: Project }) {
  return (
    <div className="art">
      {demo ? <img src={`./${project.id}.svg`} alt="" /> : <Boxes size={50} />}
    </div>
  );
}
function Detail({ project, close }: { project: Project; close: () => void }) {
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
          {project.category} · {project.status}
        </small>
        <h2>{project.title}</h2>
        <p>{project.brief || "No status brief yet."}</p>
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
          <span className="badge">
            <Database size={14} />
            {demo ? "Demo workspace" : "Local workspace"}
          </span>
        </div>
      </header>
      <main className="wrap">
        <div className="row">
          <h1>Projects</h1>
          <label>
            <Search size={18} />
            <input
              type="search"
              placeholder="Search projects…"
              aria-label="Search projects"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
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
            <h2>No projects yet</h2>Your local catalog is ready. Project creation is coming in Phase
            1.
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
                  <small>{p.category}</small>
                  <strong>{p.title}</strong>
                </div>
                <span className={`state ${p.status}`}>{p.status}</span>
                <ArrowUpRight className="arrow" size={18} />
              </button>
            ))}
          </div>
        )}
        {selected && <Detail project={selected} close={() => select(undefined)} />}
      </main>
    </>
  );
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
