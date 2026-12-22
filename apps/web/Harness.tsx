import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  defaultHarnessPort,
  type HarnessRequest,
  type HarnessSession,
  type HarnessState,
  harnessCapabilities,
  harnessOn,
  harnessPollMs,
  surfaceLabel,
} from "../../packages/contracts/harness";
import { initials } from "../../packages/core/focus";
import {
  groupRows,
  holdsFor,
  linkCounts,
  linkSessions,
  notLinked,
  type SessionGrouping,
  type SessionHold,
  type SessionLink,
  type SessionRow,
  type SessionView,
  sessionBoard,
  sessionGroupings,
  sessionRows,
  sessionViews,
} from "../../packages/core/harness";
import { itemKeys } from "../../packages/core/keys";
import { takenIn } from "../../packages/core/tiers";
import { workspace } from "../../packages/core/work";
import { Help } from "./Help";

/**
 * Read-only harness sessions (ADR 0028, ADR 0035). The renderer asks the
 * desktop shell for its in-memory snapshot; it never reads a harness's files
 * or contacts Agent Lookout itself.
 */
export type HarnessView = {
  state: HarnessState | null;
  error: boolean;
  links: Map<string, SessionLink>;
  now: number;
  send(request: HarnessRequest): Promise<boolean>;
};
const none: HarnessView = {
  state: null,
  error: false,
  links: new Map(),
  now: 0,
  send: async () => false,
};
export const Harness = createContext<HarnessView>(none);

export function useHarnessSource(projects: Project[] | undefined): HarnessView {
  const [state, set] = useState<HarnessState | null>(null);
  const [error, report] = useState(false);
  const [now, tick] = useState(() => Date.now());
  const seq = useRef(0);
  const available = !!window.portfolio?.harness;
  useEffect(() => {
    if (!available) return;
    let active = true;
    const refresh = async () => {
      const id = ++seq.current;
      try {
        const next = await window.portfolio?.harness?.({ type: "status" });
        if (active && id === seq.current && next) {
          set(next);
          report(false);
        }
      } catch {
        if (active) report(true);
      }
      if (active) tick(Date.now());
    };
    void refresh();
    const timer = setInterval(refresh, harnessPollMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [available]);
  const links = useMemo(() => {
    if (!harnessOn(state) || !projects) return new Map<string, SessionLink>();
    return linkAll(state, projects);
  }, [state, projects]);
  return {
    state,
    error,
    links,
    now,
    async send(request) {
      const id = ++seq.current;
      try {
        const next = await window.portfolio?.harness?.(request);
        if (!next) return false;
        if (id === seq.current) set(next);
        report(false);
        tick(Date.now());
        return true;
      } catch {
        return false;
      }
    },
  };
}
function linkAll(state: HarnessState, projects: Project[]) {
  return linkSessions(state.sessions, projects, state.links, state.platform);
}

/** Linked sessions of one project, needing you first. */
export function useHolds(projectId: string): SessionHold[] {
  const { state, links, now } = useContext(Harness);
  return useMemo(
    () => (harnessOn(state) ? holdsFor(projectId, state, links, now) : []),
    [projectId, state, links, now],
  );
}

/** Linked sessions by project, for the portfolio table (ADR 0031). */
export function useHoldsByProject(view: HarnessView): Map<string, SessionHold[]> {
  const { state, links, now } = view;
  return useMemo(() => {
    const out = new Map<string, SessionHold[]>();
    if (!harnessOn(state)) return out;
    for (const id of new Set([...links.values()].map((l) => l.projectId)))
      out.set(id, holdsFor(id, state, links, now));
    return out;
  }, [state, links, now]);
}

/** Linked sessions of one project with what the inspector shows (ADR 0030). */
export function useSessionViews(projectId: string): SessionView[] {
  const { state, links, now } = useContext(Harness);
  return useMemo(
    () => (harnessOn(state) ? sessionViews(projectId, state, links, now) : []),
    [projectId, state, links, now],
  );
}

/** Harness sessions at work, for the header count (ADR 0031). */
export function workingCount(view: HarnessView) {
  return harnessOn(view.state)
    ? view.state.sessions.filter((s) => s.status === "working").length
    : 0;
}

export function needsYouCount(view: HarnessView) {
  return harnessOn(view.state)
    ? view.state.sessions.filter((s) => s.status === "needs-you").length
    : 0;
}

const describe: Record<HarnessState["state"], (port: number) => string> = {
  off: () => "Off. Hub reads nothing until you turn it on.",
  starting: (port) => `Checking port ${port}…`,
  ok: (port) => `Port ${port}`,
  absent: (port) => `Nothing answers on port ${port}. Start Agent Lookout or check the port.`,
  slow: (port) => `Port ${port} took longer than 2 seconds to answer.`,
  oversized: (port) => `Port ${port} sent more than 1 MiB. Nothing was shown.`,
  invalid: (port) => `Port ${port} did not answer like Agent Lookout. Nothing was shown.`,
};
const clock = (t: number) => new Date(t).toLocaleTimeString();
const reportWords = { yes: "Yes", no: "No", partly: "Partly", unknown: "Not reported" } as const;
const ruleWords: Record<SessionLink["by"], string> = {
  key: "Item key in the branch or name",
  id: "Item ID in the branch or name",
  folder: "Folder inside a linked location",
  manual: "Linked by you",
};

/** Project and open-item choices for linking a session by hand. */
function useLinkChoices(projects: Project[]) {
  return useMemo(
    () =>
      projects.map((p) => ({
        project: p,
        keys: itemKeys(p),
        items: [...workspace(p).items.values()].filter(
          (i) => i.stage !== "Done" && takenIn(i) && i.kind !== "Milestone",
        ),
      })),
    [projects],
  );
}
function LinkPicker({
  name,
  choices,
  disabled,
  link,
}: {
  name: string;
  choices: ReturnType<typeof useLinkChoices>;
  disabled: boolean;
  link: (value: { projectId: string; itemId?: string }) => void;
}) {
  return (
    <select
      value=""
      disabled={disabled}
      aria-label={`Link ${name}`}
      onChange={(e) => {
        const [projectId, itemId] = e.target.value.split(" ");
        if (projectId) link(itemId ? { projectId, itemId } : { projectId });
      }}
    >
      <option value="">Link to a project or item…</option>
      {choices.map(({ project: p, items, keys }) => (
        <optgroup key={p.id} label={p.title}>
          <option value={p.id}>{p.title}</option>
          {items.map((i) => (
            <option key={i.id} value={`${p.id} ${i.id}`}>
              {keys.get(i.id)} {i.title}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

function useSend() {
  const view = useContext(Harness);
  const [message, tell] = useState("");
  const [busy, wait] = useState(false);
  async function send(request: HarnessRequest, done: string) {
    wait(true);
    tell("");
    const ok = await view.send(request);
    tell(ok ? done : "Could not change harness settings.");
    wait(false);
    return ok;
  }
  return { message, busy, send };
}

/**
 * Every harness session on one page (ADR 0030): Needs you by longest wait,
 * quiet sessions from sources that cannot report waits, then a grouped table.
 */
export function SessionsView({
  projects,
  openSources,
  openLinked,
  createProject,
}: {
  projects: Project[];
  openSources: () => void;
  openLinked: (link: SessionLink) => void;
  createProject: (session: HarnessSession) => void;
}) {
  const { state, links, now, error } = useContext(Harness);
  const { message, busy, send } = useSend();
  const [by, group] = useState<SessionGrouping>("project");
  const [selected, select] = useState<string>();
  const choices = useLinkChoices(projects);
  const titles = useMemo(() => new Map(projects.map((p) => [p.id, p.title])), [projects]);
  const keys = useMemo(() => new Map(choices.map((c) => [c.project.id, c.keys])), [choices]);
  const rows = useMemo(
    () => (harnessOn(state) ? sessionRows(state, links, now) : []),
    [state, links, now],
  );
  const board = useMemo(() => sessionBoard(rows, now), [rows, now]);
  const groups = useMemo(() => groupRows(rows, by, titles), [rows, by, titles]);
  if (!state)
    return <p role="status">{error ? "Harness sessions are unavailable." : "Loading…"}</p>;
  if (!state.local.enabled && (!state.enabled || state.state !== "ok"))
    return (
      <section className="sessions-view" aria-label="Sessions">
        {!state.local.decided && <LocalNotice />}
        {(state.local.decided || state.enabled) && (
          <p className={`harness-state ${state.state}`}>{describe[state.state](state.port)}</p>
        )}
        <button type="button" className="soft" onClick={openSources}>
          Open Sources
        </button>
      </section>
    );
  const current = rows.find((r) => r.session.id === selected);
  const linkedTo = (link?: SessionLink) =>
    link
      ? `${link.itemId ? `${keys.get(link.projectId)?.get(link.itemId) ?? "Item"} · ` : ""}${titles.get(link.projectId) ?? "Project"}`
      : notLinked;
  const card = (r: SessionRow, quiet: boolean) => (
    <li key={r.session.id}>
      <button
        type="button"
        className={`session-card${r.presence.needsYou ? " waiting" : ""}`}
        aria-pressed={selected === r.session.id}
        onClick={() => select(r.session.id)}
      >
        <b>{r.session.name}</b>
        <small>
          {r.harness}
          {r.session.machine ? ` · ${r.session.machine}` : ""} · {linkedTo(r.link)}
        </small>
        <span className={`tile-status${r.presence.needsYou ? " wait" : ""}`}>
          {quiet ? `${r.presence.text} · cannot report waits` : r.presence.text}
        </span>
        {r.session.waitingText && <small className="waiting-text">{r.session.waitingText}</small>}
      </button>
    </li>
  );
  return (
    <section className="sessions-view" aria-label="Sessions">
      <div className="sessions-main">
        {board.needsYou.length > 0 && (
          <section aria-labelledby="needs-you-heading">
            <h3 id="needs-you-heading">
              Needs you <span className="count wait">{board.needsYou.length}</span>
            </h3>
            <ul className="session-cards">{board.needsYou.map((r) => card(r, false))}</ul>
          </section>
        )}
        {board.quiet.length > 0 && (
          <section aria-labelledby="quiet-heading">
            <h3 id="quiet-heading">Quiet for 10 minutes or more</h3>
            <p className="note">
              These sources cannot report when a session waits for you. A quiet session may be busy,
              stuck or waiting; Hub cannot tell which.
            </p>
            <ul className="session-cards">{board.quiet.map((r) => card(r, true))}</ul>
          </section>
        )}
        <div className="row">
          <h3>All sessions · {rows.length}</h3>
          <label className="rows-choice">
            Group by
            <select value={by} onChange={(e) => group(e.target.value as SessionGrouping)}>
              {sessionGroupings.map((g) => (
                <option key={g} value={g}>
                  {g[0]?.toUpperCase() + g.slice(1)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!rows.length ? (
          <p>No sessions reported.</p>
        ) : (
          <table className="sessions-table" aria-label="All sessions">
            <thead>
              <tr>
                <th>Session</th>
                <th>Harness</th>
                <th>Machine</th>
                <th>State</th>
                <th>Linked</th>
              </tr>
            </thead>
            {groups.map((g) => (
              <tbody key={g.label}>
                <tr className="group">
                  <th colSpan={5} scope="rowgroup">
                    {g.label} · {g.rows.length}
                  </th>
                </tr>
                {g.rows.map((r) => (
                  <tr
                    key={r.session.id}
                    className={[
                      r.presence.needsYou ? "waiting" : "",
                      r.session.stale ? "stale" : "",
                      selected === r.session.id ? "selected" : "",
                    ].join(" ")}
                  >
                    <td>
                      <button
                        type="button"
                        className="text-link"
                        onClick={() => select(r.session.id)}
                      >
                        {r.session.name}
                      </button>
                    </td>
                    <td>{r.harness}</td>
                    <td>{r.session.machine ?? "This computer"}</td>
                    <td className={r.presence.needsYou ? "wait" : ""}>
                      {r.session.stale ? `${r.presence.text} · stale` : r.presence.text}
                    </td>
                    <td>{linkedTo(r.link)}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        )}
        <small>
          As reported at {clock(state.generatedAt ?? now)}. Hub only reads: it never starts, stops,
          answers or jumps to a session.
        </small>
      </div>
      <aside className="sessions-detail" aria-label="Session details">
        {current ? (
          <>
            <SessionDetails view={current} now={now} />
            <div className="actions">
              {current.link && (
                <button type="button" onClick={() => current.link && openLinked(current.link)}>
                  {current.link.itemId ? "Open item" : "Open project"}
                </button>
              )}
              {current.link?.by === "manual" && (
                <button
                  type="button"
                  className="soft"
                  disabled={busy}
                  aria-label={`Unlink ${current.session.name}`}
                  onClick={() =>
                    void send(
                      { type: "link", sessionId: current.session.id, link: null },
                      "Link removed.",
                    )
                  }
                >
                  Unlink
                </button>
              )}
              {!current.link && (
                <>
                  <LinkPicker
                    name={current.session.name}
                    choices={choices}
                    disabled={busy}
                    link={(link) =>
                      void send(
                        { type: "link", sessionId: current.session.id, link },
                        "Linked on this computer.",
                      )
                    }
                  />
                  <button type="button" onClick={() => createProject(current.session)}>
                    Create project…
                  </button>
                </>
              )}
            </div>
            <div role="status">{message}</div>
          </>
        ) : (
          <p className="note">Choose a session to see its details.</p>
        )}
      </aside>
    </section>
  );
}

/**
 * Answering Claude Code permission requests (ADR 0036). Hub shows the plugin
 * commands to copy; it never runs them.
 */
function Answering({ answering }: { answering: NonNullable<HarnessState["answering"]> }) {
  const { message, busy, send } = useSend();
  return (
    <section className="answering" aria-label="Permission requests">
      <h3>
        Permission requests{" "}
        <Help label="About permission requests">
          With the Project Hub plugin installed in Claude Code, each permission request also waits
          in Inbox › Approvals. Allow opens a confirmation naming the command; Deny can add a note.
          Requests stay in memory for at most nine minutes, and whichever answer comes first wins,
          here or in Claude Code. Codex is not covered.
        </Help>
      </h3>
      <label className="check">
        <input
          type="checkbox"
          checked={answering.enabled}
          disabled={busy}
          onChange={(e) =>
            void send(
              { type: "answering", enabled: e.target.checked },
              e.target.checked
                ? "Answering from the inbox."
                : "Stopped answering. Claude Code asks as usual.",
            )
          }
        />
        Answer Claude Code permission requests from the inbox
      </label>
      {answering.problem && <p className="harness-state invalid">{answering.problem}</p>}
      {answering.enabled && (
        <>
          <p className="note">
            {answering.listening ? "Listening while Hub is open. " : ""}Install the plugin once by
            running these in a terminal. Hub never runs them.
          </p>
          <figure className="commands" aria-label="Install commands">
            <pre>{answering.install.join("\n")}</pre>
          </figure>
          <details>
            <summary>Uninstall</summary>
            <figure className="commands" aria-label="Uninstall commands">
              <pre>{answering.uninstall.join("\n")}</pre>
            </figure>
          </details>
        </>
      )}
      <div role="status">{message}</div>
    </section>
  );
}

/**
 * The one-time notice for the built-in reader (ADR 0035): names the folders
 * before Hub reads them. Either answer is saved on this computer.
 */
function LocalNotice() {
  const { state } = useContext(Harness);
  const { message, busy, send } = useSend();
  if (!state) return null;
  const { claude, codex } = state.local.folders;
  return (
    <section className="local-notice" aria-label="Read sessions on this computer">
      <p>
        <b>See your Claude Code and Codex sessions here.</b> Hub can read the session files they
        keep in <code>{claude}</code> and <code>{codex}</code> every five seconds while a window is
        open. It never starts, stops or answers a session, and saves nothing it reads.
      </p>
      <div className="row">
        <button
          type="button"
          disabled={busy}
          onClick={() => void send({ type: "local", enabled: true }, "Reading this computer.")}
        >
          Turn on
        </button>
        <button
          type="button"
          className="soft"
          disabled={busy}
          onClick={() => void send({ type: "local", enabled: false }, "Left off.")}
        >
          Not now
        </button>
      </div>
      <div role="status">{message}</div>
    </section>
  );
}

/** Where sessions come from and what each source can report (ADR 0030). */
export function SourcesView({ projects }: { projects: Project[] }) {
  const view = useContext(Harness);
  const { state, links, now } = view;
  const { message, busy, send } = useSend();
  const [port, setPort] = useState(String(state?.port ?? defaultHarnessPort));
  const titles = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  if (!state)
    return <p role="status">{view.error ? "Harness sessions are unavailable." : "Loading…"}</p>;
  const number = Number(port);
  const validPort = Number.isInteger(number) && number >= 1024 && number <= 65535;
  const machines = state.sources.filter((s) => s.machine);
  const counts = linkCounts(links);
  const names = new Map(state.sessions.map((s) => [s.id, s.name]));
  const manual = Object.entries(state.links);
  return (
    <section className="sources-view" aria-label="Sources">
      <h3>
        This computer{" "}
        <Help label="About this computer">
          Hub reads the session files Claude Code and Codex keep on this computer. It only reads: it
          never starts, stops or answers a session, and never runs a program. Sessions stay in
          memory.
        </Help>
      </h3>
      {!state.local.decided ? (
        <LocalNotice />
      ) : (
        <div className="harness-settings">
          <label className="check">
            <input
              type="checkbox"
              checked={state.local.enabled}
              disabled={busy}
              onChange={(e) =>
                void send(
                  { type: "local", enabled: e.target.checked },
                  e.target.checked
                    ? "Reading Claude Code and Codex on this computer."
                    : "Stopped reading this computer.",
                )
              }
            />
            Read Claude Code and Codex on this computer
          </label>
          {state.local.enabled && state.local.checkedAt !== undefined && (
            <small>Read {clock(state.local.checkedAt)}</small>
          )}
        </div>
      )}
      {state.local.enabled && (
        <ul className="local-sources" aria-label="This computer">
          {state.sources
            .filter((s) => s.local)
            .map((s) => (
              <li key={s.id}>
                <b>{s.label}</b>
                <span className={`tile-status${s.state === "ok" ? "" : " wait"}`}>{s.state}</span>
                {s.detail && <small>{s.detail}</small>}
              </li>
            ))}
        </ul>
      )}
      {state.answering && <Answering answering={state.answering} />}
      <h3>
        Agent Lookout{" "}
        <Help label="About harness sessions">
          Read sessions from Agent Lookout, for harnesses and machines Hub does not read itself. Hub
          only reads: it never starts, stops or answers a session. Names, folders and branches come
          from other programs and stay in memory. Off by default.
        </Help>
      </h3>
      <form
        className="harness-settings"
        onSubmit={(e) => {
          e.preventDefault();
          if (!validPort || busy) return;
          void send(
            { type: "configure", enabled: state.enabled, port: number },
            "Port saved on this computer.",
          );
        }}
      >
        <label className="check">
          <input
            type="checkbox"
            checked={state.enabled}
            disabled={busy || !validPort}
            onChange={(e) =>
              void send(
                { type: "configure", enabled: e.target.checked, port: number },
                e.target.checked ? "Watching Agent Lookout." : "Stopped reading Agent Lookout.",
              )
            }
          />
          Read Agent Lookout
        </label>
        <label>
          Port
          <input
            inputMode="numeric"
            value={port}
            aria-invalid={!validPort}
            onChange={(e) => setPort(e.target.value.trim())}
          />
        </label>
        <button
          type="submit"
          className="soft"
          disabled={busy || !validPort || number === state.port}
        >
          Save port
        </button>
        <button
          type="button"
          className="soft"
          disabled={busy || !harnessOn(state)}
          onClick={() => void send({ type: "refresh" }, "Read just now.")}
        >
          Read now
        </button>
      </form>
      <p className={`harness-state ${state.state}`}>
        {state.state === "ok"
          ? `Agent Lookout ${state.version ?? ""} · port ${state.port} · read ${clock(state.checkedAt ?? now)}`
          : describe[state.state](state.port)}
        {!validPort && " Use a port from 1024 to 65535."}
      </p>
      <div role="status">{message}</div>
      {machines.length > 0 && (
        <>
          <h3>Machines</h3>
          <div className="machine-cards">
            {machines.map((s) => (
              <article key={s.id} aria-label={`${s.machine} · ${s.label}`}>
                <div className="row">
                  <b>{s.machine}</b>
                  <span className={`tile-status${s.state === "ok" ? "" : " wait"}`}>{s.state}</span>
                </div>
                <small>{s.label}</small>
                {s.detail && <p>{s.detail}</p>}
                {s.advice && <p className="advice">{s.advice}</p>}
              </article>
            ))}
          </div>
        </>
      )}
      {state.sources.length > 0 && (
        <>
          <h3>What each harness reports</h3>
          <table className="capabilities" aria-label="What each harness reports">
            <thead>
              <tr>
                <th>Harness</th>
                {harnessCapabilities.map((c) => (
                  <th key={c.id}>{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {state.sources.map((s) => (
                <tr key={s.id}>
                  <th scope="row">
                    {s.label}
                    {s.machine ? <small> · {s.machine}</small> : null}
                  </th>
                  {harnessCapabilities.map((c) => {
                    const level = s.capabilities[c.id];
                    return (
                      <td key={c.id} data-level={level.level}>
                        {reportWords[level.level]}
                        {level.reason && <small>{level.reason}</small>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h3>Link rules</h3>
      <dl className="link-rules">
        {(Object.keys(ruleWords) as SessionLink["by"][]).map((by) => (
          <div key={by}>
            <dt>{ruleWords[by]}</dt>
            <dd>{counts[by]}</dd>
          </div>
        ))}
      </dl>
      <h3>Your links</h3>
      {!manual.length ? (
        <p className="note">No links made by hand. Link a session from its details on Sessions.</p>
      ) : (
        <ul className="manual-links" aria-label="Your links">
          {manual.map(([id, l]) => {
            const project = titles.get(l.projectId);
            const key = l.itemId && project ? itemKeys(project).get(l.itemId) : undefined;
            const name = names.get(id) ?? "Session no longer listed";
            return (
              <li key={id}>
                <span>
                  <b>{name}</b> → {key ? `${key} · ` : ""}
                  {project?.title ?? "Unknown project"}
                </span>
                <button
                  type="button"
                  className="text-link"
                  disabled={busy || !names.has(id)}
                  aria-label={`Remove link for ${name}`}
                  onClick={() =>
                    void send({ type: "link", sessionId: id, link: null }, "Link removed.")
                  }
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="note">
        Any agent can appear here: Agent Lookout also reads status files that other tools write in
        its folder. Hub shows them the same way and still only reads.
      </p>
    </section>
  );
}

/** Sessions linked to a project, listed on its page. Text only; nothing here acts on a session. */
export function SessionsPanel({
  holds,
  keys,
  openItem,
}: {
  holds: SessionHold[];
  keys: Map<string, string>;
  openItem?: (id: string) => void;
}) {
  if (!holds.length) return null;
  return (
    <section className="focus-sessions" aria-labelledby="focus-sessions">
      <h3 id="focus-sessions">Sessions</h3>
      <ul>
        {holds.map((h) => (
          <li key={h.id} className={h.needsYou ? "waiting" : ""}>
            <span className="who agent" aria-hidden="true">
              {initials(h.name)}
            </span>
            <div>
              <b>{h.name}</b>
              <small
                className={`tile-status${h.needsYou ? " wait" : ""}`}
                data-tone={h.needsYou ? "wait" : undefined}
              >
                {h.text}
              </small>
              {h.waitingText && <small className="waiting-text">{h.waitingText}</small>}
            </div>
            {h.itemId &&
              (openItem ? (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => openItem(h.itemId as string)}
                >
                  {keys.get(h.itemId) ?? "Open item"}
                </button>
              ) : (
                <small className="key">{keys.get(h.itemId)}</small>
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

const linkReason: Record<SessionLink["by"], (branch?: string) => string> = {
  key: () => "its branch or name contains the item key",
  id: () => "its branch or name contains the item ID",
  folder: () => "its folder is inside a linked location",
  manual: () => "you linked it on this computer",
};
/**
 * Read-only details of one harness session. Every value is text from another
 * program: shown as is, never used as a link, path or command.
 */
export function SessionDetails({
  view,
  now,
}: {
  view: Pick<SessionView, "session" | "presence" | "harness"> & { link?: SessionLink };
  now: number;
}) {
  const { session: s, link, presence: p, harness } = view;
  const clockOrDash = (t: number | null | undefined) => (t ? clock(t) : "—");
  return (
    <div className={`session-details${p.needsYou ? " waiting" : ""}`}>
      <div className="row">
        <b>{s.name}</b>
        <span className={`tile-status${p.needsYou ? " wait" : ""}`}>{p.text}</span>
      </div>
      <dl>
        <dt>Harness</dt>
        <dd>{harness}</dd>
        <dt>Machine</dt>
        <dd>{s.machine ?? "This computer"}</dd>
        {s.cwd && (
          <>
            <dt>Folder</dt>
            <dd>{s.cwd}</dd>
          </>
        )}
        {s.branch && (
          <>
            <dt>Branch</dt>
            <dd>{s.branch}</dd>
          </>
        )}
        <dt>Linked</dt>
        <dd>{link ? `Because ${linkReason[link.by]()}` : "Not linked"}</dd>
        <dt>Started</dt>
        <dd>
          {clockOrDash(s.startedAt)} · status since {clockOrDash(s.statusSince)}
          {s.lastWriteAt && now - s.lastWriteAt > 60_000
            ? ` · last wrote ${clock(s.lastWriteAt)}`
            : ""}
        </dd>
      </dl>
      {s.waitingText && (
        <>
          <small>What it asks · text from the harness, shown as is</small>
          <pre className="waiting-text">{s.waitingText}</pre>
        </>
      )}
      <small className="quiet">
        {p.needsYou
          ? `Answer it in ${s.surface ? surfaceLabel[s.surface] : "the harness"}${s.machine ? ` on ${s.machine}` : ""}. `
          : ""}
        Read only. Hub never starts, stops, answers or jumps to a harness session.
      </small>
    </div>
  );
}
