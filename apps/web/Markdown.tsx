import type { Token, Tokens } from "marked";
import { Component, type ReactNode, useMemo } from "react";
import { KeyText } from "./KeyText";
import { type Formatted, formatInline, formatMarkdown, tooWide } from "./markdownLex";

// Text written by the owner, agents and dropped notes is Markdown. It is shown
// as inert React elements: raw HTML stays visible as text, links never navigate
// and images never load (ADR 0040). An issue key that the catalog has opens that
// issue, in text only and never in code or a link (B127). marked only tokenizes;
// nothing here uses innerHTML. Formatting is bounded (markdownLex.ts): wide tables, deep nesting
// and the part of a long text past the token budget are shown as written.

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

/** `live` is off where a key must stay text: in a link, and in a line that can stand in a button. */
function inline(tokens: Token[] | undefined, key = "", live = true): ReactNode[] {
  return (tokens ?? []).map((t, i) => inlineToken(t, `${key}${i}`, live));
}

function inlineToken(token: Token, key: string, live: boolean): ReactNode {
  switch (token.type) {
    case "text": {
      const t = token as Tokens.Text;
      if (t.tokens?.length) return <span key={key}>{inline(t.tokens, key, live)}</span>;
      return live ? <KeyText key={key} text={decode(t.text)} /> : decode(t.text);
    }
    case "escape":
      return (token as Tokens.Escape).text;
    case "strong":
      return <b key={key}>{inline((token as Tokens.Strong).tokens, key, live)}</b>;
    case "em":
      return <em key={key}>{inline((token as Tokens.Em).tokens, key, live)}</em>;
    case "del":
      return <del key={key}>{inline((token as Tokens.Del).tokens, key, live)}</del>;
    case "codespan":
      return <code key={key}>{(token as Tokens.Codespan).text}</code>;
    case "br":
      return <br key={key} />;
    case "link": {
      const t = token as Tokens.Link;
      const label = inline(t.tokens, key, false);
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
      // Inline HTML, text nested past the depth cap and anything unknown is shown as written.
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
      return (
        <p key={key}>{t.tokens ? inline(t.tokens, key) : <KeyText text={decode(t.text)} />}</p>
      );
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
    case "plain":
      // Nested past the depth cap: its source, as written.
      return (
        <pre key={key} className="md-plain">
          {token.raw}
        </pre>
      );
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
                {(child as Tokens.Text).tokens ? (
                  inline((child as Tokens.Text).tokens, `${key}${i}.${j}`)
                ) : (
                  <KeyText text={decode((child as Tokens.Text).text)} />
                )}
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
      if (tooWide(t))
        return (
          <div key={key}>
            <p className="md-note">This table is too large to format, so it is shown as written.</p>
            <pre className="md-plain">{t.raw}</pre>
          </div>
        );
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

/**
 * Formatted text kept by its text, so a page that renders again, as the app
 * does every few seconds, never formats the same text twice. Bounded, oldest
 * first; long documents are left to the Docs reader's worker.
 */
const kept = { block: new Map<string, Formatted>(), inline: new Map<string, Formatted>() };
const keptChars = 512 * 1024;
const keptTexts = 256;
let keptSize = 0;
export function cachedFormat(text: string, oneLine = false): Formatted {
  const map = oneLine ? kept.inline : kept.block;
  const hit = map.get(text);
  if (hit) {
    map.delete(text);
    map.set(text, hit);
    return hit;
  }
  const result = oneLine ? formatInline(text) : formatMarkdown(text);
  if (text.length > keptChars / 4) return result;
  map.set(text, result);
  keptSize += text.length;
  for (const m of [kept.block, kept.inline])
    for (const old of m.keys()) {
      if (keptSize <= keptChars && m.size <= keptTexts) break;
      m.delete(old);
      keptSize -= old.length;
    }
  return result;
}

function shownAsWritten(text: string, why: string) {
  return (
    <>
      <p className="md-note">{why}</p>
      <pre className="md-plain">{text}</pre>
    </>
  );
}

function blocks(f: Formatted, text: string): ReactNode {
  if ("failed" in f)
    return shownAsWritten(text, "This text could not be formatted, so it is shown as written.");
  return (
    <>
      {block(f.tokens)}
      {f.rest !== undefined &&
        shownAsWritten(f.rest, "The rest is shown as written, because it is too long to format.")}
    </>
  );
}

/**
 * Renders tokens already formatted, such as the Docs reader's from its worker.
 * `text` is shown as written when formatting failed.
 */
export function FormattedMarkdown({
  formatted: f,
  text,
  className,
}: {
  formatted: Formatted;
  text: string;
  className?: string;
}) {
  const content = useMemo(() => blocks(f, text), [f, text]);
  return <div className={`md${className ? ` ${className}` : ""}`}>{content}</div>;
}

/** Shows the text as written if rendering it throws, so one document cannot blank the page. */
export class RenderGuard extends Component<
  { text: string; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="md">
        {shownAsWritten(
          this.props.text,
          "This document could not be shown as Markdown, so it is shown as written.",
        )}
      </div>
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
  const content = useMemo(() => {
    const f = cachedFormat(text, oneLine);
    if (!oneLine) return blocks(f, text);
    if ("failed" in f) return text;
    return [...inline(f.tokens, "", false), f.rest ?? ""];
  }, [text, oneLine]);
  return oneLine ? (
    <span className={classes}>{content}</span>
  ) : (
    <div className={classes}>{content}</div>
  );
}
