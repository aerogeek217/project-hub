import { useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  changedKeys,
  changedKeysText,
  newKeys,
  newKeysText,
  seenKeys,
} from "../../packages/core/cloudKeys";
import { newComputers, newComputersText } from "../../packages/core/joined";
import { focusPlace } from "./answerFocus";
import { askServer } from "./catalog";
import { removedNow } from "./trustShown";
import type { Server } from "./useServer";

/**
 * In the frame of every page: a computer has joined that wasn't let in from here, or an agent has a
 * key that wasn't made here or gets into other projects than before (B103, B105, PH-181, S07). Or
 * this computer itself was removed (B106).
 */
export function NewComputers({
  server,
  projects,
  openSync,
  openAccess,
}: {
  server: Server;
  projects: readonly Project[];
  openSync: () => void;
  openAccess: () => void;
}) {
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const computers = newComputers(server.state);
  const agents = newKeys(server.state);
  const changed = changedKeys(server.state);
  const ids = [...agents, ...changed.map(({ agent }) => agent)].map(({ id }) => id);
  const removed = removedNow(server.state);
  const mine = useRef<HTMLButtonElement>(null);
  const answered = useRef(false);
  // The button is gone or was out of use, and the focus with it.
  useEffect(() => {
    if (busy || !answered.current) return;
    answered.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    if (mine.current) mine.current.focus();
    else focusPlace();
  }, [busy]);
  if (!computers.length && !ids.length && !removed) return null;
  const titles = new Map(projects.map((p) => [p.id, p.title]));
  return (
    <>
      <p>
        {[
          ...[removed, newComputersText(computers), newKeysText(agents, Date.now())],
          changedKeysText(changed, titles),
        ]
          .filter(Boolean)
          .join(" ")}
        {failed && " That didn't work. Try again."}
      </p>
      <div className="actions">
        <button
          ref={mine}
          type="button"
          className="soft"
          disabled={busy}
          onClick={async () => {
            wait(true);
            fail(false);
            answered.current = true;
            try {
              const next = await askServer(
                removed
                  ? { type: "read" }
                  : {
                      type: "seen",
                      keys: computers.map(({ key }) => key),
                      ...seenKeys(server.state, ids),
                    },
              );
              server.set(next);
              fail(!!next.stop);
            } catch {
              fail(true);
            }
            wait(false);
          }}
        >
          {removed ? "Dismiss" : "It was me"}
        </button>
        {(removed || computers.length > 0) && (
          <button type="button" className={ids.length ? "soft" : "primary"} onClick={openSync}>
            Open Settings
          </button>
        )}
        {ids.length > 0 && (
          <button type="button" className="primary" onClick={openAccess}>
            Open Agent access
          </button>
        )}
      </div>
    </>
  );
}
