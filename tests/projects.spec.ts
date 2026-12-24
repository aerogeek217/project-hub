import { expect, type Locator, type Page, test } from "@playwright/test";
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
  projectCard,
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
const names = (page: Page) => projects(page).locator(".project-card h2");
const status = (page: Page) => projects(page).getByRole("combobox", { name: "Status" });
const newer = (page: Page) => button(projects(page), "Show new changes");
const free = (page: Page) =>
  projects(page).getByRole("region", { name: "Ideas without a project", exact: true });
const chosen = (page: Page) => topBar(page).locator(".choice");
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
  d.ask(filter, "Metal or plastic?", -7, true);
  const echo = d.idea("Tape echo", "", { agent: "" });
  d.decide(echo, { outcome: "park" }, -10, "");
  return { play, filter };
}

test("a card says what a project is for, what is in Now and what comes after, and what waits (W21, B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  also(d, { title: "Lamp", status: "Paused" });
  await open(page, d);
  await goTo(page, "Projects");
  // Those the owner is at show first, and the rest is named.
  await expect(status(page)).toHaveValue("Active");
  await expect(names(page)).toHaveText(["Radio", "Synth"]);
  await expect(projects(page)).toContainText("Not shown: 1 Paused.");
  const own = card(page, "Synth");
  await expect(own.locator("p")).toHaveText("A synth that fits in a coat pocket");
  await expect(own.locator(".project-now")).toContainText(
    /Now:\s*Play a tune\s*1 of 2 done\s*2 next, 1 later, 1 idea/,
  );
  await expect(own.locator(".project-counts button")).toHaveText([
    /1\s*waiting for you/,
    /1\s*agent$/,
    /1\s*open/,
  ]);
  const other = card(page, "Radio");
  await expect(other).toContainText("Nothing here yet about where it stands.");
  await expect(other.locator(".project-now")).toContainText("Nothing planned for now");
  await expect(other.locator(".project-counts button")).toHaveText([
    /0\s*waiting for you/,
    /0\s*agents/,
    /0\s*open/,
  ]);

  await button(projects(page), "Show all of them").click();
  await expect(names(page)).toHaveText(["Lamp", "Radio", "Synth"]);
  // With every status on the page, each says its own.
  await expect(card(page, "Lamp").locator("small", { hasText: "Paused" })).toBeVisible();
  await status(page).selectOption("Paused");
  await expect(names(page)).toHaveText(["Lamp"]);
  await expect(projects(page)).toContainText("Not shown: 2 Active.");
});

test("a card leads to one project alone, and Back brings back what was chosen (W21, B134)", async ({
  page,
}) => {
  const d = await desk();
  synth(d);
  await open(page, d);
  await goTo(page, "Projects");
  const heading = (name: string) => view(page).getByRole("heading", { name, level: 1 });
  const back = () => button(view(page), "Back").click();

  await button(card(page, "Synth"), "Synth").click();
  await expect(heading("Issues")).toBeVisible();
  await expect(button(view(page), "Big picture")).toHaveAttribute("aria-pressed", "true");
  await expect(view(page)).toContainText("The goal: A synth that fits in a coat pocket");
  await expect(chosen(page)).toContainText("Synth");
  await back();
  await expect(names(page)).toHaveText(["Radio", "Synth"]);
  await expect(chosen(page)).toContainText("All projects");
  await expect(button(card(page, "Synth"), "Synth")).toBeFocused();

  // What is in Now leads there too, and each count to its page.
  await card(page, "Synth").locator(".project-now").click();
  await expect(button(view(page), "Big picture")).toHaveAttribute("aria-pressed", "true");
  await back();
  await button(card(page, "Synth"), "1 waiting for you").click();
  await expect(heading("Inbox")).toBeVisible();
  await expect(chosen(page)).toContainText("Synth");
  await back();
  await button(card(page, "Synth"), "1 agent").click();
  await expect(heading("Agents")).toBeVisible();
  await back();
  await button(card(page, "Synth"), "1 open").click();
  await expect(button(view(page), "List")).toHaveAttribute("aria-pressed", "true");
  // What the owner chooses there themselves stays.
  await choose(page, "Radio");
  await back();
  await expect(names(page)).toHaveText(["Radio", "Synth"]);
  await expect(chosen(page)).toContainText("Projects");
});

test("the count of open issues leads to just as many, whatever was filtered in Issues before (B133, B134)", async ({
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
  await filter("Status").selectOption({ label: "Done" });
  await find.fill("label");
  await expect(issueRow(page, /./)).toHaveText([/Print a label/]);

  // From its card.
  await projectCard(page, "Synth");
  await button(card(page, "Synth"), "2 open").click();
  await expect(find).toHaveValue("");
  await expect(issueRow(page, /./)).toHaveCount(2);
  await expect(issueRow(page, "Tune the filter")).toBeVisible();
  await expect(issueRow(page, "Order the knobs")).toBeVisible();

  // And from its Details.
  await filter("Status").selectOption({ label: "Done" });
  await openProject(page);
  await projectLinks(page).getByRole("link", { name: "Issues (2 open)", exact: true }).click();
  await expect(issueRow(page, /./)).toHaveCount(2);
  await expect(chosen(page)).toContainText("Synth");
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
    "1 other project and 1 idea without a project aren't shown. 1 thing there is waiting for you.",
  );
  await expect(free(page)).toHaveCount(0);
  await button(projects(page), "Show all projects").click();
  await expect(names(page)).toHaveText(["Radio", "Synth"]);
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
  await open(page, d);
  await goTo(page, "Projects");
  await button(projects(page), "Sort and filter").click();
  await projects(page).getByRole("combobox", { name: "Order" }).selectOption("waits");
  await expect(names(page)).toHaveText(["Synth", "Radio"]);
  await button(card(page, "Synth"), "Synth").focus();
  // Two bugs come into the other project, which would go first now.
  for (const title of ["The knob sticks", "It hums"]) d.bug(title, "", { in: d.other });
  await hears(page);
  await expect(card(page, "Radio").locator(".project-counts button").first()).toHaveText(
    /2\s*waiting for you/,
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
  await expect(projects(page)).toContainText("Not shown: 1 Paused.");
  await search.fill("nothing like it");
  await expect(projects(page)).toContainText("No project matches what you're looking for.");
  await button(projects(page), "Clear the search and filters").click();
  await expect(search).toBeFocused();
  await expect(names(page)).toHaveText(["Lantern", "Radio", "Synth"]);

  await button(projects(page), "Sort and filter").click();
  await projects(page).getByRole("combobox", { name: "Priority" }).selectOption("High");
  await expect(names(page)).toHaveText(["Synth"]);
  await button(projects(page), "Sort and filter (1)").click();
  await expect(projects(page).getByRole("combobox", { name: "Priority" })).toHaveCount(0);
  // The page is as it was left.
  await button(card(page, "Synth"), "Details of Synth").click();
  await button(view(page), "Back").click();
  await expect(names(page)).toHaveText(["Synth"]);
});

test("the keyboard goes from card to card, and into one and back (W21, B134)", async ({ page }) => {
  const d = await desk();
  synth(d);
  also(d, { title: "Lamp" }, { title: "Organ" }, { title: "Zither" });
  await open(page, d);
  await goTo(page, "Projects");
  const on = (name: string) => expect(button(card(page, name), name)).toBeFocused();
  await page.keyboard.press("j");
  await on("Lamp");
  await page.keyboard.press("j");
  await on("Organ");
  await page.keyboard.press("k");
  await on("Lamp");
  await page.keyboard.press("k");
  await on("Lamp");
  // Arrows go where a card is on the screen. At this width two stand side by side.
  await page.keyboard.press("ArrowRight");
  await on("Organ");
  await page.keyboard.press("ArrowDown");
  await on("Synth");
  await page.keyboard.press("ArrowLeft");
  await on("Radio");
  await page.keyboard.press("Enter");
  await expect(view(page).getByRole("heading", { name: "Issues", level: 1 })).toBeVisible();
  await page.keyboard.press("Escape");
  await on("Radio");
  await page.keyboard.press("Tab");
  await expect(button(card(page, "Radio"), "Details of Radio")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(view(page)).toHaveAccessibleName("Radio");
  await page.keyboard.press("Escape");
  await expect(button(card(page, "Radio"), "Details of Radio")).toBeFocused();
  // In the search field a letter is a letter.
  await page.keyboard.press("/");
  await page.keyboard.type("j");
  await expect(projects(page).getByRole("searchbox")).toHaveValue("j");
});

for (const [width, height, columns] of [
  [1440, 900, 3],
  [1024, 768, 2],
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
    await button(projects(page), "Sort and filter").click();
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
  await expect(button(projects(page), "Change several projects")).toHaveCount(0);
  await expect(button(projects(page), "Find projects on this computer")).toBeVisible();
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
  await button(projects(page), "Change several projects").click();
  const form = projects(page).getByRole("region", { name: "Change several projects" });
  await expect(form.getByRole("combobox", { name: "What to change" })).toBeFocused();
  await expect(form).toContainText("Tick some projects");
  await expect(form.getByRole("button", { name: /^Change/ })).toBeDisabled();
  for (const name of ["Lamp", "Organ", "Radio"])
    await card(page, name)
      .getByRole("checkbox", { name: `Change ${name}` })
      .check();
  // One that a filter hides stays ticked, and the form says so.
  await projects(page).getByRole("searchbox").fill("lamp");
  await expect(form).toContainText("3 projects ticked, 2 of them not shown here");
  await projects(page).getByRole("searchbox").fill("");
  await form.getByRole("combobox", { name: "New value" }).selectOption("Paused");
  await button(form, "Change 3 projects").click();
  await expect(form.getByRole("status")).toHaveText(
    "Saved 2 of 3. Somebody changed 1 in the meantime.",
  );
  await expect(form.getByRole("list", { name: "Not saved" })).toHaveText(
    "Organ: somebody else changed it. Try again.",
  );
  // What the owner changed themselves shows at once.
  await expect(names(page)).toHaveText(["Organ", "Synth"]);
  await button(form, "Done").click();
  await expect(form).toHaveCount(0);
  await expect(button(projects(page), "More for projects")).toBeFocused();
  await expect(projects(page).getByRole("checkbox")).toHaveCount(0);
});

test("a folder that can't be reached is said on the card, and nothing below it moves (B31, B134)", async ({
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
  const gone = button(card(page, "Synth"), "Its folder can't be reached.");
  await expect(gone).toBeVisible();
  expect(await top()).toBe(before);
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
    /^Draft where the project stands/,
    "For agents",
  ]);
  await projectLink(page, "History");
  await expect(view(page)).toContainText("Tune the filter");
  await projectLink(page, "Details");
  await expect(about).toBeVisible();
  await projectLink(page, "Big picture");
  await expect(view(page)).toContainText("The goal: A synth that fits in a coat pocket");
  await expect(chosen(page)).toContainText("Synth");
  await button(view(page), "Back").click();
  await expect(view(page)).toHaveAccessibleName("Synth");
  // It was chosen for that page alone.
  await expect(chosen(page)).toContainText("All projects");
  await button(view(page), "Back").click();
  await expect(button(card(page, "Synth"), "Details of Synth")).toBeFocused();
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
