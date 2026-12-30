import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { agentWrote, changedBy } from "../../packages/core/newer";
import { type Request, requests } from "../../packages/core/requests";
import { agoFrom } from "./time";

/**
 * The owner never answers something they haven't seen (B141, W21). What they read stays when an
 * agent changes it. Beside the buttons stands who changed it and the way to what is there now, and
 * until they take that way the buttons do nothing.
 */

/**
 * What the owner read, as it was last, until they ask for what is there now. `key` says what of it
 * they answer, and is empty when there is nothing to answer.
 */
export function useAsRead<T>(now: T, key: string) {
  const [read, setRead] = useState({ key, again: false });
  const newer = !!read.key && !!key && read.key !== key;
  const value = useRef(now);
  useLayoutEffect(() => {
    if (newer) return;
    value.current = now;
    if (read.key !== key) setRead({ key, again: false });
  });
  return {
    value: newer ? value.current : now,
    newer,
    /** They have asked for a newer one, which this is. */
    again: read.again,
    show: () => setRead({ key, again: true }),
  };
}

/** The buttons that answer. What only shows something, such as a fold or a link, keeps working. */
const answering =
  ":is([type=submit], [data-answer], [data-refuse], [data-gives], .actions button):is(button)";
/** What stands among them and answers nothing, such as Show it. */
const free = "[data-free]";

export type Stop = {
  text: ReactNode;
  /** To what is there now. Undefined when nothing is. */
  show?: (() => void) | undefined;
  /** What that is called, unless it is Show it. */
  label?: string;
  /** The row of the Inbox that it leads to. */
  next?: string;
  /** Who did what, for when the page itself has gone from an empty Inbox (B211). */
  said?: string;
};
/**
 * Why the buttons around it do nothing, and the way on. While there is a reason no button in its
 * `data-stops` answers, however it is pressed, and all of them stay where they are.
 */
export function StopLine({ stop }: { stop: Stop | undefined }) {
  const line = useRef<HTMLParagraphElement>(null);
  const on = !!stop;
  useLayoutEffect(() => {
    const at = line.current?.closest("[data-stops]");
    if (!on || !at) return;
    const had = new Map<Element, string | null>();
    const off = () => {
      for (const button of at.querySelectorAll(answering)) {
        if (button.closest(free) || button.getAttribute("aria-disabled") === "true") continue;
        if (!had.has(button)) had.set(button, button.getAttribute("aria-disabled"));
        button.setAttribute("aria-disabled", "true");
      }
    };
    off();
    const watch = new MutationObserver(off);
    watch.observe(at, { childList: true, subtree: true });
    const stop = (e: Event) => {
      const button = e.target instanceof Element && e.target.closest(answering);
      if (e.type === "click" && (!button || button.closest(free))) return;
      e.preventDefault();
      e.stopPropagation();
    };
    at.addEventListener("click", stop, true);
    at.addEventListener("submit", stop, true);
    return () => {
      watch.disconnect();
      at.removeEventListener("click", stop, true);
      at.removeEventListener("submit", stop, true);
      for (const [button, was] of had)
        if (was === null) button.removeAttribute("aria-disabled");
        else button.setAttribute("aria-disabled", was);
    };
  }, [on]);
  // It is there from the start, so what comes into it is read out.
  return (
    <p className="stop-line" aria-live="polite" data-free ref={line}>
      {stop && (
        <>
          <span>{stop.text}</span>{" "}
          {stop.show && (
            <button type="button" className="text-link" onClick={stop.show}>
              {stop.label ?? "Show it"}
            </button>
          )}
        </>
      )}
    </p>
  );
}

/**
 * The same for work that is answered without a request: `read` says which text they answer. What
 * the owner changed in it themselves they have seen.
 */
export function useSeen<T>(now: T, project: Project, item: string, read: string) {
  const [had, see] = useState({ read, at: project.revision });
  const byAgent = (agentWrote(project, item) ?? 0) > had.at;
  const newer = read !== had.read && byAgent;
  const value = useRef(now);
  useLayoutEffect(() => {
    if (newer) return;
    value.current = now;
    if (read !== had.read) see({ read, at: project.revision });
  });
  return {
    value: newer ? value.current : now,
    changed: newer ? changedBy(project, item, had.at) : undefined,
    see: () => see({ read, at: project.revision }),
  };
}

/** What the owner opened with Show it, by project and request, so it is marked as new. */
const opened = new Set<string>();
export const openedAsNew = (project: string, request: string) =>
  void opened.add(`${project}:${request}`);
/** That this is the newer one, and who sent it when. */
export function NewLine({ project, id, now }: { project: Project; id: string; now: number }) {
  const r = requests(project).get(id);
  if (!r || !opened.has(`${project.id}:${id}`)) return null;
  return <NewMark by={r.by.agent} at={r.at} now={now} />;
}
type Mark = Pick<Request, "at"> & { by?: string | undefined; now: number };
export const NewMark = ({ by, at, now }: Mark) => (
  <p className="new-line">
    <b>New</b>
    {by && (
      <>
        {" "}
        from <bdi>{by}</bdi>
      </>
    )}
    , {agoFrom(Date.parse(at), now)}
  </p>
);
