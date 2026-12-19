import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { decode, Markdown } from "../apps/web/Markdown";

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
