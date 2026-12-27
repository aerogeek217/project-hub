import { useEffect, useRef, useState } from "react";
import { newComputers, newComputersText } from "../../packages/core/joined";
import { focusPlace } from "./answerFocus";
import { askServer } from "./catalog";
import type { Server } from "./useServer";

/** In the frame of every page: a computer has joined that wasn't let in from here (B103, S07). */
export function NewComputers({ server, open }: { server: Server; open: () => void }) {
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const news = newComputers(server.state);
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
  if (!news.length) return null;
  return (
    <>
      <p>
        {newComputersText(news)}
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
              const next = await askServer({ type: "seen", keys: news.map(({ key }) => key) });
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
        <button type="button" className="primary" onClick={open}>
          Open Settings
        </button>
      </div>
    </>
  );
}
