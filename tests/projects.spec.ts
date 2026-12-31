import { expect, type Locator, type Page, test } from "@playwright/test";
import { issueStandard } from "../packages/core/standard";
import type { IdeaDesk } from "./fixtures/idea-desk";
import { desk, hears, open } from "./fixtures/idea-page";
import {
  choose,
  goTo,
  issue,
  issueRow,
  issuesView,
  openPart,
  openProject,
  projectLink,
  projectLinks,
  projects,
  topBar,
  view,
} from "./fixtures/nav";

/* Projects (B134, W21): a card for each project, and the Details of one. A stubbed desktop answers
   by the store's rules. Everything in it is made up. */
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const card = (page: Page, name: string) =>
  projects(page)
    .locator(".project-card")
    .filter({ has: page.getByRole("button", { name, exact: true }) });
const names = (page: Page) => projects(page).locator(".project-card :is(h2,h3)");
/** What a project is for, over its cover. */
const about = (page: Page, name: string) => card(page, name).locator(".project-card-says");
const status = (page: Page) => projects(page).getByRole("combobox", { name: "Status" });
const newer = (page: Page) => button(projects(page), "Show new changes");
/** What stands above the cards: what is left out, hidden or missing. */
const says = (page: Page) => projects(page).locator(".projects-says");
const order = (page: Page) => projects(page).getByRole("combobox", { name: "Order" });
const free = (page: Page) =>
  projects(page).getByRole("region", { name: "Ideas without a project", exact: true });
/** On a page of one project the top says which, whatever is chosen. */
const only = (page: Page, name: string) =>
  expect(topBar(page).getByText(`Only ${name}`, { exact: true })).toBeVisible();
/** Which projects are chosen at the top, or that none is, which means all of them. */
async function picked(page: Page, ...names: string[]) {
  const chips = topBar(page).getByRole("list", { name: "Chosen projects" });
  await expect(chips.getByRole("listitem")).toHaveText(names);
  if (!names.length) await expect(button(topBar(page), "All projects")).toBeVisible();
}
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** More projects beside the two of the desk, each a copy under its own name. */
function also(d: IdeaDesk, ...rows: { title: string; status?: string }[]) {
  const more = rows.map((row, i) => ({
    ...{ ...d.other.p, id: crypto.randomUUID(), brief: "", key: `X${i}`, status: "Active" },
    ...row,
  }));
  const own = d.projects.bind(d);
  d.projects = () => [...own(), ...more];
}
/** A synth with something in each column, something that waits, and an agent at work. */
function synth(d: IdeaDesk) {
  d.p = { ...d.p, brief: "\n# A synth that fits in a coat pocket\n\nIt runs on one cell." };
  const play = d.issue("Play a tune", { kind: "Epic", lane: "Now" });
  for (const title of ["Follow a clock", "Save a sound"])
    d.issue(title, { kind: "Epic", lane: "Next" });
  d.issue("Print the case", { kind: "Epic", lane: "Later" });
  const filter = d.issue("Tune the filter", { parent: play });
  d.issue("Draw the panel", { parent: play, stage: "Done" });
  d.claim(filter, -8);
  d.ask(filter, "Metal or plastic?", -7);
  const echo = d.idea("Tape echo", "", { agent: "" });
  d.decide(echo, { outcome: "park" }, -10, "");
  return { play, filter };
}

test("a card has a cover, what is in Now and what waits, and says the rest when pointed at (W21, B134, B235)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  also(d, { title: "Lamp", status: "Paused" });
  await open(page, d);
  await goTo(page, "Projects");
  // Those the owner is at show first, what waits for them on top, and the rest is named above.
  await expect(status(page)).toHaveValue("Active");
  await expect(order(page)).toHaveValue("waits");
  await expect(names(page)).toHaveText(["Synth", "Radio"]);
  await expect(says(page)).toContainText("Not shown: 1 Paused.");
  const own = card(page, "Synth");
  await expect(own.locator(".monogram")).toHaveText("S");
  await expect(own.locator(".project-now")).toHaveText(/^Now:\s*Play a tune\s*1 of 2 done$/);
  await expect(own.locator(".project-counts button")).toHaveText([
    /^1\s*waiting$/,
    /^1\s*working$/,
    /^1\s*open$/,
  ]);
  await expect(button(own, "1 waiting for you")).toBeVisible();
  // What it is for comes over the cover, and nothing moves for it.
  const box = await own.boundingBox();
  await expect(about(page, "Synth")).toHaveCSS("opacity", "0");
  await own.locator(".project-card-face").hover();
  await expect(about(page, "Synth")).toHaveCSS("opacity", "1");
  await expect(about(page, "Synth")).toHaveText(
    "A synth that fits in a coat pocket2 next, 1 later, 1 idea",
  );
  expect(await own.boundingBox()).toEqual(box);
  await says(page).hover();
  await expect(about(page, "Synth")).toHaveCSS("opacity", "0");
  // It is there for the keyboard and a screen reader too.
  await page.keyboard.press("j");
  await expect(button(own, "Synth")).toBeFocused();
  await expect(about(page, "Synth")).toHaveCSS("opacity", "1");
  await expect(button(own, "Synth")).toHaveAccessibleDescription(
    /^A synth that fits in a coat pocket\s*2 next, 1 later, 1 idea$/,
  );
  // One where nothing goes on has no empty bar and no zeros.
  const other = card(page, "Radio");
  await expect(other.locator(".project-now, .project-counts, .epic-bar")).toHaveCount(0);
  await expect(about(page, "Radio")).toHaveText("No description yet.");

  await button(says(page), "Show all").click();
  await expect(names(page)).toHaveText(["Synth", "Lamp", "Radio"]);
  await order(page).selectOption("name");
  await expect(names(page)).toHaveText(["Lamp", "Radio", "Synth"]);
  // With every status on the page, each says its own.
  await expect(card(page, "Lamp").locator("small", { hasText: "Paused" })).toBeVisible();
  await status(page).selectOption("Paused");
  await expect(names(page)).toHaveText(["Lamp"]);
  await expect(says(page)).toContainText("Not shown: 2 Active.");
});

test("a card counts the agents at work there, as the page of agents does (B134)", async ({
  page,
}) => {
  const d = await desk();
  const { filter } = synth(d);
  // Another one that only worked here before.
  const label = d.issue("Print a label");
  d.act({ type: "claim", id: label, worker: { kind: "Agent", name: "Scout" } }, -30, "Scout");
  d.act({ type: "release", id: label }, -20, "Scout");
  await open(page, d);
  await goTo(page, "Projects");
  await button(card(page, "Synth"), "1 working").click();
  await expect(view(page).getByRole("heading", { name: "Agents", level: 1 })).toBeVisible();
  const working = view(page).getByRole("list", { name: /^Working/ });
  await expect(working).toContainText("Builder");
  await expect(working).not.toContainText("Scout");
  // One that can't go on isn't at work, so then there is nothing to count.
  d.ask(filter, "Round or square?", -1, true);
  await hears(page);
  await goTo(page, "Projects");
  await expect(card(page, "Synth").locator(".project-counts button")).toHaveCount(2);
});

test("a card leads to the page of its project, and no way there changes what is chosen (W21, B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await goTo(page, "Projects");
  const heading = (name: string) => view(page).getByRole("heading", { name, level: 1 });
  const back = () => button(view(page), "Back").click();

  // All of the picture and the name lead to its Details.
  await card(page, "Synth")
    .locator(".project-card-face")
    .click({ position: { x: 30, y: 30 } });
  await expect(heading("Synth")).toBeVisible();
  await expect(view(page).getByRole("region", { name: "About this project" })).toBeVisible();
  await only(page, "Synth");
  await back();
  await picked(page);
  await expect(names(page)).toHaveText(["Synth", "Radio"]);
  await expect(button(card(page, "Synth"), "Synth")).toBeFocused();

  // What is in Now leads to its epics, and so does the project's name beside an issue.
  await card(page, "Synth").locator(".project-now").click();
  await expect(heading("Synth")).toBeVisible();
  await expect(button(view(page), "Epics")).toHaveAttribute("aria-pressed", "true");
  await expect(view(page).getByRole("region", { name: "Now", exact: true })).toContainText(
    "Play a tune",
  );
  await only(page, "Synth");
  await back();
  await choose(page, "Radio");
  await goTo(page, "Issues");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  await palette.getByRole("combobox").fill("tune the filter");
  await palette.getByRole("option", { name: /Tune the filter/ }).click();
  await button(issue(page), "Open Synth").click();
  // What is chosen changes nothing on its page, and is there again on the next.
  await expect(heading("Synth")).toBeVisible();
  await only(page, "Synth");
  await expect(view(page)).toContainText("Play a tune");
  await expect(view(page)).not.toContainText("aren't shown");
  await goTo(page, "Projects");
  await expect(names(page)).toHaveText(["Radio"]);
  await picked(page, "Radio");
});

test("a count on a card chooses its project, in sight, until Back or the owner's own choice (W21, B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await goTo(page, "Projects");
  const heading = (name: string) => view(page).getByRole("heading", { name, level: 1 });
  const back = () => button(view(page), "Back").click();
  for (const [count, name] of [
    ["1 waiting for you", "Inbox"],
    ["1 working", "Agents"],
    ["1 open", "Issues"],
  ] as const) {
    await button(card(page, "Synth"), count).click();
    await expect(heading(name)).toBeVisible();
    await picked(page, "Synth");
    await back();
    await picked(page);
    await expect(button(card(page, "Synth"), count)).toBeFocused();
  }
  // Another page from the menu keeps it, since only the owner lifts it.
  await button(card(page, "Synth"), "1 open").click();
  await goTo(page, "Agents");
  await picked(page, "Synth");
  await goTo(page, "Projects");
  await expect(names(page)).toHaveText(["Synth"]);
  await choose(page, "Synth");
  await expect(names(page)).toHaveText(["Synth", "Radio"]);

  // What the owner chooses in between wins over what Back would bring back, also the same again.
  await button(card(page, "Synth"), "1 open").click();
  await choose(page, "Radio");
  await back();
  await expect(names(page)).toHaveText(["Synth", "Radio"]);
  await picked(page, "Synth", "Radio");
  await choose(page, "Synth", "Radio");
  await picked(page);
  await button(card(page, "Synth"), "1 open").click();
  await choose(page, "Synth");
  await choose(page, "Synth");
  await back();
  await expect(names(page)).toHaveText(["Synth"]);
});

test("a count opens Issues with just what it counted, says so, and gives the owner's filters back (B133, B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  d.issue("Order the knobs");
  d.issue("Print a label", { stage: "Done" });
  await open(page, d);
  await goTo(page, "Issues");
  await issuesView(page, "List");
  const filter = (name: string) => view(page).getByRole("combobox", { name, exact: true });
  const find = view(page).getByRole("searchbox");
  const mine = async () => {
    await expect(find).toHaveValue("label");
    await expect(filter("Status").locator("option:checked")).toHaveText("Done");
    await expect(issueRow(page, /./)).toHaveText([/Print a label/]);
  };
  const asked = view(page).locator(".issue-asked");
  await filter("Status").selectOption({ label: "Done" });
  await find.fill("label");
  await mine();

  // From its card.
  await goTo(page, "Projects");
  await button(card(page, "Synth"), "2 open").click();
  await expect(asked).toContainText("Synth, 2 open issues");
  await expect(find).toHaveValue("");
  await expect(issueRow(page, /./)).toHaveCount(2);
  await expect(issueRow(page, "Tune the filter")).toBeVisible();
  await expect(issueRow(page, "Order the knobs")).toBeVisible();
  // One press, and the focus stays in the page.
  await button(asked, "Back to filters").click();
  await mine();
  await expect(asked).toHaveCount(0);
  await expect(issueRow(page, /./).locator("button:focus")).toHaveCount(1);

  // Back does it too, also from a page further on.
  await goTo(page, "Projects");
  await button(card(page, "Synth"), "2 open").click();
  await expect(asked).toContainText("Synth, 2 open issues");
  await button(view(page), "Back").click();
  await goTo(page, "Issues");
  await mine();
  // What they set there themselves is theirs, and stays.
  await goTo(page, "Projects");
  await button(card(page, "Synth"), "2 open").click();
  await find.fill("knobs");
  await expect(asked).toHaveCount(0);
  await button(view(page), "Back").click();
  await goTo(page, "Issues");
  await expect(find).toHaveValue("knobs");

  // The Details lead to the same on the project's own page, which leaves Issues alone.
  await choose(page, "Synth");
  await openProject(page);
  await projectLinks(page).getByRole("link", { name: "Issues (2 open)", exact: true }).click();
  await expect(view(page).getByRole("heading", { name: "Synth", level: 1 })).toBeVisible();
  await expect(issueRow(page, /./)).toHaveCount(2);
  await only(page, "Synth");
  await goTo(page, "Issues");
  await picked(page);
  await expect(find).toHaveValue("knobs");
});

test("Issues comes back in the view it was left in after a count on a card (B133, B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await goTo(page, "Issues");
  const pressed = (name: string) =>
    expect(button(view(page), name)).toHaveAttribute("aria-pressed", "true");
  await issuesView(page, "Board");
  await goTo(page, "Projects");
  await button(card(page, "Synth"), "1 open").click();
  await pressed("List");
  await button(view(page), "Back to board").click();
  await pressed("Board");
  await issuesView(page, "Backlog");
  await goTo(page, "Projects");
  await button(card(page, "Synth"), "1 open").click();
  await pressed("List");
  await button(view(page), "Back").click();
  // The epics of a project is no view of theirs either.
  await card(page, "Synth").locator(".project-now").click();
  await pressed("Epics");
  await goTo(page, "Issues");
  await pressed("Backlog");
});

test("only the chosen projects have a card, and what is left out is said (W21, B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await d.loose("A kite with a camera");
  await open(page, d);
  await goTo(page, "Projects");
  await expect(free(page)).toBeVisible();
  await choose(page, "Radio");
  await expect(names(page)).toHaveText(["Radio"]);
  await expect(projects(page)).toContainText(
    "1 other project and 1 idea without a project aren't shown. 1 thing is waiting for you there.",
  );
  await expect(free(page)).toHaveCount(0);
  await button(projects(page), "Show all projects").click();
  await expect(names(page)).toHaveText(["Synth", "Radio"]);
  await expect(free(page)).toBeVisible();
});

test("ideas without a project stand below, and those of agents when asked for (H36, B134)", async ({
  page,
}) => {
  const d = await desk();
  await d.loose("A kite with a camera");
  await d.loose("A second kite", undefined, "Scout");
  await open(page, d);
  await goTo(page, "Projects");
  await expect(free(page).getByRole("listitem")).toHaveText([/A kite with a camera/]);
  await free(page).getByRole("checkbox").check();
  await expect(free(page).getByRole("listitem")).toHaveCount(2);
  await free(page)
    .getByRole("button", { name: /^A kite with a camera/ })
    .click();
  await expect(issue(page)).toContainText("A kite with a camera");
  await page.keyboard.press("Escape");
  await expect(free(page).getByRole("button", { name: /^A kite/ })).toBeFocused();
});

test("a card is always as it is now, and none moves while the owner is there (W21, B134)", async ({
  page,
}) => {
  const d = await desk();
  const { filter } = synth(d);
  d.other.issue("Order the parts");
  await open(page, d);
  await goTo(page, "Projects");
  await expect(names(page)).toHaveText(["Synth", "Radio"]);
  await button(card(page, "Synth"), "Synth").focus();
  // Two bugs come into the other project, which would go first now.
  for (const title of ["The knob sticks", "It hums"]) d.bug(title, "", { in: d.other });
  await hears(page);
  await expect(card(page, "Radio").locator(".project-counts button").first()).toHaveText(
    /2\s*waiting/,
  );
  await expect(names(page)).toHaveText(["Synth", "Radio"]);
  await expect(button(card(page, "Synth"), "Synth")).toBeFocused();
  await newer(page).click();
  await expect(names(page)).toHaveText(["Radio", "Synth"]);
  await expect(newer(page)).toBeHidden();
  await expect(projects(page).getByRole("heading", { level: 1 })).toBeFocused();
  // What changes only in a card is no reason to ask.
  d.act({ type: "progress", id: filter, note: "Measured it" }, -1, "Builder");
  await hears(page);
  await expect(newer(page)).toBeHidden();
});

test("search, order and labels find projects, and one press clears them (B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  d.p = { ...d.p, priority: "High" };
  also(d, { title: "Lamp", status: "Paused" }, { title: "Lantern" });
  await open(page, d);
  await goTo(page, "Projects");
  const search = projects(page).getByRole("searchbox", { name: "Search projects" });
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await page.keyboard.type("la");
  await expect(names(page)).toHaveText(["Lantern"]);
  await expect(says(page)).toContainText("Not shown: 1 Paused.");
  await search.fill("nothing like it");
  await expect(projects(page)).toContainText("No matching projects.");
  await button(projects(page), "Clear filters").click();
  await expect(search).toBeFocused();
  await expect(names(page)).toHaveText(["Synth", "Lantern", "Radio"]);

  await button(projects(page), "Filter").click();
  await projects(page).getByRole("combobox", { name: "Priority" }).selectOption("High");
  await expect(names(page)).toHaveText(["Synth"]);
  await button(projects(page), "Filter (1)").click();
  await expect(projects(page).getByRole("combobox", { name: "Priority" })).toHaveCount(0);
  // The page is as it was left.
  await button(card(page, "Synth"), "Synth").click();
  await button(view(page), "Back").click();
  await expect(names(page)).toHaveText(["Synth"]);
});

test("the keyboard goes from card to card, and into one and back (W21, B134)", async ({ page }) => {
  const d = await desk();
  synth(d);
  also(d, { title: "Lamp" }, { title: "Organ" }, { title: "Viola" }, { title: "Zither" });
  await open(page, d);
  await goTo(page, "Projects");
  await order(page).selectOption("name");
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  const on = (name: string) => expect(button(card(page, name), name)).toBeFocused();
  await page.keyboard.press("j");
  await on("Lamp");
  await page.keyboard.press("j");
  await on("Organ");
  await page.keyboard.press("k");
  await on("Lamp");
  await page.keyboard.press("k");
  await on("Lamp");
  // Arrows go where a card is on the screen. At this width four stand side by side.
  await page.keyboard.press("ArrowRight");
  await on("Organ");
  await page.keyboard.press("ArrowDown");
  await on("Zither");
  await page.keyboard.press("ArrowLeft");
  await on("Viola");
  await page.keyboard.press("ArrowUp");
  await on("Lamp");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await on("Radio");
  await page.keyboard.press("Enter");
  await expect(view(page).getByRole("heading", { name: "Radio", level: 1 })).toBeVisible();
  await page.keyboard.press("Escape");
  await on("Radio");
  await page.keyboard.press("Tab");
  await on("Synth");
  await page.keyboard.press("Tab");
  await expect(card(page, "Synth").locator(".project-now")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(button(view(page), "Epics")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(card(page, "Synth").locator(".project-now")).toBeFocused();
  // In the search field a letter is a letter.
  await page.keyboard.press("/");
  await page.keyboard.type("j");
  await expect(projects(page).getByRole("searchbox")).toHaveValue("j");
});

for (const [width, height, columns] of [
  [1440, 900, 4],
  [1024, 768, 3],
  [360, 740, 1],
] as const)
  test(`Projects and Details fit in ${width}x${height} (W21, B134)`, async ({ page }) => {
    const d = await desk();
    synth(d);
    d.p = { ...d.p, brief: `${"longword".repeat(40)}\n\n${"More. ".repeat(80)}` };
    also(
      d,
      { title: `A project with quite a long name, ${"which goes on ".repeat(8)}` },
      { title: "Organ" },
      { title: "Lamp" },
    );
    await d.loose(`An idea ${"with many words ".repeat(9)}`);
    await open(page, d, { width, height });
    await goTo(page, "Projects");
    const at = await projects(page)
      .locator(".project-card")
      .evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().left)));
    expect(new Set(at).size).toBe(columns);
    expect(await sideways(page)).toBe(0);
    await button(projects(page), "Filter").click();
    expect(await sideways(page)).toBe(0);
    await button(projects(page), "More for projects").click();
    const popup = projects(page).locator(".popup");
    await expect(popup).toBeVisible();
    const box = await popup.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
    await page.keyboard.press("Escape");
    await openProject(page);
    expect(await sideways(page)).toBe(0);
    for (const part of ["Requirements", "Work sessions", "Folders and repositories"] as const)
      await openPart(page, part);
    expect(await sideways(page)).toBe(0);
  });

test("an empty Hub says how to start, and nothing there needs a project (B134)", async ({
  page,
}) => {
  const d = await desk();
  d.projects = () => [];
  await open(page, d);
  await goTo(page, "Projects");
  await expect(projects(page).getByRole("heading", { level: 2 })).toHaveText("No projects yet");
  await expect(projects(page)).toContainText("Start one with just a name");
  await expect(status(page)).toHaveCount(0);
  await expect(projects(page).getByRole("searchbox")).toHaveCount(0);
  await button(projects(page), "More for projects").click();
  await expect(button(projects(page), "Bulk edit…")).toHaveCount(0);
  await expect(button(projects(page), "Import projects…")).toBeVisible();
  await page.keyboard.press("Escape");
  await button(projects(page), "New project").click();
  await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
});

test("a new project shows, whatever was looked for before (B134)", async ({ page }) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await page.evaluate(() => {
    const { portfolio } = window as unknown as { portfolio: Record<string, unknown> };
    const list = portfolio.list as () => Promise<{ projects: object[] }>;
    const made: object[] = [];
    portfolio.list = async () => {
      const had = await list();
      return { ...had, projects: [...had.projects, ...made] };
    };
    portfolio.save = async ({ fields }: { fields: object }) => {
      const project = { ...fields, id: "kite", key: "WK", revision: 1, history: [], locations: [] };
      made.push(project);
      return { ok: true, project };
    };
  });
  await goTo(page, "Projects");
  await projects(page).getByRole("searchbox").fill("synth");
  await expect(names(page)).toHaveText(["Synth"]);
  await button(projects(page), "New project").click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Title").fill("Weather kite");
  await form.getByRole("button", { name: /^(Create|Save)/ }).click();
  await expect(card(page, "Weather kite")).toBeVisible();
  await expect(projects(page).getByRole("searchbox")).toHaveValue("");
});

test("one change goes to several projects, each saved on its own (B33, B134)", async ({ page }) => {
  const d = await desk();
  synth(d);
  also(d, { title: "Lamp" }, { title: "Organ" });
  await open(page, d);
  await page.evaluate(() => {
    const { portfolio } = window as unknown as { portfolio: Record<string, unknown> };
    const list = portfolio.list as () => Promise<{ projects: { id: string; title: string }[] }>;
    const saved = new Map<string, object>();
    portfolio.list = async () => {
      const had = await list();
      return { ...had, projects: had.projects.map((p) => saved.get(p.id) ?? p) };
    };
    portfolio.save = async ({ id, fields }: { id: string; fields: object }) => {
      const had = (await list()).projects.find((p) => p.id === id) as { revision?: number };
      if ("title" in fields && fields.title === "Organ") return { ok: false, reason: "conflict" };
      const project = { ...had, ...fields, revision: (had.revision ?? 0) + 1 };
      saved.set(id, project);
      return { ok: true, project };
    };
  });
  await goTo(page, "Projects");
  await button(projects(page), "More for projects").click();
  await button(projects(page), "Bulk edit…").click();
  const form = projects(page).getByRole("region", { name: "Bulk edit" });
  await expect(form.getByRole("combobox", { name: "What to change" })).toBeFocused();
  await expect(form).toContainText("Select projects");
  await expect(form.getByRole("button", { name: /^Update/ })).toBeDisabled();
  for (const name of ["Lamp", "Organ", "Radio"])
    await card(page, name)
      .getByRole("checkbox", { name: `Select ${name}` })
      .check();
  // One that a filter hides stays ticked, and the form says so.
  await projects(page).getByRole("searchbox").fill("lamp");
  await expect(form).toContainText("3 projects selected, 2 of them not shown here");
  await projects(page).getByRole("searchbox").fill("");
  await form.getByRole("combobox", { name: "New value" }).selectOption("Paused");
  await button(form, "Update 3 projects").click();
  await expect(form.getByRole("status")).toHaveText(
    "Saved 2 of 3. Someone changed 1 in the meantime.",
  );
  await expect(form.getByRole("list", { name: "Not saved" })).toHaveText(
    "Organ: someone else changed it. Try again.",
  );
  // What the owner changed themselves shows at once.
  await expect(names(page)).toHaveText(["Synth", "Organ"]);
  await button(form, "Done").click();
  await expect(form).toHaveCount(0);
  await expect(button(projects(page), "More for projects")).toBeFocused();
  await expect(projects(page).getByRole("checkbox")).toHaveCount(0);
});

test("a folder that Hub can't find is said on the card, and nothing below it moves (B31, B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  const folder = crypto.randomUUID();
  const at = { platform: "win32", fileId: "1", device: "C", rootDevice: "C" } as const;
  d.p = { ...d.p, locations: [{ ...at, id: folder, path: "C:\\Studio", kind: "folder" }] };
  let answer: (value: object) => void = () => {};
  const answered = new Promise((done) => {
    answer = done;
  });
  await page.exposeFunction("hubFolders", () => answered);
  await open(page, d);
  await page.evaluate(() => {
    const hub = window as unknown as {
      portfolio: Record<string, unknown>;
      hubFolders: () => unknown;
    };
    hub.portfolio.checkLocations = () => hub.hubFolders();
  });
  await goTo(page, "Projects");
  const below = card(page, "Synth").locator(".project-now");
  const top = () => below.evaluate((one) => one.getBoundingClientRect().top);
  await expect(below).toBeVisible();
  const before = await top();
  answer({ [folder]: "missing" });
  const gone = button(card(page, "Synth"), "Hub can't find its folder.");
  await expect(gone).toBeVisible();
  expect(await top()).toBe(before);
  // What the project is for stands below it, and nothing sticks out of the card.
  await card(page, "Synth").locator(".project-card-face").hover();
  const end = async (part: Locator) => {
    const box = await part.boundingBox();
    return { right: (box?.x ?? 0) + (box?.width ?? 0), bottom: (box?.y ?? 0) + (box?.height ?? 0) };
  };
  const goal = await about(page, "Synth").locator("p").boundingBox();
  expect(goal?.y).toBeGreaterThanOrEqual((await end(gone)).bottom);
  expect((await end(below)).right).toBeLessThan((await end(card(page, "Synth"))).right);
  await gone.click();
  await expect(view(page)).toHaveAccessibleName("Synth");
});

test("Details has what is known of a project and isn't work, folded, and Back leads to its card (B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  d.p = {
    ...d.p,
    ...{ nextAction: "Order the knobs", resumeConditions: "The parts are here" },
    ...{ revisitDate: "2027-01-15", priority: "High", tags: ["Studio"] },
  };
  await open(page, d);
  await openProject(page);
  const about = view(page).getByRole("region", { name: "About this project" });
  for (const words of ["It runs on one cell.", "Order the knobs", "The parts are here"])
    await expect(about).toContainText(words);
  for (const words of ["January 15, 2027", "High", "Studio"])
    await expect(about).toContainText(words);
  await expect(view(page).locator(".project-details details[open]")).toHaveCount(0);
  await expect(view(page).locator(".project-details .folds details > summary")).toHaveText([
    /^Requirements \(none yet\)/,
    /^Work sessions \(none yet\)/,
    /^Folders and repositories \(none yet\)/,
    "Git and GitHub",
    "Program shortcuts",
    "Design a cover",
    "For agents",
  ]);
  await projectLink(page, "History");
  await expect(view(page)).toContainText("Tune the filter");
  await projectLink(page, "Details");
  await expect(about).toBeVisible();
  await projectLink(page, "Epics");
  await expect(view(page).getByRole("region", { name: "Now", exact: true })).toContainText(
    "Play a tune",
  );
  await only(page, "Synth");
  await button(view(page), "Back").click();
  await expect(about).toBeVisible();
  await button(view(page), "Back").click();
  await expect(button(card(page, "Synth"), "Synth")).toBeFocused();
});

test("the links on a project's page look like the views of Issues (W21, B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  const look = (one: Locator) =>
    one.evaluate((at) => {
      const { backgroundColor, borderRadius, boxShadow, color, fontSize, fontWeight, height } =
        getComputedStyle(at);
      return [backgroundColor, borderRadius, boxShadow, color, fontSize, fontWeight, height];
    });
  await goTo(page, "Issues");
  const views = view(page).getByRole("navigation", { name: "Views of issues" });
  const chosen = await look(views.locator("[aria-pressed=true]"));
  const other = await look(views.locator("[aria-pressed=false]").first());
  expect(chosen).not.toEqual(other);
  await openProject(page);
  for (const name of ["Details", "History"] as const) {
    await projectLink(page, name);
    const current = projectLinks(page).locator("[aria-current=page]");
    await expect(current).toHaveText(name);
    expect(await look(current)).toEqual(chosen);
    expect(await look(projectLinks(page).getByRole("link", { name: "Messages" }))).toEqual(other);
  }
});

test("For agents says what it's for, and copies the rules (H01, B134)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const d = await desk();
  synth(d);
  await open(page, d);
  await openProject(page);
  const fold = await openPart(page, "For agents");
  const what =
    "Every agent you connect gets Hub's guide for working on issues. Copy it here for any other agent.";
  await expect(fold.locator("p")).toHaveText([what]);
  await expect(fold).not.toContainText("Claim an issue before you change anything");
  await button(fold, "Copy the guide").click();
  await expect(fold.getByRole("status")).toHaveText("Copied");
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/^This is about the project with the key SY in Project Hub\./);
  for (const rule of issueStandard.split("\n")) expect(text).toContain(rule);

  // Without the clipboard they stand there to select.
  await page.evaluate(() => {
    document.execCommand = () => false;
  });
  await button(fold, "Copy the guide").click();
  await expect(fold.getByRole("status")).toHaveText(
    "Couldn't copy. Select the text below instead.",
  );
  await expect(fold.locator("code")).toContainText("Claim an issue before you change anything");
  await button(fold, "Agent access").click();
  await expect(page.getByRole("heading", { name: "Agent access", exact: true })).toBeVisible();
});

test("what the owner writes in Details stays while an agent writes to the project (B134)", async ({
  page,
}) => {
  const d = await desk();
  const { filter } = synth(d);
  await open(page, d);
  await openProject(page);
  const wants = await openPart(page, "Requirements");
  await button(wants, "Add requirement").click();
  const title = wants.getByRole("textbox", { name: "Title" });
  await title.fill("Stay in tune");
  const git = await openPart(page, "Git and GitHub");
  await git.getByLabel("Public GitHub repository").fill("made/up");
  d.act({ type: "progress", id: filter, note: "Measured it" }, -1, "Builder");
  await hears(page);
  await expect(git.getByLabel("Public GitHub repository")).toHaveValue("made/up");
  await expect(title).toHaveValue("Stay in tune");
  // Once no form is open there, the page follows again.
  await git.locator("summary").first().click();
  await hears(page);
  await expect(title).toHaveValue("Stay in tune");
  await projectLink(page, "History");
  await expect(view(page)).toContainText("Change history (12)");
});

test("at least eight cards are whole at 1280 by 740, and what sorts them stands in the open (B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  const more = Array.from({ length: 50 }, (_, i) => ({
    ...{ ...d.p, id: crypto.randomUUID(), key: `X${i}`, title: `Project ${i + 10}` },
    brief: "Find out which plants need water, and say so once a day, without an account anywhere.",
  }));
  const own = d.projects.bind(d);
  d.projects = () => [...own(), ...more, { ...d.other.p, id: "old", key: "OL", status: "Paused" }];
  await open(page, d, { width: 1280, height: 740 });
  await goTo(page, "Projects");
  await expect(names(page)).toHaveCount(48);
  const whole = await projects(page)
    .locator(".project-card")
    .evaluateAll(
      (all) => all.filter((c) => c.getBoundingClientRect().bottom <= innerHeight).length,
    );
  expect(whole).toBeGreaterThanOrEqual(8);
  await expect(order(page)).toBeInViewport();
  await expect(order(page).locator("option:checked")).toHaveText("Waiting for you first");
  await expect(says(page)).toContainText("Not shown: 1 Paused.");
  await expect(says(page)).toBeInViewport();
  // The rest comes when asked for, and the focus is on the first new one.
  await button(projects(page), "Show 4 more").click();
  await expect(names(page)).toHaveCount(52);
  await expect(names(page).nth(48).getByRole("button")).toBeFocused();
});

test("a line says when folders are missing, and shows only those projects (B31, B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  const at = { platform: "win32", fileId: "1", device: "C", rootDevice: "C" } as const;
  const folder = () => [
    { ...at, id: crypto.randomUUID(), path: "C:\\Studio", kind: "folder" as const },
  ];
  also(d, { title: "Lamp" }, { title: "Organ" }, { title: "Zither" });
  const own = d.projects();
  const [lamp, organ, zither] = own.slice(2).map((p) => ({ ...p, locations: folder() }));
  const gone = new Set<string | undefined>([lamp, organ].map((p) => p?.locations[0]?.id));
  d.projects = () => [d.p, d.other.p, ...([lamp, organ, zither] as (typeof d.p)[])];
  let checked = 0;
  await page.exposeFunction("hubFolders", (id: string) => {
    checked++;
    const p = d.projects().find((one) => one.id === id);
    return Object.fromEntries(
      (p?.locations ?? []).map((l) => [l.id, gone.has(l.id) ? "missing" : "available"]),
    );
  });
  await open(page, d);
  await page.evaluate(() => {
    const hub = window as unknown as {
      portfolio: Record<string, unknown>;
      hubFolders: (id: string) => unknown;
    };
    hub.portfolio.checkLocations = (id: string) => hub.hubFolders(id);
  });
  await goTo(page, "Projects");
  await expect(says(page)).toContainText("2 projects have a folder that Hub can't find.");
  await button(says(page), "Show only those").click();
  await expect(names(page)).toHaveText(["Lamp", "Organ"]);
  await expect(card(page, "Lamp")).toContainText("Hub can't find its folder.");
  await button(says(page), "Show all projects, not just those with a missing folder").click();
  await expect(names(page)).toHaveCount(5);
  // Once they are found, the line goes, and so does what it showed.
  await button(says(page), "Show only those").click();
  gone.clear();
  const before = checked;
  await page.mouse.move(2, 2);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.clock.runFor(61_000);
  await expect.poll(() => checked).toBeGreaterThan(before);
  await expect(names(page)).toHaveCount(5);
  await expect(says(page)).not.toContainText("Hub can't find");
});

test("the change chosen for several projects stays with the ticks (B33, B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await goTo(page, "Projects");
  await button(projects(page), "More for projects").click();
  await button(projects(page), "Bulk edit…").click();
  const form = projects(page).getByRole("region", { name: "Bulk edit" });
  const what = form.getByRole("combobox", { name: "What to change" });
  const value = form.getByRole("combobox", { name: "New value" });
  await card(page, "Synth").getByRole("checkbox").check();
  await what.selectOption("priority");
  await value.selectOption("High");
  await goTo(page, "Agents");
  await goTo(page, "Projects");
  await expect(card(page, "Synth").getByRole("checkbox")).toBeChecked();
  await expect(what).toHaveValue("priority");
  await expect(value).toHaveValue("High");
  await button(form, "Update 1 project").click();
  await expect.poll(() => d.p.priority).toBe("High");
});

test("a new project shows beside those that are chosen, and the choice stays (B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  const made: (typeof d.p)[] = [];
  const own = d.projects.bind(d);
  d.projects = () => [...own(), ...made];
  d.save = ({ fields }: { fields: object }) => {
    const project = { ...d.other.p, ...fields, id: "kite", key: "WK" } as typeof d.p;
    made.push(project);
    return { ok: true, project };
  };
  await open(page, d);
  await goTo(page, "Projects");
  await choose(page, "Radio");
  await button(projects(page), "New project").click();
  const form = page.getByRole("dialog", { name: "New project" });
  await form.getByLabel("Title").fill("Weather kite");
  await button(form, "Create project").click();
  await expect(names(page)).toHaveText(["Radio", "Weather kite"]);
  await picked(page, "Radio");
  await choose(page, "Synth");
  await expect(names(page)).toHaveText(["Synth", "Radio"]);
});

/** The groups on the page, each with the projects in it. */
const groups = (page: Page) =>
  projects(page)
    .locator(".project-shelf section")
    .evaluateAll((all) =>
      all.map((one) => [
        one.querySelector("h2")?.textContent?.trim(),
        [...one.querySelectorAll("h3")].map((title) => title.textContent),
      ]),
    );

test("by status the cards stand in named groups, which stay as they are while the owner is there (B235)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  also(d, { title: "Lamp", status: "Paused" }, { title: "Organ", status: "Planned" });
  await open(page, d);
  await goTo(page, "Projects");
  await expect(names(page)).toHaveText(["Synth", "Radio"]);
  await order(page).selectOption("By status");
  // All of them show, so nothing says that some are left out.
  await expect(status(page)).toHaveValue("All");
  const was = [
    ["Active 2", ["Synth", "Radio"]],
    ["Planned 1", ["Organ"]],
    ["Paused 1", ["Lamp"]],
  ];
  expect(await groups(page)).toEqual(was);
  await expect(says(page)).not.toContainText("Not shown");
  await expect(projects(page).getByRole("list", { name: "Planned 1" })).toContainText("Organ");
  // The heading says it, so the cards don't.
  await expect(card(page, "Synth").locator(".project-card-line small")).toHaveCount(0);

  // Someone else pauses one while the owner is there: it says so, and moves when they ask.
  await button(card(page, "Synth"), "Synth").focus();
  d.other.p = { ...d.other.p, status: "Paused", revision: d.other.p.revision + 1 };
  await hears(page);
  await expect(card(page, "Radio").locator(".project-card-line small")).toHaveText("Paused");
  expect(await groups(page)).toEqual(was);
  await newer(page).click();
  await expect
    .poll(() => groups(page))
    .toEqual([
      ["Active 1", ["Synth"]],
      ["Planned 1", ["Organ"]],
      ["Paused 2", ["Lamp", "Radio"]],
    ]);

  // One status alone, and back to another order, which starts with those they are at.
  await status(page).selectOption("Paused");
  expect(await groups(page)).toEqual([["Paused 2", ["Lamp", "Radio"]]]);
  await order(page).selectOption("By name");
  await expect(names(page)).toHaveText(["Lamp", "Radio"]);
  await expect(projects(page).locator(".project-shelf section")).toHaveCount(0);
});

test("the owner puts the cards in their own order, which this computer remembers (B235)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  also(d, { title: "Lamp" }, { title: "Organ" }, { title: "Zither", status: "Paused" });
  await open(page, d);
  await goTo(page, "Projects");
  const sorted = ["Synth", "Lamp", "Organ", "Radio"];
  await expect(names(page)).toHaveText(sorted);
  await expect(card(page, "Synth")).not.toHaveAttribute("draggable");
  await expect(button(card(page, "Synth"), "Move Synth later")).toHaveCount(0);
  // It starts the way the cards are.
  await order(page).selectOption("My own order");
  await expect(names(page)).toHaveText(sorted);

  // By hand: the half of a card it is dropped on says on which side it lands.
  const drop = async (what: string, on: string, x: number) => {
    const target = card(page, on);
    const box = await target.boundingBox();
    if (!box) throw Error("No card");
    await card(page, what).dragTo(target, {
      targetPosition: { x: box.width * x, y: box.height / 2 },
    });
  };
  await drop("Radio", "Lamp", 0.2);
  await expect(names(page)).toHaveText(["Synth", "Radio", "Lamp", "Organ"]);
  await drop("Synth", "Organ", 0.8);
  await expect(names(page)).toHaveText(["Radio", "Lamp", "Organ", "Synth"]);
  await expect(projects(page).locator("[data-held],[data-over]")).toHaveCount(0);

  // With the keyboard: the focus goes along, and a line says where the card is.
  const later = button(card(page, "Radio"), "Move Radio later");
  await button(card(page, "Radio"), "Radio").focus();
  await expect(button(card(page, "Radio"), "Move Radio earlier")).toBeDisabled();
  await page.keyboard.press("Tab");
  await expect(later).toBeFocused();
  await expect(later).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(names(page)).toHaveText(["Lamp", "Radio", "Organ", "Synth"]);
  await expect(later).toBeFocused();
  await expect(projects(page).locator(".project-shelf [role=status]")).toHaveText(
    "“Radio” is now number 2 of 4.",
  );
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(names(page)).toHaveText(["Lamp", "Organ", "Synth", "Radio"]);
  // At the end only the way back is left, so the focus is there.
  await expect(button(card(page, "Radio"), "Move Radio earlier")).toBeFocused();

  // Another order leaves it as it is, and so does a filter. One that is hidden keeps its place.
  await order(page).selectOption("By name");
  await expect(names(page)).toHaveText(["Lamp", "Organ", "Radio", "Synth"]);
  await order(page).selectOption("My own order");
  await expect(names(page)).toHaveText(["Lamp", "Organ", "Synth", "Radio"]);
  await choose(page, "Organ", "Radio");
  await expect(names(page)).toHaveText(["Organ", "Radio"]);
  await button(card(page, "Radio"), "Radio").focus();
  await button(card(page, "Radio"), "Move Radio earlier").click();
  await choose(page, "Organ", "Radio");
  await expect(names(page)).toHaveText(["Lamp", "Radio", "Organ", "Synth"]);

  // While several are changed, a press only selects.
  await button(projects(page), "More for projects").click();
  await button(projects(page), "Bulk edit…").click();
  await expect(card(page, "Synth")).not.toHaveAttribute("draggable");

  // Hub opens with it the next time, and a new project comes last.
  also(d, { title: "Aerial" });
  await page.reload();
  await goTo(page, "Projects");
  await expect(order(page)).toHaveValue("own");
  await expect(names(page)).toHaveText(["Lamp", "Radio", "Organ", "Synth", "Aerial"]);
});

test("a broken memory of the order leaves the page as it starts (B235)", async ({ page }) => {
  const d = await desk();
  synth(d);
  await page.addInitScript(() =>
    localStorage.setItem("hub.projects.v1", JSON.stringify({ order: "constructor", own: [1] })),
  );
  await open(page, d);
  await goTo(page, "Projects");
  await expect(order(page)).toHaveValue("waits");
  await expect(names(page)).toHaveText(["Synth", "Radio"]);
});

test("the buttons that move a card are in sight where nothing can hover (B235)", async ({
  browser,
}) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const d = await desk();
  synth(d);
  await open(page, d, { width: 390, height: 800 });
  await goTo(page, "Projects");
  await order(page).selectOption("My own order");
  const later = button(card(page, "Synth"), "Move Synth later");
  await expect(later).toBeVisible();
  await expect(card(page, "Synth").locator(".project-card-moves")).toHaveCSS("opacity", "1");
  await later.tap();
  await expect(names(page)).toHaveText(["Radio", "Synth"]);
  await context.close();
});
