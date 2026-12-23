import { Lexer, type Token, Tokenizer, type Tokens } from "marked";

/**
 * Turning Markdown into tokens, within bounds (ADR 0040, B66). No React here,
 * so the Docs reader's worker can run the same code off the main thread.
 *
 * marked pads every table row out to the header's width, so a wide header
 * over many short lines makes columns × rows cells: a table past these caps is
 * kept as written. Past the token budget the rest of a document is kept as
 * written, and so is anything nested deeper than `depth`. A document marked
 * gives up on, such as one nested thousands deep, is `failed`.
 */
export const markdownLimits = {
  /** Columns in one table. */
  columns: 64,
  /** Cells in one table, the header row included. */
  cells: 5000,
  /** Tokens formatted in one text, counting every block, inline token, item and cell. */
  tokens: 20_000,
  /** Nesting of blocks and inline tokens. */
  depth: 32,
} as const;

/** Tokens to show, then the rest of the text, as written, when the budget ran out. */
export type Formatted = { tokens: Token[]; rest?: string } | { failed: true };

/**
 * A table past the caps has no header or rows, so it is shown as written. So is a line in a
 * quote that says where a link leads, such as `[1]: address`. Markdown lets it count for the
 * whole text, so one person's words would show inside what another wrote (B65).
 */
class Bounded extends Tokenizer {
  private quotes = 0;
  override blockquote(src: string) {
    this.quotes++;
    try {
      return super.blockquote(src);
    } finally {
      this.quotes--;
    }
  }
  override def(src: string) {
    return this.quotes ? undefined : super.def(src);
  }
  override table(src: string): Tokens.Table | undefined {
    const cap = this.rules.block.table.exec(src);
    const delimiter = cap?.[2];
    if (cap && delimiter && this.rules.other.tableDelimiter.test(delimiter)) {
      const columns = delimiter.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").length;
      const body = cap[3]?.trimEnd() ?? "";
      const rows = body ? body.split("\n").length : 0;
      if (columns > markdownLimits.columns || columns * (rows + 1) > markdownLimits.cells)
        return { type: "table", raw: cap[0].replace(/\n+$/, ""), header: [], align: [], rows: [] };
    }
    return super.table(src);
  }
}

/** Whether a table token is past the caps, or was cut to none by the tokenizer. */
export function tooWide(table: Tokens.Table) {
  const columns = table.header.length;
  return (
    !columns ||
    columns > markdownLimits.columns ||
    columns * (table.rows.length + 1) > markdownLimits.cells
  );
}

/**
 * Counts a token and what it holds, replacing anything at `depth` or deeper
 * with a `plain` token of its source. Stops counting past `stop`.
 */
function cost(token: Token, depth: number, stop: number): number {
  let n = 1;
  /** Children at nesting `at`: counted, and replaced by their source from the depth cap on. */
  const visit = (children: Token[] | undefined, at: number) => {
    for (let i = 0; children && i < children.length && n <= stop; i++) {
      const child = children[i];
      if (!child) continue;
      if (at >= markdownLimits.depth) {
        children[i] = { type: "plain", raw: child.raw };
        n++;
      } else n += cost(child, at, stop - n);
    }
  };
  // A list's items and a table's cells count once each and hold the next level down.
  if (token.type === "list")
    for (const item of (token as Tokens.List).items) {
      n++;
      visit(item.tokens, depth + 2);
    }
  else if (token.type === "table") {
    const t = token as Tokens.Table;
    for (const cell of [...t.header, ...t.rows.flat()]) {
      n++;
      visit(cell.tokens, depth + 2);
    }
  } else if ("tokens" in token) visit(token.tokens, depth + 1);
  return n;
}

/** Keeps whole top-level tokens while they fit the budget; the rest is kept as written. */
function budget(tokens: Token[]): Formatted {
  let left = markdownLimits.tokens;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;
    left -= cost(token, 0, left);
    if (left < 0)
      return {
        tokens: tokens.slice(0, i),
        rest: tokens
          .slice(i)
          .map((t) => t.raw)
          .join(""),
      };
  }
  return { tokens };
}

/** A document's tokens, within the caps. */
export function formatMarkdown(text: string): Formatted {
  try {
    return budget(new Lexer({ gfm: true, tokenizer: new Bounded() }).lex(text));
  } catch {
    // marked throws a RangeError on very deep nesting.
    return { failed: true };
  }
}

/** A one-line field's inline tokens, within the same caps. */
export function formatInline(text: string): Formatted {
  try {
    return budget(Lexer.lexInline(text, { gfm: true }));
  } catch {
    return { failed: true };
  }
}

/** Whether a worker's reply has the shape `formatMarkdown` gives. */
export function isFormatted(value: unknown): value is Formatted {
  if (typeof value !== "object" || value === null) return false;
  if ("failed" in value) return value.failed === true;
  return (
    "tokens" in value &&
    Array.isArray(value.tokens) &&
    (!("rest" in value) || typeof value.rest === "string")
  );
}
