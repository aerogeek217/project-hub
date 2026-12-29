import { readdirSync, readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import type { WorkInput } from "../packages/contracts/work";
import { openHub } from "./fixtures/hub-page";
import { desk, open } from "./fixtures/idea-page";
import { openRow, pane, rows } from "./fixtures/inbox";
import { find, goTo, issue, issueRow, strip } from "./fixtures/nav";

/*
 * The line at the top of an issue: the words on the left and the buttons together on the right, at
 * every width (B184, W30).
 */
const soon = { timeout: 15_000 };
const button = (scope: Locator, name: string) => scope.getByRole("button", { name, exact: true });
async function box(of: Locator) {
  const is = await of.boundingBox();
  if (!is) throw Error("Not shown");
  return { ...is, right: is.x + is.width, bottom: is.y + is.height, middle: is.y + is.height / 2 };
}
/**
 * The page learns how much room an issue has a moment after that changes, and lays it out for that.
 * What is measured before is the old layout in the new width. The widths are those of `IssueSheet`.
 */
const fitted = (top: Locator) =>
  expect
    .poll(() =>
      top.evaluate((strip) => {
        const sheet = strip.closest<HTMLElement>(".sheet");
        const width = sheet?.clientWidth ?? 0;
        const fits =
          width >= 900 ? "side" : width >= 684 ? "row" : width >= 484 ? "pairs" : "small";
        return sheet?.dataset.room === fits;
      }),
    )
    .toBe(true);
/** How far the words and the buttons are from the edges at most. */
const margin = 30;
/**
 * The words begin at the left edge, and the buttons end at the right one, side by side. Where the
 * issue is narrow they are one above the other, each at that edge.
 */
async function tidy(top: Locator, names: string[]) {
  await fitted(top);
  const all = await box(top);
  const small = all.width < 560;
  const status = await box(top.locator(".sheet-status"));
  const words = await box(top.locator(".sheet-says"));
  expect(status.x - all.x).toBeLessThan(margin);
  if (words.y >= status.bottom) expect(words.x - all.x).toBeLessThan(margin);
  const buttons = [];
  for (const name of names) buttons.push(await box(button(top, name)));
  const last = buttons.at(-1);
  expect(all.right - (last?.right ?? 0)).toBeLessThan(margin);
  for (const [i, one] of buttons.entries()) {
    const next = buttons[i + 1];
    if (!next) continue;
    if (small) {
      expect(Math.abs(one.right - next.right)).toBeLessThan(1);
      expect(Math.abs(one.y - next.bottom)).toBeLessThan(24);
      continue;
    }
    expect(Math.abs(one.middle - next.middle)).toBeLessThan(2);
    expect(next.x - one.right).toBeGreaterThanOrEqual(4);
    expect(next.x - one.right).toBeLessThan(16);
  }
  // Nothing is over the words.
  for (const one of buttons)
    expect(one.x >= words.right || one.y >= words.bottom || one.bottom <= words.y).toBe(true);
}
const sizes = [
  { width: 1440, height: 900 },
  { width: 1000, height: 800 },
  { width: 390, height: 844 },
];
const act = (
  hub: Awaited<ReturnType<typeof openHub>>,
  name: string,
  operation: string,
  id: string,
  more: object = {},
) =>
  hub.agent(name, operation, { id, expectedRevision: hub.list().projects[0]?.revision, ...more });

for (const size of sizes)
  test(`the words are on the left and the buttons on the right at ${size.width} (B184, B189)`, async ({
    page,
  }) => {
    const hub = await openHub(page, {
      size,
      before: (hub) => {
        hub.grants = [{ name: "Builder" }, { name: "Nav" }];
        hub.issue("Rear cover");
        const action = { type: "start", item: "RA-1", body: "The hinge squeaks, @Owner." };
        hub.agent("Nav", "discuss", { action });
        hub.issue("Front cover");
        const waits = hub.issue("Print the lid");
        act(hub, "Builder", "claim", waits);
        const wait = { for: "The endurance run", wake: "owner" };
        act(hub, "Builder", "release", waits, { note: "It runs", wait });
      },
    });
    await expect(rows(page)).toHaveCount(2, soon);
    await openRow(page, /hinge squeaks/);
    await tidy(strip(pane(page)), ["Mark as read", "Move"]);
    await goTo(page, "Issues");
    await issueRow(page, "Front cover").click();
    await tidy(strip(issue(page)), ["Move"]);
    await button(strip(issue(page)), "Move").click();
    await button(strip(issue(page)), "Start it myself").click();
    await expect(button(strip(issue(page)), "Stop work")).toBeVisible(soon);
    await tidy(strip(issue(page)), ["Move"]);
    if (size.width > 1000) {
      await button(issue(page), "Full width").click();
      await tidy(strip(issue(page)), ["Stop work", "Move"]);
    }
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    hub.close();
  });
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * What lies over something else in the strip, what runs out of it, and whose turn it is broken into
 * lines, each in a few words.
 */
const faults = (top: Locator) =>
  top.evaluate((strip) => {
    const name = (e: Element) => (e.textContent ?? "").trim().slice(0, 30);
    const boxOf = (e: Element) => {
      if (e.tagName !== "P") return e.getBoundingClientRect();
      // Of a text only the words count, and not the empty rest of its lines.
      const words = document.createRange();
      words.selectNodeContents(e);
      return words.getBoundingClientRect();
    };
    const parts = [...strip.querySelectorAll(".sheet-status,.sheet-turn,p,button,input,textarea")]
      .filter((e) => e.getClientRects().length > 0 && !e.closest(".popup,.sr-only"))
      .map((e) => ({ e, box: boxOf(e) }));
    const all = strip.getBoundingClientRect();
    const out: string[] = [];
    for (const [i, { e, box }] of parts.entries()) {
      if (box.left < all.left || box.right > all.right) out.push(`${name(e)} runs out`);
      if (e.matches(".sheet-turn") && box.height > 32) out.push(`${name(e)} is in lines`);
      for (const { e: other, box: at } of parts.slice(i + 1)) {
        if (e.contains(other) || other.contains(e)) continue;
        const x = Math.min(box.right, at.right) - Math.max(box.left, at.left);
        const y = Math.min(box.bottom, at.bottom) - Math.max(box.top, at.top);
        if (x > 1 && y > 1) out.push(`${name(e)} lies over ${name(other)}`);
      }
    }
    return out;
  });
const widths = [320, 390, 600, 900, 1000, 1280, 1440, 1600, 1920];
/** At every width, beside the page and then with the full width where there is that choice. */
async function everywhere(page: Page, scope: Locator, what: string) {
  const wrong: string[] = [];
  for (const wide of [false, true]) {
    if (wide) await button(scope, "Full width").click();
    for (const width of wide ? widths.filter((one) => one >= 900) : widths) {
      await page.setViewportSize({ width, height: 900 });
      await fitted(strip(scope));
      const found = await faults(strip(scope));
      wrong.push(...found.map((one) => `${what} at ${width}${wide ? ", full" : ""}: ${one}`));
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  }
  await scope.getByRole("button", { name: /^Beside the/ }).click();
  return wrong;
}
test("nothing in the strip lies over anything else, at any width (B184, B189)", async ({
  page,
}) => {
  test.slow();
  const d = await desk();
  const by = (action: object, minutes: number, agent?: string) =>
    d.act(action as WorkInput, minutes, agent);
  const mine = { kind: "Human", name: "Owner" };
  const ready = "7d0a86d1-52a5-4e55-9f5e-0a2f6f6f0c12";
  const wait = { for: "The endurance run", wake: "owner" };
  const states: [string, (id: string) => unknown, object?][] = [
    ["To do", () => {}],
    ["on hold", (id) => by({ type: "hold", id, reason: "Rain" }, -5)],
    ["gone quiet", (id) => d.claim(id, -90)],
    [
      "waits",
      (id) => {
        d.claim(id, -20);
        by({ type: "release", id, note: "It runs", wait }, -10, "Builder");
      },
    ],
    ["handed in", (id) => d.deliver(id, -20)],
    ["put in Review", (id) => d.change(id, { stage: "Review" }, -10)],
    ["for an agent", (id) => d.deliver(id, -20), { reviewer: { kind: "Agent", name: "Planner" } }],
    [
      "asked",
      (id) => {
        d.claim(id, -20);
        d.ask(id, "Brass or steel?", -10, true);
      },
    ],
    ["added status", (id) => d.change(id, { stage: "Doing", stageId: ready }, -10)],
    [
      "added status, taken",
      (id) => {
        d.change(id, { stage: "Doing", stageId: ready }, -10);
        by({ type: "claim", id, worker: mine }, -5);
      },
    ],
    [
      "added status, on hold",
      (id) => {
        d.change(id, { stage: "Doing", stageId: ready }, -10);
        by({ type: "hold", id, reason: "Rain" }, -5);
      },
    ],
  ];
  const { stages, ...rest } = d.settings();
  const added = { id: ready, name: "Ready to assemble", color: "#336699" };
  d.settings({ ...rest, stages: [...stages, { ...added, semantic: "Doing" as const }] });
  for (const [name, make, more] of states) make(d.issue(`Print ${name}`, more));
  await open(page, d);
  const wrong: string[] = [];
  for (const [n, [name]] of states.entries()) {
    await find(page, `SY-${n + 1}`);
    await expect(issue(page).getByRole("heading", { name: `Print ${name}` })).toBeVisible(soon);
    wrong.push(...(await everywhere(page, issue(page), name)));
  }
  // In the Inbox the issue has the full width by itself where the window is wide.
  await goTo(page, "Inbox");
  for (const name of ["handed in", "put in Review"]) {
    await openRow(page, new RegExp(`Print ${name}`));
    wrong.push(...(await everywhere(page, pane(page), `${name}, in the Inbox`)));
  }
  expect(wrong).toEqual([]);
});

test("the browser takes every rule of the styles", async ({ page }) => {
  // It drops a whole rule without a word for one selector that it doesn't know.
  const dir = new URL("../apps/web/", import.meta.url);
  await page.goto("/");
  const wrong: string[] = [];
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".css"))) {
    const css = readFileSync(new URL(file, dir), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...css.matchAll(/([^{};]+)\{/g)]
      .map(([, one = ""]) => one.trim())
      .filter((one) => one && !/^(@|from$|to$|\d)/.test(one));
    expect(selectors.length, file).toBeGreaterThan(0);
    const dropped = await page.evaluate(
      (all) =>
        all.filter((one) => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(`${one}{color:red}`);
          return sheet.cssRules.length !== 1;
        }),
      selectors,
    );
    wrong.push(...dropped.map((one) => `${file}: ${one}`));
  }
  expect(wrong).toEqual([]);
});
