import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Access, AccessState, Activity } from "../../packages/contracts/clients";
import type { HarnessSession } from "../../packages/contracts/harness";
import { plainName } from "../../packages/contracts/keys";
import { isGood } from "../../packages/core/cloudKeys";
import {
  type ConnectHost,
  type ConnectReach,
  connectHosts,
  connectSetup,
  connectWhere,
  hostsFor,
  isWindows,
  reachesOn,
} from "../../packages/core/connect";
import { lately } from "../../packages/core/dates";
import type { SessionLink } from "../../packages/core/harness";
import { type There, thereIn } from "../../packages/core/trail";
import { CloudKeys } from "./CloudKeys";
import { SessionsView, SourcesView } from "./Harness";
import { Help } from "./Help";
import { onNews } from "./keepUp";
import type { Server } from "./useServer";

/**
 * How often Hub is asked who is there. Whom finished work waits for goes by when Hub last heard
 * from an agent, which no write says (B138, B141).
 */
const askMs = 1000;
/** How exact the time of its last answer is, which a page only says in minutes. */
const answeredMs = 4000;
export function useActivity() {
  const [state, set] = useState<AccessState>({ grants: [], events: [], changes: 0 });
  const [error, report] = useState(false);
  /** When Hub last answered (PH-5). */
  const [at, setAt] = useState<number | null>(null);
  /** Since when a question to Hub is without an answer. A clock that slept says nothing of that. */
  const [asked, setAsked] = useState<number | null>(null);
  /** The same from the moment it is asked: one that is answered at once draws nothing anew. */
  const since = useRef<number | null>(null);
  const said = useRef("");
  const seq = useRef(0);
  /** The question whose answer shows. One that was asked before it doesn't take its place. */
  const shown = useRef(0);
  const active = useRef(true);
  /** Asks Hub now, for whoever can't wait for the next time. */
  const look = useCallback(async () => {
    if (!window.portfolio?.access) return undefined;
    const id = ++seq.current;
    const from = Date.now();
    since.current ??= from;
    if (from - since.current >= askMs) setAsked(since.current);
    try {
      const next = await window.portfolio.access({ type: "status" });
      since.current = null;
      if (active.current) setAsked(null);
      if (active.current && id > shown.current && next) {
        shown.current = id;
        // Most of the time nothing in it has changed.
        const says = JSON.stringify(next);
        if (says !== said.current) set(next);
        said.current = says;
        const at = Date.now();
        setAt((had) => (had !== null && at >= had && at - had < answeredMs ? had : at));
        report(false);
      }
      return next;
    } catch {
      if (active.current) report(true);
      return undefined;
    }
  }, []);
  useEffect(() => {
    if (!window.portfolio?.access) return;
    active.current = true;
    void look();
    const timer = setInterval(look, askMs);
    const off = onNews(look);
    return () => {
      active.current = false;
      clearInterval(timer);
      off();
    };
  }, [look]);
  // Hub answers every second, and most of the time the same are there.
  const heard = at === null ? undefined : JSON.stringify(thereIn(state.grants));
  const there = useMemo(
    () => (heard === undefined ? undefined : (JSON.parse(heard) as There)),
    [heard],
  );
  const names =
    at === null
      ? undefined
      : JSON.stringify([...new Set(state.grants.flatMap((g) => (g.scope ? [] : [g.name])))].sort());
  const leads = useMemo(
    () => (names === undefined ? undefined : (JSON.parse(names) as string[])),
    [names],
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
    /** The names of the agents with full access, for the choice of who coordinates (B138). */
    leads,
    look,
    update: (next: AccessState) => {
      shown.current = ++seq.current;
      said.current = "";
      set(next);
      report(false);
    },
  };
}
type ActivityState = ReturnType<typeof useActivity>;
/** How a request ended. */
const resultWords: Record<Activity["status"], string> = {
  Running: "Running",
  Completed: "Done",
  Denied: "Refused",
  Cancelled: "Cancelled",
  Failed: "Failed",
  Revoked: "Access ended",
  Expired: "Access ended",
  Paused: "Refused, agents are paused",
};
/** What stays with the owner, whatever access an agent has. */
const asksFirst =
  "Hub still asks you in a separate window before a project is moved, a program is started or money is spent.";
/** What is set up for agents, each a page of its own (B131), by its name. */
export const agentViews = {
  access: "Agent access",
  sessions: "Agent sessions",
  sources: "Session sources",
} as const;
export type AgentView = keyof typeof agentViews;
export function ClientAccess({
  projects,
  project,
  activity,
  crumbs,
  view,
  go,
  openLinked,
  createProject,
  server,
  openSync,
}: {
  projects: Project[];
  project?: Project;
  activity: ActivityState;
  crumbs: ReactNode;
  view: AgentView;
  /** Another of these pages, which one of them can lead to. */
  go: (view: AgentView) => void;
  openLinked: (link: SessionLink) => void;
  createProject: (session: HarnessSession) => void;
  /** The server that this computer joined, for the keys of agents in the cloud (B105). */
  server: Server;
  openSync: () => void;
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
      if (input.type === "revoke") {
        const gone = grants.find((g) => g.id === input.id);
        tell(gone ? `${gone.name} no longer has access.` : "No agent has access now.");
      } else if (input.type === "setup")
        tell(
          input.reach && input.reach !== "app"
            ? "The setup is copied. There's nothing secret in it."
            : "The setup is copied. There's nothing secret in it. Restart the app once you've added it.",
        );
      else if (input.type === "session" || input.type === "grant" || input.type === "remember") {
        const created = next.grants.find((g) => g.name === input.name);
        if (created) {
          tell(
            input.type === "remember"
              ? `${input.name} has permanent full access now. Copy its setup below into the app, then restart the app.`
              : "The access key is copied. Keep it to yourself, and clear the clipboard once the agent is set up.",
          );
          rename("");
        } else tell("Nothing was changed.");
      }
    } catch {
      tell("Hub couldn't change the access. Check the name and try again.");
    } finally {
      wait(false);
    }
  }
  const inCloud =
    server.state?.at.state === "joined"
      ? server.state.at.agents.filter((one) => isGood(one, Date.now()))
      : [];
  const duplicate = [...grants, ...inCloud].some((g) => plainName(g.name) === plainName(name));
  const titles = new Map(projects.map((p) => [p.id, p.title]));
  return (
    <section className={`page agent-panel ${view}`} aria-label={agentViews[view]}>
      <div className="row agent-head">{crumbs}</div>
      {view === "sessions" ? (
        <section>
          <SessionsView
            projects={projects}
            openSources={() => go("sources")}
            openLinked={openLinked}
            createProject={createProject}
          />
        </section>
      ) : view === "sources" ? (
        <section>
          <SourcesView projects={projects} />
        </section>
      ) : (
        <section>
          <div className="row">
            <h3>
              Agents with access{" "}
              <Help label="About agent access">
                Give each agent a separate access key. Put it in the agent's setup, never in a chat.
                When you close Hub's window, Hub quits and agents lose their connection, unless you
                turned on "Keep running in the background" under Running work with agents.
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
                    ? `Can ${g.scope.write ? "change issues and write" : "read issues and"} messages in ${titles.get(g.scope.projectId) ?? "one project"} until ${lately(g.scope.expires)}`
                    : g.grantFile
                      ? "Permanent full access"
                      : "Full access until you quit Hub"}
                </small>
                {g.grantFile && runtime && script && (
                  <AppSetup
                    name={g.name}
                    reaches={reachesOn(runtime)}
                    windows={isWindows(runtime)}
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
                aria-label={`Revoke access for ${g.name}`}
                title={g.grantFile ? "Revoke the access and forget this app" : undefined}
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
                placeholder="For example Builder"
                maxLength={50}
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
            </label>
            <label>
              Access
              <select value={mode} onChange={(e) => choose(e.target.value)}>
                <option value="session">Full access until you quit Hub</option>
                <option value="remember">Permanent full access (desktop apps)</option>
                {projects.length > 0 && (
                  <>
                    <option value="read">Read one project for 1 hour</option>
                    <option value="write">Edit one project for 1 hour</option>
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
              Add agent…
            </button>
          </form>
          {mode === "session" && (
            <small>
              The agent can read and change all your projects, notes and settings. {asksFirst}
            </small>
          )}
          {mode === "remember" && (
            <small>
              For Claude, Codex, Antigravity and other desktop apps. Hub keeps the access key in a
              private file and lets the app back in each time Hub starts, until you revoke the
              access. You don't need to install Node or paste a key. {asksFirst}
            </small>
          )}
          {script && (
            <details>
              <summary>Connect another program</summary>
              <code>{script}</code>
              <p>
                Give a program you trust the access key as PROJECT_HUB_GRANT. Then run this script
                with Node 24, or with Hub's own program and ELECTRON_RUN_AS_NODE=1. Add{" "}
                <code>mcp</code> to connect an agent, or a command such as <code>projects</code>,
                which needs full access. For a desktop app, choose permanent full access instead.
              </p>
            </details>
          )}
          <div role="status">
            {activity.error
              ? "Hub can't show what agents are doing at the moment."
              : duplicate
                ? "Another agent has that name already. Choose a different one."
                : message}
          </div>
          <CloudKeys
            {...{ server, projects, runtime, openSync }}
            names={grants.map((g) => g.name)}
          />
          <h3>
            Recent activity{" "}
            <Help label="About recent activity">
              The last 100 requests from all agents with access. The list is cleared when you quit
              Hub. What agents do outside Hub isn't in it.
            </Help>
          </h3>
          {!events.length && <p>No activity since Hub started.</p>}
          {events.map((e) => (
            <div key={e.id} className="agent-item">
              <time>{lately(e.started)}</time>
              <div>
                <strong>{e.name}</strong>: {e.action.replace(" · ", " ")}
                {e.project && <small>{e.project}</small>}
              </div>
              <span data-result={e.status}>{resultWords[e.status]}</span>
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
  windows,
  setup,
  copy,
  busy,
}: {
  name: string;
  reaches: ReturnType<typeof reachesOn>;
  windows: boolean;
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
        <legend>Applies to</legend>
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
      <p className="note">{connectWhere(host, reach, windows)}</p>
      {current?.note && <p className="note">{current.note}</p>}
      <figure aria-label={`Setup for ${current?.label}`}>
        <pre>{setup(host, reach)}</pre>
      </figure>
      <button type="button" className="soft" disabled={busy} onClick={() => copy(host, reach)}>
        Copy setup
      </button>
    </details>
  );
}
