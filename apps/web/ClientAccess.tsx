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
  connectionOf,
  connectionWords,
  connectSetup,
  connectSteps,
  hostNamed,
  hostsFor,
  isWindows,
  reachesOn,
  serverName,
} from "../../packages/core/connect";
import { lately } from "../../packages/core/dates";
import type { SessionLink } from "../../packages/core/harness";
import { type There, thereIn } from "../../packages/core/trail";
import { CloudKeys } from "./CloudKeys";
import { SessionsView } from "./Harness";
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
  "Hub still asks you in a separate window before a folder is moved, a program is started or money is spent. It doesn't ask when an agent links a project to its Git repository.";
/** What is set up for agents, each a page of its own (B131), by its name. */
export const agentViews = {
  access: "Agent access",
  sessions: "Agent sessions",
} as const;
export type AgentView = keyof typeof agentViews;
export function ClientAccess({
  projects,
  project,
  activity,
  crumbs,
  view,
  openLinked,
  createProject,
  server,
  openSettings,
}: {
  projects: Project[];
  project?: Project;
  activity: ActivityState;
  crumbs: ReactNode;
  view: AgentView;
  openLinked: (link: SessionLink) => void;
  createProject: (session: HarnessSession) => void;
  /** The server that this computer joined, for the keys of agents in the cloud (B105). */
  server: Server;
  openSettings: (section: "agents" | "sync") => void;
}) {
  const { grants, events, script, runtime } = activity.state;
  const [name, rename] = useState("");
  /** What the owner connects: an app with a setup to paste, or anything else, which takes a key. */
  const [app, connect] = useState<ConnectHost | "other" | "">("");
  /** The access that was just made for an app, whose setup is open. */
  const [made, show] = useState<{ id: string; host?: ConnectHost }>();
  const [kind, choose] = useState("session");
  const mode = app === "other" ? kind : "remember";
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
        tell(
          !gone
            ? "No agent has access now."
            : gone.grantFile
              ? `${gone.name} no longer has access. You can remove ${serverName} from the app's settings too.`
              : `${gone.name} no longer has access.`,
        );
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
              ? `${input.name} has permanent full access now. Follow the steps under its name to connect it.`
              : "The access key is copied. Give it to the program as PROJECT_HUB_GRANT, then clear the clipboard. It isn't a setup, so don't paste it into an app's settings.",
          );
          if (input.type === "remember")
            show({ id: created.id, ...(app && app !== "other" ? { host: app } : {}) });
          rename("");
          connect("");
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
  const taken = (one: string) =>
    [...grants, ...inCloud].some((g) => plainName(g.name) === plainName(one));
  const duplicate = !!name.trim() && taken(name);
  const titles = new Map(projects.map((p) => [p.id, p.title]));
  return (
    <section className={`page agent-panel ${view}`} aria-label={agentViews[view]}>
      <div className="row agent-head">{crumbs}</div>
      {view === "sessions" ? (
        <section>
          <SessionsView
            projects={projects}
            openSettings={() => openSettings("agents")}
            openLinked={openLinked}
            createProject={createProject}
          />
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
                <small data-connection={connectionOf(g)}>
                  {g.grantFile
                    ? connectionWords[connectionOf(g)]
                    : `${g.tools === "old" ? "Needs a restart: it still has the tools from before Hub was updated. " : ""}Uses an access key, so there's no setup. To connect an app, choose it below.`}
                </small>
                {g.grantFile && runtime && script && (
                  <AppSetup
                    key={made?.id === g.id ? "made" : ""}
                    name={g.name}
                    host={(made?.id === g.id ? made.host : undefined) ?? hostNamed(g.name)}
                    fresh={made?.id === g.id}
                    update={connectionOf(g) !== "waiting"}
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
              if (!name.trim() || !app || duplicate || busy) return;
              void send(
                mode === "session" || mode === "remember"
                  ? { type: mode, name: name.trim() }
                  : { type: "grant", projectId: id, name: name.trim(), write: mode === "write" },
              );
            }}
          >
            <label>
              What to connect
              <select
                required
                value={app}
                onChange={(e) => {
                  const next = e.target.value as ConnectHost | "other";
                  const called = (one: string) =>
                    connectHosts.find((h) => h.id === one)?.name ?? "";
                  // The app's own name, unless the owner has written another or it is taken.
                  if (!name.trim() || name === called(app))
                    rename(taken(called(next)) ? "" : called(next));
                  connect(next);
                }}
              >
                <option value="" disabled>
                  Choose an app
                </option>
                {connectHosts.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.label}
                  </option>
                ))}
                <option value="other">Another program</option>
              </select>
            </label>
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
            {app === "other" && (
              <label>
                Access
                <select value={kind} onChange={(e) => choose(e.target.value)}>
                  <option value="session">Full access until you quit Hub</option>
                  <option value="remember">Permanent full access</option>
                  {projects.length > 0 && (
                    <>
                      <option value="read">Read one project for 1 hour</option>
                      <option value="write">Edit one project for 1 hour</option>
                    </>
                  )}
                </select>
              </label>
            )}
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
            <button
              className="primary"
              type="submit"
              disabled={busy || duplicate || !name.trim() || !app}
            >
              Add agent…
            </button>
          </form>
          {app && mode === "session" && (
            <small>
              You get an access key to give to the program. The agent can read and change all your
              projects, notes and settings until you quit Hub. {asksFirst}
            </small>
          )}
          {app && mode === "remember" && (
            <small>
              The agent can read and change all your projects, notes and settings. It connects each
              time Hub is open, until you revoke the access. You don't need a key: next, Hub shows
              you what to add to the app. {asksFirst}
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
                which needs full access. For an app in the list above, choose the app instead.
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
            {...{ server, projects, runtime }}
            openSync={() => openSettings("sync")}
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

/**
 * Where and how to connect an app that keeps its access, or to put its connection right after an
 * update (ADR 0038, PH-124). The setup holds no secret.
 */
function AppSetup({
  name,
  host: first,
  fresh,
  update,
  reaches,
  windows,
  setup,
  copy,
  busy,
}: {
  name: string;
  /** The app it is most likely for. */
  host: ConnectHost | undefined;
  /** It was made a moment ago, so its steps are open and in view. */
  fresh: boolean;
  /** It has been connected before, so the app has an entry that has to be replaced. */
  update: boolean;
  reaches: ReturnType<typeof reachesOn>;
  windows: boolean;
  setup: (host: ConnectHost, reach: ConnectReach) => string;
  copy: (host: ConnectHost, reach: ConnectReach) => void;
  busy: boolean;
}) {
  const [picked, choose] = useState<ConnectHost>(first ?? "claude");
  const [reach, reachFor] = useState<ConnectReach>("app");
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!fresh || !box.current) return;
    box.current.open = true;
    box.current.scrollIntoView({ block: "nearest" });
    box.current.querySelector("summary")?.focus({ preventScroll: true });
  }, [fresh]);
  const hosts = hostsFor(reach);
  const current = hosts.find((h) => h.id === picked) ?? hosts[0] ?? connectHosts[0];
  const host = current?.id ?? "claude";
  return (
    <details className="app-setup" ref={box}>
      <summary>{update ? "Update the connection" : `Set up ${name}`}</summary>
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
      {update && (
        <p className="note">
          After an update of Hub, restarting the app is enough. Replace the setup only if that
          doesn't help.
        </p>
      )}
      <ol>
        {connectSteps(host, reach, { windows, update }).map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <figure aria-label={`Setup for ${current?.label}`}>
        <pre>{setup(host, reach)}</pre>
      </figure>
      <button type="button" className="soft" disabled={busy} onClick={() => copy(host, reach)}>
        Copy setup
      </button>
      {reach === "app" && <p className="note">{current?.tried}</p>}
    </details>
  );
}
