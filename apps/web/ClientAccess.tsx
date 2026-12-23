import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Access, AccessState } from "../../packages/contracts/clients";
import type { HarnessSession } from "../../packages/contracts/harness";
import {
  type ConnectHost,
  type ConnectReach,
  connectHosts,
  connectSetup,
  connectWhere,
  hostsFor,
  reachesOn,
} from "../../packages/core/connect";
import type { SessionLink } from "../../packages/core/harness";
import { type There, thereIn } from "../../packages/core/trail";
import { SessionsView, SourcesView } from "./Harness";
import { Help } from "./Help";
import { RunningWork } from "./RunningWork";

export function useActivity(open: boolean) {
  const [state, set] = useState<AccessState>({ grants: [], events: [], changes: 0 });
  const [error, report] = useState(false);
  /** When Hub last answered (PH-5). */
  const [at, setAt] = useState<number | null>(null);
  /** Since when a question to Hub is without an answer. A clock that slept says nothing of that. */
  const [asked, setAsked] = useState<number | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (!window.portfolio?.access) return;
    let active = true;
    const refresh = async () => {
      const id = ++seq.current;
      setAsked((since) => since ?? Date.now());
      try {
        const next = await window.portfolio?.access({ type: "status" });
        if (active) setAsked(null);
        if (active && id === seq.current && next) {
          set(next);
          setAt(Date.now());
          report(false);
        }
      } catch {
        if (active) report(true);
      }
    };
    void refresh();
    const timer = setInterval(refresh, open ? 1000 : 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [open]);
  // Hub answers every few seconds, and most of the time the same are there.
  const heard = at === null ? undefined : JSON.stringify(thereIn(state.grants));
  const there = useMemo(
    () => (heard === undefined ? undefined : (JSON.parse(heard) as There)),
    [heard],
  );
  return {
    state,
    error,
    at,
    asked,
    // An empty list says nothing before Hub's first answer. In the demo there never is one (B63).
    coordinator: at === null ? undefined : state.grants.some((grant) => !grant.scope),
    /** Who with full access Hub has heard from, for what waits to be sorted (B129). */
    there,
    update: (next: AccessState) => {
      seq.current++;
      set(next);
      report(false);
    },
  };
}
type ActivityState = ReturnType<typeof useActivity>;
const time = (t: number) => new Date(t).toLocaleTimeString();
export const agentViews = [
  { id: "overview", label: "Overview" },
  { id: "control", label: "Control room" },
  { id: "access", label: "Access" },
  { id: "sessions", label: "Sessions" },
  { id: "sources", label: "Sources" },
  { id: "running", label: "Running work" },
] as const;
export type AgentView = (typeof agentViews)[number]["id"];
export function ClientAccess({
  projects,
  project,
  activity,
  crumbs,
  view,
  choose: chooseView,
  openLinked,
  createProject,
  overview,
  control,
}: {
  projects: Project[];
  project?: Project;
  activity: ActivityState;
  crumbs: ReactNode;
  view: AgentView;
  choose: (view: AgentView) => void;
  openLinked: (link: SessionLink) => void;
  createProject: (session: HarnessSession) => void;
  /** What is moving and what landed, and the control room (ADR 0033), composed by the shell. */
  overview: ReactNode;
  control: ReactNode;
}) {
  const { grants, events, script, runtime } = activity.state;
  const [name, rename] = useState("");
  const [mode, choose] = useState("session");
  const [id, pick] = useState(project?.id ?? projects[0]?.id ?? "");
  const [message, tell] = useState("");
  const [busy, wait] = useState(false);
  async function send(input: Access) {
    wait(true);
    tell("");
    try {
      const next = await window.portfolio?.access(input);
      if (!next) throw Error();
      activity.update(next);
      if (input.type === "revoke") tell("Access revoked.");
      else if (input.type === "setup")
        tell(
          input.reach && input.reach !== "app"
            ? "Setup copied. It holds no secret."
            : "Setup copied. It holds no secret. Restart the app after adding it.",
        );
      else if (input.type === "session" || input.type === "grant" || input.type === "remember") {
        const created = next.grants.find((g) => g.name === input.name);
        if (created) {
          tell(
            input.type === "remember"
              ? `${input.name} is remembered. Copy its setup below into the app, then restart the app.`
              : "Grant copied. Keep it private and clear the clipboard after setup.",
          );
          rename("");
        } else tell("Cancelled.");
      }
    } catch {
      tell("Could not change access. Check the name and try again.");
    } finally {
      wait(false);
    }
  }
  const duplicate = grants.some((g) => g.name.toLowerCase() === name.trim().toLowerCase());
  const titles = new Map(projects.map((p) => [p.id, p.title]));
  return (
    <section className={`page agent-panel ${view}`} aria-label="Agent access and activity">
      <div className="row agent-head">
        {crumbs}
        <nav aria-label="Agent views">
          {agentViews.map((v) => (
            <button
              key={v.id}
              type="button"
              aria-pressed={view === v.id}
              onClick={() => chooseView(v.id)}
            >
              {v.label}
            </button>
          ))}
        </nav>
      </div>
      {view === "overview" ? (
        overview
      ) : view === "control" ? (
        control
      ) : view === "sessions" ? (
        <section>
          <SessionsView
            projects={projects}
            openSources={() => chooseView("sources")}
            openLinked={openLinked}
            createProject={createProject}
          />
        </section>
      ) : view === "running" ? (
        <RunningWork
          projects={projects}
          state={activity.state}
          update={activity.update}
          go={chooseView}
        />
      ) : view === "sources" ? (
        <section>
          <SourcesView projects={projects} />
        </section>
      ) : (
        <section>
          <div className="row">
            <h3>
              CLI and MCP access{" "}
              <Help label="About agent access">
                Copy a separate grant for each trusted agent. Give its local client the grant
                through PROJECT_HUB_GRANT. Never paste it in chat. Closing this window keeps agents
                connected.
              </Help>
            </h3>
            {grants.length > 1 && (
              <button
                type="button"
                disabled={busy}
                className="text-link"
                onClick={() => send({ type: "revoke" })}
              >
                Revoke all
              </button>
            )}
          </div>
          {grants.map((g) => (
            <div className="agent-item" key={g.id}>
              <div className="app-setup-host">
                <strong>{g.name}</strong>
                <small>
                  {g.scope
                    ? `${titles.get(g.scope.projectId) ?? "Project"} · ${g.scope.write ? "Issue updates and discussions" : "Reads issues and discussions"} until ${time(g.scope.expires)}`
                    : g.grantFile
                      ? "Full access · Remembered until revoked"
                      : "Full access · Until Hub closes"}
                </small>
                {g.grantFile && runtime && script && (
                  <AppSetup
                    name={g.name}
                    reaches={reachesOn(runtime)}
                    setup={(host, reach) =>
                      connectSetup(host, { runtime, script, grantFile: g.grantFile ?? "" }, reach)
                    }
                    copy={(host, reach) =>
                      void send({
                        type: "setup",
                        id: g.id,
                        host,
                        ...(reach === "app" ? {} : { reach }),
                      })
                    }
                    busy={busy}
                  />
                )}
              </div>
              <button
                type="button"
                className="soft"
                disabled={busy}
                aria-label={`Revoke ${g.name}`}
                title={g.grantFile ? "Revoke and forget this app" : undefined}
                onClick={() => send({ type: "revoke", id: g.id })}
              >
                Revoke
              </button>
            </div>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim() || duplicate || busy) return;
              void send(
                mode === "session" || mode === "remember"
                  ? { type: mode, name: name.trim() }
                  : { type: "grant", projectId: id, name: name.trim(), write: mode === "write" },
              );
            }}
          >
            <label>
              Agent name
              <input
                required
                placeholder="Name this agent"
                maxLength={50}
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
            </label>
            <label>
              Access
              <select value={mode} onChange={(e) => choose(e.target.value)}>
                <option value="session">Full access while Hub is open</option>
                <option value="remember">Full access, remembered · for desktop apps</option>
                {projects.length > 0 && (
                  <>
                    <option value="read">Read issues and discussions · 1 hour</option>
                    <option value="write">Update issues, post in discussions · 1 hour</option>
                  </>
                )}
              </select>
            </label>
            {mode !== "session" && mode !== "remember" && (
              <label>
                Project
                <select value={id} onChange={(e) => pick(e.target.value)}>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button className="primary" type="submit" disabled={busy || duplicate || !name.trim()}>
              Review access
            </button>
          </form>
          {mode === "session" && (
            <small>
              Can read and change all projects, notes and settings. Native confirmations still
              apply.
            </small>
          )}
          <p className="note choose-one">
            Connected agents get Hub's workflow guide and live project data when they connect, so
            they don't need the context folder in Settings. Use that folder only for agents that
            can't connect. You'll generally use one or the other.
          </p>
          {mode === "remember" && (
            <small>
              For Claude, Codex and other desktop apps. Hub keeps the grant in a private file and
              reconnects the app each time Hub starts, until you revoke it. No Node install or
              pasted token is needed. Native confirmations still apply.
            </small>
          )}
          {script && (
            <details>
              <summary>Client setup</summary>
              <code>{script}</code>
              <p>
                Set PROJECT_HUB_GRANT for the trusted client. Run this script with Node 24, or with
                Hub's own executable and ELECTRON_RUN_AS_NODE=1, and the argument <code>mcp</code>{" "}
                or the CLI command <code>projects</code> for full access. For desktop apps, choose
                remembered access instead.
              </p>
            </details>
          )}
          <div role="status">
            {activity.error
              ? "Activity unavailable."
              : duplicate
                ? "Choose a unique name."
                : message}
          </div>
          <h3>
            Live activity{" "}
            <Help label="About activity">
              Hub requests from all granted clients, including the last 100 results. Cleared when
              Hub exits. Other actions in your agent’s own workspace are outside this log.
            </Help>
          </h3>
          {!events.length && <p>No agent requests yet.</p>}
          {events.map((e) => (
            <div key={e.id} className="agent-item">
              <time>{time(e.started)}</time>
              <div>
                <strong>{e.name}</strong> · {e.action}
                {e.project && <small>{e.project}</small>}
              </div>
              <span data-result={e.status}>{e.status}</span>
            </div>
          ))}
        </section>
      )}
    </section>
  );
}

/** Where and how to add a remembered app's server (ADR 0038). The setup holds no secret. */
function AppSetup({
  name,
  reaches,
  setup,
  copy,
  busy,
}: {
  name: string;
  reaches: ReturnType<typeof reachesOn>;
  setup: (host: ConnectHost, reach: ConnectReach) => string;
  copy: (host: ConnectHost, reach: ConnectReach) => void;
  busy: boolean;
}) {
  const [picked, choose] = useState<ConnectHost>("claude");
  const [reach, reachFor] = useState<ConnectReach>("app");
  const hosts = hostsFor(reach);
  const current = hosts.find((h) => h.id === picked) ?? hosts[0] ?? connectHosts[0];
  const host = current?.id ?? "claude";
  return (
    <details className="app-setup">
      <summary>Set up {name}</summary>
      <fieldset>
        <legend>Use this name for</legend>
        {reaches.map((r) => (
          <label key={r.id} className="check">
            <input
              type="radio"
              name={`reach-${name}`}
              checked={reach === r.id}
              onChange={() => reachFor(r.id)}
            />
            {r.label}
          </label>
        ))}
      </fieldset>
      <p className="note">{reaches.find((r) => r.id === reach)?.what}</p>
      <fieldset>
        <legend>App</legend>
        {hosts.map((h) => (
          <label key={h.id} className="check">
            <input
              type="radio"
              name={`host-${name}`}
              checked={host === h.id}
              onChange={() => choose(h.id)}
            />
            {h.label}
          </label>
        ))}
      </fieldset>
      <p className="note">{connectWhere(host, reach)}</p>
      <figure aria-label={`Setup for ${current?.label}`}>
        <pre>{setup(host, reach)}</pre>
      </figure>
      <button type="button" className="soft" disabled={busy} onClick={() => copy(host, reach)}>
        Copy setup
      </button>
    </details>
  );
}
