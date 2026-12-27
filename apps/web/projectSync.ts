import { useCallback, useSyncExternalStore } from "react";
import type { SyncDesk } from "../../packages/core/syncShown";

const nobody: SyncDesk = { of: () => undefined, watch: () => () => {} };
let desk = nobody;
const waiting = new Set<() => void>();
/**
 * Says who knows how projects sync. Nothing calls this yet (B106), so the app shows no switch. The
 * browser tests do, with a desk of their own.
 */
export function syncBy(next: SyncDesk = nobody) {
  desk = next;
  for (const anew of waiting) anew();
}
/** How it stands with a project and sync, or undefined where the page shows nothing of it. */
export function useProjectSync(projectId: string) {
  const watch = useCallback((heard: () => void) => {
    let off = desk.watch(heard);
    const anew = () => {
      off();
      off = desk.watch(heard);
      heard();
    };
    waiting.add(anew);
    return () => {
      waiting.delete(anew);
      off();
    };
  }, []);
  return useSyncExternalStore(watch, () => desk.of(projectId));
}
