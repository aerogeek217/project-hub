import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type Definition,
  defaults,
  type Group,
  groups,
  keys,
  type Preferences,
  preferences,
  statuses,
} from "../../packages/contracts/preferences";
import { stages } from "../../packages/contracts/work";
import { configure, references } from "../../packages/core/preferences";
import { demo } from "./catalog";
import { Providers } from "./Providers";
import { WatchSettings } from "./Watches";

const storage = "hub.definitions.v1";
export async function settings(input?: Preferences, projects: Project[] = []) {
  if (!demo) return preferences.parse(await window.portfolio?.preferences(input));
  const body = localStorage.getItem(storage);
  const current = body ? preferences.parse(JSON.parse(body)) : defaults();
  if (!input) return current;
  const next = configure(current, input, projects);
  localStorage.setItem(storage, JSON.stringify(next));
  return next;
}
export const Config = createContext(defaults());
export function Options({ rows }: { rows: Definition[] }) {
  return (
    <>
      {rows.map((row) => (
        <option key={row.id} value={row.id}>
          {row.name}
        </option>
      ))}
    </>
  );
}
export function Suggestions() {
  const prefs = useContext(Config);
  return (
    <>
      {(["tags", "categories"] as const).map((k) => (
        <datalist key={k} id={k}>
          {prefs[k].map((r) => (
            <option key={r.id} value={r.name} />
          ))}
        </datalist>
      ))}
    </>
  );
}
export function Mark({
  rows,
  id,
  prefix = "",
}: {
  rows: Definition[];
  id: string;
  prefix?: string;
}) {
  const row = rows.find((r) => r.id === id);
  return (
    <>
      <i className="dot" style={{ background: row?.color }} />
      {prefix}
      {row?.name ?? id}
    </>
  );
}
export function Settings({
  review,
  projects,
  close,
  saved,
}: {
  review: (id: string) => void;
  projects: Project[];
  close: () => void;
  saved: (p: Preferences) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  const [p, set] = useState(useContext(Config));
  const [panel, panelSet] = useState("definitions");
  const [tab, choose] = useState<Group>("statuses");
  const [message, say] = useState("");
  const [name, type] = useState("");
  const [meaning, map] = useState("");
  const [busy, wait] = useState(false);
  const rows = p[tab];
  const used = useMemo(() => references(projects), [projects]);
  const base = defaults();
  const meanings = tab === "stages" ? stages : tab === "statuses" ? statuses : [];
  const label = tab === "categories" || tab === "tags";
  const field =
    tab === "statuses"
      ? "defaultStatus"
      : tab === "stages"
        ? "defaultStage"
        : tab === "priorities"
          ? "defaultPriority"
          : null;
  function replace(rows: Definition[]) {
    set({ ...p, [tab]: rows });
    say("");
  }
  function move(i: number, by: number) {
    const next = rows.slice();
    const row = next.splice(i, 1)[0];
    if (row) next.splice(i + by, 0, row);
    replace(next);
  }
  return (
    <dialog className="wide work studio settings" ref={ref} aria-label="Settings" onClose={close}>
      <div className="row studio-head">
        <h2>Settings</h2>
        <button type="button" className="soft" aria-label="Close settings" onClick={close}>
          <X size={18} />
        </button>
      </div>
      <div className="plan-split">
        <div className="plan-index">
          {keys.map((key) => (
            <button
              type="button"
              key={key}
              className="ticket"
              aria-pressed={panel === "definitions" && tab === key}
              onClick={() => {
                panelSet("definitions");
                choose(key);
                type("");
                map("");
                say("");
              }}
            >
              {groups[key]}
            </button>
          ))}
          {!demo && (
            <button
              type="button"
              className="ticket"
              aria-pressed={panel === "ai"}
              onClick={() => panelSet("ai")}
            >
              AI providers
            </button>
          )}
          {!demo && (
            <button
              type="button"
              className="ticket"
              aria-pressed={panel === "watch"}
              onClick={() => panelSet("watch")}
            >
              Watched folders
            </button>
          )}
        </div>
        {panel === "ai" ? (
          <Providers />
        ) : panel === "watch" ? (
          <WatchSettings review={review} />
        ) : (
          <div className="reading">
            <div className="row">
              <h3>{groups[tab]}</h3>
              {field && (
                <label>
                  Default
                  <select value={p[field]} onChange={(e) => set({ ...p, [field]: e.target.value })}>
                    <Options
                      rows={rows.filter((r) => tab !== "stages" || r.semantic === "To do")}
                    />
                  </select>
                </label>
              )}
            </div>
            <p>
              Renaming updates display names across the catalog. Built-in and previously used
              definitions are protected.
              {tab === "stages" &&
                " Only To do stages allow open dependencies. Claims move work to Doing. Only the owner can mark it Done."}
            </p>
            {rows.map((r, i) => {
              function change(patch: Partial<Definition>) {
                replace(rows.map((row) => (row === r ? { ...r, ...patch } : row)));
              }
              return (
                <div className="definition" key={r.id}>
                  <input
                    type="color"
                    aria-label={`${r.name} color`}
                    value={r.color}
                    onChange={(e) => change({ color: e.target.value })}
                  />
                  <input
                    aria-label={`Name ${i + 1}`}
                    maxLength={80}
                    value={r.name}
                    onChange={(e) => change({ name: e.target.value })}
                  />
                  <small>{r.semantic}</small>
                  <button
                    type="button"
                    aria-label={`Move up ${r.name}`}
                    disabled={!i}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move down ${r.name}`}
                    disabled={i === rows.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${r.name}`}
                    disabled={
                      used.get(tab)?.has(r.id) ||
                      (!label && base[tab].some((x) => x.id === r.id)) ||
                      !!(field && p[field] === r.id)
                    }
                    onClick={() => replace(rows.filter((x) => x !== r))}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              );
            })}
            <form
              className="definition-add"
              onSubmit={(e) => {
                e.preventDefault();
                const id = label ? name.trim() : crypto.randomUUID();
                if (
                  !name.trim() ||
                  rows.some(
                    (r) => r.id === id || r.name.toLowerCase() === name.trim().toLowerCase(),
                  )
                )
                  return say("Choose a unique name.");
                replace([
                  ...rows,
                  {
                    id,
                    name: name.trim(),
                    color: "#397e82",
                    semantic: tab === "kinds" ? "Issue" : meaning || meanings[0],
                  },
                ]);
                type("");
              }}
            >
              <label>
                New name
                <input
                  value={name}
                  maxLength={80}
                  required
                  onChange={(e) => type(e.target.value)}
                />
              </label>
              {!!meanings.length && (
                <label>
                  Behaves like
                  <select value={meaning || meanings[0]} onChange={(e) => map(e.target.value)}>
                    {meanings.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </label>
              )}
              <button type="submit" className="soft">
                <Plus size={14} /> Add
              </button>
            </form>
          </div>
        )}
      </div>
      {panel === "definitions" && (
        <footer>
          {message && <span role="alert">{message}</span>}
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            className="primary"
            onClick={async () => {
              wait(true);
              try {
                saved(await settings(preferences.parse(p), projects));
                close();
              } catch {
                say(
                  "Could not save. Check duplicate or empty names, defaults and removals. Definitions in history must be kept.",
                );
              } finally {
                wait(false);
              }
            }}
          >
            Save settings
          </button>
        </footer>
      )}
    </dialog>
  );
}
