import { createContext, useCallback, useContext, useEffect, useState } from "react";

/**
 * Pages keep up with what agents write. A form with something typed, or one that is open for
 * editing, asks for a hold, and only then the refresh waits (W21).
 */
export const RefreshHold = createContext<() => () => void>(() => () => {});

/** For whoever refreshes: whether a hold is on, and how a form asks for one. */
export function useRefreshHolds() {
  const [holds, count] = useState(0);
  const take = useCallback(() => {
    count((n) => n + 1);
    return () => count((n) => n - 1);
  }, []);
  return { held: holds > 0, take };
}
/** For a form: holds the refresh for as long as `on` is true. */
export function useRefreshHold(on: boolean) {
  const take = useContext(RefreshHold);
  useEffect(() => (on ? take() : undefined), [on, take]);
}
/** The same as an element, for a page with forms in many places. */
export function HoldRefresh() {
  useRefreshHold(true);
  return null;
}
