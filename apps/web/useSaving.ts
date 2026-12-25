import { useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Made } from "../../packages/core/becomes";
import type { Unseen } from "../../packages/core/settle";
import { nameOf } from "../../packages/core/triagePage";
import type { Told } from "./Answers";

export type SavingDesk = {
  project: (id: string) => Project | undefined;
  say: (told: Told) => void;
  waitFor: (save: Promise<boolean>) => void;
};
/**
 * The line in the bar about one issue, which opens it from there, or what has to be settled before
 * it. That can be a step in it.
 */
export const lineOf = (p: Project, id: string, first = id) => ({
  id,
  projectId: p.id,
  open: { item: first, label: `Open ${nameOf(p, first)}` },
});
/**
 * What the owner can do when nobody could say whether a question waits: look again, or go on where
 * that never helps, by a button that says what it does (B150).
 */
export const onward = (
  held: Unseen | undefined,
  label: string,
  go: (anyway: boolean) => unknown,
): Pick<Told, "again" | "anyway"> => ({
  ...(held ? { again: () => void go(false) } : {}),
  ...(held === "unreadable" ? { anyway: { label, go: () => void go(true) } } : {}),
});
/** What the owner moves on a page, there at once while Hub saves it, and Undo in the bar (B132, B133). */
export function useSaving<What>({ project, say, waitFor }: SavingDesk) {
  /** What is on its way, by a key of its own, so that the page shows it at once. */
  const [doing, setDoing] = useState<ReadonlyMap<string, What>>(new Map());
  const under = useRef(new Set<string>());
  /** One at a time for each, so that a second press doesn't answer what the first one changes. */
  async function run<T extends Made>(key: string, what: What | undefined, go: () => Promise<T>) {
    if (under.current.has(key)) return undefined;
    under.current.add(key);
    if (what !== undefined) setDoing((had) => new Map(had).set(key, what));
    const going = go();
    waitFor(going.then(({ ok }) => ok));
    try {
      return await going;
    } finally {
      under.current.delete(key);
      setDoing((had) => new Map([...had].filter(([one]) => one !== key)));
    }
  }
  /** Undo in the bar. What didn't get through can be taken back again, from where it stopped. */
  function undoing<T>(
    p: Project,
    id: string,
    from: T,
    back: (now: Project, from: T) => Promise<Made & { rest?: T }>,
  ) {
    return async () => {
      const now = project(p.id) ?? p;
      say({ ...lineOf(now, id), text: `Taking back ${nameOf(now, id)}…`, busy: true });
      const going = back(now, from);
      waitFor(going.then(({ ok }) => ok));
      const { project: then, text, rest } = await going;
      const again = rest === undefined ? undefined : undoing(then, id, rest, back);
      say({ ...lineOf(then, id), text, ...(again ? { undo: () => void again() } : {}) });
    };
  }
  return { doing, run, undoing };
}
