import { useCallback, useState } from "react";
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
  const keep = useCallback(
    (id: string) => {
      const known = new Set(entries?.map(({ requestId }) => requestId));
      const next = Object.fromEntries(
        Object.entries({ ...kept, [id]: new Date().toISOString() }).filter(
          ([one]) => one === id || known.has(one),
        ),
      );
      setKept(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Storage blocked: it holds until Hub closes.
      }
    },
    [entries, kept],
  );
  return { kept, keep };
}
