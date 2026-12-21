/**
 * Copies text from a click. The desktop denies every page the clipboard
 * permission `navigator.clipboard` asks for, so this uses the older command,
 * which needs only the click. False when nothing was copied.
 */
export function copyText(text: string) {
  const back = document.activeElement;
  const area = document.createElement("textarea");
  area.value = text;
  area.className = "copying";
  document.body.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    // The caller says it did not work.
  }
  area.remove();
  if (back instanceof HTMLElement) back.focus({ preventScroll: true });
  return ok;
}
