import { expect, type Page } from "@playwright/test";

/* How a test gets from page to page, in one place (W21). */

/** The page beside the menu. Projects is the only one that isn't a card: find it by its name. */
export const view = (page: Page) => page.locator("main > .page");
export const menu = (page: Page) => page.getByRole("navigation", { name: "Main", exact: true });
export const topBar = (page: Page) => page.getByRole("banner");

export type MenuPage = "Inbox" | "Agents" | "Issues" | "Projects" | "Messages";
/** An entry of the menu, whatever its note says. */
export const entry = (page: Page, name: MenuPage) =>
  menu(page).getByRole("link", { name: new RegExp(`^${name}(,|$)`) });
export async function goTo(page: Page, name: MenuPage) {
  await entry(page, name).click();
  await expect(entry(page, name)).toHaveAttribute("aria-current", "page");
}
/** Hub has drawn what it loaded, and listens for keys. */
export const ready = (page: Page) =>
  expect(page.getByRole("heading", { name: "Inbox", exact: true, level: 1 })).toBeVisible();
/** What the menu says about the Inbox when so many things need the owner. */
export const needYou = (n: number) =>
  n ? `Inbox, ${n} ${n === 1 ? "needs" : "need"} you` : "Inbox";
export const expectNeedYou = (page: Page, n: number) =>
  expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(n));

type MoreItem = "Ideas" | "Workflows" | "Revisit queue" | "Running work with agents";
export const moreButton = (page: Page) =>
  menu(page).getByRole("button", { name: "More", exact: true });
export async function more(page: Page, name: MoreItem) {
  await moreButton(page).click();
  await menu(page).getByRole("button", { name, exact: true }).click();
}
export const settingsButton = (page: Page) =>
  menu(page).getByRole("button", { name: "Settings", exact: true });

export const projects = (page: Page) => page.getByRole("region", { name: "Projects", exact: true });
/** Opens a project from the list on the Inbox. */
export async function openProject(page: Page, name = "Synth") {
  await projects(page).getByRole("button", { name, exact: true }).click();
  await expect(view(page)).toHaveAccessibleName(name);
}
export const projectLinks = (page: Page) =>
  view(page).getByRole("navigation", { name: "More about this project" });
type ProjectLink =
  | "Overview"
  | "Docs"
  | "All work"
  | "Discussions"
  | "History"
  | "Details and locations"
  | "Plan"
  | "Tools & runs"
  | "Release notes";
/** Opens a page of the open project. */
export async function projectLink(page: Page, name: ProjectLink) {
  const links = projectLinks(page);
  if (name === "Plan" || name === "Tools & runs" || name === "Release notes") {
    const rest = links.locator("details.project-more");
    if (!(await rest.evaluate((d) => (d as HTMLDetailsElement).open)))
      await rest.locator("summary").click();
  }
  await links.getByRole("link", { name: new RegExp(`^${name}( \\(\\d+( open)?\\))?$`) }).click();
}

/** Runs a command of the palette by its name. */
export async function command(page: Page, name: string) {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill(name);
  await palette.getByRole("option", { name: new RegExp(`^${name}`) }).click();
}
/** Opens Requests with no row picked. */
export async function openRequests(page: Page) {
  await ready(page);
  await command(page, "Requests");
  await expect(page.getByRole("region", { name: "Requests", exact: true })).toBeVisible();
}
/** Opens the control room, where the desktop's agents are. */
export async function controlRoom(page: Page) {
  await goTo(page, "Agents");
  await expect(page.getByRole("region", { name: "Agent lanes" })).toBeVisible();
}
/** Opens one of the pages about agents from Settings. */
export async function agentsPage(
  page: Page,
  name: "Agent access" | "Agent sessions" | "Session sources",
) {
  await settingsButton(page).click();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name }).click();
}
