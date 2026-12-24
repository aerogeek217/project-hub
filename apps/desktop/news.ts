import type { WebContents } from "electron";
import { changedEvent } from "../../packages/contracts";

/** The page hears of many writes in a row at most this often. */
export const newsEveryMs = 100;
/**
 * Tells the page that something was saved, and not what: it asks for that itself (B141). The first
 * write is told at once, and those that come right after it together.
 */
export function newsTo(page: Pick<WebContents, "send" | "isDestroyed">) {
  let resting = false;
  let more = false;
  function tell() {
    if (page.isDestroyed()) return;
    page.send(changedEvent);
    resting = true;
    setTimeout(() => {
      resting = false;
      if (more) tell();
    }, newsEveryMs).unref();
    more = false;
  }
  return () => {
    if (resting) more = true;
    else tell();
  };
}
