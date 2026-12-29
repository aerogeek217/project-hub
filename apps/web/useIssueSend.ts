import { type RefObject, useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Wrote } from "../../packages/core/onNewest";
import { toldOf } from "../../packages/core/undoDesk";
import { useAnswerDesk } from "./Answers";
import { staysIn } from "./answerFocus";
import { useHeldBack } from "./useHeldBack";
import { lineOf } from "./useSaving";
import { useWrite } from "./useWrite";
import type { Send } from "./WorkForm";

type Action = Parameters<Send>[0];
/**
 * Saves what the owner changes on an open issue, in the panel and in the Inbox alike (B181): one
 * change at a time, with the focus where it was, and what was refused to say in its place.
 */
export function useIssueSend({
  project,
  item,
  put,
  within,
  refuse,
  saved,
}: {
  project: Project | undefined;
  /** The issue, or undefined for a new one. */
  item: string | undefined;
  put: (p: Project) => void;
  /** Something in the panel or the pane, which keeps the focus. */
  within: RefObject<HTMLElement | null>;
  /** Takes a refusal that something else says. True when it did. */
  refuse?: (action: Action, sent: Extract<Wrote, { ok: false }>) => boolean;
  saved?: (action: Action, sent: Extract<Wrote, { ok: true }>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const had = useRef<Element | null>(null);
  const write = useWrite(project ? [project] : [], put);
  const heldBack = useHeldBack();
  const answers = useAnswerDesk();
  // A field that saves is off for a moment, and a button can be gone after it: the focus stays here.
  useEffect(() => {
    const from = had.current;
    if (busy || !from) return;
    had.current = null;
    const at = document.activeElement;
    if (at && at !== document.body && at !== from) return;
    if (from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true });
    return staysIn(within.current?.closest("aside"));
  }, [busy]);
  async function once(p: Project, action: Action, opened: Parameters<Send>[1], anyway: boolean) {
    had.current = document.activeElement;
    setBusy(true);
    const sent = await write(p, action, opened, anyway);
    setBusy(false);
    if (!sent.ok) {
      setError(sent.held || refuse?.(action, sent) ? "" : sent.text);
      return sent;
    }
    setError("");
    // Some of what is changed here is an answer, and that says so in the bar, with Undo (B166).
    const told = toldOf(sent.project, sent.requestId);
    if (told && item !== undefined) answers.say({ ...lineOf(sent.project, item), ...told });
    saved?.(action, sent);
    return sent;
  }
  const send: Send = async (action, opened) => {
    if (!project) return false;
    const go = (anyway: boolean) => once(project, action, opened, anyway);
    const sent = await go(false);
    return !sent.ok && sent.held ? heldBack(project, action, sent.held, go) : sent.ok;
  };
  return { busy, error, send };
}
