import { useCallback, useRef, useState } from "react";
import type { PlanningEntry } from "../../packages/contracts/planning";
import type { KeptHere } from "../../packages/core/oldIdeas";

const key = "hub.ideas.kept.v1";
function read(): KeptHere {
  try {
    const had: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (!had || typeof had !== "object") return {};
    return Object.fromEntries(
      Object.entries(had).filter(
        ([, at]) => typeof at === "string" && !Number.isNaN(Date.parse(at)),
      ),
    );
  } catch {
    return {};
  }
}
/**
 * When the owner kept an idea that belongs to no project for later (B153). Their journal has no word
 * for that, so it is remembered here, and only for ideas that are still in it.
 */
export function useKeptIdeas(entries: readonly PlanningEntry[] | undefined) {
  const [kept, setKept] = useState(read);
  const latest = useRef(kept);
  const save = useCallback((next: KeptHere) => {
    latest.current = next;
    setKept(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage blocked: it holds until Hub closes.
    }
  }, []);
  /** Gives what takes it back: it was kept last when it was before. */
  const keep = useCallback(
    (id: string) => {
      const known = new Set(entries?.map(({ requestId }) => requestId));
      const had = latest.current[id];
      const now = { ...latest.current, [id]: new Date().toISOString() };
      save(Object.fromEntries(Object.entries(now).filter(([one]) => one === id || known.has(one))));
      return () => {
        const { [id]: _taken, ...rest } = latest.current;
        save(had === undefined ? rest : { ...rest, [id]: had });
      };
    },
    [entries, save],
  );
  return { kept, keep };
}
