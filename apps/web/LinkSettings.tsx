import { useEffect, useState } from "react";
import type { LinksRequest, LinksState } from "../../packages/contracts/links";
import { Switch } from "./Setting";

/** The owner's switch for links from a chat, on this computer (B128). On at first. */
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
    <>
      {state && (
        <Switch
          name="Open issues from links in a chat"
          help={{
            label: "About links in a chat",
            text: "When an agent writes an issue as a link in a chat on this computer, a click opens it here. It works while Hub is open.",
          }}
          on={state.on}
          disabled={busy || state.state === "elsewhere"}
          set={(on) => void send({ type: "open", on })}
        >
          <div className="setting-more" role="status">
            {state.state === "taken" && (
              <p>Another program uses the address for links, so they don't open here.</p>
            )}
            {state.state === "elsewhere" && (
              <p>Links open in the Hub you use every day, and this is another copy.</p>
            )}
          </div>
        </Switch>
      )}
      {failed && <p role="alert">That didn't work. Try again.</p>}
    </>
  );
}
