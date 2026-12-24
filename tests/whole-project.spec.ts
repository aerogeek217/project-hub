import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import { openHub } from "./fixtures/hub-page";
import { leave, sideways } from "./fixtures/idea-page";
import {
  choose,
  entry,
  goTo,
  issue,
  issueRow,
  openProject,
  projectCard,
  projects,
  ready,
  topBar,
  view,
} from "./fixtures/nav";

/* Starting a project from a folder, and taking one out of Hub and back (B145, W27). The browser demo
   has folders of its own. The others ask a stubbed desktop with the store's rules. */
const sizes = [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
];
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/${name}-${page.viewportSize()?.width}.png` });
const form = (page: Page) => page.getByRole("dialog", { name: "New project" });
const folder = (page: Page) => form(page).getByRole("region", { name: "The project's folder" });
const field = (page: Page, name: string) => form(page).getByRole("textbox", { name, exact: true });
/** The categories as they would be saved, which show as chips. */
const categories = (page: Page) => form(page).locator("input[name=categories]");
const start = (page: Page) =>
  form(page).getByRole("button", { name: "Start from a folder on this computer" });
const create = (page: Page) => form(page).getByRole("button", { name: "Create project" });
const press = (page: Page, name: string) => folder(page).getByRole("button", { name, exact: true });
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const sure = (page: Page) => page.getByRole("alertdialog");
const removed = (page: Page) => page.getByRole("dialog", { name: "Removed projects" });
async function newProject(page: Page) {
  await goTo(page, "Projects");
  await projects(page).getByRole("button", { name: "New project", exact: true }).click();
  await expect(form(page)).toBeVisible();
}
/** Presses Remove from Hub… in the Details that are open, and gives the question. */
async function leaves(page: Page) {
  await view(page).getByRole("button", { name: "Remove from Hub…" }).click();
  return sure(page);
}
async function moreFor(page: Page) {
  await projects(page).getByRole("button", { name: "More for projects" }).click();
  return projects(page).locator(".projects-more .popup");
}

for (const size of sizes)
  test(`a project starts from a folder, with what Hub reads in it, at ${size.width} pixels`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto("/");
    await newProject(page);
    await expect(field(page, "Title")).toBeFocused();
    await shot(page, "folder-start");
    await start(page).click();
    await expect(folder(page)).toContainText("D:\\Projects\\Completed\\Electronics\\Desk Lamp");
    await expect(field(page, "Title")).toHaveValue("Desk Lamp");
    await expect(field(page, "Title")).toBeFocused();
    await expect(categories(page)).toHaveValue("Design");
    expect(await sideways(page)).toBe(0);
    await shot(page, "folder-chosen");
    // Nothing of it is the owner's yet, so taking it off takes that along.
    await press(page, "Don't use it").click();
    await expect(field(page, "Title")).toHaveValue("");
    await expect(categories(page)).toHaveValue("");
    await expect(start(page)).toBeFocused();
    // What they typed stays, whatever the folder is called.
    await field(page, "Title").fill("Planner of orbits");
    await start(page).click();
    await expect(folder(page)).toContainText("Orbit Planner");
    await expect(field(page, "Title")).toHaveValue("Planner of orbits");
    await expect(categories(page)).toHaveValue("Software");
    await field(page, "Next action").fill("Draw the moons");
    await create(page).click();
    await expect(form(page)).toHaveCount(0);
    await openProject(page, "Planner of orbits");
    await expect(view(page)).toContainText("Draw the moons");
    await expect(view(page)).toContainText("Folders and repositories (1 folder)");
    // The next folder is empty. That one has no category that Hub could know.
    await newProject(page);
    await start(page).click();
    await expect(folder(page)).toContainText("Workbench");
    await expect(field(page, "Title")).toHaveValue("Workbench");
    await expect(categories(page)).toHaveValue("");
    // Nothing typed, so nothing is asked.
    await page.keyboard.press("Escape");
    await expect(form(page)).toHaveCount(0);
  });

for (const size of sizes)
  test(`the owner removes a project and puts it back, at ${size.width} pixels`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto("/");
    await newProject(page);
    await start(page).click();
    await create(page).click();
    await expect(form(page)).toHaveCount(0);
    expect(await (await moreFor(page)).getByRole("button").allInnerTexts()).not.toContain(
      "Removed projects",
    );
    await page.keyboard.press("Escape");
    await choose(page, "Desk Lamp");
    await openProject(page, "Desk Lamp");
    const button = view(page).getByRole("button", { name: "Remove from Hub…" });
    await button.scrollIntoViewIfNeeded();
    await shot(page, "remove-button");
    // Everything by keys. The first press leads to no, which changes nothing.
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(sure(page).getByRole("button", { name: "Keep it" })).toBeFocused();
    await expect(sure(page)).toContainText("Remove “Desk Lamp” from Hub?");
    await expect(sure(page)).toContainText("Its folder and files stay where they are.");
    await expect(sure(page)).toContainText("Nothing is erased.");
    await shot(page, "remove-asks");
    await page.keyboard.press("Enter");
    await expect(sure(page)).toHaveCount(0);
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    // It was the only one chosen at the top, so all the others are there again.
    await expect(projects(page).getByRole("heading", { level: 1 })).toHaveText("Projects");
    await expect(topBar(page).getByRole("button", { name: "All projects" })).toBeVisible();
    await expect(projects(page).locator(".project-card").first()).toBeVisible();
    await expect(bar(page)).toContainText("“Desk Lamp” is out of Hub. Its files are still there.");
    expect(await sideways(page)).toBe(0);
    await shot(page, "removed-bar");
    await bar(page).getByRole("button", { name: "Undo" }).click();
    await expect(bar(page)).toContainText("“Desk Lamp” is back in Hub.");
    await expect(
      topBar(page).getByRole("list", { name: "Chosen projects" }).getByRole("listitem"),
    ).toHaveText(["Desk Lamp"]);
    await expect(projects(page).locator(".project-card")).toHaveCount(1);
    // Again, and this time from the list of all that were removed, which is there from now on.
    await openProject(page, "Desk Lamp");
    await (await leaves(page)).getByRole("button", { name: "Remove from Hub" }).click();
    await openProject(page, "Macro Pad");
    await (await leaves(page)).getByRole("button", { name: "Remove from Hub" }).click();
    await (await moreFor(page)).getByRole("button", { name: "Removed projects" }).click();
    const rows = removed(page).getByRole("listitem");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("Macro Pad");
    await expect(rows.first()).toContainText(/\d+ issues, removed /);
    await expect(rows.last()).toContainText("D:\\Projects\\Completed\\Electronics\\Desk Lamp");
    expect(await sideways(page)).toBe(0);
    await shot(page, "removed-list");
    await expect(removed(page)).not.toContainText(/delete|erase/i);
    await rows.first().getByRole("button", { name: "Put back Macro Pad" }).click();
    await expect(rows).toHaveCount(1);
    await expect(removed(page).getByRole("status")).toHaveText("“Macro Pad” is back in Hub.");
    await expect(rows.first().getByRole("button")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(removed(page)).toContainText("There are no removed projects any more.");
    await expect(removed(page).getByRole("button", { name: "Close" })).toBeFocused();
    await page.keyboard.press("Escape");
    await openProject(page, "Macro Pad");
    await expect(view(page)).toContainText("Macro Pad");
  });

for (const size of sizes)
  test(`Hub says who has the folder already, at ${size.width} pixels`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/");
    const nth = async (n: number) => {
      for (let i = 0; i < n; i++)
        await (i ? press(page, "Choose another folder") : start(page)).click();
    };
    await newProject(page);
    await nth(1);
    await create(page).click();
    await expect(form(page)).toHaveCount(0);
    await newProject(page);
    await nth(3);
    await expect(folder(page).getByRole("alert")).toHaveText(
      "“Desk Lamp” has this folder in Hub already, so a new project can't start from it.",
    );
    await expect(press(page, "Open “Desk Lamp”")).toBeFocused();
    await expect(field(page, "Title")).toHaveValue("");
    expect(await sideways(page)).toBe(0);
    await shot(page, "folder-held");
    await page.keyboard.press("Enter");
    await expect(form(page)).toHaveCount(0);
    await expect(view(page).getByRole("heading", { level: 1 })).toHaveText("Desk Lamp");

    // Once it is removed, the way back comes first, and a new project second.
    await openProject(page, "Desk Lamp");
    await (await leaves(page)).getByRole("button", { name: "Remove from Hub" }).click();
    await newProject(page);
    await nth(3);
    await expect(folder(page).getByRole("alert")).toHaveText(
      "You removed “Desk Lamp” from Hub, and it has this folder.",
    );
    expect(await folder(page).getByRole("button").allInnerTexts()).toEqual([
      "Put “Desk Lamp” back",
      "Start a new project with it",
      "Choose another folder",
      "Don't use it",
    ]);
    await shot(page, "folder-removed");
    // Until the owner says which, Create project leads to the question.
    await expect(create(page)).toHaveAttribute("aria-disabled", "true");
    await create(page).focus();
    await page.keyboard.press("Enter");
    await expect(press(page, "Put “Desk Lamp” back")).toBeFocused();
    await press(page, "Start a new project with it").click();
    await expect(field(page, "Title")).toHaveValue("Desk Lamp");
    await field(page, "Title").fill("Desk Lamp two");
    await create(page).click();
    await expect(form(page)).toHaveCount(0);
    await projectCard(page, "Desk Lamp two");

    // The other way, with something typed, which Hub doesn't lose without asking.
    await openProject(page, "Desk Lamp two");
    await (await leaves(page)).getByRole("button", { name: "Remove from Hub" }).click();
    await newProject(page);
    await field(page, "Next action").fill("Sand it");
    await nth(3);
    await expect(folder(page).getByRole("alert")).toHaveText(
      "You removed “Desk Lamp two” and “Desk Lamp” from Hub, and they have this folder.",
    );
    await press(page, "Put “Desk Lamp” back").click();
    await expect(sure(page)).toContainText("Close this without saving what you changed?");
    await sure(page).getByRole("button", { name: "Close without saving" }).click();
    await expect(form(page)).toHaveCount(0);
    await expect(view(page).getByRole("heading", { level: 1 })).toHaveText("Desk Lamp");
    await expect(bar(page)).toContainText("“Desk Lamp” is back in Hub.");
  });

type Desk = ReturnType<typeof import("./fixtures/whole-project")["wholeDesk"]>;
/** Hub's window on a stubbed desktop with the real rules, for what the demo doesn't have. */
async function desktop(page: Page, before: (hub: Awaited<ReturnType<typeof openHub>>) => void) {
  const { module } = await runnerImport<typeof import("./fixtures/whole-project")>(
    fileURLToPath(new URL("./fixtures/whole-project.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  let desk: Desk | undefined;
  const there = () => {
    if (!desk) throw Error("No desk");
    return desk;
  };
  const hub = await openHub(page, {
    before(hub) {
      desk = module.wholeDesk(hub);
      before(hub);
    },
    also: {
      projects: (input) => there().projects(input),
      save: (input) => there().save(input),
    },
  });
  await ready(page);
  const end = () => {
    hub.close();
    there().end();
  };
  return { hub, desk: there(), end };
}

test("the question says who is working there and whose access ends, and what the owner answered is saved first", async ({
  page,
}) => {
  let work = "";
  const { hub, end } = await desktop(page, (hub) => {
    hub.add("Air data", "AD");
    hub.grants = [{ name: "Systems" }, { name: "Scout", projectId: hub.id }];
    work = hub.issue("Filter sweep");
    const revision = () => hub.store.get(hub.id)?.revision;
    hub.agent("Scout", "claim", { id: work, expectedRevision: revision() });
    hub.agent("Scout", "decide", {
      ...{ id: work, expectedRevision: revision() },
      ...{ question: "Which knob?", options: [{ title: "Big" }, { title: "Small" }] },
      default: "The big one",
    });
  });
  // The owner answers, and takes the project out before the five seconds are over.
  await page.locator(".inbox-row", { hasText: "Which knob?" }).click();
  await page.getByRole("radio", { name: /Small/ }).check();
  await page.locator(".ip-foot button[type=submit]").click();
  await expect(bar(page)).toContainText("You chose “Small”.");
  await openProject(page, "Radio");
  const asks = await leaves(page);
  await expect(asks).toContainText(
    "Scout is working on RA-1, and can't tell Hub about that any more.",
  );
  await expect(asks).toContainText("Scout has access to this project alone, and that ends.");
  await shot(page, "remove-asks-agents");
  await asks.getByRole("button", { name: "Remove from Hub" }).click();
  await expect(bar(page)).toContainText("“Radio” is out of Hub.");
  await expect(projects(page).locator(".project-card h2")).toHaveText(["Air data"]);
  expect(hub.store.get(hub.id)).toBeUndefined();
  const back = hub.store.putBack(hub.id);
  const answers = back.history.flatMap(({ work }) =>
    work && "resolve" in work ? (work.resolve ?? []) : [],
  );
  expect(answers).toMatchObject([{ outcome: "answered", choice: 1 }]);
  await leave(page);
  await expect(projects(page).locator(".project-card h2")).toHaveText(["Air data", "Radio"]);
  end();
});

test("a window that is on something in a project that goes says so, and loses nothing silently", async ({
  page,
}) => {
  const { hub, end } = await desktop(page, (hub) => {
    hub.grants = [];
    hub.add("Air data", "AD");
    const id = hub.issue("Filter sweep");
    hub.agent("Scout", "decide", {
      ...{ id, expectedRevision: hub.store.get(hub.id)?.revision, question: "Which knob?" },
      ...{ options: [{ title: "Big" }, { title: "Small" }], default: "The big one" },
    });
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // Another window takes the project out before the five seconds are over. The bar says that the
  // answer isn't saved, and the question is open again once the project is back.
  await page.locator(".inbox-row", { hasText: "Which knob?" }).click();
  await page.getByRole("radio", { name: /Small/ }).check();
  await page.locator(".ip-foot button[type=submit]").click();
  await expect(bar(page)).toContainText("You chose “Small”.");
  hub.store.remove(hub.id);
  await expect(bar(page).getByRole("alert")).toHaveText(
    "Your answer What you answered isn't in Hub any more, so your answer wasn't saved.",
    { timeout: 10_000 },
  );
  await shot(page, "answer-lost");
  hub.store.putBack(hub.id);
  await bar(page).getByRole("button", { name: "Close this message" }).click();

  // An issue is open beside the page, with something typed in it.
  await goTo(page, "Issues");
  await issueRow(page, "Filter sweep").click();
  await expect(issue(page).getByRole("heading", { name: "Filter sweep" })).toBeVisible();
  const note = issue(page).getByRole("textbox", { name: "Note" });
  await issue(page).locator("summary", { hasText: "Activity" }).click();
  await note.fill("Sweeps too fast");
  hub.store.remove(hub.id);
  await expect(issue(page)).toContainText("This issue isn't in Hub any more.");
  await leave(page);
  await expect(issueRow(page, "Filter sweep")).toHaveCount(0);
  hub.store.putBack(hub.id);
  await expect(issue(page).getByRole("heading", { name: "Filter sweep" })).toBeVisible();
  await expect(note).toHaveValue("Sweeps too fast");
  await issue(page).getByRole("button", { name: "Close" }).click();

  // The form for its fields is open, which must not make a second project of it.
  await openProject(page, "Radio");
  await view(page).getByRole("button", { name: "Edit project" }).click();
  const edit = page.getByRole("dialog", { name: "Edit project" });
  await edit.getByRole("textbox", { name: "Next action" }).fill("Solder the jack");
  hub.store.remove(hub.id);
  await expect(page.getByText("This project isn't in Hub any more.")).toBeAttached();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit.getByRole("alert")).toHaveText(
    "This project isn't in Hub any more, so nothing was saved. What you typed is still here to copy.",
  );
  await expect(edit.getByRole("textbox", { name: "Next action" })).toHaveValue("Solder the jack");
  expect(hub.store.all()).toHaveLength(1);
  // It comes back while the form is still open, and the same press saves it.
  hub.store.putBack(hub.id);
  await expect(page.getByText("This project isn't in Hub any more.")).toHaveCount(0);
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toHaveCount(0);
  expect(hub.store.get(hub.id)).toMatchObject({ nextAction: "Solder the jack" });
  expect(errors).toEqual([]);
  await expect(entry(page, "Projects")).toBeVisible();
  end();
});

test("a folder that can't be used, or that is gone by then, keeps what the owner typed", async ({
  page,
}) => {
  const { hub, desk, end } = await desktop(page, (hub) => {
    hub.grants = [];
  });
  const path = desk.folder("Garden light", "light.ino");
  await newProject(page);
  // They close the system's window without choosing.
  await start(page).click();
  await expect(start(page)).toBeEnabled();
  await expect(folder(page)).toHaveCount(0);
  desk.choose(`${path} elsewhere`);
  await start(page).click();
  await expect(form(page).getByRole("alert")).toHaveText("Hub can't find that folder.");
  desk.choose(path);
  await start(page).click();
  await expect(form(page).getByRole("alert")).toHaveCount(0);
  await expect(categories(page)).toHaveValue("Electronics");
  await field(page, "What it's for").fill("A light that knows the time");
  desk.gone(path);
  await create(page).click();
  await expect(form(page).getByRole("alert")).toHaveText(
    "Hub can't find that folder. Nothing was saved. Choose the folder again, or create the project without it.",
  );
  await shot(page, "folder-gone");
  await expect(field(page, "What it's for")).toHaveValue("A light that knows the time");
  expect(hub.store.all()).toHaveLength(1);
  desk.folder("Garden light", "light.ino");
  await press(page, "Choose another folder").click();
  await expect(form(page).getByRole("alert")).toHaveCount(0);
  await expect(folder(page)).toContainText(path);
  await create(page).click();
  await expect(form(page)).toHaveCount(0);
  await expect(projects(page).locator(".project-card h2")).toHaveText(["Garden light", "Radio"]);
  const made = hub.list().projects.find(({ title }) => title === "Garden light");
  expect(made).toMatchObject({ brief: "A light that knows the time", locations: [{ path }] });
  end();
});
