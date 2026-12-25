import { ArrowLeft, ClipboardCheck } from "lucide-react";
import { type ReactNode, useCallback, useContext, useRef, useState } from "react";
import {
  type Candidate,
  type Directory,
  type Discovery,
  discovery,
  type Provider,
  type Report,
} from "../../packages/contracts/discovery";
import { display, labelIds, type Preferences } from "../../packages/contracts/preferences";
import { classify } from "../../packages/core/discovery";
import { demo, discover } from "./catalog";
import { Help } from "./Help";
import { ImportTree, retainedChecks } from "./ImportTree";
import { Labels } from "./Labels";
import { Config, Mark, Options } from "./Settings";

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
const blank = { status: "", priority: "", categories: "", tags: "" };
export function Collection({
  rows,
  watched,
  update,
  items,
  focus,
  review,
  select,
  imported,
  busy,
  message,
  ai,
}: {
  rows: Directory[];
  watched: boolean;
  update: (cmd: Discovery) => Promise<Report | undefined>;
  items: Candidate[];
  focus?: Candidate;
  review: (
    values: Assignment,
    assign: (v: Assignment) => void,
    checked: boolean,
    done: () => void,
  ) => ReactNode;
  select: (item?: Candidate) => void;
  imported: (ids: Set<string>, projects: import("../../packages/contracts").Project[]) => void;
  busy: (v: boolean) => void;
  message: (s: string) => void;
  ai: (run: (provider: Provider, feature?: "tags" | "categories") => Promise<void>) => ReactNode;
}) {
  const p = useContext(Config);
  const [checked, set] = useState(new Set<string>());
  const [reviewing, reviewAll] = useState(false);
  const [undo, history] = useState(0);
  const pane = useRef<HTMLDivElement>(null);
  const [changes, edit] = useState(new Map<string, Assignment>());
  const [bulk, fill] = useState(blank);
  const [page, turn] = useState(0);
  const chosen = items.filter((i) => checked.has(i.location.id));
  const count = `${chosen.length} project${chosen.length === 1 ? "" : "s"}`;
  const shown = focus ? [] : chosen;
  const current = Math.max(0, Math.min(page, Math.ceil(shown.length / 20) - 1));
  function go(n = 0) {
    turn(n);
    pane.current?.scrollTo(0, 0);
  }
  function row(item: Candidate) {
    return (
      changes.get(item.location.id) ?? {
        ...initial(p),
        categories: display(p.categories, classify(item.signals)),
      }
    );
  }
  const pick = useCallback(
    (next: Set<string>) => {
      set(next);
      select(undefined);
      go();
      fill(blank);
      message("");
    },
    [select, message],
  );
  const preview = useCallback(
    (id: string) => {
      message("");
      select(items.find((i) => i.location.id === id));
    },
    [items, message, select],
  );
  const adjust = useCallback(
    async (cmd: Discovery) => {
      const report = await update(cmd);
      if (!report) return false;
      history((n) =>
        cmd.action !== "arrange"
          ? 0
          : cmd.operation === "Undo"
            ? Math.max(n - 1, 0)
            : Math.min(n + 1, 100),
      );
      const next = retainedChecks(report.directories ?? [], checked);
      set(next);
      if (!report.items.some((item) => next.has(item.location.id))) fill(blank);
      return true;
    },
    [update, checked],
  );
  function apply(patch: (i: number) => Partial<Assignment>, targets = chosen) {
    const next = new Map(changes);
    for (const [i, item] of targets.entries())
      next.set(item.location.id, { ...row(item), ...patch(i) });
    edit(next);
  }
  const batch = reviewing
    ? discovery.safeParse({
        action: "batch",
        rows: chosen.map((item) => ({ id: item.location.id, ...metadata(p, row(item)) })),
      })
    : undefined;
  const pending = Object.values(bulk).some((v) => v.trim());
  const excluded = rows.filter((r) => r.state === "Ignored").length;
  return (
    <>
      <div
        className={reviewing ? "collection final-review" : "collection"}
        data-unsaved={
          chosen.length ? "ticked" : items.some((i) => changes.has(i.location.id)) || undefined
        }
      >
        <div hidden={reviewing}>
          <ImportTree
            rows={rows}
            watched={watched}
            picked={checked}
            pick={pick}
            preview={preview}
            adjust={adjust}
            undo={undo}
          />
        </div>
        <div className="assignment-pane" ref={pane}>
          {reviewing && (
            <div className="row">
              <h3>Review import · {count}</h3>
              <small>Checked projects only · No covers in batch imports</small>
            </div>
          )}
          {!reviewing && !focus && !!chosen.length && (
            <>
              <div className="plan-step">
                <b>
                  Apply to {chosen.length} selected{" "}
                  <Help label="About bulk edits">
                    Blank fields keep each project’s values. Review individual assignments below.
                  </Help>
                </b>
                <Attributes bulk values={bulk} change={(patch) => fill({ ...bulk, ...patch })} />
                <div className="row">
                  {pending ? (
                    <button type="button" className="text-link" onClick={() => fill(blank)}>
                      Discard bulk edits
                    </button>
                  ) : (
                    <span />
                  )}
                  <button
                    className="primary"
                    type="button"
                    disabled={!pending}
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
                        result.kind === "error"
                          ? `AI request · ${result.reason}`
                          : "No suggestions.",
                      );
                    busy(false);
                  })
                ) : (
                  <p>For optional AI suggestions select at most 25 projects.</p>
                ))}
            </>
          )}
          {shown.length ? (
            <>
              {!reviewing && <h3>Review assignments</h3>}
              {batch && chosen.length > 0 && !batch.success && (
                <p role="alert">
                  Check labels. Use up to 32 unique values per field, each at most 80 characters.
                </p>
              )}
              {shown.length > 20 && (
                <div className="row">
                  <button
                    className="soft"
                    type="button"
                    disabled={!current}
                    onClick={() => go(current - 1)}
                  >
                    Previous
                  </button>
                  Page {current + 1} of {Math.ceil(shown.length / 20)}
                  <button
                    className="soft"
                    type="button"
                    disabled={(current + 1) * 20 >= shown.length}
                    onClick={() => go(current + 1)}
                  >
                    Next
                  </button>
                </div>
              )}
              {shown.slice(current * 20, current * 20 + 20).map((item) => {
                const values = row(item);
                const controls = (
                  <Attributes values={values} change={(patch) => apply(() => patch, [item])} />
                );
                const exclude = (
                  <button
                    className="text-link"
                    type="button"
                    aria-label={`Exclude ${item.title}`}
                    onClick={() =>
                      void adjust({
                        action: "arrange",
                        operation: "Exclude",
                        ids: [item.location.id],
                      })
                    }
                  >
                    Exclude branch
                  </button>
                );
                return reviewing ? (
                  <article className="summary-line" key={item.location.id}>
                    <details>
                      <summary>
                        <span>
                          <b>{item.title}</b>
                          <small>{item.location.path}</small>
                        </span>
                        <span>
                          <Mark rows={p.statuses} id={values.status} />
                        </span>
                        <span>
                          <Mark rows={p.priorities} id={values.priority} />
                        </span>
                        <span>
                          {values.categories || "Uncategorized"}
                          <small>{values.tags}</small>
                        </span>
                      </summary>
                      {controls}
                    </details>
                    {exclude}
                  </article>
                ) : (
                  <article key={item.location.id}>
                    <div className="row">
                      <b>{item.title}</b>
                      {exclude}
                    </div>
                    <small>{item.location.path}</small>
                    {controls}
                  </article>
                );
              })}
            </>
          ) : reviewing ? (
            <p>No projects checked. Go back to select projects or undo the last exclusion.</p>
          ) : focus ? (
            <>
              <div className="row">
                <label className="gate">
                  <input
                    type="checkbox"
                    checked={checked.has(focus.location.id)}
                    onChange={(e) => {
                      const next = new Set(checked);
                      if (e.target.checked) next.add(focus.location.id);
                      else next.delete(focus.location.id);
                      set(retainedChecks(rows, next));
                    }}
                  />
                  Include this project
                </label>
                <button type="button" className="text-link" onClick={() => select(undefined)}>
                  Back to selection
                </button>
              </div>
              {review(
                changes.get(focus.location.id) ?? initial(p),
                (values) => apply(() => values, [focus]),
                checked.has(focus.location.id),
                () => {
                  const next = new Set(checked);
                  next.delete(focus.location.id);
                  set(retainedChecks(rows, next));
                },
              )}
            </>
          ) : (
            <div className="scan-guide">
              <ClipboardCheck size={24} />
              <h3>
                {checked.size
                  ? "Folders selected"
                  : items.length
                    ? "Ready to organize"
                    : "No remaining matches"}
              </h3>
              {(items.length > 0 || checked.size > 0) && (
                <p>
                  {checked.size
                    ? "Use Bulk actions to classify or exclude folders."
                    : "Check projects to import or click a name to preview."}
                  <Help label="How to select projects">
                    Check a folder to include all its projects. Right-click or use the folder menu
                    to exclude a branch, correct a match or make immediate children projects.
                  </Help>
                </p>
              )}
            </div>
          )}
        </div>
      </div>
      <footer className="scan-summary">
        <div>
          <b>{chosen.length} selected for import</b> · {items.length} detected · {excluded} excluded{" "}
          {excluded === 1 ? "branch" : "branches"}
        </div>
        {reviewing ? (
          <>
            {undo > 0 && (
              <button
                type="button"
                className="text-link"
                onClick={() => void adjust({ action: "arrange", operation: "Undo", ids: [] })}
              >
                Undo correction
              </button>
            )}
            <button
              type="button"
              className="soft"
              onClick={() => {
                reviewAll(false);
                go();
              }}
            >
              <ArrowLeft size={15} /> Back to folders
            </button>
            <button
              type="button"
              className="primary"
              disabled={!batch?.success}
              onClick={async () => {
                if (!batch?.success) return;
                busy(true);
                try {
                  const result = await discover(batch.data);
                  if (result.kind === "batch") {
                    imported(new Set(chosen.map((i) => i.location.id)), result.projects);
                    pick(new Set());
                    reviewAll(false);
                    message(`Imported ${count}. Source files stay in place.`);
                  } else
                    message(
                      result.kind === "error" && result.reason === "cancelled"
                        ? "Cancelled. Nothing changed."
                        : "Could not import. Check assignments and rescan if a folder changed or expired.",
                    );
                } finally {
                  busy(false);
                }
              }}
            >
              Import {count}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={!chosen.length || pending || !!focus}
            title={pending ? "Apply or discard pending bulk edits" : undefined}
            onClick={() => {
              select(undefined);
              reviewAll(true);
              go();
            }}
          >
            Review import
          </button>
        )}
      </footer>
    </>
  );
}
