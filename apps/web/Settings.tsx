import { ArrowDown, ArrowUp, Lock, Plus, Trash2, X } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Differing, Project } from "../../packages/contracts";
import {
  type Definition,
  defaults,
  display,
  type Group,
  groups,
  keys,
  leftAlone,
  type Preferences,
  preferences,
} from "../../packages/contracts/preferences";
import type { RemovedUses } from "../../packages/contracts/projects";
import { type Item, type ReviewSetting, stages } from "../../packages/contracts/work";
import { saveDefault } from "../../packages/core/levelPage";
import { sameSetting } from "../../packages/core/levels";
import { clash, newClash, roleOf, worksLike } from "../../packages/core/listNames";
import { namesOf } from "../../packages/core/names";
import { references } from "../../packages/core/preferences";
import { stillUsed } from "../../packages/core/removedUses";
import { closedSaid } from "../../packages/core/syncing";
import { typeName } from "../../packages/core/typeName";
import { ContextSettings } from "./ContextFolder";
import {
  askProjects,
  checkStates,
  demo,
  demoSettings,
  load,
  publishingReady,
  wholeProjects,
} from "./catalog";
import { Help } from "./Help";
import { LevelSettings, unsavedLevels } from "./Levels";
import { LinkSettings } from "./LinkSettings";
import { DamagedHistory, LostDetails, useRebuild } from "./MayBeOld";
import { PlaceSettings } from "./Moves";
import { Providers } from "./Providers";
import { PublishingSettings } from "./Publishing";
import { ServerSettings } from "./ServerSettings";
import { SureDialog } from "./SureDialog";
import { holdsUnsaved, showDialog } from "./showDialog";
import type { Server } from "./useServer";
import { WatchSettings } from "./Watches";

const renaming =
  "Hub needs the ones with a lock. You can rename them, and they'll go on working the same.";
/** What each list is for, in a sentence above it. */
const hints: Record<Group, string> = {
  statuses: "The checkboxes decide what Hub does with these projects. The names are up to you.",
  priorities: "The highest comes first, for agents too.",
  categories: "Use these to group your projects the way you like.",
  tags: "Use these to group your projects the way you like.",
  kinds: renaming,
  stages: renaming,
  lanes: renaming,
};

export async function settings(input?: Preferences) {
  return demo ? demoSettings(input) : preferences.parse(await window.portfolio?.preferences(input));
}
/** What removed projects still use, which only Hub knows (B145). An older desktop has none of it. */
async function removedUses(): Promise<RemovedUses[]> {
  const reply = wholeProjects()
    ? await askProjects({ type: "uses" }).catch(() => undefined)
    : undefined;
  return reply?.type === "uses" ? reply.projects : [];
}
export const Config = createContext(defaults());
/** What the owner calls the columns and the statuses that Hub relies on. */
export function useNames() {
  const prefs = useContext(Config);
  return useMemo(() => namesOf(prefs), [prefs]);
}
/** What the owner calls the status that an issue has, also one that they added. */
export function useStatusOf() {
  const { stages: rows } = useContext(Config);
  return ({ stageId, stage }: Pick<Item, "stage" | "stageId">) => display(rows, stageId ?? stage);
}
export function Options({ rows }: { rows: Definition[] }) {
  return (
    <>
      {rows.map((row) => (
        <option
          key={row.id}
          value={row.id}
          data-color=""
          style={{ "--option-color": row.color } as React.CSSProperties}
        >
          {row.name}
        </option>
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
/** Pages and tools Settings opens in its place (B58). */
export type SettingsTarget = "access" | "sessions" | "sources" | "discover";
/** Whether both hold the same definitions, whichever write they are from. */
const alike = (a: Preferences, b: Preferences) =>
  JSON.stringify({ ...a, revision: 1 }) === JSON.stringify({ ...b, revision: 1 });
export function Settings({
  review,
  projects,
  close,
  saved,
  first,
  server,
  agents,
  open,
}: {
  review: (id: string) => void;
  projects: Project[];
  close: () => void;
  saved: (p: Preferences, projects: Project[]) => void;
  /** The section to begin with, if not the first. */
  first: "sync" | undefined;
  server: Server;
  /** The desktop reports agent access and harness sessions. */
  agents: boolean;
  open: (target: SettingsTarget) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => showDialog(ref.current), []);
  const config = useContext(Config);
  // As they were when Settings opened, which the changes made here start from.
  const [original] = useState(config);
  const [p, set] = useState(original);
  // How much the owner checks by default (B63): what they chose from, and what they chose.
  const [had, setHad] = useState(original.review);
  const [chosen, setChosen] = useState<ReviewSetting>();
  const standard = had ?? { level: "checkpoints" as const };
  const unsaved = chosen !== undefined && !sameSetting(chosen, standard);
  /** Where the owner was going when something else here isn't saved, which Hub asks about first. */
  const [asks, ask] = useState<{ go: () => void }>();
  const changed = () => !alike(p, original) || !!name.trim() || holdsUnsaved(ref.current);
  const levelsTab = useRef<HTMLButtonElement>(null);
  const [removing, remove] = useState("");
  const [panel, panelSet] = useState(first ?? "definitions");
  const [tab, choose] = useState<Group>("statuses");
  const [message, say] = useState("");
  const [name, type] = useState("");
  const [meaning, map] = useState("");
  const [busy, wait] = useState(false);
  const rows = p[tab];
  /** As they are typed so far. */
  const names = namesOf(p);
  const used = useMemo(() => references(projects), [projects]);
  const [away, setAway] = useState<RemovedUses[]>([]);
  useEffect(() => void removedUses().then(setAway), []);
  const flexible = tab === "statuses" || tab === "priorities";
  const meanings = tab === "stages" ? stages : [];
  function retire(row: Definition, replacement: string) {
    if (tab !== "statuses" && tab !== "priorities") return;
    const prior = original[tab].find((r) => r.id === row.id);
    const retired = p.retired.map((r) =>
      r.group === tab && r.replacement === row.id && !original.retired.includes(r)
        ? { ...r, replacement }
        : r,
    );
    if (prior) retired.push({ group: tab, id: row.id, name: prior.name, replacement });
    const next = { ...p, retired, [tab]: rows.filter((r) => r.id !== row.id) };
    if (field && p[field] === row.id) next[field] = replacement;
    set(next);
    remove("");
  }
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
  /** Takes one off the list, unless a project uses it that the owner took out of Hub. */
  function takeOff(row: Definition) {
    const next = { ...p, [tab]: rows.filter((x) => x !== row) };
    const why = stillUsed(p, next, away);
    if (why) return say(why);
    replace(next[tab]);
  }
  function move(i: number, by: number) {
    const next = rows.slice();
    const row = next.splice(i, 1)[0];
    if (row) next.splice(i + by, 0, row);
    replace(next);
  }
  /** Goes elsewhere, but not past what the owner chose or typed and hasn't saved (B63, B168). */
  function leave(go: () => void) {
    if (busy) return;
    if (changed()) return ask({ go });
    if (!unsaved) return go();
    panelSet("levels");
    say(unsavedLevels);
    // What was pressed may be gone with the page it was on.
    levelsTab.current?.focus();
  }
  async function save() {
    // As it was, or as another window has set the default since: nothing is left to save.
    if (!unsaved && p === original) return close();
    wait(true);
    say("");
    let sent: Preferences | undefined;
    try {
      if (unsaved && p === original) {
        const desk = { read: settings, write: settings };
        const done = await saveDefault(desk, had, chosen.level, chosen.coordinator ?? null);
        const { stored } = done;
        // What the page shows is what is stored, also when another window changed it.
        if (stored) saved(stored, await load().catch(() => projects));
        if (done.ok) return close();
        if (stored) setHad(stored.review);
        return say(done.text);
      }
      const taken = newClash(original, p);
      if (taken) return say(taken);
      sent = preferences.parse(unsaved ? { ...p, review: chosen } : p);
      const updated = await settings(sent);
      saved(updated, await load());
      close();
    } catch (error) {
      const now = await settings().catch(() => undefined);
      if (now && now.revision !== original.revision) {
        saved(now, await load().catch(() => projects));
        // They were saved, and only the answer was lost.
        if (sent && alike(now, sent)) return close();
        // Another window was first, so trying these again would only be refused again.
        return say(
          "Your settings were changed in another window, so yours weren't saved. Press Cancel, then open Settings again to see how they are now.",
        );
      }
      // A project they removed can be why, and no page shows them that one.
      const why = sent && stillUsed(original, sent, await removedUses());
      if (why) return say(`Your settings weren't saved. ${why}`);
      // A project that syncs has to have them first, and its server is out of reach, say (B106).
      const closed = closedSaid(error);
      if (closed)
        return say(
          `Your settings weren't saved. They'd also change a project that syncs. ${closed}`,
        );
      say(
        "Your settings weren't saved. Every name has to be filled in and used only once. A priority can't be replaced while an agent is working on an issue that has it.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <dialog
      className="wide work studio settings"
      ref={ref}
      aria-label="Settings"
      onClose={(e) => e.target === e.currentTarget && close()}
      onCancel={(e) => {
        if (e.target !== e.currentTarget || (!unsaved && !busy && !changed())) return;
        e.preventDefault();
        leave(close);
      }}
      onKeyDown={(e) => {
        // Before the browser hears it: pressed twice, it would close a dialog that asks to stay.
        if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing || asks) return;
        if (!unsaved && !busy && !changed()) return;
        e.preventDefault();
        leave(close);
      }}
    >
      <div className="row studio-head">
        <h2>Settings</h2>
        <button
          type="button"
          className="soft"
          aria-label="Close settings"
          onClick={() => leave(close)}
        >
          <X size={18} />
        </button>
      </div>
      {/* Closed while a save is out: what is chosen or typed then would go with the dialog. */}
      <div className="plan-split" inert={busy}>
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
                remove("");
                type("");
                map("");
                say("");
              }}
            >
              {groups[key]}
            </button>
          ))}
          <button
            type="button"
            className="ticket"
            ref={levelsTab}
            aria-pressed={panel === "levels"}
            onClick={() => {
              panelSet("levels");
              say("");
            }}
          >
            Who approves work{unsaved && ", not saved"}
          </button>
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
              aria-pressed={panel === "places"}
              onClick={() => panelSet("places")}
            >
              Project locations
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
          {!demo && (
            <button
              type="button"
              className="ticket"
              aria-pressed={panel === "context"}
              onClick={() => panelSet("context")}
            >
              Context folder
            </button>
          )}
          {publishingReady() && (
            <button
              type="button"
              className="ticket"
              aria-pressed={panel === "publishing"}
              onClick={() => panelSet("publishing")}
            >
              Publishing
            </button>
          )}
          {!demo && window.portfolio?.links && (
            <button
              type="button"
              className="ticket"
              aria-pressed={panel === "links"}
              onClick={() => panelSet("links")}
            >
              Chat links
            </button>
          )}
          {server.state && (
            <button
              type="button"
              className="ticket"
              aria-pressed={panel === "sync"}
              onClick={() => panelSet("sync")}
            >
              Sync
            </button>
          )}
          {!demo && (
            <button
              type="button"
              className="ticket"
              aria-pressed={panel === "backup"}
              onClick={() => panelSet("backup")}
            >
              Backup
            </button>
          )}
          <fieldset className="settings-open">
            <legend>Open</legend>
            {agents && (
              <>
                <button
                  type="button"
                  className="ticket"
                  onClick={() => leave(() => open("access"))}
                >
                  Agent access
                </button>
                <button
                  type="button"
                  className="ticket"
                  onClick={() => leave(() => open("sessions"))}
                >
                  Agent sessions
                </button>
                <button
                  type="button"
                  className="ticket"
                  onClick={() => leave(() => open("sources"))}
                >
                  Session sources
                </button>
              </>
            )}
            <button type="button" className="ticket" onClick={() => leave(() => open("discover"))}>
              Import projects…
            </button>
          </fieldset>
        </div>
        {panel === "levels" ? (
          <LevelSettings
            projects={projects}
            had={had}
            review={chosen ?? standard}
            choose={(next) => {
              setChosen(next);
              say("");
            }}
          />
        ) : panel === "places" ? (
          <PlaceSettings />
        ) : panel === "ai" ? (
          <Providers />
        ) : panel === "watch" ? (
          <WatchSettings review={(id) => leave(() => review(id))} />
        ) : panel === "context" ? (
          <ContextSettings projects={projects} />
        ) : panel === "publishing" ? (
          <PublishingSettings />
        ) : panel === "links" ? (
          <LinkSettings />
        ) : panel === "sync" ? (
          <ServerSettings server={server} openAccess={() => leave(() => open("access"))} />
        ) : panel === "backup" ? (
          <Backup />
        ) : (
          <div className="reading">
            <div className="row">
              <h3>
                {groups[tab]}{" "}
                {tab === "stages" && (
                  <Help label="About this list">
                    {`An agent can start on an issue once everything that blocks it is in ${names.Done}. That moves the issue to ${names.Doing}. Finished work goes to ${names.Review}, and to ${names.Done} once it's approved. If you let one, an agent can approve it too.`}
                  </Help>
                )}
              </h3>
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
            <p className="list-hint">{hints[tab]}</p>

            {rows.map((r, i) => {
              // The type that Hub calls a task says so here too, until the owner types another name.
              const name = original.kinds.includes(r) ? typeName(p.kinds, r) : r.name;
              const about = clash(tab, r) ?? roleOf(tab, r.id) ?? worksLike(tab, r, p);
              const inUse = used.get(tab)?.has(r.id) || !!(field && p[field] === r.id);
              function change(patch: Partial<Definition>) {
                replace(rows.map((row) => (row === r ? { ...r, ...patch } : row)));
              }
              return (
                <div key={r.id}>
                  <div className="definition">
                    <input
                      type="color"
                      aria-label={`${name} color`}
                      value={r.color}
                      onChange={(e) => change({ color: e.target.value })}
                    />
                    <input
                      aria-label={`Name ${i + 1}`}
                      maxLength={80}
                      value={name}
                      onChange={(e) => change({ name: e.target.value })}
                    />
                    {tab === "priorities" && <small>{`Rank ${i + 1}`}</small>}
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
                    {roleOf(tab, r.id) ? (
                      <span className="needed" title="Required by Hub">
                        <Lock size={16} role="img" aria-label={`${name}, required by Hub`} />
                      </span>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Remove ${name}`}
                        disabled={flexible ? rows.length === 1 : inUse}
                        title={
                          !flexible && inUse ? "It's in use, so it can't be removed" : undefined
                        }
                        onClick={() => (flexible ? remove(r.id) : takeOff(r))}
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                  {tab === "statuses" ? (
                    <div className="definition-ticks">
                      <label>
                        <input
                          type="checkbox"
                          aria-label={`${name} counts as completed`}
                          checked={!!r.completed}
                          onChange={(e) => change({ completed: e.target.checked })}
                        />
                        Counts as completed
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          aria-label={`Agents leave projects that are ${name} alone`}
                          checked={leftAlone(r)}
                          disabled={!!r.completed}
                          onChange={(e) => change({ resting: e.target.checked })}
                        />
                        Agents leave these projects alone
                      </label>
                    </div>
                  ) : (
                    about && <p className="definition-use">{about}</p>
                  )}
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
                  return say("Choose a name that isn't in the list yet.");
                const row = {
                  id,
                  name: name.trim(),
                  color: "#397e82",
                  semantic: tab === "kinds" ? "Issue" : meaning || meanings[0],
                };
                const why = clash(tab, row);
                if (why) return say(why);
                replace([...rows, row]);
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
                  Works like
                  <select value={meaning || meanings[0]} onChange={(e) => map(e.target.value)}>
                    {meanings.map((m) => (
                      <option key={m} value={m}>
                        {names[m]}
                      </option>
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
      {(panel === "definitions" || panel === "levels") && (
        <footer>
          {message && <span role="alert">{message}</span>}
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button type="button" disabled={busy} className="primary" onClick={() => void save()}>
            Save settings
          </button>
        </footer>
      )}
      {asks && (
        <SureDialog
          text="Discard unsaved changes?"
          yes="Discard changes"
          no="Keep editing"
          answer={(sure) => {
            ask(undefined);
            if (sure) asks.go();
          }}
        />
      )}
    </dialog>
  );
}

const noBackup =
  "The backup wasn't saved. Check that there's enough free disk space, then try again.";
/** A manual snapshot of the catalog (B58). */
function Backup() {
  const [state, set] = useState("");
  async function save() {
    set("Saving…");
    try {
      set((await window.portfolio?.backup()) ? "The backup is saved." : noBackup);
    } catch {
      set(noBackup);
    }
  }
  return (
    <div className="reading settings-backup">
      <h3>Backup</h3>
      <p>
        Save a copy of everything in Hub now. Hub also saves one every day. The copies aren't
        encrypted, and they stay until you delete them. Keep one somewhere else than on this
        computer too.
      </p>
      <div className="actions">
        <button type="button" disabled={state === "Saving…"} onClick={save}>
          Back up now
        </button>
        <small role="status">{state}</small>
      </div>
      <SavedStates />
    </div>
  );
}
/** Whether what Hub saved of each project is what its history gives (B160). Not in the demo. */
function SavedStates() {
  const [state, set] = useState<"" | "busy" | "failed" | Differing[]>("");
  async function check() {
    set("busy");
    set((await checkStates().catch(() => undefined)) ?? "failed");
  }
  const { busy, failed, rebuild } = useRebuild(check);
  if (!window.portfolio?.states) return null;
  const all = Array.isArray(state) ? state : [];
  const lost = all.filter((one) => one.lost);
  const damaged = all.filter((one) => one.damaged);
  const found = all.filter((one) => !one.lost && !one.damaged);
  return (
    <>
      <h3>Saved state</h3>
      <p>
        Hub saves the current state of each project beside its history, so that it opens fast. It
        compares the two after each start and with each backup. You can also do that here.
      </p>
      <div className="actions">
        <button type="button" disabled={state === "busy" || busy} onClick={() => void check()}>
          Check now
        </button>
        <small role="status">
          {state === "busy"
            ? "Checking…"
            : state === "failed"
              ? "Hub couldn't check it. Try again."
              : state && !all.length
                ? "Every saved state matches its history."
                : ""}
        </small>
      </div>
      {found.map((one) => (
        <div className="actions" key={one.id}>
          <span>
            The saved state of <bdi>{one.title}</bdi> doesn't match its history.
          </span>
          <button type="button" disabled={busy} onClick={() => void rebuild([one])}>
            Rebuild it
          </button>
        </div>
      ))}
      {failed && found.length > 0 && <small role="alert">{failed}</small>}
      {lost.length > 0 && (
        <p>
          <LostDetails of={lost} />
        </p>
      )}
      {damaged.length > 0 && (
        <p>
          <DamagedHistory of={damaged} />
        </p>
      )}
    </>
  );
}
