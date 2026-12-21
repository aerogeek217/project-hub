import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type ContextResult,
  contextResult,
  type DroppedNote,
} from "../../packages/contracts/context";
import {
  type InboxRequest,
  type InboxResult,
  inboxResult,
  type PendingRequest,
} from "../../packages/contracts/inbox";
import { display } from "../../packages/contracts/preferences";
import type { WorkInput } from "../../packages/contracts/work";
import { type OwnerRow, ownerRows } from "../../packages/core/attention";
import { changesRequested } from "../../packages/core/control";
import { localDay } from "../../packages/core/work";
import { load, submitWork } from "./catalog";
import { Markdown } from "./Markdown";
import { Config } from "./Settings";

export const inboxTabs = [
  { id: "approvals", label: "Approvals" },
  { id: "reviews", label: "Reviews" },
  { id: "handoffs", label: "Handoffs" },
  { id: "revisits", label: "Revisits" },
  { id: "all", label: "All" },
] as const;
export type InboxTab = (typeof inboxTabs)[number]["id"];
const pollMs = 2000;

/**
 * Agent requests held by the desktop (ADR 0032), polled while a window is open.
 * The demo has no agents, so it has no approvals.
 */
export function useInbox() {
  const [pending, setPending] = useState<PendingRequest[]>([]);
  const [drops, setDrops] = useState<DroppedNote[]>([]);
  const [error, setError] = useState(false);
  const available = !!window.portfolio?.inbox;
  const folder = !!window.portfolio?.context;
  /** Notes dropped in the context folder's handoffs folders (ADR 0037, B43). */
  async function note(
    request: { type: "status" } | { type: "accept" | "dismiss"; id: string },
  ): Promise<ContextResult | undefined> {
    try {
      const result = contextResult.parse(await window.portfolio?.context?.(request));
      setDrops(result.state.drops);
      return result;
    } catch {
      return undefined;
    }
  }
  const noting = useRef(note);
  noting.current = note;
  useEffect(() => {
    if (!folder) return;
    void noting.current({ type: "status" });
    const timer = setInterval(() => void noting.current({ type: "status" }), pollMs * 2);
    return () => clearInterval(timer);
  }, [folder]);
  async function send(request: InboxRequest): Promise<InboxResult | undefined> {
    try {
      const result = inboxResult.parse(await window.portfolio?.inbox?.(request));
      setPending(result.state.pending);
      setError(false);
      return result;
    } catch {
      setError(true);
      return undefined;
    }
  }
  const sending = useRef(send);
  sending.current = send;
  useEffect(() => {
    if (!available) return;
    void sending.current({ type: "list" });
    const timer = setInterval(() => void sending.current({ type: "list" }), pollMs);
    return () => clearInterval(timer);
  }, [available]);
  return { pending, drops, error, send, note, available };
}

export function useOwnerRows(projects: Project[] | undefined) {
  const [day, setDay] = useState(() => localDay(new Date()));
  useEffect(() => {
    const timer = setInterval(() => setDay(localDay(new Date())), 60_000);
    return () => clearInterval(timer);
  }, []);
  // Recomputed when the day changes, so a revisit due today appears.
  return useMemo(() => ownerRows(projects ?? [], new Date()), [projects, day]);
}

type Row =
  | { kind: "approval"; id: string; request: PendingRequest }
  | { kind: "drop"; id: string; note: DroppedNote }
  | OwnerRow;
const tabOf: Record<Row["kind"], InboxTab> = {
  approval: "approvals",
  drop: "handoffs",
  // Questions show under All until the page has tabs for them; checks sit with reviews (B60).
  decide: "all",
  verify: "reviews",
  review: "reviews",
  handoff: "handoffs",
  revisit: "revisits",
};
const kindLabel: Record<Row["kind"], string> = {
  approval: "Approval",
  drop: "Dropped note",
  decide: "Decide",
  verify: "Verify",
  review: "Review",
  handoff: "Handoff",
  revisit: "Revisit",
};

export function age(from: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - from) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}
function since(row: Row, now: number) {
  if (row.kind === "approval") return age(row.request.created, now);
  if (row.kind === "drop") return age(row.note.receivedAt, now);
  if (!row.since) return "";
  return row.kind === "revisit" ? `since ${row.since}` : age(Date.parse(row.since), now);
}
const said = {
  approved: "Approved. The agent's request goes ahead.",
  cancelled: "Cancelled at the confirmation. The request is still waiting.",
  denied: "Denied. The agent was told.",
  gone: "This request is no longer waiting.",
} as const;
const noted = {
  accepted: "Accepted. The note is recorded and its file moved to done/.",
  dismissed: "Dismissed. Its file was moved to done/ and nothing was recorded.",
  gone: "This note changed or is no longer in the folder. Hub reads it again shortly.",
  failed: "Could not record the note. It is still waiting.",
} as const;
const workErrors: Record<string, string> = {
  claimed: "An agent holds this item. Open it to release the claim, or wait for its lease to end.",
  conflict: "This project changed. It has been reloaded; try again.",
  invalid: "This item can no longer be changed that way.",
  held: "This item is on hold. Open it to lift the hold first.",
  reserved: "Another item holds the files this one writes. Open it to see which.",
  unscoped: "This project needs to know what the work writes. Open the item and fill in Writes.",
};

export function Inbox({
  projects,
  inbox,
  rows: owner,
  refresh,
  open,
  openSessions,
  sessionsWaiting,
  tab,
  choose,
  crumbs,
  id,
}: {
  projects: Project[];
  inbox: ReturnType<typeof useInbox>;
  rows: OwnerRow[];
  refresh: (projects: Project[]) => void;
  open: (p: Project, item?: string) => void;
  openSessions: () => void;
  sessionsWaiting: number;
  tab: InboxTab;
  choose: (tab: InboxTab) => void;
  crumbs: React.ReactNode;
  /** The row to open with, selected and focused (B58). */
  id?: string;
}) {
  const prefs = useContext(Config);
  const [selected, select] = useState<string | undefined>(id);
  const [message, say] = useState("");
  const [denying, setDenying] = useState<string>();
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  const all: Row[] = [
    ...inbox.pending.map((request) => ({ kind: "approval" as const, id: request.id, request })),
    ...inbox.drops.map((note) => ({ kind: "drop" as const, id: `drop:${note.id}`, note })),
    ...owner,
  ];
  const rows = tab === "all" ? all : all.filter((r) => tabOf[r.kind] === tab);
  const current = rows.find((r) => r.id === selected) ?? rows[0];
  const projectOf = (row: Row) =>
    row.kind === "approval"
      ? projects.find((p) => p.id === row.request.projectId)
      : row.kind === "drop"
        ? projects.find((p) => p.id === row.note.projectId)
        : projects.find((p) => p.id === row.project.id);
  /** Accept records the note with the ordinary work commands; dismiss records nothing. */
  async function handleNote(row: Row, accept: boolean) {
    if (row.kind !== "drop" || busy) return;
    setBusy(true);
    const result = await inbox.note({ type: accept ? "accept" : "dismiss", id: row.note.id });
    setBusy(false);
    say(result?.outcome ? noted[result.outcome] : "Could not reach Hub. Try again.");
    if (result?.outcome === "accepted") {
      try {
        refresh(await load());
      } catch {
        // The next load shows it.
      }
    }
  }

  async function work(p: Project, action: WorkInput, done: string) {
    setBusy(true);
    try {
      const result = await submitWork(p, action);
      if (result.ok) {
        refresh(projects.map((row) => (row.id === p.id ? result.project : row)));
        say(done);
        return true;
      }
      say(workErrors[result.reason] ?? "Could not save. Check available storage.");
      if (result.reason === "conflict") refresh(await load());
      return false;
    } catch {
      say("Could not save. Reload to check the catalog.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function approve(row: Row) {
    if (busy) return;
    if (row.kind === "drop") await handleNote(row, true);
    else if (row.kind === "approval") {
      setBusy(true);
      say("Waiting for the confirmation…");
      const result = await inbox.send({ type: "approve", id: row.id });
      setBusy(false);
      say(result?.outcome ? said[result.outcome] : "Could not reach Hub. Try again.");
    } else if (row.kind === "review" && row.item) {
      // Only the stage moves, so nothing of the item has to be resent (B73).
      await work(
        row.project,
        { type: "close", id: row.item.id },
        `Marked ${row.key ?? row.item.title} done.`,
      );
    }
  }
  function startDeny(row: Row) {
    if (row.kind === "drop") {
      void handleNote(row, false);
      return;
    }
    if (row.kind !== "approval" && row.kind !== "review") return;
    setDenying(row.id);
    setComment("");
  }
  async function deny(row: Row) {
    if (busy) return;
    if (row.kind === "approval") {
      setBusy(true);
      const result = await inbox.send({
        type: "deny",
        id: row.id,
        comment: comment.trim() || undefined,
      });
      setBusy(false);
      say(result?.outcome ? said[result.outcome] : "Could not reach Hub. Try again.");
      setDenying(undefined);
    } else if (row.kind === "review" && row.item && comment.trim()) {
      if (
        await work(
          row.project,
          // Back to Doing with the reason, for its worker to claim (B73).
          { type: "return", id: row.item.id, note: `${changesRequested} ${comment.trim()}` },
          `Asked for changes on ${row.key ?? row.item.title}.`,
        )
      )
        setDenying(undefined);
    }
  }
  async function snooze(row: Row) {
    if (row.kind !== "revisit" || busy) return;
    const p = row.project;
    const today = localDay(new Date());
    const from =
      p.revisitDate && p.revisitDate > today ? new Date(`${p.revisitDate}T12:00:00`) : new Date();
    await work(p, { type: "snooze", date: localDay(from, 7) }, `Snoozed ${p.title} for 7 days.`);
  }
  function openRow(row: Row) {
    const p = projectOf(row);
    if (!p) return;
    if (row.kind === "drop") open(p, row.note.itemId);
    else open(p, row.kind === "approval" || row.kind === "revisit" ? undefined : row.item?.id);
  }
  function move(from: HTMLElement, step: number) {
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>(".inbox-row") ?? [])];
    const next = buttons[buttons.indexOf(from as HTMLButtonElement) + step];
    next?.focus();
    next?.click();
  }
  const counts = (id: InboxTab) =>
    id === "all" ? all.length : all.filter((r) => tabOf[r.kind] === id).length;
  return (
    <section className="page inbox" aria-label="Requests">
      <div className="row inbox-head">
        {crumbs}
        <nav aria-label="Request filters">
          {inboxTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tab === t.id}
              onClick={() => choose(t.id)}
            >
              {t.label} <span>{counts(t.id)}</span>
            </button>
          ))}
        </nav>
      </div>
      {sessionsWaiting > 0 && (
        <p className="inbox-sessions">
          {sessionsWaiting} harness {sessionsWaiting === 1 ? "session needs" : "sessions need"} you.
          Hub answers only Claude Code permission requests, when answering is on.{" "}
          <button type="button" className="link" onClick={openSessions}>
            Open Sessions
          </button>
        </p>
      )}
      {inbox.error && (
        <p role="alert">Could not read held agent requests. Hub keeps them until they expire.</p>
      )}
      <p className="inbox-keys">
        <kbd>j</kbd> <kbd>k</kbd> move · <kbd>a</kbd> approve · <kbd>d</kbd> deny · <kbd>e</kbd>{" "}
        snooze · <kbd>Enter</kbd> open
      </p>
      <small role="status" className="inbox-message">
        {message}
      </small>
      {!rows.length ? (
        <p className="empty">Nothing is waiting on you here.</p>
      ) : (
        <div className="inbox-body">
          <ul
            className="inbox-list"
            ref={list}
            aria-label={inboxTabs.find((t) => t.id === tab)?.label}
          >
            {rows.map((row) => {
              const p = projectOf(row);
              const key =
                row.kind === "approval" ? null : row.kind === "drop" ? row.note.key : row.key;
              return (
                <li key={row.id}>
                  <button
                    type="button"
                    className="inbox-row"
                    data-kind={row.kind}
                    data-initial-focus={row.id === id || undefined}
                    aria-current={current?.id === row.id ? "true" : undefined}
                    onClick={() => select(row.id)}
                    onFocus={() => select(row.id)}
                    onKeyDown={(event) => {
                      if (event.ctrlKey || event.metaKey || event.altKey) return;
                      const k = event.key;
                      if (k === "j" || k === "ArrowDown") move(event.currentTarget, 1);
                      else if (k === "k" || k === "ArrowUp") move(event.currentTarget, -1);
                      else if (k === "a") void approve(row);
                      else if (k === "d") startDeny(row);
                      else if (k === "e") void snooze(row);
                      else if (k === "Enter") openRow(row);
                      else return;
                      event.preventDefault();
                    }}
                  >
                    <span className="inbox-kind">{kindLabel[row.kind]}</span>
                    <span className="inbox-main">
                      <strong>
                        {row.kind === "approval"
                          ? row.request.message
                          : row.kind === "drop"
                            ? row.note.file
                            : row.title}
                      </strong>
                      <small>
                        {[
                          p?.title ??
                            (row.kind === "approval"
                              ? row.request.project
                              : row.kind === "drop"
                                ? row.note.project
                                : null),
                          key,
                          row.kind === "approval"
                            ? row.request.agent
                            : row.kind === "drop"
                              ? "Author unverified"
                              : row.requester,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                      <span className="inbox-line">
                        {row.kind === "approval"
                          ? row.request.action
                          : row.kind === "drop"
                            ? row.note.text.split(/\r?\n/, 1)[0]
                            : row.line}
                      </span>
                    </span>
                    <span className="inbox-age">{since(row, now)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {current && (
            <aside className="inbox-detail" aria-label="Details">
              {current.kind === "approval" ? (
                <>
                  <h2>{current.request.message}</h2>
                  <dl>
                    <dt>Agent</dt>
                    <dd>{current.request.agent}</dd>
                    <dt>Action</dt>
                    <dd>{current.request.action}</dd>
                    <dt>Project</dt>
                    <dd>{current.request.project ?? "None named"}</dd>
                    <dt>Waiting</dt>
                    <dd>{age(current.request.created, now)}</dd>
                    <dt>Expires</dt>
                    <dd>in {age(now, current.request.expires)}</dd>
                  </dl>
                  <h3>What the confirmation will show</h3>
                  <pre className="inbox-request">{current.request.detail || "No details."}</pre>
                  <p className="hint">
                    Approve opens the native confirmation. Nothing happens unless you confirm there.
                  </p>
                </>
              ) : current.kind === "drop" ? (
                <>
                  <h2>{current.note.file}</h2>
                  <dl>
                    <dt>Project</dt>
                    <dd>{current.note.project}</dd>
                    <dt>About</dt>
                    <dd>{current.note.key ?? "No item named: accepting adds a To do issue"}</dd>
                    <dt>Author</dt>
                    <dd>Unverified: anyone who can write to the folder</dd>
                    <dt>Size</dt>
                    <dd>{current.note.size.toLocaleString()} bytes</dd>
                  </dl>
                  <h3>Note text</h3>
                  {current.note.text ? (
                    <Markdown className="inbox-note" text={current.note.text} />
                  ) : (
                    <p>Empty note.</p>
                  )}
                  <p className="hint">
                    Accept records it as a labelled{" "}
                    {current.note.key ? "comment on the item" : "new issue"}. Both move the file to
                    done/.
                  </p>
                </>
              ) : current.kind === "revisit" ? (
                <>
                  <h2>{current.project.title}</h2>
                  <dl>
                    <dt>Revisit</dt>
                    <dd>{current.project.revisitDate}</dd>
                    <dt>Status</dt>
                    <dd>{display(prefs.statuses, current.project.status)}</dd>
                  </dl>
                  {current.project.nextAction && (
                    <p>
                      Next action: <Markdown inline text={current.project.nextAction} />
                    </p>
                  )}
                  {current.project.resumeConditions && (
                    <p>Resume when: {current.project.resumeConditions}</p>
                  )}
                </>
              ) : (
                <>
                  <h2>
                    {current.key && <span className="key">{current.key}</span>} {current.title}
                  </h2>
                  <dl>
                    <dt>Project</dt>
                    <dd>{current.project.title}</dd>
                    <dt>
                      {current.kind === "decide"
                        ? "Asked by"
                        : current.kind === "handoff"
                          ? "Handed over by"
                          : "Sent by"}
                    </dt>
                    <dd>{current.requester ?? "Unknown"}</dd>
                    {current.kind === "handoff" && (
                      <>
                        <dt>Now with</dt>
                        <dd>{current.item?.worker?.name}</dd>
                      </>
                    )}
                  </dl>
                  <p className="inbox-note">{current.line}</p>
                </>
              )}
              <div className="actions">
                {current.kind === "approval" && (
                  <>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy || current.request.confirming}
                      onClick={() => void approve(current)}
                    >
                      Approve…
                    </button>
                    <button type="button" disabled={busy} onClick={() => startDeny(current)}>
                      Deny…
                    </button>
                  </>
                )}
                {current.kind === "review" && (
                  <>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={() => void approve(current)}
                    >
                      Mark done
                    </button>
                    <button type="button" disabled={busy} onClick={() => startDeny(current)}>
                      Request changes…
                    </button>
                  </>
                )}
                {current.kind === "drop" && (
                  <>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={() => void handleNote(current, true)}
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleNote(current, false)}
                    >
                      Dismiss
                    </button>
                  </>
                )}
                {current.kind === "revisit" && (
                  <button type="button" disabled={busy} onClick={() => void snooze(current)}>
                    Snooze 7 days
                  </button>
                )}
                {projectOf(current) && (
                  <button type="button" onClick={() => openRow(current)}>
                    Open
                  </button>
                )}
              </div>
              {denying === current.id && (
                <form
                  className="inbox-deny"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void deny(current);
                  }}
                >
                  <label>
                    {current.kind === "approval"
                      ? "Comment for the agent (optional)"
                      : "What needs to change"}
                    <textarea
                      // biome-ignore lint/a11y/noAutofocus: the field opens on request, from d or Deny.
                      autoFocus
                      maxLength={1000}
                      required={current.kind === "review"}
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.preventDefault();
                          setDenying(undefined);
                        }
                      }}
                    />
                  </label>
                  <div className="actions">
                    <button type="submit" className="danger" disabled={busy}>
                      {current.kind === "approval" ? "Deny" : "Send back"}
                    </button>
                    <button type="button" onClick={() => setDenying(undefined)}>
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </aside>
          )}
        </div>
      )}
    </section>
  );
}
