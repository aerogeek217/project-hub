import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { RequirementDesk } from "./fixtures/requirements-desk";

/* Release notes, a page of a project (B68). A stubbed desktop answers by the rules every write
   follows, on synthetic projects. */
const at = new Date(2026, 11, 22, 12);
/** Noon of a day, in the minutes from now that the desk counts in. */
const on = (month: number, day: number) =>
  (new Date(2026, month - 1, day, 12).getTime() - at.getTime()) / 60_000;
const view = (page: Page) => page.locator("main > .page");
const home = (page: Page) => page.getByRole("banner").getByRole("link", { name: /^Now/ });
const links = (page: Page) =>
  view(page).getByRole("navigation", { name: "More about this project" });
const notes = (page: Page) =>
  view(page).getByRole("region", { name: "Release notes", exact: true });
const day = (page: Page) => notes(page).getByLabel("What you've checked since", { exact: true });
const text = (page: Page) => notes(page).getByRole("textbox", { name: "Draft", exact: true });
const technical = (page: Page) => notes(page).getByRole("checkbox");
/** What the page says of the range, and what came of Copy. */
const range = (page: Page) => notes(page).getByRole("status").first();
const copied = (page: Page) => notes(page).getByRole("status").last();
const cursor = (page: Page) =>
  text(page).evaluate((box) => (box as HTMLTextAreaElement).selectionStart);
const button = (page: Page, name: string) => notes(page).getByRole("button", { name, exact: true });
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/release-notes-${name}.png`, fullPage: true });
/** The page never scrolls sideways. */
const fits = async (page: Page, width: number) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
async function desk(id = "synth", title = "Synth") {
  const { module } = await runnerImport<typeof import("./fixtures/requirements-desk")>(
    fileURLToPath(new URL("./fixtures/requirements-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  const d = new module.RequirementDesk(at);
  d.p = { ...d.p, id, title };
  return d;
}
/** Two areas with one checked in each, a technical one, and one whose work was never checked. */
function released(d: RequirementDesk) {
  const [sound, power] = ["Sound", "Power"].map((title) => d.issue(title, { kind: "Epic" }));
  const need = (title: string, more: object = {}) => d.need(title, more, on(11, 2));
  const tune = need("Stay in tune for an hour", { capability: sound });
  const charge = need("Charge over USB-C", { capability: power });
  const split = need("Keep the audio code apart", { for: "technical", capability: sound });
  const glow = need("Glow in the dark");
  d.piece("Paint the case", [glow], { stage: "Done" });
  d.check([tune], on(12, 3));
  d.check([charge], on(12, 5));
  d.check([split], on(12, 6));
  return { tune, charge, split, glow };
}
const draft = "## Sound\n\n- Stay in tune for an hour\n\n## Power\n\n- Charge over USB-C";

/** Opens Hub, with a desktop that keeps the projects in their fixtures. */
async function start(page: Page, desks: RequirementDesk[], width = 1280) {
  const { defaults } = await import("../packages/contracts/preferences");
  await page.clock.install({ time: at });
  await page.exposeFunction("hubProjects", () => desks.map((d) => d.p));
  await page.exposeFunction("hubWork", (cmd: unknown) => desks[0]?.work(cmd));
  await page.addInitScript((prefs) => {
    const hub = window as unknown as {
      hubProjects: () => Promise<unknown[]>;
      hubWork: (cmd: unknown) => Promise<unknown>;
    };
    let changes = 0;
    Object.assign(window, {
      changed: () => {
        changes++;
      },
      portfolio: {
        list: async () => ({ version: 2, projects: await hub.hubProjects() }),
        work: (cmd: unknown) => hub.hubWork(cmd),
        planning: async () => [],
        preferences: async () => prefs,
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: async () => ({ grants: [], events: [], changes }),
      },
    });
  }, defaults());
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
}
async function openProject(page: Page, name: string) {
  await page
    .getByRole("region", { name: "Projects" })
    .getByRole("button", { name, exact: true })
    .click();
  await expect(view(page)).toHaveAccessibleName(name);
}
async function openNotes(page: Page) {
  const more = links(page).locator("details.project-more");
  if (!(await more.evaluate((d) => (d as HTMLDetailsElement).open)))
    await more.locator("summary").click();
  await links(page).getByRole("link", { name: "Release notes", exact: true }).click();
  await expect(notes(page)).toBeVisible();
}
async function open(page: Page, d: RequirementDesk, width?: number) {
  await start(page, [d], width);
  await openProject(page, "Synth");
  await openNotes(page);
}
const overview = (page: Page) =>
  links(page).getByRole("link", { name: "Overview", exact: true }).click();
/** Something else writes while the project page is open, and the page sees it at its next look. */
async function meanwhile(page: Page, write: () => void) {
  write();
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(5000);
}

test("the owner drafts, edits and copies the notes (B68)", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Windows keeps clipboard text with its own line ends, whatever the page wrote.
  const clipboard = async () =>
    (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n");
  const d = await desk();
  released(d);
  await open(page, d);
  await expect(
    links(page).getByRole("link", { name: "Release notes", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  // It begins 30 days back.
  await expect(day(page)).toHaveValue("2026-11-22");
  await expect(day(page)).toHaveAccessibleDescription(
    "For notes since your last release, choose the day you released it.",
  );
  const two = "This draft was made from 2 requirements you've checked since November 22, 2026.";
  await expect(range(page)).toHaveText(two);
  await expect(text(page)).toHaveValue(draft);
  await expect(text(page)).toHaveAccessibleDescription(two);
  await expect(notes(page)).toContainText(
    "All the work on SY-R4 is done, but you haven't checked it as it is now, so it's left out.",
  );
  await shot(page, "draft");

  await expect(technical(page)).toHaveAccessibleName("Also technical requirements (1)");
  await technical(page).click();
  await expect(technical(page)).toBeChecked();
  await expect(range(page)).toContainText("made from 3 requirements");
  await expect(text(page)).toHaveValue(
    draft.replace("an hour\n", "an hour\n- Keep the audio code apart\n"),
  );
  await technical(page).click();
  await expect(text(page)).toHaveValue(draft);
  await day(page).fill("2026-12-04");
  await expect(range(page)).toHaveText(
    "This draft was made from 1 requirement you've checked since December 4, 2026.",
  );
  await expect(text(page)).toHaveValue("## Power\n\n- Charge over USB-C");

  // As it was drafted, and then in their own words.
  await button(page, "Copy").click();
  await expect(copied(page)).toHaveText("Copied");
  await expect(button(page, "Copy")).toBeFocused();
  expect(await clipboard()).toBe("## Power\n\n- Charge over USB-C");
  const mine = "## New\n\n- It charges over USB-C";
  await text(page).fill(mine);
  await expect(copied(page)).toBeEmpty();
  await button(page, "Copy").click();
  await expect(copied(page)).toHaveText("Copied");
  expect(await clipboard()).toBe(mine);
  // No draft is newer than the one they began from.
  await expect(notes(page).getByRole("button")).toHaveText(["Copy"]);
});

test("what the owner typed is still there after another page, and a new day doesn't replace it (B68)", async ({
  page,
}) => {
  const d = await desk();
  const { charge } = released(d);
  const other = await desk("drum", "Drum");
  other.check([other.need("Keep time", {}, on(11, 2))], on(12, 8));
  await start(page, [d, other]);
  await openProject(page, "Synth");
  await openNotes(page);
  await day(page).fill("2026-12-01");
  await technical(page).click();
  const mine = "It stays in tune now.";
  await text(page).fill(mine);

  // Another page, Back, another project, and Now.
  await links(page).getByRole("link", { name: "History", exact: true }).click();
  await expect(notes(page)).toHaveCount(0);
  await openNotes(page);
  await expect(text(page)).toHaveValue(mine);
  await view(page).getByRole("button", { name: "Back", exact: true }).click();
  await expect(notes(page)).toHaveCount(0);
  await openNotes(page);
  await expect(text(page)).toHaveValue(mine);
  await home(page).click();
  await openProject(page, "Drum");
  await openNotes(page);
  await expect(text(page)).toHaveValue("- Keep time");
  await home(page).click();
  await openProject(page, "Synth");
  await openNotes(page);
  await expect(text(page)).toHaveValue(mine);
  await expect(day(page)).toHaveValue("2026-12-01");
  await expect(technical(page)).toBeChecked();
  await technical(page).click();
  await expect(technical(page)).not.toBeChecked();

  const kept = "Your text is still from an earlier draft.";
  await day(page).fill("2026-12-04");
  await expect(range(page)).toHaveText(
    `A new draft would have 1 requirement you've checked since December 4, 2026. ${kept}`,
  );
  await expect(text(page)).toHaveValue(mine);
  // It stays from that earlier one while they go on typing.
  await text(page).fill(`${mine} So does the case.`);
  await expect(range(page)).toContainText(kept);
  await text(page).fill(mine);
  await shot(page, "kept");
  // Also with nothing to draft.
  await day(page).fill("2026-12-20");
  await expect(range(page)).toContainText(kept);
  await expect(text(page)).toHaveValue(mine);
  await expect(button(page, "Replace my text with a new draft")).toHaveCount(0);
  // The project changes while they are elsewhere in it.
  await day(page).fill("2026-12-01");
  await overview(page);
  await meanwhile(page, () => d.set(charge, "dropped"));
  await openNotes(page);
  await expect(text(page)).toHaveValue(mine);
  await expect(range(page)).toContainText("A new draft would have 1 requirement");
  await expect(notes(page)).toContainText(
    "SY-R2 no longer counts as verified, so a new draft would leave it out. Your text may still have it.",
  );

  await button(page, "Replace my text with a new draft").click();
  // The text is theirs no more, so it says what became of this one.
  await expect(notes(page)).toContainText(
    "SY-R2 is left out, because it no longer counts as verified.",
  );
  await expect(text(page)).toHaveValue("## Sound\n\n- Stay in tune for an hour");
  await expect(text(page)).toBeFocused();
  await expect(range(page)).toContainText("This draft was made from 1 requirement");
  // An emptied box has a way back too, and opens with the draft the next time.
  await text(page).fill("");
  await expect(range(page)).toContainText("A new draft would have 1 requirement");
  await button(page, "Fill in the draft").click();
  await expect(text(page)).toHaveValue("## Sound\n\n- Stay in tune for an hour");
  await expect(text(page)).toBeFocused();
  // They read it from the top.
  expect(await cursor(page)).toBe(0);
  await text(page).fill("");
  await overview(page);
  await openNotes(page);
  await expect(text(page)).toHaveValue("## Sound\n\n- Stay in tune for an hour");
});

test("a change from elsewhere shows while the notes are open, and typing goes on where it was (B68)", async ({
  page,
}) => {
  const d = await desk();
  const { glow, charge, tune } = released(d);
  await open(page, d);
  await expect(text(page)).toHaveValue(draft);
  await meanwhile(page, () => d.check([glow], on(12, 7)));
  await expect(text(page)).toHaveValue(`${draft}\n\n## Other\n\n- Glow in the dark`);

  await text(page).fill("It stays in tune now.");
  await text(page).evaluate((box) => (box as HTMLTextAreaElement).setSelectionRange(3, 3));
  await meanwhile(page, () => d.set(charge, "dropped"));
  await expect(range(page)).toHaveText(
    "A new draft would have 2 requirements you've checked since November 22, 2026. Your text is still from an earlier draft.",
  );
  await expect(text(page)).toBeFocused();
  expect(await cursor(page)).toBe(3);
  await page.keyboard.type("really ");
  await expect(text(page)).toHaveValue("It really stays in tune now.");

  // Half a date is left alone as well.
  await day(page).fill("");
  await meanwhile(page, () => d.set(tune, "deferred"));
  await expect(range(page)).toContainText("A new draft would have 1 requirement");
  await expect(day(page)).toHaveValue("");
  await expect(day(page)).toBeFocused();
});

test("an answer saved while the notes are open changes the draft, never what was typed (B68)", async ({
  page,
}) => {
  const d = await desk();
  released(d);
  await start(page, [d]);
  await openProject(page, "Synth");
  /** The owner checks the one whose work was done, and opens the notes before that is saved. */
  const map = view(page).getByRole("region", { name: "Requirements", exact: true });
  await map.locator(".req-chip", { hasText: "SY-R4" }).click();
  const panel = map.getByRole("region", { name: /^SY-R4 / });
  await panel.getByRole("button", { name: "I've checked it", exact: true }).click();
  await panel.getByRole("button", { name: "Pass", exact: true }).click();
  const bar = page.getByRole("complementary", { name: "Your answers" });
  await expect(bar).toContainText("Saving in 5 seconds.");
  await openNotes(page);
  await expect(text(page)).toHaveValue(draft);
  const mine = `${draft}\n\nThank you for waiting.`;
  await text(page).fill(mine);
  await page.clock.runFor(8000);
  await expect(range(page)).toHaveText(
    "A new draft would have 3 requirements you've checked since November 22, 2026. Your text is still from an earlier draft.",
  );
  await expect(text(page)).toHaveValue(mine);
  await expect(text(page)).toBeFocused();
  await button(page, "Replace my text with a new draft").click();
  await expect(text(page)).toHaveValue(`${draft}\n\n## Other\n\n- Glow in the dark`);
});

test("an empty range offers the last day, and half a date changes nothing (B68)", async ({
  page,
}) => {
  const d = await desk();
  const { split } = released(d);
  d.set(split, "dropped");
  await open(page, d);
  await day(page).fill("2026-12-10");
  await expect(range(page)).toHaveText(
    "You haven't checked any requirements since December 10, 2026. The last check that still counts was on December 5, 2026.",
  );
  await expect(text(page)).toHaveCount(0);
  await expect(button(page, "Copy")).toHaveCount(0);
  await expect(technical(page)).toHaveCount(0);
  await shot(page, "empty");
  await button(page, "Start from that day").click();
  await expect(day(page)).toHaveValue("2026-12-05");
  await expect(text(page)).toHaveValue("## Power\n\n- Charge over USB-C");
  await expect(text(page)).toBeFocused();

  // A cleared date keeps the draft, and the day it is from comes back once they leave the field.
  await day(page).fill("");
  await expect(day(page)).toHaveValue("");
  await expect(range(page)).toContainText("since December 5, 2026");
  await expect(text(page)).toHaveValue("## Power\n\n- Charge over USB-C");
  // Another window has the focus now, where they look the day up. The field is still theirs here.
  await day(page).dispatchEvent("focusout");
  await expect(day(page)).toHaveValue("");
  await text(page).focus();
  await expect(day(page)).toHaveValue("2026-12-05");
  // A year on its way to 2025 is no day to draft from.
  await day(page).fill("0202-12-05");
  await expect(day(page)).toHaveValue("0202-12-05");
  await expect(range(page)).toContainText("since December 5, 2026");
  await day(page).fill("2025-12-05");
  await expect(text(page)).toHaveValue(draft);
  // One still to come has nothing in it.
  await day(page).fill("2027-01-05");
  await expect(range(page)).toContainText(
    "You haven't checked any requirements since January 5, 2027.",
  );
});

test.describe("west of Greenwich", () => {
  test.use({ timezoneId: "America/Los_Angeles" });
  test("a day is the owner's own, not the one in Greenwich (B68)", async ({ page }) => {
    const d = await desk();
    released(d);
    await open(page, d);
    await day(page).fill("2026-12-01");
    await expect(range(page)).toHaveText(
      "This draft was made from 2 requirements you've checked since December 1, 2026.",
    );
  });
});

test("typing a day key by key never loses it (B68)", async ({ page }) => {
  const d = await desk();
  released(d);
  await open(page, d);
  await day(page).focus();
  for (const key of "12042026") await page.keyboard.press(key);
  await expect(day(page)).toHaveValue("2026-12-04");
  await expect(text(page)).toHaveValue("## Power\n\n- Charge over USB-C");
});

test("the page says why a range has no draft (B68)", async ({ page }) => {
  const d = await desk();
  const { charge, split } = released(d);
  await open(page, d);
  await day(page).fill("2026-12-06");
  await expect(range(page)).toHaveText(
    "The only verified requirement you've checked since December 6, 2026 is technical. Tick the box above for a draft of it.",
  );
  await expect(text(page)).toHaveCount(0);
  await expect(notes(page).getByRole("button")).toHaveCount(0);
  await technical(page).click();
  await expect(technical(page)).toBeChecked();
  await expect(text(page)).toHaveValue("## Sound\n\n- Keep the audio code apart");
  // The box to tick stays while it is ticked, or nobody could take the tick out again.
  await day(page).fill("2026-12-07");
  await expect(technical(page)).toHaveAccessibleName("Also technical requirements (0)");
  await technical(page).click();
  await expect(technical(page)).toHaveCount(0);
  await expect(day(page)).toBeFocused();
  await day(page).fill("2026-12-06");
  await technical(page).click();
  await expect(technical(page)).toBeChecked();

  await overview(page);
  await meanwhile(page, () => {
    d.set(charge, "deferred");
    d.set(split, "dropped");
  });
  await openNotes(page);
  await day(page).fill("2026-12-04");
  await expect(range(page)).toHaveText(
    "Nothing you've checked since December 4, 2026 counts as verified now. The last check that still counts was on December 3, 2026.",
  );
  await expect(notes(page)).toContainText(
    "SY-R2 and SY-R3 are left out, because they no longer count as verified.",
  );
  await shot(page, "left-out");
});

test("a project without requirements has no link to release notes (B68)", async ({ page }) => {
  const d = await desk();
  d.issue("Tune the filter");
  await start(page, [d]);
  await openProject(page, "Synth");
  await links(page).locator("details.project-more summary").click();
  await expect(links(page).getByRole("link", { name: "Tools & runs", exact: true })).toBeVisible();
  await expect(links(page).getByRole("link", { name: "Release notes" })).toHaveCount(0);
});

test("release notes work by keyboard at 360 pixels (B68)", async ({ page }) => {
  const d = await desk();
  released(d);
  const long = d.need("Averylongwordwithoutaplacetobreak".repeat(3), {}, on(11, 2));
  d.check([long], on(12, 7));
  await start(page, [d], 360);
  await openProject(page, "Synth");
  const more = links(page).locator("details.project-more summary");
  await more.focus();
  await page.keyboard.press("Enter");
  await links(page).getByRole("link", { name: "Release notes", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(range(page)).toContainText("made from 3 requirements");
  await fits(page, 360);
  await technical(page).focus();
  await page.keyboard.press("Space");
  await expect(technical(page)).toBeChecked();
  await expect(technical(page)).toBeFocused();
  await expect(range(page)).toContainText("made from 4 requirements");
  await page.keyboard.press("Tab");
  await expect(text(page)).toBeFocused();
  await page.keyboard.type("New: ");
  await expect(text(page)).toHaveValue(/New: /);
  await page.keyboard.press("Tab");
  await expect(button(page, "Copy")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(copied(page)).toHaveText("Copied");
  await expect(button(page, "Copy")).toBeFocused();
  await technical(page).focus();
  await page.keyboard.press("Space");
  await expect(technical(page)).not.toBeChecked();
  await shot(page, "narrow");
  await fits(page, 360);
  // The button is gone once it has done its work, and the text has the focus.
  await button(page, "Replace my text with a new draft").focus();
  await page.keyboard.down("Enter");
  await expect(text(page)).toBeFocused();
  // Held a little long, it doesn't type in the text.
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(text(page)).toHaveValue(/^## Sound\n\n- Stay in tune for an hour\n\n/);
  await expect(button(page, "Replace my text with a new draft")).toHaveCount(0);

  // What to do when copying fails.
  await page.evaluate(() => {
    document.execCommand = () => false;
  });
  await button(page, "Copy").focus();
  await page.keyboard.press("Enter");
  await expect(copied(page)).toHaveText(
    "Couldn't copy. Select the text in the box and copy it yourself.",
  );
  await fits(page, 360);
  await text(page).fill("");
  await button(page, "Copy").focus();
  await page.keyboard.press("Enter");
  await expect(copied(page)).toHaveText("The box is empty, so there's nothing to copy.");
});

test("titles stay text on the page, and nothing leaves it (B68)", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (r) => {
    if (/^(https?|wss?):/.test(r.url()) && !r.url().includes("//127.0.0.1:3000"))
      outside.push(r.url());
  });
  const d = await desk();
  // Without a key for its work, a project's requirements go by their titles.
  const { key: _, ...p } = d.p;
  d.p = p as typeof d.p;
  const need = (title: string) => d.need(title, {}, on(11, 2));
  const image = "<img src=https://evil.invalid/x.png onerror=pwned=1>";
  const link = "[a](https://evil.invalid) @someone";
  const [good, broken] = [need(link), need(image)];
  d.check([good, broken], on(12, 3));
  d.set(broken, "dropped", on(12, 4));
  await open(page, d);
  await expect(text(page)).toHaveValue(/^- .*evil/);
  await expect(notes(page)).toContainText(image);
  expect(await notes(page).locator("a, img, iframe, svg image, [href], [src]").count()).toBe(0);
  await text(page).fill(`${image} ${link}`);
  await button(page, "Copy").click();
  await expect(copied(page)).toHaveText("Copied");
  await shot(page, "hostile");
  await home(page).click();
  await page.clock.runFor(8000);
  expect(d.sent).toEqual([]);
  expect(outside).toEqual([]);
});
