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
/** The window that imports projects from this computer, from Projects. */
export async function findProjects(page: Page) {
  await projects(page).getByRole("button", { name: "More for projects" }).click();
  await projects(page).getByRole("button", { name: "Import projects…" }).click();
}
/** Opens the Details of a project from its card, from any page. */
export async function openProject(page: Page, name = "Synth") {
  const card = await projectCard(page, name);
  await card.getByRole("button", { name: `Details of ${name}`, exact: true }).click();
  await expect(view(page)).toHaveAccessibleName(name);
}
/** Who approves finished work, at the top of the open project (PH-117). */
export const approval = (page: Page) => view(page).locator(".approval-pick");
/** What in the project has another choice, beside that. */
export const approvalExcept = (page: Page) => view(page).locator(".approval-except");
export const approvalMenu = (page: Page) =>
  page.getByRole("menu", { name: "Who approves finished work?", exact: true });
/** Opens the window with everything there is to choose about it. */
export async function approvalOptions(page: Page) {
  await approval(page).click();
  await approvalMenu(page).getByRole("menuitem", { name: "More options…", exact: true }).click();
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
  await filter("Type").selectOption({ label: "All" });
  await filter("Status").selectOption({ label: "Every status" });
}
/** An issue in the list, on the board or in the backlog, by some of its words. */
export const issueRow = (page: Page, words: string | RegExp) =>
  view(page).locator("[data-row]").filter({ hasText: words });

/** The panel with one issue, or with the form for a new one, beside any page (B127). */
export const issue = (page: Page) => page.locator(".issue-panel");
/** Opens an issue beside any page, by its key (B181). */
export async function find(page: Page, key: string) {
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").getByRole("combobox").fill(key);
  await page.keyboard.press("Enter");
  await expect(issue(page)).toBeVisible();
}
/** What the panel says of an idea or a new bug, with the step that settles it (B153, B181). */
export const ideaIn = (page: Page) => issue(page).locator(".sheet, .idea-view").first();
/** Where the open issue stands and who has to act, with the answers in it (B181). */
export const strip = (scope: Page | Locator) =>
  scope.getByRole("region", { name: "Status", exact: true });
/** In one sentence, where it stands or what is open (B139, B181). */
export const says = (scope: Page | Locator) => scope.locator(".sheet-says, .what-it-is");
/** What is rarely needed of an issue. An epic and the forms have no such button (B181). */
export async function details(scope: Locator) {
  await expect(scope.locator(".sheet-head, h2").first()).toBeVisible();
  const button = scope.getByRole("button", { name: /^Details( \d+ new)?$/ });
  if (await button.isVisible()) await button.click();
}
/** Back from that to what there is to read and to answer. */
export async function work(scope: Locator) {
  const button = scope.getByRole("button", { name: /^Back to issue$/ });
  if (await button.isVisible()) await button.click();
}
/** What names the open issue above everything: its kind, its key and its project. */
export const head = (page: Page) => issue(page).locator(".panel-head, .sheet-head");
/** The form for the open issue, from its Details. */
export async function edit(page: Page) {
  await details(issue(page));
  await issue(page).getByRole("button", { name: "Edit", exact: true }).click();
}
/** The whole conversation about the open issue, of which the panel shows the last line (B181). */
export async function allSaid(scope: Locator) {
  const talk = scope.locator(".sheet-talk");
  const button = talk.getByRole("button", { name: /^Show (it|all \d+)$/ });
  if (await button.isVisible()) await button.click();
  return talk;
}
/** Presses something in the menu of that step, in the panel or in the Inbox. */
export async function chooseMore(scope: Locator, name: string) {
  await scope.getByRole("button", { name: "More to do with this" }).click();
  await scope.getByRole("button", { name, exact: true }).click();
}
/** The page together with the panel, for a test that goes from one to the other. */
export const both = (page: Page) => page.locator("main > :is(.page, .issues-page), .issue-panel");
/** The status of the open issue, which is only a label (PH-96). */
export const status = (page: Page) => issue(page).locator(".sheet-status");
export const expectStatus = (page: Page, name: string, o?: { timeout: number }) =>
  expect(status(page)).toHaveText(`Status: ${name}`, o);
/** The status that a new issue gets, in its form. */
export const newStatus = (page: Page) =>
  issue(page).getByRole("combobox", { name: "Status", exact: true });
/** What else can be done with the status of the open issue. */
export const moveButton = (page: Page) =>
  strip(issue(page)).getByRole("button", { name: "Move", exact: true });
/** Does one of those. */
export async function move(page: Page, name: string) {
  await moveButton(page).click();
  await strip(issue(page)).getByRole("button", { name, exact: true }).click();
}
/** The question before work is done that nobody has reviewed. */
export const unchecked = (page: Page) =>
  page.getByRole("alertdialog", { name: /^Nobody has reviewed .+ yet\. Mark (it|them) as done/ });
export const sureDone = (page: Page) =>
  unchecked(page).getByRole("button", { name: "Mark as done", exact: true }).click();
/** Marks the open issue as done, and says yes to that nobody has reviewed it. */
export async function markDone(page: Page) {
  await move(page, "Mark as done");
  await sureDone(page);
}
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
  | "Agent subtasks"
  | "Questions and reviews"
  | "Merged into this"
  | "Blocked by"
  | "Blocking"
  | "Sessions"
  | "Affected files"
  | "Files and version"
  | "Version"
  | "Pull requests"
  | "Messages"
  | "Assignment"
  | "Conversation"
  | "History"
  | "About this issue"
  | "Details";
/** A part of the open issue that is behind Details or starts closed. Opens it. */
export async function fold(page: Page, name: FoldName) {
  await details(issue(page));
  if (name === "Messages" && (await issue(page).locator(".sheet").count()))
    return allSaid(issue(page));
  const summary = page.locator(":scope > summary", { hasText: new RegExp(`^${name}( \\(|$)`) });
  const part = issue(page).locator("details.fold", { has: summary });
  if (!(await part.evaluate((d) => (d as HTMLDetailsElement).open)))
    await part.locator("summary").first().click();
  return part;
}
/** Where the owner writes something new about the open issue (B150). */
export const writeBox = (page: Page) =>
  issue(page).getByRole("form", { name: "Write about this issue" });
/** Where the owner reports on the open issue themselves, with a note, which its History keeps folded. */
export async function report(page: Page) {
  const own = (await fold(page, "History")).locator("details.sheet-own");
  if (!(await own.evaluate((d) => (d as HTMLDetailsElement).open)))
    await own.locator("> summary").click();
  return own;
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
  await details(issue(page));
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
/** Opens Settings at one of its sections, and for the lists at one of those. */
export async function openSettings(page: Page, section: string, list?: string) {
  await settingsButton(page).click();
  const box = page.getByRole("dialog", { name: "Settings" });
  await box.getByRole("button", { name: section, exact: true }).click();
  if (list) await box.getByRole("tab", { name: list }).click();
  return box;
}
/** Opens one of the pages about agents from Settings. */
export async function agentsPage(page: Page, name: "Agent access" | "Agent sessions") {
  const box = await openSettings(page, "Agents");
  const button = name === "Agent access" ? "Manage access" : "View sessions";
  await box.getByRole("button", { name: button }).click();
}
