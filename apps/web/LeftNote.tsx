import { useState, useSyncExternalStore } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { leftBehind } from "../../packages/core/answers";
import { keptWords } from "../../packages/core/drafts";
import type { InboxRow } from "../../packages/core/inboxPage";
import { waitsInTriage } from "../../packages/core/tiers";
import { triageId } from "../../packages/core/triagePage";
import { useAnswerDesk } from "./Answers";
import { dropNote, hear, noteIn } from "./DiscussionForm";
import { CopyText, Section } from "./Requests";
import { requestOf, workNotes, workRow } from "./RowOpen";

/**
 * On the page of an issue: all that the owner typed for something that has ended, once that is off
 * the page and nothing that came after it took the text (B181). `row` is what the page shows, and
 * `checks` whether it offers the check of work that no row is about. Each has its text itself.
 */
export function LeftNote({
  project,
  item,
  row,
  checks,
}: {
  project: Project;
  item: Item;
  row: InboxRow | undefined;
  checks: boolean;
}) {
  const answers = useAnswerDesk();
  const { triage } = answers;
  const [, drawn] = useState(0);
  const typed = (id: string) => keptWords(answers.peek(id) ?? {});
  const free = (id: string) => {
    const state = answers.of(id)?.state;
    return state !== "waiting" && state !== "sending" && !answers.savedHere(id);
  };
  const [hand = "", own = ""] = workNotes(project, item);
  const forms = [row && workRow(row) && hand, checks && own];
  const work = useSyncExternalStore(hear, () => JSON.stringify([hand, own].map(noteIn)));
  const byHand: string[] = JSON.parse(work);
  const entry = triageId(project, item.id);
  const decided =
    !waitsInTriage(item) && !triage.state().under.has(entry) && row?.opens.pane !== "entry";
  const notes = [
    ...[hand, own].map((id, i) => ({
      ...{ id, text: forms.includes(id) ? "" : (byHand[i] ?? "") },
      drop: () => dropNote(id),
    })),
    ...leftBehind(project, item.id, (id) => !!typed(id) && free(id))
      .filter(({ id }) => id !== (row && requestOf(row)?.id))
      .map(({ id }) => ({ id, text: typed(id), drop: () => answers.keep(id, {}) })),
    {
      ...{ id: entry, text: (decided && triage.notes.get(entry)?.text) || "" },
      drop: () => triage.note(entry, undefined),
    },
  ];
  return notes.map(
    ({ id, text, drop }) =>
      text.trim() && (
        <Section title="Your note" key={id}>
          <CopyText text={text} label="your note" />
          <button
            type="button"
            className="text-link"
            onClick={() => {
              drop();
              drawn((n) => n + 1);
            }}
          >
            Discard
          </button>
        </Section>
      ),
  );
}
