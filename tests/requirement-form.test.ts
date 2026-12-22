import { createElement, type MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, expect, test, vi } from "vitest";
import { proposedDifferences } from "../packages/core/requirementPage";
import { bench } from "./fixtures/requirements";

/* What the project page draws of a requirement (B62). It reads the window as it loads. */
type Page = typeof import("../apps/web/Requirements") & typeof import("../apps/web/Focus");
let page: Page;
beforeAll(async () => {
  vi.stubGlobal("location", { protocol: "file:" });
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  page = { ...(await import("../apps/web/Requirements")), ...(await import("../apps/web/Focus")) };
});

test("a change is drawn whole on both sides, however long and wherever it differs (B62)", () => {
  const b = bench();
  // Long enough to be cut anywhere else on the page, by characters and by lines.
  const long = `${"It holds its pitch from a cold start. ".repeat(20)}It ends `;
  const many = `${Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join("\n")}\nIt ends `;
  const id = b.need("Stay in tune", {
    statement: `${long}well.`,
    criteria: [{ text: `${many}well.` }],
  });
  b.propose({ statement: `${long}badly.` }, id);
  const drawn = () => {
    const list = proposedDifferences(b.state.p, b.view(id));
    const html = renderToStaticMarkup(
      createElement(page.Differences, { list, sides: ["Now", "Proposed"] }),
    );
    expect(html).not.toMatch(/Show all|\u2026/);
    return html.split("<small>Proposed</small>");
  };
  const [now, proposed] = drawn();
  expect(now).toContain("It ends well.");
  expect(proposed).toContain("It ends badly.");
  b.settle(id, "keep");
  // An agent writes less than the owner may, so its own text is the short one here.
  b.propose({ criteria: [{ n: 1, text: "It ends badly." }] }, id);
  const [before, after] = drawn();
  expect(before).toContain("Line 30\nIt ends well.");
  expect(after).toContain("It ends badly.");
});

test("only the first click of a double-click answers, and a key always does (B62)", () => {
  const press = vi.fn();
  const click = (detail: number) => page.firstClick(press)({ detail } as MouseEvent);
  click(1);
  expect(press).toHaveBeenCalledTimes(1);
  // The second half of a double-click, and a third, land on whatever came under the pointer.
  click(2);
  click(3);
  expect(press).toHaveBeenCalledTimes(1);
  // Enter and Space send a click with no count.
  click(0);
  expect(press).toHaveBeenCalledTimes(2);
});
