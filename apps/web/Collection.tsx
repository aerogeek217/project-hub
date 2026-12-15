import { ChevronDown, ChevronRight, Folder } from "lucide-react";
import { type ReactNode, useContext, useMemo, useState } from "react";
import { type Candidate, discovery, type Provider } from "../../packages/contracts/discovery";
import { display, labelIds, type Preferences } from "../../packages/contracts/preferences";
import { confidence } from "../../packages/core/boundaries";
import { classify } from "../../packages/core/discovery";
import { demo, discover } from "./catalog";
import { Labels } from "./Labels";
import { Config, Options } from "./Settings";

export interface Assignment {
  status: string;
  priority: string;
  categories: string;
  tags: string;
}
export function initial(p: Preferences): Assignment {
  return { status: p.defaultStatus, priority: p.defaultPriority, categories: "", tags: "" };
}
export function metadata(p: Preferences, values: Assignment) {
  return {
    ...values,
    categories: labelIds(p.categories, values.categories),
    tags: labelIds(p.tags, values.tags),
  };
}
export function Attributes({
  values,
  change,
  bulk = false,
  single = false,
}: {
  values: Assignment;
  change: (patch: Partial<Assignment>) => void;
  bulk?: boolean;
  single?: boolean;
}) {
  const p = useContext(Config);
  return (
    <div className="attributes">
      <label>
        Status
        <select value={values.status} onChange={(e) => change({ status: e.target.value })}>
          {bulk && <option value="">Keep status</option>}
          <Options rows={p.statuses} />
        </select>
      </label>
      <label>
        Priority
        <select value={values.priority} onChange={(e) => change({ priority: e.target.value })}>
          {bulk && <option value="">Keep priority</option>}
          <Options rows={p.priorities} />
        </select>
      </label>
      <Labels
        label={single ? "Category" : "Categories"}
        rows={p.categories}
        placeholder={bulk ? "Keep categories" : undefined}
        value={values.categories}
        change={(categories) => change({ categories })}
      />
      <Labels
        label="Tags"
        rows={p.tags}
        placeholder={bulk ? "Keep tags" : undefined}
        value={values.tags}
        change={(tags) => change({ tags })}
      />
    </div>
  );
}
interface Branch {
  name: string;
  children: Map<string, Branch>;
  projects: Candidate[];
  ids: string[];
}
function branch(name: string): Branch {
  return { name, children: new Map(), projects: [], ids: [] };
}
export function tree(items: Candidate[]) {
  const root = branch("");
  for (const item of items) {
    let node = root;
    for (const name of item.folders ?? []) {
      if (!node.children.has(name)) node.children.set(name, branch(name));
      const child = node.children.get(name);
      if (!child) throw Error();
      node = child;
      node.ids.push(item.location.id);
    }
    node.projects.push(item);
  }
  // A project can be a container too. Keep its own checkbox distinct from its subtree.
  function nest(parent: Branch) {
    for (const child of parent.children.values()) nest(child);
    parent.projects = parent.projects.filter((item) => {
      const sep = item.location.platform === "win32" ? "\\" : "/";
      const child = parent.children.get(item.location.path.split(sep).at(-1) ?? "");
      if (!child) return true;
      child.projects.unshift(item);
      child.ids.unshift(item.location.id);
      return false;
    });
  }
  nest(root);
  return root;
}
const blank = { status: "", priority: "", categories: "", tags: "" };
export function Collection({
  items,
  focus,
  review,
  select,
  imported,
  busy,
  message,
  ai,
}: {
  items: Candidate[];
  focus?: Candidate;
  review: (values: Assignment, assign: (v: Assignment) => void) => ReactNode;
  select: (item?: Candidate) => void;
  imported: (ids: Set<string>, projects: import("../../packages/contracts").Project[]) => void;
  busy: (v: boolean) => void;
  message: (s: string) => void;
  ai: (run: (provider: Provider, feature?: "tags" | "categories") => Promise<void>) => ReactNode;
}) {
  const p = useContext(Config);
  const root = useMemo(() => tree(items), [items]);
  const [checked, set] = useState(new Set<string>());
  const ids = new Set(items.filter((c) => checked.has(c.location.id)).map((c) => c.location.id));
  const [changes, edit] = useState(new Map<string, Assignment>());
  const [bulk, fill] = useState(blank);
  const [page, turn] = useState(0);
  const [collapsed, fold] = useState(new Set<Branch>());
  const chosen = items.filter((item) => ids.has(item.location.id));
  function row(item: Candidate) {
    return (
      changes.get(item.location.id) ?? {
        ...initial(p),
        categories: display(p.categories, classify(item.signals)),
      }
    );
  }
  function pick(next: Set<string>) {
    set(next);
    select(undefined);
    turn(0);
    fill(blank);
    message("");
  }
  function toggle(group: string[], checked: boolean) {
    const next = new Set(ids);
    for (const id of group)
      if (checked) next.add(id);
      else next.delete(id);
    pick(next);
  }
  function apply(patch: (i: number) => Partial<Assignment>, targets = chosen) {
    const next = new Map(changes);
    for (const [i, item] of targets.entries())
      next.set(item.location.id, { ...row(item), ...patch(i) });
    edit(next);
  }
  function draw(node: Branch): ReactNode {
    return (
      <>
        {Array.from(node.children.values()).map((child) => {
          const count = child.ids.filter((id) => ids.has(id)).length;
          const open = !collapsed.has(child);
          return (
            <div key={child.name}>
              <div className="folder">
                <input
                  type="checkbox"
                  aria-label={`Select folder ${child.name}`}
                  ref={(el) => {
                    if (el) el.indeterminate = count > 0 && count < child.ids.length;
                  }}
                  checked={count === child.ids.length}
                  onChange={(e) => toggle(child.ids, e.target.checked)}
                />
                <button
                  className="tree-toggle"
                  type="button"
                  aria-expanded={open}
                  onClick={() => {
                    const next = new Set(collapsed);
                    if (open) next.add(child);
                    else next.delete(child);
                    fold(next);
                  }}
                >
                  {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  <Folder size={15} />
                  <b>{child.name}</b>
                  <small>
                    {count}/{child.ids.length}
                  </small>
                </button>
                <button
                  type="button"
                  className="text-link"
                  aria-label={`Only ${child.name}`}
                  onClick={() => pick(new Set(child.ids))}
                >
                  Only
                </button>
              </div>
              {open && <div className="children">{draw(child)}</div>}
            </div>
          );
        })}
        {node.projects.map((item) => (
          <div key={item.location.id} className="leaf">
            <input
              type="checkbox"
              aria-label={`Select ${item.title}`}
              checked={ids.has(item.location.id)}
              onChange={(e) => toggle([item.location.id], e.target.checked)}
            />
            <button
              type="button"
              className="ticket"
              aria-pressed={item === focus}
              onClick={() => {
                pick(new Set());
                select(item);
              }}
            >
              <b>{item.title}</b>
              <small>
                {item.signals.length
                  ? `${confidence(item)} · ${item.signals.join(" · ")}`
                  : "Marked as project"}
              </small>
            </button>
          </div>
        ))}
      </>
    );
  }
  const batch = discovery.safeParse({
    action: "batch",
    rows: chosen.map((item) => ({ id: item.location.id, ...metadata(p, row(item)) })),
  });
  return (
    <>
      {!!items.length && (
        <div className="actions">
          <button
            type="button"
            onClick={() =>
              pick(new Set(ids.size ? [] : items.slice(0, 25).map((i) => i.location.id)))
            }
          >
            {ids.size ? "Clear selection" : "Select up to 25"}
          </button>
          <button type="button" onClick={() => pick(new Set(items.map((i) => i.location.id)))}>
            Select all {items.length}
          </button>
          {!!chosen.length && (
            <button
              type="button"
              disabled={!batch.success}
              onClick={async () => {
                if (!batch.success) return;
                busy(true);
                const result = await discover(batch.data);
                if (result.kind === "batch") {
                  imported(ids, result.projects);
                  pick(new Set());
                  message(
                    `Imported ${result.projects.length} projects. Source files stay in place.`,
                  );
                } else
                  message(
                    result.kind === "error" && result.reason === "cancelled"
                      ? "Cancelled. Nothing changed."
                      : "Could not import. Check assignments and rescan if a folder changed or expired.",
                  );
                busy(false);
              }}
            >
              Import {chosen.length} without covers
            </button>
          )}
        </div>
      )}
      <div className="collection">
        <div className="folder-tree">{draw(root)}</div>
        {chosen.length ? (
          <div>
            <div className="plan-step">
              <b>Apply to {chosen.length} selected</b>
              <Attributes bulk values={bulk} change={(patch) => fill({ ...bulk, ...patch })} />
              <div className="row">
                <small>Blank fields keep each project’s values.</small>
                <button
                  className="primary"
                  type="button"
                  disabled={!Object.values(bulk).some((v) => v.trim())}
                  onClick={() => {
                    const patch = Object.fromEntries(
                      Object.entries(bulk).filter(([, v]) => v.trim()),
                    );
                    apply(() => patch);
                    fill(blank);
                  }}
                >
                  Apply to selection
                </button>
              </div>
            </div>
            {!demo &&
              (chosen.length <= 25 ? (
                ai(async (provider, feature) => {
                  busy(true);
                  const result = await discover({
                    action: "group",
                    feature,
                    provider,
                    ids: chosen.map((i) => i.location.id),
                  });
                  if (result.kind === "tags") {
                    apply((i) => {
                      const item = chosen[i];
                      const tags = item ? row(item).tags : "";
                      const value = display(p.tags, result.tags[i] ?? "");
                      return {
                        tags: tags
                          .split(",")
                          .some((t) => t.trim().toLowerCase() === value.toLowerCase())
                          ? tags
                          : [tags, value].filter(Boolean).join(", "),
                      };
                    });
                    message("Review suggested tags before importing.");
                  } else if (result.kind === "group") {
                    apply((i) => ({
                      categories: display(p.categories, result.categories[i] ?? ""),
                    }));
                    message("Review AI suggestions before importing.");
                  } else
                    message(
                      result.kind === "error" ? `AI request · ${result.reason}` : "No suggestions.",
                    );
                  busy(false);
                })
              ) : (
                <p>For optional AI suggestions select at most 25 projects.</p>
              ))}
            <h3>Review assignments</h3>
            <p>
              Categories start from local markers. Use Only to narrow the selection and keep earlier
              edits.
            </p>
            {!batch.success && (
              <p role="alert">
                Check labels. Use up to 32 unique values, each at most 80 characters.
              </p>
            )}
            {chosen.length > 20 && (
              <div className="row">
                <button
                  className="soft"
                  type="button"
                  disabled={!page}
                  onClick={() => turn(page - 1)}
                >
                  Previous
                </button>
                Page {page + 1} of {Math.ceil(chosen.length / 20)}
                <button
                  className="soft"
                  type="button"
                  disabled={(page + 1) * 20 >= chosen.length}
                  onClick={() => turn(page + 1)}
                >
                  Next
                </button>
              </div>
            )}
            {chosen.slice(page * 20, page * 20 + 20).map((item) => (
              <article key={item.location.id}>
                <b>{item.title}</b>
                <small>{item.location.path}</small>
                <Attributes values={row(item)} change={(patch) => apply(() => patch, [item])} />
              </article>
            ))}
          </div>
        ) : (
          review((focus && changes.get(focus.location.id)) ?? initial(p), (values) => {
            if (focus) apply(() => values, [focus]);
          })
        )}
      </div>
    </>
  );
}
