import { useContext, useMemo } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { requestRowId, spotRowOn } from "../../packages/core/checks";
import { leftWaiting, ownersNow } from "../../packages/core/coordinatorPage";
import { type InboxRow, inboxRows } from "../../packages/core/inboxPage";
import { rowsOf } from "../../packages/core/issueStands";
import { heldLine } from "../../packages/core/levelPage";
import { type NeedKind, type NeedRow, waitingId } from "../../packages/core/now";
import { startLine } from "../../packages/core/planPage";
import { quoted } from "../../packages/core/requests";
import { waitsInTriage } from "../../packages/core/tiers";
import { type Waiting, waitsFor } from "../../packages/core/topics";
import { triageRows } from "../../packages/core/triagePage";
import { asksIn, type Told, waitsOn } from "../../packages/core/whatNext";
import { workspace } from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { useMarkRead } from "./IssueTalk";
import type { Asks } from "./IssueView";
import { firstClick } from "./press";
import { Said } from "./Said";
import { Config, useNames } from "./Settings";
import { useStandard } from "./useNow";
import type { Topics } from "./useTopics";
import { Checked, Connected, InMessages } from "./Waiting";
import { WhatItIs } from "./WhatNext";

/** What waits is a session of a program or a note, which no project has. */
const asksElse = ({ kind }: NeedRow): Told => ({
  text:
    kind === "note"
      ? "A note someone left for you."
      : "A session that works on this is waiting for you.",
  names: [],
});
const none: InboxRow[] = [];
/**
 * What was written to the owner on an issue, with the way to it there. A question gets a form to
 * answer (B150). What only has to be read is cleared with the button, and its text leads to it (B184).
 */
export function useWritten(topics: Topics, marked?: () => void) {
  const answers = useAnswerDesk();
  const markRead = useMarkRead(topics);
  return (project: Project, item: string, waiting: Waiting) => {
    const { discussion: topic, message, event } = waiting;
    const question = asksIn(event);
    const talk = { topic, message, ...(question ? { reply: true as const } : {}) };
    const there = () => answers.open(project.id, { talk, on: item, label: "Open" });
    if (question) return { label: "Answer", go: there };
    return {
      label: "Mark as read",
      go: async () => {
        if (await markRead(project, item, waiting)) marked?.();
      },
      quote: { text: quoted(waiting.line), go: there },
    };
  };
}
/** What the way to where the owner answers is called. */
export const goWords: Partial<Record<NeedKind, string>> = {
  ...{ decide: "Answer", verify: "Review", review: "Review", plan: "Read the plan" },
};

/** What an issue or an epic waits for the owner with, in the words of the Inbox (B139). */
export function useAsks({
  project,
  item,
  needs,
  openNeed,
  now,
  topics,
  marked,
}: {
  project: Project | undefined;
  item: Item | undefined;
  /** What needs the owner, and the way to a row of it. */
  needs: readonly NeedRow[];
  openNeed: (row: NeedRow) => void;
  now: number;
  topics: Topics;
  /** They marked a message as read here, so the button for that goes. */
  marked: () => void;
}) {
  const prefs = useContext(Config);
  const there = useContext(Connected);
  const coordinator = useContext(Checked);
  const names = useNames();
  const standard = useStandard(project ? [project] : [], prefs.review, now);
  /** Its row in triage, while it waits there. */
  const entry = useMemo(
    () =>
      project && item && waitsInTriage(item)
        ? triageRows([project], { standard, there })
            .flatMap((row) => (row.kind === "entry" ? [row] : []))
            .find((row) => row.item.id === item.id)
        : undefined,
    [project, item, standard, there],
  );
  // What a new bug or an idea asks is what the panel itself asks below, so nothing leads away from there.
  const waiting = useContext(InMessages);
  const writtenOn = useWritten(topics, marked);
  const own = needs.filter(
    (row) =>
      row.projectId === project?.id && item && row.itemId === item.id && row.kind !== "triage",
  );
  const asksIt = ({ id }: NeedRow) =>
    waiting.some((one) => waitingId(one) === id && waitsFor(one) === "asks");
  // A check or a question, before something that only names them.
  const need = own.find(({ kind }) => goWords[kind]) ?? own.find(asksIt) ?? own[0];
  const {
    is,
    asked,
    all = none,
  } = useMemo(() => {
    if (!project || !item) return {};
    const projects = [project];
    const review = prefs.review;
    const left = leftWaiting(projects, { standard: review, coordinator, now });
    const owners = ownersNow(projects, { standard: review, there, now });
    const triage = entry ? [entry] : [];
    const discussions = waiting.filter((one) => one.projectId === project.id && one.item);
    const at = { projects, triage, left, owners, discussions };
    const open = spotRowOn(project, item.id);
    const rows = inboxRows({ ...at, standard: review, there, now, open });
    // The one the button leads to, before any other.
    const first = rows.filter(({ id }) => id === need?.id);
    const is = waitsOn([...first, ...rows], item.id, { standard, there });
    return { is, asked: first.length ? is : undefined, all: rowsOf(rows, item.id) };
  }, [project, item, entry, prefs.review, standard, there, coordinator, now, need?.id, waiting]);
  /** What waits in the messages on it, which they read and answer right there (B150). */
  const written = waiting.find((one) => waitingId(one) === need?.id);
  const talk = project && item && written && writtenOn(project, item.id, written);
  const holds = !!project && !!item?.heldFor && need?.id === requestRowId(project, item.heldFor);
  const asks: Asks | undefined = project &&
    item &&
    need && {
      id: need.id,
      ...{ holds, plan: need.kind === "plan" },
      is: asked ?? asksElse(need),
      // What stops until they answer, or else the question itself.
      more:
        need.kind === "plan"
          ? startLine(project, item, workspace(project).items, {
              ...standard,
              names,
            })?.text
          : holds
            ? heldLine(project, item)
            : need.kind === "decide"
              ? quoted(need.title)
              : written && quoted(written.line),
      go: talk ? talk.label : (goWords[need.kind] ?? "Open in Inbox"),
      open: talk ? talk.go : () => openNeed(need),
      there: talk?.quote?.go,
    };
  return { entry, is, asks, rows: all, writtenOn };
}

/** That it waits for the owner, said once: what it is, and the way to where they answer it. */
export const AsksLine = ({
  asks: { is, more, go, open, there },
  item,
  id,
}: {
  asks: Asks;
  item: string;
  /** For what is described by it. */
  id: string;
}) => (
  <div className="panel-asks" data-tone="wait">
    <div>
      <WhatItIs is={is} id={id} />
      {more && (
        <p>
          {there ? (
            <button type="button" className="text-link" onClick={there}>
              {more}
            </button>
          ) : (
            <Said text={more} />
          )}
        </p>
      )}
    </div>
    <button
      type="button"
      className="primary"
      data-nav={`asks:${item}`}
      onClick={firstClick(() => void open())}
    >
      {go}
    </button>
  </div>
);
