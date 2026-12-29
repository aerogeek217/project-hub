import { expect, type Locator, type Page, test } from "@playwright/test";
import type { IdeaDesk } from "./fixtures/idea-desk";
import { desk, hears, open, openPicture } from "./fixtures/idea-page";
import { choose, everyIssue, goTo, issue, issuesView, settingsButton, view } from "./fixtures/nav";

/* The owner names the columns and the statuses, and every page says those names (B154, ADR 0078). A
   stubbed desktop answers by the store's rules. Everything in it is made up. */
const button = (scope: Locator | Page, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const own: Record<string, string> = {
  ...{ Now: "This month", Next: "Soon", Later: "Someday" },
  ...{ "To do": "Open", Doing: "Under way", Review: "To check", Done: "Shipped" },
  Paused: "On the shelf",
};
/** The owner has renamed all of them. */
function rename(d: IdeaDesk) {
  const { lanes, stages, statuses, ...rest } = d.settings();
  const named = <Row extends { id: string; name: string }>(rows: Row[]) =>
    rows.map((row) => ({ ...row, name: own[row.id] ?? row.name }));
  d.settings({ ...rest, lanes: named(lanes), stages: named(stages), statuses: named(statuses) });
}
/** Whatever is in the page with a name of Hub's own in it, also what only a screen reader says. */
const hubs = (page: Page) =>
  page.evaluate(
    (words) => {
      const theirs = new RegExp(`(^|[^\\p{L}])(${words.join("|")})($|[^\\p{L}])`, "u");
      const said: string[] = [];
      for (const el of document.querySelectorAll("body *")) {
        if (el.closest("script,style")) continue;
        // What agents are at in an epic is a part of its page, and no status that can be renamed.
        if (el.matches('[data-part="doing"], [data-part="doing"] > h2')) continue;
        for (const name of ["aria-label", "title", "placeholder", "data-drop"])
          said.push(el.getAttribute(name) ?? "");
        // "Review" is also what the owner is asked to do, in the Inbox and on a button. Any other
        // name of Hub's still counts there.
        const asks = el.matches('.ip-word, select[aria-label="Kind"] option, .epic-go');
        for (const node of el.childNodes)
          if (node.nodeType === Node.TEXT_NODE && !(asks && node.textContent === "Review"))
            said.push(node.textContent ?? "");
      }
      return [...new Set(said.filter((one) => theirs.test(one)))];
    },
    [...Object.keys(own), "In progress"],
  );
/** Words that only look like one: the next row of the Inbox, a check, and what a project is at. */
const others = /^(Next( \(J\))?|Review:? .+|Now: )$/;
/** Opens everything that is folded, so that what it says is there. */
const unfold = (page: Page) =>
  page.evaluate(() => {
    for (const fold of document.querySelectorAll<HTMLDetailsElement>("details:not([open])"))
      fold.open = true;
  });
async function clean(page: Page, where: string) {
  // A fold can have others in it.
  for (let i = 0; i < 3; i++) await unfold(page);
  const said = (await hubs(page)).filter((one) => !others.test(one));
  expect.soft(said, where).toEqual([]);
}

test("every page has the owner's own names for the columns and the statuses (B154, H06)", async ({
  page,
}) => {
  const d = await desk();
  d.handsOn();
  const epic = (title: string, lane: string) => d.issue(title, { kind: "Epic", lane });
  const tune = epic("Play a tune", "Now");
  const later = epic("Print the case", "Later");
  epic("Sell a kit", "Next");
  const trim = d.issue("Trim the oscillator", { parent: tune });
  const pots = d.issue("Read the pots", { parent: tune, dependencies: [trim] });
  d.issue("Draw the panel", { parent: tune, stage: "Done" });
  const knob = d.issue("Smooth the knob", { parent: tune, stage: "Doing" });
  d.issue("Tune the filter", { parent: tune, stage: "Review" });
  d.issue("Shape the lid", { parent: later });
  d.issue("Buy screws", { lane: "Later" });
  d.idea("A second voice", "A deeper note.");
  rename(d);
  await open(page, d);
  await clean(page, "Inbox");
  await openPicture(page);
  await choose(page, "Synth");
  await clean(page, "Epics");
  await button(view(page), "Play a tune").first().click();
  await clean(page, "an epic");
  await button(view(page), "Trim the oscillator").click();
  await clean(page, "an issue");
  await expect(issue(page)).toContainText("An agent has to send you a plan before it starts");
  await page.keyboard.press("Escape");
  await openPicture(page);
  await button(view(page), "Print the case").first().click();
  await expect(view(page)).toContainText(
    "While the epic is under Someday, agents won't work on these issues.",
  );
  await clean(page, "an epic under Later");
  for (const name of ["List", "Board", "Backlog"] as const) {
    await openPicture(page);
    await issuesView(page, name);
    if (name === "List") await everyIssue(page);
    await clean(page, name);
    if (name === "Backlog")
      await expect(view(page)).toContainText("1 issue in an epic under Someday");
  }
  // What an agent moves while the owner is in the page stays where it stood and says so.
  await openPicture(page);
  d.delegate();
  await hears(page);
  await button(view(page), "Play a tune").first().hover();
  d.change(later, { lane: "Now" }, 2, "Coordinator");
  await hears(page);
  await expect(view(page)).toContainText("Under This month now");
  await clean(page, "what has moved");
  for (const id of [pots, knob]) {
    await page.keyboard.press("Control+k");
    await page.getByRole("dialog").getByRole("combobox").fill(d.item(id).title);
    await clean(page, "the search");
    await page.keyboard.press("Enter");
    await expect(issue(page)).toBeVisible();
    await clean(page, d.item(id).title);
    await page.keyboard.press("Escape");
  }
  await goTo(page, "Agents");
  await clean(page, "Agents");
  await goTo(page, "Projects");
  await clean(page, "Projects");
  await settingsButton(page).click();
  const box = page.getByRole("dialog", { name: "Settings" });
  for (const name of ["Issue statuses", "Roadmap columns"]) {
    await button(box, name).click();
    if (name === "Issue statuses") {
      // Help opens on focus too, and Escape closes only that.
      const [about, tip] = [button(box, "About this list"), box.getByRole("tooltip")];
      await about.focus();
      await expect(tip).toContainText("everything that blocks it is in Shipped.");
      await page.keyboard.press("Escape");
      await expect(tip).toHaveCount(0);
      await expect(box).toBeVisible();
      await about.click();
      await expect(tip).toBeVisible();
    }
    await clean(page, name);
  }
});
