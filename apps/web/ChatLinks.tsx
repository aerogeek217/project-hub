import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { linkEvent } from "../../packages/contracts/links";
import { parseKey } from "../../packages/core/keys";
import { demo } from "./catalog";
import { writesInPanel } from "./IssuePanel";

/**
 * Links from a chat (B128, W24). Main passes on the key of the issue that a link names, and it
 * opens here, beside the page. What the owner is writing where it would open comes first: then the
 * link waits, and says so.
 */

/** When the owner last typed in a field anywhere in Hub, which a link would take the focus from. */
let typed = Number.NEGATIVE_INFINITY;
/** How long they have to pause. Whoever chooses a link in another program has stopped for longer. */
const pause = 2000;
/** The last one that came and hasn't opened. It is here before the page is, and outlives it. */
let waiting: string | undefined;
let heard = () => {};
const typing = "textarea,input:not([type=checkbox],[type=radio])";

if (!demo) {
  window.addEventListener(
    "input",
    ({ target }) => {
      if (target instanceof Element && target.matches(typing)) typed = performance.now();
    },
    true,
  );
  window.addEventListener(linkEvent, (event) => {
    const key = event instanceof CustomEvent ? event.detail : undefined;
    if (typeof key !== "string" || !parseKey(key)) return;
    waiting = key;
    heard();
  });
}

type Line = {
  text: string;
  /** The dialog it stands in, since that covers the page. */
  dialog?: Element;
};

/**
 * Calls `openKey` with the key a link names, once nothing is open or written that this would take
 * away. Gives back the line that says why it waits, or that nothing has the key.
 */
export function useChatLinks({
  ready,
  held,
  known,
  openKey,
}: {
  /** The catalog has been read. */
  ready: boolean;
  /** Something on the page holds what it was read from. */
  held: boolean;
  /** Whether the catalog as it was read has the key. If not, it has to be read again. */
  known: (key: string) => boolean;
  /** False when nothing has the key. */
  openKey: (key: string) => Promise<boolean>;
}): ReactNode {
  const [line, say] = useState<Line>();
  const now = useRef({ held, known, openKey });
  now.current = { held, known, openKey };
  useEffect(() => {
    if (!ready || demo) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function open(key: string) {
      waiting = undefined;
      clearTimeout(timer);
      say(undefined);
      try {
        if (!(await now.current.openKey(key))) say({ text: `There is no ${key} in this Hub.` });
      } catch {
        say({ text: `Hub couldn't look up ${key}. Open the link again.` });
      }
    }
    function look() {
      clearTimeout(timer);
      const key = waiting;
      if (!key) return;
      const dialog = [...document.querySelectorAll("dialog[open]")].at(-1);
      const writing = writesInPanel() || (now.current.held && !now.current.known(key));
      const types = performance.now() - typed < pause;
      if (!dialog && !writing && !types) return void open(key);
      const text = dialog
        ? `${key} opens when you close this.`
        : writing
          ? `${key} opens when you've saved or closed what you're writing.`
          : `${key} opens when you stop typing.`;
      say((had) =>
        had?.text === text && had.dialog === dialog ? had : { text, ...(dialog ? { dialog } : {}) },
      );
      timer = setTimeout(look, 300);
    }
    heard = look;
    look();
    return () => {
      heard = () => {};
      clearTimeout(timer);
    };
  }, [ready]);
  if (!line) return null;
  return createPortal(
    <LinkLine
      key={line.text}
      {...line}
      close={() => {
        waiting = undefined;
        say(undefined);
      }}
    />,
    line.dialog ?? document.body,
  );
}

function LinkLine({ text, close }: Line & { close: () => void }) {
  const [said, say] = useState("");
  // A screen reader says what comes into a place that is there already.
  useEffect(() => {
    const timer = setTimeout(() => say(text), 100);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <div className="link-line">
      <span role="status">{said}</span>
      <button type="button" aria-label="Close this message" onClick={close}>
        <X size={15} />
      </button>
    </div>
  );
}
