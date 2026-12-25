import { useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Choice } from "../../packages/core/choice";

const everything: Choice = new Set<string>();

/**
 * The projects the owner chose in the top bar: none at every launch, which means all (W21). It is
 * theirs: it changes when they change it there, or press a count on a card, and at no other time.
 */
export function useChoice(projects: readonly Project[] | undefined) {
  const [picked, pick] = useState(everything);
  const there = (projects ?? []).flatMap((p) => (picked.has(p.id) ? p.id : []));
  // The same set until another project is chosen. A page takes a new one for the owner's own act.
  const ids = there.sort().join("\n");
  const choice: Choice = useMemo(() => new Set(ids ? ids.split("\n") : []), [ids]);
  /** Goes up whenever the owner chooses. */
  const turn = useRef(0);
  function choose(next: Choice) {
    turn.current++;
    pick(next);
  }
  /** What it returns brings back those from before, unless the owner has chosen since, be it the same. */
  function swap(next: Choice) {
    const before = turn.current;
    choose(next);
    const mine = turn.current;
    return () => {
      if (turn.current !== mine) return;
      turn.current = before;
      pick(picked);
    };
  }
  return {
    choice,
    choose,
    showAll: () => choose(everything),
    /** Chooses this one alone, with the way back to those from before. */
    only: (id: string) => swap(new Set([id])),
    /**
     * For one the owner takes out of Hub (B145), with the way back for Undo. Without it, later it
     * would come back as the only one that is chosen, though they see all of them by then.
     */
    without: (id: string) => swap(new Set([...picked].filter((one) => one !== id))),
  };
}
