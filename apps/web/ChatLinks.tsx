import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { linkEvent } from "../../packages/contracts/links";
import { parseKey } from "../../packages/core/keys";
import { demo } from "./catalog";

/**
 * Links from a chat (B128, W24). Main passes on the key of the issue that a link names, and it
 * opens here. What the owner is typing comes first: then the link waits, and says so.
 */

/** The last one that came and hasn't opened. It is here before the page is, and outlives it. */
let waiting: string | undefined;
let heard = () => {};

const fields =
  "textarea,input:not([type]),input:is([type=text],[type=number],[type=date],[type=time])";
type Field = HTMLInputElement | HTMLTextAreaElement;
/** Where the owner has typed. A search isn't among them, since each page keeps its own. */
const typedIn = new Set<Field>();
/** Whether something they typed on a page is still there. */
function typing() {
  for (const field of typedIn) if (!field.isConnected || !field.value.trim()) typedIn.delete(field);
  return typedIn.size > 0;
}
if (!demo) {
  window.addEventListener(linkEvent, (event) => {
    const key = event instanceof CustomEvent ? event.detail : undefined;
    if (typeof key !== "string" || !parseKey(key)) return;
    waiting = key;
    heard();
  });
  document.addEventListener("input", ({ target }) => {
    if (target instanceof Element && target.matches(fields) && !target.closest("dialog"))
      typedIn.add(target as Field);
  });
}

type Line = {
  text: string;
  /** The dialog it stands in, since that covers the page. */
  dialog?: Element;
  anyway?: () => void;
};

/**
 * Calls `openKey` with the key a link names, once nothing is open or typed that this would take
 * away. Gives back the line that says why it waits, or that nothing has the key.
 */
export function useChatLinks({
  ready,
  held,
  openKey,
}: {
  /** The catalog has been read. */
  ready: boolean;
  /** A form is open on the page. */
  held: boolean;
  /** False when nothing has the key. */
  openKey: (key: string) => Promise<boolean>;
}): ReactNode {
  const [line, say] = useState<Line>();
  const now = useRef({ held, openKey });
  now.current = { held, openKey };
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
      if (!dialog && !now.current.held && !typing()) return void open(key);
      const text = dialog
        ? `${key} opens when you close this.`
        : `${key} opens when you're done on this page.`;
      say((had) =>
        had?.text === text && had.dialog === dialog
          ? had
          : dialog
            ? { text, dialog }
            : { text, anyway: () => void open(key) },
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

function LinkLine({ text, anyway, close }: Line & { close: () => void }) {
  const [said, say] = useState("");
  // A screen reader says what comes into a place that is there already.
  useEffect(() => {
    const timer = setTimeout(() => say(text), 100);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <div className="link-line">
      <span role="status">{said}</span>
      {anyway && (
        <button type="button" onClick={anyway}>
          Open it anyway
        </button>
      )}
      <button type="button" aria-label="Close this message" onClick={close}>
        <X size={15} />
      </button>
    </div>
  );
}
