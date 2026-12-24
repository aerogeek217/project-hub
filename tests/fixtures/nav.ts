import { expect, type Page } from "@playwright/test";

/* How a test gets from page to page, in one place (W21). */

/** The page beside the menu. Projects is the only one that isn't a card: find it by its name. */
export const view = (page: Page) => page.locator("main > :is(.page, .issues-page)");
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

/** Chooses projects at the top, or takes one off again. */
export async function choose(page: Page, ...names: string[]) {
  const button = topBar(page).getByRole("button", { name: /^(All projects|Projects)$/ });
  await button.click();
  for (const name of names) await topBar(page).getByRole("checkbox", { name, exact: true }).click();
  await button.click();
}
/** One of the views of Issues (W21, B132, B133). */
export async function issuesView(page: Page, name: "Big picture" | "List" | "Board" | "Backlog") {
  const button = view(page)
    .getByRole("navigation", { name: "Views of issues" })
    .getByRole("button", { name, exact: true });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
}

type MoreItem = "Workflows" | "Revisit queue" | "Running work with agents";
export const moreButton = (page: Page) =>
  menu(page).getByRole("button", { name: "More", exact: true });
export async function more(page: Page, name: MoreItem) {
  await moreButton(page).click();
  await menu(page).getByRole("button", { name, exact: true }).click();
}
export const settingsButton = (page: Page) =>
  menu(page).getByRole("button", { name: "Settings", exact: true });

export const projects = (page: Page) => page.getByRole("region", { name: "Projects", exact: true });
/** Opens a project from its card on Projects, from any page. */
export async function openProject(page: Page, name = "Synth") {
  await goTo(page, "Projects");
  await projects(page).getByRole("button", { name, exact: true }).click();
  await expect(view(page)).toHaveAccessibleName(name);
}
export const projectLinks = (page: Page) =>
  view(page).getByRole("navigation", { name: "More about this project" });
type ProjectLink =
  | "Overview"
  | "Docs"
  | "Issues"
  | "Discussions"
  | "History"
  | "Details and locations"
  | "Tools & runs"
  | "Release notes";
/** Opens a page of the open project. */
export async function projectLink(page: Page, name: ProjectLink) {
  const links = projectLinks(page);
  if (name === "Tools & runs" || name === "Release notes") {
    const rest = links.locator("details.project-more");
    if (!(await rest.evaluate((d) => (d as HTMLDetailsElement).open)))
      await rest.locator("summary").click();
  }
  await links.getByRole("link", { name: new RegExp(`^${name}( \\(\\d+( open)?\\))?$`) }).click();
}

/**
 * The issues of the open project as a list, by the link on its page (B133). With `all` it has what
 * is done, kept for later or dropped as well.
 */
export async function projectIssues(page: Page, all = false) {
  await projectLink(page, "Issues");
  await issuesView(page, "List");
  if (all) await everyIssue(page);
}
/** Takes every filter off the list, those that are there at first included. */
export async function everyIssue(page: Page) {
  const filter = (name: string) => view(page).getByRole("combobox", { name, exact: true });
  await filter("Type").selectOption({ label: "Everything" });
  await filter("Status").selectOption({ label: "Every status" });
}
/** An issue in the list, on the board or in the backlog, by some of its words. */
export const issueRow = (page: Page, words: string | RegExp) =>
  view(page).locator("[data-row]").filter({ hasText: words });

/** The panel with one issue, or with the form for a new one, beside any page (B127). */
export const issue = (page: Page) => page.locator(".issue-panel");
/** The page together with the panel, for a test that goes from one to the other. */
export const both = (page: Page) => page.locator("main > :is(.page, .issues-page), .issue-panel");
/** What stage the open issue is in, and the way to change it. */
export const status = (page: Page) =>
  issue(page).getByRole("combobox", { name: "Status", exact: true });
/** New issue › Task, for the project that is open or chosen, or else for the one named. */
export async function newTask(page: Page, project?: string) {
  await topBar(page).getByRole("button", { name: "New issue" }).click();
  await topBar(page).getByRole("button", { name: "Task", exact: true }).click();
  if (project)
    await page
      .getByRole("dialog", { name: "Which project is the task for?" })
      .getByRole("option", { name: project })
      .click();
  await expect(issue(page).getByRole("heading", { name: "New task" })).toBeVisible();
  await expect(issue(page).getByLabel("Title", { exact: true })).toBeFocused();
}
type FoldName =
  | "Agents' own steps"
  | "Requests and checks"
  | "Merged into it"
  | "What it waits for"
  | "Sessions"
  | "Files and reservations"
  | "Pull requests"
  | "Discussions"
  | "Claim and hold"
  | "Conversation"
  | "Activity"
  | "Details";
/** A part of the open issue that starts closed. Opens it. */
export async function fold(page: Page, name: FoldName) {
  const summary = page.locator(":scope > summary", { hasText: new RegExp(`^${name}( · |$)`) });
  const part = issue(page).locator("details.fold", { has: summary });
  if (!(await part.evaluate((d) => (d as HTMLDetailsElement).open)))
    await part.locator("summary").first().click();
  return part;
}
/** The fields of the form for work that stay folded until they are wanted. */
export async function moreFields(page: Page) {
  const more = issue(page).locator(".work-form details.fold");
  if (!(await more.evaluate((d) => (d as HTMLDetailsElement).open)))
    await more.locator("summary").click();
  return more;
}
/** Every part of the open issue, for a test that goes through them. */
export async function unfold(page: Page) {
  await expect(issue(page).locator("details.fold").first()).toBeVisible();
  for (const summary of await issue(page)
    .locator("details.fold:not([open]) > summary")
    .all()
    .then((all) => all.reverse()))
    await summary.click();
}

/** Runs a command of the palette by its name. */
export async function command(page: Page, name: string) {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill(name);
  await palette.getByRole("option", { name: new RegExp(`^${name}`) }).click();
}
/** Opens one of the pages about agents from Settings. */
export async function agentsPage(
  page: Page,
  name: "Agent access" | "Agent sessions" | "Session sources",
) {
  await settingsButton(page).click();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name }).click();
}
