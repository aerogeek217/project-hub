import { useState, useSyncExternalStore } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { leftBehind } from "../../packages/core/answers";
import { keptWords } from "../../packages/core/drafts";
import type { InboxRow } from "../../packages/core/inboxPage";
import { waitsInTriage } from "../../packages/core/tiers";
import { triageId } from "../../packages/core/triagePage";
import { type AnswersApi, useAnswerDesk } from "./Answers";
import { dropNote, forget, hear, noteIn, resultIn, textIn, textUnder } from "./DiscussionForm";
import { OwnNote } from "./Requests";
import { requestOf, workNotes, workRow } from "./RowOpen";

type Place = {
  project: Project;
  item: Item;
  /** What the page shows. */
  row: InboxRow | undefined;
  /** Whether it offers the check of work that no row is about. */
  checks: boolean;
  /**
   * Whether it stands beside an empty Inbox (B211). What they typed there keeps it, so all of that
   * is there to discard, also what a form of it has or a field in Details.
   */
  idle: boolean;
  /** Whether it has the field for how the wait came out, which then shows what is typed there. */
  result: boolean;
};
type Left = { id: string; title?: string; text: string; drop: () => void };
/** What the owner typed for something of an issue that has ended, where no form on the page has it. */
export function leftOn(
  answers: AnswersApi,
  { project, item, row, checks, idle, result }: Place,
): Left[] {
  const { triage } = answers;
  const typed = (id: string) => keptWords(answers.peek(id) ?? {});
  const free = (id: string) => {
    const state = answers.of(id)?.state;
    return state !== "waiting" && state !== "sending" && !answers.savedHere(id);
  };
  const [hand = "", own = ""] = workNotes(project, item);
  const forms = idle ? [] : [row && workRow(row) && hand, checks && own];
  const entry = triageId(project, item.id);
  const decided =
    !waitsInTriage(item) && !triage.state().under.has(entry) && row?.opens.pane !== "entry";
  const results = textUnder(resultIn(item.id, ""));
  const details = idle ? textUnder(`${item.id}:`).filter((name) => !results.includes(name)) : [];
  const notes: Left[] = [
    ...[hand, own].map((id) => ({
      ...{ id, text: forms.includes(id) ? "" : noteIn(id) },
      drop: () => dropNote(id),
    })),
    ...leftBehind(project, item.id, (id) => !!typed(id) && free(id))
      .filter(({ id }) => id !== (row && requestOf(row)?.id))
      .map(({ id }) => ({ id, text: typed(id), drop: () => answers.keep(id, {}) })),
    {
      ...{ id: entry, text: (decided && triage.notes.get(entry)?.text) || "" },
      drop: () => triage.note(entry, undefined),
    },
    // How something came out that it waits for, where the field for that is gone.
    ...results
      .filter((name) => !result || name !== (item.wait && resultIn(item.id, item.wait.at)))
      .map((name) => ({ id: name, text: textIn(name), drop: () => forget(name) })),
    ...details.map((name) => ({
      ...{ id: name, title: "What you wrote in Details", text: textIn(name) },
      drop: () => forget(name),
    })),
  ];
  return notes.filter(({ text }) => text.trim());
}
/**
 * On the page of an issue: all that the owner typed for something that has ended, once that is off
 * the page and nothing that came after it took the text (B181). Each has its text itself.
 */
export function LeftNote(place: Place) {
  const answers = useAnswerDesk();
  const [, drawn] = useState(0);
  // What the forms keep tells of itself when it changes.
  useSyncExternalStore(hear, () => JSON.stringify(leftOn(answers, place)));
  return leftOn(answers, place).map(({ id, drop, ...note }) => (
    <OwnNote
      key={id}
      {...note}
      drop={() => {
        drop();
        drawn((n) => n + 1);
      }}
    />
  ));
}
