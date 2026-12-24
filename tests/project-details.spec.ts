import { expect, type Locator, type Page, test } from "@playwright/test";
import type { IdeaDesk } from "./fixtures/idea-desk";
import { desk, hears, open, sideways } from "./fixtures/idea-page";
import { pane } from "./fixtures/inbox";
import {
  goTo,
  issuesView,
  newTask,
  openPart,
  openProject,
  projectLink,
  projects,
  view,
} from "./fixtures/nav";
import { suggests } from "./fixtures/suggests";

/* The Details of a project and its form (B134): what an agent writes meanwhile moves nothing there
   and takes nothing the owner typed. A stubbed desktop answers by the store's rules. */
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const newer = (page: Page) => button(view(page), "Show new changes");
const wants = (title: string) => ({
  ...{ title, statement: "It does." },
  criteria: [{ text: "Yes" }],
});
const require = (d: IdeaDesk, title: string) =>
  d.act({ type: "requirement", fields: wants(title) }, -100);
const suggest = (d: IdeaDesk, title: string) =>
  d.propose(wants(title), "Three people asked for it.", undefined, -1);
/** An agent reports on some work, which is a line in the history. */
const reports = (d: IdeaDesk, id: string, note: string) =>
  d.act({ type: "progress", id, note }, -1, "Builder");
/** Where it stands on the screen. */
const spot = async (one: Locator) => {
  const box = await one.boundingBox();
  return [Math.round(box?.x ?? -1), Math.round(box?.y ?? -1)];
};
/** Somebody writes a field of the project, as another window of the owner's would. */
function changes(d: IdeaDesk, fields: object) {
  const { id, revision, history: _h, locations: _l, ...had } = d.p;
  const command = { version: 2, requestId: crypto.randomUUID(), id, expectedRevision: revision };
  const saved = d.save({ ...command, fields: { ...had, ...fields } });
  if (!saved.ok) throw Error(saved.reason);
}

for (const size of [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 360, height: 740 },
])
  test(`what an agent writes moves nothing in Details at ${size.width}x${size.height} (W21, B134)`, async ({
    page,
  }) => {
    const d = await desk();
    d.issue("Tune the filter");
    for (const title of ["Stay in tune", "Start in a second"]) require(d, title);
    await open(page, d, size);
    await openProject(page);
    const wanted = await openPart(page, "Requirements");
    const chip = wanted.locator(".req-chip", { hasText: "Stay in tune" });
    await chip.scrollIntoViewIfNeeded();
    await chip.hover();
    const was = await spot(chip);
    for (const title of ["Shelves open from chat", "Louder", "Quieter"]) suggest(d, title);
    await hears(page);
    await expect(newer(page)).toBeVisible();
    expect(await spot(chip)).toEqual(was);
    await expect(wanted.locator(".req-chip")).toHaveCount(2);
    await expect(wanted.locator("summary").first()).toContainText("3 waiting for you");
    expect(await sideways(page)).toBe(0);
    // It comes once the owner asks for it, and what has the focus stays then too.
    await newer(page).click();
    await expect(wanted).toContainText("Shelves open from chat");
    await expect(wanted.locator("summary").first()).toContainText("3 waiting for you");
    await expect(newer(page)).toBeHidden();
    await expect(view(page).getByRole("heading", { level: 1 })).toBeFocused();

    // The same with the keyboard, for the line of a fold below.
    const git = view(page).locator("summary", { hasText: "Git and GitHub" });
    await git.focus();
    await page.mouse.move(2, 2);
    const at = await spot(git);
    suggest(d, "It folds");
    await hears(page);
    await expect(newer(page)).toBeVisible();
    expect(await spot(git)).toEqual(at);
    // How many there are is said at once.
    await expect(wanted.locator("summary").first()).toContainText("4 waiting for you");
    // Once they have left, everything is as it is now.
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await expect(wanted).toContainText("It folds");
    await expect(newer(page)).toBeHidden();
  });

test("the history keeps its lines where they are, and new ones come when asked for (B134)", async ({
  page,
}) => {
  const d = await desk();
  const id = d.issue("Tune the filter");
  d.claim(id, -8);
  await open(page, d);
  await openProject(page);
  await projectLink(page, "History");
  const first = view(page).locator(".project-history article").first();
  await first.hover();
  await expect(first).toContainText("Builder started on “Tune the filter”");
  reports(d, id, "Measured it");
  await hears(page);
  await expect(newer(page)).toBeVisible();
  await expect(first).toContainText("Builder started on");
  await expect(view(page).getByRole("heading", { name: /^Change history/ })).toContainText("(4)");
  await newer(page).click();
  await expect(first).toContainText("Builder reported on “Tune the filter”");
  // Another page of it starts with what is there now.
  await first.hover();
  suggest(d, "Louder");
  await hears(page);
  await expect(first).toContainText("Builder reported on");
  await projectLink(page, "Details");
  await projectLink(page, "History");
  await expect(first).toContainText("Builder suggested the requirement “Louder”");
});

test("what the owner does in Details shows at once, while the pointer is there (B134)", async ({
  page,
}) => {
  const d = await desk();
  require(d, "Stay in tune");
  await open(page, d);
  await openProject(page);
  const wanted = await openPart(page, "Requirements");
  await button(wanted, "Add requirement").click();
  await wanted.getByRole("textbox", { name: "Title" }).fill("Start in a second");
  suggest(d, "Louder");
  await button(view(page).locator(".map-detail"), "Save").click();
  await expect(wanted.locator(".map-rows")).toContainText("Start in a second");
  await expect(newer(page)).toBeHidden();
});

test("a requirement that an agent suggests isn't none, and leads to the Inbox (B62, B134)", async ({
  page,
}) => {
  const d = await desk();
  d.issue("Tune the filter");
  suggest(d, "Shelves open from chat");
  await open(page, d);
  await openProject(page);
  const wanted = await openPart(page, "Requirements");
  await expect(wanted.locator("summary").first()).toHaveText(
    "Requirements (1 suggested, waiting in your Inbox)",
  );
  await button(wanted, "Go to your Inbox").click();
  await expect(view(page).getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();
  await expect(pane(page)).toContainText("Shelves open from chat");
  await button(view(page), "Back").click();
  await expect(button(wanted, "Go to your Inbox")).toBeFocused();
});

test("the status is set right in Details, and Undo puts it back (B134)", async ({ page }) => {
  const d = await desk();
  const id = d.issue("Tune the filter");
  d.claim(id, -8);
  await open(page, d);
  await openProject(page);
  const status = view(page).getByRole("combobox", { name: "Status", exact: true });
  await expect(status).toHaveValue("Active");
  // An agent has written since the page was read, which is no reason to refuse it.
  reports(d, id, "Measured it");
  await status.selectOption("Paused");
  const bar = page.getByRole("complementary", { name: "Your answers" });
  await expect(bar).toContainText("“Synth” is Paused now.");
  await expect(status).toHaveValue("Paused");
  expect(d.p.status).toBe("Paused");
  expect(d.p.history.some(({ work }) => work?.type === "progress")).toBe(true);
  await button(bar, "Undo").click();
  await expect(bar).toContainText("“Synth” is Active again.");
  await expect(status).toHaveValue("Active");
  expect(d.p.status).toBe("Active");

  // Undo leaves alone what was set to something else since.
  await status.selectOption("Completed");
  await expect(bar).toContainText("“Synth” is Completed now.");
  changes(d, { status: "Paused" });
  await button(bar, "Undo").click();
  await expect(bar).toContainText(
    "Somebody else has set “Synth” to Paused by now, so Hub left that.",
  );
  await expect(status).toHaveValue("Paused");
});

test("Edit project saves what the owner changed, whatever else was written meanwhile (B60, B134)", async ({
  page,
}) => {
  const d = await desk();
  const id = d.issue("Tune the filter");
  d.claim(id, -8);
  await open(page, d);
  await openProject(page);
  await button(view(page), "Edit project").click();
  const form = page.getByRole("dialog", { name: "Edit project" });
  await form.getByLabel("Status").selectOption("Paused");
  await form.getByLabel("What it's for").fill("A synth that fits in a coat pocket");
  // An agent reports, and another field is changed in another window.
  reports(d, id, "Measured it");
  changes(d, { nextAction: "Order the knobs" });
  await button(form, "Save changes").click();
  await expect(form).toHaveCount(0);
  expect(d.p).toMatchObject({
    ...{ status: "Paused", brief: "A synth that fits in a coat pocket" },
    ...{ nextAction: "Order the knobs" },
  });
  await expect(view(page)).toContainText("A synth that fits in a coat pocket");
  await expect(view(page)).toContainText("Order the knobs");
});

test("the form asks only when the same field has changed, and shows both (B60, B134)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d, { width: 1280, height: 740 });
  await openProject(page);
  await button(view(page), "Edit project").click();
  const form = page.getByRole("dialog", { name: "Edit project" });
  const next = form.getByLabel("Next action");
  await next.fill("Order the caps");
  await form.getByLabel("When to continue").fill("When they are here");
  changes(d, { nextAction: "Sand the case" });
  await button(form, "Save changes").click();
  const asks = form.getByRole("alert");
  await expect(asks).toContainText("This has changed while you were editing");
  await expect(asks).toContainText("Now: Sand the case");
  await expect(asks).toContainText("Yours: Order the caps");
  await expect(asks).toBeInViewport({ ratio: 1 });
  await expect(button(form, "Save mine")).toBeInViewport({ ratio: 1 });
  // Nothing was written, and nothing typed is lost.
  expect(d.p.nextAction).toBe("Sand the case");
  await expect(next).toHaveValue("Order the caps");
  await button(asks, "Take what's there now").click();
  await expect(next).toHaveValue("Sand the case");
  await expect(form.getByLabel("When to continue")).toHaveValue("When they are here");
  await expect(asks).toHaveCount(0);
  await expect(button(form, "Save changes")).toBeFocused();
  // Theirs can replace it as well, and then it is asked no more.
  await next.fill("Order the caps");
  changes(d, { nextAction: "Sand it twice" });
  await button(form, "Save changes").click();
  await expect(asks).toContainText("Now: Sand it twice");
  await button(form, "Save mine").click();
  await expect(form).toHaveCount(0);
  expect(d.p).toMatchObject({
    ...{ nextAction: "Order the caps", resumeConditions: "When they are here" },
  });
});

test("closing a form with something typed asks once, and an untouched one just closes (B134)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  const form = page.getByRole("dialog", { name: "Edit project" });
  const sure = page.getByRole("alertdialog");
  await button(view(page), "Edit project").click();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await button(view(page), "Edit project").click();
  const what = form.getByLabel("What it's for");
  await what.fill("Two hours of thought.");
  await page.keyboard.press("Escape");
  await expect(sure).toContainText("Close this without saving what you changed?");
  // Escape says no, however often it is pressed.
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("Escape");
    await expect(sure).toHaveCount(0);
    await expect(what).toHaveValue("Two hours of thought.");
    await page.keyboard.press("Escape");
    await expect(sure).toBeVisible();
  }
  await button(sure, "Close without saving").click();
  await expect(form).toHaveCount(0);
  expect(d.p.brief).not.toContain("Two hours");

  // A new project has the same care, and the same word for what it is for.
  await goTo(page, "Projects");
  await button(projects(page), "New project").click();
  const made = page.getByRole("dialog", { name: "New project" });
  await made.getByLabel("What it's for").fill("A kite with a camera");
  await button(made, "Cancel").click();
  await button(sure, "Keep editing").click();
  await expect(made.getByLabel("What it's for")).toHaveValue("A kite with a camera");
});

test("Escape asks again although the browser tells of the last answer late (B134)", async ({
  page,
}) => {
  await open(page, await desk());
  await openProject(page);
  // On a busy machine it says that a dialog has closed long after it's gone.
  await page.evaluate(() =>
    window.addEventListener(
      "close",
      (e) => {
        if (!e.isTrusted) return;
        e.stopImmediatePropagation();
        setTimeout(() => e.target?.dispatchEvent(new Event("close")), 1000);
      },
      true,
    ),
  );
  const form = page.getByRole("dialog", { name: "Edit project" });
  const sure = page.getByRole("alertdialog");
  await button(view(page), "Edit project").click();
  const what = form.getByLabel("What it's for");
  await what.fill("Two hours of thought.");
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Escape");
    await expect(sure).toHaveCount(i % 2 ? 0 : 1);
    await expect(what).toHaveValue("Two hours of thought.");
  }
});

test("details an AI model suggests stand beside the form until the owner uses them (B146)", async ({
  page,
}) => {
  const d = await desk();
  d.p = { ...d.p, brief: "A synth.", nextAction: "" };
  await open(page, d);
  await openProject(page);
  const form = page.getByRole("dialog", { name: "Edit project" });
  const press = button(form, "Suggest details");
  // Nothing of it is there until the owner has turned it on and saved a key.
  await button(view(page), "Edit project").click();
  await expect(form.getByLabel("Title")).toBeFocused();
  await expect(press).toHaveCount(0);
  await button(form, "Cancel").click();
  const details = {
    brief: "A synth that fits in a coat pocket, for playing on the train.",
    nextAction: "Order the board",
    categories: ["Electronics"],
    tags: ["Audio", "Synth"],
  };
  const ai = await suggests(page, "details", [
    { kind: "error", reason: "cancelled" },
    { kind: "details", details },
    { kind: "details", details: { brief: "", nextAction: "", categories: [], tags: [] } },
  ]);
  await button(view(page), "Edit project").click();
  const line = form.locator(".suggest [role=status]");
  await expect(press).toHaveAccessibleDescription("Hub shows you what it sends to Claude first.");
  await press.click();
  await expect.poll(() => ai.asked.length).toBe(1);
  ai.answer();
  await expect(line).toHaveText("Nothing was sent.");
  await press.click();
  await expect.poll(() => ai.asked.length).toBe(2);
  expect(ai.asked[1]).toEqual({
    ...{ action: "details", projectId: d.p.id, title: "Synth" },
    ...{ brief: "A synth.", nextAction: "" },
  });
  // The form goes on meanwhile, and what comes back changes nothing in it.
  await form.getByLabel("When to continue").fill("When the parts are here");
  ai.answer();
  const box = form.getByRole("region", { name: "Suggested by Claude" });
  await expect(box).toContainText("A synth that fits in a coat pocket");
  const field = (name: string) => form.getByRole("textbox", { name, exact: true });
  const [brief, next] = [field("What it's for"), field("Next action")];
  await expect(brief).toHaveValue("A synth.");
  await expect(next).toHaveValue("");
  await form.locator(".suggest-details").scrollIntoViewIfNeeded();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await sideways(page)).toBe(0);
    await page.screenshot({ path: `test-results/details-suggested-${width}.png` });
  }

  await button(box, "Use this: Next action").click();
  await expect(next).toHaveValue("Order the board");
  await button(box, "Replace mine: What it's for").click();
  await expect(brief).toHaveValue(details.brief);
  // Undo gives back what was there. What they changed since stays.
  await button(box, "Undo: What it's for").click();
  await expect(brief).toHaveValue("A synth.");
  await next.fill("Order two boards");
  await button(box, "Undo: Next action").click();
  await expect(next).toHaveValue("Order two boards");
  await expect(line).toHaveText("You changed “Next action” since then, so it stays as it is.");
  await button(box, "Use the rest").click();
  await expect(brief).toHaveValue(details.brief);
  await expect(button(box, "Undo: Tags")).toBeVisible();
  await expect(button(box, "Use the rest")).toHaveCount(0);
  await page.screenshot({ path: "test-results/details-used-390.png" });
  await button(box, "Close the suggestions").click();
  await expect(box).toHaveCount(0);
  await expect(press).toBeFocused();

  // A model that can't tell anything says so, and leaves what is there.
  await press.click();
  await expect.poll(() => ai.asked.length).toBe(3);
  ai.answer();
  await expect(line).toHaveText(/^Claude couldn't tell anything from that\./);
  // Nothing was saved until now.
  expect(d.p.brief).toBe("A synth.");
  await button(form, "Save changes").click();
  await expect(form).toHaveCount(0);
  expect(d.p).toMatchObject({
    ...{ brief: details.brief, nextAction: "Order two boards" },
    ...{ resumeConditions: "When the parts are here" },
  });
  expect(d.p.categories).toHaveLength(1);
  expect(d.p.tags).toHaveLength(2);
});

test("a draft stays until the owner uses or discards it (B134)", async ({ page }) => {
  const d = await desk();
  const id = d.issue("Tune the filter");
  d.claim(id, -8);
  d.p = { ...d.p, brief: "It runs on one cell.", nextAction: "Order the knobs" };
  await open(page, d);
  await page.evaluate(() => {
    const { portfolio } = window as unknown as { portfolio: Record<string, unknown> };
    portfolio.draft = async () => ({ ok: true, text: "A synth for a coat pocket", actual: 3 });
  });
  await openProject(page);
  const part = await openPart(page, "Draft what it's for or what's next");
  const draft = part.getByRole("textbox", { name: "Draft" });
  await part.getByRole("checkbox", { name: "Include Next action" }).check();
  await button(part, "Write a draft").click();
  await expect(draft).toHaveValue("A synth for a coat pocket");
  // Something else on the page is saved, and an agent writes.
  const wanted = await openPart(page, "Requirements");
  await button(wanted, "Add requirement").click();
  await wanted.getByRole("textbox", { name: "Title" }).fill("Stay in tune");
  await button(view(page).locator(".map-detail"), "Save").click();
  await expect(wanted.locator(".map-rows")).toContainText("Stay in tune");
  await expect(draft).toHaveValue("A synth for a coat pocket");
  await projectLink(page, "History");
  await button(view(page), "Back").click();
  await expect(draft).toHaveValue("A synth for a coat pocket");
  reports(d, id, "Measured it");
  await button(part, "Use draft").click();
  await expect(draft).toHaveCount(0);
  await expect(view(page).getByRole("region", { name: "About this project" })).toContainText(
    "A synth for a coat pocket",
  );
  expect(d.p.nextAction).toBe("Order the knobs");
  // The next one goes when it is discarded, and changes nothing.
  await part.getByRole("checkbox", { name: "Include Next action" }).check();
  await button(part, "Write a draft").click();
  await expect(draft).toHaveValue("A synth for a coat pocket");
  const { revision } = d.p;
  await button(part, "Discard draft").click();
  await expect(draft).toHaveCount(0);
  await projectLink(page, "History");
  await button(view(page), "Back").click();
  await expect(part.locator("summary").first()).toBeVisible();
  await expect(draft).toHaveCount(0);
  expect(d.p.revision).toBe(revision);
});

test("a repository typed in Details is still there after another page of it (B134)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  const git = await openPart(page, "Git and GitHub");
  const field = git.getByLabel("Public GitHub repository");
  await field.fill("made/up");
  await projectLink(page, "History");
  await button(view(page), "Back").click();
  await expect(field).toBeVisible();
  await expect(field).toHaveValue("made/up");
});

test("Details are one press away from the page of a project, from an issue and from the search (B134)", async ({
  page,
}) => {
  const d = await desk();
  d.issue("Tune the filter");
  await open(page, d);
  const about = view(page).getByRole("region", { name: "About this project" });
  // Beside its name on its own page, where the issues stand in the open while there is no epic.
  await goTo(page, "Projects");
  await button(projects(page), "Synth").click();
  const loose = view(page).getByRole("region", { name: /^Issues/ });
  await expect(loose).toContainText("Tune the filter");
  await expect(loose).toContainText("An epic groups the issues that work towards one goal.");
  await button(view(page), "Details of Synth").click();
  await expect(about).toBeVisible();
  // Beside its name on an issue.
  await goTo(page, "Issues");
  await issuesView(page, "Big picture");
  await button(view(page).getByRole("region", { name: /^Issues/ }), /Tune the filter$/).click();
  await button(page.locator(".issue-panel"), "Details of Synth").click();
  await expect(about).toBeVisible();
  // And by name.
  await goTo(page, "Issues");
  for (const words of ["details synth", "details of syn", "synth"]) {
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Search" });
    await palette.getByRole("combobox").fill(words);
    await expect(palette.getByRole("option", { name: /^Details of Synth/ })).toBeVisible();
    if (words === "synth") await palette.getByRole("option", { name: /^Details of Synth/ }).click();
    else await page.keyboard.press("Escape");
  }
  await expect(about).toBeVisible();
  // An epic takes the issues without one back into their line at the end.
  await newTask(page);
  await page.keyboard.press("Escape");
  d.issue("Play a tune", { kind: "Epic", lane: "Now" });
  await hears(page);
  await goTo(page, "Projects");
  await button(projects(page), "Synth").click();
  await expect(view(page).locator("summary", { hasText: "1 issue" })).toBeVisible();
  await expect(loose).toHaveCount(0);
});

test("names that run right to left keep their marks, on a card, in the facts and in the history (B60, B134)", async ({
  page,
}) => {
  const d = await desk();
  const synth = "مشروع المركب (v2.0)";
  d.p = { ...d.p, title: synth, brief: "آلة موسيقية (v2.0)!", nextAction: "طلب المقابض (12)!" };
  const tune = d.issue("عزف لحن (1.0)!", { kind: "Epic", lane: "Now" });
  d.issue("Print” the “case", { parent: tune });
  await open(page, d);
  await goTo(page, "Projects");
  /** Each text that has these letters stands in an element of its own direction. */
  const loose = (scope: Locator) =>
    scope.evaluate((on) => {
      const texts = document.createTreeWalker(on, NodeFilter.SHOW_TEXT);
      const out: string[] = [];
      while (texts.nextNode()) {
        const { textContent, parentElement } = texts.currentNode;
        if (/[\u0600-\u06ff]/.test(textContent ?? "") && !parentElement?.closest("bdi"))
          out.push(textContent ?? "");
      }
      return out;
    });
  const card = projects(page).locator(".project-card").filter({ hasText: synth });
  await expect(card).toContainText("Now:");
  expect(await loose(card)).toEqual([]);
  await button(card, `Details of ${synth}`).click();
  const facts = view(page).locator(".project-about dl");
  await expect(facts).toContainText("طلب المقابض (12)!");
  expect(await loose(facts)).toEqual([]);
  await projectLink(page, "History");
  const history = view(page).locator(".project-history");
  await expect(history).toContainText("عزف لحن");
  expect(await loose(history)).toEqual([]);
  // A title with quotation marks of its own stays between Hub's.
  await expect(history.locator("article bdi", { hasText: "case" })).toHaveText(
    '“Print" the "case”',
  );
});
