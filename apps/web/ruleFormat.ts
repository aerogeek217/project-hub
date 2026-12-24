import type { Token, Tokens } from "marked";
import { cachedFormat } from "./Markdown";

/**
 * What agents read in a text and formatting doesn't show (B156): where a link leads when that stands
 * in a line of its own, the label of a code block, the title of a link and the address of a picture.
 * Everything else that Markdown can hold is shown, a comment as well.
 */
export function hidesIn(text: string): string[] {
  const found = new Set<string>();
  const look = (tokens: readonly Token[] = []) => {
    for (const token of tokens) {
      if (token.type === "def") found.add("a line that says where a link leads");
      if (token.type === "code" && (token as Tokens.Code).lang?.trim())
        found.add("the label of a code block");
      if (token.type === "link" && (token as Tokens.Link).title) found.add("the title of a link");
      if (token.type === "image") found.add("the address of a picture");
      if (token.type === "table") {
        const { header, rows } = token as Tokens.Table;
        for (const cell of [...header, ...rows.flat()]) look(cell.tokens);
      }
      if (token.type === "list") for (const item of (token as Tokens.List).items) look(item.tokens);
      if ("tokens" in token) look(token.tokens);
    }
  };
  const formatted = cachedFormat(text);
  if ("tokens" in formatted) look(formatted.tokens);
  return [...found];
}
