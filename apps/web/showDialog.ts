/**
 * Opens a dialog that a click outside closes (B168). The browser says it as it does for Escape, with
 * `cancel`, so a dialog that would lose something typed asks first in the same place.
 */
export function showDialog(dialog: HTMLDialogElement | null) {
  dialog?.setAttribute("closedby", "any");
  dialog?.showModal();
}
/** Whether something in it says that it isn't saved, which closing would lose. */
export const holdsUnsaved = (dialog: HTMLElement | null) =>
  !!dialog?.querySelector("[data-unsaved]");
