import { createContext } from "react";
import { type LeftWaiting, leftButton, leftWords } from "../../packages/core/coordinatorPage";
import type { There } from "../../packages/core/trail";
import { type EntryRow, waitedWords } from "../../packages/core/triagePage";

/** Whether an agent could check finished work: undefined until Hub has said so (B63). */
export const Checked = createContext<boolean | undefined>(undefined);
/** Who with full access is there to sort what waits in triage, undefined until Hub has said so (B129). */
export const Connected = createContext<There | undefined>(undefined);

/**
 * Finished work that no coordinator has come for, in one quiet line on the Inbox and on the
 * project's page (B63). It is in none of their counts and never amber, and leads to where the
 * owner can read it and settle it. `left` has the oldest first, which is where it opens.
 */
export function LeftLine({
  left,
  open,
}: {
  left: LeftWaiting[];
  open: (first: LeftWaiting) => void;
}) {
  const [first] = left;
  if (!first) return null;
  return (
    <p className="left-waiting">
      {leftWords(left)}{" "}
      <button type="button" className="text-link" data-nav="left" onClick={() => open(first)}>
        {leftButton(left)}
      </button>
    </p>
  );
}

/** Reports and ideas no coordinator has come for in more than a day, as quiet as that (B64). */
export function LateLine({ rows, open }: { rows: EntryRow[]; open: (first: EntryRow) => void }) {
  const [first] = rows;
  if (!first) return null;
  return (
    <p className="left-waiting">
      {waitedWords(rows)}{" "}
      <button type="button" className="text-link" data-nav="late" onClick={() => open(first)}>
        {rows.length === 1 ? "Look at it" : "Look at them"}
      </button>
    </p>
  );
}
