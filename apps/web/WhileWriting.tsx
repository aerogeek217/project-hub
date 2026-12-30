import { X } from "lucide-react";
import { type RefObject, useContext, useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { entrySaid, ofItem } from "../../packages/core/activity";
import { editSaid } from "../../packages/core/onNewest";
import { nameList } from "../../packages/core/runningWork";
import { nameOf } from "../../packages/core/triagePage";
import type { Asks } from "./IssueView";
import { Markdown } from "./Markdown";
import { Named } from "./Said";
import { Config } from "./Settings";
import { useNotes } from "./useNotes";
import { Line } from "./WhatNext";

/** What agents did on an issue after a revision. What the owner did, they know. */
const byAgents = (p: Project, id: string | undefined, after: number) =>
  p.history
    .filter(({ revision, actor }) => revision > after && actor === "Agent")
    .filter(ofItem)
    .filter(({ work }) => work.item.id === id);
/** So many of the changes are said. The rest is in Activity. */
const most = 5;

/**
 * What agents changed on an issue while the owner writes about it (B141, W21). The panel shows all
 * of it at once, and what they write stays as it is, so this only says what is new in it.
 */
export function useNews(project: Project | undefined, id: string | undefined, writes: boolean) {
  const at = project?.revision ?? 0;
  /** Everything up to here was there before they began to write, or they have read about it. */
  const from = useRef(at);
  const [, draw] = useState(0);
  useEffect(() => {
    if (!writes) from.current = at;
  });
  const missed = project && writes ? byAgents(project, id, from.current) : [];
  return {
    missed,
    close: () => {
      from.current = at;
      draw((n) => n + 1);
    },
  };
}

/** That the issue began to wait for the owner while the line that says so is out of their sight. */
function useOutOfSight(box: RefObject<HTMLElement | null>, asks: Asks | undefined) {
  const [hidden, hide] = useState(false);
  /** What it waited for as it came on the screen, or since the owner saw it. */
  const known = useRef(asks?.id);
  const id = asks?.id;
  useEffect(() => {
    if (!id) known.current = undefined;
    const panel = box.current?.closest("aside");
    const line = panel?.querySelector(".panel-asks");
    if (!id || id === known.current || !panel || !line) return hide(false);
    const watch = new IntersectionObserver(
      ([is]) => {
        if (is?.isIntersecting) known.current = id;
        hide(known.current !== id);
      },
      { root: panel, rootMargin: "-56px 0px 0px 0px", threshold: 0.6 },
    );
    watch.observe(line);
    return () => watch.disconnect();
  }, [id, box]);
  return hidden;
}

/** What came for the issue while the owner has it open, below it, where it moves nothing they read. */
export function WhileWriting({
  project,
  news: { missed, close },
  asks,
}: {
  project: Project;
  news: ReturnType<typeof useNews>;
  asks: Asks | undefined;
}) {
  const box = useRef<HTMLDivElement>(null);
  const words = useContext(Config);
  const waits = useOutOfSight(box, asks) && asks;
  const shows = missed.length > 0 || !!waits;
  // It lies over the end of the panel, and never over what they type in.
  useEffect(() => {
    const at = document.activeElement;
    if (shows && box.current?.closest("aside")?.contains(at))
      at?.scrollIntoView({ block: "nearest" });
  }, [shows]);
  const shown = missed.slice(-most);
  const noteOf = useNotes(
    project.id,
    shown.map(({ revision, work }) => ({ revision, note: work.note })),
  );
  const names = [...new Set(missed.map(({ agent }) => agent ?? "an agent"))];
  const rest = missed.length - most;
  return (
    <div className="panel-news" ref={box} role="status" data-frame>
      {waits && (
        <p className="panel-waits" data-tone="wait">
          <b>
            <Line is={waits.is} />
          </b>{" "}
          <button type="button" className="text-link" onClick={waits.open}>
            {waits.go}
          </button>
        </p>
      )}
      {missed.length > 0 && (
        <>
          <button type="button" aria-label="Close this message" onClick={close}>
            <X size={15} aria-hidden="true" />
          </button>
          <p>
            <Named
              text={`${nameList(names, 2)} changed this while you were writing:`}
              name={names}
            />
          </p>
          <ul>
            {shown.map((entry) => {
              const said = entrySaid(entry, (id) => nameOf(project, id), undefined, project);
              const text = editSaid(project, entry, words) ?? said.text;
              const note = noteOf({ revision: entry.revision, note: entry.work.note });
              return (
                <li key={entry.revision}>
                  <Named text={`${text}.`} name={said.names} />
                  {note && <Markdown text={note} />}
                </li>
              );
            })}
          </ul>
          {rest > 0 && <p>{rest === 1 ? "1 more is" : `${rest} more are`} in History.</p>}
        </>
      )}
    </div>
  );
}
