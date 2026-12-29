import { ArrowDown, ArrowUp, Lock, Plus, Trash2, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type Definition,
  type Group,
  groups,
  keys,
  leftAlone,
  type Preferences,
} from "../../packages/contracts/preferences";
import type { RemovedUses } from "../../packages/contracts/projects";
import { stages } from "../../packages/contracts/work";
import { clash, roleOf, worksLike } from "../../packages/core/listNames";
import { namesOf } from "../../packages/core/names";
import { references } from "../../packages/core/preferences";
import { stillUsed } from "../../packages/core/removedUses";
import { typeName } from "../../packages/core/typeName";
import { Help } from "./Help";
import { Options } from "./Settings";

type Stage = (typeof stages)[number];
const renaming =
  "Hub needs the ones with a lock. You can rename them, and they'll go on working the same.";
/** What a list needs said above it, and what one entry of it is called. */
const about: Record<Group, { one: string; hint?: string }> = {
  statuses: { one: "status" },
  priorities: { one: "priority", hint: "The highest comes first, for agents too." },
  categories: { one: "category" },
  tags: { one: "tag" },
  kinds: { one: "type", hint: renaming },
  stages: { one: "status", hint: renaming },
  lanes: { one: "column", hint: renaming },
};
/** What a new project or issue gets, for the lists that have one of these. */
const starts = {
  statuses: { field: "defaultStatus", says: "New projects start as" },
  priorities: { field: "defaultPriority", says: "New projects start with" },
  stages: { field: "defaultStage", says: "New issues start as" },
} as const;
const startOf = (group: Group) =>
  group === "statuses" || group === "priorities" || group === "stages" ? starts[group] : undefined;

/**
 * The lists that projects and issues are sorted by, each under its own tab. What is typed for a new
 * entry stays with its list, also while another one shows. The dialog saves them (SettingsDialog.tsx).
 */
export function ListSettings({
  original,
  p,
  set,
  projects,
  away,
  tab,
  choose,
  say,
}: {
  /** As they were when Settings opened, which the changes start from. */
  original: Preferences;
  p: Preferences;
  set: (next: Preferences) => void;
  projects: Project[];
  /** What removed projects still use, which only Hub knows (B145). */
  away: RemovedUses[];
  tab: Group;
  choose: (tab: Group) => void;
  say: (message: string) => void;
}) {
  const id = useId();
  const used = useMemo(() => references(projects), [projects]);
  return (
    <>
      <Tabs id={id} tab={tab} choose={choose} />
      {keys.map((group) => (
        <div
          key={group}
          role="tabpanel"
          id={`${id}-${group}`}
          aria-labelledby={`${id}-${group}-tab`}
          hidden={tab !== group}
        >
          <List {...{ group, original, p, set, used, away, say }} />
        </div>
      ))}
    </>
  );
}

/** One tab is in the order of the Tab key, and the arrow keys go to the others. */
function Tabs({ id, tab, choose }: { id: string; tab: Group; choose: (tab: Group) => void }) {
  const row = useRef<HTMLDivElement>(null);
  function move(e: KeyboardEvent) {
    const at = keys.indexOf(tab);
    const to =
      e.key === "ArrowRight"
        ? (at + 1) % keys.length
        : e.key === "ArrowLeft"
          ? (at + keys.length - 1) % keys.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? keys.length - 1
              : undefined;
    const next = to === undefined ? undefined : keys[to];
    if (!next || to === undefined) return;
    e.preventDefault();
    choose(next);
    row.current?.querySelectorAll("button")[to]?.focus();
  }
  return (
    <div className="setting-tabs" role="tablist" aria-label="Lists" ref={row} onKeyDown={move}>
      {keys.map((group) => (
        <button
          type="button"
          role="tab"
          key={group}
          id={`${id}-${group}-tab`}
          aria-controls={`${id}-${group}`}
          aria-selected={tab === group}
          tabIndex={tab === group ? 0 : -1}
          onClick={() => choose(group)}
        >
          {groups[group]}
        </button>
      ))}
    </div>
  );
}

function List({
  group,
  original,
  p,
  set,
  used,
  away,
  say,
}: {
  group: Group;
  original: Preferences;
  p: Preferences;
  set: (next: Preferences) => void;
  used: ReturnType<typeof references>;
  away: RemovedUses[];
  say: (message: string) => void;
}) {
  const [removing, remove] = useState("");
  const rows = p[group];
  /** As they are typed so far. */
  const names = namesOf(p);
  const flexible = group === "statuses" || group === "priorities";
  const start = startOf(group);
  const field = start?.field;
  const { hint } = about[group];
  function replace(rows: Definition[]) {
    set({ ...p, [group]: rows });
    say("");
  }
  function retire(row: Definition, replacement: string) {
    if (!flexible) return;
    const prior = original[group].find((r) => r.id === row.id);
    const retired = p.retired.map((r) =>
      r.group === group && r.replacement === row.id && !original.retired.includes(r)
        ? { ...r, replacement }
        : r,
    );
    if (prior) retired.push({ group, id: row.id, name: prior.name, replacement });
    const next = { ...p, retired, [group]: rows.filter((r) => r.id !== row.id) };
    if (field && p[field] === row.id) next[field] = replacement;
    set(next);
    remove("");
  }
  /** Takes one off the list, unless a project uses it that the owner took out of Hub. */
  function takeOff(row: Definition) {
    const next = { ...p, [group]: rows.filter((x) => x !== row) };
    const why = stillUsed(p, next, away);
    if (why) return say(why);
    replace(next[group]);
  }
  function move(i: number, by: number) {
    const next = rows.slice();
    const row = next.splice(i, 1)[0];
    if (row) next.splice(i + by, 0, row);
    replace(next);
  }
  return (
    <>
      {hint && (
        <p className="list-hint">
          {hint}
          {group === "stages" && (
            <Help label="About this list">
              {`An agent can start on an issue once everything that blocks it is in ${names.Done}. That moves the issue to ${names.Doing}. Finished work goes to ${names.Review}, and to ${names.Done} once it's approved. If you let one, an agent can approve it too.`}
            </Help>
          )}
        </p>
      )}
      <div className={`list-rows ${group}`}>
        {group === "statuses" && (
          <div className="list-row list-head" aria-hidden="true">
            <span className="list-name">Name</span>
            <span>Counts as completed</span>
            <span>Agents leave these alone</span>
          </div>
        )}
        {rows.map((r, i) => {
          // The type that Hub calls a task says so here too, until the owner types another name.
          const name = original.kinds.includes(r) ? typeName(p.kinds, r) : r.name;
          const says = clash(group, r) ?? roleOf(group, r.id) ?? worksLike(group, r, p);
          const inUse = used.get(group)?.has(r.id) || !!(field && p[field] === r.id);
          function change(patch: Partial<Definition>) {
            replace(rows.map((row) => (row === r ? { ...r, ...patch } : row)));
          }
          return (
            <div className="list-row" key={r.id}>
              <input
                type="color"
                aria-label={`${name} color`}
                value={r.color}
                onChange={(e) => change({ color: e.target.value })}
              />
              <input
                className="list-name"
                aria-label={`Name ${i + 1}`}
                maxLength={80}
                value={name}
                onChange={(e) => change({ name: e.target.value })}
              />
              {group === "statuses" && (
                <>
                  <label className="list-tick">
                    <input
                      type="checkbox"
                      aria-label={`${name} counts as completed`}
                      checked={!!r.completed}
                      onChange={(e) => change({ completed: e.target.checked })}
                    />
                    <span>Counts as completed</span>
                  </label>
                  <label className="list-tick">
                    <input
                      type="checkbox"
                      aria-label={`Agents leave projects that are ${name} alone`}
                      checked={leftAlone(r)}
                      disabled={!!r.completed}
                      onChange={(e) => change({ resting: e.target.checked })}
                    />
                    <span>Agents leave these alone</span>
                  </label>
                </>
              )}
              <span className="list-acts">
                <button
                  type="button"
                  aria-label={`Move up ${name}`}
                  disabled={!i}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={16} />
                </button>
                <button
                  type="button"
                  aria-label={`Move down ${name}`}
                  disabled={i === rows.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={16} />
                </button>
                {roleOf(group, r.id) ? (
                  <span className="needed" title="Required by Hub">
                    <Lock size={16} role="img" aria-label={`${name}, required by Hub`} />
                  </span>
                ) : (
                  <button
                    type="button"
                    aria-label={`Remove ${name}`}
                    disabled={flexible ? rows.length === 1 : inUse}
                    title={!flexible && inUse ? "It's in use, so it can't be removed" : undefined}
                    onClick={() => (flexible ? remove(r.id) : takeOff(r))}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </span>
              {group !== "statuses" && says && <p className="list-says">{says}</p>}
              {flexible && removing === r.id && (
                <div className="remap">
                  <p>
                    Choose what takes the place of {r.name} wherever it's used now. The history
                    keeps the old name, and nothing changes until you save.
                  </p>
                  <label>
                    Replace {r.name} with
                    <select
                      value=""
                      onChange={(e) => {
                        if (e.target.value) retire(r, e.target.value);
                      }}
                    >
                      <option value="">Choose one…</option>
                      <Options rows={rows.filter((x) => x !== r)} />
                    </select>
                  </label>
                  <button className="soft" type="button" onClick={() => remove("")}>
                    Keep {r.name}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <Add {...{ group, names, rows, say }} add={(row) => replace([...rows, row])} />
      {start && (
        <label className="list-start">
          {start.says}
          <select
            value={p[start.field]}
            onChange={(e) => set({ ...p, [start.field]: e.target.value })}
          >
            <Options rows={rows.filter((r) => group !== "stages" || r.semantic === "To do")} />
          </select>
        </label>
      )}
    </>
  );
}

/** A new entry, whose field opens under the list. What is typed there counts as not saved. */
function Add({
  group,
  names,
  rows,
  add,
  say,
}: {
  group: Group;
  names: ReturnType<typeof namesOf>;
  rows: Definition[];
  add: (row: Definition) => void;
  say: (message: string) => void;
}) {
  const [open, show] = useState(false);
  const [name, type] = useState("");
  const [meaning, map] = useState<Stage>(stages[0]);
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const was = useRef(false);
  useEffect(() => {
    // The focus goes with what was pressed, and never here by itself.
    if (open) field.current?.focus();
    else if (was.current) button.current?.focus();
    was.current = open;
  }, [open]);
  const { one } = about[group];
  function close() {
    type("");
    map(stages[0]);
    say("");
    show(false);
  }
  if (!open)
    return (
      <button type="button" className="text-link list-add" ref={button} onClick={() => show(true)}>
        <Plus size={16} />
        Add {one}
      </button>
    );
  return (
    <form
      className="list-new"
      data-unsaved={name.trim() ? "" : undefined}
      onSubmit={(e) => {
        e.preventDefault();
        const said = name.trim();
        const id = group === "categories" || group === "tags" ? said : crypto.randomUUID();
        if (!said || rows.some((r) => r.id === id || r.name.toLowerCase() === said.toLowerCase()))
          return say("Choose a name that isn't in the list yet.");
        const semantic = group === "kinds" ? "Issue" : group === "stages" ? meaning : undefined;
        const row: Definition = { id, name: said, color: "#397e82", semantic };
        const why = clash(group, row);
        if (why) return say(why);
        close();
        add(row);
      }}
    >
      <label>
        New name
        <input
          ref={field}
          value={name}
          maxLength={80}
          required
          onChange={(e) => type(e.target.value)}
        />
      </label>
      {group === "stages" && (
        <label>
          Works like
          <select value={meaning} onChange={(e) => map(e.target.value as Stage)}>
            {stages.map((m) => (
              <option key={m} value={m}>
                {names[m]}
              </option>
            ))}
          </select>
        </label>
      )}
      <button type="submit" className="soft">
        Add
      </button>
      <button type="button" aria-label={`Don't add a ${one}`} onClick={close}>
        <X size={16} />
      </button>
    </form>
  );
}
