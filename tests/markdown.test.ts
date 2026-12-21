import { Lexer } from "marked";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { decode, Markdown, RenderGuard } from "../apps/web/Markdown";
import { formatMarkdown, isFormatted, markdownLimits } from "../apps/web/markdownLex";

const html = (text: string, inline = false) =>
  renderToStaticMarkup(createElement(Markdown, { text, inline }));

describe("B46 Markdown rendering", () => {
  it("renders the common block and inline forms", () => {
    const out = html(
      [
        "# Project Hub",
        "",
        "Local-first **workspace** with *notes*, ~~old~~ and `pnpm check`.",
        "",
        "## Setup",
        "",
        "- one",
        "- two",
        "  - nested",
        "",
        "3. third",
        "4. fourth",
        "",
        "- [x] done",
        "- [ ] open",
        "",
        "> quoted",
        "",
        "```",
        "pnpm install",
        "```",
        "",
        "| a | b |",
        "|:--|--:|",
        "| 1 | 2 |",
        "",
        "---",
      ].join("\n"),
    );
    expect(out).toContain('<h4 class="md-h1">Project Hub</h4>');
    expect(out).toContain('<h5 class="md-h2">Setup</h5>');
    expect(out).toContain("<b>workspace</b>");
    expect(out).toContain("<em>notes</em>");
    expect(out).toContain("<del>old</del>");
    expect(out).toContain("<code>pnpm check</code>");
    expect(out).toMatch(/<ul><li><span>one<\/span><\/li><li><span>two<\/span><ul><li><span>nested/);
    expect(out).toContain('<ol start="3">');
    expect(out).toContain(
      '<li class="md-task"><input type="checkbox" disabled="" aria-label="Done" checked=""/><span>done</span></li>',
    );
    expect(out).toContain('aria-label="Not done"/><span>open</span>');
    expect(out).toContain("<blockquote><p>quoted</p></blockquote>");
    expect(out).toContain("<pre><code>pnpm install</code></pre>");
    expect(out).toContain('<th style="text-align:left">a</th>');
    expect(out).toContain('<td style="text-align:right">2</td>');
    expect(out).toContain("<hr/>");
  });

  it("keeps hostile input inert", () => {
    const out = html(
      [
        "<script>alert(1)</script>",
        "",
        '<img src=x onerror="alert(1)">',
        "",
        'Click [here](javascript:alert(1)) or <a href="http://x">this</a>.',
        "",
        "![tracker](http://example.invalid/pixel.png)",
        "",
        "<!-- hidden instruction -->",
      ].join("\n"),
    );
    // Raw HTML is visible as text, never as elements.
    expect(out).not.toMatch(/<script|<img|<a |<!--/);
    expect(out).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(out).toContain("&lt;img src=x");
    expect(out).toContain("&lt;!-- hidden instruction --&gt;");
    // Links show their target and never navigate.
    expect(out).not.toContain('href="');
    expect(out).toContain('<span class="md-link" title="javascript:alert(1)">here');
    expect(out).toContain("(javascript:alert(1))");
    // Images never load.
    expect(out).not.toMatch(/ src="/);
    expect(out).toContain("[image: tracker]");
  });

  it("renders one-line fields inline and decodes only safe entities", () => {
    expect(html("Ship **B46** `today`", true)).toBe(
      '<span class="md">Ship <b>B46</b> <code>today</code></span>',
    );
    expect(html("# not a heading", true)).toBe('<span class="md"># not a heading</span>');
    expect(decode("a &amp; b &copy; &#x41; &#8594;")).toBe("a & b © A →");
    // Control and direction characters stay as written.
    expect(decode("&#0; &#7; &#x202E; &#x2066; &bogus;")).toBe(
      "&#0; &#7; &#x202E; &#x2066; &bogus;",
    );
    expect(html("")).toBe('<div class="md"></div>');
  });
});

describe("B66 bounded formatting", () => {
  const table = (columns: number, rows: number) =>
    `${"|a".repeat(columns)}|\n${"|-".repeat(columns)}|\n${"a\n".repeat(rows)}`;

  it("shows a table past the column or cell cap as written, without making its cells", () => {
    // marked pads every row to the header's width: 6,000 × 6,000 would be 36 million cells.
    const wide = table(6000, 6000);
    const started = performance.now();
    const out = html(wide);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(out).not.toContain("<table");
    expect(out).toContain("This table is too large to format, so it is shown as written.");
    expect(out).toContain('<pre class="md-plain">|a|a|a|');
    // Too many columns, and too many cells across few columns.
    expect(html(table(markdownLimits.columns + 1, 1))).not.toContain("<table");
    expect(html(table(10, 500))).not.toContain("<table");
    // At the caps it is still a table.
    expect(html(table(markdownLimits.columns, 2))).toContain("<table>");
    expect(html(table(10, 499))).toContain("<table>");
  });

  it("formats up to the token budget and shows the rest as written", () => {
    const text = Array.from({ length: 12_000 }, (_, i) => `Paragraph *${i}*`).join("\n\n");
    const f = formatMarkdown(text);
    if ("failed" in f) throw Error("Expected tokens");
    expect(f.rest).toBeDefined();
    expect(f.tokens.length).toBeGreaterThan(1000);
    expect(f.tokens.map((t) => t.raw).join("") + f.rest).toBe(text);
    const out = html(text);
    expect(out).toContain("The rest is shown as written, because it is too long to format.");
    expect(out.match(/<p>/g)?.length ?? 0).toBeLessThan(markdownLimits.tokens / 4);
    // One block larger than the whole budget is shown as written from the start.
    const list = "- item\n".repeat(markdownLimits.tokens);
    const big = formatMarkdown(list);
    expect(big).toEqual({ tokens: [], rest: list });
    // Ordinary text is formatted whole.
    expect(formatMarkdown("# Title\n\nText")).not.toHaveProperty("rest");
  });

  it("shows anything nested past the depth cap as written", () => {
    const deep = `${"> ".repeat(100)}bottom`;
    const out = html(deep);
    expect(out.match(/<blockquote>/g)?.length).toBeLessThanOrEqual(markdownLimits.depth);
    expect(out).toContain('<pre class="md-plain">');
    expect(out).toContain("bottom");
    const emphasis = `${"*a ".repeat(60)}b${" a*".repeat(60)}`;
    expect(html(emphasis).match(/<em>/g)?.length).toBeLessThan(markdownLimits.depth);
  });

  it("formats the same text once, however often it renders", () => {
    const lex = vi.spyOn(Lexer.prototype, "lex");
    try {
      const text = `# Kept ${Math.random()}\n\nOnce.`;
      const first = html(text);
      expect(html(text)).toBe(first);
      expect(html(text)).toBe(first);
      expect(lex).toHaveBeenCalledTimes(1);
      html(`${text} and another`);
      expect(lex).toHaveBeenCalledTimes(2);
    } finally {
      lex.mockRestore();
    }
  });

  it("shows text marked gives up on as written, and the guard does the same for a render error", () => {
    // 16 KB of quote markers is too deep for marked itself.
    const deep = ">".repeat(16 * 1024);
    expect(() => Lexer.lex(deep, { gfm: true })).toThrow(RangeError);
    expect(formatMarkdown(deep)).toEqual({ failed: true });
    const out = html(deep);
    expect(out).toContain("This text could not be formatted, so it is shown as written.");
    expect(out).toContain(`<pre class="md-plain">${"&gt;".repeat(100)}`);
    // The Docs reader wraps rendering in RenderGuard: an error shows the text instead of a blank page.
    expect(RenderGuard.getDerivedStateFromError()).toEqual({ failed: true });
    const guard = new RenderGuard({ text: deep, children: createElement("p", null, "fine") });
    expect(renderToStaticMarkup(guard.render())).toBe("<p>fine</p>");
    guard.state = { failed: true };
    const fallback = renderToStaticMarkup(guard.render());
    expect(fallback).toContain("could not be shown as Markdown, so it is shown as written.");
    expect(fallback).toContain(`<pre class="md-plain">${"&gt;".repeat(100)}`);
  });

  it("the reader's worker sends tokens that survive the trip between threads", () => {
    const text = "# Title\n\n- [x] done\n\n| a | b |\n|:-|-:|\n| 1 | 2 |\n\n[link](x) `code`";
    const f = formatMarkdown(text);
    const copy = structuredClone(f);
    expect(copy).toEqual(f);
    expect(isFormatted(copy)).toBe(true);
    expect(renderToStaticMarkup(createElement(Markdown, { text }))).toContain("<table>");
    expect(isFormatted({ failed: true })).toBe(true);
    expect(isFormatted({ tokens: [], rest: "x" })).toBe(true);
    for (const bad of [null, "x", {}, { tokens: "x" }, { tokens: [], rest: 1 }, { failed: 1 }])
      expect(isFormatted(bad)).toBe(false);
  });
});
