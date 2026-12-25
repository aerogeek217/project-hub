import { expect, type Locator, type Page } from "@playwright/test";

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
export const needYou = (n: number) => (n ? `Inbox, ${n} waiting for you` : "Inbox");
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
export async function issuesView(page: Page, name: "Epics" | "List" | "Board" | "Backlog") {
  const button = view(page)
    .getByRole("navigation", { name: "Views of issues" })
    .getByRole("button", { name, exact: true });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
}

/** The button of the bar whose menu says what kind of issue to start. */
export const newButton = (page: Page) =>
  topBar(page).getByRole("button", { name: "New issue", exact: true });
/** How agents work, from Agents, with one of its rows open (B156). */
export async function howAgentsWork(page: Page, row?: string | RegExp) {
  await goTo(page, "Agents");
  const link = view(page).getByRole("button", { name: "How agents work", exact: true });
  const overview = view(page).locator(".ip-rows").getByRole("button", { name: "Overview" });
  await expect(link.or(overview).first()).toBeVisible();
  if (!(await link.isVisible())) await overview.click();
  await link.click();
  await expect(view(page)).toHaveAccessibleName("How agents work");
  if (row) await view(page).locator(".ip-rows").getByRole("button", { name: row }).click();
}
export const settingsButton = (page: Page) =>
  menu(page).getByRole("button", { name: "Settings", exact: true });

export const projects = (page: Page) => page.getByRole("region", { name: "Projects", exact: true });
/** The card of a project on Projects, which shows those with every status. */
export async function projectCard(page: Page, name: string) {
  await goTo(page, "Projects");
  await projects(page).getByRole("combobox", { name: "Status" }).selectOption("All");
  return projects(page)
    .locator(".project-card")
    .filter({ has: page.getByRole("button", { name, exact: true }) });
}
/** The window that finds projects on this computer, from Projects. */
export async function findProjects(page: Page) {
  await projects(page).getByRole("button", { name: "More for projects" }).click();
  await projects(page).getByRole("button", { name: "Find projects on this computer" }).click();
}
/** Opens the Details of a project from its card, from any page. */
export async function openProject(page: Page, name = "Synth") {
  const card = await projectCard(page, name);
  await card.getByRole("button", { name: `Details of ${name}`, exact: true }).click();
  await expect(view(page)).toHaveAccessibleName(name);
}
export const projectLinks = (page: Page) =>
  view(page).getByRole("navigation", { name: "More about this project" });
type ProjectLink =
  "Details" | "Docs" | "Issues" | "Epics" | "Messages" | "History" | "Release notes";
/** Opens a page of the open project. */
export async function projectLink(page: Page, name: ProjectLink) {
  await projectLinks(page)
    .getByRole("link", { name: new RegExp(`^${name}( \\(\\d+( open)?\\))?$`) })
    .click();
}
type DetailsPart =
  | "Requirements"
  | "Work sessions"
  | "Folders and repositories"
  | "Git and GitHub"
  | "Finished work in Git"
  | "Program shortcuts"
  | "Design a cover"
  | "Draft what it's for or what's next"
  | "For agents";
/** A part of a project's Details, which starts closed. Opens it. */
export async function openPart(page: Page, name: DetailsPart) {
  const summary = page.locator(":scope > summary", { hasText: new RegExp(`^${name}( \\(|$)`) });
  const part = view(page).locator(".project-details .folds details", { has: summary });
  if (!(await part.evaluate((d) => (d as HTMLDetailsElement).open)))
    await part.locator("summary").first().click();
  return part;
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
/** What the panel says of an idea or a new bug, with the step that settles it (B153). */
export const ideaIn = (page: Page) => issue(page).locator(".idea-view");
/** Presses something in the menu of that step, in the panel or in the Inbox. */
export async function chooseMore(scope: Locator, name: string) {
  await scope.getByRole("button", { name: "More to do with this" }).click();
  await scope.getByRole("button", { name, exact: true }).click();
}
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
  | "Agents' own issues"
  | "Questions and checks"
  | "Merged into this"
  | "What this waits for"
  | "Issues waiting for this"
  | "Sessions"
  | "Files it changes"
  | "Files and version"
  | "Version"
  | "Pull requests"
  | "Messages"
  | "Who's working on this"
  | "Conversation"
  | "Activity"
  | "Details";
/** A part of the open issue that starts closed. Opens it. */
export async function fold(page: Page, name: FoldName) {
  const summary = page.locator(":scope > summary", { hasText: new RegExp(`^${name}( \\(|$)`) });
  const part = issue(page).locator("details.fold", { has: summary });
  if (!(await part.evaluate((d) => (d as HTMLDetailsElement).open)))
    await part.locator("summary").first().click();
  return part;
}
/** Where the owner writes something new about the open issue, in its fold Messages (B150). */
export const writeBox = (page: Page) =>
  issue(page).getByRole("form", { name: "Write about this issue" });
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

/** The ideas, the first column of the epics and of the board (B153). */
export const ideasColumn = (page: Page) => view(page).getByRole("region", { name: /^Ideas/ });
/** The field in it that writes one down, which its "+" opens. */
export async function ideaField(page: Page) {
  const field = ideasColumn(page).getByRole("textbox", { name: "Add an idea" });
  if (!(await field.count()))
    await ideasColumn(page).getByRole("button", { name: "Add an idea" }).click();
  return field;
}

/** Runs a command of the palette by its name. */
export async function command(page: Page, name: string) {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  await palette.getByRole("combobox").fill(name);
  await palette.getByRole("option", { name: new RegExp(`^${name}`) }).click();
}
/** Opens one of the pages about agents from Settings. */
export async function agentsPage(
  page: Page,
  name: "Agent access" | "Agent sessions" | "Where sessions come from",
) {
  await settingsButton(page).click();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name }).click();
}
