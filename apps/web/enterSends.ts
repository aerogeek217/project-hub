import type { KeyboardEvent } from "react";

/**
 * Enter posts a message and Shift+Enter starts a new line in it, as in any chat (B169). Only for
 * messages: a reason or a description goes with a button that says what else it does.
 */
export function enterSends(e: KeyboardEvent<HTMLElement>) {
  const box = e.target;
  if (!(box instanceof HTMLTextAreaElement) || e.key !== "Enter" || e.shiftKey || e.altKey) return;
  // This Enter picks a word where the keyboard offers some, as for Japanese.
  if (e.nativeEvent.isComposing) return;
  e.preventDefault();
  // Held down it is one press, and an empty message is none.
  if (!e.repeat && box.value.trim()) box.form?.requestSubmit();
}
