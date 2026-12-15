import {
  Box,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Folder,
  FolderOpen,
  Search,
  Undo2,
} from "lucide-react";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Correction, Directory, Discovery } from "../../packages/contracts/discovery";
import { confidence } from "../../packages/core/boundaries";

interface Branch {
  row: Directory;
  id: string;
  children: Branch[];
  projects: string[];
}
function index(rows: Directory[]) {
  const nodes = new Map<string, Branch>();
  const roots: Branch[] = [];
  for (const row of rows) {
    const id = row.location.id;
    const node: Branch = { row, id, children: [], projects: row.state === "Project" ? [id] : [] };
    nodes.set(id, node);
    const parent = row.parent && nodes.get(row.parent);
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  for (const node of Array.from(nodes.values()).reverse()) {
    for (const child of node.children) node.projects.push(...child.projects);
  }
  return { nodes, roots };
}

// Keep independent project matches reachable, even below an already linked project.
function unlinked(rows: Directory[]) {
  const hidden = new Map<string, string | undefined>();
  const visible: Directory[] = [];
  for (const row of rows) {
    const inside = !!row.parent && hidden.has(row.parent);
    const parent = inside && row.parent ? hidden.get(row.parent) : row.parent;
    if (row.linked || (inside && row.state === "Contents")) {
      hidden.set(row.location.id, parent);
    } else visible.push(inside ? { ...row, parent } : row);
  }
  return visible;
}
function selectable(row: Directory) {
  return !row.linked && row.state !== "Ignored" && row.state !== "Limited";
}

export function retainedChecks(rows: Directory[], picked: Set<string>) {
  const next = new Set<string>();
  if (!picked.size) return next;
  for (const { id, row, projects } of index(rows).nodes.values()) {
    if (!picked.has(id) || !selectable(row)) continue;
    // A newly promoted child can make a previously selected group partial.
    // Keep the checked descendants, but never target that entire group in bulk.
    if (row.state === "Container" && projects.some((p) => !picked.has(p))) continue;
    next.add(id);
  }
  return next;
}

interface Props {
  rows: Directory[];
  picked: Set<string>;
  pick: (next: Set<string>) => void;
  preview: (id: string) => void;
  adjust: (cmd: Discovery) => Promise<boolean>;
  watched: boolean;
  undo: number;
}
interface Menu {
  nodes: Branch[];
  x: number;
  y: number;
}
const actions: [Correction, string, string][] = [
  ["Project", "Make project", "Make selected folders projects"],
  ["Container", "Make folder", "Make selected projects folders"],
  ["Children", "Make immediate children projects", "Make immediate children projects"],
  ["Contents", "Treat descendants as project contents", "Treat descendants as project contents"],
  ["Exclude", "Exclude branch", "Exclude selected branches"],
];
export const ImportTree = memo(function ImportTree({
  rows,
  picked,
  pick,
  preview,
  adjust,
  watched,
  undo,
}: Props) {
  const [showLinked, reveal] = useState(false);
  const linked = rows.filter((r) => r.linked).length;
  const { nodes, roots } = useMemo(
    () => index(showLinked ? rows : unlinked(rows)),
    [rows, showLinked],
  );
  const [filter, search] = useState("");
  const [depth, expand] = useState(-1);
  const [opened, setOpen] = useState(new Map<string, boolean>());
  const [showExcluded, show] = useState(false);
  const [menu, openMenu] = useState<Menu>();
  const popup = useRef<HTMLDivElement>(null);
  const excluded = rows.filter((r) => r.state === "Ignored").length;
  const query = filter.trim().toLowerCase();
  const selected = Array.from(nodes.values()).filter(({ id, row }) => {
    if (!picked.has(id)) return false;
    let parent = row.parent;
    while (parent) {
      const node = nodes.get(parent);
      if (picked.has(parent) && node?.row.state === "Container") return false;
      parent = node?.row.parent;
    }
    return true;
  });
  useLayoutEffect(() => {
    const el = popup.current;
    if (!menu || !el) return;
    el.showPopover();
    el.style.left = `${Math.max(6, Math.min(menu.x, innerWidth - el.offsetWidth - 10))}px`;
    el.style.top = `${Math.max(6, Math.min(menu.y, innerHeight - el.offsetHeight - 10))}px`;
    el.querySelector("button")?.focus({ preventScroll: true });
    return () => el.hidePopover();
  }, [menu]);
  function launch(targets: Branch[], anchor: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    openMenu({ nodes: targets, x: rect.left, y: rect.bottom + 4 });
  }
  function change(operation: Correction, targets: Branch[]) {
    openMenu(undefined);
    void adjust({ action: "arrange", operation, ids: targets.map((n) => n.id) });
  }
  function toggle(node: Branch, value: boolean) {
    const next = new Set(picked);
    const { id, row, projects } = node;
    if (value) {
      next.add(id);
      if (row.state === "Container") for (const p of projects) next.add(p);
    } else {
      next.delete(id);
      function clear(branch: Branch) {
        next.delete(branch.id);
        for (const child of branch.children) clear(child);
      }
      if (row.state === "Container") clear(node);
      let parent = row.parent;
      while (parent) {
        const folder = nodes.get(parent);
        if (folder?.row.state === "Container") next.delete(parent);
        parent = folder?.row.parent;
      }
    }
    pick(next);
  }
  function draw(node: Branch, level: number): React.ReactNode {
    const { id, row, children, projects } = node;
    const folder = row.state === "Container";
    const project = row.state === "Project";
    const ignored = row.state === "Ignored";
    if (ignored && !showExcluded) return null;
    const total = projects.length;
    const count = projects.filter((p) => picked.has(p)).length;
    const group = folder && total > 0;
    const checked = group ? count === total : picked.has(id);
    const mixed = group && count > 0 && count < total;
    const open = opened.get(id) ?? (depth < 0 ? folder : level < depth);
    const Icon = project ? Box : open && children.length ? FolderOpen : Folder;
    const detail = ignored
      ? "Excluded"
      : project
        ? "Project"
        : folder
          ? total
            ? `${total} project${total === 1 ? "" : "s"}`
            : "Folder"
          : row.state;
    const title =
      row.location.path +
      (row.signals.length ? ` · ${confidence(row)} confidence · ${row.signals.join(", ")}` : "");
    function flip() {
      setOpen(new Map(opened).set(id, !open));
    }
    return (
      <div key={id}>
        <fieldset
          className="scan-line"
          data-checked={checked || mixed}
          data-state={row.state}
          title={title}
          style={{ paddingLeft: 6 + level * 15 }}
          onContextMenu={(e) => {
            e.preventDefault();
            openMenu({ nodes: [node], x: e.clientX, y: e.clientY });
          }}
        >
          {children.length && !query ? (
            <button
              type="button"
              className="scan-expander"
              aria-label={`Expand ${row.title}`}
              aria-expanded={open}
              onClick={flip}
            >
              {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>
          ) : (
            <span />
          )}
          {!selectable(row) ? (
            <span />
          ) : (
            <input
              type="checkbox"
              aria-label={`Select ${folder ? "folder " : ""}${row.title}`}
              checked={checked}
              ref={(el) => {
                if (el) el.indeterminate = mixed;
              }}
              onChange={(e) => toggle(node, e.target.checked)}
            />
          )}
          <button
            type="button"
            className="scan-name"
            onClick={(e) => {
              if (project) preview(id);
              else if (children.length && !query) flip();
              else launch([node], e.currentTarget);
            }}
          >
            <Icon size={16} aria-hidden />
            <span>
              {row.title}
              {query && <small>{row.location.path}</small>}
            </span>
          </button>
          <small>
            {detail}
            {row.pruned ? " · Rescan" : ""}
            {row.remembered ? " · Saved" : ""}
          </small>
          <button
            type="button"
            className="scan-more"
            aria-label={`Actions for ${row.title}`}
            onClick={(e) => launch([node], e.currentTarget)}
          >
            <Ellipsis size={17} />
          </button>
        </fieldset>
        {!query && open && children.map((child) => draw(child, level + 1))}
      </div>
    );
  }
  const visible = query
    ? Array.from(nodes.values()).filter(
        (n) =>
          (showExcluded || n.row.state !== "Ignored") &&
          n.row.location.path.toLowerCase().includes(query),
      )
    : roots;
  const first = menu?.nodes[0];
  const one = menu?.nodes.length === 1;
  const single = one ? first?.row : undefined;
  return (
    <section className="scan-tree" aria-label="Folders">
      <div className="scan-tools">
        <div className="scan-find">
          <Search size={15} />
          <input
            type="search"
            aria-label="Search folders"
            placeholder="Search folders…"
            value={filter}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        <select
          aria-label="Expand to depth"
          value={depth}
          onChange={(e) => {
            expand(Number(e.target.value));
            setOpen(new Map());
            search("");
          }}
        >
          <option value={-1}>To projects</option>
          <option value={0}>Collapse all</option>
          {Array.from({ length: 10 }, (_, i) => (
            <option value={i + 1} key={i + 1}>
              Depth {i + 1}
            </option>
          ))}
        </select>
      </div>
      <div className="scan-buttons">
        <button
          type="button"
          onClick={() => {
            const next = new Set(picked);
            for (const r of rows)
              if (
                r.state === "Project" &&
                (!query || r.location.path.toLowerCase().includes(query))
              )
                next.add(r.location.id);
            pick(next);
          }}
        >
          {query ? "Select matches" : "Select all"}
        </button>
        <button type="button" disabled={!picked.size} onClick={() => pick(new Set())}>
          Clear selection
        </button>
        <button
          type="button"
          aria-label="Bulk actions"
          disabled={!selected.length}
          onClick={(e) => launch(selected, e.currentTarget)}
        >
          Bulk actions
          <ChevronDown size={14} />
        </button>
        <button type="button" disabled={!undo} onClick={() => change("Undo", [])}>
          <Undo2 size={14} /> Undo
        </button>
      </div>
      <div className="scan-scroll">
        {visible.map((n) => draw(n, 0))}
        {!visible.length && <p>No matching folders.</p>}
      </div>
      <div className="scan-base">
        <label className="gate">
          <input
            type="checkbox"
            checked={showExcluded}
            onChange={(e) => {
              show(e.target.checked);
              if (e.target.checked) {
                const next = new Map(opened);
                for (const row of rows)
                  if (row.state === "Ignored") {
                    let parent = row.parent;
                    while (parent) {
                      next.set(parent, true);
                      parent = nodes.get(parent)?.row.parent;
                    }
                  }
                setOpen(next);
                search("");
              }
            }}
          />
          Show excluded ({excluded})
        </label>
        {linked > 0 && (
          <label className="gate">
            <input
              type="checkbox"
              checked={showLinked}
              onChange={(e) => {
                reveal(e.target.checked);
                if (e.target.checked) {
                  const next = new Map(opened);
                  const all = index(rows);
                  for (const r of rows)
                    if (r.linked) {
                      let parent = r.parent;
                      while (parent) {
                        next.set(parent, true);
                        parent = all.nodes.get(parent)?.row.parent;
                      }
                    }
                  setOpen(next);
                }
              }}
            />{" "}
            Show linked ({linked})
          </label>
        )}
        {watched && rows[0] && (
          <button
            className="text-link"
            type="button"
            onClick={() => {
              if (rows[0]) void adjust({ action: "resetBoundaries", id: rows[0].location.id });
            }}
          >
            Reset watch rules
          </button>
        )}
      </div>
      <div
        className="scan-menu"
        ref={popup}
        popover="auto"
        onToggle={(e) => {
          if (e.newState === "closed" && !popup.current?.matches(":popover-open"))
            openMenu(undefined);
        }}
      >
        {menu && first && (
          <>
            <strong>{single?.title ?? `${menu.nodes.length} selected branches`}</strong>
            {single?.state === "Ignored" ? (
              <button type="button" onClick={() => change("Restore", menu.nodes)}>
                Restore branch
              </button>
            ) : (
              actions.map(([op, label, multi]) => {
                if (
                  (op === "Project" && (single?.linked || single?.state === "Project")) ||
                  (op === "Container" && single?.state === "Container") ||
                  ((op === "Contents" || op === "Children") &&
                    !menu.nodes.some((n) => n.children.length))
                )
                  return null;
                return (
                  <button key={op} type="button" onClick={() => change(op, menu.nodes)}>
                    {one ? label : multi}
                  </button>
                );
              })
            )}
            {watched && single && (
              <>
                {single.role && single.role !== "Auto" && !single.remembered && (
                  <button
                    type="button"
                    onClick={() => {
                      openMenu(undefined);
                      void adjust({
                        action: "boundary",
                        id: first.id,
                        role: single.role ?? "Auto",
                        remember: true,
                      });
                    }}
                  >
                    Save for watch
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    openMenu(undefined);
                    void adjust({ action: "boundary", id: first.id, role: "Auto", remember: true });
                  }}
                >
                  Reset watch rule
                </button>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
});
