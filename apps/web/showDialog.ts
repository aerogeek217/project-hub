/** A list or a small menu that is open in a dialog, and that Escape and a click elsewhere close. */
const lists = "select:open,input:open,:popover-open:not([role=tooltip]),[data-open-list]";
const guarded = new WeakSet<HTMLDialogElement>();

/**
 * With a list open, Escape and a click outside are meant for the list. The second press of a
 * double-click isn't an answer to a question that the first one opened.
 */
function guard(dialog: HTMLDialogElement) {
  let held = false;
  const on = (type: string, hear: (event: Event) => void) =>
    dialog.addEventListener(type, hear, true);
  on("pointerdown", () => {
    held = !!dialog.querySelector(lists);
  });
  on("mousedown", (event) => {
    if ((event as MouseEvent).detail > 1) held = true;
  });
  // It holds for this press only. The browser closes the dialog right after it is let go.
  for (const type of ["pointerup", "pointercancel"])
    on(type, () =>
      setTimeout(() => {
        held = false;
      }),
    );
  on("keydown", (event) => {
    // The browser closes these by itself. The app would take the key as meant for the dialog.
    if (
      (event as KeyboardEvent).key === "Escape" &&
      dialog.querySelector("select:open,[popover=auto]:popover-open")
    )
      event.stopPropagation();
  });
  on("cancel", (event) => {
    if (event.target !== dialog || !held) return;
    held = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  });
}

/**
 * Opens a dialog that a click outside closes (B168). The browser says it as it does for Escape, with
 * `cancel`, so a dialog that would lose something typed asks first in the same place.
 */
export function showDialog(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  if (!guarded.has(dialog)) guard(dialog);
  guarded.add(dialog);
  dialog.setAttribute("closedby", "any");
  dialog.showModal();
}

type Field = HTMLInputElement | HTMLTextAreaElement;
const changed = (field: Field) =>
  field instanceof HTMLInputElement && field.type === "checkbox"
    ? field.checked !== field.defaultChecked
    : field.value !== field.defaultValue;
/**
 * Whether something in it isn't saved, which closing would lose: a part that says so itself with
 * `data-unsaved`, or a field in a form with `data-fields` that isn't as it was drawn.
 */
export const holdsUnsaved = (dialog: HTMLElement | null) =>
  !!dialog?.querySelector("[data-unsaved]") ||
  [...(dialog?.querySelectorAll<Field>("[data-fields] :is(input,textarea)") ?? [])].some(changed);
