import { expect, type Page, test } from "@playwright/test";
import { agents } from "./fixtures/agents";
import { openHub } from "./fixtures/hub-page";
import { rows as listed, title as opened, waits } from "./fixtures/inbox";
import {
  entry,
  expectNeedYou,
  fold,
  goTo,
  issue,
  issueRow,
  type MenuPage,
  menu,
  newButton,
  openProject,
  projectIssues,
  projects,
  ready,
  settingsButton,
  topBar,
  view,
  writeBox,
} from "./fixtures/nav";

/* The frame around every page (W21): the menu, the choice of projects, and pages that keep up. */
const pages: MenuPage[] = ["Inbox", "Agents", "Issues", "Projects", "Messages"];
const scrolled = (page: Page) => page.evaluate(() => window.scrollY);
const fits = async (page: Page, width: number) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
const choiceButton = (page: Page) =>
  topBar(page).getByRole("button", { name: /^(All projects|Projects)$/ });
const list = (page: Page) => topBar(page).getByRole("group", { name: "Projects to show" });
const chips = (page: Page) => topBar(page).getByRole("list", { name: "Chosen projects" });
/** Chooses projects in the top bar, and closes the list. */
async function choose(page: Page, ...names: string[]) {
  await choiceButton(page).click();
  for (const name of names) await list(page).getByRole("checkbox", { name }).check();
  await page.keyboard.press("Escape");
  await expect(list(page)).toHaveCount(0);
}
const leftOut = (page: Page) => page.locator(".left-out");
const showAll = (page: Page) =>
  leftOut(page).getByRole("button", { name: "Show all projects", exact: true });

test("the menu and the top bar stay beside every page, which has one heading and no Back (W21)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await ready(page);
  await expect(menu(page).getByRole("link")).toHaveText([
    /Inbox/,
    "Agents",
    "Issues",
    "Projects",
    "Messages",
  ]);
  await expect(menu(page)).toContainText("Demo");
  await expectNeedYou(page, 2);
  for (const name of pages) {
    await goTo(page, name);
    await expect(menu(page).locator("[aria-current]")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await expect(page.getByRole("button", { name: /^Back\b/ })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);
    expect((await menu(page).boundingBox())?.width).toBe(208);
    await page.mouse.wheel(0, 3000);
    await expect(menu(page)).toBeInViewport({ ratio: 0.99 });
    await expect(topBar(page)).toBeInViewport({ ratio: 1 });
  }
  // The demo's one agent is a sample, with what it works on, and Messages says there are none.
  await expect(view(page)).toContainText("There are no messages in this demo.");
  await goTo(page, "Agents");
  await expect(agents(page)).toHaveText(["Overview", /MP-1/]);
});

test("a page opens at its top, and comes back as the owner left it (W21)", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 500 });
  await page.goto("/");
  await ready(page);
  await expect(opened(page)).toBeVisible();
  expect(await scrolled(page)).toBe(0);
  // Issues keeps what was typed there, and Projects where it was scrolled to.
  await goTo(page, "Issues");
  await view(page).getByRole("searchbox", { name: "Find in issues" }).fill("rotary");
  await expect(view(page).locator("tbody tr")).toHaveCount(1);
  await goTo(page, "Projects");
  expect(await scrolled(page)).toBe(0);
  await projects(page).getByRole("combobox", { name: "Status" }).selectOption("All");
  await page.mouse.wheel(0, 100);
  await expect.poll(() => scrolled(page)).toBe(100);
  await goTo(page, "Issues");
  expect(await scrolled(page)).toBe(0);
  await expect(view(page).getByRole("searchbox")).toHaveValue("rotary");
  await goTo(page, "Projects");
  await expect.poll(() => scrolled(page)).toBe(100);
  await expect(projects(page).locator(".project-card")).toHaveCount(6);
  // The entry of the page one is on goes to its top.
  await goTo(page, "Projects");
  await expect.poll(() => scrolled(page)).toBe(0);
  await expect(projects(page).getByRole("heading", { level: 1 })).toBeFocused();
  // A project opens at its top too, and Back returns to the card, where it was.
  await page.mouse.wheel(0, 60);
  await expect.poll(() => scrolled(page)).toBe(60);
  const card = projects(page).locator(".project-card").nth(3).getByRole("button").first();
  await card.click();
  await expect(view(page).getByRole("button", { name: "Back", exact: true })).toBeVisible();
  expect(await scrolled(page)).toBe(0);
  await view(page).getByRole("button", { name: "Back", exact: true }).click();
  await expect.poll(() => scrolled(page)).toBe(60);
  await expect(card).toBeFocused();
});

test("Hub opens at the top also when its data comes late, and after a reload far down (W21)", async ({
  page,
}) => {
  await openHub(page, {
    size: { width: 1280, height: 500 },
    before: (hub) => {
      for (let i = 0; i < 30; i++) hub.issue(`Part ${i}`);
      for (let i = 0; i < 24; i++) hub.add(`Shelf ${i}`, `S${"ABCDEFGHIJKLMNOPQRSTUVWX"[i]}`);
    },
  });
  await ready(page);
  await goTo(page, "Projects");
  await page.mouse.wheel(0, 900);
  await expect.poll(() => scrolled(page)).toBeGreaterThan(300);
  await page.addInitScript(() => {
    const { portfolio } = window as unknown as { portfolio: { list: () => Promise<unknown> } };
    const list = portfolio.list;
    portfolio.list = () => new Promise((done) => setTimeout(() => list().then(done), 700));
  });
  await page.reload();
  await expect(page.getByText("Loading your projects…")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Inbox", level: 1 })).toBeInViewport();
  expect(await scrolled(page)).toBe(0);
  await goTo(page, "Projects");
  await expect(projects(page).locator(".project-card")).toHaveCount(25);
  expect(await scrolled(page)).toBe(0);
});

test("one project or several can be chosen, and each page says what it leaves out (W21)", async ({
  page,
}) => {
  await page.goto("/");
  await ready(page);
  await expect(choiceButton(page)).toHaveText("All projects");
  await expect(leftOut(page)).toHaveCount(0);
  await choose(page, "Pocket Synth");
  await expect(chips(page).getByRole("listitem")).toHaveText(["Pocket Synth"]);
  await expect(view(page)).toContainText("2 others are waiting for you.");
  await expect(listed(page)).toHaveCount(0);
  await expect(waits(page)).toHaveText("0 of 2 waiting for you");
  // The menu counts everything that needs the owner, whatever is chosen.
  await expectNeedYou(page, 2);
  await goTo(page, "Agents");
  await expect(leftOut(page)).toContainText("1 more in another project, which is waiting for you");
  await goTo(page, "Issues");
  await expect(leftOut(page)).toContainText("2 more in other projects");
  await expect(view(page).locator("tbody tr")).toHaveCount(0);
  await goTo(page, "Projects");
  await expect(leftOut(page)).toContainText(
    "5 other projects aren't shown. 2 things there are waiting for you.",
  );
  await expect(projects(page).locator(".project-card")).toHaveCount(1);
  await goTo(page, "Messages");
  await expect(leftOut(page)).toContainText("Nothing more in other projects");

  // A second one adds to it, and a project's own page is about that project.
  await choose(page, "Macro Pad");
  await expect(chips(page).getByRole("listitem")).toHaveText(["Pocket Synth", "Macro Pad"]);
  await goTo(page, "Issues");
  await expect(view(page).locator("tbody tr")).toHaveCount(2);
  // The choice is made in the bar alone.
  await expect(view(page).getByRole("combobox", { name: "Project" })).toHaveCount(0);
  await goTo(page, "Inbox");
  // The choice makes no difference to a project's own page and its issues, so the bar says which
  // project they are about in its place, and has it again on the next page.
  await openProject(page, "Macro Pad");
  await expect(leftOut(page)).toHaveCount(0);
  const only = topBar(page).getByText("Only Macro Pad", { exact: true });
  const chosen = topBar(page).locator(".choice");
  await expect(only).toBeVisible();
  await expect(chosen.getByRole("button")).toHaveCount(0);
  await projectIssues(page);
  await expect(only).toBeVisible();
  await expect(leftOut(page)).toHaveCount(0);
  await expect(entry(page, "Projects")).toHaveAttribute("aria-current", "true");
  await goTo(page, "Inbox");
  await expect(only).toHaveCount(0);
  await expect(chips(page).getByRole("listitem")).toHaveText(["Pocket Synth", "Macro Pad"]);
  await chips(page).getByRole("button", { name: "Remove Macro Pad" }).click();
  // The chip that went had the focus, so the one that is left takes it.
  await expect(chips(page).getByRole("button", { name: "Remove Pocket Synth" })).toBeFocused();

  // The line's own button shows all of it, and so does the list's.
  await goTo(page, "Issues");
  await showAll(page).click();
  await expect(leftOut(page)).toHaveCount(0);
  await expect(chips(page)).toHaveCount(0);
  await expect(view(page).locator("tbody tr")).toHaveCount(2);
  await choose(page, "Oak Workbench");
  await choiceButton(page).click();
  await list(page).getByRole("button", { name: "Show all projects" }).click();
  await expect(choiceButton(page)).toHaveText("All projects");
  await expect(choiceButton(page)).toBeFocused();

  // It is off again at the next launch.
  await choose(page, "Oak Workbench");
  await expect(chips(page)).toBeVisible();
  await page.reload();
  await ready(page);
  await expect(choiceButton(page)).toHaveText("All projects");
  await expect(leftOut(page)).toHaveCount(0);
});

test("what the pages before these kept in the window is left alone and does no harm (B136)", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const old = {
    "hub.density.v1": "compact",
    "hub.views.v1": '[{"name":"Mine","filters":{"stage":"To do"}},7]',
    "hub.operations.v1.demo": "{not json",
  };
  await page.addInitScript((kept) => {
    for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, value);
  }, old);
  await page.goto("/");
  await ready(page);
  for (const name of pages) {
    await goTo(page, name);
    await expect(entry(page, name)).toHaveAttribute("aria-current", "page");
  }
  await openProject(page, "Macro Pad");
  await expect(view(page)).toHaveAccessibleName("Macro Pad");
  expect(errors).toEqual([]);
  const now = await page.evaluate(() => ({ ...localStorage }));
  expect(now).toMatchObject(old);
});

test("New issue asks Task, Bug or Idea, and starts in the only project chosen or the open one (W21)", async ({
  page,
}) => {
  await page.goto("/");
  await ready(page);
  const button = topBar(page).getByRole("button", { name: "New issue" });
  const pick = async (kind: string) => {
    await button.click();
    await topBar(page).getByRole("button", { name: kind, exact: true }).click();
  };
  const dialog = page.getByRole("dialog");
  await button.click();
  await expect(topBar(page).locator(".new-issue").getByRole("listitem")).toHaveText([
    "Task",
    "Bug",
    "Idea",
  ]);
  await button.click();
  await pick("Task");
  await expect(dialog).toHaveAccessibleName("Which project is the task for?");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await pick("Bug");
  await expect(dialog).toHaveAccessibleName("Which project has the bug?");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await choose(page, "Orbit Simulator");
  await pick("Bug");
  await expect(dialog).toHaveAccessibleName("Report a bug in Orbit Simulator");
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  await pick("Task");
  await expect(issue(page).getByRole("heading", { name: "New task" })).toBeVisible();
  await expect(issue(page).getByLabel("Title", { exact: true })).toBeFocused();
  await expect(issue(page)).toContainText("Orbit Simulator");
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  await expect(button).toBeFocused();
  // Two chosen are not one, but an open project is.
  await choose(page, "Macro Pad");
  await pick("Bug");
  await expect(dialog).toHaveAccessibleName("Which project has the bug?");
  await page.keyboard.press("Escape");
  await openProject(page, "Macro Pad");
  await pick("Idea");
  await expect(dialog.getByLabel("Project").locator("option:checked")).toHaveText("Macro Pad");
});

test("the frame works from the keyboard, and Escape closes its lists without going back (W21)", async ({
  page,
}) => {
  await page.goto("/");
  await ready(page);
  const focused = () => page.evaluate(() => document.activeElement?.textContent);
  const seen: (string | null | undefined)[] = [];
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press("Tab");
    seen.push(await focused());
    const outline = await page.evaluate(
      () => getComputedStyle(document.activeElement as Element).outlineStyle,
    );
    expect(outline).toBe("solid");
  }
  expect(seen.map((s) => s?.replace(/\d+/g, "").trim())).toEqual([
    "Inbox",
    "Agents",
    "Issues",
    "Projects",
    "Messages",
    "Settings",
    "All projects",
    expect.stringContaining("Find an issue, such as PH-"),
    "New issue",
  ]);
  await goTo(page, "Projects");
  await choiceButton(page).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(chips(page)).toHaveText("Pocket Synth");
  await page.keyboard.press("Escape");
  await expect(list(page)).toHaveCount(0);
  await expect(choiceButton(page)).toBeFocused();
  await topBar(page).getByRole("button", { name: "Remove Pocket Synth" }).click();
  await openProject(page, "Macro Pad");
  await newButton(page).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(topBar(page).getByRole("button", { name: "Task" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(newButton(page)).toBeFocused();
  await expect(view(page)).toHaveAccessibleName("Macro Pad");
  // Only then does Escape go back.
  await page.keyboard.press("Escape");
  await expect(projects(page)).toBeVisible();
});

test("a narrow window has the menu as one row, and every page fits at 360 pixels (W21)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await ready(page);
  const at = async (name: MenuPage) => (await entry(page, name).boundingBox())?.y;
  expect(new Set(await Promise.all(pages.map(at))).size).toBe(1);
  await expect(menu(page).getByText("Messages")).toBeVisible();
  await expect(settingsButton(page)).toBeInViewport({ ratio: 1 });
  for (const name of pages) {
    await goTo(page, name);
    await fits(page, 360);
  }
  // With projects chosen the bar grows by a row of chips, which scrolls by itself.
  await choose(page, "Pocket Synth", "Orbit Simulator", "Modular Shelving");
  await expect(chips(page).getByRole("listitem")).toHaveCount(3);
  for (const name of pages) {
    await goTo(page, name);
    await fits(page, 360);
    const bar = await topBar(page).boundingBox();
    const heading = await page.getByRole("heading", { level: 1 }).boundingBox();
    expect(heading?.y).toBeGreaterThan((bar?.y ?? 0) + (bar?.height ?? 0));
  }
  // Nothing is left for a button More (PH-68).
  await expect(menu(page).getByRole("button")).toHaveText(["Settings"]);
});

test("in a low, narrow window nothing stands between the menu and the bar (W21)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 700, height: 440 });
  await page.goto("/");
  await ready(page);
  const at = await menu(page).boundingBox();
  expect((await topBar(page).boundingBox())?.y).toBe((at?.y ?? 0) + (at?.height ?? 0));
});

test("what an agent writes shows on Issues while it is open, and typed text there survives it (W21)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      // With nobody connected to sort them, reports come to the owner (B129).
      hub.grants = [];
      hub.issue("Filter sweep");
    },
  });
  await ready(page);
  await goTo(page, "Issues");
  const rows = view(page).locator("tbody tr");
  await expect(rows).toHaveCount(1);
  await view(page).getByRole("searchbox", { name: "Find in issues" }).fill("e");
  hub.report("Softer attack");
  // While the owner is in the page no row comes by itself. They ask for it, and keep what they typed.
  await view(page).getByRole("button", { name: "Show new changes" }).click({ timeout: 15_000 });
  await expect(rows.filter({ hasText: "Softer attack" })).toBeVisible();
  await expect(view(page).getByRole("searchbox")).toHaveValue("e");
  await expectNeedYou(page, 1);

  // With a form open the page goes on: nothing typed is lost, and it saves on what came (B141).
  await rows.filter({ hasText: "Filter sweep" }).getByRole("button").first().click();
  await issue(page).getByRole("button", { name: "Edit" }).click();
  const title = issue(page).getByLabel("Title", { exact: true });
  await title.fill("Filter sweep, slower");
  hub.report("Longer release");
  await expectNeedYou(page, 2);
  await expect(title).toHaveValue("Filter sweep, slower");
  await issue(page).getByRole("button", { name: "Save" }).click();
  await expect(title).toHaveCount(0);
  await expect(rows.filter({ hasText: "Filter sweep, slower" })).toHaveCount(1);

  // A message typed on an item stays through a write as well, and is still there for the owner to send.
  await fold(page, "Messages");
  const note = writeBox(page).getByRole("textbox", { name: "Your message" });
  await note.fill("Try 5 ms");
  hub.report("Warmer reverb");
  await expectNeedYou(page, 3);
  await expect(note).toHaveValue("Try 5 ms");
  hub.close();
});

test("new changes show also when they are asked for in the moment the button comes (W21, B141)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      hub.issue("Filter sweep");
    },
  });
  await ready(page);
  await goTo(page, "Issues");
  const rows = view(page).locator("tbody tr");
  await expect(rows).toHaveCount(1);
  await view(page).getByRole("searchbox", { name: "Find in issues" }).fill("e");
  // Pressed before anything else can happen, so before the page has done all that follows drawing.
  await view(page)
    .locator("button.newer")
    .evaluate((button: HTMLElement) =>
      new MutationObserver((_seen, watch) => {
        if (button.dataset.on !== "true") return;
        watch.disconnect();
        button.click();
        document.body.dataset.pressed = "";
      }).observe(button, { attributeFilter: ["data-on"] }),
    );
  hub.report("Softer attack");
  await expect(page.locator("body[data-pressed]")).toHaveCount(1, { timeout: 15_000 });
  await expect(rows.filter({ hasText: "Softer attack" })).toBeVisible();
  hub.close();
});

test("a project's issues keep up while they are open (W21)", async ({ page }) => {
  const hub = await openHub(page, { before: (hub) => void hub.issue("Filter sweep") });
  await ready(page);
  await openProject(page, "Radio");
  await projectIssues(page);
  await expect(issueRow(page, /./)).toHaveCount(1);
  // Nobody reads it: the pointer is at the top and nothing in the page has the focus.
  await topBar(page).hover();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  hub.report("Softer attack");
  await expect(issueRow(page, "Softer attack")).toBeVisible({
    timeout: 15_000,
  });
  hub.close();
});
