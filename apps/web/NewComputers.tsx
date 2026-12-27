import { useEffect, useRef, useState } from "react";
import { newKeys, newKeysText } from "../../packages/core/cloudKeys";
import { newComputers, newComputersText } from "../../packages/core/joined";
import { focusPlace } from "./answerFocus";
import { askServer } from "./catalog";
import type { Server } from "./useServer";

/**
 * In the frame of every page: a computer has joined that wasn't let in from here, or an agent has a
 * key that wasn't made here (B103, B105, S07).
 */
export function NewComputers({
  server,
  openSync,
  openAccess,
}: {
  server: Server;
  openSync: () => void;
  openAccess: () => void;
}) {
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const computers = newComputers(server.state);
  const agents = newKeys(server.state);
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
  if (!computers.length && !agents.length) return null;
  return (
    <>
      <p>
        {[newComputersText(computers), newKeysText(agents, Date.now())].filter(Boolean).join(" ")}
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
              const next = await askServer({
                type: "seen",
                keys: computers.map(({ key }) => key),
                agents: agents.map(({ id }) => id),
              });
              server.set(next);
              fail(!!next.stop);
            } catch {
              fail(true);
            }
            wait(false);
          }}
        >
          It was me
        </button>
        {computers.length > 0 && (
          <button type="button" className={agents.length ? "soft" : "primary"} onClick={openSync}>
            Open Settings
          </button>
        )}
        {agents.length > 0 && (
          <button type="button" className="primary" onClick={openAccess}>
            Open Agent access
          </button>
        )}
      </div>
    </>
  );
}
