import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { type MessageRow, messageRows } from "../../packages/core/messages";
import { demo, discuss, discussed } from "./catalog";
import { KeyText } from "./KeyText";
import { Parts } from "./Said";
import { ProjectDot } from "./TopBar";
import { age } from "./time";

/** While another page is open, only the note in the menu needs it, which can wait a little. */
const restMs = 15_000;
type Read = Parameters<typeof messageRows>[0][number];

/**
 * The discussions of every project, read one project at a time, again when a project or an agent
 * moves on. `open` says that the page shows, which then keeps up at once.
 */
export function useMessages(projects: Project[] | undefined, changes: number, open: boolean) {
  const [read, setRead] = useState<Map<string, Read["result"]>>();
  const [failed, setFailed] = useState(false);
  const latest = useRef<Project[]>([]);
  latest.current = projects ?? [];
  const state = useRef({ busy: false, again: false, at: 0, live: true });
  const refresh = useCallback(async () => {
    const s = state.current;
    if (s.busy) {
      s.again = true;
      return;
    }
    s.busy = true;
    do {
      s.again = false;
      const next = new Map<string, Read["result"]>();
      let missed = false;
      for (const { id } of latest.current) {
        const result = await discuss({ type: "read", projectId: id });
        if (!s.live) {
          s.busy = false;
          return;
        }
        if (result.ok) next.set(id, result);
        else missed = true;
      }
      s.at = Date.now();
      // What could not be read keeps what was shown.
      setRead((had) => (missed ? new Map([...(had ?? []), ...next]) : next));
      setFailed(missed);
    } while (s.again);
    s.busy = false;
  }, []);
  const available = demo || !!window.portfolio?.discuss;
  const ids = projects?.map((p) => `${p.id}:${p.revision}`).join(" ");
  useEffect(() => {
    if (!available || !ids) return;
    const wait = open ? 0 : Math.max(0, state.current.at + restMs - Date.now());
    const timer = setTimeout(refresh, wait);
    return () => clearTimeout(timer);
  }, [available, ids, changes, open, refresh]);
  useEffect(() => {
    if (!available) return;
    const s = state.current;
    s.live = true;
    window.addEventListener(discussed, refresh);
    return () => {
      s.live = false;
      window.removeEventListener(discussed, refresh);
    };
  }, [available, refresh]);
  const rows = useMemo(
    () =>
      messageRows(
        (projects ?? []).flatMap((project) => {
          const result = read?.get(project.id);
          return result ? [{ project, result }] : [];
        }),
      ),
    [projects, read],
  );
  return { rows, failed, loading: available && !!projects?.length && !read, refresh };
}

/** Messages (W21): what agents and the owner discuss, across projects, newest first. */
export function Messages({
  rows,
  waiting,
  loading,
  failed,
  again,
  now,
  crumbs,
  open,
}: {
  rows: MessageRow[];
  /** The discussions that wait on the owner. */
  waiting: ReadonlySet<string>;
  loading: boolean;
  failed: boolean;
  again: () => void;
  now: number;
  crumbs: ReactNode;
  open: (row: MessageRow) => void;
}) {
  return (
    <section className="page messages" aria-label="Messages">
      <div className="messages-head">{crumbs}</div>
      {failed && (
        <p role="alert">
          Could not read all of the messages.{" "}
          <button type="button" className="text-link" onClick={again}>
            Try again
          </button>
        </p>
      )}
      {rows.length ? (
        <ul className="message-list" aria-label="Messages">
          {rows.map((row) => (
            // The subject's button lies over the whole row, and a key in the line over that.
            <li className="message-row" key={row.id}>
              <div className="message-main">
                <button
                  type="button"
                  className="message-open"
                  data-nav={`message:${row.id}`}
                  aria-describedby={`${row.id}-line ${row.id}-side`}
                  onClick={() => open(row)}
                >
                  <bdi>{row.subject}</bdi>
                </button>
                <p className="message-line" id={`${row.id}-line`}>
                  <bdi>{row.who}</bdi>:{" "}
                  <bdi>
                    <KeyText text={row.line} />
                  </bdi>
                </p>
                <small>
                  <ProjectDot id={row.project.id} /> <Parts parts={[row.project.title]} />
                </small>
              </div>
              <div className="message-side" id={`${row.id}-side`}>
                <small>{age(Date.parse(row.at), now)}</small>
                {waiting.has(row.id) && <b data-tone="wait">Waits on you</b>}
                {row.fresh > 0 && <b>{row.fresh} new</b>}
              </div>
            </li>
          ))}
        </ul>
      ) : loading ? (
        <p role="status">Reading messages…</p>
      ) : (
        !failed && (
          <p className="quiet">
            {demo
              ? "There are no messages in this demo. In the desktop app, what your agents discuss with each other and with you shows up here."
              : "There are no messages. What your agents discuss with each other and with you shows up here."}
          </p>
        )
      )}
    </section>
  );
}
