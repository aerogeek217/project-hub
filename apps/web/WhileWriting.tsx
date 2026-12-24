import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { entrySaid, ofItem } from "../../packages/core/activity";
import { nameList } from "../../packages/core/runningWork";
import { nameOf } from "../../packages/core/triagePage";
import { Markdown } from "./Markdown";
import { Named } from "./Said";

/** What agents did on an issue after a revision. What the owner did, they know. */
const byAgents = (p: Project, id: string | undefined, after: number) =>
  p.history
    .filter(({ revision, actor }) => revision > after && actor === "Agent")
    .filter(ofItem)
    .filter(({ work }) => work.item.id === id);
type Entries = ReturnType<typeof byAgents>;
/** So many of the changes are said. The rest is in Activity. */
const most = 5;

/**
 * An issue as the panel shows it (B141, W21): as it is now, unless an agent changes it while the
 * owner writes about it. Then it stays as they read it, and `news` says so until they ask for the
 * change. Until then a write goes by what they read, and Hub refuses it.
 */
export function useAsRead(project: Project | undefined, id: string | undefined, writes: boolean) {
  const had = useRef(project);
  /** The owner has asked to see everything up to here. */
  const [seen, see] = useState(0);
  const [shown, show] = useState<Entries>([]);
  const read = had.current;
  const missed = project && read ? byAgents(project, id, Math.max(read.revision, seen)) : [];
  const held = writes && missed.length > 0;
  const value = held ? read : project;
  useEffect(() => {
    had.current = value;
  });
  return {
    project: value,
    held,
    news: { project, missed: held ? missed : [], shown },
    /** Shows what came meanwhile, and says what it was. */
    show: () => {
      show(missed);
      see(project?.revision ?? 0);
    },
    /** Shows the project as it was read again. */
    reread: (p: Project) => see(p.revision),
    close: () => show([]),
  };
}

/** What came for the issue while the owner wrote, below it, where it moves nothing they read. */
export function WhileWriting({
  news: { project, missed, shown },
  show,
  close,
}: {
  news: ReturnType<typeof useAsRead>["news"];
  show: () => void;
  close: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const held = missed.length > 0;
  // It lies over the end of the panel, and never over what they type in.
  useEffect(() => {
    const at = document.activeElement;
    if (held && box.current?.closest("aside")?.contains(at))
      at?.scrollIntoView({ block: "nearest" });
  }, [held]);
  const names = [...new Set(missed.map(({ agent }) => agent ?? "an agent"))];
  const rest = shown.length - most;
  return (
    <div className="panel-news" ref={box} tabIndex={-1} role="status">
      {held ? (
        <p>
          <Named text={`${nameList(names, 2)} changed this while you were writing.`} name={names} />{" "}
          <button
            type="button"
            className="text-link"
            onClick={() => {
              show();
              // The button is gone then, and what it showed is in its place.
              box.current?.focus({ preventScroll: true });
            }}
          >
            Show the change
          </button>
        </p>
      ) : (
        project &&
        shown.length > 0 && (
          <>
            <button type="button" aria-label="Close this message" onClick={close}>
              <X size={15} aria-hidden="true" />
            </button>
            <p>What changed while you were writing:</p>
            <ul>
              {shown.slice(-most).map((entry) => {
                const { text, names } = entrySaid(entry, (id) => nameOf(project, id));
                return (
                  <li key={entry.revision}>
                    <Named text={`${text}.`} name={names} />
                    {entry.work.note && <Markdown text={entry.work.note} />}
                  </li>
                );
              })}
            </ul>
            {rest > 0 && <p>{rest === 1 ? "1 more is" : `${rest} more are`} in Activity.</p>}
          </>
        )
      )}
    </div>
  );
}
