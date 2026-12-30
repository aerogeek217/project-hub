import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import type { Check } from "../../packages/core/checks";
import { blank, keptWords } from "../../packages/core/drafts";
import type { InboxRow } from "../../packages/core/inboxPage";
import { triageId } from "../../packages/core/triagePage";
import { type AnswersApi, aboutOf } from "./Answers";
import { askIn } from "./AskFirst";
import { ticksOf } from "./CheckShown";
import { forget, noteOf, textIn, textUnder } from "./DiscussionForm";
import { sayIn, shutIn } from "./IssueTalk";
import { leftOn } from "./LeftNote";
import { replyIn } from "./ownReply";
import { requestOf } from "./RowOpen";
import { noteFor } from "./RuleSuggestion";
import type { Topics } from "./useTopics";
import { hasChosen } from "./WorkOnThis";

/** Where a note on a row that is no issue is kept: a comment, a note on a suggestion or a reply. */
export const noteNames = (here: string, row: InboxRow | undefined) => [
  noteOf(here),
  ...(row?.opens.pane === "rules" && row.opens.one ? [noteFor(row.opens.one.id)] : []),
  ...(row?.opens.pane === "discuss" ? [replyIn(row.opens.waiting.discussion)] : []),
];

/**
 * What the owner typed for an issue whose project has left Hub, which has no page any more to read
 * it on (PH-172). It is there again if the project comes back.
 */
export function leftWith(
  answers: AnswersApi,
  row: InboxRow | undefined,
): { id: string; text: string; drop: () => void }[] {
  const { projectId, itemId } = row ?? {};
  if (!row || !projectId || !itemId) return [];
  const request = requestOf(row)?.id;
  const names = [sayIn(projectId, itemId), ...textUnder(`${itemId}:`)];
  return [
    ...(request
      ? [
          {
            ...{ id: request, text: keptWords(answers.peek(request) ?? {}) },
            drop: () => answers.keep(request, {}),
          },
        ]
      : []),
    ...names.map((name) => ({ id: name, text: textIn(name), drop: () => forget(name) })),
  ].filter(({ text }) => text.trim());
}

/**
 * Whether what is open in the Inbox has something in it that the owner typed, ticked or chose and
 * hasn't sent (B211). It asks where each of that is kept, so what was sent, taken out again or
 * discarded counts no more. Only what the page shows counts: a text on every page of it, and a bare
 * tick or choice only while its boxes are `drawn`.
 */
export function hasUnsent({
  answers,
  topics,
  here,
  row,
  check,
  project: p,
  sheet: item,
  drawn,
}: {
  answers: AnswersApi;
  topics: Topics;
  here: string;
  row: InboxRow | undefined;
  /** What it asks or asked for. */
  check: Check | undefined;
  project: Project | undefined;
  /** The issue that has its sheet there, which shows no row any more once that is over. */
  sheet: Item | undefined;
  drawn: boolean;
}): boolean {
  if (noteNames(here, row).some(textIn)) return true;
  const draft = (check && answers.peek(aboutOf(check).request)) ?? {};
  // Once it's over the sheet has the text with all that is left on the issue.
  if (drawn ? !blank(draft) : !item && keptWords(draft)) return true;
  if (check?.requests.some(({ id }) => textIn(askIn(id)) || (drawn && ticksOf(id).length)))
    return true;
  const entry = p && item ? triageId(p, item.id) : here;
  if (answers.triage.notes.get(entry)?.text.trim()) return true;
  if (!p) return leftWith(answers, row).length > 0;
  if (!item) return false;
  return (
    (drawn && here === entry && hasChosen(p.id, item.id)) ||
    leftOn(answers, {
      ...{ project: p, item, row: undefined },
      ...{ checks: false, idle: true, result: false },
    }).length > 0 ||
    !!textIn(sayIn(p.id, item.id)) ||
    topics.rows.some(
      ({ id, on }) => on?.spot.item.id === item.id && (textIn(replyIn(id)) || textIn(shutIn(id))),
    )
  );
}
