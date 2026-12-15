import { ChevronDown, ChevronRight, Folder, FolderCheck } from "lucide-react";
import { useState } from "react";
import { type Directory, type Discovery, role } from "../../packages/contracts/discovery";
import { confidence } from "../../packages/core/boundaries";

export function Boundaries({
  rows,
  run,
  close,
}: {
  rows: Directory[];
  run: (cmd: Discovery) => void;
  close: () => void;
}) {
  const [query, search] = useState("");
  const [toggled, set] = useState(new Set<string>());
  const [current, select] = useState(rows[0]?.location.id);
  const active = rows.find((c) => c.location.id === current) ?? rows[0];
  if (!active) return null;
  const id = active.location.id;
  const children = new Map<string, Directory[]>();
  const counts = new Map<string, number>();
  for (let i = rows.length - 1; i >= 0; i--) {
    const c = rows[i];
    if (!c?.parent) continue;
    const group = children.get(c.parent) ?? [];
    group.push(c);
    children.set(c.parent, group);
    const count =
      (counts.get(c.location.id) ?? 0) + (c.state === "Contents" && c.signals.length ? 1 : 0);
    counts.set(c.parent, (counts.get(c.parent) ?? 0) + count);
  }
  function draw(c: Directory, flat = false): React.ReactNode {
    const key = c.location.id;
    const group = children.get(key);
    const open = !!group && !flat && toggled.has(key) !== (c.state === "Container");
    const count = counts.get(key) ?? 0;
    const Icon = c.state === "Project" || c.state === "Linked" ? FolderCheck : Folder;
    return (
      <div key={key}>
        <div className="role-node">
          {group && !flat ? (
            <button
              type="button"
              className="expand"
              aria-label={`Show contents of ${c.title}`}
              aria-expanded={open}
              onClick={() => {
                const next = new Set(toggled);
                if (next.has(key)) next.delete(key);
                else next.add(key);
                set(next);
              }}
            >
              {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            className="role-pick"
            title={c.location.path}
            aria-pressed={c === active}
            onClick={() => select(key)}
          >
            <Icon size={17} />
            <span>
              {c.title}
              <small>
                {c.state}
                {c.remembered ? " · Saved" : ""}
                {count > 0 && (c.state === "Project" || c.linked) ? ` · ${count} nested` : ""}
              </small>
            </span>
          </button>
        </div>
        {open && (
          <div className="children">
            {group
              ?.slice()
              .reverse()
              .map((r) => draw(r))}
          </div>
        )}
      </div>
    );
  }
  const matches = rows.filter((r) =>
    r.location.path.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const root = rows[0];
  return (
    <section className="boundaries">
      <div className="row">
        <h3>Folder roles</h3>
        <button type="button" className="primary" onClick={close}>
          Return to assignments
        </button>
      </div>
      <div className="collection">
        <div>
          <input
            aria-label="Find a folder"
            placeholder="Find a folder…"
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <div className="role-tree">
            {query
              ? matches.slice(0, 100).map((c) => draw(c, true))
              : rows.filter((c) => !c.parent).map((c) => draw(c))}
            {query && matches.length > 100 && (
              <small>Showing 100 results. Refine your search.</small>
            )}
            {!matches.length && <p>No folders found.</p>}
          </div>
        </div>
        <div className="role-detail">
          <div className="row">
            <h3>{active.title}</h3>
            <small>{active.remembered ? "Remembered" : active.state}</small>
          </div>
          <small>{active.location.path}</small>
          <p>
            {active.signals.length
              ? `${confidence(active)} confidence · ${active.signals.join(" · ")}`
              : "No project markers detected."}
          </p>
          {active.pruned && (
            <p>Skipped during the scan. Reset this folder and rescan to see its contents.</p>
          )}
          {active.linked && (
            <p>Already linked. Its contents stay grouped unless you choose Container.</p>
          )}
          <label>
            Folder role
            <select
              value={active.role}
              onChange={(e) =>
                run({ action: "boundary", id, role: role.parse(e.target.value), remember: false })
              }
            >
              {role.options.map((r) => (
                <option key={r} disabled={active.linked && r === "Project"}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <dl>
            <dt>Auto</dt>
            <dd>Use file markers and the parent folder’s role.</dd>
            <dt>Project</dt>
            <dd>
              Offer this folder for import. Group its contents until you explicitly promote a child.
            </dd>
            <dt>Container</dt>
            <dd>Look for projects inside this folder. Leave the folder itself out.</dd>
            <dt>Ignore</dt>
            <dd>Exclude the whole branch from the results.</dd>
          </dl>
          <small>
            Changes apply to this review. Remember a choice to use it in future scans and watches.
          </small>
          <div className="actions">
            <button
              type="button"
              disabled={!active.role || active.role === "Auto" || active.remembered}
              onClick={() =>
                run({ action: "boundary", id, role: active.role ?? "Auto", remember: true })
              }
            >
              Remember this decision
            </button>
            <button
              type="button"
              onClick={() => run({ action: "boundary", id, role: "Auto", remember: true })}
            >
              Reset folder
            </button>
            {root && (
              <button
                type="button"
                onClick={() => run({ action: "resetBoundaries", id: root.location.id })}
              >
                Reset entire root
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
