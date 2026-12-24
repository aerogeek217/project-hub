import { useCallback, useSyncExternalStore } from "react";

const oneColumn = "(max-width: 899px)";
/** Whether a list and what is open stand in one place, one at a time, as on the Inbox and Agents. */
export function useNarrow() {
  return useSyncExternalStore(
    useCallback((tell) => {
      const query = window.matchMedia(oneColumn);
      query.addEventListener("change", tell);
      return () => query.removeEventListener("change", tell);
    }, []),
    () => window.matchMedia(oneColumn).matches,
  );
}
