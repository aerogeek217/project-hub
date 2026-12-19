import { Lexer, type Token, type Tokens } from "marked";
import type { ReactNode } from "react";

// Text written by the owner, agents and dropped notes is Markdown. It is shown
// as inert React elements: raw HTML stays visible as text, links never navigate
// and images never load (ADR 0040). marked only tokenizes; nothing here uses
// innerHTML.

const named: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  copy: "©",
  reg: "®",
  trade: "™",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  rarr: "→",
  larr: "←",
  middot: "·",
};

export function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (whole, ref: string) => {
    if (ref[0] !== "#") return named[ref.toLowerCase()] ?? whole;
    const code =
      ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : Number(ref.slice(1));
    // Control, surrogate and direction characters stay as written.
    if (
      !code ||
      code > 0x10ffff ||
      (code >= 0xd800 && code <= 0xdfff) ||
      code < 32 ||
      (code >= 0x7f && code < 0xa0) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    )
      return whole;
    return String.fromCodePoint(code);
  });
}

function inline(tokens: Token[] | undefined, key = ""): ReactNode[] {
  return (tokens ?? []).map((t, i) => inlineToken(t, `${key}${i}`));
}

function inlineToken(token: Token, key: string): ReactNode {
  switch (token.type) {
    case "text": {
      const t = token as Tokens.Text;
      return t.tokens?.length ? <span key={key}>{inline(t.tokens, key)}</span> : decode(t.text);
    }
    case "escape":
      return (token as Tokens.Escape).text;
    case "strong":
      return <b key={key}>{inline((token as Tokens.Strong).tokens, key)}</b>;
    case "em":
      return <em key={key}>{inline((token as Tokens.Em).tokens, key)}</em>;
    case "del":
      return <del key={key}>{inline((token as Tokens.Del).tokens, key)}</del>;
    case "codespan":
      return <code key={key}>{(token as Tokens.Codespan).text}</code>;
    case "br":
      return <br key={key} />;
    case "link": {
      const t = token as Tokens.Link;
      const label = inline(t.tokens, key);
      const plain = t.text.trim() === t.href.trim();
      return (
        <span key={key} className="md-link" title={t.href}>
          {label}
          {!plain && <span className="md-href"> ({t.href})</span>}
        </span>
      );
    }
    case "image": {
      const t = token as Tokens.Image;
      return (
        <span key={key} className="md-image" title={t.href}>
          [image{t.text ? `: ${t.text}` : ""}]
        </span>
      );
    }
    case "checkbox":
      return null;
    default:
      // Inline HTML and anything unknown is shown exactly as written.
      return "raw" in token ? token.raw : "";
  }
}

function block(tokens: Token[], key = ""): ReactNode[] {
  return tokens.map((t, i) => blockToken(t, `${key}${i}.`));
}

function blockToken(token: Token, key: string): ReactNode {
  switch (token.type) {
    case "space":
    case "def":
    case "checkbox":
      return null;
    case "heading": {
      const t = token as Tokens.Heading;
      const content = inline(t.tokens, key);
      // Headings inside a page stay below the page's own headings.
      if (t.depth <= 1)
        return (
          <h4 key={key} className="md-h1">
            {content}
          </h4>
        );
      if (t.depth === 2)
        return (
          <h5 key={key} className="md-h2">
            {content}
          </h5>
        );
      return (
        <h6 key={key} className="md-h3">
          {content}
        </h6>
      );
    }
    case "paragraph":
      return <p key={key}>{inline((token as Tokens.Paragraph).tokens, key)}</p>;
    case "text": {
      const t = token as Tokens.Text;
      return <p key={key}>{t.tokens ? inline(t.tokens, key) : decode(t.text)}</p>;
    }
    case "code":
      return (
        <pre key={key}>
          <code>{(token as Tokens.Code).text}</code>
        </pre>
      );
    case "blockquote":
      return <blockquote key={key}>{block((token as Tokens.Blockquote).tokens, key)}</blockquote>;
    case "hr":
      return <hr key={key} />;
    case "list": {
      const t = token as Tokens.List;
      const items = t.items.map((item, i) => (
        <li key={`${key}${i}`} className={item.task ? "md-task" : undefined}>
          {item.task && (
            <input
              type="checkbox"
              defaultChecked={!!item.checked}
              disabled
              aria-label={item.checked ? "Done" : "Not done"}
            />
          )}
          {item.tokens.map((child, j) =>
            // Tight lists hold bare text; keep it on the bullet's line.
            child.type === "text" && !item.loose ? (
              <span key={`${key}${i}.${j}`}>
                {(child as Tokens.Text).tokens
                  ? inline((child as Tokens.Text).tokens, `${key}${i}.${j}`)
                  : decode((child as Tokens.Text).text)}
              </span>
            ) : (
              blockToken(child, `${key}${i}.${j}.`)
            ),
          )}
        </li>
      ));
      if (t.ordered) {
        const start = Number(t.start);
        return (
          <ol key={key} start={Number.isFinite(start) && start !== 1 ? start : undefined}>
            {items}
          </ol>
        );
      }
      return <ul key={key}>{items}</ul>;
    }
    case "table": {
      const t = token as Tokens.Table;
      const align = (a: Tokens.TableCell["align"]) => (a ? { textAlign: a } : undefined);
      return (
        <div key={key} className="md-table">
          <table>
            <thead>
              <tr>
                {t.header.map((cell, i) => (
                  <th key={i} style={align(cell.align)}>
                    {inline(cell.tokens, `${key}h${i}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {t.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, i) => (
                    <td key={i} style={align(cell.align)}>
                      {inline(cell.tokens, `${key}${r}.${i}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    default:
      // Block HTML is shown as text, never parsed.
      return (
        <p key={key} className="md-raw">
          {"raw" in token ? String(token.raw).trim() : ""}
        </p>
      );
  }
}

/** Renders Markdown as inert elements. `inline` keeps one-line fields on one line. */
export function Markdown({
  text,
  inline: oneLine = false,
  className,
}: {
  text: string;
  inline?: boolean;
  className?: string;
}) {
  const classes = `md${className ? ` ${className}` : ""}`;
  if (oneLine)
    return <span className={classes}>{inline(Lexer.lexInline(text, { gfm: true }))}</span>;
  return <div className={classes}>{block(Lexer.lex(text, { gfm: true }))}</div>;
}
