import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type AntigravityState,
  defaultHarnessPort,
  type HarnessRequest,
  type HarnessSession,
  type HarnessSource,
  type HarnessState,
  harnessCapabilities,
  harnessOn,
  harnessPollMs,
  surfaceLabel,
} from "../../packages/contracts/harness";
import { lately } from "../../packages/core/dates";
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
import { antigravitySourceId } from "../../packages/core/localSessions";
import { takenIn } from "../../packages/core/tiers";
import { workspace } from "../../packages/core/work";
import { copyText } from "./copy";
import { Help } from "./Help";
import { onReturn } from "./keepUp";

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
  /** The question whose answer shows. One that was asked before it doesn't take its place. */
  const shown = useRef(0);
  const available = !!window.portfolio?.harness;
  useEffect(() => {
    if (!available) return;
    let active = true;
    const refresh = async () => {
      const id = ++seq.current;
      try {
        const next = await window.portfolio?.harness?.({ type: "status" });
        if (active && id > shown.current && next) {
          shown.current = id;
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
    const off = onReturn(refresh);
    return () => {
      active = false;
      clearInterval(timer);
      off();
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
        if (id > shown.current) {
          shown.current = id;
          set(next);
        }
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

/** Linked sessions by project, for the cards in Projects (B133). */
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

const describe: Record<HarnessState["state"], (port: number) => string> = {
  off: () => "This is off. Hub reads nothing until you switch it on.",
  starting: (port) => `Hub is trying port ${port}…`,
  ok: (port) => `Port ${port}`,
  absent: (port) => `Nothing answers on port ${port}. Start Agent Lookout, or check the port.`,
  slow: (port) => `Port ${port} took longer than 2 seconds to answer.`,
  oversized: (port) => `Port ${port} sent more than Hub takes, so nothing is shown.`,
  invalid: (port) =>
    `Something other than Agent Lookout answers on port ${port}, so nothing is shown.`,
};
const clock = (t: number) => lately(t);
/** Whether a source can be read. Those of another program come in its own words. */
const sourceWords: Record<string, string> = {
  ok: "Works",
  "not found": "Not found",
  unreadable: "Can't be read",
  "not heard": "Nothing yet",
};
const reportWords = { yes: "Yes", no: "No", partly: "Partly", unknown: "Not reported" } as const;
const ruleWords: Record<SessionLink["by"], string> = {
  key: "By the issue number in the branch or the name",
  id: "By the start of the issue's ID in the branch or the name",
  folder: "By a folder that belongs to a project",
  manual: "By you",
};

/** What the sessions can be grouped by. */
const groupingWords: Record<SessionGrouping, string> = {
  project: "Project",
  harness: "Program",
  machine: "Computer",
  status: "Status",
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
      <option value="">Link to a project or an issue…</option>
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
    tell(ok ? done : "Hub couldn't change this. Try again.");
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
    return <p role="status">{error ? "Hub can't read the sessions at the moment." : "Loading…"}</p>;
  if (
    !state.local.enabled &&
    !state.antigravity?.enabled &&
    (!state.enabled || state.state !== "ok")
  )
    return (
      <section className="sessions-view" aria-label="Sessions">
        {!state.local.decided && <LocalNotice />}
        {(state.local.decided || state.enabled) && (
          <p className={`harness-state ${state.state}`}>{describe[state.state](state.port)}</p>
        )}
        {state.antigravity && (
          <p className="note">
            To see sessions in Antigravity too, turn them on where sessions come from.
          </p>
        )}
        <button type="button" className="soft" onClick={openSources}>
          Choose where sessions come from
        </button>
      </section>
    );
  const current = rows.find((r) => r.session.id === selected);
  const linkedTo = (link?: SessionLink) =>
    link
      ? [
          link.itemId && (keys.get(link.projectId)?.get(link.itemId) ?? "an issue"),
          titles.get(link.projectId) ?? "a project",
        ]
          .filter(Boolean)
          .join(", ")
      : notLinked;
  const card = (r: SessionRow) => (
    <li key={r.session.id}>
      <button
        type="button"
        className={`session-card${r.presence.needsYou ? " waiting" : ""}`}
        aria-pressed={selected === r.session.id}
        onClick={() => select(r.session.id)}
      >
        <b>{r.session.name}</b>
        <small>{[r.harness, r.session.machine, linkedTo(r.link)].filter(Boolean).join(", ")}</small>
        <span className={`tile-status${r.presence.needsYou ? " wait" : ""}`}>
          {r.presence.text}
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
              Waiting for you <span className="count wait">{board.needsYou.length}</span>
            </h3>
            <ul className="session-cards">{board.needsYou.map((r) => card(r))}</ul>
          </section>
        )}
        {board.quiet.length > 0 && (
          <section aria-labelledby="quiet-heading">
            <h3 id="quiet-heading">Quiet for 10 minutes or more</h3>
            <p className="note">
              Hub can't see whether one of these is busy, stuck or waiting for you.
            </p>
            <ul className="session-cards">{board.quiet.map((r) => card(r))}</ul>
          </section>
        )}
        <div className="row">
          <h3>All sessions ({rows.length})</h3>
          <label className="rows-choice">
            Group by
            <select value={by} onChange={(e) => group(e.target.value as SessionGrouping)}>
              {sessionGroupings.map((g) => (
                <option key={g} value={g}>
                  {groupingWords[g]}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!rows.length ? (
          <p>There are no sessions.</p>
        ) : (
          <table className="sessions-table" aria-label="All sessions">
            <thead>
              <tr>
                <th>Session</th>
                <th>Program</th>
                <th>Computer</th>
                <th>Status</th>
                <th>Linked to</th>
              </tr>
            </thead>
            {groups.map((g) => (
              <tbody key={g.label}>
                <tr className="group">
                  <th colSpan={5} scope="rowgroup">
                    {g.label} ({g.rows.length})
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
                      {r.session.stale ? `${r.presence.text}, may be out of date` : r.presence.text}
                    </td>
                    <td>{linkedTo(r.link)}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        )}
        <small>
          This is how things stood at {clock(state.generatedAt ?? now)}. Hub only shows sessions
          here. It never starts, stops or answers one.
        </small>
      </div>
      <aside className="sessions-detail" aria-label="Session details">
        {current ? (
          <>
            <SessionDetails view={current} now={now} />
            <div className="actions">
              {current.link && (
                <button type="button" onClick={() => current.link && openLinked(current.link)}>
                  {current.link.itemId ? "Open issue" : "Open project"}
                </button>
              )}
              {current.link?.by === "manual" && (
                <button
                  type="button"
                  className="soft"
                  disabled={busy}
                  aria-label={`Remove the link of ${current.session.name}`}
                  onClick={() =>
                    void send(
                      { type: "link", sessionId: current.session.id, link: null },
                      "The link is removed.",
                    )
                  }
                >
                  Remove link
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
                        "The session is linked.",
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
          Once you've installed Hub's plugin, what Claude Code asks you to allow also comes to your
          Inbox. You can answer here or in Claude Code, and the first answer counts. Before Hub
          allows a command, it shows you the command in a separate window. A request waits for nine
          minutes at most. This doesn't work for Codex or Antigravity.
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
                ? "Claude Code's permission requests now come to your Inbox."
                : "They don't come to your Inbox any more. Claude Code asks you as usual.",
            )
          }
        />
        Answer Claude Code's permission requests in the Inbox
      </label>
      {answering.problem && <p className="harness-state invalid">{answering.problem}</p>}
      {answering.enabled && (
        <>
          <p className="note">
            {answering.listening ? "This works while Hub is open. " : ""}Install the plugin once.
            Copy these commands and run them in a terminal, since Hub never does that for you.
          </p>
          <figure className="commands" aria-label="Commands that install the plugin">
            <pre>{answering.install.join("\n")}</pre>
          </figure>
          <details>
            <summary>Remove the plugin</summary>
            <figure className="commands" aria-label="Commands that remove the plugin">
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
 * Antigravity's sessions (ADR 0073). It keeps no list that Hub may read, so the owner adds a hook of
 * Hub's to its settings. Hub shows the text and never writes it there.
 */
function Antigravity({
  antigravity: { enabled, file, hooks },
  source,
}: {
  antigravity: AntigravityState;
  source: HarnessSource | undefined;
}) {
  const { message, busy, send } = useSend();
  const [copied, setCopied] = useState("");
  return (
    <section className="answering" aria-label="Antigravity">
      <h3>
        Antigravity{" "}
        <Help label="About Antigravity's sessions">
          Antigravity tells Hub when a session starts, goes on and stops, once you've added a few
          lines to its settings. For a day Hub keeps the conversation's ID, the folder, the model
          and the times, and nothing that you or Antigravity write.
        </Help>
      </h3>
      <label className="check">
        <input
          type="checkbox"
          checked={enabled}
          disabled={busy}
          onChange={(e) => {
            setCopied("");
            void send(
              { type: "antigravity", enabled: e.target.checked },
              e.target.checked
                ? "Now add the lines below to Antigravity's settings."
                : "Hub has deleted what it knew about sessions in Antigravity. It won't show new ones.",
            );
          }}
        />
        Show sessions from Antigravity
      </label>
      {enabled && (
        <>
          {source && (
            <p className="source-line">
              <span className={`tile-status${source.state === "ok" ? "" : " wait"}`}>
                {sourceWords[source.state] ?? source.state}
              </span>{" "}
              <small>{source.detail}</small>
            </p>
          )}
          <p className="note">
            Do this once. Add these lines to <code>{file}</code>, then restart Antigravity. If there
            is no such file, make one. If it has other hooks, keep them and add only the project-hub
            part. Hub never changes that file itself.
          </p>
          <figure className="commands" aria-label="Lines for Antigravity's settings">
            <pre>{hooks}</pre>
          </figure>
          <div className="row">
            <button
              type="button"
              className="soft"
              onClick={() =>
                setCopied(
                  copyText(hooks)
                    ? "The lines are copied. There's nothing secret in them."
                    : "Hub couldn't copy the lines. Select them and copy them yourself.",
                )
              }
            >
              Copy the lines
            </button>
          </div>
          <p className="note">
            Hub can't see a session's title in Antigravity, or when it waits for you.
          </p>
          <p className="note">
            These steps follow Google's documentation. Nobody has tried them in Antigravity itself
            yet.
          </p>
          <details>
            <summary>Remove it from Antigravity</summary>
            <p className="note">
              Clear the checkbox above, and take the project-hub part out of that file again.
            </p>
          </details>
        </>
      )}
      <div role="status">{copied || message}</div>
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
          className="primary"
          disabled={busy}
          onClick={() =>
            void send(
              { type: "local", enabled: true },
              "Hub reads the sessions on this computer now.",
            )
          }
        >
          Turn on
        </button>
        <button
          type="button"
          className="soft"
          disabled={busy}
          onClick={() => void send({ type: "local", enabled: false }, "Hub won't read them.")}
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
    return (
      <p role="status">{view.error ? "Hub can't read the sessions at the moment." : "Loading…"}</p>
    );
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
          Hub reads the files that Claude Code and Codex keep about their sessions. It saves nothing
          it reads.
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
                    ? "Hub reads the sessions on this computer now."
                    : "Hub has stopped reading them.",
                )
              }
            />
            Show Claude Code and Codex sessions from this computer
          </label>
          {state.local.enabled && state.local.checkedAt !== undefined && (
            <small>Last read at {clock(state.local.checkedAt)}</small>
          )}
        </div>
      )}
      {state.local.enabled && (
        <ul className="local-sources" aria-label="This computer">
          {state.sources
            .filter((s) => s.local && s.id !== antigravitySourceId)
            .map((s) => (
              <li key={s.id}>
                <b>{s.label}</b>
                <span className={`tile-status${s.state === "ok" ? "" : " wait"}`}>
                  {sourceWords[s.state] ?? s.state}
                </span>
                {s.detail && <small>{s.detail}</small>}
              </li>
            ))}
        </ul>
      )}
      {state.answering && <Answering answering={state.answering} />}
      {state.antigravity && (
        <Antigravity
          antigravity={state.antigravity}
          source={state.sources.find((s) => s.local && s.id === antigravitySourceId)}
        />
      )}
      <h3>
        Agent Lookout{" "}
        <Help label="About Agent Lookout">
          Agent Lookout is another program. It can tell Hub about sessions in other programs and on
          other computers. Hub saves nothing it reads from it.
        </Help>
      </h3>
      <form
        className="harness-settings"
        onSubmit={(e) => {
          e.preventDefault();
          if (!validPort || busy) return;
          void send(
            { type: "configure", enabled: state.enabled, port: number },
            "The port is saved.",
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
                e.target.checked
                  ? "Hub reads from Agent Lookout now."
                  : "Hub has stopped reading from it.",
              )
            }
          />
          Show sessions from Agent Lookout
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
          onClick={() => void send({ type: "refresh" }, "This is up to date.")}
        >
          Read now
        </button>
      </form>
      <p className={`harness-state ${state.state}`}>
        {state.state === "ok"
          ? `Agent Lookout${state.version ? ` ${state.version}` : ""} answers on port ${state.port}. Hub last read from it at ${clock(state.checkedAt ?? now)}.`
          : describe[state.state](state.port)}
        {!validPort && " A port is a number from 1024 to 65535."}
      </p>
      <div role="status">{message}</div>
      {machines.length > 0 && (
        <>
          <h3>Other computers</h3>
          <div className="machine-cards">
            {machines.map((s) => (
              <article key={s.id} aria-label={`${s.machine}, ${s.label}`}>
                <div className="row">
                  <b>{s.machine}</b>
                  <span className={`tile-status${s.state === "ok" ? "" : " wait"}`}>
                    {sourceWords[s.state] ?? s.state}
                  </span>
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
          <h3>What Hub can see of each program</h3>
          <table className="capabilities" aria-label="What Hub can see of each program">
            <thead>
              <tr>
                <th>Program</th>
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
                    {s.machine ? <small> on {s.machine}</small> : null}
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
      <h3>How sessions are linked</h3>
      <dl className="link-rules">
        {(Object.keys(ruleWords) as SessionLink["by"][]).map((by) => (
          <div key={by}>
            <dt>{ruleWords[by]}</dt>
            <dd>{counts[by]}</dd>
          </div>
        ))}
      </dl>
      <h3>Sessions you linked</h3>
      {!manual.length ? (
        <p className="note">
          You haven't linked any yourself. Choose a session on the page with all of them, and you
          can link it there.
        </p>
      ) : (
        <ul className="manual-links" aria-label="Sessions you linked">
          {manual.map(([id, l]) => {
            const project = titles.get(l.projectId);
            const key = l.itemId && project ? itemKeys(project).get(l.itemId) : undefined;
            const name = names.get(id) ?? "A session that isn't there any more";
            return (
              <li key={id}>
                <span>
                  <b>{name}</b> is linked to {key ? `${key}, ` : ""}
                  {project?.title ?? "a project that isn't in Hub any more"}
                </span>
                <button
                  type="button"
                  className="text-link"
                  disabled={busy || !names.has(id)}
                  aria-label={`Remove link for ${name}`}
                  onClick={() =>
                    void send({ type: "link", sessionId: id, link: null }, "The link is removed.")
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
        Other agents can show up here too, because Agent Lookout also reads what other programs
        write into its folder.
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
  keys: ReadonlyMap<string, string>;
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
                  {keys.get(h.itemId) ?? "Open issue"}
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
  key: () => "its branch or name has the issue number in it",
  id: () => "its branch or name has the start of the issue's ID in it",
  folder: () => "its folder belongs to the project",
  manual: () => "you linked it",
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
  const clockOrDash = (t: number | null | undefined) => (t ? clock(t) : "Unknown");
  return (
    <div className={`session-details${p.needsYou ? " waiting" : ""}`}>
      <div className="row">
        <b>{s.name}</b>
        <span className={`tile-status${p.needsYou ? " wait" : ""}`}>{p.text}</span>
      </div>
      <dl>
        <dt>Program</dt>
        <dd>{harness}</dd>
        {s.model && (
          <>
            <dt>Model</dt>
            <dd>{s.model}</dd>
          </>
        )}
        <dt>Computer</dt>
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
        <dd>{link ? `Yes, because ${linkReason[link.by]()}` : "No"}</dd>
        <dt>Started</dt>
        <dd>{clockOrDash(s.startedAt)}</dd>
        {s.statusSince && (
          <>
            <dt>Like this since</dt>
            <dd>
              {clock(s.statusSince)}
              {s.lastWriteAt && now - s.lastWriteAt > 60_000
                ? `, last wrote something at ${clock(s.lastWriteAt)}`
                : ""}
            </dd>
          </>
        )}
      </dl>
      {s.waitingText && (
        <>
          <small>What it asks, in the words of {harness}</small>
          <pre className="waiting-text">{s.waitingText}</pre>
        </>
      )}
      {p.needsYou && (
        <small className="quiet">
          {`Answer it in ${s.surface ? surfaceLabel[s.surface] : harness}${s.machine ? ` on ${s.machine}` : ""}.`}
        </small>
      )}
    </div>
  );
}
