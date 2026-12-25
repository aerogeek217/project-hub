import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import {
  findProjects,
  goTo,
  openProject,
  projects,
  settingsButton,
  topBar,
  view,
} from "./fixtures/nav";

/* A click outside a popup closes it (B168, W21). What is typed and not saved is never lost by it. */
const outside = (page: Page) => page.mouse.click(6, 450);
const asks = (page: Page) => page.getByRole("alertdialog");
const button = (page: Page, name: string) => asks(page).getByRole("button", { name, exact: true });

test("a click outside closes Settings, and asks first when something there isn't saved (B168)", async ({
  page,
}) => {
  await page.goto("/");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settingsButton(page).click();
  // Inside it, also beside its fields, nothing closes, nor when a selection ends outside.
  await settings.getByRole("heading", { name: "Settings" }).click();
  const field = settings.getByLabel("Name 1", { exact: true });
  const box = await field.boundingBox();
  if (!box) throw Error("No field");
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(6, 450);
  await page.mouse.up();
  await expect(settings).toBeVisible();
  await outside(page);
  await expect(settings).toHaveCount(0);
  await expect(settingsButton(page)).toBeFocused();

  await settingsButton(page).click();
  // Typed back as it was, nothing would be lost.
  const was = await field.inputValue();
  await field.fill("Running");
  await field.fill(was);
  await outside(page);
  await expect(settings).toHaveCount(0);

  await settingsButton(page).click();
  await field.fill("Running");
  // The second press of a double-click isn't an answer to a question the owner hasn't read.
  await page.mouse.dblclick(6, 450);
  await expect(asks(page)).toBeVisible();
  await button(page, "Keep editing").click();
  for (const close of [
    () => outside(page),
    () => page.keyboard.press("Escape"),
    () => settings.getByRole("button", { name: "Close settings" }).click(),
  ]) {
    await close();
    await expect(asks(page)).toContainText("Close this without saving what you changed?");
    // A click outside the question is a no to it, and only to it.
    await outside(page);
    await expect(asks(page)).toHaveCount(0);
    await expect(field).toHaveValue("Running");
  }
  await outside(page);
  await button(page, "Close without saving").click();
  await expect(settings).toHaveCount(0);
  await settingsButton(page).click();
  await expect(field).not.toHaveValue("Running");
});

test("Settings asks again at once after a click outside its question (B168)", async ({ page }) => {
  // A busy computer tells the page later that a question has closed. Here that takes a while.
  await page.addInitScript(() => {
    const later = (event: Event) => {
      const { target } = event;
      if (!event.isTrusted || !(target instanceof Element) || !target.matches("[role=alertdialog]"))
        return;
      event.stopImmediatePropagation();
      setTimeout(() => target.dispatchEvent(new Event("close")), 500);
    };
    addEventListener("close", later, true);
  });
  await page.goto("/");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settingsButton(page).click();
  await settings.getByLabel("Name 1", { exact: true }).fill("Running");
  for (const close of [
    () => page.keyboard.press("Escape"),
    () => settings.getByRole("button", { name: "Close settings" }).click(),
    () => outside(page),
  ]) {
    await close();
    await expect(asks(page)).toBeVisible();
    await outside(page);
    await expect(asks(page)).toHaveCount(0);
    await expect(settings).toBeVisible();
  }
});

test("a click outside a form asks before it loses what was typed (B168)", async ({ page }) => {
  const hub = await openHub(page);
  await openProject(page, "Radio");
  const edit = view(page).getByRole("button", { name: "Edit project", exact: true });
  const form = page.getByRole("dialog", { name: "Edit project" });
  await edit.click();
  await expect(form).toBeVisible();
  await outside(page);
  await expect(form).toHaveCount(0);
  await edit.click();
  await form.getByLabel("Title", { exact: true }).fill("Radios");
  // Twice in a row, since a browser lets a dialog say no only once.
  for (let n = 0; n < 2; n++) {
    await outside(page);
    await button(page, "Keep editing").click();
    await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Radios");
  }
  await outside(page);
  await button(page, "Close without saving").click();
  await expect(form).toHaveCount(0);
  hub.close();
});

test("a new bug keeps its text when a click outside closes the form (B168)", async ({ page }) => {
  const hub = await openHub(page);
  const form = page.getByRole("dialog", { name: "Report a bug" });
  const start = async () => {
    await topBar(page).getByRole("button", { name: "New issue" }).click();
    await topBar(page).getByRole("button", { name: "Bug", exact: true }).click();
  };
  await start();
  await form.getByRole("textbox").first().fill("The knob squeaks");
  await outside(page);
  await expect(form).toHaveCount(0);
  await start();
  await expect(form.getByRole("textbox").first()).toHaveValue("The knob squeaks");
  hub.close();
});

test("ticked projects aren't lost by a click outside Find projects (B168)", async ({ page }) => {
  await page.goto("/");
  await goTo(page, "Projects");
  await expect(projects(page)).toBeVisible();
  const find = page.getByRole("dialog", { name: "Find projects on this computer" });
  const look = () => find.getByRole("button", { name: "Look through sample folders" }).click();
  await findProjects(page);
  await look();
  await expect(find.getByText("Desk Lamp")).toBeVisible();
  await outside(page);
  await expect(find).toHaveCount(0);
  await findProjects(page);
  await look();
  // What is filled in for one that isn't ticked would be lost as well.
  await find.getByRole("button", { name: "Desk Lamp", exact: true }).click();
  await find.getByLabel("Project title").fill("Lamp");
  await outside(page);
  await expect(asks(page)).toContainText("Close this without adding the project you changed?");
  await button(page, "Go back").click();
  await expect(find.getByLabel("Project title")).toHaveValue("Lamp");
  await find.getByRole("checkbox", { name: "Select Desk Lamp" }).check();
  await outside(page);
  await expect(asks(page)).toContainText("Close this without adding the projects you ticked?");
  await button(page, "Go back").click();
  await expect(find.getByRole("checkbox", { name: "Select Desk Lamp" })).toBeChecked();
  await outside(page);
  await button(page, "Close without adding").click();
  await expect(find).toHaveCount(0);
});
