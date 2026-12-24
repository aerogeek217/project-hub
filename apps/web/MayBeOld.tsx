import { useEffect, useState } from "react";
import { lately } from "../../packages/core/dates";
import { nameList } from "../../packages/core/runningWork";
import type { useKeepUp } from "./keepUp";
import { useNow } from "./useNow";

/** How long the button says that Hub is at it, when no answer comes. */
const tryingMs = 3000;
/**
 * In the frame of every page: what shows may be old, since Hub can't read what was saved (B141).
 * When that is so for some projects only, it names them.
 */
export function MayBeOld({ old, unread, again }: ReturnType<typeof useKeepUp>) {
  const [trying, set] = useState(false);
  const now = useNow();
  useEffect(() => {
    if (!trying) return;
    const timer = setTimeout(() => set(false), tryingMs);
    return () => clearTimeout(timer);
  }, [trying]);
  const [them, are] = unread.length === 1 ? ["it", "isn't"] : ["them", "aren't"];
  return (
    <div className="may-be-old" role="status">
      {(old !== undefined || unread.length > 0) && (
        <>
          <p>
            {old !== undefined ? (
              `Hub can't read your projects right now. What you see is from ${lately(old, { now })} and may be old.`
            ) : (
              <>
                Hub can't read{" "}
                <bdi>
                  {nameList(
                    unread.map((one) => one.title),
                    2,
                  )}
                </bdi>{" "}
                right now, so{" "}
                {unread.some((one) => one.shows)
                  ? `what you see of ${them} may be old`
                  : `${them === "it" ? "it" : "they"} ${are} shown`}
                . All your other projects are up to date.
              </>
            )}
          </p>
          <button
            type="button"
            className="primary"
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
