/**
 * Plain text in which an issue's key will open that issue (B127, W21). For now it draws the text
 * as it is. Nothing else in it is ever a link, a button or Markdown.
 */
export function KeyText({ text }: { text: string }) {
  return text;
}
