import { useEffect, useState } from "react";
import type { LinksRequest, LinksState } from "../../packages/contracts/links";

/** The owner's switch, on this computer (B128). On at first. */
export function LinkSettings() {
  const [state, set] = useState<LinksState>();
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  async function send(input: LinksRequest) {
    wait(true);
    fail(false);
    try {
      set(await window.portfolio?.links?.(input));
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  useEffect(() => void send({ type: "status" }), []);
  return (
    <section className="reading link-settings" aria-label="Links from chats">
      <h3>Links from chats</h3>
      {state && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={state.on}
              disabled={busy || state.state === "elsewhere"}
              onChange={(e) => void send({ type: "open", on: e.target.checked })}
            />
            Open issues from links in a chat
          </label>
          <p>
            When an agent writes an issue as a link in a chat on this computer, a click opens it
            here. It works while Hub is open.
          </p>
        </>
      )}
      <div role="status">
        {state?.state === "taken" && (
          <p>Another program uses the address for links, so links from chats don't open here.</p>
        )}
        {state?.state === "elsewhere" && (
          <p>Links open in the Hub you use every day, and this is another copy.</p>
        )}
      </div>
      {failed && <p role="alert">That didn't work. Try again.</p>}
    </section>
  );
}
