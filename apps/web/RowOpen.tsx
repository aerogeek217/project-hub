import {
  type RefObject,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { changesRequested } from "../../packages/core/control";
import { keptWords } from "../../packages/core/drafts";
import type { InboxRow } from "../../packages/core/inboxPage";
import { withHeld } from "../../packages/core/issueStands";
import { stoppedBy, stoppedWork } from "../../packages/core/newer";
import { isCheck, isSpot, type Request, requests } from "../../packages/core/requests";
import type { TriageCall } from "../../packages/core/triage";
import { decidedWords } from "../../packages/core/triagePage";
import { workspace } from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { useAsked } from "./AskFirst";
import { staysIn } from "./answerFocus";
import { NewLine, openedAsNew, type Stop } from "./asRead";
import { dropNote, hear, noteIn } from "./DiscussionForm";
import type { CameBy } from "./IdeaView";
import {
  AgentsOpen,
  DecideOpen,
  HandoffOpen,
  ownRow,
  PlanOpen,
  ReviewOpen,
  type Settles,
  useIsHere,
  VerifyOpen,
} from "./InboxPanes";
import { KeptNote } from "./Requests";
import { useSendAny } from "./Requirements";
import { Named, Said } from "./Said";
import { EntryPane, settle, unsaved } from "./Triage";
import { lineOf } from "./useSaving";
import { InMessages } from "./Waiting";
import type { Send } from "./WorkForm";

/** Approves work that nobody asked the owner about, or sends it back, wherever the issue is open. */
export const settles = (item: Item, send: Send, busy: boolean, row: string): Settles => {
  const over = (ok: boolean) => {
    if (ok) dropNote(row);
  };
  return {
    busy,
    // Only the stage moves, so nothing of the item has to be resent (B73).
    close: () => void send({ type: "close", id: item.id }).then(over),
    back: (why) =>
      void send({ type: "return", id: item.id, note: `${changesRequested} ${why}` }).then(over),
  };
};
const ownCheckId = (p: Project, item: Item) => `${p.id}:${item.id}:own`;
/** The row of finished work that no request is about, such as what was moved to Review by hand. */
export const workRow = ({ opens }: InboxRow) =>
  opens.pane === "review" || (opens.pane === "agents" && !opens.row.request);
/** Where what the owner typed for such work is kept, by whichever of its two places they had it in. */
export const workNotes = (p: Project, item: Item) => [`${p.id}:${item.id}`, ownCheckId(p, item)];
/**
 * That text goes along to the check an agent has asked for since, with its form open, once the page
 * shows that one (B181). The draft of a request goes along by itself.
 */
export function useWorkNote(p: Project, item: Item, r: Request | undefined) {
  const answers = useAnswerDesk();
  const to = r && !r.resolution && isCheck(r) && !isSpot(r) ? r.id : undefined;
  const from = useSyncExternalStore(hear, () => workNotes(p, item).find(noteIn));
  useEffect(() => {
    if (!to || !from || answers.of(to) || keptWords(answers.peek(to) ?? {})) return;
    answers.keep(to, { ...answers.peek(to), form: "fail", wrong: noteIn(from) });
    dropNote(from);
  }, [to, from]);
}
/** The answer to work in review that no row is about. */
export function OwnCheck({
  project,
  item,
  send,
  busy,
}: {
  project: Project;
  item: Item;
  send: Send;
  busy: boolean;
}) {
  const id = ownCheckId(project, item);
  return <ReviewOpen row={ownRow({ id, project, item })} {...settles(item, send, busy, id)} />;
}

/** What the owner approves or sends back. */
const checks: ReadonlySet<InboxRow["opens"]["pane"]> = new Set(["verify", "agents", "review"]);
/**
 * While the owner's answer to a check of an issue is on its way: whether a row is what they answered,
 * and whether it asks them for the same again, which it does only once that is saved or refused (B181).
 */
export function onItsWay(
  list: ReturnType<typeof useAnswerDesk>["list"],
  p: Project | undefined,
  item: string | undefined,
) {
  const onWay = list.filter(({ projectId, on, state, request }) => {
    if (p?.id !== projectId || item !== on) return false;
    const given = requests(p).get(request);
    return !!given && isCheck(given) && (state === "waiting" || state === "sending");
  });
  const answered = (row: InboxRow) => {
    const id = requestOf(row)?.id;
    return !!id && onWay.some((a) => a.request === id || a.with?.includes(id));
  };
  const again = (row: InboxRow) => onWay.length > 0 && checks.has(row.opens.pane) && !answered(row);
  return { answered, again };
}
/** The request a row is about, as the owner reads it. */
export function requestOf({ opens }: InboxRow): Request | undefined {
  switch (opens.pane) {
    case "verify":
      return opens.row.check?.requests[0] ?? opens.row.request;
    case "spot":
    case "decide":
    case "plan":
    case "agents":
      return opens.row.request;
    default:
      return undefined;
  }
}
/**
 * What of an issue the owner reads and answers in the panel, as the Inbox has it for its rows. When
 * an agent takes it back, sends another or settles it, it stays as they read it, and the line by the
 * buttons says so, until they ask for what is there now (B141).
 */
export function useOpenRow(
  project: Project | undefined,
  item: Item | undefined,
  waiting: readonly InboxRow[],
) {
  const answers = useAnswerDesk();
  const read = useRef<InboxRow>(undefined);
  /** The one they went on to, and those they have put away after an agent ended them. */
  const [picked, pick] = useState<string>();
  const [away, putAway] = useState<ReadonlySet<string>>(new Set());
  const had = read.current;
  /** What goes on hold while they read or answer it stays, with everything they typed. */
  const all = project && item ? withHeld(waiting, project, item) : waiting;
  const { answered, again } = onItsWay(answers.list, project, item?.id);
  const rows = all.filter((one) => !again(one));
  const typed = useSyncExternalStore(hear, () => (had && workRow(had) ? noteIn(had.id) : ""));
  const now = had && rows.find(({ id }) => id === had.id);
  let stop: Stop | undefined;
  const gone = project && item && had && !now && !away.has(had.id) ? had : undefined;
  const leave = (next?: string) => {
    if (!had) return;
    putAway(new Set(away).add(had.id));
    pick(next);
  };
  if (gone && project && item) {
    const r = requestOf(gone);
    const ended = r && requests(project).get(r.id);
    const { opens } = gone;
    if (workRow(gone)) {
      const read = "row" in opens && "project" in opens.row ? opens.row.project.revision : 0;
      const { text, by, next } = stoppedWork(project, item, read);
      if (by || typed)
        stop = {
          text: <Named text={text} name={by} />,
          ...(next ? { next } : { label: "Close" }),
          show: () => leave(next),
        };
    } else if (opens.pane === "entry") {
      const said = decidedWords(project, item.id);
      if (said?.by)
        stop = { text: <Named text={said.words} name={said.by} />, show: () => leave() };
    } else if (ended?.resolution && !answers.savedHere(ended.id) && !answers.of(ended.id)) {
      const { text, next } = stoppedBy(project, ended);
      // Nobody but an agent takes it from under them, and what they typed doesn't go in any case.
      if (ended.resolution.by.agent || keptWords(answers.peek(ended.id) ?? {}))
        stop = {
          text: <Said text={text} />,
          ...(next ? { next: `${project.id}:${next}` } : { label: "Close" }),
          show: () => {
            if (next) openedAsNew(project.id, next);
            leave(next && `${project.id}:${next}`);
          },
        };
    }
  }
  // What they went on to is there also while what they read before has ended.
  const to = picked !== had?.id ? rows.find(({ id }) => id === picked) : undefined;
  if (to) stop = undefined;
  /** They stay on what they read, also when something more urgent comes, until they go on from it. */
  const on = now ?? (had && answered(had) ? had : undefined);
  const stays = on && (picked === undefined || picked === on.id) ? on : undefined;
  const row = stop ? gone : (stays ?? rows.find(({ id }) => id === picked) ?? on ?? rows[0]);
  useEffect(() => {
    read.current = row;
  });
  /** Whether they have just answered what a row asks, so that nothing points to it (B181). */
  const given = (id: string) => all.some((one) => one.id === id && (answered(one) || again(one)));
  return { row, rows, stop, ended: !!stop, pick, given };
}

/** What an issue waits with, to read and to answer right in the panel (B181). */
export function RowOpen({
  project,
  item,
  row,
  ended,
  now,
  send,
  busy,
  put,
  work,
  openTopic,
  within,
}: {
  project: Project;
  item: Item;
  row: InboxRow;
  /** An agent ended it while the owner was reading. */
  ended: boolean;
  now: number;
  send: Send;
  busy: boolean;
  put: (p: Project) => void;
  /** How the owner came to an idea. */
  work: CameBy | undefined;
  openTopic: (topic: string, message?: string) => void;
  /** Something in the panel, which keeps the focus. */
  within: RefObject<HTMLElement | null>;
}) {
  const answers = useAnswerDesk();
  const { triage: desk } = answers;
  const [{ under }, showDesk] = useState(desk.state);
  useEffect(() => {
    const show = () => showDesk(desk.state());
    show();
    return desk.listen(show);
  }, [desk]);
  const sends = useSendAny([project], put);
  const here = useIsHere();
  const talks = useContext(InMessages);
  const asked = useAsked([row], talks)(row);
  /** Saves the answer to a new bug or an idea, and says what came of it. */
  async function give(call: TriageCall, still: (p: Project) => boolean) {
    const entry = row.id;
    if (desk.state().under.has(entry)) return undefined;
    const panel = within.current?.closest("aside");
    desk.onWay([entry], true);
    const { sent, after } = await settle(sends(project), project, item.id, call, still);
    if (sent.ok) {
      desk.settled.add(entry);
      desk.done(entry);
    } else desk.settled.delete(entry);
    desk.onWay([entry], false);
    if (sent.ok) {
      answers.say({ ...lineOf(sent.project, item.id), ...after });
      work?.done?.();
      staysIn(panel);
      // The pane says why it wasn't saved while it is there. Else the line names what it was about.
    } else if (!here.current) answers.tell(unsaved(sent.project, item.id, sent.text));
    return sent;
  }
  const { opens } = row;
  const ask = {
    asked,
    now,
    openDiscussion: (_: string, to: string, at?: string) => openTopic(to, at),
  };
  const pane = () => {
    switch (opens.pane) {
      case "decide":
      case "plan": {
        const { request, project: p } = opens.row;
        const r = request && (requests(p).get(request.id) ?? request);
        const on = r && (workspace(p).items.get(r.on) ?? opens.row.item);
        if (!r || !on) return null;
        const Open = opens.pane === "plan" ? PlanOpen : DecideOpen;
        return <Open project={p} request={r} item={on} {...ask} />;
      }
      case "verify":
      case "spot": {
        const { project: p } = opens.row;
        const r = requestOf(row);
        const on = r && workspace(p).items.get(r.on);
        return on ? <VerifyOpen project={p} request={r} item={on} now={now} /> : null;
      }
      case "agents":
        return (
          <AgentsOpen
            {...{ row: opens.row, why: opens.why, waits: opens.waits, now }}
            open={() => {}}
            settle={settles(item, send, busy, opens.row.id)}
            ended={ended}
          />
        );
      case "review":
        return <ReviewOpen row={opens.row} {...settles(item, send, busy, opens.row.id)} />;
      case "entry":
        return (
          <EntryPane
            project={project}
            row={opens.row}
            now={now}
            note={desk.notes.get(row.id)}
            keep={(note) => desk.note(row.id, note)}
            under={under.has(row.id)}
            into={work?.epic}
            answer={give}
            ended={ended}
          />
        );
      case "handoff":
        return <HandoffOpen row={opens.row} open={() => {}} />;
      // What was written is in the conversation, with the box to answer it (B150).
      default:
        return null;
    }
  };
  const r = requestOf(row);
  return (
    <>
      {r && <NewLine project={project} id={r.id} now={now} />}
      {pane()}
      {ended && r && <KeptNote project={project} request={r} check={undefined} />}
    </>
  );
}
