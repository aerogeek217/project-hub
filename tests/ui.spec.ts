import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  agent,
  agents,
  part as agentsPart,
  groups,
  openAgent,
  title as opened,
  pane as openedPane,
} from "./fixtures/agents";
import {
  bar,
  kinds as inboxKind,
  moreAbout,
  openRow,
  pane,
  row,
  rows,
  title,
  waits,
  worthALook,
} from "./fixtures/inbox";
import {
  agentsPage,
  both,
  command,
  entry,
  expectNeedYou,
  fold,
  goTo,
  issue,
  issuesView,
  menu,
  more,
  moreButton,
  moreFields,
  needYou,
  newTask,
  openProject,
  projectLink,
  projects,
  settingsButton,
  status,
  topBar,
  unfold,
  view,
} from "./fixtures/nav";

/** The project, Issues or Agents page in the main pane (ADR 0031). */
test("demo works offline after loading", async ({ page, context }) => {
  await page.goto("/");
  await goTo(page, "Projects");
  await expect(page.locator(".grid .card")).toHaveCount(6);
  await expect
    .poll(() =>
      page
        .locator(".art img")
        .evaluateAll((images) => images.every((i) => (i as HTMLImageElement).naturalWidth > 0)),
    )
    .toBe(true);
  await page.screenshot({ path: "test-results/portfolio.png", fullPage: true });
  await context.setOffline(true);
  await page.getByRole("button", { name: "Table view" }).click();
  await page.getByRole("button", { name: /Active 3/ }).click();
  await expect(page.locator("main .row-open")).toHaveCount(3);
  await page.getByRole("searchbox").fill("filter");
  await page.getByRole("button", { name: /Pocket Synth/ }).click();
  await expect(view(page)).toContainText("oscillator");
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
  await page.getByRole("searchbox").fill("nonsense");
  await page.getByText("Clear filters").click();
  await expect(page.locator("main .row-open")).toHaveCount(6);
});
test("narrow screens fit the menu, the top bar, the Inbox and Projects (B58, W21)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  const width = () => page.evaluate(() => document.documentElement.scrollWidth);
  await expect(rows(page)).toHaveCount(2);
  expect(await width()).toBe(360);
  // Every control stays on screen, large enough to press.
  for (const control of [
    ...(await menu(page).locator("button:visible").all()),
    ...(await topBar(page).locator("button:visible").all()),
  ]) {
    const box = await control.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 360).toBe(true);
    expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(40);
  }
  await goTo(page, "Projects");
  await expect(page.locator(".card")).toHaveCount(6);
  expect(await width()).toBe(360);
});
test("invalid bridge output fails closed", async ({ page }) => {
  await page.addInitScript(() =>
    Object.assign(window, { portfolio: { list: async () => ({ version: 999, projects: [] }) } }),
  );
  await page.goto("/");
  // Hub opens on the Inbox: it says the catalog did not open and lists nothing.
  await expect(page.getByRole("alert")).toContainText("Hub couldn't open your projects.");
  await expect(page.getByRole("region", { name: "Inbox" })).toHaveCount(0);
  await expect(page.locator(".card")).toHaveCount(0);
});

test("create with just a title, edit resume fields, inspect history and reload", async ({
  page,
}) => {
  await page.goto("/");
  await goTo(page, "Projects");
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByLabel("Title").fill("  ");
  await expect(page.getByRole("button", { name: "Create project" })).toBeDisabled();
  await page.getByLabel("Title").fill("Studio clock");
  await page.getByRole("button", { name: "Create project" }).click();
  await page.getByRole("button", { name: /Studio clock/ }).click();
  await projectLink(page, "Details and locations");
  await page.getByRole("button", { name: "Edit project" }).click();
  await page.getByLabel("Title").fill("Workshop clock");
  await page.getByLabel("Categories", { exact: true }).fill("Electronics, Art");
  await page.getByLabel("Tags", { exact: true }).fill("brass, led");
  await page.getByRole("combobox", { name: "Status" }).selectOption("Paused");
  await page.getByRole("dialog").getByLabel("Next action").fill("Buy parts");
  await page.screenshot({ path: "test-results/editor.png" });
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(view(page)).toHaveAccessibleName("Workshop clock");
  await page.reload();
  await goTo(page, "Projects");
  await page.getByRole("button", { name: /Workshop clock/ }).click();
  await expect(view(page)).toContainText("Buy parts");
  await projectLink(page, "History");
  await expect(view(page)).toContainText("Studio clock");
});

test("keyboard search and facets preserve matching selection across views", async ({ page }) => {
  await page.goto("/");
  await goTo(page, "Projects");
  await expect(page.locator(".card")).toHaveCount(6);
  await page.keyboard.press("/");
  const search = page.getByRole("searchbox");
  await expect(search).toBeFocused();
  await page.keyboard.type("pocket filter");
  await page.getByRole("combobox", { name: "Category" }).selectOption("Electronics");
  await page.getByRole("combobox", { name: "Tag" }).selectOption("Audio");
  await page.getByRole("combobox", { name: "Priority" }).selectOption("Normal");
  await page.getByRole("button", { name: "Active 1" }).press("Enter");
  await page.getByRole("button", { name: "Table view" }).press("Enter");
  const card = page.locator("main .row-open");
  await expect(card).toHaveCount(1);
  await card.press("Enter");
  await expect(view(page)).toHaveAccessibleName("Pocket Synth");
  await page.keyboard.press("Escape");
  await expect(card).toBeFocused();
  await page.getByRole("combobox", { name: "Tag" }).selectOption("Studio");
  await expect(page.getByText(/No matching projects/)).toBeVisible();
  await page.getByText("Clear filters").press("Enter");
  await expect(search).toBeFocused();
  await expect(page.locator("main .row-open")).toHaveCount(6);
});
test("reject non-images and preview, persist, replace and remove a cover", async ({ page }) => {
  await page.goto("/");
  await goTo(page, "Projects");
  const image = await page.locator(".art").first().screenshot();
  await page.getByText("New project").click();
  await page.getByLabel("Title").fill("My radio");
  const file = page.locator('input[type="file"]');
  await file.setInputFiles({
    name: "bad.png",
    mimeType: "image/png",
    buffer: Buffer.from("<svg></svg>"),
  });
  await expect(page.getByRole("alert")).toBeVisible();
  await file.setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: image });
  await expect(page.getByText("Remove cover")).toBeVisible();
  await page.getByText("Create project").click();
  const card = page.getByRole("button", { name: /My radio/ });
  await expect(card.locator("img")).toHaveJSProperty("naturalWidth", 960);
  await page.reload();
  await goTo(page, "Projects");
  await expect(card.locator("img")).toHaveJSProperty("naturalHeight", 480);
  const original = await card.locator("img").getAttribute("src");
  const replacement = await page.locator(".art").last().screenshot();
  await card.click();
  await projectLink(page, "Details and locations");
  await expect(view(page).locator("img")).toHaveAttribute("src", original ?? "");
  await page.getByText("Edit project").click();
  await file.setInputFiles({ name: "new.png", mimeType: "image/png", buffer: replacement });
  await page.getByText("Save changes").click();
  await expect(view(page).locator("img")).not.toHaveAttribute("src", original ?? "");
  await page.getByText("Edit project").click();
  await page.getByText("Remove cover").click();
  await page.getByText("Save changes").click();
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(card.locator(".monogram")).toHaveText("MR");
  await page.reload();
  await goTo(page, "Projects");
  await expect(card.locator(".monogram")).toHaveText("MR");
});

test("large result sets search beyond the first page and fall back on missing artwork", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const projects = Array.from({ length: 30 }, (_, i) => ({
      id: String(i),
      title: `Radio ${i}`,
      revision: 1,
      history: [],
      cover: "b".repeat(64),
    }));
    localStorage.setItem("hub.demo.v2", JSON.stringify({ version: 2, projects }));
  });
  await page.goto("/");
  await goTo(page, "Projects");
  await expect(page.locator(".card")).toHaveCount(24);
  await page.getByRole("button", { name: /Show more/ }).click();
  await expect(page.locator(".card")).toHaveCount(30);
  await page.getByRole("searchbox").fill("radio 29");
  await expect(page.locator(".card")).toHaveCount(1);
  await expect(page.locator(".card .monogram")).toHaveText("R2");
  await page.locator(".card").click();
  await expect(view(page)).toHaveAccessibleName("Radio 29");
});

test("demo manages two folders and Git roots, offline relinking, cancellation and removal", async ({
  page,
}) => {
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  const dialog = view(page);
  await projectLink(page, "Details and locations");
  for (const [button, option] of [
    ["Add folder", "Design"],
    ["Add folder", "Photos"],
    ["Add repository", "Firmware"],
    ["Add repository", "Controller"],
  ] as const) {
    await dialog.getByRole("button", { name: button }).click();
    await dialog.getByLabel("Sample folder").selectOption({ label: option });
    await dialog.getByText("Link this folder").click();
  }
  await expect(dialog.locator(".location-row")).toHaveCount(4);
  await page.reload();
  await openProject(page, "Pocket Synth");
  await projectLink(page, "Details and locations");
  await dialog.getByLabel("Demo drive E: connected").uncheck();
  const row = dialog.locator(".location-row").filter({ hasText: "Firmware" });
  await expect(row).toContainText("drive isn't connected");
  await dialog.screenshot({ path: "test-results/links.png" });
  await row.getByText("Change link").click();
  await dialog.getByLabel("Sample folder").selectOption({ label: "Firmware copy" });
  await dialog.getByText("Cancel").click();
  await expect(row).toContainText("drive isn't connected");
  await row.getByText("Change link").click();
  await dialog.getByLabel("Sample folder").selectOption({ label: "Firmware copy" });
  await dialog.getByText("Link this folder").click();
  await expect(row).toContainText("Git repository, available");
  await expect(row).toContainText("Firmware copy");
  await row.getByText("Remove link").click();
  await dialog.locator(".sample-picker").getByText("Remove link", { exact: true }).click();
  await expect(dialog.locator(".location-row")).toHaveCount(3);
  // Details is one step past the overview, so Escape twice returns to Projects.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(projects(page)).toBeVisible();
  await page.getByRole("searchbox").fill("Controller");
  await expect(page.locator(".card")).toHaveCount(1);
});

test("named checks distinguish local and manifest entries and never execute in demo", async ({
  page,
}) => {
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  const d = view(page);
  await projectLink(page, "Details and locations");
  await d.getByText("Add folder").click();
  await d.getByLabel("Sample folder").selectOption({ label: "Design" });
  await d.getByText("Link this folder").click();
  await d.getByText("Add launch").click();
  await d.getByLabel("Launch name").fill("Parts");
  await d.getByLabel("File names").fill("parts.csv");
  await d.getByText("Save launch").click();
  await expect(d.locator(".launches article")).toContainText("local");
  await d.getByText("Import manifest").click();
  const json = d.getByLabel("Manifest JSON");
  await json.fill('{"schemaVersion":2}');
  await d.getByText("Import checks").click();
  await expect(d.getByText(/Check version 1/)).toBeVisible();
  await json.fill(
    JSON.stringify({
      schemaVersion: 1,
      launches: [
        { adapter: "builtin.check-files", name: "Guide", cwd: "docs", argv: ["Guide.txt"] },
      ],
    }),
  );
  await d.getByText("Import checks").click();
  await expect(d.locator(".launches article")).toHaveCount(2);
  await page.reload();
  await openProject(page, "Pocket Synth");
  await projectLink(page, "Details and locations");
  await expect(d.locator(".launches article").last()).toContainText("manifest");
  await expect(d.getByText("Review and run")).toHaveCount(0);
  await d.getByText("Remove launch").first().click();
  await expect(d.locator(".launches article")).toHaveCount(1);
});

test("a hold removes Claim and refuses Done until the owner lifts it (B70)", async ({ page }) => {
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  const d = both(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  const claim = d.getByRole("button", { name: "Start working on this", exact: true });
  await projectLink(page, "All work");
  await press("New item");
  await d.getByLabel("Title", { exact: true }).fill("Wire the jack");
  await press("Save");
  await unfold(page);
  await expect(claim).toBeVisible();
  await d.getByLabel("Why this has to wait").fill("Wait for the board");
  await press("Put on hold");
  await expect(issue(page)).toContainText("On hold: Wait for the board");
  await expect(claim).toHaveCount(0);
  await status(page).selectOption("Done");
  await expect(
    d.getByText("Nothing was saved, because this issue is on hold. Take it off hold first."),
  ).toBeVisible();
  await expect(status(page)).toHaveValue("To do");
  // An edit that does not start the item keeps the hold.
  await d.getByLabel("When").selectOption("Next");
  await expect(issue(page)).toContainText("On hold: Wait for the board");
  await press("Take off hold");
  await expect(d.getByLabel("Why this has to wait")).toBeVisible();
  await press("Start working on this");
  await expect(status(page)).toHaveValue("Doing");
});

test("an issue keeps the files it changes until they are free again (B72)", async ({ page }) => {
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  const d = both(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  const claim = d.getByRole("button", { name: "Start working on this", exact: true });
  const inspector = issue(page);
  const add = async (title: string, writes?: string) => {
    await press("New item");
    await d.getByLabel("Title", { exact: true }).fill(title);
    if (writes) {
      await moreFields(page);
      await d.getByLabel("Files it changes", { exact: true }).fill(writes);
    }
    await press("Save");
    await unfold(page);
  };
  await projectLink(page, "All work");
  await add("Rework the filter", "./firmware/filter/");
  await expect(inspector).toContainText("firmware/filter");
  await press("Start working on this");
  const kept = "No other issue can change them until this is done.";
  await expect(inspector).toContainText(`firmware/filter. ${kept}`);
  // Stopping keeps the files for it.
  await press("Stop working on this");
  await expect(inspector).toContainText(kept);

  await add("Tune the cutoff", "Firmware/Filter/cutoff.c");
  await expect(inspector).toContainText(
    "This has to wait, because PS-1 Rework the filter is changing firmware/filter too.",
  );
  await expect(claim).toHaveCount(0);
  await status(page).selectOption("Doing");
  await expect(
    d.getByText("Nothing was saved, because PS-1 is being worked on and changes “firmware/filter”"),
  ).toBeVisible();
  await expect(status(page)).toHaveValue("To do");
  await page.screenshot({ path: "test-results/reserved.png", fullPage: true });

  // The owner lets others change the files of the first one.
  await inspector.getByRole("button", { name: "Rework the filter" }).click();
  await unfold(page);
  await press("Let others change them");
  await expect(inspector).toContainText("firmware/filter");
  await expect(inspector).not.toContainText(kept);
  await d.locator(".ticket").filter({ hasText: "Tune the cutoff" }).click();
  await unfold(page);
  await press("Start working on this");
  await expect(status(page)).toHaveValue("Doing");

  // With the project rule on, work says what it writes before it starts.
  await d.getByLabel("Require Writes").check();
  await add("Check the manual");
  await press("Start working on this");
  await expect(
    d.getByText("This project wants to know first which files PS-3 changes."),
  ).toBeVisible();
  await press("Edit");
  await moreFields(page);
  await d.getByLabel("Changes no files").check();
  await press("Save");
  await unfold(page);
  await expect(inspector).toContainText("None.");
  await press("Start working on this");
  await expect(status(page)).toHaveValue("Doing");
});

test("a review is returned for corrections or accepted in one step (B73)", async ({ page }) => {
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  const d = both(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  const inspector = issue(page);
  const stage = status(page);
  await projectLink(page, "All work");
  await press("New item");
  await d.getByLabel("Title", { exact: true }).fill("Wire the jack");
  await moreFields(page);
  await d.getByLabel("Files it changes", { exact: true }).fill("board/jack");
  await press("Save");
  await unfold(page);
  await press("Start working on this");
  await d.getByLabel("Note").fill("Soldered and tested");
  await press("Ready to check");
  await expect(stage).toHaveValue("Review");

  // Sent back with a reason: Doing again, nobody holds it, and it says so.
  await d.getByLabel("Note").fill("The left channel is silent");
  await press("Send back");
  await expect(stage).toHaveValue("Doing");
  await expect(inspector).toContainText("You sent this back, and");
  await expect(inspector).toContainText("The left channel is silent");
  const kept = "No other issue can change them until this is done.";
  await expect(inspector).toContainText(`board/jack. ${kept}`);
  await page.screenshot({ path: "test-results/returned.png", fullPage: true });
  await press("Start working on this");
  await expect(inspector).not.toContainText("Sent back");
  await d.getByLabel("Note").fill("Fixed the left channel");
  await press("Ready to check");
  await press("Stop working on this");

  // Accepted without opening the edit form. What it writes is kept.
  await press("Approve");
  await expect(stage).toHaveValue("Done");
  await expect(inspector).toContainText("board/jack");
  await expect(inspector).not.toContainText(kept);
});

test("a retest is tied to the candidate its prerequisite's review delivered (B74)", async ({
  page,
}) => {
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  const d = both(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  const inspector = issue(page);
  const ticket = (title: string) => d.locator(".ticket").filter({ hasText: title });
  await projectLink(page, "All work");
  await press("New item");
  await d.getByLabel("Title", { exact: true }).fill("Shared core");
  await press("Save");
  await press("New item");
  await d.getByLabel("Title", { exact: true }).fill("Retest the pads");
  await moreFields(page);
  await d.getByRole("checkbox", { name: "Shared core" }).check();
  await press("Save");
  // An agent records the retest with its candidate. The form only edits one.
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem("hub.demo.v2") as string);
    type Entry = { work?: { item?: { id: string; title: string; retests: unknown[] } } };
    const entries = (data.projects as { history: Entry[] }[]).flatMap((p) => p.history);
    const core = entries.find((h) => h.work?.item?.title === "Shared core")?.work?.item?.id;
    for (const h of entries)
      if (h.work?.item?.title === "Retest the pads")
        h.work.item.retests = [{ dependency: core, candidate: "8c1941c" }];
    localStorage.setItem("hub.demo.v2", JSON.stringify(data));
  });
  await page.reload();
  await openProject(page, "Pocket Synth");
  await projectLink(page, "All work");

  // The provider's review says what it delivers.
  await ticket("Shared core").click();
  await unfold(page);
  await press("Start working on this");
  await d.getByLabel("Note").fill("Ready for the retest");
  await d.getByLabel("Version (optional)").fill("9d2f04a");
  await press("Ready to check");
  await fold(page, "Version");
  await expect(inspector).toContainText("Version to check: 9d2f04a");
  await press("Stop working on this");

  // The retest names another candidate: flagged, and it cannot start.
  await ticket("Retest the pads").click();
  await expect(inspector).toContainText(
    "PS-1 Shared core has changed since this check was set up. Check again with the new version.",
  );
  await expect(inspector).toContainText("This has to wait until PS-1 Shared core is done.");
  await page.screenshot({ path: "test-results/recheck.png", fullPage: true });

  // Named again on what was delivered, it may start.
  await press("Edit");
  await expect(issue(page).locator(".work-form summary")).toHaveText("More (waits for 1 issue)");
  await moreFields(page);
  await d.getByLabel("Version to check of Shared core").fill("9d2f04a");
  await press("Save");
  await unfold(page);
  await expect(inspector).not.toContainText("Check again");
  await expect(inspector).not.toContainText("This has to wait");
  await press("Start working on this");
  await expect(status(page)).toHaveValue("Doing");
});

test("work views share selection and claims, notes and sources survive reload", async ({
  page,
}) => {
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  const d = both(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  await projectLink(page, "All work");
  await press("New item");
  await d.getByLabel("Title", { exact: true }).fill("Prototype");
  await d.getByRole("combobox", { name: "Type", exact: true }).selectOption("Epic");
  await press("Save");
  await press("New item");
  await d.getByLabel("Title", { exact: true }).fill("Assemble kit");
  await d.getByRole("combobox", { name: "Epic", exact: true }).selectOption({ label: "Prototype" });
  await moreFields(page);
  await d.getByLabel("Given to (name)").fill("Sam");
  await d.getByLabel("Worked on by (person or agent)").selectOption("Agent");
  await d.getByLabel("Worked on by (name)").fill("Builder");
  await d.getByLabel("Checked by (name)").fill("Alex");
  await d.getByLabel("Due date").fill("2027-02-03");
  await press("Save");
  await unfold(page);
  await d.getByLabel("When").selectOption("Next");
  await expect(d.getByLabel("When")).toHaveValue("Next");
  await d.getByLabel("When").selectOption("Later");
  await press("Start working on this");
  await expect(status(page)).toHaveValue("Doing");
  await press("Table");
  await expect(d.getByRole("row").filter({ hasText: "Assemble kit" })).toContainText("Later");
  await press("Hierarchy");
  await expect(
    issue(page).getByRole("combobox", { name: "Epic" }).locator("option:checked"),
  ).toHaveText("Prototype");
  await d.getByLabel("Note").fill("Tested on fixture");
  await press("Report progress");
  await expect(issue(page)).toContainText("Tested on fixture");
  await press("Take it from Builder");
  await projectLink(page, "Docs");
  await press("New document");
  await d.getByLabel("Title").fill("Test plan");
  await d.getByLabel("Text").fill("Measure clearance");
  await press("Save");
  await press("Edit");
  await d.getByLabel("Text").fill("Measure depth");
  await press("Save");
  await page.reload();
  await openProject(page, "Pocket Synth");
  await projectLink(page, "All work");
  await d.getByText("Assemble kit", { exact: true }).first().click();
  await fold(page, "Details");
  await expect(issue(page)).toContainText("Worked on byBuilder");
  await expect(d.getByLabel("When")).toHaveValue("Later");
  await projectLink(page, "Docs");
  await d.getByLabel("Search docs").fill("depth");
  await d.getByText("Test plan", { exact: true }).first().click();
  await expect(d.locator(".inspector")).toContainText("Measure depth");
  await d.getByText("Earlier versions").click();
  await expect(d.locator(".inspector")).toContainText("Measure clearance");
});

test("dependency controls, inert attachments and a narrow revisit queue", async ({ page }) => {
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  const d = both(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  await projectLink(page, "All work");
  await press("New item");
  await d.getByLabel("Title", { exact: true }).fill("First release");
  await d.getByRole("combobox", { name: "Type", exact: true }).selectOption("Milestone");
  await press("Save");
  await press("New item");
  await d.getByLabel("Title", { exact: true }).fill("Measure");
  await moreFields(page);
  await d
    .getByRole("combobox", { name: "Milestone", exact: true })
    .selectOption({ label: "First release" });
  await press("Save");
  await press("New item");
  await d.getByLabel("Title", { exact: true }).fill("Verify");
  await d.getByRole("combobox", { name: "Type", exact: true }).selectOption("Subtask");
  await d
    .getByRole("combobox", { name: "Part of", exact: true })
    .selectOption({ label: "Measure" });
  await moreFields(page);
  await d.getByRole("checkbox", { name: "Measure" }).check();
  await press("Save");
  await expect(d.locator(".warning")).toContainText("Measure");
  await status(page).selectOption("Done");
  await expect(d.getByRole("alert")).toContainText(
    "this issue waits for others that aren't done yet. Finish those first.",
  );
  await d.locator(".warning").getByText("Measure").click();
  await press("Edit");
  await moreFields(page);
  await d.getByRole("checkbox", { name: "Verify" }).check();
  await press("Save");
  await expect(d.getByRole("alert")).toContainText(
    "Nothing was saved, because these issues would end up waiting for each other. Pick another parent, or another issue to wait for.",
  );
  await d.getByRole("checkbox", { name: "Verify" }).uncheck();
  await press("Save");
  await status(page).selectOption("Done");
  await expect(status(page)).toHaveValue("Done");
  await d.locator(".ticket").filter({ hasText: "Verify" }).click();
  await unfold(page);
  await press("Start working on this");
  await d.getByLabel("Note").fill("Needs a second pass");
  await press("Comment");
  await expect(d.getByText("Needs a second pass")).toBeVisible();
  await d.getByLabel("Note").fill("All clear");
  await press("Ready to check");
  await d.getByLabel("Attach a text file, up to 32 KB").setInputFiles({
    name: "evidence.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("<img src=x>"),
  });
  await d.getByText("evidence.txt").click();
  await expect(d.getByText("<img src=x>")).toBeVisible();
  await page.screenshot({ path: "test-results/work.png" });
  await press("Give to somebody else");
  await d.getByLabel("Name").fill("Mika");
  await d.getByLabel("What they need to know").fill("Ready");
  await press("Give it to them");
  await expect(d.getByRole("button", { name: "Start working on this", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 720 });
  for (const part of [view(page), issue(page)])
    await expect.poll(() => part.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  // The panel first. All work is one step past the overview, and Projects is the page before it.
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(projects(page)).toBeVisible();
  await more(page, "Projects to come back to");
  const queue = page.getByRole("dialog");
  const row = queue.getByRole("article").filter({ hasText: "Pocket Synth" });
  await row.getByText("Ask me again in 7 days").click();
  await expect(row).toContainText(/Due on [A-Z][a-z]+ \d/);
  await expect.poll(() => queue.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.reload();
  await more(page, "Projects to come back to");
  await expect(row).toContainText(/Due on [A-Z][a-z]+ \d/);
});

test("offline context is opt-in and rejecting a cited draft preserves the brief", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  await context.setOffline(true);
  const dialog = view(page);
  const click = (name: string) => dialog.getByRole("button", { name, exact: true }).click();
  await projectLink(page, "Docs");
  await click("New document");
  await dialog.getByLabel("Title").fill("Private decision");
  await dialog.getByLabel("Text").fill("Do not share this");
  await click("Save");
  await projectLink(page, "Details and locations");
  await dialog.getByText("Draft where the project stands or what's next").click();
  const help = dialog.getByRole("button", { name: "How drafting works" });
  await help.focus();
  await expect(dialog.getByRole("tooltip")).toContainText("Hub only uses the notes you tick");
  await help.press("Escape");
  await expect(dialog.getByRole("tooltip")).toHaveCount(0);
  const brief = "Tune the oscillator and test the new filter circuit.";
  await dialog.getByLabel("Include Where the project stands").check();
  await dialog.getByRole("combobox", { name: "How", exact: true }).selectOption("anthropic-sim");
  await expect(dialog.locator(".context-preview")).not.toContainText("Do not share this");
  await expect(dialog.locator(".context-preview")).toContainText(brief);
  await click("Write a draft");
  await expect(dialog.getByRole("textbox", { name: "Draft", exact: true })).toHaveValue(
    /\[Brief v2\]/,
  );
  await click("Discard draft");
  await expect(dialog.getByText(brief, { exact: true }).first()).toBeVisible();
  await dialog.getByLabel("What to draft").selectOption("nextAction");
  await expect(dialog.getByRole("combobox", { name: "How", exact: true })).toHaveValue("fake");
  await click("Write a draft");
  await click("Use draft");
  await expect(dialog).toContainText("Follow up on Tune the oscillator");
  await context.setOffline(false);
  await page.reload();
  await openProject(page, "Pocket Synth");
  await expect(dialog).toContainText("Follow up on Tune the oscillator");
  // Rejecting wrote nothing: the document and the saved next action are the only changes.
  await projectLink(page, "History");
  await expect(dialog.getByText("Change history (3)")).toBeVisible();
});
test("independent conversation, editable promotion and linked project survive reload", async ({
  page,
}) => {
  await page.goto("/");
  const click = async (name: string) => page.getByRole("button", { name, exact: true }).click();
  const newIdea = async () => {
    await topBar(page).getByRole("button", { name: "New issue" }).click();
    await topBar(page).getByRole("button", { name: "Idea", exact: true }).click();
  };
  const picture = async () => {
    await goTo(page, "Issues");
    await issuesView(page, "Big picture");
  };
  await picture();
  await newIdea();
  const form = page.getByRole("dialog", { name: "Add an idea" });
  await form.getByText("Category and opening question").click();
  await form.getByLabel("Start from").selectOption({ label: "Workshop" });
  await form.getByLabel("Opening question").fill("What space is available?");
  await form.getByLabel("What's the idea?").fill("Plant shelf\nFit the window");
  await form.getByRole("button", { name: "Add idea" }).click();
  const panel = issue(page);
  await click("Plant shelf");
  await fold(page, "Conversation");
  await expect(panel).toContainText("What space is available?");
  for (const [kind, text] of [
    ["Alternative", "Use pine"],
    ["Alternative", "Try bamboo"],
    ["Research", "Check moisture"],
    ["Feasibility", "Measure span"],
    ["Requirement", "Hold three plants"],
  ] as const) {
    await page.getByLabel("Kind of message").selectOption(kind);
    await page.getByLabel("Message", { exact: true }).fill(text);
    await page.getByLabel("Where it's from").fill("Field notes");
    await click("Send message");
    await expect(panel.getByText(text, { exact: true })).toBeVisible();
  }
  await click("Compare alternatives");
  await expect(panel.locator(".comparison")).toContainText("Try bamboo");
  await page.reload();
  await picture();
  await click("Plant shelf");
  await expect(panel.getByText("Check moisture", { exact: true })).toBeVisible();
  await newIdea();
  await form.getByText("Category and opening question").click();
  await form.getByLabel("Start from").selectOption({ label: "Reuse “Plant shelf”" });
  await expect(form.getByLabel("Opening question")).toHaveValue("What space is available?");
  await click("Cancel");
  const before = await page.evaluate(() => localStorage.getItem("hub.demo.v2"));
  await click("Make it a project…");
  await expect(page.getByLabel("Prototype plan")).toHaveValue(/Measure span/);
  await expect(panel.getByRole("textbox", { name: "Requirements", exact: true })).toHaveValue(
    /Hold three plants/,
  );
  await click("Cancel");
  expect(await page.evaluate(() => localStorage.getItem("hub.demo.v2"))).toBe(before);
  await click("Make it a project…");
  await page.getByLabel("Project title").fill("Window garden");
  await click("Create project");
  const project = view(page);
  await expect(project).toHaveAccessibleName("Window garden");
  await projectLink(page, "All work");
  await expect(project.locator(".ticket")).toHaveCount(4);
  await projectLink(page, "Docs");
  await expect(project).toContainText("Check moisture");
  await projectLink(page, "Details and locations");
  await click("Source idea");
  await expect(panel).toContainText("Field notes");
  await expect(panel.getByRole("button", { name: /^Make it a project/ })).toHaveCount(0);
  await click("Open project");
  await expect(panel).toHaveCount(0);
  await projectLink(page, "Details and locations");
  await click("Project workflow");
  await expect(page.getByRole("dialog", { name: "Workflows" })).toContainText(
    "Approved acceptance criteria",
  );
  await page.reload();
  await goTo(page, "Projects");
  await expect(page.locator("main").getByText("Window garden")).toHaveCount(1);
  await picture();
  // It isn't an idea any more, so it is with what became of the others (B65).
  await view(page).getByText("Earlier ideas without a project (1)").click();
  await click("Plant shelf");
  await expect(panel).toContainText("Fit the window");
});

test("written versions preserve pinned instructions, gates and evidence", async ({ page }) => {
  await page.goto("/");
  const click = async (name: string) => page.getByRole("button", { name, exact: true }).click();
  const d = page.getByRole("dialog");
  await more(page, "Workflows");
  for (const kind of ["Skill", "Workflow"]) {
    await click(`New ${kind.toLowerCase()}`);
    await d
      .getByLabel(`Title of the ${kind.toLowerCase()}`)
      .fill(kind === "Skill" ? "Inspect" : "Build");
    await d.getByLabel("What it's for").fill("Check a sample");
    await d.getByLabel("What to do in step 1").fill(`Original ${kind}`);
    await d.getByLabel("What shows that step 1 is done").fill("Signed notes");
    await d.getByLabel("You have to approve this step").check();
    if (kind === "Workflow")
      await d.getByLabel("Skill for step 1").selectOption({ label: "Inspect, version 1" });
    await click("Save version");
  }
  for (const kind of ["Workflow", "Skill"]) {
    await click("New version");
    await d.getByLabel("What to do in step 1").fill(`Changed ${kind}`);
    await click("Save version");
    await expect(d.locator(".reading")).toContainText(`Changed ${kind}`);
    if (kind === "Workflow") await click("Open Inspect, version 1");
  }
  await page.reload();
  await page.setViewportSize({ width: 360, height: 760 });
  await more(page, "Workflows");
  await d.locator(".ticket").filter({ hasText: "Build" }).click();
  await d.getByRole("combobox", { name: "Version", exact: true }).selectOption({ label: "1" });
  await expect(d.locator(".reading")).toContainText("Original Workflow");
  await click("Open Inspect, version 1");
  for (const text of ["Original Skill", "which you have to approve", "Signed notes"])
    await expect(d.locator(".reading")).toContainText(text);
  expect(await d.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
});

test("offline discovery reviews one match, preserves a manual cover and dates GitHub data", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await goTo(page, "Projects");
  await expect(page.locator("main").getByText("Pocket Synth")).toBeVisible();
  await context.setOffline(true);
  const click = async (name: string) => page.getByRole("button", { name, exact: true }).click();
  const d = page.getByRole("dialog");
  const replacement = await page.locator(".art").last().screenshot();
  await click("Discover");
  await click("Look through sample folders");
  await d.getByRole("button", { name: "Desk Lamp", exact: true }).click();
  await click("Show the rendering render.png");
  await expect(d.locator("img")).toHaveJSProperty("naturalWidth", 960);
  await click("Close");
  expect(await page.evaluate(() => localStorage.getItem("hub.demo.v2"))).toBeNull();
  await click("Discover");
  await click("Look through sample folders");
  await d.getByRole("button", { name: "Orbit Planner", exact: true }).click();
  await click("Suggest a category");
  await expect(d.getByLabel("Category", { exact: true })).toHaveValue("");
  await click("Use Software");
  await click("Show screenshot.png");
  await expect(d.locator("img")).toHaveJSProperty("naturalWidth", 960);
  await expect(d.getByRole("button", { name: "Add this project" })).toBeDisabled();
  await d.getByLabel("Include this project").check();
  await click("Show damaged.png");
  await expect(d).toContainText("Hub can't use this picture.");
  await click("Add this project");
  await expect(d).toContainText("Orbit Planner is in Hub now.");
  await click("Close");
  const card = page.getByRole("button", { name: /Orbit Planner/ });
  await expect(card.locator("img")).toHaveJSProperty("naturalWidth", 960);
  const original = await card.locator("img").getAttribute("src");
  await card.click();
  const project = view(page);
  await projectLink(page, "Details and locations");
  await project.getByText("Git and GitHub").click();
  await click("Check for changes");
  await expect(project).toContainText("main, with changes that aren't committed");
  await project.getByLabel("Public GitHub repository").fill("demo/sample");
  await click("Link this repository");
  await expect(project.getByText(/Hub read this from GitHub/)).toBeVisible();
  await click("Edit project");
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "manual.png", mimeType: "image/png", buffer: replacement });
  await click("Save changes");
  await click("Back");
  await click("Back");
  await expect(card.locator("img")).not.toHaveAttribute("src", original ?? "");
  await click("Discover");
  await click("Look through sample folders");
  await expect(d.getByText("Desk Lamp")).toBeVisible();
  await expect(d.getByRole("checkbox", { name: "Select Orbit Planner" })).toHaveCount(0);
  await click("Close");
  await context.setOffline(false);
  await page.reload();
  await goTo(page, "Projects");
  await expect(card.locator("img")).toHaveJSProperty("naturalWidth", 960);
  await expect(card.locator("img")).not.toHaveAttribute("src", original ?? "");
  await expect(page.getByText("Desk Lamp", { exact: true })).toHaveCount(0);
  await card.click();
  await projectLink(page, "Details and locations");
  await project.getByText("Git and GitHub").click();
  await expect(project.getByText(/Hub read this from GitHub/)).toBeVisible();
  await click("Remove this link");
  await expect(project.getByText(/Hub read this from GitHub/)).toHaveCount(0);
});

test("quarantine and advance one approved operation at a time", async ({ page }) => {
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  await projectLink(page, "Tools & runs");
  await click("Propose words counter");
  await click("Add to quarantine");
  await expect(page.getByText("Quarantined", { exact: true })).toBeVisible();
  await click("Validate in isolation");
  await click("Approve activation");
  await click("Use in run");
  await page.getByLabel("Selected text").fill("Check tuning");
  await click("Plan run");
  await click("Approve draft");
  await page.reload();
  await openProject(page, "Pocket Synth");
  await projectLink(page, "Tools & runs");
  await click("Runs");
  for (const name of ["proposal", "context", "review", "measure", "check"])
    await click(`Approve ${name}`);
  await expect(page.getByText("Run · Succeeded")).toBeVisible();
  await expect(page.getByText(/Independent count matched/).first()).toBeVisible();
});

test("automated graph stops for owner approval and compares two tool versions", async ({
  page,
}) => {
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  await projectLink(page, "Tools & runs");
  await click("Propose words counter");
  const field = page.getByLabel("Manifest JSON");
  const spec = JSON.parse(await field.inputValue());
  await click("Add to quarantine");
  await click("Validate in isolation");
  await click("Approve activation");
  await field.fill(JSON.stringify({ ...spec, adapter: "builtin.spaces", version: "2.0.0" }));
  await click("Add to quarantine");
  await click("Evaluation");
  await click("local.words · Compare 1.0.0 with 2.0.0");
  await expect(page.getByText("Regression detected")).toBeVisible();
  await click("Runs");
  await click("Parallel review");
  await page.getByLabel("Selected text").fill("One line");
  await click("Plan run");
  await click("Run to next gate");
  await click("Cancel run");
  await click("Resume run");
  await click("Approve accept");
  await expect(page.getByText("Run · Succeeded")).toBeVisible();
});

test("owner gates two scoped agents and publishes exactly one reviewed issue", async ({ page }) => {
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  await projectLink(page, "Tools & runs");
  await click("Team");
  await page.getByLabel("Goal", { exact: true }).fill("Inspect panel");
  await page.getByLabel("Expected evidence", { exact: true }).fill("Log three readings");
  await click("Authorize team");
  await click("Run planner");
  await click("Approve handoff");
  await click("Run reviewer");
  await click("Override draft");
  await page.getByLabel("Revised title").fill("Inspect the new panel");
  await click("Replace and require review");
  await expect(page.getByRole("button", { name: "Approve and create issue" })).toHaveCount(0);
  await click("Approve handoff");
  await click("Run reviewer");
  await click("Approve and create issue");
  await expect(page.getByText("Issue created. Find it in Work.")).toBeVisible();
  await page.reload();
  await openProject(page, "Pocket Synth");
  await projectLink(page, "All work");
  await expect(page.locator(".ticket").filter({ hasText: "Inspect the new panel" })).toHaveCount(1);
});

test("review offline categories and import a selection once", async ({ page }) => {
  await page.goto("/");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  // Discover is under Settings › Open (B58).
  await click("Settings");
  await click("Find projects on this computer");
  await click("Look through sample folders");
  await click("Select all");
  await expect(page.getByRole("button", { name: "Remove Software" })).toBeVisible();
  await click("Review import");
  await click("Import 2 projects");
  await expect(page.getByText(/Imported 2 projects/)).toBeVisible();
  await click("Close");
  await page.reload();
  await goTo(page, "Projects");
  await expect(page.locator("main").getByText("Orbit Planner")).toBeVisible();
});

test("configure a workflow, triage shared issues and retain owner edits offline", async ({
  page,
  context,
}) => {
  await page.goto("/");
  const d = page.getByRole("dialog");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Settings");
  await context.setOffline(true);
  await d.getByLabel("New name").fill("Waiting for parts");
  await expect(d.getByLabel("Works like")).toHaveCount(0);
  await click("Add");
  await d.getByLabel("Default").selectOption({ label: "Waiting for parts" });
  await click("Issue statuses");
  await d.getByLabel("New name").fill("Inspection");
  await d.getByLabel("Works like").selectOption("Review");
  await click("Add");
  await click("Issue types");
  await d.getByLabel("New name").fill("Repair");
  await click("Add");
  await click("Save settings");
  await goTo(page, "Projects");
  await click("New project");
  await expect(
    d.getByRole("combobox", { name: "Status", exact: true }).locator("option:checked"),
  ).toHaveText("Waiting for parts");
  await d.getByLabel("Title").fill("New build");
  await click("Create project");
  await goTo(page, "Issues");
  const issues = view(page);
  await expect(issues).toHaveAccessibleName("Issues");
  for (const [index, title] of [
    "Align knobs",
    "Check clearance",
    "Review filter",
    "Order capacitors",
  ].entries()) {
    await newTask(page, index % 2 ? "Oak Workbench" : "Pocket Synth");
    const form = issue(page);
    await form.getByLabel("Title", { exact: true }).fill(title);
    await form
      .getByRole("combobox", { name: "Type", exact: true })
      .selectOption({ label: "Repair" });
    await moreFields(page);
    await status(page).selectOption({ label: index % 2 ? "To do" : "Inspection" });
    await form
      .getByRole("combobox", { name: "Priority", exact: true })
      .selectOption(index % 2 ? "Normal" : "High");
    if (!index) await form.getByLabel("Due date").fill("2020-01-01");
    if (index === 1) await form.getByLabel("Given to (name)").fill("Jamie");
    if (index === 3) await form.getByRole("checkbox", { name: "Check clearance" }).check();
    await click("Save");
    await expect(form.getByRole("heading", { level: 2 })).toHaveText(title);
  }
  await page.screenshot({ path: "test-results/issues.png" });
  await click("Blocked");
  await expect(issues.locator("tbody tr")).toHaveCount(1);
  await click("Blocked");
  await click("Awaiting review");
  // Two of these, and the demo's sample check on Macro Pad.
  await expect(issues.locator("tbody tr")).toHaveCount(3);
  await click("Overdue");
  await expect(issues.locator("tbody tr")).toHaveCount(1);
  await click("Align knobs");
  await click("Edit");
  await moreFields(page);
  await issue(page).getByLabel("Given to (name)").fill("Sam");
  await click("Save");
  await status(page).selectOption("Done");
  await expect(status(page)).toHaveValue("Done");
  await click("Open Pocket Synth");
  await projectLink(page, "All work");
  await issues.getByRole("button", { name: /Align knobs/ }).click();
  await unfold(page);
  await expect(issue(page)).toContainText("Sam");
  await expect(issue(page)).toContainText("Inspection");
  await context.setOffline(false);
  await page.reload();
  await goTo(page, "Issues");
  await issues.getByRole("combobox", { name: "Assignee", exact: true }).selectOption("Sam · Human");
  await expect(issues.locator("tbody tr")).toHaveCount(1);
  await expect(issues.locator("tbody")).toContainText("Done");
});

test("folder selection preserves broader assignments through overrides and atomic review", async ({
  page,
}) => {
  await page.goto("/");
  const d = page.getByRole("dialog");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Settings");
  await click("Find projects on this computer");
  await click("Look through sample folders");
  const completed = d.getByRole("checkbox", { name: "Select folder Completed" });
  await completed.check();
  const bulk = d.locator(".plan-step");
  await bulk.getByLabel("Status").selectOption("Completed");
  await bulk.getByLabel("Tags", { exact: true }).fill("Archive");
  await click("Apply to selection");
  await completed.uncheck();
  await d.getByRole("checkbox", { name: "Select folder Electronics" }).check();
  await expect(completed).toHaveJSProperty("indeterminate", true);
  await bulk.getByLabel("Categories", { exact: true }).fill("Elec");
  await expect(bulk.locator(".chipbox:has(input:focus)")).toHaveCSS("outline-width", "2px");
  await expect(bulk.locator(".labels label").first()).toHaveCSS("outline-style", "none");
  await page.screenshot({ path: "test-results/picker.png" });
  await bulk.getByRole("option", { name: "Electronics" }).click();
  await bulk.getByLabel("Categories", { exact: true }).press("Escape");
  await bulk.getByLabel("Priority").selectOption("High");
  await click("Apply to selection");
  await completed.check();
  await d
    .locator("article")
    .filter({ hasText: "Orbit Planner" })
    .getByLabel("Tags", { exact: true })
    .fill("Legacy");
  await page.setViewportSize({ width: 1360, height: 1120 });
  await d.evaluate((el) => {
    el.scrollTop = 0;
  });
  await d.getByRole("heading", { name: "Review assignments" }).click();
  await page.screenshot({ path: "test-results/tree.png" });
  await click("Review import");
  await click("Import 2 projects");
  await expect(d).toContainText("Imported 2 projects");
  await click("Close");
  await page.reload();
  await goTo(page, "Projects");
  await click("Completed 2");
  await page.getByRole("combobox", { name: "Tag", exact: true }).selectOption("Archive");
  await page.getByRole("combobox", { name: "Priority", exact: true }).selectOption("High");
  await expect(page.locator(".card")).toHaveCount(1);
  await expect(page.locator(".card")).toContainText("Electronics");
  await expect(page.locator(".card")).toContainText("Desk Lamp");
  await click("Discover");
  await click("Look through sample folders");
  await expect(d).toContainText("No remaining matches");
});

test("desktop settings manage watch scope and provider permissions with a synthetic bridge", async ({
  page,
}) => {
  const { defaults } = await import("../packages/contracts/preferences");
  const { initialAI } = await import("../apps/desktop/housekeeping");
  await page.addInitScript(
    ({ prefs, ai }) => {
      const stored = { OpenAI: false, Claude: false };
      let roots: unknown[] = [];
      Object.assign(window, {
        portfolio: {
          list: async () => ({ version: 2, projects: [] }),
          planning: async () => [],
          preferences: async () => prefs,
          discover: async (cmd: import("../packages/contracts/discovery").Discovery) => {
            if (cmd.action === "saveAI") ai = cmd.settings;
            if (cmd.action === "storeKey" || cmd.action === "removeKey")
              stored[cmd.provider] = cmd.action === "storeKey";
            if (cmd.action === "watch") {
              roots = [
                {
                  location: {
                    id: crypto.randomUUID(),
                    kind: "folder",
                    path: "D:/Projects",
                    platform: "win32",
                    device: "1",
                    fileId: "3",
                    rootDevice: "1",
                  },
                  enabled: true,
                  minutes: 5,
                  exclusions: [],
                },
              ];
            }
            if (cmd.action === "unwatch") roots = [];
            if (cmd.action === "configureWatch") {
              roots = roots.map((r) => ({
                ...(r as object),
                enabled: cmd.enabled,
                minutes: cmd.minutes,
                exclusions: cmd.exclusions,
              }));
            }
            return ["watch", "watches", "configureWatch", "unwatch"].includes(cmd.action)
              ? { kind: "watches", roots }
              : {
                  kind: "ai",
                  settings: ai,
                  secure: true,
                  usage: { day: "2026-11-03", count: 0 },
                  stored,
                };
          },
        },
      });
    },
    { prefs: defaults(), ai: initialAI() },
  );
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.setViewportSize({ width: 1340, height: 1080 });
  await page.goto("/");
  await click("Settings");
  await click("Watched folders");
  await click("Add folder");
  await page.getByLabel("Look through it by itself").uncheck();
  await page.getByLabel("Every how many minutes").fill("10");
  await page.getByLabel("Folders to skip wherever they are").fill("Generated");
  await click("Save");
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await click("AI providers");
  await expect(page.getByLabel("Use AI")).not.toBeChecked();
  await page.getByLabel("Use AI").check();
  await page.getByLabel("Suggest covers").uncheck();
  await page.getByLabel("Provider to start with").selectOption("Claude");
  await click("Save settings");
  await expect(page.getByText("The settings are saved.")).toBeVisible();
  const claude = page.locator(".providers article").last();
  await claude.getByText("Save the key I copied").click();
  await expect(claude.getByText("Your key is saved")).toBeVisible();
  await claude.getByText("Test connection").click();
  await expect(
    page.getByText("The connection works, and your key can use this model."),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/providers.png" });
  await click("Remove key");
  await expect(claude.getByText("No key saved")).toBeVisible();
  await click("Watched folders");
  await expect(page.getByLabel("Every how many minutes")).toHaveValue("10");
  await expect(page.getByLabel("Look through it by itself")).not.toBeChecked();
  await click("Stop watching");
  await expect(page.getByLabel("Look through it by itself")).toHaveCount(0);
});

test("single cover review keeps tree edits and renamed classification colors", async ({ page }) => {
  await page.goto("/");
  const d = page.getByRole("dialog");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Settings");
  await click("Categories");
  await d.getByLabel("Software color").fill("#8934ab");
  await d.getByLabel("Name 1", { exact: true }).fill("Programs");
  await click("Tags");
  await expect(d.getByRole("button", { name: "Remove Audio" })).toBeDisabled();
  await click("Save settings");
  await goTo(page, "Projects");
  await click("Discover");
  await click("Look through sample folders");
  await d.getByRole("checkbox", { name: "Select folder Completed" }).check();
  await d.locator(".plan-step").getByLabel("Status").selectOption("Completed");
  await d.locator(".plan-step").getByLabel("Tags", { exact: true }).fill("Imported");
  await click("Apply to selection");
  await d.getByRole("button", { name: "Orbit Planner", exact: true }).click();
  await expect(d.getByRole("button", { name: "Remove Imported" })).toBeVisible();
  await expect(d.getByRole("button", { name: "Remove Programs" })).toBeVisible();
  await click("Show screenshot.png");
  await click("Add this project");
  await expect(d).toContainText("Orbit Planner is in Hub now.");
  await click("Close");
  await click("Completed 1");
  await page
    .getByRole("combobox", { name: "Category", exact: true })
    .selectOption({ label: "Programs" });
  await page.getByRole("button", { name: /Orbit Planner/ }).click();
  await projectLink(page, "Details and locations");
  await expect(view(page)).toContainText("#Imported");
  await expect(view(page).locator(".classification .dot").first()).toHaveCSS(
    "background-color",
    "rgb(137, 52, 171)",
  );
});

test("replace defaults, toggle completion and choose multiple colored labels by keyboard", async ({
  page,
}) => {
  await page.goto("/");
  const d = page.getByRole("dialog");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Settings");
  await d.getByLabel("Active counts as completed").check();
  await click("Remove Planned");
  await d.getByLabel("Replace Planned with").selectOption("Active");
  await click("Priorities");
  await click("Remove Normal");
  await d.getByLabel("Replace Normal with").selectOption("Low");
  await click("Save settings");
  await page.reload();
  await goTo(page, "Projects");
  await click("New project");
  await expect(d.getByRole("combobox", { name: "Status", exact: true })).toHaveValue("Active");
  await expect(d.getByRole("combobox", { name: "Priority", exact: true })).toHaveValue("Low");
  const input = d.getByLabel("Categories", { exact: true });
  await input.fill("Soft");
  await expect(d.getByRole("option", { name: "Software" })).toBeVisible();
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(d.getByRole("button", { name: "Remove Software" })).toBeVisible();
  await input.fill("Mechanical");
  await input.press("Enter");
  await click("Remove Software");
  await d.getByLabel("Title").fill("A new thing");
  await click("Create project");
  await goTo(page, "Projects");
  await expect(page.locator(".card").filter({ hasText: "A new thing" })).toContainText(
    "Mechanical",
  );
});

test("folder corrections never add unchecked projects to the import", async ({ page }) => {
  await page.setViewportSize({ width: 1340, height: 925 });
  await page.goto("/");
  await goTo(page, "Projects");
  const d = page.getByRole("dialog");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Discover");
  await click("Look through sample folders");
  await expect(d.getByText("Review folder roles")).toHaveCount(0);
  await expect(d.getByRole("button", { name: /^Only / })).toHaveCount(0);
  await expect(d).toContainText("2 detected");
  await click("Expand Desk Lamp");
  await d.getByRole("button", { name: "Firmware", exact: true }).click({ button: "right" });
  await click("This is a project");
  await expect(d).toContainText("3 detected");
  await click("Actions for Desk Lamp");
  await page.screenshot({ path: "test-results/actions.png" });
  await click("What's in it belongs to the project");
  await expect(d).toContainText("2 detected");
  await click("Undo");
  await expect(d).toContainText("3 detected");
  await click("Actions for Firmware");
  await click("Leave this out");
  await expect(d).toContainText("2 detected");
  await d.getByLabel("Show what's left out").check();
  await click("Actions for Firmware");
  await click("Put it back");
  await expect(d).toContainText("3 detected");
  await click("Actions for Desk Lamp");
  await click("Each folder in it is a project");
  await expect(d).toContainText("3 detected");
  await d.getByLabel("Select Photos", { exact: true }).check();
  await d.getByLabel("Select Firmware", { exact: true }).check();
  await click("Change selected folders");
  await click("Leave these out");
  await expect(d).toContainText("1 detected");
  await click("Close");
  await click("Discover");
  await click("Look through sample folders");
  await expect(d).toContainText("2 detected");
  await d.getByLabel("How much to unfold").selectOption("0");
  await expect(d.getByText("Desk Lamp", { exact: true })).toHaveCount(0);
  await d.getByLabel("Search folders").fill("workbench");
  await click("Actions for Workbench");
  await click("This is a project");
  await expect(d).toContainText("3 detected");
  await d.getByLabel("Search folders").fill("");
  await d.getByLabel("How much to unfold").selectOption("-1");
  await d.getByLabel("Select Workbench", { exact: true }).check();
  await d.locator(".plan-step").getByLabel("Status").selectOption("Completed");
  await click("Apply to selection");
  await click("Clear selection");
  await expect(d.getByRole("button", { name: "Review import" })).toBeDisabled();
  await d.getByLabel("Select Workbench", { exact: true }).check();
  await d.getByLabel("Select Desk Lamp", { exact: true }).check();
  await click("Review import");
  await expect(d).toContainText("Review import · 2 projects");
  await expect(d.locator(".summary-line")).toHaveCount(2);
  await expect(d.locator(".assignment-pane")).not.toContainText("Orbit Planner");
  await click("Exclude Desk Lamp");
  await expect(d).toContainText("Review import · 1 project");
  await click("Back to folders");
  await expect(d).toContainText("2 detected");
  await click("Review import");
  await click("Import 1 project");
  await expect(d).toContainText("Imported 1 project.");
  await expect(d.getByLabel("Select Orbit Planner")).not.toBeChecked();
  await click("Close");
  await click("Completed 1");
  await expect(page.locator(".card")).toContainText("Workbench");
});

test("folder corrections retain checked rows and keep new matches out of partial groups", async ({
  page,
}) => {
  await page.goto("/");
  await goTo(page, "Projects");
  const d = page.getByRole("dialog");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  const check = (name: string) => d.getByLabel(`Select ${name}`, { exact: true });
  await click("Discover");
  await click("Look through sample folders");
  await check("folder Completed").check();
  await check("folder Workbench").check();
  const status = d.locator(".plan-step").getByLabel("Status");
  await status.selectOption("Completed");
  await click("Actions for Workbench");
  await click("This is a project");
  await expect(check("Orbit Planner")).toBeChecked();
  await expect(check("Desk Lamp")).toBeChecked();
  await expect(check("Workbench")).toBeChecked();
  await expect(status).toHaveValue("Completed");
  await expect(d.getByText("Apply to 3 selected")).toBeVisible();
  await click("Expand Desk Lamp");
  await click("Actions for Firmware");
  await click("This is a project");
  await expect(check("Firmware")).not.toBeChecked();
  await expect(check("folder Completed")).toHaveJSProperty("indeterminate", true);
  await expect(d.getByText("Apply to 3 selected")).toBeVisible();
  await click("Actions for Workbench");
  await click("Leave this out");
  await expect(d.getByText("Apply to 2 selected")).toBeVisible();
  await click("Change selected folders");
  await expect(d.locator(".scan-menu strong")).toHaveText("2 folders");
  await page.keyboard.press("Escape");
  await click("Undo");
  await expect(check("Desk Lamp")).toBeChecked();
  await expect(check("Orbit Planner")).toBeChecked();
  await expect(check("Workbench")).not.toBeChecked();
  await click("Clear selection");
  await expect(check("Desk Lamp")).not.toBeChecked();
});

test("review exactly the checked projects across filtered pages", async ({ page }) => {
  const { defaults } = await import("../packages/contracts/preferences");
  const root = crypto.randomUUID();
  const directories = Array.from({ length: 401 }, (_, i) => ({
    location: {
      id: i ? crypto.randomUUID() : root,
      platform: "win32",
      kind: "folder",
      device: "4",
      rootDevice: "4",
      fileId: String(i),
      path: i ? `D:\\Models\\Model ${i}` : "D:\\Models",
    },
    title: i ? `Model ${i}` : "Models",
    parent: i ? root : undefined,
    images: [],
    signals: i ? ["CAD"] : [],
    state: i ? "Project" : "Container",
  }));
  const items = directories
    .slice(1)
    .map(({ location, title, signals, images }) => ({ location, title, signals, images }));
  const report = { directories, items, limited: false, skipped: 0 };
  await page.addInitScript(
    ({ prefs, scan }) => {
      Object.assign(window, {
        portfolio: {
          list: async () => ({ version: 2, projects: [] }),
          planning: async () => [],
          preferences: async () => prefs,
          discover: async (cmd: { action: string }) =>
            cmd.action === "scan"
              ? { kind: "scan", report: scan }
              : cmd.action === "watches"
                ? { kind: "watches", roots: [] }
                : { kind: "discard" },
        },
      });
    },
    { prefs: defaults(), scan: report },
  );
  await page.goto("/");
  await goTo(page, "Projects");
  const d = page.getByRole("dialog");
  const click = (name: string) => d.getByRole("button", { name, exact: true }).click();
  await page.getByRole("button", { name: "Discover", exact: true }).click();
  await click("Choose a folder");
  await d.getByLabel("Select folder Models", { exact: true }).check();
  await expect(d.getByText("Apply to 400 selected")).toBeVisible();
  await d.locator(".plan-step").getByLabel("Status").selectOption("Completed");
  await click("Apply to selection");
  await click("Clear selection");
  await d.getByLabel("Search folders").fill("Model 400");
  await click("Select matches");
  await expect(d.getByText("Apply to 1 selected")).toBeVisible();
  await d.locator(".plan-step").getByLabel("Priority").selectOption("High");
  await click("Apply to selection");
  await click("Review import");
  await expect(d).toContainText("Review import · 1 project");
  await expect(d.locator(".summary-line")).toHaveCount(1);
  await expect(d.locator(".summary-line")).toContainText("Model 400");
  await click("Back to folders");
  await d.getByLabel("Search folders").fill("");
  for (let i = 1; i <= 19; i++) await d.getByLabel(`Select Model ${i}`, { exact: true }).check();
  await expect(d).toContainText("20 selected for import · 400 detected");
  await click("Review import");
  await expect(d.locator(".summary-line")).toHaveCount(20);
  await expect(d.getByRole("button", { name: "Import 20 projects" })).toBeEnabled();
  await click("Back to folders");
  await click("Select all");
  await click("Review import");
  await expect(d).toContainText("Review import · 400 projects");
  await expect(d.locator(".summary-line")).toHaveCount(20);
  await expect(d.locator(".summary-line").first()).toContainText("Completed");
  await click("Next");
  await expect(d.locator(".summary-line").first()).toContainText("Model 21");
  await d.locator(".summary-line summary").first().click();
  await d.locator("details[open]").getByLabel("Priority").selectOption("High");
  await expect(d.locator(".summary-line summary").first()).toContainText("High");
  await click("Back to folders");
  await click("Clear selection");
  await d.getByLabel("Select Model 400", { exact: true }).check();
  await expect(d.locator("article")).toContainText("Model 400");
  await expect(d.locator("article").getByLabel("Priority")).toHaveValue("High");
});

test("desktop destinations suggest status moves and allow manual balancing", async ({ page }) => {
  const { defaults } = await import("../packages/contracts/preferences");
  await page.setViewportSize({ width: 1280, height: 880 });
  await page.addInitScript((prefs) => {
    const loc = (path: string) => ({
      id: crypto.randomUUID(),
      kind: "folder" as const,
      path,
      device: path[0] ?? "D",
      platform: "win32",
      rootDevice: "D",
      fileId: crypto.randomUUID(),
    });
    let source = loc("D:\\Work\\Desk Lamp");
    let project = {
      id: "lamp",
      title: "Desk Lamp",
      status: "Active",
      revision: 1,
      history: [],
      locations: [source],
    };
    const places: import("../packages/contracts/moves").PlaceInfo[] = [
      {
        location: loc("D:\\Projects"),
        name: "Main SSD",
        statuses: ["Active"],
        free: 92 * 1024 ** 3,
      },
      {
        location: loc("E:\\Projects"),
        name: "Work drive",
        statuses: ["Active"],
        free: 486 * 1024 ** 3,
      },
    ];
    Object.assign(window, {
      portfolio: {
        list: async () => ({ version: 2, projects: [project] }),
        planning: async () => [],
        preferences: async () => prefs,
        checkLocations: async () => ({ [source.id]: "available" }),
        access: async () => null,
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        save: async (cmd: { fields: { status: string } }) => {
          project = { ...project, status: cmd.fields.status, revision: 2 };
          return { ok: true, project };
        },
        destinations: async (cmd: import("../packages/contracts/moves").MoveCommand) => {
          if (cmd.action === "add")
            places.push({
              location: loc("F:\\Completed"),
              name: cmd.name,
              statuses: cmd.statuses,
              free: 786 * 1024 ** 3,
            });
          if (cmd.action === "move") {
            const target = places.find((p) => p.location.id === cmd.id);
            if (
              !target ||
              cmd.expectedRevision !== 2 ||
              cmd.locationId !== source.id ||
              cmd.projectId !== project.id
            )
              throw Error();
            source = { ...source, path: target.location.path + "\\Desk Lamp" };
            project = { ...project, revision: 3, locations: [source] };
            return { kind: "moved", project, cleanupPending: false };
          }
          return { kind: "places", places };
        },
      },
    });
  }, defaults());
  await page.goto("/");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click({ timeout: 4500 });
  await click("Settings");
  await click("Project locations");
  await click("Add location");
  await page.getByLabel("Location name").fill("Archive");
  await page.getByRole("checkbox", { name: "Completed", exact: true }).check();
  await click("Choose folder");
  await expect(page.getByText("F:\\Completed", { exact: true })).toBeVisible();
  await page.getByRole("dialog").screenshot({ path: "test-results/places.png" });
  await click("Close settings");
  await goTo(page, "Projects");
  await page.locator(".card").click();
  await projectLink(page, "Details and locations");
  await click("Edit project");
  await page.locator('select[name="status"]').selectOption("Completed");
  await click("Save changes");
  const d = page.getByRole("dialog", { name: "Move project folder" });
  await expect(d).toContainText("F:\\Completed\\Desk Lamp");
  await expect(d.getByLabel("Destination").locator("option")).toHaveCount(1);
  await click("Keep here");
  await expect(view(page)).toHaveAccessibleName("Desk Lamp");
  await click("Back");
  await click("Back");
  await expect(page.locator(".card")).toContainText("Completed");
  await page.locator(".card").click();
  await projectLink(page, "Details and locations");
  await expect(page.locator(".location-row")).toContainText("D:\\Work\\Desk Lamp");
  await click("Move");
  await d.getByLabel("Destination").selectOption({ index: 1 });
  await expect(d).toContainText("E:\\Projects\\Desk Lamp");
  await d.screenshot({ path: "test-results/move.png" });
  await click("Review move");
  await expect(d).toContainText("Project folder moved");
  await click("Done");
  await expect(page.locator(".location-row")).toContainText("E:\\Projects\\Desk Lamp");
  await expect(view(page)).toContainText("Completed");
});

test("briefs, next actions and descriptions render Markdown as inert elements (B46)", async ({
  page,
}) => {
  await page.goto("/");
  await goTo(page, "Projects");
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByLabel("Title").fill("Markdown clock");
  await page.getByRole("button", { name: "Create project" }).click();
  await page.getByRole("button", { name: /Markdown clock/ }).click();
  await projectLink(page, "Details and locations");
  await page.getByRole("button", { name: "Edit project" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Where the project stands")
    .fill(
      [
        "# Markdown clock",
        "",
        "A **brass** clock. Run `pnpm check` first.",
        "",
        "- Case",
        "- Movement",
        "",
        'See [the notes](javascript:window.hacked=1) and <b onclick="window.hacked=1">raw</b>.',
        "",
        "![pixel](http://example.invalid/p.png)",
      ].join("\n"),
    );
  await dialog.getByLabel("Next action").fill("Order the **escapement**");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toHaveCount(0);
  await projectLink(page, "Overview");
  const brief = view(page).locator(".project-summary .md.brief");
  await expect(brief.getByRole("heading", { name: "Markdown clock" })).toBeVisible();
  await expect(brief.locator("b", { hasText: "brass" })).toBeVisible();
  await expect(brief.locator("code")).toHaveText("pnpm check");
  await expect(brief.getByRole("listitem")).toHaveText(["Case", "Movement"]);
  // Links show their target and never navigate; HTML and images stay text.
  await expect(brief.locator("a, img, [onclick]")).toHaveCount(0);
  await expect(brief).toContainText("the notes (javascript:window.hacked=1)");
  await expect(brief).toContainText('<b onclick="window.hacked=1">raw</b>');
  await expect(brief).toContainText("[image: pixel]");
  await brief.getByText("the notes").click();
  expect(await page.evaluate(() => (window as { hacked?: number }).hacked)).toBeUndefined();
  await expect(view(page).locator(".project-summary b", { hasText: "escapement" })).toBeVisible();
});

test("the project page maps areas and next up, leads to its ideas, and closes back to Projects (B58)", async ({
  page,
}) => {
  await page.goto("/");
  await goTo(page, "Projects");
  const card = projects(page).getByRole("button", { name: "Pocket Synth", exact: true });
  await card.click();
  const d = view(page);
  const press = async (name: string) =>
    both(page).getByRole("button", { name, exact: true }).click();
  await expect(d.getByRole("heading", { level: 2, name: "Areas" })).toBeVisible();
  await expect(d.locator(".map-empty")).toContainText("No work yet");
  await projectLink(page, "All work");
  const add = async (title: string, parent?: string) => {
    await press("New item");
    await issue(page).getByLabel("Title", { exact: true }).fill(title);
    if (parent)
      await issue(page)
        .getByRole("combobox", { name: "Epic", exact: true })
        .selectOption({ label: parent });
    else
      await issue(page).getByRole("combobox", { name: "Type", exact: true }).selectOption("Epic");
    await press("Save");
  };
  await add("Filter");
  await add("Cutoff knob", "Filter");
  await fold(page, "Who's working on this");
  await press("Start working on this");
  await add("Resonance", "Filter");
  await projectLink(page, "Overview");
  await d.getByLabel("Add to project").fill("Case sketch");
  await d.getByLabel("Add to project").press("Enter");
  const filter = d.locator(".map-row").filter({ hasText: "Filter" });
  await expect(filter.locator(".chip")).toHaveText([
    /PS-2.*Cutoff knob.*Being worked on/,
    /PS-3.*Resonance.*To do/,
  ]);
  await expect(filter).toContainText("0 done");
  await expect(d.locator(".map-row")).toHaveCount(1);
  await expect(d.locator(".project-map .section-head")).toContainText("0 of 2 done");
  // Owner-held work is in work too; an idea is not a chip.
  await expect(d.getByRole("region", { name: "In work" })).toContainText("Cutoff knob");
  await expect(d.locator(".next-up")).toContainText("Resonance");
  await expect(d.locator(".next-up")).not.toContainText("Case sketch");
  await expect(d.getByRole("link", { name: "All work (2 open)" })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 740 });
  const overflow = await d.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // Its ideas are in the big picture (B132), and Back leads here again.
  await press("See its ideas in the big picture");
  await expect(d.locator(".idea-card")).toContainText("Case sketch");
  await page.keyboard.press("Escape");
  // Escape in a field with the cursor in it leaves the page open.
  await d.getByLabel("Add to project").blur();
  await page.keyboard.press("Escape");
  await expect(projects(page)).toBeVisible();
  await expect(card).toBeFocused();
  await card.click();
  await expect(d.locator(".map-row")).toHaveCount(1);
});

test("areas open beside the map, quick add survives a conflict and Plan opens items", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  const d = view(page);
  const press = async (name: string) =>
    both(page).getByRole("button", { name, exact: true }).click();
  await projectLink(page, "All work");
  await press("New item");
  await issue(page).getByLabel("Title", { exact: true }).fill("Filter");
  await issue(page).getByRole("combobox", { name: "Type", exact: true }).selectOption("Epic");
  await press("Save");
  await press("New item");
  await issue(page).getByLabel("Title", { exact: true }).fill("Cutoff knob");
  await issue(page)
    .getByRole("combobox", { name: "Epic", exact: true })
    .selectOption({ label: "Filter" });
  await press("Save");
  await projectLink(page, "Overview");
  const area = d.getByRole("button", { name: "Filter", exact: true });
  await area.click();
  await expect(area).toHaveAttribute("aria-pressed", "true");
  await expect(d.getByRole("heading", { name: "Filter" })).toBeFocused();
  await expect(d.getByRole("region", { name: "Filter, Planned" })).toContainText("Cutoff knob");
  await d.getByLabel("Add to Filter").fill("Notch mode");
  await d.getByLabel("Add to Filter").press("Enter");
  await expect(d.getByRole("region", { name: "Filter, Ideas" })).toContainText("Notch mode");
  await expect(d.getByLabel("Add to Filter")).toHaveValue("");
  await d.getByRole("radio", { name: "Planned" }).check();
  await d.getByLabel("Add to Filter").fill("Wire jack");
  await press("Add");
  await expect(d.getByRole("region", { name: "Filter, Planned" })).toContainText("Wire jack");
  await expect(d.locator(".next-up")).toContainText("Wire jack");
  // Escape clears the area and returns to it; the next Escape goes Back.
  await d.getByRole("button", { name: "Close", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(d).toBeVisible();
  await expect(area).toBeFocused();
  await expect(area).toHaveAttribute("aria-pressed", "false");
  const other = await context.newPage();
  await other.goto("/");
  await openProject(other, "Pocket Synth");
  await other.getByLabel("Add to project").fill("From elsewhere");
  await other.getByLabel("Add to project").press("Enter");
  await expect(view(other).getByText("Added From elsewhere to Ideas.")).toBeVisible();
  await other.close();
  await d.getByLabel("Add to project").fill("Write manual");
  await press("Add");
  await expect(d.getByRole("alert")).toContainText(
    "Somebody changed this project just now, so nothing was saved.",
  );
  await expect(d.getByLabel("Add to project")).toHaveValue("Write manual");
  await press("Reload");
  await expect(d.getByRole("alert")).toBeHidden();
  await press("Add");
  await expect(d.locator(".next-up")).toContainText("Write manual");
  await projectLink(page, "Plan");
  const row = d.getByRole("row").filter({ hasText: "Filter" });
  await expect(row.getByRole("cell").nth(0)).toContainText("Notch mode");
  await expect(row.getByRole("cell").nth(1)).toContainText("Wire jack");
  await expect(d.getByRole("row").filter({ hasText: "Other" })).toContainText("Write manual");
  await expect(d.getByRole("row").filter({ hasText: "Other" })).toContainText("From elsewhere");
  await row.getByRole("button", { name: "Wire jack" }).click();
  await expect(d.getByRole("link", { name: "Plan" })).toHaveAttribute("aria-current", "page");
  await expect(issue(page).getByRole("heading", { level: 2 })).toHaveText("Wire jack");
  await issue(page).getByRole("button", { name: "Close" }).click();
  await expect(row.getByRole("button", { name: "Wire jack" })).toBeFocused();
  await row.getByRole("button", { name: "Filter" }).click();
  await expect(d.getByRole("heading", { name: "Filter" })).toBeFocused();
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await d.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test("issue keys show on work, copy as a branch, search and survive a prefix change", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await goTo(page, "Projects");
  const click = async (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("New project");
  await page.getByLabel("Title").fill("Studio clock");
  await click("Create project");
  await page.getByRole("button", { name: /Studio clock/ }).click();
  const d = view(page);
  await expect(d.locator(".project-bar .prefix")).toHaveText("SC");
  await projectLink(page, "All work");
  await click("New item");
  await issue(page).getByLabel("Title", { exact: true }).fill("Gear train");
  await click("Save");
  await fold(page, "Details");
  await expect(d.locator(".ticket").first()).toContainText("SC-1");
  await expect(issue(page).locator(".panel-head .key")).toHaveText("SC-1");
  await click("Copy branch name");
  await expect(issue(page)).toContainText("Copied sc-1-gear-train");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("sc-1-gear-train");
  await projectLink(page, "Details and locations");
  await click("Edit project");
  await page.getByLabel("Letters in front of the number").fill("clk");
  await click("Save changes");
  await expect(d.locator(".project-bar .prefix")).toHaveText("CLK");
  await projectLink(page, "History");
  await expect(d).toContainText("Key prefix · SC → CLK");
  await projectLink(page, "All work");
  await expect(d.locator(".ticket").first()).toContainText("CLK-1");
  // Sub-pages replace each other, so Escape returns to the overview, then Projects.
  await page.keyboard.press("Escape");
  await expect(d.getByRole("heading", { level: 1, name: "Studio clock" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(projects(page)).toBeVisible();
  await page.getByRole("searchbox").fill("sc-1");
  await expect(page.locator(".card")).toHaveCount(1);
  await page.getByRole("searchbox").fill("CLK-1");
  await expect(page.locator(".card")).toContainText("Studio clock");
  await page.getByRole("searchbox").fill("");
  await click("New project");
  await page.getByLabel("Title").fill("Spare clock");
  await page.getByLabel("Letters in front of the number").fill("sc");
  await click("Create project");
  await expect(page.getByRole("alert")).toContainText(
    "Another project has those letters, or had them before. Choose different ones.",
  );
  await page.getByLabel("Letters in front of the number").fill("");
  await click("Create project");
  await page.getByRole("button", { name: /Spare clock/ }).click();
  await expect(d.locator(".project-bar .prefix")).toHaveText("SCP");
});

test("owner accepts or drops what agents report and reorders Next up without changing priority", async ({
  page,
}) => {
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  const d = view(page);
  const press = async (name: string) =>
    both(page).getByRole("button", { name, exact: true }).click();
  const add = async (title: string) => {
    await d.getByLabel("Add to project").fill(title);
    await press("Add");
    await expect(d.getByLabel("Add to project")).toHaveValue("");
  };
  await d.getByRole("radio", { name: "Planned" }).check();
  for (const title of ["Cut panel", "Drill jacks", "Paint case"]) await add(title);
  await d.getByRole("radio", { name: "Idea" }).check();
  for (const title of ["Notch mode", "Wavefolder"]) await add(title);
  const rows = d.locator(".next-up li .next-main > span:first-child");
  await expect(rows).toHaveText(["Cut panel", "Drill jacks", "Paint case"]);
  await d.getByRole("button", { name: "Move Paint case up" }).focus();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveText(["Cut panel", "Paint case", "Drill jacks"]);
  // Synthetic reports of an agent, which wait for the owner while no other agent can sort them (B129): the browser demo has no agents to create them.
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem("hub.demo.v2") ?? "{}");
    for (const p of data.projects)
      for (const h of p.history)
        if (h.work?.type === "create" && ["Notch mode", "Wavefolder"].includes(h.work.item.title))
          Object.assign(h.work.item, {
            suggestion: "open",
            origin: "report",
            creator: { kind: "Agent", name: "Builder" },
          });
    localStorage.setItem("hub.demo.v2", JSON.stringify(data));
  });
  await page.reload();
  await openProject(page, "Pocket Synth");
  await expect(rows).toHaveText(["Cut panel", "Paint case", "Drill jacks"]);
  await expect(d.locator(".review-count")).toHaveText("2 to decide");
  await expect(d.locator(".suggestions li").first()).toContainText("reported by Builder");
  await press("Accept Notch mode");
  await expect(rows).toHaveText(["Cut panel", "Paint case", "Drill jacks", "Notch mode"]);
  await press("Drop Wavefolder");
  await expect(d.locator(".suggestions")).toHaveCount(0);
  await expect(d.locator(".project-triage").getByRole("status")).toHaveText(
    /^Dropped PS-\d+\. You'll find it in All work\.$/,
  );
  await projectLink(page, "All work");
  const ticket = d.locator(".ticket").filter({ hasText: "Wavefolder" });
  await expect(ticket).toContainText("Dropped");
  await ticket.click();
  await expect(issue(page).locator(".suggestion-row")).toContainText("You dropped this.");
  await press("Put back");
  await expect(ticket).toContainText("New");
  await press("Plan it");
  await expect(ticket).not.toContainText("New");
  await d.locator(".ticket").filter({ hasText: "Drill jacks" }).click();
  await expect(issue(page)).toContainText("Normal");
  await projectLink(page, "Overview");
  await expect(rows.last()).toHaveText("Wavefolder");
  await expect(d.locator(".suggestions")).toHaveCount(0);
});

test("project Back stays in reach while scrolling and returns to the card (B30)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 990, height: 540 });
  await page.goto("/");
  await goTo(page, "Projects");
  const d = view(page);
  const card = page.locator("main .card-open").filter({ hasText: "Pocket Synth" });
  await card.click();
  const back = d.getByRole("button", { name: "Back", exact: true });
  await expect(d.getByRole("heading", { level: 1, name: "Pocket Synth" })).toBeFocused();
  await page.screenshot({ path: "test-results/overview.png" });
  await back.click();
  await expect(d).toHaveCount(0);
  await expect(card).toBeFocused();
  await card.click();
  await projectLink(page, "Details and locations");
  await page.mouse.wheel(0, 4000);
  await expect(back).toBeInViewport();
  // Details is a step past the overview: Escape returns to its link, then to the card.
  await page.keyboard.press("Escape");
  await expect(d.getByRole("link", { name: "Details and locations" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(d).toHaveCount(0);
  await expect(card).toBeFocused();
});
test("menu, breadcrumb, palette and Back move between pages (B30, B58, W21)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.goto("/");
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  const inbox = entry(page, "Inbox");
  const list = projects(page);
  const synth = list.getByRole("button", { name: "Pocket Synth", exact: true });
  // Hub opens on the Inbox and leaves focus alone. The demo's sample question and check are counted in amber.
  await expect(view(page)).toHaveAccessibleName("Inbox");
  await expect(inbox).toHaveAttribute("aria-current", "page");
  await expectNeedYou(page, 2);
  await expect(inbox.locator("[data-tone=wait]:visible")).toHaveText("2");
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await goTo(page, "Projects");
  await synth.click();
  await expect(view(page)).toHaveAccessibleName("Pocket Synth");
  // A project belongs to Projects, in the menu and in its breadcrumb.
  await expect(inbox).not.toHaveAttribute("aria-current");
  await expect(entry(page, "Projects")).toHaveAttribute("aria-current", "true");
  await expect(crumbs.getByRole("listitem")).toHaveText(["Projects", "Pocket Synth"]);
  await expect(crumbs.getByRole("button")).toHaveText(["Projects"]);
  await expect(crumbs.getByRole("heading", { level: 1 })).toBeFocused();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  const input = palette.getByRole("combobox");
  await input.fill("oak");
  await input.press("Enter");
  await expect(view(page)).toHaveAccessibleName("Oak Workbench");
  await page.screenshot({ path: "test-results/shell.png" });
  await page.getByRole("button", { name: "Back" }).click();
  await expect(view(page)).toHaveAccessibleName("Pocket Synth");
  await page.keyboard.press("Escape");
  await expect(list).toBeVisible();
  await expect(synth).toBeFocused();

  // Items are found by key, and the palette offers no destructive command.
  await synth.click();
  await projectLink(page, "All work");
  await view(page).getByRole("button", { name: "New item" }).click();
  await issue(page).getByLabel("Title", { exact: true }).fill("Gear train");
  await issue(page).getByRole("button", { name: "Save" }).click();
  await expect(view(page).locator(".ticket").first()).toContainText("PS-1");
  await projectLink(page, "Details and locations");
  await page.keyboard.press("Control+k");
  await expect(input).toBeFocused();
  for (const command of ["Inbox", "Projects", "Issues", "Agents", "Messages", "Settings"])
    await expect(
      palette.getByRole("option", { name: new RegExp(`^${command}\\s*Command$`) }),
    ).toBeVisible();
  for (const unsafe of [/Delete/, /Move/, /Launch/, /Revoke/, /Grant/])
    await expect(palette.getByRole("option", { name: unsafe })).toHaveCount(0);
  await input.fill("ps-1");
  await expect(palette.getByRole("option").first()).toContainText("PS-1 Gear train");
  await page.screenshot({ path: "test-results/palette.png" });
  await input.press("Enter");
  await expect(palette).toHaveCount(0);
  await expect(view(page).getByRole("link", { name: "Details and locations" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(issue(page).locator(".panel-head .key")).toHaveText("PS-1");
  // The name it had before still finds Issues, which opens with nothing behind it.
  await page.keyboard.press("Control+k");
  await input.fill("all work");
  await expect(palette.getByRole("option", { name: /^Issues/ })).toBeVisible();
  await input.fill("issues");
  await input.press("ArrowDown");
  await input.press("ArrowUp");
  await input.press("Enter");
  await expect(view(page)).toHaveAccessibleName("Issues");
  await expect(view(page).getByRole("heading", { level: 1, name: "Issues" })).toBeFocused();
  await expect(crumbs).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Back" })).toHaveCount(0);
  await goTo(page, "Projects");
  await synth.click();
  await expect(view(page)).toHaveAccessibleName("Pocket Synth");
  // Ctrl+K right after choosing, before the dialog's close event arrives, opens a fresh palette.
  await page.keyboard.press("Control+k");
  await input.fill("ps-1");
  await expect(palette.getByRole("option").first()).toContainText("PS-1 Gear train");
  await input.evaluate((field) => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
  });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await expect(palette).toHaveCount(0);
  await expect(issue(page).locator(".panel-head .key")).toHaveText("PS-1");
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  await expect(view(page)).toHaveAccessibleName("Pocket Synth");
  // Escape closes More without going Back.
  const rest = moreButton(page);
  await rest.click();
  await expect(rest).toHaveAttribute("aria-expanded", "true");
  // The demo has no agents to run work with, so More doesn't offer to say how.
  await expect(menu(page).getByRole("list").getByRole("button")).toHaveText([
    "Workflows",
    "Projects to come back to",
  ]);
  await page.keyboard.press("Escape");
  await expect(rest).toHaveAttribute("aria-expanded", "false");
  await expect(rest).toBeFocused();
  await expect(view(page)).toHaveAccessibleName("Pocket Synth");

  // The Projects crumb opens Projects as the owner left it, with nothing behind it.
  await crumbs.getByRole("button", { name: "Projects" }).click();
  await expect(projects(page).getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
  await expect(synth).toBeFocused();
  await expect(page.getByRole("button", { name: "Back" })).toHaveCount(0);
  // / focuses the search there.
  await page.keyboard.press("/");
  await expect(projects(page).getByRole("searchbox")).toBeFocused();
  // On other pages, / and the search in the top bar open the palette.
  await goTo(page, "Inbox");
  await page.keyboard.press("/");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await topBar(page).getByRole("button", { name: "Search" }).click();
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expect(palette).toHaveCount(0);

  // The names its list had before still find the Inbox.
  for (const before of ["needs you", "requests", "triage"]) {
    await goTo(page, "Issues");
    await page.keyboard.press("Control+k");
    await input.fill(before);
    await expect(palette.getByRole("option").first()).toHaveText(/^Inbox/);
    await input.press("Enter");
    await expect(view(page)).toHaveAccessibleName("Inbox");
  }

  // Narrow windows keep one column, under the menu and the top bar.
  await page.setViewportSize({ width: 360, height: 740 });
  await goTo(page, "Projects");
  await list.getByRole("button", { name: "Macro Pad", exact: true }).click();
  await expect(view(page)).toHaveAccessibleName("Macro Pad");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.screenshot({ path: "test-results/shell-narrow.png" });
});
test("linked projects and their contents stay hidden until requested", async ({ page }) => {
  await page.goto("/");
  const d = page.getByRole("dialog");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Settings");
  await click("Find projects on this computer");
  await click("Look through sample folders");
  await d.getByLabel("Select Desk Lamp", { exact: true }).check();
  await click("Review import");
  await click("Import 1 project");
  await expect(d.getByText("Desk Lamp", { exact: true })).toHaveCount(0);
  await click("Look through sample folders");
  await d.getByLabel("Select Orbit Planner", { exact: true }).check();
  await d.getByLabel("Search folders").fill("Desk Lamp");
  await expect(d.locator(".scan-line")).toHaveCount(0);
  await d.getByLabel("Show what's in Hub already").check();
  await expect(d.locator(".scan-line").filter({ hasText: "In Hub already" })).toHaveCount(1);
  await expect(d.getByLabel("Select Desk Lamp", { exact: true })).toHaveCount(0);
  await click("Actions for Firmware");
  await click("This is a project");
  await d.getByLabel("Show what's in Hub already").uncheck();
  await expect(d.getByLabel("Select Firmware", { exact: true })).toBeVisible();
  await d.getByLabel("Search folders").fill("");
  await expect(d.getByLabel("Select Orbit Planner", { exact: true })).toBeChecked();
  await expect(d).toContainText("1 selected for import");
});

test("Agents shows live session requests and supports individual and total revocation", async ({
  page,
}) => {
  const { defaults } = await import("../packages/contracts/preferences");
  await page.addInitScript((prefs) => {
    const state: import("../packages/contracts/clients").AccessState = {
      grants: [],
      events: [],
      changes: 0,
    };
    Object.assign(window, {
      portfolio: {
        list: async () => ({ version: 2, projects: [] }),
        planning: async () => [],
        preferences: async () => prefs,
        discover: async () => ({ kind: "watches", roots: [] }),
        access: async (cmd: import("../packages/contracts/clients").Access) => {
          const now = Date.now();
          if (cmd.type === "session") {
            state.grants.push({ id: crypto.randomUUID(), name: cmd.name, started: now });
            const event: import("../packages/contracts/clients").Activity = {
              id: crypto.randomUUID(),
              name: cmd.name,
              action: "work · comment",
              project: "Pocket Synth",
              started: now,
              status: "Running",
            };
            state.events.unshift(event);
            setTimeout(() => {
              event.status = "Completed";
            }, 850);
          }
          if (cmd.type === "revoke")
            state.grants = state.grants.filter((g) => cmd.id && g.id !== cmd.id);
          return structuredClone(state);
        },
      },
    });
  }, defaults());
  await page.goto("/");
  await agentsPage(page, "Agent access");
  const d = page.getByRole("region", { name: "Agent access", exact: true });
  async function add(name: string) {
    await d.getByLabel("Agent name").fill(name);
    await d.getByRole("button", { name: "Give access…" }).click();
    await expect(d.getByRole("button", { name: "Take away access for " + name })).toBeVisible();
  }
  await add("Planner");
  await expect(d.locator("[data-result=Completed]")).toHaveText("Done");
  await add("Reviewer");
  await expect(d).toContainText("Running");
  await page.screenshot({ path: "test-results/agents.png" });
  // Back returns to the Inbox, where the menu counts the agent still at work.
  await page.keyboard.press("Escape");
  await expect(d).toHaveCount(0);
  await expect(view(page)).toHaveAccessibleName("Inbox");
  await expect(entry(page, "Agents")).toHaveAccessibleName("Agents, 1 working");
  await expect(settingsButton(page)).toBeFocused();
  await agentsPage(page, "Agent access");
  await d.getByRole("button", { name: "Take away access for Planner" }).click();
  await expect(d.getByRole("button", { name: "Take away access for Reviewer" })).toBeVisible();
  await expect(d.getByRole("button", { name: "Take away access for Planner" })).toHaveCount(0);
  await add("Assistant");
  await d.getByRole("button", { name: "Take access away from all" }).click();
  await expect(d.getByRole("button", { name: /^Take a/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(d).toHaveCount(0);
});

test("harness sessions are opt-in, read-only, surveyed on Sessions and Sources, and shown on the project page (B31)", async ({
  page,
}) => {
  const { defaults } = await import("../packages/contracts/preferences");
  const { readFileSync } = await import("node:fs");
  // Synthetic catalog (PS-1 Audio epic, PS-2 Filter sweep, FDL-1 Hinge) and a
  // synthetic Agent Lookout snapshot. No real harness, port or project.
  const { projects } = JSON.parse(
    readFileSync(new URL("./fixtures/harness-projects.json", import.meta.url), "utf8"),
  );
  await page.addInitScript(
    ({ prefs, projects }) => {
      const now = Date.now();
      type State = import("../packages/contracts/harness").HarnessState;
      const state: State = {
        enabled: false,
        port: 4777,
        platform: "linux",
        state: "off",
        sources: [],
        sessions: [],
        links: {},
        local: {
          enabled: false,
          decided: false,
          folders: { claude: "/home/owner/.claude", codex: "/home/owner/.codex" },
        },
        answering: {
          enabled: false,
          listening: false,
          install: [
            "claude plugin marketplace add '/home/owner/Project Hub/claude-plugin'",
            "claude plugin install project-hub@project-hub",
          ],
          uninstall: [
            "claude plugin uninstall project-hub@project-hub",
            "claude plugin marketplace remove project-hub",
          ],
        },
      };
      const calls: string[] = [];
      const saved: unknown[] = [];
      const yes = { level: "yes" as const };
      const quiet = {
        status: yes,
        needsYou: { level: "no" as const, reason: "Not recorded" },
        quietFor: { level: "partly" as const, reason: "Only while the log grows" },
      };
      Object.assign(window, {
        harnessCalls: calls,
        saved,
        portfolio: {
          list: async () => ({ version: 2, projects }),
          // Creating a project records the command; the fake answers with a fixture copy.
          save: async (command: { fields: { title: string } }) => {
            saved.push(command);
            const id = crypto.randomUUID();
            return {
              ok: true,
              project: {
                ...projects[1],
                id,
                title: command.fields.title,
                key: "TUN",
                locations: [],
              },
            };
          },
          planning: async () => [],
          preferences: async () => prefs,
          discover: async () => ({ kind: "watches", roots: [] }),
          access: async () => ({ grants: [], events: [], changes: 0 }),
          harness: async (cmd: import("../packages/contracts/harness").HarnessRequest) => {
            calls.push(cmd.type);
            if (cmd.type === "configure") {
              Object.assign(state, {
                enabled: cmd.enabled,
                port: cmd.port,
                state: cmd.enabled ? "ok" : "off",
                version: "0.2.32",
                checkedAt: now,
                generatedAt: now,
                sources: [
                  {
                    id: "claude-code",
                    label: "Claude Code",
                    state: "ok",
                    reportsWaits: true,
                    capabilities: { status: yes, needsYou: yes, quietFor: yes },
                  },
                  {
                    id: "codex",
                    label: "Codex",
                    state: "ok",
                    reportsWaits: false,
                    capabilities: quiet,
                  },
                  {
                    id: "codex-remote",
                    label: "Codex",
                    machine: "build-box",
                    state: "stale",
                    detail: "Read over SSH at 10:02",
                    advice: "Add the SSH key to keep reading",
                    reportsWaits: false,
                    capabilities: quiet,
                  },
                ],
                sessions: cmd.enabled
                  ? [
                      {
                        id: "claude-code:1",
                        source: "claude-code",
                        name: "Sweep agent",
                        cwd: "/work/synth",
                        branch: "ps-2-filter-sweep",
                        surface: "vscode",
                        status: "needs-you",
                        waitingReason: "permission",
                        waitingText: "Run: npm test",
                        startedAt: now - 3_600_000,
                        statusSince: now - 60_000,
                        stale: false,
                      },
                      {
                        id: "codex:2",
                        source: "codex",
                        name: '<img src=x onerror="window.pwned=1"> hinge',
                        cwd: null,
                        status: "working",
                        startedAt: now - 3_600_000,
                        statusSince: now - 3_000_000,
                        lastWriteAt: now - 720_000,
                        stale: false,
                      },
                      {
                        id: "codex:3",
                        source: "codex-remote",
                        machine: "build-box",
                        name: "Tuner idea",
                        cwd: "/remote/tuner",
                        status: "idle",
                        startedAt: now - 600_000,
                        statusSince: now - 120_000,
                        stale: false,
                      },
                    ]
                  : [],
              });
            }
            if (cmd.type === "local") {
              state.local = { ...state.local, enabled: cmd.enabled, decided: true };
              if (cmd.enabled) state.local.checkedAt = now;
              state.sources = [
                ...(cmd.enabled
                  ? [
                      {
                        id: "claude-code",
                        label: "Claude Code",
                        state: "ok",
                        local: true as const,
                        detail: "Reads /home/owner/.claude",
                        reportsWaits: true,
                        capabilities: { status: yes, needsYou: yes, quietFor: yes },
                      },
                    ]
                  : []),
                ...state.sources.filter(
                  (s) => !s.local && !(cmd.enabled && s.id === "claude-code"),
                ),
              ];
            }
            if (cmd.type === "answering" && state.answering)
              state.answering = {
                ...state.answering,
                enabled: cmd.enabled,
                listening: cmd.enabled,
              };
            if (cmd.type === "refresh") state.checkedAt = now + 1000;
            if (cmd.type === "link") {
              if (cmd.link) state.links[cmd.sessionId] = cmd.link;
              else delete state.links[cmd.sessionId];
            }
            return structuredClone(state);
          },
        },
      });
    },
    { prefs: defaults(), projects },
  );
  await page.goto("/");
  await agentsPage(page, "Claude Code and Codex sessions");
  const d = view(page);
  await expect(d).toHaveAccessibleName("Claude Code and Codex sessions");
  // B40: a one-time notice names the folders before Hub reads this computer.
  const notice = d.getByRole("region", { name: "Read sessions on this computer" });
  await expect(notice).toContainText("/home/owner/.claude");
  await expect(notice).toContainText("/home/owner/.codex");
  await notice.getByRole("button", { name: "Not now" }).click();
  await expect(d).toContainText("This is off. Hub reads nothing until you switch it on.");
  await expect(notice).toHaveCount(0);
  await d.getByRole("button", { name: "Choose where sessions come from" }).click();

  // B31 Sources: port, version, Read now, machine cards, capability reasons and link rules.
  const sources = d.getByRole("region", { name: "Sources" });
  await sources.getByRole("checkbox", { name: "Show sessions from Agent Lookout" }).check();
  await expect(sources).toContainText("Agent Lookout 0.2.32 answers on port 4777.");
  await sources.getByRole("button", { name: "Read now" }).click();
  await expect(sources.getByText("This is up to date.")).toBeVisible();
  const box = sources.getByRole("article", { name: "build-box, Codex" });
  await expect(box).toContainText("stale");
  await expect(box).toContainText("Read over SSH at 10:02");
  await expect(box).toContainText("Add the SSH key to keep reading");
  const caps = sources.getByRole("table", { name: "What Hub can see of each program" });
  const codex = caps.getByRole("row").filter({ hasText: "build-box" });
  await expect(codex.getByRole("cell").nth(1)).toHaveText("NoNot recorded");
  await expect(codex.getByRole("cell").nth(2)).toHaveText("PartlyOnly while the log grows");
  await expect(sources.locator(".link-rules")).toContainText(
    "By the issue number in the branch or the name1",
  );
  const computer = sources.getByRole("checkbox", {
    name: "Show Claude Code and Codex sessions from this computer",
  });
  await expect(computer).not.toBeChecked();
  await computer.check();
  await expect(sources.getByRole("list", { name: "This computer" })).toContainText(
    "Reads /home/owner/.claude",
  );
  await expect(caps.getByRole("row").filter({ hasText: "Claude Code" })).toHaveCount(1);
  // B41: answering shows the plugin commands to copy; Hub never runs them.
  const answers = sources.getByRole("region", { name: "Permission requests" });
  await expect(answers.getByLabel("Commands that install the plugin", { exact: true })).toHaveCount(
    0,
  );
  await answers
    .getByRole("checkbox", { name: "Answer Claude Code's permission requests in the Inbox" })
    .check();
  await expect(
    answers.getByLabel("Commands that install the plugin", { exact: true }),
  ).toContainText("claude plugin install project-hub@project-hub");
  await expect(answers).toContainText("This works while Hub is open.");
  await page.screenshot({ path: "test-results/sources.png" });

  // B31 Sessions: Needs you, then quiet sources labelled as unable to report waits, then the table.
  await d.getByRole("button", { name: "Back", exact: true }).click();
  await expect(d).toHaveAccessibleName("Claude Code and Codex sessions");
  const board = d.getByRole("region", { name: "Sessions" });
  const waits = board.getByRole("region", { name: /Waiting for you/ });
  await expect(waits).toContainText("Sweep agent");
  await expect(waits).toContainText("Waiting for you: permission");
  await expect(waits).toContainText("Run: npm test");
  await expect(waits).toContainText("PS-2, Pocket Synth");
  const quietList = board.getByRole("region", { name: /Quiet for 10 minutes/ });
  // A source that cannot report waits shows quiet time, never Needs you.
  await expect(quietList).toContainText("Working, quiet for 12 min");
  await expect(quietList).not.toContainText("Needs you");
  await expect(board.locator("img")).toHaveCount(0);
  const table = board.getByRole("table", { name: "All sessions" });
  await expect(table.locator("tr.group")).toHaveText(["Pocket Synth (1)", "Not linked (2)"]);
  await board.getByRole("combobox", { name: "Group by" }).selectOption("machine");
  await expect(table.locator("tr.group")).toHaveText(["build-box (1)", "This computer (2)"]);
  const name = '<img src=x onerror="window.pwned=1"> hinge';
  await table.getByRole("button", { name }).click();
  const details = board.getByRole("complementary", { name: "Session details" });
  await expect(details).toContainText("LinkedNo");
  await details
    .getByRole("combobox", { name: `Link ${name}` })
    .selectOption({ label: "FDL-1 Hinge" });
  await expect(details).toContainText("Yes, because you linked it");
  await page.screenshot({ path: "test-results/harness.png" });
  await details.getByRole("button", { name: `Remove the link of ${name}` }).click();
  await expect(details.getByRole("combobox")).toBeVisible();
  expect(await page.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined();

  // Create project… prefills only the title and links by hand; the remote folder is never stored.
  await table.getByRole("button", { name: "Tuner idea" }).click();
  await details.getByRole("button", { name: "Create project…" }).click();
  await expect(page.getByRole("dialog").getByLabel("Title")).toHaveValue("Tuner idea");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Create project", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(details).toContainText("Yes, because you linked it");
  const commands = await page.evaluate(() => JSON.stringify((window as { saved?: unknown }).saved));
  expect(commands).toContain("Tuner idea");
  expect(commands).not.toContain("/remote/tuner");
  expect(commands).not.toContain("build-box");
  expect(
    await page.evaluate(() => [
      ...new Set((window as unknown as { harnessCalls: string[] }).harnessCalls),
    ]),
  ).toEqual(["status", "local", "configure", "refresh", "answering", "link"]);
  await details.getByRole("button", { name: "Open project" }).click();
  await expect(view(page)).toHaveAccessibleName("Tuner idea");
  await view(page).locator(".crumbs").getByRole("button", { name: "Back" }).click();
  await expect(d).toHaveAccessibleName("Claude Code and Codex sessions");
  // Back on the Inbox, the session that needs you is a row, counted in the menu, that leads to Sessions.
  await page.keyboard.press("Escape");
  await openRow(page, "Sweep agent");
  await expect(row(page, "Sweep agent")).toHaveAttribute("data-word", "Session");
  await expect(pane(page)).toContainText("Run: npm test");
  await expectNeedYou(page, await rows(page).count());
  await bar(page).getByRole("button", { name: "See all sessions" }).click();
  await expect(board.getByRole("region", { name: /Waiting for you/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(title(page)).toHaveText("Sweep agent");
  await expect(row(page, "Sweep agent")).toBeFocused();
  // No agent's name covers it, so Agents lists the session itself. It waits for you, in amber.
  await goTo(page, "Agents");
  const session = agent(page, "Sweep agent");
  await expect(session).toContainText("PS-2 Filter sweep");
  await expect(session.locator("[data-tone=wait]")).toHaveText("Waiting for you");

  await openProject(page, "Pocket Synth");
  const p = page.getByRole("region", { name: "Pocket Synth" });
  // The session that needs you is in the strip, and its work's chip and In work row agree, both amber.
  await expect(p.getByRole("region", { name: "1 needs you here" })).toContainText(
    "Session PS-2 Sweep agent",
  );
  const sweep = p.locator(".map-row", { hasText: "Audio" }).locator(".chip");
  await expect(sweep).toHaveText([/PS-2.*Filter sweep.*Waiting for you: permission/]);
  await expect(sweep).toHaveAttribute("data-state", "waiting");
  await expect(sweep.locator("[data-tone=wait]")).toHaveText("Waiting for you: permission");
  const held = p.locator(".inwork-row", { hasText: "Filter sweep" });
  await expect(held).toContainText("Audio");
  await expect(held).toContainText("Sweep agent (agent)");
  await expect(held.locator("[data-tone=wait]")).toHaveText("Waiting for you: permission");
  // A linked session is shown on its work, not again as a loose session.
  await expect(p.getByRole("region", { name: "Sessions" })).toHaveCount(0);
  await page.screenshot({ path: "test-results/harness-project.png" });
  await held.getByRole("button", { name: /Filter sweep/ }).click();
  await expect(issue(page).getByRole("heading", { level: 2 })).toHaveText("Filter sweep");
  await projectLink(page, "All work");
  // B29: the linked session shows on its card and, read-only, in the inspector.
  const card = p.locator(".ticket", { hasText: "Filter sweep" });
  await expect(card.locator(".session-chip.wait")).toHaveText(
    "Claude Code · Waiting for you: permission",
  );
  await card.click();
  const inspector = await fold(page, "Sessions");
  await expect(inspector).toContainText("ps-2-filter-sweep");
  await expect(inspector).toContainText(
    "Yes, because its branch or name has the issue number in it",
  );
  await expect(inspector).toContainText("Run: npm test");
  await expect(inspector).toContainText("Answer it in VS Code.");
  await expect(inspector.getByRole("link")).toHaveCount(0);
  await p.getByRole("combobox", { name: "Rows" }).selectOption("holder");
  await expect(
    p.locator(".swimlane", { hasText: "Claude Code and Codex" }).locator(".ticket"),
  ).toHaveText([/Filter sweep/]);
  await page.screenshot({ path: "test-results/harness-work.png" });
});

test("portfolio table names attention, checks visible locations and keeps views on this device (B32)", async ({
  page,
}) => {
  const { defaults } = await import("../packages/contracts/preferences");
  const at = new Date(2026, 2, 14, 12);
  const loc = (path: string) => ({
    id: crypto.randomUUID(),
    kind: "folder",
    path,
    device: "D",
    platform: "win32",
    rootDevice: "D",
    fileId: crypto.randomUUID(),
  });
  type Raw = {
    id: string;
    title: string;
    status: string;
    revision: number;
    locations: ReturnType<typeof loc>[];
    history: Record<string, unknown>[];
  };
  const make = (title: string, over: Record<string, unknown> = {}): Raw => {
    const fields = { title, status: "Active", ...over };
    return {
      ...fields,
      id: crypto.randomUUID(),
      key: title.slice(0, 2).toUpperCase(),
      revision: 1,
      locations: [],
      history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: at.toISOString() }],
    } as Raw;
  };
  // A work item as the catalog records it (ADR 0026).
  const create = (p: Raw, title: string, id: string, dependencies: string[] = []): Raw => {
    const revision = p.revision + 1;
    const item = {
      kind: "Issue",
      title,
      description: "",
      parent: null,
      milestone: null,
      dependencies,
      lane: "Next",
      stage: "To do",
      start: null,
      due: null,
      assignee: null,
      worker: null,
      reviewer: null,
      id,
      revision,
      lease: null,
    };
    const last = p.history.at(-1)?.after;
    const entry = {
      revision,
      at: at.toISOString(),
      work: { type: "create", item },
      actor: "Owner",
      before: last,
      after: last,
    };
    return { ...p, revision, history: [...p.history, entry] };
  };
  const lampFolder = loc("D:\\Work\\Lamp");
  const synth = { ...make("Synth", { nextAction: "Buy knobs" }), locations: [loc("D:\\Synth")] };
  const lamp = { ...make("Lamp"), locations: [lampFolder] };
  const gate = crypto.randomUUID();
  let bench = make("Bench", { nextAction: "Sand top" });
  bench = create(bench, "Order parts", gate);
  bench = create(bench, "Assemble", crypto.randomUUID(), [gate]);
  const shelf = make("Shelf", { status: "Paused", nextAction: "Wait" });
  const filler = Array.from({ length: 30 }, (_, i) => ({
    ...make(`Filler ${String(i + 1).padStart(2, "0")}`, { nextAction: "Tidy" }),
    locations: [loc(`D:\\Filler ${i + 1}`)],
  }));
  const projects = [synth, lamp, bench, shelf, ...filler];
  const shelved = crypto.randomUUID();
  const prefs = {
    ...defaults(),
    retired: [{ group: "statuses", id: shelved, name: "Shelved", replacement: "Paused" }],
  };
  const views = [{ name: "Shelved work", view: "attention", query: "", status: shelved }];
  await page.clock.install({ time: at });
  await page.addInitScript(
    ({ projects, prefs, views, missing }) => {
      if (!localStorage.getItem("hub.views.v1"))
        localStorage.setItem("hub.views.v1", JSON.stringify(views));
      const calls: string[] = [];
      Object.assign(window, {
        calls,
        portfolio: {
          list: async () => ({ version: 2, projects }),
          planning: async () => [],
          preferences: async () => prefs,
          access: async () => null,
          usage: async () => 0,
          discover: async () => ({ kind: "watches", roots: [] }),
          checkLocations: async (id: string) => {
            calls.push(id);
            const p = projects.find((r) => r.id === id);
            return Object.fromEntries(
              (p?.locations ?? []).map((l: { id: string }) => [
                l.id,
                l.id === missing ? "missing" : "available",
              ]),
            );
          },
        },
      });
    },
    { projects, prefs, views, missing: lampFolder.id },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await goTo(page, "Projects");
  await page.getByRole("button", { name: "Table view" }).click();
  const rows = page.locator("main .portfolio-table tbody tr:not(.group)");
  await expect(rows).toHaveCount(24);
  const row = (title: string) => rows.filter({ has: page.getByRole("button", { name: title }) });

  // Next action falls back from Next up by key, to the project text, to none.
  await expect(row("Bench").locator(".next")).toHaveText(/BE-1\s+Order parts/);
  await expect(row("Synth").locator(".next")).toHaveText("Buy knobs");
  await expect(row("Lamp").locator(".next")).toContainText("No next action");
  // Each reason is named in the row.
  await expect(row("Lamp").getByRole("list", { name: "Needs attention" })).toHaveText(
    /Folder missing.*Nothing planned next/s,
  );
  await expect(row("Bench").getByRole("list", { name: "Needs attention" })).toHaveText(
    "Blocked work",
  );
  await expect(row("Synth").getByRole("list", { name: "Needs attention" })).toHaveCount(0);
  await expect(row("Lamp")).toContainText("1 missing");
  await expect(row("Synth")).toContainText("OK");
  await expect(row("Bench")).toContainText("1 blocked");

  // Only rows on screen are checked, each once, until a minute passes.
  const calls = () => page.evaluate(() => (window as unknown as { calls: string[] }).calls);
  const shownIds = projects
    .slice(0, 24)
    .filter((p) => p.locations.length)
    .map((p) => p.id);
  await expect.poll(async () => (await calls()).length).toBe(shownIds.length);
  expect(new Set(await calls())).toEqual(new Set(shownIds));
  // Rows not on screen are not checked, so the count says it may grow.
  await expect(
    page.getByRole("navigation", { name: "Project views" }).getByRole("button", {
      name: "Folder missing 1+",
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Show more/ }).click();
  await expect(rows).toHaveCount(34);
  await expect.poll(async () => (await calls()).length).toBe(shownIds.length + 10);
  await page.clock.runFor(30_000);
  expect((await calls()).length).toBe(shownIds.length + 10);
  await page.clock.runFor(31_000);
  await expect.poll(async () => (await calls()).length).toBe(2 * (shownIds.length + 10));

  // Built-in views count and keep their rows.
  const views_ = page.getByRole("navigation", { name: "Project views" });
  await expect(views_.getByRole("button", { name: "Needs attention 2" })).toBeVisible();
  await views_.getByRole("button", { name: "Folder missing 1" }).click();
  await expect(rows).toHaveCount(1);
  await views_.getByRole("button", { name: /^All/ }).click();

  // Space peeks, Escape closes the peek without leaving, Enter opens.
  await row("Lamp").getByRole("button", { name: "Lamp" }).focus();
  await page.keyboard.press("Space");
  const peek = page.getByRole("complementary", { name: "Peek · Lamp" });
  await expect(peek).toContainText("Folder missing");
  await expect(peek).toContainText("No next action");
  await page.keyboard.press("Escape");
  await expect(peek).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
  await expect(row("Lamp").getByRole("button", { name: "Lamp" })).toBeFocused();
  await row("Bench").getByRole("button", { name: "Bench" }).focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("complementary", { name: "Peek · Bench" })).toContainText(
    "BE-2 · Assemble",
  );
  await page.keyboard.press("Enter");
  await expect(view(page)).toHaveAccessibleName("Bench");
  await page.keyboard.press("Escape");

  // A saved view naming a retired status drops that filter and says so.
  const saved = page.getByRole("combobox", { name: "Saved views" });
  await saved.selectOption("Shelved work");
  await expect(page.getByRole("status").filter({ hasText: "Shelved" })).toContainText(
    "dropped the status “Shelved” filter",
  );
  await expect(views_.getByRole("button", { name: /Needs attention/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(rows).toHaveCount(2);
  // A new view stays in this browser across reloads.
  await page.getByRole("searchbox").fill("filler");
  await page.getByRole("button", { name: "Save view" }).click();
  await page.getByLabel("View name").fill("Fillers");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.reload();
  await goTo(page, "Projects");
  await page.getByRole("button", { name: "Table view" }).click();
  await page.getByRole("combobox", { name: "Saved views" }).selectOption("Fillers");
  await expect(page.getByRole("searchbox")).toHaveValue("filler");
  await expect(
    page.evaluate(() => JSON.parse(localStorage.getItem("hub.views.v1") ?? "[]").length),
  ).resolves.toBe(2);
  await page.screenshot({ path: "test-results/portfolio-table.png" });
});

test("card densities, status board and bulk changes save each project with a revision check (B33)", async ({
  page,
}) => {
  const { defaults } = await import("../packages/contracts/preferences");
  const at = "2026-03-14T12:00:00.000Z";
  const make = (title: string, status: string, locations: unknown[] = []) => {
    const fields = { title, status, key: title.slice(0, 2).toUpperCase() };
    return {
      ...fields,
      id: crypto.randomUUID(),
      revision: 1,
      locations,
      history: [{ before: null, after: fields, revision: 1, actor: "Owner", at }],
    };
  };
  const folder = {
    id: crypto.randomUUID(),
    kind: "folder",
    path: "D:\\Work\\Lamp",
    device: "D",
    platform: "win32",
    rootDevice: "D",
    fileId: crypto.randomUUID(),
  };
  const projects = [
    make("Lamp", "Active", [folder]),
    make("Clock", "Active"),
    make("Radio", "Planned"),
    make("Desk", "Active"),
  ];
  await page.addInitScript(
    ({ projects, prefs }) => {
      type P = {
        id: string;
        title: string;
        revision: number;
        locations: { id: string }[];
        history: unknown[];
      };
      const store = new Map<string, P>((projects as P[]).map((p) => [p.id, p]));
      // Someone else saved Radio after this window loaded it.
      const radio = projects[2] as P;
      store.set(radio.id, { ...radio, revision: 2 });
      const saves: { title: string; expected: number; status: string; priority?: string }[] = [];
      Object.assign(window, {
        saves,
        portfolio: {
          list: async () => ({ version: 2, projects }),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async (id: string) =>
            Object.fromEntries((store.get(id)?.locations ?? []).map((l) => [l.id, "available"])),
          access: async () => null,
          usage: async () => 0,
          discover: async () => ({ kind: "watches", roots: [] }),
          destinations: async () => ({
            kind: "places",
            places: [
              {
                location: {
                  ...(projects[0] as P).locations[0],
                  id: crypto.randomUUID(),
                  path: "F:\\Done",
                },
                name: "Archive",
                statuses: ["Completed", "Paused"],
                free: 2 ** 40,
              },
            ],
          }),
          save: async (cmd: {
            id: string;
            expectedRevision: number;
            fields: { title: string; status: string; priority?: string };
          }) => {
            const old = store.get(cmd.id) as P;
            saves.push({
              title: old.title,
              expected: cmd.expectedRevision,
              status: cmd.fields.status,
              priority: cmd.fields.priority,
            });
            if (old.revision !== cmd.expectedRevision) return { ok: false, reason: "conflict" };
            const revision = old.revision + 1;
            const next = {
              ...old,
              ...cmd.fields,
              revision,
              history: [
                ...old.history,
                {
                  before: null,
                  after: cmd.fields,
                  revision,
                  actor: "Owner",
                  at: new Date().toISOString(),
                },
              ],
            };
            store.set(next.id, next);
            return { ok: true, project: next };
          },
        },
      });
    },
    { projects, prefs: defaults() },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await goTo(page, "Projects");
  const saves = () =>
    page.evaluate(
      () =>
        (window as unknown as { saves: { title: string; status: string; priority?: string }[] })
          .saves,
    );
  const card = (title: string) =>
    page.locator("main .card-open").and(page.getByRole("button", { name: title, exact: true }));

  // Three densities; the choice stays in this browser.
  await expect(page.locator("main .card[data-density=L]")).toHaveCount(4);
  await expect(page.locator("main .card .art")).toHaveCount(4);
  await page.getByRole("button", { name: "Small cards" }).click();
  await expect(page.locator("main .card .art")).toHaveCount(0);
  await page.reload();
  await goTo(page, "Projects");
  await expect(page.getByRole("button", { name: "Small cards" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(card("Clock")).toContainText("Nothing planned next");
  await expect(card("Clock")).toContainText("0 open");

  // Arrow keys move by position; Space peeks and Escape returns to the card.
  await card("Lamp").focus();
  await page.keyboard.press("ArrowRight");
  await expect(card("Clock")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(card("Lamp")).toBeFocused();
  await page.keyboard.press("Space");
  const peek = page.getByRole("complementary", { name: "Peek · Lamp" });
  await expect(peek).toContainText("D:\\Work\\Lamp");
  await page.keyboard.press("Escape");
  await expect(peek).toHaveCount(0);
  await expect(card("Lamp")).toBeFocused();

  // Dragging to another status saves one project at the revision shown.
  await page.getByRole("button", { name: "Board view" }).click();
  const column = (name: string) => page.getByRole("region", { name, exact: true });
  await card("Clock").dragTo(column("Paused"));
  await expect(page.getByRole("status").filter({ hasText: "Moved Clock" })).toHaveText(
    "Moved Clock to Paused.",
  );
  await expect(column("Paused").locator(".card")).toContainText(["Clock"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The keyboard menu does the same, and offers the editor's folder move.
  await page.getByRole("combobox", { name: "Status of Lamp" }).selectOption("Completed");
  const move = page.getByRole("dialog", { name: "Move project folder" });
  await expect(move).toBeVisible();
  await move.getByRole("button", { name: "Keep here" }).click();
  await expect(column("Completed").locator(".card")).toContainText(["Lamp"]);
  // A project saved elsewhere since it loaded conflicts and stays put.
  await page.getByRole("combobox", { name: "Status of Radio" }).selectOption("Active");
  await expect(page.getByRole("alert")).toHaveText(
    "Radio changed elsewhere. Reload, then move it again.",
  );
  await expect(column("Planned").locator(".card")).toContainText(["Radio"]);
  expect(await saves()).toEqual([
    { title: "Clock", expected: 1, status: "Paused", priority: "Normal" },
    { title: "Lamp", expected: 1, status: "Completed", priority: "Normal" },
    { title: "Radio", expected: 1, status: "Active", priority: "Normal" },
  ]);

  // X and Shift-click select; bulk saves each project and names each one not saved.
  await card("Desk").focus();
  await page.keyboard.press("x");
  await card("Lamp").click({ modifiers: ["Shift"] });
  await card("Radio").click({ modifiers: ["Shift"] });
  await expect(page.getByRole("region", { name: "Change several projects" })).toContainText(
    "3 selected",
  );
  await expect(page.locator("main > .page")).toHaveCount(0);
  const bulk = page.getByRole("region", { name: "Change several projects" });
  await bulk.getByRole("combobox", { name: "Change" }).selectOption("Set priority");
  await bulk.getByRole("combobox", { name: "Value" }).selectOption("High");
  await bulk.getByRole("button", { name: "Change 3 projects" }).click();
  await expect(bulk.getByRole("status")).toHaveText(
    "Saved 2 of 3. Somebody changed 1 in the meantime.",
  );
  await expect(bulk.getByRole("list", { name: "Not saved" })).toHaveText(
    "Radio: somebody changed it in the meantime. Reload, then try again.",
  );
  // A bulk status change never offers a folder move, even for a linked folder.
  await bulk.getByRole("combobox", { name: "Change" }).selectOption("Set status");
  await bulk.getByRole("combobox", { name: "Value" }).selectOption("Paused");
  await bulk.getByRole("button", { name: "Change 3 projects" }).click();
  await expect(bulk.getByRole("status")).toHaveText(
    "Saved 2 of 3. Somebody changed 1 in the meantime.",
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(column("Paused").locator(".card")).toContainText(["Lamp", "Clock", "Desk"]);
  const later = (await saves()).slice(3);
  expect(later.map((s) => [s.title, s.status, s.priority])).toEqual([
    ["Lamp", "Completed", "High"],
    ["Radio", "Planned", "High"],
    ["Desk", "Active", "High"],
    ["Lamp", "Paused", "High"],
    ["Radio", "Paused", "Normal"],
    ["Desk", "Paused", "High"],
  ]);
  await page.screenshot({ path: "test-results/board.png" });
  await bulk.getByRole("button", { name: "Clear selection" }).click();
  await expect(bulk).toHaveCount(0);
});

test("the Inbox gathers held agent requests, reviews, handoffs and revisits, decided with keys (B34, B58, W22)", async ({
  page,
}) => {
  const { defaults } = await import("../packages/contracts/preferences");
  const at = new Date(2026, 2, 14, 12);
  const iso = (minutes: number) => new Date(at.getTime() + minutes * 60_000).toISOString();
  type Raw = {
    id: string;
    title: string;
    revision: number;
    fields: Record<string, unknown>;
    history: Record<string, unknown>[];
    [k: string]: unknown;
  };
  const make = (title: string, over: Record<string, unknown> = {}): Raw => {
    const fields = { title, status: "Active", key: title.slice(0, 2).toUpperCase(), ...over };
    return {
      ...fields,
      fields,
      id: crypto.randomUUID(),
      revision: 1,
      locations: [],
      history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: iso(-600) }],
    };
  };
  const item = (title: string, over: Record<string, unknown> = {}) => ({
    kind: "Issue",
    title,
    description: "",
    parent: null,
    milestone: null,
    dependencies: [],
    lane: "Now",
    stage: "To do",
    start: null,
    due: null,
    assignee: null,
    worker: null,
    reviewer: null,
    id: crypto.randomUUID(),
    revision: 1,
    lease: null,
    ...over,
  });
  const add = (p: Raw, work: Record<string, unknown>, minutes: number): Raw => {
    const revision = p.revision + 1;
    const w = work.item ? { ...work, item: { ...(work.item as object), revision } } : work;
    return {
      ...p,
      revision,
      history: [
        ...p.history,
        { revision, at: iso(minutes), actor: "Owner", before: p.fields, after: p.fields, work: w },
      ],
    };
  };
  const agent = { kind: "Agent", name: "Builder" };
  const filter = item("Filter sweep", { reviewer: { kind: "Human", name: "Owner" } });
  let synth = add(make("Synth"), { type: "create", item: filter }, -60);
  synth = add(
    synth,
    {
      type: "review",
      item: {
        ...filter,
        stage: "Review",
        worker: agent,
        lease: { client: "agent", until: iso(20) },
      },
      note: "Ready: resonance fixed",
    },
    -10,
  );
  const wire = item("Wire switch");
  let lamp = add(make("Lamp"), { type: "create", item: wire }, -90);
  lamp = add(
    lamp,
    {
      type: "handoff",
      item: { ...wire, stage: "Doing", worker: { kind: "Human", name: "Mika" } },
      note: "Needs a soldering iron",
    },
    -30,
  );
  // An agent sends work to Review with no reviewer named: it waits on the owner too (B58).
  const socket = item("Bulb socket");
  let desk = add(
    make("Desk", { revisitDate: "2026-03-14", nextAction: "Order bulbs" }),
    { type: "create", item: socket },
    -120,
  );
  desk = add(
    desk,
    {
      type: "review",
      item: { ...socket, stage: "Review", worker: { kind: "Agent", name: "Tester" } },
      note: "Socket wired",
    },
    -5,
  );
  const projects = [synth, lamp, desk].map(({ fields: _f, ...p }) => p);
  const pending = [
    {
      id: crypto.randomUUID(),
      agent: "Builder",
      action: "destinations · move",
      message: "Move this folder to Archive?",
      detail: "From D:\\Work\\Lamp\nTo F:\\Archive\\Lamp",
      projectId: lamp.id,
      project: "Lamp",
      created: at.getTime() - 3 * 60_000,
      expires: at.getTime() + 7 * 60_000,
      confirming: false,
    },
    {
      id: crypto.randomUUID(),
      agent: "Tester",
      action: "launch · run",
      message: "Run this file check once?",
      detail: "npm test",
      projectId: null,
      project: null,
      created: at.getTime() - 60_000,
      expires: at.getTime() + 9 * 60_000,
      confirming: false,
    },
  ];
  await page.clock.install({ time: at });
  await page.addInitScript(
    ({ projects, prefs, pending, fields }) => {
      const calls: unknown[] = [];
      let held = [...pending];
      let prompts = 0;
      const state = () => ({ pending: held });
      Object.assign(window, {
        calls,
        portfolio: {
          list: async () => ({ version: 2, projects }),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
          access: async () => null,
          usage: async () => 0,
          discover: async () => ({ kind: "watches", roots: [] }),
          inbox: async (req: { type: string; id?: string; comment?: string }) => {
            calls.push(req);
            if (req.type === "approve") {
              // The owner cancels the first native confirmation, then confirms.
              if (++prompts === 1) return { state: state(), outcome: "cancelled" };
              held = held.filter((r) => r.id !== req.id);
              return { state: state(), outcome: "approved" };
            }
            if (req.type === "deny") {
              held = held.filter((r) => r.id !== req.id);
              return { state: state(), outcome: "denied" };
            }
            return { state: state() };
          },
          work: async (cmd: {
            projectId: string;
            expectedRevision: number;
            action: { type: string; date?: string; id?: string; note?: string };
          }) => {
            calls.push(cmd.action);
            const p = projects.find((r) => r.id === cmd.projectId) as (typeof projects)[number];
            if (cmd.action.type === "close") return { ok: false, reason: "claimed" };
            const revision = p.revision + 1;
            const before = fields[p.id];
            const after =
              cmd.action.type === "snooze" ? { ...before, revisitDate: cmd.action.date } : before;
            const last = [...p.history].reverse().find((h) => (h as { work?: unknown }).work) as {
              work: { item: unknown };
            };
            const work =
              cmd.action.type === "snooze"
                ? { type: "snooze", date: cmd.action.date }
                : { type: "comment", item: last.work.item, note: cmd.action.note };
            const next = {
              ...p,
              ...after,
              revision,
              history: [
                ...p.history,
                { revision, at: new Date().toISOString(), actor: "Owner", before, after, work },
              ],
            };
            projects.splice(projects.indexOf(p), 1, next);
            return { ok: true, project: next };
          },
        },
      });
    },
    {
      projects,
      prefs: defaults(),
      pending,
      fields: Object.fromEntries([synth, lamp, desk].map((p) => [p.id, p.fields])),
    },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const calls = () => page.evaluate(() => (window as unknown as { calls: unknown[] }).calls);
  // Hub opens on the Inbox: two requests, two reviews, a handoff and a revisit, counted in amber.
  const count = entry(page, "Inbox");
  await expect(count).toHaveAccessibleName(needYou(6));
  await expect(count.locator("[data-tone=wait]:visible")).toHaveCSS(
    "background-color",
    "rgb(242, 181, 68)",
  );
  await expect(waits(page)).toHaveText("6 waiting for you");
  // What stops an agent comes first, then the rest, oldest first.
  await expect(rows(page)).toHaveText([
    /Allow.*Move this folder to Archive\?.*Lamp.*3 min/s,
    /Allow.*Run this file check once\?.*1 min/s,
    /Decide.*Desk.*Desk/s,
    /Handoff.*Wire switch.*Lamp/s,
    /Check.*Filter sweep.*Synth/s,
    /Check.*Bulb socket.*Desk/s,
  ]);
  // A row opens beside the list and keeps the focus.
  await openRow(page, "Move this folder to Archive");
  await expect(row(page, "Move this folder to Archive")).toBeFocused();
  await expect(pane(page)).toContainText("From D:\\Work\\Lamp");
  await expect(pane(page)).toContainText("Builder");
  await page.screenshot({ path: "test-results/inbox.png" });
  const inbox = view(page);
  const said = (text: string) => inbox.getByRole("status").filter({ hasText: text });

  // a goes to the answer. Hub confirms it in a window of its own, and cancelling there keeps the
  // request waiting.
  await page.keyboard.press("a");
  const approve = bar(page).getByRole("button", { name: "Allow…", exact: true });
  await expect(approve).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    said("You didn't confirm it, so nothing happened. The request is still waiting for you."),
  ).toBeVisible();
  await expect(rows(page)).toHaveCount(6);
  await approve.click();
  await expect(said("You allowed it. The agent goes ahead now.")).toBeVisible();
  await expect(rows(page)).toHaveCount(5);

  // The next one is open. d starts a denial with an optional comment for the agent.
  await expect(title(page)).toHaveText("Run this file check once?");
  await expect(pane(page)).toContainText("npm test");
  await page.keyboard.press("d");
  await expect(pane(page).getByLabel("Comment for the agent (optional)")).toBeFocused();
  await page.keyboard.type("Use the fake runner");
  await bar(page).getByRole("button", { name: "Deny", exact: true }).click();
  await expect(said("You said no, and the agent knows.")).toBeVisible();
  await expectNeedYou(page, 4);
  expect((await calls()).filter((c) => (c as { type: string }).type !== "list")).toEqual([
    { type: "approve", id: pending[0]?.id },
    { type: "approve", id: pending[0]?.id },
    { type: "deny", id: pending[1]?.id, comment: "Use the fake runner" },
  ]);

  // A claimed item can't be closed from here, and the reason is given.
  await openRow(page, "Filter sweep");
  await page.keyboard.press("a");
  await page.keyboard.press("Enter");
  await expect(
    said(
      "Nothing was saved, because Builder is working on SY-1 right now. Wait until Builder is done, or open SY-1 and take it from Builder first.",
    ),
  ).toBeVisible();
  await page.keyboard.press("d");
  await page.keyboard.type("Add a test");
  await bar(page).getByRole("button", { name: "Send back" }).click();
  await expect(said("You sent back SY-1.")).toBeVisible();

  // j and k go through the list, and what is open goes with them.
  await openRow(page, "Desk");
  await page.keyboard.press("j");
  await expect(row(page, "Wire switch")).toBeFocused();
  await expect(pane(page)).toContainText("Needs a soldering iron");
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await expect(row(page, "Bulb socket")).toBeFocused();
  await expect(pane(page)).toContainText("Socket wired");
  for (let i = 0; i < 3; i++) await page.keyboard.press("k");
  await expect(title(page)).toHaveText("Look at Desk again");
  await expect(pane(page)).toContainText("Order bulbs");
  await page.keyboard.press("e");
  await expect(said("Hub asks you about “Desk” again in 7 days.")).toBeVisible();
  await expect(row(page, "Order bulbs")).toHaveCount(0);
  expect(
    (await calls())
      .filter((c) => !("type" in (c as object)) || (c as { type: string }).type !== "list")
      .slice(3),
  ).toEqual([
    // Accepting and sending back are one write each and resend none of the item (B73).
    { type: "close", id: expect.any(String) },
    { type: "return", id: expect.any(String), note: "Changes requested: Add a test" },
    { type: "snooze", date: "2026-03-21" },
  ]);
  // The handoff leads to its item beside the Inbox, and Escape gives the row back.
  await openRow(page, "Wire switch");
  await page.keyboard.press("a");
  await page.keyboard.press("Enter");
  await expect(issue(page).getByRole("button", { name: "Open Lamp" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  await expect(title(page)).toHaveText("Wire switch");
});

test("the context folder is off by default, warns about synced folders and lists files left alone (B42)", async ({
  page,
}) => {
  const { defaults } = await import("../packages/contracts/preferences");
  const { readFileSync } = await import("node:fs");
  const { projects } = JSON.parse(
    readFileSync(new URL("./fixtures/harness-projects.json", import.meta.url), "utf8"),
  );
  // A fake desktop bridge: no real folder is written.
  await page.addInitScript(
    ({ prefs, projects }) => {
      type State = import("../packages/contracts/context").ContextState;
      const state: State = {
        enabled: false,
        folder: "/home/owner/Project Hub",
        excluded: [],
        edited: [],
        drops: [],
        skipped: [],
      };
      const calls: unknown[] = [];
      Object.assign(window, {
        contextCalls: calls,
        portfolio: {
          list: async () => ({ version: 2, projects }),
          planning: async () => [],
          preferences: async () => prefs,
          discover: async () => ({ kind: "watches", roots: [] }),
          access: async () => ({ grants: [], events: [], changes: 0 }),
          context: async (cmd: import("../packages/contracts/context").ContextRequest) => {
            calls.push(cmd);
            if (cmd.type === "choose")
              return { state: structuredClone(state), chosen: "/Users/owner/Dropbox/Hub" };
            if (cmd.type === "configure") {
              Object.assign(state, { enabled: cmd.enabled, folder: cmd.folder, writtenAt: 1 });
              if (cmd.folder.includes("Dropbox")) state.synced = "Dropbox";
              else delete state.synced;
              state.edited = cmd.enabled ? ["NOW.md"] : [];
            }
            if (cmd.type === "exclude")
              state.excluded = cmd.excluded
                ? [...state.excluded, cmd.projectId]
                : state.excluded.filter((id) => id !== cmd.projectId);
            return { state: structuredClone(state) };
          },
        },
      });
    },
    { prefs: defaults(), projects },
  );
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.goto("/");
  await click("Settings");
  await click("Context folder");
  const panel = page.getByRole("region", { name: "Context folder" });
  await expect(panel.getByRole("checkbox", { name: "Keep a context folder" })).not.toBeChecked();
  await expect(panel).toContainText(
    "Agents that you've given access don't need it, since Hub tells them the same and more. You'll usually need only one of the two.",
  );
  await expect(panel.getByLabel("Folder", { exact: true })).toHaveValue("/home/owner/Project Hub");
  await panel.getByRole("button", { name: "Choose…" }).click();
  await expect(panel.getByLabel("Folder", { exact: true })).toHaveValue("/Users/owner/Dropbox/Hub");
  await panel.getByRole("checkbox", { name: "Keep a context folder" }).check();
  await expect(panel).toContainText("This folder is in Dropbox.");
  await expect(panel.getByRole("list", { name: "Files Hub left alone" })).toContainText("NOW.md");
  const projectsList = panel.getByRole("list", { name: "Projects in the folder" });
  await projectsList.getByRole("checkbox", { name: "Fold Desk Lamp" }).uncheck();
  await expect(panel.getByRole("status")).toHaveText("Fold Desk Lamp is left out.");
  await page.screenshot({ path: "test-results/context-folder.png" });
  const calls = await page.evaluate(
    () => (window as unknown as { contextCalls: { type: string }[] }).contextCalls,
  );
  // The inbox also polls the status for dropped notes (B43).
  expect(calls.map((c) => c.type)).toContain("status");
  expect(calls.map((c) => c.type).filter((t) => t !== "status")).toEqual([
    "choose",
    "configure",
    "exclude",
  ]);
});

test("notes dropped in the context folder wait on the Inbox as unverified handoffs (B43, B58)", async ({
  page,
}) => {
  const { defaults } = await import("../packages/contracts/preferences");
  const { readFileSync } = await import("node:fs");
  const { projects } = JSON.parse(
    readFileSync(new URL("./fixtures/harness-projects.json", import.meta.url), "utf8"),
  );
  const [first, second] = projects as [
    { id: string; title: string },
    { id: string; title: string },
  ];
  // A fake desktop bridge with two synthetic notes; no folder is read.
  await page.addInitScript(
    ({ prefs, projects, first, second }) => {
      type State = import("../packages/contracts/context").ContextState;
      const state: State = {
        enabled: true,
        folder: "/home/owner/Project Hub",
        excluded: [],
        edited: [],
        drops: [
          {
            id: "a".repeat(32),
            projectId: first.id,
            project: first.title,
            file: "ideas.md",
            text: '# Case ideas\n<img src=x onerror="window.hacked=1">',
            size: 48,
            receivedAt: Date.now() - 120_000,
          },
          {
            id: "b".repeat(32),
            projectId: second.id,
            project: second.title,
            file: "notes.txt",
            text: "Nothing useful",
            size: 14,
            receivedAt: Date.now() - 60_000,
          },
        ],
        skipped: ["projects/X/handoffs/huge.md"],
      };
      const calls: unknown[] = [];
      Object.assign(window, {
        contextCalls: calls,
        portfolio: {
          list: async () => ({ version: 2, projects }),
          planning: async () => [],
          preferences: async () => prefs,
          discover: async () => ({ kind: "watches", roots: [] }),
          access: async () => ({ grants: [], events: [], changes: 0 }),
          context: async (cmd: import("../packages/contracts/context").ContextRequest) => {
            if (cmd.type !== "status") calls.push(cmd);
            if (cmd.type === "accept" || cmd.type === "dismiss") {
              state.drops = state.drops.filter((d) => d.id !== cmd.id);
              return {
                state: structuredClone(state),
                outcome: cmd.type === "accept" ? "accepted" : "dismissed",
              };
            }
            return { state: structuredClone(state) };
          },
        },
      });
    },
    { prefs: defaults(), projects, first, second },
  );
  await page.goto("/");
  // Each note is a row of the Inbox, by nobody Hub knows.
  await inboxKind(page).selectOption("New");
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, "notes.txt")).toBeVisible();
  const detail = await openRow(page, "ideas.md");
  await expect(row(page, "ideas.md")).toBeFocused();
  await expect(detail).toContainText("Hub doesn't know who wrote this note.");
  await moreAbout(page);
  await expect(detail).toContainText(
    "Accept makes a new issue from this note. Either way, the file moves to the folder “done”.",
  );
  // What it says is text as it was written, and nothing of it is an element (W22).
  const note = detail.locator(".ip-scroll");
  await expect(note).toContainText("# Case ideas");
  await expect(note.getByRole("heading", { name: "Case ideas" })).toHaveCount(0);
  await expect(note).toContainText('<img src=x onerror="window.hacked=1">');
  await expect(note.locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as { hacked?: number }).hacked)).toBeUndefined();
  await detail.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "You accepted the note. Its file is in the folder “done” now." }),
  ).toBeVisible();
  await expect(row(page, "ideas.md")).toHaveCount(0);
  // The next one is open already.
  await expect(title(page)).toHaveText("Note: notes.txt");
  await detail.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "You dismissed the note. Its file is in the folder “done” now." }),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/inbox-drops.png" });
  const calls = await page.evaluate(
    () => (window as unknown as { contextCalls: { type: string; id: string }[] }).contextCalls,
  );
  expect(calls).toEqual([
    { type: "accept", id: "a".repeat(32) },
    { type: "dismiss", id: "b".repeat(32) },
  ]);
});

test("a remembered desktop app shows its setup, which holds no secret, and revoking forgets it (B44)", async ({
  page,
}) => {
  const { defaults } = await import("../packages/contracts/preferences");
  await page.addInitScript((prefs) => {
    const state: import("../packages/contracts/clients").AccessState = {
      grants: [],
      events: [],
      changes: 0,
      script: "/Applications/Project Hub.app/Contents/Resources/client.cjs",
      runtime: "/Applications/Project Hub.app/Contents/MacOS/Project Hub",
    };
    const calls: unknown[] = [];
    Object.assign(window, {
      accessCalls: calls,
      portfolio: {
        list: async () => ({ version: 2, projects: [] }),
        planning: async () => [],
        preferences: async () => prefs,
        discover: async () => ({ kind: "watches", roots: [] }),
        access: async (cmd: import("../packages/contracts/clients").Access) => {
          if (cmd.type !== "status") calls.push(cmd);
          if (cmd.type === "remember")
            state.grants.push({
              id: "11111111-2222-4333-8444-555555555555",
              name: cmd.name,
              started: Date.now(),
              grantFile:
                "/Users/owner/Library/Application Support/Project Hub/agents/claude-11111111.grant",
            });
          if (cmd.type === "revoke")
            state.grants = state.grants.filter((g) => cmd.id && g.id !== cmd.id);
          return structuredClone(state);
        },
      },
    });
  }, defaults());
  await page.goto("/");
  await agentsPage(page, "Agent access");
  const d = page.getByRole("region", { name: "Agent access", exact: true });
  await d.getByLabel("Agent name").fill("Claude");
  await d.getByRole("combobox", { name: "Access" }).selectOption("remember");
  await expect(d).toContainText("You don't need to install Node or paste a key.");
  await d.getByRole("button", { name: "Give access…" }).click();
  await expect(d).toContainText("Claude stays connected from now on.");
  await expect(d).toContainText("Full access, stays connected");
  await d.getByText("Set up Claude").click();
  const claude = d.getByRole("figure", { name: "Setup for Claude desktop app" });
  await expect(claude).toContainText(
    '"command": "/Applications/Project Hub.app/Contents/MacOS/Project Hub"',
  );
  await expect(claude).toContainText('"ELECTRON_RUN_AS_NODE": "1"');
  await expect(claude).toContainText("claude-11111111.grant");
  await d.getByLabel("Codex app and CLI").check();
  const codex = d.getByRole("figure", { name: "Setup for Codex app and CLI" });
  await expect(codex).toContainText("[mcp_servers.project-hub]");
  await expect(d).toContainText("Add this to ~/.codex/config.toml, then restart the app.");
  await d.getByRole("button", { name: "Copy setup" }).click();
  await expect(d).toContainText("The setup is copied. There's nothing secret in it.");
  await page.screenshot({ path: "test-results/remembered-app.png" });
  await d.getByRole("button", { name: "Take away access for Claude" }).click();
  await expect(d.getByRole("button", { name: "Take away access for Claude" })).toHaveCount(0);
  const calls = await page.evaluate(
    () => (window as unknown as { accessCalls: unknown[] }).accessCalls,
  );
  expect(calls).toEqual([
    { type: "remember", name: "Claude" },
    { type: "setup", id: "11111111-2222-4333-8444-555555555555", host: "codex" },
    { type: "revoke", id: "11111111-2222-4333-8444-555555555555" },
  ]);
});

/** A synthetic project as the desktop bridge lists it, with its fields kept for new entries. */
type Raw = {
  id: string;
  revision: number;
  fields: Record<string, unknown>;
  history: Record<string, unknown>[];
  [k: string]: unknown;
};
/** Synthetic projects for the B58 pages, recorded as work entries minutes before or after `at`. */
function b58Kit(at: Date) {
  const iso = (minutes: number) => new Date(at.getTime() + minutes * 60_000).toISOString();
  const make = (title: string, over: Record<string, unknown> = {}): Raw => {
    const fields = { title, status: "Active", key: title.slice(0, 2).toUpperCase(), ...over };
    return {
      ...fields,
      fields,
      id: crypto.randomUUID(),
      revision: 1,
      locations: [],
      history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: iso(-6000) }],
    };
  };
  const item = (title: string, over: Record<string, unknown> = {}) => ({
    kind: "Issue",
    title,
    description: "",
    parent: null,
    milestone: null,
    dependencies: [],
    lane: "Now",
    stage: "To do",
    start: null,
    due: null,
    assignee: null,
    worker: null,
    reviewer: null,
    id: crypto.randomUUID(),
    revision: 1,
    lease: null,
    ...over,
  });
  /** Record a work entry; an agent's names the agent and, with a session, the session. */
  const add = (
    p: Raw,
    work: Record<string, unknown>,
    minutes: number,
    by?: { agent: string; session?: string },
  ): Raw => {
    const revision = p.revision + 1;
    const w = { ...work, item: { ...(work.item as object), revision } };
    const actor = by ? { actor: "Agent", ...by } : { actor: "Owner" };
    const entry = { revision, at: iso(minutes), ...actor, before: p.fields, after: p.fields };
    return { ...p, revision, history: [...p.history, { ...entry, work: w }] };
  };
  return { iso, make, item, add };
}

/** The desktop bridge with a synthetic catalog, held requests and one running agent request. */
async function stubDesktop(page: Page, at: Date, projects: Raw[], pending: unknown[] = []) {
  const { defaults } = await import("../packages/contracts/preferences");
  const list = projects.map(({ fields: _f, ...p }) => p);
  await page.clock.install({ time: at });
  await page.addInitScript(
    ({ projects, prefs, pending, now }) => {
      const calls: unknown[] = [];
      let paused = false;
      const events = [
        { id: "e1", name: "Builder", action: "work · claim", started: now, status: "Running" },
      ];
      const state = () => ({ grants: [], events, changes: 0, paused });
      Object.assign(window, {
        calls,
        portfolio: {
          list: async () => ({ version: 2, projects }),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
          usage: async () => 0,
          discover: async () => ({ kind: "watches", roots: [] }),
          inbox: async () => ({ state: { pending } }),
          access: async (req: { type: string; paused?: boolean }) => {
            if (req.type !== "status") calls.push(req);
            if (req.type === "pause") paused = !!req.paused;
            return state();
          },
        },
      });
    },
    { projects: list, prefs: defaults(), pending, now: at.getTime() },
  );
}

test("the Inbox shows what needs you, and Agents who works on what and who is stuck (B58, B131, W22)", async ({
  page,
}) => {
  const at = new Date(2026, 2, 14, 12);
  const { iso, make, item, add } = b58Kit(at);
  const builder = { kind: "Agent", name: "Builder" };
  const planner = { kind: "Agent", name: "Planner" };
  const asBuilder = { agent: "Builder", session: "s1" };
  // Synth: an agent review that names no reviewer, an issue whose task an agent works on,
  // a lapsed claim, work an agent closed today, an agent's report and planned work.
  const filter = item("Filter sweep");
  const tune = item("Tune resonance", { lane: "Next" });
  // Builder's own task under the owner's issue rolls up into it (B59).
  const measure = item("Measure", { kind: "Subtask", parent: tune.id, creator: builder });
  const jack = item("Wire jack");
  const topology = item("Pick topology");
  const report = item("Ladder variant", {
    ...{ lane: "Later", suggestion: "open", origin: "report", creator: planner },
  });
  const demo = item("Record demo");
  let synth = make("Synth");
  for (const i of [filter, tune]) synth = add(synth, { type: "create", item: i }, -300);
  synth = add(synth, { type: "create", item: measure }, -300, asBuilder);
  for (const i of [jack, topology]) synth = add(synth, { type: "create", item: i }, -300);
  synth = add(synth, { type: "create", item: report }, -30, { agent: "Planner" });
  synth = add(synth, { type: "create", item: demo }, -300);
  const lease = (minutes: number) => ({ client: "g1/s1", until: iso(minutes) });
  synth = add(
    synth,
    { type: "claim", item: { ...filter, stage: "Doing", worker: builder, lease: lease(-30) } },
    -60,
    asBuilder,
  );
  synth = add(
    synth,
    {
      type: "review",
      item: { ...filter, stage: "Review", worker: builder, lease: lease(20) },
      note: "Ready: resonance fixed\nDetails follow",
    },
    -10,
    asBuilder,
  );
  synth = add(
    synth,
    { type: "claim", item: { ...measure, stage: "Doing", worker: builder, lease: lease(27) } },
    -3,
    asBuilder,
  );
  synth = add(
    synth,
    {
      type: "claim",
      item: { ...jack, stage: "Doing", worker: planner, lease: { client: "g2", until: iso(-90) } },
    },
    -120,
    { agent: "Planner" },
  );
  synth = add(synth, { type: "edit", item: { ...topology, stage: "Done" } }, -600, asBuilder);
  // Lamp: paused with a revisit due today, and work an agent handed to a person.
  const bulbs = item("Order bulbs");
  let lamp = make("Lamp", { status: "Paused", revisitDate: "2026-03-14" });
  lamp = add(lamp, { type: "create", item: bulbs }, -300);
  lamp = add(
    lamp,
    {
      type: "claim",
      item: { ...bulbs, stage: "Doing", worker: planner, lease: { client: "g2", until: iso(-10) } },
    },
    -40,
    { agent: "Planner" },
  );
  lamp = add(
    lamp,
    {
      type: "handoff",
      item: { ...bulbs, stage: "Doing", worker: { kind: "Human", name: "Mika" } },
      note: "Needs a soldering iron",
    },
    -30,
    { agent: "Planner" },
  );
  const pending = [
    {
      id: crypto.randomUUID(),
      agent: "Builder",
      action: "destinations · move",
      message: "Move this folder to Archive?",
      detail: "From D:\\Work\\Lamp\nTo F:\\Archive\\Lamp",
      projectId: lamp.id,
      project: "Lamp",
      created: at.getTime() - 3 * 60_000,
      expires: at.getTime() + 7 * 60_000,
      confirming: false,
    },
  ];
  await stubDesktop(page, at, [synth, lamp], pending);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  // Hub opens on the Inbox. The menu counts the same needs and says who is stuck, amber only on
  // the needs.
  const now = view(page);
  await expect(waits(page)).toHaveText("5 waiting for you");
  const home = entry(page, "Inbox");
  await expect(home).toHaveAccessibleName(needYou(5));
  await expect(home.locator("[data-tone=wait]:visible")).toHaveText("5");
  await expect(entry(page, "Agents")).toHaveAccessibleName("Agents, 2 stuck");

  // Every kind in one list, with a filter that names the kinds there are.
  await expect(inboxKind(page).locator("option")).toHaveText([
    "Every kind",
    "Decide",
    "Check",
    "New",
    "Allow",
    "Handoff",
  ]);
  await expect(rows(page)).toHaveText([
    /Allow.*Move this folder to Archive\?.*Lamp.*3 min/s,
    /Decide.*Lamp.*Lamp/s,
    /Handoff.*Order bulbs.*Lamp.*30 min/s,
    /New.*Ladder variant.*Synth.*30 min/s,
    /Check.*Filter sweep.*Synth.*10 min/s,
  ]);
  await page.screenshot({ path: "test-results/now.png", fullPage: true });
  await expect(title(page)).toHaveText("Move this folder to Archive?");
  await openRow(page, "Filter sweep");
  await expect(pane(page)).toContainText("Ready: resonance fixed");
  await expect(pane(page)).toContainText("SY-1");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(title(page)).toHaveText("Order bulbs");
  await expect(row(page, "Order bulbs")).toBeFocused();
  await expect(pane(page)).toContainText("Needs a soldering iron");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(row(page, "Filter sweep")).toBeFocused();
  await inboxKind(page).selectOption("Check");
  await expect(rows(page)).toHaveCount(1);
  await expect(waits(page)).toHaveText("1 of 5 waiting for you");
  await inboxKind(page).selectOption("Every kind");
  await expect(rows(page)).toHaveCount(5);

  // Agents says who works on what and who is stuck, in words. Builder waits for the approval.
  await goTo(page, "Agents");
  await expect(groups(page)).toHaveText(["Stuck (2)"]);
  await expect(agents(page)).toHaveText([
    "Overview",
    // Neither is connected here, so neither can go on.
    /Builder Waiting for you no access to its work SY-1 Filter sweep\s*\+1 Model unknown, no coordinator 3 min/s,
    /Planner Stopped reporting no access to its work SY-4 Wire jack Model unknown, no coordinator 2 h/s,
  ]);
  const amber = "rgb(122, 70, 0)";
  const onAgents = "rgb(138, 75, 0)";
  await expect(agents(page).getByText("Waiting for you")).toHaveCSS("color", onAgents);
  await expect(agents(page).getByText("Stopped reporting")).not.toHaveCSS("color", onAgents);
  // Each piece of its work says how it stands: one with you to check, one with a task under it.
  await openAgent(page, "Builder");
  const works = agentsPart(page, "Working on").getByRole("article");
  await expect(works).toHaveText([
    /SY-1 Filter sweep.*Waiting for you.*10 min.*Sent it.*Ready: resonance fixed/s,
    /SY-2 Tune resonance.*Agents' own issues: 0 of 1 done/s,
  ]);
  await expect(works.getByText("Waiting for you")).toHaveCSS("color", onAgents);
  const strays = (root: Locator, ...more: string[]) =>
    root.evaluate(
      (el, tints) =>
        [...el.querySelectorAll("*")]
          .filter((e) => {
            const s = getComputedStyle(e);
            const tinted = [s.color, s.backgroundColor].some((c) => tints.includes(c));
            return tinted && !e.closest("[data-tone=wait]");
          })
          .map((e) => e.outerHTML.slice(0, 80)),
      ["rgb(122, 70, 0)", "rgb(253, 241, 223)", "rgb(242, 181, 68)", ...more],
    );
  expect(await strays(view(page), onAgents)).toEqual([]);

  // Projects counts the same, on its cards and in its table (B88).
  await goTo(page, "Projects");
  const card = (title: string) => page.locator(".card", { hasText: title }).locator(".card-meta");
  await expect(card("Lamp")).toContainText("3 waiting for you");
  await expect(card("Synth")).toContainText("2 waiting for you");
  await expect(card("Synth").getByText("2 waiting for you")).toHaveCSS("color", amber);
  await page.screenshot({ path: "test-results/portfolio-needs.png", fullPage: true });
  await page.getByRole("button", { name: "Table view" }).click();
  await expect(page.getByRole("row", { name: /Lamp/ })).toContainText("3 waiting for you");

  // Pausing is not amber; nothing is amber except what waits on you, on a page or in the menu.
  await command(page, "Pause all agents");
  await expect(entry(page, "Agents")).toHaveAccessibleName("Agents, paused");
  expect(await page.evaluate(() => (window as unknown as { calls: unknown[] }).calls)).toEqual([
    { type: "pause", paused: true },
  ]);
  await goTo(page, "Inbox");
  await expect(rows(page)).toHaveCount(5);
  for (const root of [now, menu(page), topBar(page)]) expect(await strays(root)).toEqual([]);
  await expect(menu(page).locator("[data-tone=wait]:visible").first()).toBeVisible();

  // One column at 360 pixels, where an agent takes the place of the list.
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.screenshot({ path: "test-results/now-narrow.png", fullPage: true });
  await goTo(page, "Agents");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await openedPane(page).getByRole("button", { name: "Back to the list" }).click();
  await expect(openedPane(page)).toHaveCount(0);
  await openAgent(page, "Planner");
  await expect(agents(page)).toHaveCount(0);
  await expect(agentsPart(page, "Was working on")).toContainText(
    "Planner hasn't reported on this for 2 hours.",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.screenshot({ path: "test-results/agents-narrow.png", fullPage: true });
});

/**
 * Synth for the project page (B58, B59): an agent review, the owner's issue Tune resonance with the
 * owner's own subtask Log readings and Builder's task Measure, blocked and planned work, a person's
 * work, an agent's report, an idea of the owner's and finished work; and one held request.
 */
function projectSynth(at: Date) {
  const { iso, make, item, add } = b58Kit(at);
  const builder = { kind: "Agent", name: "Builder" };
  const asBuilder = { agent: "Builder", session: "s1" };
  // Synth: an agent review, an issue whose task an agent works on, blocked and planned work,
  // a person's work, an agent's report, an idea of the owner's and finished work.
  const sound = item("Sound", { kind: "Epic" });
  const filter = item("Filter sweep", {
    parent: sound.id,
    description: "Sweeps the **cutoff**.\n\n- Slow\n- Fast",
  });
  const tune = item("Tune resonance", { parent: sound.id });
  const log = item("Log readings", { kind: "Subtask", parent: tune.id });
  const wire = item("Wire jack", { parent: sound.id, dependencies: [tune.id] });
  const knobs = item("Pick knobs");
  const paint = item("Paint case", { stage: "Doing", worker: { kind: "Human", name: "Sam" } });
  const sketch = item("Case sketch", { lane: "Later", suggestion: "parked" });
  const old = item("Old knob", { parent: sound.id, stage: "Done" });
  let synth = make("Synth");
  for (const i of [sound, filter, tune, log, wire, knobs, paint, sketch, old])
    synth = add(synth, { type: "create", item: i }, -300);
  const measure = item("Measure", { kind: "Subtask", parent: tune.id, creator: builder });
  synth = add(synth, { type: "create", item: measure }, -50, asBuilder);
  const report = item("Ladder variant", {
    lane: "Later",
    suggestion: "open",
    origin: "report",
    creator: { kind: "Agent", name: "Planner" },
  });
  synth = add(synth, { type: "create", item: report }, -30, { agent: "Planner" });
  const lease = (minutes: number) => ({ client: "g1/s1", until: iso(minutes) });
  synth = add(
    synth,
    { type: "claim", item: { ...filter, stage: "Doing", worker: builder, lease: lease(-30) } },
    -60,
    asBuilder,
  );
  synth = add(
    synth,
    { type: "review", item: { ...filter, stage: "Review", worker: builder, lease: lease(20) } },
    -10,
    asBuilder,
  );
  synth = add(
    synth,
    { type: "claim", item: { ...measure, stage: "Doing", worker: builder, lease: lease(27) } },
    -3,
    asBuilder,
  );
  const pending = [
    {
      id: crypto.randomUUID(),
      agent: "Builder",
      action: "launch · run",
      message: "Run the tuner?",
      detail: "",
      projectId: synth.id,
      project: "Synth",
      created: at.getTime() - 2 * 60_000,
      expires: at.getTime() + 8 * 60_000,
      confirming: false,
    },
  ];
  return { synth, pending, make };
}

test("the project page shows what needs you here, its areas, what is in work and more (B58)", async ({
  page,
}) => {
  const at = new Date(2026, 2, 14, 12);
  const { synth, pending, make } = projectSynth(at);
  await stubDesktop(page, at, [synth, make("Lamp")], pending);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await openProject(page, "Synth");
  const d = view(page);
  await expect(d.getByRole("heading", { level: 1, name: "Synth" })).toBeFocused();
  await expect(d.locator(".project-bar")).toContainText("SY");
  await expect(d.locator(".project-bar")).toContainText("Active");

  // What needs you here, by the same rule and count as the Inbox.
  const strip = d.getByRole("region", { name: "3 need you here" });
  await expect(strip.getByRole("listitem")).toHaveText([
    "Approve Run the tuner?",
    "Review SY-2 Filter sweep",
    "Triage SY-11 Ladder variant",
  ]);
  // The kind sits outside the link, so the underline starts at the key or title.
  expect(
    await strip.getByRole("button").evaluateAll((links) => links.map((l) => l.textContent)),
  ).toEqual(["Run the tuner?", "SY-2 Filter sweep", "SY-11 Ladder variant"]);
  await strip.getByRole("button", { name: /Ladder variant/ }).click();
  // On its title, so that a second Enter reads it and never accepts it.
  await expect(d.getByRole("button", { name: "Ladder variant", exact: true })).toBeFocused();
  await strip.getByRole("button", { name: /Filter sweep/ }).click();
  await expect(title(page)).toHaveText("Filter sweep");
  await expect(row(page, "Filter sweep")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(strip.getByRole("button", { name: /Filter sweep/ })).toBeFocused();

  // Areas: open top-level work as chips, waiting first, with the stage in words.
  const map = d.getByRole("region", { name: "Areas" });
  await expect(map.locator(".section-head")).toContainText("1 of 6 done");
  await expect(map.locator(".map-row")).toHaveText([
    /Sound.*1 done.*SY-2.*Filter sweep.*Waiting for you.*SY-3.*Tune resonance.*Working.*SY-5.*Wire jack.*Blocked/s,
    /Other.*0 done.*SY-7.*Paint case.*Being worked on.*SY-6.*Pick knobs.*To do/s,
  ]);
  // Choosing a chip shows its detail beside the map; agent text is inert Markdown.
  const chip = map.getByRole("button", { name: /Filter sweep/ });
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  const detail = map.getByRole("region", { name: "SY-2 Filter sweep" });
  await expect(detail.getByRole("heading", { name: "SY-2 Filter sweep" })).toBeFocused();
  await expect(detail.locator(".work-stage")).toHaveText(
    "Waiting for you · Sound · Builder (agent)",
  );
  await expect(detail.locator(".description b")).toHaveText("cutoff");
  await expect(detail.getByRole("listitem")).toHaveText(["Slow", "Fast"]);
  await expect(detail).toContainText("No tasks.");
  await map.getByRole("button", { name: /Wire jack/ }).click();
  await expect(map.getByRole("region", { name: "SY-5 Wire jack" })).toContainText(
    /Blocked by.*SY-3.*Tune resonance.*Working/s,
  );
  await map.getByRole("button", { name: /Filter sweep/ }).click();
  // More hears Escape before the page: it closes and takes focus back, and the chip stays chosen.
  const more = moreButton(page);
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(more).toBeFocused();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(detail).toBeVisible();
  // Its panel, then Escape returns to the chosen chip's detail.
  await detail.getByRole("button", { name: "Open SY-2" }).click();
  await expect(d.getByRole("heading", { level: 1, name: "Synth" })).toBeVisible();
  await expect(issue(page).getByRole("heading", { level: 2 })).toHaveText("Filter sweep");
  await page.keyboard.press("Escape");
  await expect(detail.getByRole("button", { name: "Open SY-2" })).toBeFocused();
  // Escape clears the chip and returns to it; the next Escape goes Back.
  await page.keyboard.press("Escape");
  await expect(chip).toBeFocused();
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await expect(detail).toHaveCount(0);
  await expect(map.getByLabel("Add to project")).toBeVisible();

  // In work: agent and owner work with who holds it, tasks, last heard and state.
  const work = d.getByRole("region", { name: "In work" });
  await expect(work.locator(".inwork-row")).toHaveText([
    /SY-2 Filter sweep.*Sound.*Builder \(agent\).*session s1.*No agent tasks.*Heard 10 min ago.*Waiting for you/s,
    /SY-3 Tune resonance.*Sound.*Builder \(agent\).*session s1.*Agents' own issues: 0 of 1 done.*Heard 3 min ago.*Working/s,
    /SY-7 Paint case.*Other.*Sam.*No agent tasks.*Being worked on/s,
  ]);
  // Show agents' own issues is off by default and stays as set for the session.
  const toggle = work.getByRole("checkbox", { name: "Show agents' own issues" });
  await expect(toggle).not.toBeChecked();
  await expect(work.locator(".agent-tasks")).toHaveCount(0);
  await toggle.check();
  await expect(
    work.getByRole("list", { name: "Tasks under Tune resonance" }).locator("li"),
  ).toHaveText([/SY-10.*Measure.*Builder's own issue.*Being worked on/]);
  // Log readings is the owner's own subtask, not an agent task (B59).
  await expect(work).not.toContainText("Log readings");
  await d.getByRole("button", { name: "Back", exact: true }).click();
  await openProject(page, "Synth");
  await expect(work.getByRole("checkbox", { name: "Show agents' own issues" })).toBeChecked();

  // Up next, Triage and the way to its ideas; then links to the rest of the project.
  await expect(d.getByRole("region", { name: "Up next" })).toContainText("Pick knobs");
  await expect(d.getByRole("region", { name: "New bugs and ideas" })).toContainText(
    "Ladder variant",
  );
  const ideas = d.getByRole("button", { name: "See its ideas in the big picture" });
  await expect(ideas).toBeVisible();
  const links = d.getByRole("navigation", { name: "More about this project" });
  await expect(links.getByRole("link")).toHaveText([
    "Docs (0)",
    "All work (6 open)",
    "Discussions",
    "History",
    "Details and locations",
  ]);
  await expect(links.locator(".project-more summary")).toHaveText("More");
  await page.screenshot({ path: "test-results/project.png", fullPage: true });

  // Amber only marks what waits on you.
  const strays = await d.evaluate((root) =>
    [...root.querySelectorAll("*")]
      .filter((e) => {
        const s = getComputedStyle(e);
        const tinted = [s.color, s.backgroundColor].some(
          (c) => c === "rgb(122, 70, 0)" || c === "rgb(253, 241, 223)",
        );
        return tinted && !e.closest("[data-tone=wait]");
      })
      .map((e) => e.outerHTML.slice(0, 80)),
  );
  expect(strays).toEqual([]);
  await expect(chip.locator("[data-tone=wait]")).toHaveText("Waiting for you");
  await expect(
    map.getByRole("button", { name: /Wire jack/ }).locator("[data-tone=wait]"),
  ).toHaveCount(0);

  // The overview, the menu and the Inbox agree on what needs you.
  const home = entry(page, "Inbox");
  await expect(home).toHaveAccessibleName(needYou(3));
  await home.click();
  await expect(waits(page)).toHaveText("3 waiting for you");
  await goTo(page, "Projects");
  await expect(projects(page).locator(".card", { hasText: "Synth" })).toContainText(
    "3 waiting for you",
  );
  await openProject(page, "Synth");

  // One column at 360 pixels.
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  const rows = await map.locator(".map-rows").boundingBox();
  const side = await map.locator(".map-detail").boundingBox();
  expect(side?.x).toBe(rows?.x);
  const next = await d.getByRole("region", { name: "Up next" }).boundingBox();
  expect((await ideas.boundingBox())?.x).toBeLessThan((next?.x ?? 0) + 20);
  await page.screenshot({ path: "test-results/project-narrow.png", fullPage: true });
  await page.keyboard.press("Escape");
  await expect(projects(page)).toBeVisible();
});

test("Show agents' own issues reveals agent tasks in every view and changes no count (B59)", async ({
  page,
}) => {
  const at = new Date(2026, 2, 14, 12);
  // Measure (SY-10) is Builder's task under Tune resonance (SY-3); Log readings (SY-4) is the owner's.
  const { synth, pending, make } = projectSynth(at);
  await stubDesktop(page, at, [synth, make("Lamp")], pending);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const home = entry(page, "Inbox");
  await expect(home).toHaveAccessibleName(needYou(3));
  const synthCard = projects(page).locator(".card", { hasText: "Synth" }).locator(".card-meta");
  await goTo(page, "Projects");
  const before = await synthCard.textContent();
  // An agent's task is no work of its own on Agents: the owner's issue counts it.
  await goTo(page, "Agents");
  await openAgent(page, "Builder");
  const works = agentsPart(page, "Working on");
  await expect(works.getByRole("article")).toHaveText([
    /SY-2 Filter sweep/,
    /SY-3 Tune resonance.*Agents' own issues: 0 of 1 done/s,
  ]);

  // Off at launch. The project page lists the owner's work, with Builder's task as a count.
  await openProject(page, "Synth");
  const d = view(page);
  const map = d.getByRole("region", { name: "Areas" });
  await map.getByRole("button", { name: /Tune resonance/ }).click();
  const detail = map.getByRole("region", { name: "SY-3 Tune resonance" });
  const detailTasks = detail.getByRole("list", { name: "Tasks under Tune resonance" });
  await expect(detail.locator(".work-rollup")).toHaveText("Agents' own issues: 0 of 1 done");
  await expect(detailTasks.getByRole("listitem")).toHaveText([/SY-4.*Log readings.*To do/s]);
  const work = d.getByRole("region", { name: "In work" });
  await expect(work.getByRole("checkbox", { name: "Show agents' own issues" })).not.toBeChecked();
  await expect(work.locator(".agent-tasks")).toHaveCount(0);
  await expect(work).toContainText("Agents' own issues: 0 of 1 done");
  const upNext = await d.getByRole("region", { name: "Up next" }).textContent();
  const areas = await map.locator(".section-head").textContent();

  // All work on the project: the issue carries the roll-up and its owner subtask shows; the task does not.
  await projectLink(page, "All work");
  await expect(d.getByRole("link", { name: "All work (6 open)" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(d.getByRole("checkbox", { name: "Show agents' own issues" })).not.toBeChecked();
  const tickets = d.locator(".ticket");
  await expect(tickets.filter({ hasText: "SY-3 ·" })).toContainText(
    "Agents' own issues: 0 of 1 done",
  );
  await expect(tickets.filter({ hasText: "SY-4 ·" })).toContainText("Log readings");
  await expect(tickets.filter({ hasText: "Measure" })).toHaveCount(0);

  // The palette finds a hidden task by its exact key only, and opens it marked as Builder's.
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  const input = palette.getByRole("combobox");
  await input.fill("measure");
  await expect(palette.getByRole("option", { name: /SY-10/ })).toHaveCount(0);
  await input.fill("sy-10");
  await expect(palette.getByRole("option").first()).toHaveText(
    /SY-10 Measure.*Synth, Builder's own issue/,
  );
  await input.press("Enter");
  await expect(issue(page).locator(".panel-head .key")).toHaveText("SY-10");
  await expect(issue(page).locator(".panel-head")).toContainText("Builder's own issue");
  await expect(tickets.filter({ hasText: "Measure" })).toHaveCount(0);

  // The cross-project list: the same.
  await page.keyboard.press("Control+k");
  await input.fill("all work");
  await input.press("Enter");
  const all = page.getByRole("region", { name: "Issues" });
  const rows = all.locator("tbody tr");
  await expect(all.locator("th").first()).toHaveText("Work item · 10");
  await expect(rows.filter({ hasText: "SY-3 ·" })).toContainText("Agents' own issues: 0 of 1 done");
  await expect(rows.filter({ hasText: "Measure" })).toHaveCount(0);

  // On Builder's page the task stays under the issue.
  await goTo(page, "Agents");
  await openAgent(page, "Builder");
  await expect(works).not.toContainText("Measure");
  const listed = await agents(page).allTextContents();

  // On: the task shows itself there, with who does it. The list stays as it was.
  const toggle = works.getByRole("checkbox", { name: "Show agents' own issues" });
  await toggle.check();
  await expect(
    works.getByRole("list", { name: "Agents' own issues under SY-3" }).getByRole("listitem"),
  ).toHaveText([/SY-10 Measure.*Builder/s]);
  await expect(works.getByRole("article")).toHaveCount(2);
  expect(await agents(page).allTextContents()).toEqual(listed);

  // The palette turns it off and on again.
  await page.keyboard.press("Control+k");
  await input.fill("agent work");
  await expect(palette.getByRole("option")).toHaveText([
    /Hide agents' own issues\s*Command/,
    /Running work with agents\s*Command/,
  ]);
  await input.press("Enter");
  await expect(toggle).not.toBeChecked();
  await expect(works).toContainText("SY-3 Tune resonance");
  await expect(works).not.toContainText("Measure");
  await page.keyboard.press("Control+k");
  await input.fill("agent work");
  await expect(palette.getByRole("option")).toHaveText([
    /Show agents' own issues\s*Command/,
    /Running work with agents\s*Command/,
  ]);
  await input.press("Enter");
  await expect(toggle).toBeChecked();

  // It stays on from page to page; the menu and the project counts do not move.
  await goTo(page, "Projects");
  await expect(home).toHaveAccessibleName(needYou(3));
  expect(await synthCard.textContent()).toBe(before);
  await openProject(page, "Synth");
  await expect(work.getByRole("checkbox", { name: "Show agents' own issues" })).toBeChecked();
  await expect(
    work.getByRole("list", { name: "Tasks under Tune resonance" }).getByRole("listitem"),
  ).toHaveText([/SY-10.*Measure.*Builder's own issue.*Being worked on/s]);
  await map.getByRole("button", { name: /Tune resonance/ }).click();
  await expect(detail.locator(".work-rollup")).toHaveText("Agents' own issues: 0 of 1 done");
  await expect(detailTasks.getByRole("listitem")).toHaveText([
    /SY-4.*Log readings.*To do/s,
    /SY-10.*Measure.*Builder's own issue.*Being worked on/s,
  ]);
  expect(await d.getByRole("region", { name: "Up next" }).textContent()).toBe(upNext);
  expect(await map.locator(".section-head").textContent()).toBe(areas);
  await projectLink(page, "All work");
  await expect(d.getByRole("link", { name: "All work (6 open)" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(d.getByRole("checkbox", { name: "Show agents' own issues" })).toBeChecked();
  await expect(tickets.filter({ hasText: "Measure" })).toContainText("Builder's own issue");
  await d.getByRole("button", { name: "Hierarchy", exact: true }).click();
  await expect(tickets.filter({ hasText: "Measure" })).toHaveCount(1);
  await page.keyboard.press("Control+k");
  await input.fill("measure");
  await expect(palette.getByRole("option", { name: /SY-10 Measure/ })).toHaveCount(1);
  // Escape, then Ctrl+K at once. The browser can run that key press before the dialog's close
  // event, as on a busy page: hold the event back until after Ctrl+K, so the race always happens.
  await page.evaluate(() => {
    const w = window as unknown as { held?: EventTarget[] };
    w.held = [];
    document.addEventListener(
      "close",
      function hold(e) {
        if (!w.held) return document.removeEventListener("close", hold, true);
        e.stopImmediatePropagation();
        w.held.push(e.target as EventTarget);
      },
      true,
    );
  });
  await input.press("Escape");
  await expect(palette).toHaveCount(0);
  await expect(d.getByRole("button", { name: "Hierarchy", exact: true })).toBeFocused();
  await page.keyboard.press("Control+k");
  await expect(input).toBeFocused();
  await page.evaluate(() => {
    const w = window as unknown as { held?: EventTarget[] };
    const late = w.held ?? [];
    w.held = undefined;
    for (const target of late) target.dispatchEvent(new Event("close"));
  });
  await expect(input).toBeFocused();
  await input.fill("all work");
  await input.press("Enter");
  await expect(all.locator("th").first()).toHaveText("Work item · 11");
  await expect(rows.filter({ hasText: "Measure" })).toContainText(
    "SY-10 · Subtask · Builder's own issue",
  );
  await page.screenshot({ path: "test-results/agent-work.png", fullPage: true });

  // One column at 360 pixels, with the tasks shown.
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await openProject(page, "Synth");
  await expect(work.locator(".agent-tasks")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.screenshot({ path: "test-results/agent-work-narrow.png", fullPage: true });
});

test("an agent task in review waits on nobody, and a long roll-up wraps at 360 pixels (B59)", async ({
  page,
}) => {
  const at = new Date(2026, 2, 14, 12);
  const { synth: base, pending, make } = projectSynth(at);
  const { item, add } = b58Kit(at);
  const named = (title: string) =>
    base.history
      .map((e) => (e.work as { item?: { id: string; title: string } } | undefined)?.item)
      .find((i) => i?.title === title)?.id;
  const tune = named("Tune resonance");
  const knobs = named("Pick knobs");
  // Eleven more of Builder's tasks under Tune resonance: two done, three waiting on Pick knobs,
  // one in review and five to do, beside Measure in work.
  const builder = { kind: "Agent", name: "Builder" };
  let synth = base;
  for (let n = 1; n <= 11; n++) {
    const task = item(n === 6 ? "Calibrate" : `Step ${n}`, {
      kind: "Subtask",
      parent: tune,
      creator: builder,
      stage: n <= 2 ? "Done" : n === 6 ? "Review" : "To do",
      dependencies: n >= 3 && n <= 5 ? [knobs] : [],
    });
    synth = add(synth, { type: "create", item: task }, -40 + n, {
      agent: "Builder",
      session: "s1",
    });
  }
  await stubDesktop(page, at, [synth, make("Lamp")], pending);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  // Builder's task in review is not the owner's to review.
  const home = entry(page, "Inbox");
  await expect(home).toHaveAccessibleName(needYou(3));
  await openProject(page, "Synth");
  const d = view(page);
  const work = d.getByRole("region", { name: "In work" });
  await expect(work).toContainText("Agents' own issues: 2 of 12 done, 3 blocked");
  await work.getByRole("checkbox", { name: "Show agents' own issues" }).check();
  const tasks = work.getByRole("list", { name: "Tasks under Tune resonance" });
  await expect(tasks.getByRole("listitem").filter({ hasText: "Calibrate" })).toContainText(
    "In review",
  );
  await expect(tasks.locator("[data-tone=wait]")).toHaveCount(0);
  const map = d.getByRole("region", { name: "Areas" });
  await map.getByRole("button", { name: /Tune resonance/ }).click();
  const detail = map.getByRole("region", { name: "SY-3 Tune resonance" });
  await expect(
    detail.getByRole("listitem").filter({ hasText: "Calibrate" }).locator(".tile-status"),
  ).toHaveText("In review");
  await expect(detail.locator("ul [data-tone=wait]")).toHaveCount(0);
  await work.getByRole("checkbox", { name: "Show agents' own issues" }).uncheck();

  // Builder's page at 360 pixels: the roll-up under the issue wraps inside the page.
  await goTo(page, "Agents");
  await page.setViewportSize({ width: 360, height: 740 });
  await openAgent(page, "Builder");
  const tier = agentsPart(page, "Working on").getByText(
    "Agents' own issues: 2 of 12 done, 3 blocked",
  );
  await expect(tier).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  const box = await tier.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(360);
  await page.screenshot({ path: "test-results/agent-narrow.png", fullPage: true });
});

test("an agent's review isn't counted for the owner and shows quietly on Agents and in In work (B58)", async ({
  page,
}) => {
  const at = new Date(2026, 2, 14, 12);
  const { synth: base, pending, make } = projectSynth(at);
  const { iso, item, add } = b58Kit(at);
  const named = (title: string) =>
    base.history
      .map((e) => (e.work as { item?: { id: string; title: string } } | undefined)?.item)
      .find((i) => i?.title === title) as Record<string, unknown> & { id: string };
  const builder = { kind: "Agent", name: "Builder" };
  const coordinator = { kind: "Agent", name: "Coordinator" };
  const asBuilder = { agent: "Builder", session: "s1" };
  const lease = (minutes: number) => ({ client: "g1/s1", until: iso(minutes) });
  // Builder sends Pick knobs (SY-6) to Coordinator, another agent, for review, and leaves a
  // task of its own under Tune resonance with Coordinator too.
  const knobs = named("Pick knobs");
  let synth = add(
    base,
    { type: "claim", item: { ...knobs, stage: "Doing", worker: builder, lease: lease(10) } },
    -40,
    asBuilder,
  );
  synth = add(
    synth,
    {
      type: "review",
      item: { ...knobs, stage: "Review", worker: builder, reviewer: coordinator, lease: lease(20) },
      note: "Ready for Coordinator",
    },
    -20,
    asBuilder,
  );
  const calibrate = item("Calibrate", {
    kind: "Subtask",
    parent: named("Tune resonance").id,
    creator: builder,
    stage: "Review",
    reviewer: coordinator,
  });
  synth = add(synth, { type: "create", item: calibrate }, -15, asBuilder);
  await stubDesktop(page, at, [synth, make("Lamp")], pending);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");

  // The Inbox and its count leave the agent's reviews out: they are only worth a look.
  const home = entry(page, "Inbox");
  await expect(home).toHaveAccessibleName(needYou(3));
  await expect(waits(page)).toHaveText("3 waiting for you");
  await expect(rows(page).filter({ visible: true })).toHaveCount(3);
  await expect(row(page, "Pick knobs")).toBeHidden();
  await expect((await worthALook(page)).getByRole("button")).toHaveText([
    /Check.*Pick knobs.*Synth/s,
  ]);
  await goTo(page, "Agents");
  await openAgent(page, "Builder");

  // Builder's page has the owner's work under review in plain words, never amber.
  const works = agentsPart(page, "Working on");
  await expect(works.getByRole("article")).toHaveText([
    /SY-2 Filter sweep.*Waiting for you/s,
    /SY-6 Pick knobs.*In review by Coordinator.*20 min.*Ready for Coordinator/s,
    /SY-3 Tune resonance.*Agents' own issues: 0 of 2 done/s,
  ]);
  const amber = "rgb(138, 75, 0)";
  await expect(works.getByText("Waiting for you")).toHaveCSS("color", amber);
  const review = works.getByText("In review by Coordinator");
  await expect(review).not.toHaveAttribute("data-tone", "wait");
  await expect(review).not.toHaveCSS("color", amber);

  // The project page: not in the strip, and In work says who reviews it, without amber.
  await openProject(page, "Synth");
  const d = view(page);
  const strip = d.getByRole("region", { name: "3 need you here" });
  await expect(strip).not.toContainText("Pick knobs");
  const work = d.getByRole("region", { name: "In work" });
  const held = work.locator(".inwork-row", { hasText: "Pick knobs" });
  await expect(held).toHaveText(/SY-6 Pick knobs.*Builder \(agent\).*In review by Coordinator/s);
  await expect(held.locator("[data-tone=wait]")).toHaveCount(0);
  const map = d.getByRole("region", { name: "Areas" });
  const chip = map.getByRole("button", { name: /Pick knobs/ });
  await expect(chip).toContainText("In review by Coordinator");
  await expect(chip.locator("[data-tone=wait]")).toHaveCount(0);

  // Builder's own task under review stays hidden until Show agents' own issues is on.
  await expect(work).not.toContainText("Calibrate");
  await work.getByRole("checkbox", { name: "Show agents' own issues" }).check();
  const tasks = work.getByRole("list", { name: "Tasks under Tune resonance" });
  await expect(tasks.getByRole("listitem").filter({ hasText: "Calibrate" })).toContainText(
    "In review by Coordinator",
  );
  await expect(tasks.locator("[data-tone=wait]")).toHaveCount(0);
  await expect(home).toHaveAccessibleName(needYou(3));

  // Amber marks only what waits on a person.
  const strays = await d.evaluate((root) =>
    [...root.querySelectorAll("*")]
      .filter((e) => {
        const s = getComputedStyle(e);
        const tinted = [s.color, s.backgroundColor].some(
          (c) => c === "rgb(122, 70, 0)" || c === "rgb(253, 241, 223)",
        );
        return tinted && !e.closest("[data-tone=wait]");
      })
      .map((e) => e.outerHTML.slice(0, 80)),
  );
  expect(strays).toEqual([]);

  // A long review line wraps on Agents at 360 pixels.
  await work.getByRole("checkbox", { name: "Show agents' own issues" }).uncheck();
  await page.setViewportSize({ width: 360, height: 740 });
  await goTo(page, "Agents");
  await expect(opened(page)).toHaveText("Builder");
  await expect(works.getByText("In review by Coordinator")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});
