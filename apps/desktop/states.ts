import { type StateResult, stateRequest } from "../../packages/contracts";
import type { openCatalog } from "../../packages/sqlite";

type Store = Awaited<ReturnType<typeof openCatalog>>;

/** Between two pieces of the look after a start, so that Hub answers everything else meanwhile. */
const restMs = 20;
/**
 * The saved states of the projects, for the owner alone (B160). After each start Hub compares them
 * all with the histories, and says of those that differ. Only the owner has one worked out again.
 */
export function savedStates(store: Store) {
  return {
    look: () => store.compareStates(restMs),
    async answer(input: unknown): Promise<StateResult> {
      const asked = stateRequest.parse(input);
      if (asked.type === "check") {
        await store.compareStates(0);
        return { differs: store.differs() };
      }
      const made = asked.ids.map(store.rebuildState);
      const why = (["damaged", "full", "failed"] as const).find((one) => made.includes(one));
      return { differs: store.differs(), ...(why ? { why } : {}) };
    },
  };
}
