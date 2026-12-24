import { ArrowUpRight, Check } from "lucide-react";
import { useContext, useId, useState } from "react";
import type { Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import {
  type Direction,
  nearest,
  type Outcome,
  type Patch,
  summarize,
} from "../../packages/core/bulk";
import { nextHold } from "../../packages/core/focus";
import { attentionLabel, type PortfolioRow } from "../../packages/core/table";
import { Artwork } from "./Artwork";
import { HoldMark } from "./Hold";
import { Config, Mark, Options } from "./Settings";
import type { PeekState } from "./Table";

/** Card density (ADR 0031, B33), kept in this browser only. */
export const densities = [
  { id: "S", label: "Small" },
  { id: "M", label: "Medium" },
  { id: "L", label: "Large" },
] as const;
export type Density = (typeof densities)[number]["id"];
const densityKey = "hub.density.v1";

export function useDensity() {
  const [density, setDensity] = useState<Density>(() => {
    try {
      const value = localStorage.getItem(densityKey);
      return densities.some((d) => d.id === value) ? (value as Density) : "L";
    } catch {
      return "L";
    }
  });
  return [
    density,
    (next: Density) => {
      setDensity(next);
      try {
        localStorage.setItem(densityKey, next);
      } catch {
        // Storage blocked: the choice lasts until the window closes.
      }
    },
  ] as const;
}

export function DensityPicker({ density, set }: { density: Density; set: (d: Density) => void }) {
  return (
    <fieldset className="views density" aria-label="Card size">
      {densities.map((d) => (
        <button
          key={d.id}
          type="button"
          aria-label={`${d.label} cards`}
          title={`${d.label} cards`}
          aria-pressed={density === d.id}
          onClick={() => set(d.id)}
        >
          {d.id}
        </button>
      ))}
    </fieldset>
  );
}

const arrows = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
/** Move focus to the card on screen in the arrow's direction. */
function moveFocus(from: HTMLElement, key: Direction) {
  const scope = from.closest(".cards");
  if (!scope) return;
  const all = [...scope.querySelectorAll<HTMLElement>(".card-open")];
  const boxes = all.map((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  });
  const to = all[nearest(boxes, all.indexOf(from), key)];
  to?.focus();
  to?.scrollIntoView({ block: "nearest" });
}

export type CardActions = {
  open: (p: Project) => void;
  peek: PeekState;
  selected: Set<string>;
  select: (id: string) => void;
};

export function ProjectCard({
  row,
  density,
  actions,
  menu,
  drag,
}: {
  row: PortfolioRow;
  density: Density;
  actions: CardActions;
  menu?: React.ReactNode;
  drag?: boolean;
}) {
  const prefs = useContext(Config);
  const id = useId();
  const p = row.project;
  const selected = actions.selected.has(p.id);
  const warnings = [
    row.revisitDue && "Due for another look",
    row.missing ? `${row.missing} ${row.missing === 1 ? "folder" : "folders"} missing` : "",
  ].filter(Boolean);
  const work = [
    row.agents && `${row.agents} ${row.agents === 1 ? "agent" : "agents"}`,
    row.sessions && `${row.sessions} ${row.sessions === 1 ? "session" : "sessions"}`,
  ].filter(Boolean);
  return (
    <div
      className="card"
      data-density={density}
      data-selected={selected ? "yes" : undefined}
      data-peeked={actions.peek.peek === p.id ? "yes" : undefined}
    >
      <button
        type="button"
        className="card-open"
        draggable={drag}
        onDragStart={(event) => {
          event.dataTransfer.setData("text/x-hub-project", p.id);
          event.dataTransfer.effectAllowed = "move";
        }}
        data-nav={`card:${p.id}`}
        aria-label={p.title}
        aria-describedby={`${id}-info`}
        aria-pressed={actions.selected.size ? selected : undefined}
        onClick={(event) => {
          if (event.shiftKey) {
            event.preventDefault();
            actions.select(p.id);
          } else actions.open(p);
        }}
        onKeyDown={(event) => {
          if (arrows.has(event.key)) {
            event.preventDefault();
            moveFocus(event.currentTarget, event.key as Direction);
          } else if (event.key === " ") {
            event.preventDefault();
            actions.peek.toggle(p.id, event.currentTarget);
          } else if (event.key.toLowerCase() === "x" && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            actions.select(p.id);
          }
        }}
        onKeyUp={(event) => {
          if (event.key === " ") event.preventDefault();
        }}
      >
        {density !== "S" && <Artwork id={p.id} title={p.title} cover={p.cover} />}
        <div className="info">
          <small>
            {p.categories.map((c) => display(prefs.categories, c)).join(", ") || "No category"}
          </small>
          <strong>{p.title}</strong>
          <span className="card-details" id={`${id}-info`}>
            <span className="card-next">
              {row.next ? (
                <>
                  {row.next.key && <span className="key">{row.next.key}</span>} {row.next.text}
                  <HoldMark hold={nextHold(row.next)} />
                </>
              ) : (
                <span className="none">Nothing planned next</span>
              )}
            </span>
            <span className="card-meta">
              {row.needs > 0 && <span className="wait">{attentionLabel(row, "waiting")}</span>}
              <span>{row.open} open</span>
              {row.blocked.length > 0 && <span className="warn">{row.blocked.length} blocked</span>}
              {warnings.map((w) => (
                <span key={w as string} className="warn">
                  {w}
                </span>
              ))}
              {work.length > 0 && <span className="work">At work: {work.join(", ")}</span>}
            </span>
          </span>
        </div>
        <span className="state">
          <Mark rows={prefs.statuses} id={p.status} />
        </span>
        {selected && (
          <span className="tick" aria-hidden="true">
            <Check size={14} />
          </span>
        )}
        {density === "L" && <ArrowUpRight className="arrow" size={18} />}
      </button>
      {menu}
    </div>
  );
}

export function CardGrid({
  rows,
  density,
  actions,
}: {
  rows: PortfolioRow[];
  density: Density;
  actions: CardActions;
}) {
  return (
    <div className="grid cards" data-density={density}>
      {rows.map((r) => (
        <ProjectCard key={r.project.id} row={r} density={density} actions={actions} />
      ))}
    </div>
  );
}

/**
 * A status board: drop a card on a column, or use its status menu, to save a
 * status change with the revision the owner saw (ADR 0031, B33).
 */
export function Board({
  rows,
  density,
  actions,
  move,
}: {
  rows: PortfolioRow[];
  density: Density;
  actions: CardActions;
  move: (p: Project, status: string) => void;
}) {
  const prefs = useContext(Config);
  const [over, setOver] = useState<string | null>(null);
  return (
    <div className="board cards" data-density={density}>
      {prefs.statuses.map((s) => {
        const members = rows.filter((r) => r.project.status === s.id);
        return (
          <section
            key={s.id}
            className="board-column"
            aria-label={display(prefs.statuses, s.id)}
            data-over={over === s.id ? "yes" : undefined}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes("text/x-hub-project")) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setOver(s.id);
            }}
            onDragLeave={() => setOver((now) => (now === s.id ? null : now))}
            onDrop={(event) => {
              event.preventDefault();
              setOver(null);
              const id = event.dataTransfer.getData("text/x-hub-project");
              const row = rows.find((r) => r.project.id === id);
              if (row && row.project.status !== s.id) move(row.project, s.id);
            }}
          >
            <h2>
              <Mark rows={prefs.statuses} id={s.id} /> <span>{members.length}</span>
            </h2>
            {members.map((r) => (
              <ProjectCard
                key={r.project.id}
                row={r}
                density={density}
                actions={actions}
                drag
                menu={
                  <select
                    className="card-status"
                    aria-label={`Status of ${r.project.title}`}
                    value={r.project.status}
                    onChange={(event) => move(r.project, event.target.value)}
                  >
                    <Options rows={prefs.statuses} />
                  </select>
                }
              />
            ))}
            {!members.length && <p className="board-empty">Drop a project here</p>}
          </section>
        );
      })}
    </div>
  );
}

const choices = [
  { id: "status", label: "Set status" },
  { id: "priority", label: "Set priority" },
  { id: "category:add", label: "Add category" },
  { id: "category:remove", label: "Remove category" },
  { id: "tag:add", label: "Add tag" },
  { id: "tag:remove", label: "Remove tag" },
] as const;
type Choice = (typeof choices)[number]["id"];
const said: Record<Outcome["result"], string> = {
  saved: "saved",
  unchanged: "had this already",
  limit: "has 32 of them already, and that's the most it can have",
  conflict: "somebody changed it in the meantime. Reload, then try again",
  failed: "Hub couldn't save it",
};

/**
 * Bulk change for the selected projects. Each project saves on its own with its
 * own revision check, and the result names every project that did not save.
 * Bulk changes never offer a folder move.
 */
export function BulkBar({
  projects,
  apply,
  clear,
}: {
  projects: Project[];
  apply: (patch: Patch) => Promise<Outcome[]>;
  clear: () => void;
}) {
  const prefs = useContext(Config);
  const [choice, setChoice] = useState<Choice>("status");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcomes, setOutcomes] = useState<Outcome[]>();
  const [field, op] = choice.split(":") as ["status" | "priority" | "category" | "tag", string?];
  const rows =
    field === "status"
      ? prefs.statuses
      : field === "priority"
        ? prefs.priorities
        : field === "category"
          ? prefs.categories
          : prefs.tags;
  const missed = outcomes?.filter((o) => o.result !== "saved" && o.result !== "unchanged") ?? [];
  return (
    <section className="bulk" aria-label="Change several projects">
      <strong>{projects.length} selected</strong>
      <select
        aria-label="Change"
        value={choice}
        onChange={(event) => {
          setChoice(event.target.value as Choice);
          setValue("");
        }}
      >
        {choices.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
      <select aria-label="Value" value={value} onChange={(event) => setValue(event.target.value)}>
        <option value="">Choose…</option>
        <Options rows={rows} />
      </select>
      <button
        type="button"
        className="primary"
        disabled={!value || busy || !projects.length}
        onClick={async () => {
          setBusy(true);
          setOutcomes(undefined);
          try {
            const patch: Patch =
              field === "status" || field === "priority"
                ? { field, value }
                : { field, op: op === "remove" ? "remove" : "add", value };
            setOutcomes(await apply(patch));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy
          ? "Saving…"
          : `Change ${projects.length} ${projects.length === 1 ? "project" : "projects"}`}
      </button>
      <button type="button" onClick={clear}>
        Clear selection
      </button>
      <p role="status">{outcomes ? summarize(outcomes) : ""}</p>
      {missed.length > 0 && (
        <ul className="bulk-results" aria-label="Not saved">
          {missed.map((o) => (
            <li key={o.id}>
              {o.title}: {said[o.result]}.
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
