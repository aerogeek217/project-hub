import { expect, type Locator, type Page, test } from "@playwright/test";
import type { Project } from "../packages/contracts";
import type { Location } from "../packages/contracts/locations";
import type { IdeaDesk } from "./fixtures/idea-desk";
import { desk, hears, open, sideways } from "./fixtures/idea-page";
import { pane } from "./fixtures/inbox";
import {
  details,
  goTo,
  issue,
  issuesView,
  newTask,
  openPart,
  openProject,
  projectLink,
  projectLinks,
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
/** Someone writes a field of the project, as another window of the owner's would. */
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
  await button(wanted, "Open Inbox").click();
  await expect(view(page).getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();
  await expect(pane(page)).toContainText("Shelves open from chat");
  await button(view(page), "Back").click();
  await expect(button(wanted, "Open Inbox")).toBeFocused();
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
  await expect(bar).toContainText("“Synth” is now Paused.");
  await expect(status).toHaveValue("Paused");
  expect(d.p.status).toBe("Paused");
  expect(d.p.history.some(({ work }) => work?.type === "progress")).toBe(true);
  await button(bar, "Undo").click();
  await expect(bar).toContainText("“Synth” is Active again.");
  await expect(status).toHaveValue("Active");
  expect(d.p.status).toBe("Active");

  // Undo leaves alone what was set to something else since.
  await status.selectOption("Completed");
  await expect(bar).toContainText("“Synth” is now Completed.");
  changes(d, { status: "Paused" });
  await button(bar, "Undo").click();
  await expect(bar).toContainText(
    "Someone else already set “Synth” to Paused, so your change wasn't saved.",
  );
  await expect(status).toHaveValue("Paused");
});

/** The form on the Edit tab of the open project (B235). */
const editing = (page: Page) => view(page).getByRole("form", { name: "Edit project" });
const editTab = (page: Page) => projectLinks(page).getByRole("link", { name: /^Edit/ });
const saveLine = (page: Page) => editing(page).locator(".edit-acts [role=status]");

test("Edit saves what the owner changed, whatever else was written meanwhile (B60, B134, B235)", async ({
  page,
}) => {
  const d = await desk();
  const id = d.issue("Tune the filter");
  d.claim(id, -8);
  await open(page, d);
  await openProject(page);
  await projectLink(page, "Edit");
  await expect(editTab(page)).toHaveAttribute("aria-current", "page");
  const form = editing(page);
  await form.getByLabel("Priority").selectOption("High");
  await form.getByLabel("Description").fill("A synth that fits in a coat pocket");
  await expect(editTab(page)).toHaveText("Edit (not saved)");
  // An agent reports, and another field is changed in another window.
  reports(d, id, "Measured it");
  changes(d, { nextAction: "Order the knobs" });
  await button(form, "Save changes").click();
  await expect(saveLine(page)).toHaveText("Saved");
  await expect(editTab(page)).toHaveText("Edit");
  expect(d.p).toMatchObject({
    ...{ priority: "High", brief: "A synth that fits in a coat pocket" },
    ...{ nextAction: "Order the knobs", status: "Active" },
  });
  // The form has what was written meanwhile, and the owner is still in it.
  await expect(form.getByLabel("Next action")).toHaveValue("Order the knobs");
  await projectLink(page, "Details");
  await expect(view(page)).toContainText("A synth that fits in a coat pocket");
  await expect(view(page)).toContainText("Order the knobs");
});

test("Edit asks only when the same field has changed, and shows both (B60, B134, B235)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d, { width: 1280, height: 740 });
  await openProject(page);
  await projectLink(page, "Edit");
  const form = editing(page);
  const next = form.getByLabel("Next action");
  await next.fill("Order the caps");
  await form.getByLabel("Resume when").fill("When they are here");
  changes(d, { nextAction: "Sand the case" });
  await button(form, "Save changes").click();
  const asks = form.getByRole("alert");
  await expect(asks).toContainText("This has changed while you were editing");
  await expect(asks).toContainText("Now: Sand the case");
  await expect(asks).toContainText("Yours: Order the caps");
  await expect(asks).toBeFocused();
  await expect(asks).toBeInViewport({ ratio: 1 });
  await expect(button(form, "Keep my version")).toBeInViewport({ ratio: 1 });
  // Nothing was written, and nothing typed is lost, also after a look elsewhere.
  expect(d.p.nextAction).toBe("Sand the case");
  await projectLink(page, "History");
  await projectLink(page, "Edit");
  await expect(asks).toContainText("Now: Sand the case");
  await expect(next).toHaveValue("Order the caps");
  await button(asks, "Use latest version").click();
  await expect(next).toHaveValue("Sand the case");
  await expect(form.getByLabel("Resume when")).toHaveValue("When they are here");
  await expect(asks).toHaveCount(0);
  await expect(button(form, "Save changes")).toBeFocused();
  // Theirs can replace it as well, and then it is asked no more.
  await next.fill("Order the caps");
  changes(d, { nextAction: "Sand it twice" });
  await button(form, "Save changes").click();
  await expect(asks).toContainText("Now: Sand it twice");
  await button(form, "Keep my version").click();
  await expect(saveLine(page)).toHaveText("Saved");
  expect(d.p).toMatchObject({
    ...{ nextAction: "Order the caps", resumeConditions: "When they are here" },
  });
});

test("what is typed on Edit stays wherever the owner looks, until they save or discard it (B60, B235)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  // Where there is no description, one press leads to its field.
  await button(view(page), "Add one").click();
  const form = editing(page);
  const what = form.getByLabel("Description");
  const save = button(form, "Save changes");
  const discard = button(form, "Discard changes");
  const sure = page.getByRole("alertdialog");
  await expect(save).toHaveAttribute("aria-disabled", "true");
  await expect(discard).toHaveAttribute("aria-disabled", "true");
  await what.fill("Two hours of thought.");
  await expect(saveLine(page)).toHaveText("Not saved yet. It stays here if you open another tab.");
  // Another tab, another page of Hub, and other words from somebody else in another field.
  await projectLink(page, "History");
  await expect(editTab(page)).toHaveText("Edit (not saved)");
  await goTo(page, "Issues");
  changes(d, { nextAction: "Sand the case" });
  await openProject(page, "Radio");
  await expect(editTab(page)).toHaveText("Edit");
  await openProject(page);
  await editTab(page).click();
  await expect(what).toHaveValue("Two hours of thought.");
  expect(d.p.brief).toBe("");
  // Back as it was, there is nothing to save.
  await what.fill("");
  await expect(editTab(page)).toHaveText("Edit");
  await hears(page);
  await expect(form.getByLabel("Next action")).toHaveValue("Sand the case");
  await what.fill("Two hours of thought.");

  await discard.click();
  await expect(sure).toContainText("Discard unsaved changes?");
  await page.keyboard.press("Escape");
  await expect(what).toHaveValue("Two hours of thought.");
  await discard.click();
  await button(sure, "Discard changes").click();
  await expect(what).toHaveValue("");
  await expect(editTab(page)).toHaveText("Edit");
  await expect(discard).toBeFocused();
  expect(d.p.brief).toBe("");
});

test("a picture Hub can't use is said without a word of what was saved before (B235)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await projectLink(page, "Edit");
  const form = editing(page);
  await form.getByLabel("Next action").fill("Order the caps");
  await button(form, "Save changes").click();
  await expect(saveLine(page)).toHaveText("Saved");
  await form.getByLabel("Project cover").setInputFiles({
    ...{ name: "cover.png", mimeType: "image/png", buffer: Buffer.from("<svg></svg>") },
  });
  await expect(form.getByRole("alert")).toContainText("Hub can't use this picture.");
  await expect(saveLine(page)).toBeEmpty();
});

test("what is typed while Edit saves is still the owner's afterwards (B235)", async ({ page }) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await projectLink(page, "Edit");
  await page.evaluate(() => {
    const hub = window as unknown as {
      portfolio: { save: (change: unknown) => Promise<unknown> };
      go?: () => void;
    };
    const save = hub.portfolio.save;
    hub.portfolio.save = async (change) => {
      await new Promise<void>((done) => {
        hub.go = done;
      });
      return save(change);
    };
  });
  const form = editing(page);
  await form.getByLabel("Description").fill("A pocket synth");
  await button(form, "Save changes").click();
  await expect(button(form, "Saving…")).toBeDisabled();
  await form.getByLabel("Next action").fill("Order the board");
  await page.evaluate(() => (window as unknown as { go: () => void }).go());
  await expect(button(form, "Save changes")).toBeEnabled();
  expect(d.p).toMatchObject({ brief: "A pocket synth", nextAction: "" });
  await expect(form.getByLabel("Next action")).toHaveValue("Order the board");
  await expect(editTab(page)).toHaveText("Edit (not saved)");
});

test("closing the window for a new project with something typed asks once (B134)", async ({
  page,
}) => {
  await open(page, await desk());
  await goTo(page, "Projects");
  const form = page.getByRole("dialog", { name: "New project" });
  const sure = page.getByRole("alertdialog");
  await button(projects(page), "New project").click();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await button(projects(page), "New project").click();
  const what = form.getByLabel("Description");
  await what.fill("Two hours of thought.");
  await page.keyboard.press("Escape");
  await expect(sure).toContainText("Discard unsaved changes?");
  // Escape says no, however often it is pressed.
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("Escape");
    await expect(sure).toHaveCount(0);
    await expect(what).toHaveValue("Two hours of thought.");
    await page.keyboard.press("Escape");
    await expect(sure).toBeVisible();
  }
  await button(sure, "Keep editing").click();
  await button(form, "Cancel").click();
  await button(sure, "Discard changes").click();
  await expect(form).toHaveCount(0);
});

test("Escape asks again although the browser tells of the last answer late (B134)", async ({
  page,
}) => {
  await open(page, await desk());
  await goTo(page, "Projects");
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
  const form = page.getByRole("dialog", { name: "New project" });
  const sure = page.getByRole("alertdialog");
  await button(projects(page), "New project").click();
  const what = form.getByLabel("Description");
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
  const form = editing(page);
  const press = button(form, "Suggest details");
  // Nothing of it is there until the owner has turned it on and saved a key.
  await projectLink(page, "Edit");
  await expect(form).toBeVisible();
  await expect(press).toHaveCount(0);
  await projectLink(page, "Details");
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
  await projectLink(page, "Edit");
  const line = form.locator(".suggest [role=status]");
  await expect(press).toHaveAccessibleDescription(
    "You'll see what goes to Claude before Hub sends it.",
  );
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
  await form.getByLabel("Resume when").fill("When the parts are here");
  ai.answer();
  const box = form.getByRole("region", { name: "Suggested by Claude" });
  await expect(box).toContainText("A synth that fits in a coat pocket");
  const field = (name: string) => form.getByRole("textbox", { name, exact: true });
  const [brief, next] = [field("Description"), field("Next action")];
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
  await button(box, "Replace mine: Description").click();
  await expect(brief).toHaveValue(details.brief);
  // Undo gives back what was there. What they changed since stays.
  await button(box, "Undo: Description").click();
  await expect(brief).toHaveValue("A synth.");
  await next.fill("Order two boards");
  await button(box, "Undo: Next action").click();
  await expect(next).toHaveValue("Order two boards");
  await expect(line).toHaveText("You changed “Next action” since then, so Hub didn't undo it.");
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
  await expect(line).toHaveText(/^Claude needs more to go on\./);
  // Nothing was saved until now.
  expect(d.p.brief).toBe("A synth.");
  await button(form, "Save changes").click();
  await expect(saveLine(page)).toHaveText("Saved");
  expect(d.p).toMatchObject({
    ...{ brief: details.brief, nextAction: "Order two boards" },
    ...{ resumeConditions: "When the parts are here" },
  });
  expect(d.p.categories).toHaveLength(1);
  expect(d.p.tags).toHaveLength(2);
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
  await openProject(page);
  await projectLinks(page).getByRole("link", { name: "Epics", exact: true }).click();
  const loose = view(page).getByRole("region", { name: /^Issues/ });
  await expect(loose).toContainText("Tune the filter");
  await expect(loose).toContainText("An epic groups issues that share one goal.");
  await button(view(page), "Details of Synth").click();
  await expect(about).toBeVisible();
  // Beside its name on an issue.
  await goTo(page, "Issues");
  await issuesView(page, "Epics");
  await button(view(page).getByRole("region", { name: /^Issues/ }), /Tune the filter$/).click();
  await details(issue(page));
  await button(issue(page), "Details of Synth").click();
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
  await projects(page).locator(".project-now").click();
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
  await button(card, synth).click();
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

test("the history says what became of a folder, and which agent linked it (PH-186)", async ({
  page,
}) => {
  const d = await desk();
  const at = "2026-07-14T09:00:00.000Z";
  const place = (kind: Location["kind"], fileId: string, path = "D:\\Synth"): Location => ({
    ...{ id: "3b0d7c52-9f61-4e8a-b2c4-5d6e7f809112", kind, path, platform: "win32" },
    ...{ rootDevice: "7", device: "7", fileId },
  });
  const entry = (what: object, agent?: string) => {
    const revision = d.p.revision + 1;
    const data = d.p.history.at(-1)?.after as Project["history"][number]["after"];
    const who = agent ? { actor: "Agent" as const, agent } : { actor: "Owner" as const };
    const added = { revision, at, ...who, before: data, after: data, ...what };
    d.p = { ...d.p, revision, history: [...d.p.history, added] };
  };
  const plain = place("folder", "1");
  // Another folder is at the same path later, and it's still a plain one.
  const [other, git] = [place("folder", "2"), place("git", "2")];
  const moved = place("git", "3", "D:\\Synth 2");
  entry({ location: { before: null, after: plain } });
  entry({ location: { before: plain, after: other } });
  entry({ location: { before: other, after: git } }, "Builder");
  entry({ location: { before: git, after: moved } });
  d.p = { ...d.p, locations: [moved] };
  entry({ github: { repo: "demo/synth", branch: "main", issues: 1, stars: 0, at } }, "Builder");
  await open(page, d);
  await openProject(page);
  await projectLink(page, "History");
  const lines = view(page).locator(".project-history article");
  await expect(lines.nth(0)).toContainText("Linked to demo/synth on GitHub");
  await expect(lines.nth(0)).toContainText("Builder");
  await expect(lines.nth(1)).toContainText("Linked folder changed: D:\\Synth → D:\\Synth 2");
  await expect(lines.nth(2)).toContainText("Now linked as a Git repository: D:\\Synth");
  await expect(lines.nth(2)).not.toContainText("→");
  await expect(lines.nth(2)).toContainText("Builder");
  await expect(lines.nth(3)).toContainText("Linked folder changed: D:\\Synth → D:\\Synth");
  await expect(lines.nth(3)).not.toContainText("Builder");
  await expect(lines.nth(4)).toContainText("Linked: D:\\Synth");
});
