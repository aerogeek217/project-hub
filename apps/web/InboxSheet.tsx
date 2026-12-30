import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import type { InboxRow } from "../../packages/core/inboxPage";
import { rowsOf, withHeld } from "../../packages/core/issueStands";
import { asksIn } from "../../packages/core/whatNext";
import { useAnswerDesk } from "./Answers";
import type { Stop } from "./asRead";
import { typedInInbox, useKept } from "./DiscussionForm";
import { IssueSheet } from "./IssueSheet";
import { type TalkAim, useMarkRead } from "./IssueTalk";
import { cameOf } from "./ownReply";
import { onItsWay } from "./RowOpen";
import { useIssueSend } from "./useIssueSend";
import type { Topics } from "./useTopics";
import { whatId } from "./WhatNext";
import { editIn } from "./WorkForm";

/** Whether an issue takes the place of the list as well (B181). */
export const wideInbox = "wide:inbox";

const readWords = "You marked this as read.";

/** What is open in the Inbox when that is an issue: the same sheet as in the panel (B181). */
export function InboxSheet({
  project,
  item,
  row,
  ended,
  every,
  here,
  put,
  open,
  openTopic,
  wrote,
  ...rest
}: {
  project: Project;
  item: Item;
  row: InboxRow | undefined;
  /** It is no longer waiting, or not as they read it. */
  ended: boolean;
  /** Nothing waits in the Inbox (B211). */
  idle: boolean;
  /** All rows of the Inbox, for what else of the issue waits. */
  every: readonly InboxRow[];
  /** The ID of the row that is open. */
  here: string;
  put: (p: Project) => void;
  /** Opens an issue beside this page, to change its text where `edit` says so. */
  open: (item: string, edit?: boolean) => void;
  openTopic: (topic: string, message?: string) => void;
  /** What came of their answer to what this row is about. The row goes, unless that still `waits`. */
  wrote: (text: string, waits: boolean) => void;
  now: number;
  stop: Stop | undefined;
  holds: ReactNode;
  head: ReactNode;
  tail: ReactNode;
  topics: Topics;
  openRow: (row: InboxRow) => void;
  drawn: () => void;
  children: ReactNode;
}) {
  const body = useRef<HTMLFieldSetElement>(null);
  const { busy, error, send } = useIssueSend({ project, item: item.id, put, within: body });
  const [wide, setWide] = useKept(wideInbox, false);
  const [aim, setAim] = useState<TalkAim>();
  const turns = useRef(0);
  const waiting = row?.opens.pane === "discuss" ? row.opens.waiting : undefined;
  const asks = waiting && asksIn(waiting.event);
  const { again } = onItsWay(useAnswerDesk().list, project, item.id);
  const rows = withHeld(rowsOf(every, item.id), project, item).filter((one) => !again(one));
  const markRead = useMarkRead(rest.topics);
  // What only has to be read shows at once, and the focus stays where it is (B184).
  useEffect(() => {
    turns.current += 1;
    const { discussion: topic, message } = waiting ?? {};
    setAim(
      topic && message && !asks ? { topic, message, turn: turns.current, still: true } : undefined,
    );
  }, [here]);
  return (
    <aside className="inbox-detail" aria-label="Details" data-nav={here} data-sheet>
      <IssueSheet
        {...rest}
        {...{ project, item, row, ended, busy, error, send, whatId, wide, setWide, openTopic }}
        also={rows.filter(({ id }) => id !== row?.id || ended)}
        select={(id) => open(id)}
        edit={() => {
          typedInInbox(editIn(item.id));
          open(item.id, true);
        }}
        where="inbox"
        turn={here}
        within={body}
        talk={aim}
        shows={waiting?.message}
        answer={
          waiting && {
            label: asks ? "Answer" : "Mark as read",
            go: async () => {
              const { discussion: topic, message } = waiting;
              if (asks) {
                turns.current += 1;
                setAim({ topic, message, turn: turns.current, reply: true });
              } else if (await markRead(project, item.id, waiting)) wrote(readWords, false);
            },
          }
        }
        wrote={(topic, what) => {
          if (topic !== waiting?.discussion) return;
          if (what.is === "closed") return wrote("You closed the topic.", false);
          // Another message in the same topic can have its own row.
          if (what.is === "read")
            return what.message === waiting.message && wrote(readWords, false);
          const { text, waits } = cameOf({ ...waiting, asks: !!asks }, what);
          wrote(text, waits);
        }}
      />
    </aside>
  );
}
