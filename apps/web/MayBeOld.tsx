import { useEffect, useState } from "react";
import { lately } from "../../packages/core/dates";
import type { Kept } from "./keepUp";
import { useNow } from "./useNow";

/** How long the button says that Hub is at it, when no answer comes. */
const tryingMs = 3000;
/** In the frame of every page: what shows may be old, since Hub can't read what was saved (B141). */
export function MayBeOld({ old, again }: Kept & { again: () => Promise<void> }) {
  const [trying, set] = useState(false);
  const now = useNow();
  useEffect(() => {
    if (!trying) return;
    const timer = setTimeout(() => set(false), tryingMs);
    return () => clearTimeout(timer);
  }, [trying]);
  return (
    <div className="may-be-old" role="status">
      {old !== undefined && (
        <>
          <p>
            Hub can't read your projects right now. What you see is from {lately(old, { now })} and
            may be old.
          </p>
          <button
            type="button"
            onClick={() => {
              set(true);
              void again().then(() => set(false));
            }}
          >
            {trying ? "Trying…" : "Try again"}
          </button>
        </>
      )}
    </div>
  );
}
