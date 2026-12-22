import { createContext } from "react";
import { type LeftWaiting, leftButton, leftWords } from "../../packages/core/coordinatorPage";

/** Whether an agent with full access is connected, and undefined until Hub has said so (B63). */
export const Connected = createContext<boolean | undefined>(undefined);

/**
 * Finished work that no coordinator has come for, in one quiet line on Now and on the project's
 * page (B63). It is in none of their counts and never amber, and leads to where the owner can
 * read it and settle it. `left` has the oldest first, which is where it opens.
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
