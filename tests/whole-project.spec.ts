import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import { openHub } from "./fixtures/hub-page";
import { leave, sideways } from "./fixtures/idea-page";
import { bar as foot } from "./fixtures/inbox";
import {
  choose,
  entry,
  goTo,
  issue,
  issueRow,
  openProject,
  openSettings,
  projectCard,
  projectLink,
  projects,
  ready,
  topBar,
  view,
  writeBox,
} from "./fixtures/nav";
import { suggests } from "./fixtures/suggests";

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
/** The labels that stand in a field of the form. */
const labels = (page: Page, field: "Categories" | "Tags") =>
  form(page).locator(".labels", { hasText: field }).locator(".chipbox > button");
const categories = (page: Page) => labels(page, "Categories");
const start = (page: Page) => form(page).getByRole("button", { name: "Start from folder…" });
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
    await expect(categories(page)).toHaveText(["Design"]);
    expect(await sideways(page)).toBe(0);
    await shot(page, "folder-chosen");
    // Nothing of it is the owner's yet, so taking it off takes that along.
    await press(page, "Don't use it").click();
    await expect(field(page, "Title")).toHaveValue("");
    await expect(categories(page)).toHaveText([]);
    await expect(start(page)).toBeFocused();
    // What they typed stays, whatever the folder is called.
    await field(page, "Title").fill("Planner of orbits");
    await start(page).click();
    await expect(folder(page)).toContainText("Orbit Planner");
    await expect(field(page, "Title")).toHaveValue("Planner of orbits");
    await expect(categories(page)).toHaveText(["Software"]);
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
    await expect(categories(page)).toHaveText([]);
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
    await expect(sure(page)).toContainText("Nothing is deleted");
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
    await expect(bar(page)).toContainText(
      "You removed “Desk Lamp” from Hub. Its files weren't touched.",
    );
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
    await rows.first().getByRole("button", { name: "Restore Macro Pad" }).click();
    await expect(rows).toHaveCount(1);
    await expect(removed(page).getByRole("status")).toHaveText("“Macro Pad” is back in Hub.");
    await expect(rows.first().getByRole("button")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(removed(page)).toContainText("There are no more removed projects.");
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
      "“Desk Lamp” already has this folder, so you can't start a new project from it.",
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
      "You removed “Desk Lamp” from Hub, but it's still linked to this folder.",
    );
    expect(await folder(page).getByRole("button").allInnerTexts()).toEqual([
      "Restore “Desk Lamp”",
      "Create new project",
      "Choose another folder",
      "Don't use it",
    ]);
    await shot(page, "folder-removed");
    // Until the owner says which, Create project leads to the question.
    await expect(create(page)).toHaveAttribute("aria-disabled", "true");
    await create(page).focus();
    await page.keyboard.press("Enter");
    await expect(press(page, "Restore “Desk Lamp”")).toBeFocused();
    await press(page, "Create new project").click();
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
      "You removed “Desk Lamp two” and “Desk Lamp” from Hub, but they're still linked to this folder.",
    );
    await press(page, "Restore “Desk Lamp”").click();
    await expect(sure(page)).toContainText("Discard unsaved changes?");
    await sure(page).getByRole("button", { name: "Discard changes" }).click();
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
      preferences: (input) => there().preferences(input),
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
  await foot(page).locator("button[type=submit]").click();
  await expect(bar(page)).toContainText("with “Small”.");
  await openProject(page, "Radio");
  const asks = await leaves(page);
  await expect(asks).toContainText(
    "Scout is working on RA-1, and won't be able to report back to Hub.",
  );
  await expect(asks).toContainText("Scout has access to this project only, and that access ends.");
  await shot(page, "remove-asks-agents");
  await asks.getByRole("button", { name: "Remove from Hub" }).click();
  await expect(bar(page)).toContainText("You removed “Radio” from Hub.");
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
  await foot(page).locator("button[type=submit]").click();
  await expect(bar(page)).toContainText("with “Small”.");
  hub.store.remove(hub.id);
  await expect(bar(page).getByRole("alert")).toHaveText(
    "Your answer You answered something that's no longer in Hub, so your answer wasn't saved.",
    { timeout: 10_000 },
  );
  await shot(page, "answer-lost");
  hub.store.putBack(hub.id);
  await bar(page).getByRole("button", { name: "Close this message" }).click();

  // An issue is open beside the page, with something typed in it.
  await goTo(page, "Issues");
  await issueRow(page, "Filter sweep").click();
  await expect(issue(page).getByRole("heading", { name: "Filter sweep" })).toBeVisible();
  // The question on it is open, so its messages stand open too, with the box for a new one.
  const note = writeBox(page).getByRole("textbox", { name: "Your message" });
  await note.fill("Sweeps too fast");
  hub.store.remove(hub.id);
  await expect(issue(page)).toContainText("This issue is no longer in Hub.");
  await leave(page);
  await expect(issueRow(page, "Filter sweep")).toHaveCount(0);
  hub.store.putBack(hub.id);
  await expect(issue(page).getByRole("heading", { name: "Filter sweep" })).toBeVisible();
  await expect(note).toHaveValue("Sweeps too fast");
  await issue(page).getByRole("button", { name: "Close" }).click();

  // The form for its fields is open, which must not make a second project of it.
  await openProject(page, "Radio");
  await projectLink(page, "Edit");
  const edit = page.getByRole("form", { name: "Edit project" });
  await edit.getByRole("textbox", { name: "Next action" }).fill("Solder the jack");
  hub.store.remove(hub.id);
  await expect(page.getByText("This project is no longer in Hub.")).toBeAttached();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit.getByRole("alert")).toHaveText(
    "This project is no longer in Hub, so nothing was saved. You can still copy what you typed.",
  );
  await expect(edit.getByRole("textbox", { name: "Next action" })).toHaveValue("Solder the jack");
  expect(hub.store.all()).toHaveLength(1);
  // It comes back while the form is still open, and the same press saves it.
  hub.store.putBack(hub.id);
  await expect(page.getByText("This project is no longer in Hub.")).toHaveCount(0);
  await expect(edit.getByRole("textbox", { name: "Next action" })).toHaveValue("Solder the jack");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toContainText("Saved");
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
  await expect(categories(page)).toHaveText(["Electronics"]);
  await field(page, "Description").fill("A light that knows the time");
  desk.gone(path);
  await create(page).click();
  await expect(form(page).getByRole("alert")).toHaveText(
    "Hub can't find that folder. Nothing was saved. Choose the folder again, or create the project without it.",
  );
  await shot(page, "folder-gone");
  await expect(field(page, "Description")).toHaveValue("A light that knows the time");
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

test("a title and labels the owner typed stay, whatever folder they choose", async ({ page }) => {
  await page.goto("/");
  await newProject(page);
  // The folder has the same name, so Hub fills in nothing. It was the wrong copy, so they go on.
  await field(page, "Title").fill("Desk Lamp");
  await start(page).click();
  await expect(folder(page)).toContainText("Desk Lamp");
  await press(page, "Choose another folder").click();
  await expect(folder(page)).toContainText("Orbit Planner");
  await expect(field(page, "Title")).toHaveValue("Desk Lamp");
  await press(page, "Don't use it").click();
  await expect(field(page, "Title")).toHaveValue("Desk Lamp");
  // What Hub fills in is theirs as soon as they type in it, also when it reads the same again.
  await field(page, "Title").fill("");
  await start(page).click();
  await expect(field(page, "Title")).toHaveValue("Workbench");
  await field(page, "Title").fill("Workbenc");
  await field(page, "Title").pressSequentially("h");
  await press(page, "Don't use it").click();
  await expect(field(page, "Title")).toHaveValue("Workbench");
  // Closing asks, since that would be lost.
  await page.keyboard.press("Escape");
  await expect(sure(page)).toContainText("Discard unsaved changes?");
});

test("what came from a folder goes with it, suggestions and what they left behind included (B145, B146)", async ({
  page,
}) => {
  const { desk, end } = await desktop(page, (hub) => {
    hub.grants = [];
  });
  const details = { brief: "", nextAction: "", categories: ["Lighting"], tags: ["Night"] };
  const ai = await suggests(page, "details", [
    { kind: "details", details: { ...details, brief: "A light for the garden." } },
    { kind: "details", details },
    { kind: "details", details },
  ]);
  const [light, shop] = [desk.folder("Garden light", "a.ino"), desk.folder("Shop", "package.json")];
  const does = (name: string) => form(page).getByRole("button", { name, exact: true });
  const tags = labels(page, "Tags");
  const suggested = form(page).getByRole("region", { name: "Suggested by Claude" });
  const asks = async (times: number) => {
    await does(
      times > 1 && (await suggested.count()) ? "Suggest again" : "Suggest details",
    ).click();
    await expect.poll(() => ai.asked.length).toBe(times);
  };
  desk.choose(light);
  await newProject(page);
  await field(page, "Description").fill("Something with light");
  await start(page).click();
  await expect(categories(page)).toHaveText(["Electronics"]);
  await asks(1);
  ai.answer();
  await does("Replace mine: Description").click();
  await does("Add: Categories").click();
  await does("Add: Tags").click();
  await expect(categories(page)).toHaveText(["Electronics", "Lighting"]);
  // They typed a tag of their own after that, which stays.
  const chooser = form(page).getByRole("combobox", { name: "Tags" });
  await chooser.fill("Gift");
  await chooser.press("Enter");
  await expect(tags).toHaveText(["Night", "Gift"]);

  desk.choose(shop);
  await press(page, "Choose another folder").click();
  await expect(field(page, "Title")).toHaveValue("Shop");
  await expect(suggested).toHaveCount(0);
  await expect(form(page).locator(".suggest [role=status]")).toHaveText(
    "Hub removed the suggestions, because they were for the previous folder.",
  );
  await expect(categories(page)).toHaveText(["Software"]);
  await expect(tags).toHaveText(["Gift"]);
  await expect(field(page, "Description")).toHaveValue("Something with light");
  await shot(page, "folder-suggestions-gone");

  // An answer about a folder they have left by then isn't shown.
  await asks(2);
  await press(page, "Don't use it").click();
  await expect(categories(page)).toHaveText([]);
  ai.answer();
  await expect(form(page).locator(".suggest [role=status]")).toHaveText(
    "You changed the folder, so the suggestions no longer fit. Ask again if you like.",
  );
  await expect(suggested).toHaveCount(0);

  // Suggestions that had no folder stay, and Undo takes away only what they added.
  await field(page, "Title").fill("Lamp");
  await asks(3);
  ai.answer();
  await expect(suggested).toBeVisible();
  desk.choose(light);
  await start(page).click();
  await expect(categories(page)).toHaveText(["Electronics"]);
  await does("Add: Categories").click();
  await expect(categories(page)).toHaveText(["Electronics", "Lighting"]);
  await press(page, "Don't use it").click();
  await expect(categories(page)).toHaveText(["Lighting"]);
  await does("Undo: Categories").click();
  await expect(categories(page)).toHaveText([]);
  end();
});

for (const size of [...sizes, { width: 1280, height: 720 }])
  test(`why a folder can't be used stands under its button, at ${size.width} by ${size.height}`, async ({
    page,
  }) => {
    const { desk, end } = await desktop(page, (hub) => {
      hub.grants = [];
    });
    await page.setViewportSize(size);
    await newProject(page);
    // A path as this system writes them, since Hub says something else about any other.
    const missing = desk.folder("Nowhere");
    desk.gone(missing);
    desk.choose(missing);
    await start(page).click();
    const alert = form(page).getByRole("alert");
    await expect(alert).toHaveText("Hub can't find that folder.");
    await expect(alert).toBeInViewport({ ratio: 1 });
    await expect(start(page)).toBeFocused();
    if (size.height !== 720) await shot(page, "folder-problem");
    // The folder they had before stays, and what is wrong with the other one is under it.
    desk.choose(desk.folder("Garden light", "light.ino"));
    await start(page).click();
    await expect(alert).toHaveCount(0);
    desk.choose(missing);
    await press(page, "Choose another folder").click();
    await expect(alert).toHaveText("Hub can't find that folder.");
    await expect(alert).toBeInViewport({ ratio: 1 });
    await expect(folder(page)).toContainText("Garden light");
    expect(await sideways(page)).toBe(0);
    await create(page).click();
    await expect(form(page)).toHaveCount(0);
    end();
  });

test("the folder is forgotten when the form is left or the folder taken off", async ({ page }) => {
  const { desk, end } = await desktop(page, (hub) => {
    hub.grants = [];
  });
  const ids: string[] = [];
  const picks = async () => {
    await newProject(page);
    desk.choose(desk.folder(`Light ${ids.length}`, "light.ino"));
    await start(page).click();
    await expect(folder(page)).toBeVisible();
    ids.push(desk.chosen() ?? "");
    expect(desk.knows(ids.at(-1) ?? "")).toBe(true);
  };
  await picks();
  await press(page, "Don't use it").click();
  await expect.poll(() => desk.knows(ids[0] ?? "")).toBe(false);
  await form(page).getByRole("button", { name: "Cancel" }).click();
  await expect(form(page)).toHaveCount(0);
  await picks();
  await form(page).getByRole("button", { name: "Cancel" }).click();
  await expect(form(page)).toHaveCount(0);
  await expect.poll(() => desk.knows(ids[1] ?? "")).toBe(false);
  await picks();
  await create(page).click();
  await expect(form(page)).toHaveCount(0);
  await expect.poll(() => desk.knows(ids[2] ?? "")).toBe(false);
  end();
});

for (const size of sizes)
  test(`Settings says which removed project still uses a label, at ${size.width} pixels`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto("/");
    const box = page.getByRole("dialog", { name: "Settings" });
    const labels = async () => {
      await openSettings(page, "Statuses and labels", "Categories");
    };
    const save = box.getByRole("button", { name: "Save settings" });
    await labels();
    await box.getByRole("button", { name: "Add category" }).click();
    await box.getByRole("textbox", { name: "New name" }).fill("Lighting");
    await box.getByRole("button", { name: "Add", exact: true }).click();
    await save.click();
    await expect(box).toHaveCount(0);
    await newProject(page);
    await field(page, "Title").fill("Lamp");
    const chooser = form(page).getByRole("combobox", { name: "Categories" });
    await chooser.fill("Lighting");
    await chooser.press("Enter");
    await create(page).click();
    await expect(form(page)).toHaveCount(0);
    await openProject(page, "Lamp");
    await (await leaves(page)).getByRole("button", { name: "Remove from Hub" }).click();
    await expect(bar(page)).toContainText("You removed “Lamp” from Hub.");
    await labels();
    const says = box.getByRole("alert");
    await box.getByRole("button", { name: "Remove Lighting" }).click();
    await expect(says).toHaveText(
      "You removed “Lamp” from Hub, but it still uses “Lighting”. Restore it first, or keep “Lighting”.",
    );
    await expect(says).toBeInViewport({ ratio: 1 });
    // The two buttons keep their words, however long the sentence beside them is.
    expect((await save.boundingBox())?.height).toBeLessThan(60);
    await shot(page, "settings-removed-label");
    // It is still there, and everything else can be saved.
    await expect(box.getByRole("button", { name: "Remove Lighting" })).toBeVisible();
    await box.getByRole("textbox", { name: "Name 1", exact: true }).fill("Programs");
    await expect(says).toHaveCount(0);
    await save.click();
    await expect(box).toHaveCount(0);
    expect(await sideways(page)).toBe(0);
  });

test("a priority that a removed project holds says why it can't be replaced yet", async ({
  page,
}) => {
  const { hub, end } = await desktop(page, (hub) => {
    hub.grants = [];
    const id = hub.issue("Filter sweep", hub.id, { priority: "High" });
    hub.agent("Scout", "claim", { id, expectedRevision: hub.store.get(hub.id)?.revision });
    hub.store.remove(hub.id);
  });
  const box = await openSettings(page, "Statuses and labels", "Priorities");
  await box.getByRole("button", { name: "Remove High" }).click();
  await box.getByRole("combobox", { name: "Replace High with" }).selectOption("Normal");
  await box.getByRole("button", { name: "Save settings" }).click();
  await expect(box.getByRole("alert")).toHaveText(
    "Your settings weren't saved. An agent was working on an issue with the priority “High” when you removed “Radio”. Hub gives that agent up to half an hour, so wait until then to replace the priority.",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await sideways(page)).toBe(0);
  await shot(page, "settings-removed-priority");
  expect(hub.store.preferences().priorities.map(({ id }) => id)).toContain("High");
  end();
});

test("removing stops when an answer can't be saved, and nothing of it is lost", async ({
  page,
}) => {
  const { hub, end } = await desktop(page, (hub) => {
    hub.grants = [];
    const id = hub.issue("Filter sweep");
    hub.agent("Scout", "decide", {
      ...{ id, expectedRevision: hub.store.get(hub.id)?.revision, question: "Which knob?" },
      ...{ options: [{ title: "Big" }, { title: "Small" }], default: "The big one" },
    });
  });
  await page.locator(".inbox-row", { hasText: "Which knob?" }).click();
  await page.getByRole("radio", { name: /Small/ }).check();
  await foot(page).locator("button[type=submit]").click();
  await expect(bar(page)).toContainText("with “Small”.");
  // The disk is full just now.
  const { work } = hub;
  hub.work = (() => ({ ok: false, reason: "storage" })) as never;
  await openProject(page, "Radio");
  const remove = async () =>
    (await leaves(page)).getByRole("button", { name: "Remove from Hub" }).click();
  await remove();
  await expect(bar(page)).toContainText(
    "“Radio” wasn't removed, because one of your answers there couldn't be saved. Take care of that first, then try again.",
  );
  await expect(view(page).getByRole("heading", { level: 1 })).toHaveText("Radio");
  for (const size of [...sizes].reverse()) {
    await page.setViewportSize(size);
    expect(await sideways(page)).toBe(0);
    await shot(page, "remove-stopped");
  }
  // The same as long as that answer stands there.
  await remove();
  await expect(bar(page)).toContainText("“Radio” wasn't removed");
  expect(hub.store.get(hub.id)).toBeDefined();
  hub.work = work;
  await bar(page).getByRole("button", { name: "Try again" }).click();
  await expect(bar(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
  await remove();
  await expect(bar(page)).toContainText("You removed “Radio” from Hub.");
  const back = hub.store.putBack(hub.id);
  expect(JSON.stringify(back.history.at(-1))).toContain('"choice":1');
  end();
});

test("with every project removed, the pages say where they are, and whose letters are taken", async ({
  page,
}) => {
  const { hub, desk, end } = await desktop(page, (hub) => {
    hub.grants = [];
  });
  const path = desk.folder("Radio", "main.ino");
  await openProject(page, "Radio");
  await (await leaves(page)).getByRole("button", { name: "Remove from Hub" }).click();
  await expect(projects(page).locator(".empty")).toHaveText(
    "You have no projects in HubStart a new one, or use the three dots to restore one you removed.",
  );
  await shot(page, "removed-every-one");
  await goTo(page, "Inbox");
  const inbox = view(page).locator(".ip-empty");
  await expect(inbox.getByRole("heading")).toHaveText("You have no projects in Hub");
  for (const size of [...sizes].reverse()) {
    await page.setViewportSize(size);
    expect(await sideways(page)).toBe(0);
    await shot(page, "removed-every-one-inbox");
  }
  await inbox.getByRole("button", { name: "Removed projects" }).click();
  await expect(removed(page).getByRole("button", { name: "Restore Radio" })).toBeVisible();
  await removed(page).getByRole("button", { name: "Close" }).click();
  await newProject(page);
  await field(page, "Title").fill("Radio two");
  await form(page).getByRole("textbox", { name: "Issue prefix" }).fill("RA");
  await create(page).click();
  await expect(form(page).getByRole("alert")).toHaveText(
    "Another project uses this issue prefix or has used it before. It may be one you removed. Choose a different prefix.",
  );
  await form(page).getByRole("textbox", { name: "Issue prefix" }).fill("RT");
  await create(page).click();
  await expect(form(page)).toHaveCount(0);

  // Two projects have the same folder once the first one is back, and Hub says so.
  desk.choose(path);
  await newProject(page);
  await start(page).click();
  await create(page).click();
  await expect(form(page)).toHaveCount(0);
  await openProject(page, "Radio");
  await (await leaves(page)).getByRole("button", { name: "Remove from Hub" }).click();
  await newProject(page);
  await start(page).click();
  await press(page, "Create new project").click();
  await field(page, "Title").fill("Radio three");
  await create(page).click();
  await expect(form(page)).toHaveCount(0);
  await (await moreFor(page)).getByRole("button", { name: "Removed projects" }).click();
  await expect(removed(page)).toContainText(
    "Restore one to get it back as you left it. Agents with access to that project only will need access again.",
  );
  await removed(page).getByRole("button", { name: "Restore Radio" }).first().click();
  await expect(removed(page).getByRole("status")).toContainText(
    "“Radio” is back in Hub. “Radio three” has this folder too.",
  );
  await shot(page, "removed-same-folder");
  await removed(page).getByRole("button", { name: "Close" }).click();
  await expect(bar(page)).toContainText("“Radio three” has this folder too.");
  expect(hub.store.all()).toHaveLength(3);
  end();
});
