/**
 * Copies text from a click. The desktop denies every page the clipboard
 * permission `navigator.clipboard` asks for, so this uses the older command,
 * which needs only the click. It hands the text over itself instead of selecting
 * it in a field, because nothing outside a window such as Settings can be
 * selected while that is open. False when nothing was copied.
 */
export function copyText(text: string) {
  let handed = false;
  const hand = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
    handed = true;
  };
  window.addEventListener("copy", hand, true);
  try {
    return document.execCommand("copy") && handed;
  } catch {
    return false;
  } finally {
    window.removeEventListener("copy", hand, true);
  }
}
