import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  defaultHarnessPort,
  type HarnessRequest,
  type HarnessState,
  harnessPollMs,
  surfaceLabel,
} from "../../packages/contracts/harness";
import { initials } from "../../packages/core/focus";
import {
  holdsFor,
  linkSessions,
  presence,
  type SessionHold,
  type SessionLink,
  type SessionView,
  sessionViews,
} from "../../packages/core/harness";
import { itemKeys } from "../../packages/core/keys";
import { workspace } from "../../packages/core/work";
import { Help } from "./Help";

/**
 * Read-only harness sessions (ADR 0028). The renderer asks the desktop shell
 * for its in-memory snapshot; it never contacts a harness or Agent Lookout.
 */
type HarnessView = {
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
    if (!state?.enabled || !projects) return new Map<string, SessionLink>();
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
    () => (state?.enabled ? holdsFor(projectId, state, links, now) : []),
    [projectId, state, links, now],
  );
}

/** Linked sessions of one project with what the inspector shows (ADR 0030). */
export function useSessionViews(projectId: string): SessionView[] {
  const { state, links, now } = useContext(Harness);
  return useMemo(
    () => (state?.enabled ? sessionViews(projectId, state, links, now) : []),
    [projectId, state, links, now],
  );
}

/** Harness sessions at work, for the header count (ADR 0031). */
export function workingCount(view: HarnessView) {
  return view.state?.enabled ? view.state.sessions.filter((s) => s.status === "working").length : 0;
}

export function needsYouCount(view: HarnessView) {
  return view.state?.enabled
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
const linkedBy: Record<SessionLink["by"], string> = {
  key: "by key",
  id: "by ID",
  folder: "by folder",
  manual: "by you",
};

/** Settings and the session list in the Agents dialog. */
export function HarnessSection({ projects }: { projects: Project[] }) {
  const view = useContext(Harness);
  const { state, links, now } = view;
  const [port, setPort] = useState(String(state?.port ?? defaultHarnessPort));
  const [message, tell] = useState("");
  const [busy, wait] = useState(false);
  const titles = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const keys = useMemo(
    () => new Map(projects.map((p) => [p.id, itemKeys(p)] as const)),
    [projects],
  );
  const openItems = useMemo(
    () =>
      projects.map((p) => ({
        project: p,
        items: [...workspace(p).items.values()].filter(
          (i) => i.stage !== "Done" && i.suggestion !== "dismissed" && i.kind !== "Milestone",
        ),
      })),
    [projects],
  );
  if (!state) return view.error ? <p role="status">Harness sessions are unavailable.</p> : null;
  const sources = new Map(state.sources.map((s) => [s.id, s]));
  const number = Number(port);
  const validPort = Number.isInteger(number) && number >= 1024 && number <= 65535;
  async function send(request: HarnessRequest, done: string) {
    wait(true);
    tell("");
    const ok = await view.send(request);
    tell(ok ? done : "Could not change harness settings.");
    wait(false);
  }
  return (
    <section aria-labelledby="harness-heading">
      <h3 id="harness-heading">
        Harness sessions{" "}
        <Help label="About harness sessions">
          Read sessions from Agent Lookout on this computer. Hub only reads: it never starts, stops
          or answers a session. Names, folders and branches come from other programs and stay in
          memory. Off by default.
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
      </form>
      <p className={`harness-state ${state.state}`}>
        {state.state === "ok"
          ? `Agent Lookout ${state.version ?? ""} · port ${state.port} · read ${clock(state.checkedAt ?? now)}`
          : describe[state.state](state.port)}
        {!validPort && " Use a port from 1024 to 65535."}
      </p>
      <div role="status">{message}</div>
      {state.state === "ok" && !state.sessions.length && <p>No sessions reported.</p>}
      {state.sessions.length > 0 && (
        <ul className="harness-list" aria-label="Harness sessions">
          {state.sessions.map((s) => {
            const p = presence(s, sources.get(s.source), now);
            const link = links.get(s.id);
            const project = link && titles.get(link.projectId);
            const key = link?.itemId && keys.get(link.projectId)?.get(link.itemId);
            const label = sources.get(s.source)?.label ?? s.agent ?? s.source;
            return (
              <li key={s.id} className={p.needsYou ? "waiting" : ""}>
                <div>
                  <strong>{s.name}</strong>
                  <small>
                    {label}
                    {s.machine ? ` · ${s.machine}` : ""}
                    {s.branch ? ` · ${s.branch}` : ""}
                  </small>
                  {s.waitingText && <small className="waiting-text">{s.waitingText}</small>}
                </div>
                <span className={`tile-status${p.needsYou ? " wait" : ""}`}>{p.text}</span>
                {project ? (
                  <span className="harness-link">
                    {key ? `${key} · ` : ""}
                    {project.title} <small>{linkedBy[link.by]}</small>
                    {link.by === "manual" && (
                      <button
                        type="button"
                        className="text-link"
                        disabled={busy}
                        aria-label={`Unlink ${s.name}`}
                        onClick={() =>
                          void send({ type: "link", sessionId: s.id, link: null }, "Link removed.")
                        }
                      >
                        Unlink
                      </button>
                    )}
                  </span>
                ) : (
                  <span className="harness-link">
                    <select
                      value=""
                      disabled={busy}
                      aria-label={`Link ${s.name}`}
                      onChange={(e) => {
                        const [projectId, itemId] = e.target.value.split(" ");
                        if (!projectId) return;
                        void send(
                          {
                            type: "link",
                            sessionId: s.id,
                            link: itemId ? { projectId, itemId } : { projectId },
                          },
                          "Linked on this computer.",
                        );
                      }}
                    >
                      <option value="">Not linked</option>
                      {openItems.map(({ project: p, items }) => (
                        <optgroup key={p.id} label={p.title}>
                          <option value={p.id}>{p.title}</option>
                          {items.map((i) => (
                            <option key={i.id} value={`${p.id} ${i.id}`}>
                              {keys.get(p.id)?.get(i.id)} {i.title}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {state.state === "ok" && state.generatedAt && (
        <small>
          As reported at {clock(state.generatedAt)}. Sources that cannot report waiting show quiet
          time instead.
        </small>
      )}
    </section>
  );
}

/** Linked sessions in the Focus side panel. Text only; nothing here acts on a session. */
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
              <small className={`tile-status${h.needsYou ? " wait" : ""}`}>{h.text}</small>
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
export function SessionDetails({ view, now }: { view: SessionView; now: number }) {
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
        <dd>Because {linkReason[link.by]()}</dd>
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
