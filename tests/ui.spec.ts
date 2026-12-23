import { expect, type Page, test } from "@playwright/test";

/** The project, Issues or Agents page in the main pane (ADR 0031). */
const view = (page: Page) => page.locator("main > .page");
/** A link under "More about this project"; Plan and Tools & runs are under More (B58). */
type ProjectLink =
  "Overview" | "Docs" | "All work" | "History" | "Details and locations" | "Plan" | "Tools & runs";
async function projectLink(page: Page, name: ProjectLink) {
  const links = view(page).getByRole("navigation", { name: "More about this project" });
  if (name === "Plan" || name === "Tools & runs") {
    const more = links.locator("details.project-more");
    if (!(await more.evaluate((d) => (d as HTMLDetailsElement).open)))
      await more.locator("summary").click();
  }
  await links.getByRole("link", { name: new RegExp(`^${name}( \\(\\d+( open)?\\))?$`) }).click();
}
/** The header on every page (B58). */
const header = (page: Page) => page.getByRole("banner");
type MoreItem = "Portfolio" | "Control room" | "Ideas" | "Workflows" | "Revisit queue";
/** Choose from the header's More menu. */
async function more(page: Page, name: MoreItem) {
  await header(page).getByRole("button", { name: "More", exact: true }).click();
  await header(page).getByRole("button", { name, exact: true }).click();
}
/** The old portfolio (grid, table and board), now a page under More (B58). */
async function portfolio(page: Page) {
  await more(page, "Portfolio");
  await expect(page.getByRole("region", { name: "Portfolio" })).toBeVisible();
}
/** Open a project from the Projects list on Now, Hub's home (B58). */
const openFromNow = (page: Page, name: string) =>
  page.getByRole("region", { name: "Projects" }).getByRole("button", { name, exact: true }).click();
/** Open an agents page from Settings, where it moved from the header (B58). */
async function agentsPage(page: Page, name: "Agent access" | "Agent sessions" | "Session sources") {
  await header(page).getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name }).click();
}

test("demo works offline after loading", async ({ page, context }) => {
  await page.goto("/");
  await portfolio(page);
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
test("narrow screens fit the header, Now and the portfolio (B58)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  const width = () => page.evaluate(() => document.documentElement.scrollWidth);
  await expect(page.getByRole("region", { name: "Projects" }).locator("tbody tr")).toHaveCount(6);
  expect(await width()).toBe(360);
  // Every header control stays on screen, wrapping to a second row rather than overflowing.
  for (const control of [
    header(page).getByRole("link", { name: /^Now/ }),
    header(page).getByRole("link", { name: "Projects" }),
    header(page).getByRole("button", { name: "Search" }),
    header(page).getByRole("button", { name: "Settings" }),
    header(page).getByRole("button", { name: "More", exact: true }),
  ]) {
    const box = await control.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 360).toBe(true);
  }
  await portfolio(page);
  await expect(page.locator(".card")).toHaveCount(6);
  expect(await width()).toBe(360);
});
test("invalid bridge output fails closed", async ({ page }) => {
  await page.addInitScript(() =>
    Object.assign(window, { portfolio: { list: async () => ({ version: 999, projects: [] }) } }),
  );
  await page.goto("/");
  // Hub opens on Now: it says the catalog did not open and lists nothing.
  await expect(page.getByRole("alert")).toContainText("Could not open");
  await expect(page.getByRole("region", { name: "Now" })).toHaveCount(0);
  await expect(page.locator(".card")).toHaveCount(0);
});

test("create with just a title, edit resume fields, inspect history and reload", async ({
  page,
}) => {
  await page.goto("/");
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
  await page.getByRole("button", { name: /Workshop clock/ }).click();
  await expect(view(page)).toContainText("Buy parts");
  await projectLink(page, "History");
  await expect(view(page)).toContainText("Studio clock");
});

test("keyboard search and facets preserve matching selection across views", async ({ page }) => {
  await page.goto("/");
  await portfolio(page);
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
  await portfolio(page);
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
  await portfolio(page);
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
  await portfolio(page);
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
  await portfolio(page);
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
  await openFromNow(page, "Pocket Synth");
  const dialog = view(page);
  await projectLink(page, "Details and locations");
  for (const [button, option] of [
    ["Add folder", "Design"],
    ["Add folder", "Photos"],
    ["Add repository", "Firmware"],
    ["Add repository", "Controller"],
  ] as const) {
    await dialog.getByRole("button", { name: button }).click();
    await dialog.getByLabel("Sample location").selectOption({ label: option });
    await dialog.getByText("Confirm attachment").click();
  }
  await expect(dialog.locator(".location-row")).toHaveCount(4);
  await page.reload();
  await openFromNow(page, "Pocket Synth");
  await projectLink(page, "Details and locations");
  await dialog.getByLabel("Demo drive E: connected").uncheck();
  const row = dialog.locator(".location-row").filter({ hasText: "Firmware" });
  await expect(row).toContainText("Drive offline");
  await dialog.screenshot({ path: "test-results/links.png" });
  await row.getByText("Relink").click();
  await dialog.getByLabel("Sample location").selectOption({ label: "Firmware copy" });
  await dialog.getByText("Cancel").click();
  await expect(row).toContainText("Drive offline");
  await row.getByText("Relink").click();
  await dialog.getByLabel("Sample location").selectOption({ label: "Firmware copy" });
  await dialog.getByText("Confirm relink").click();
  await expect(row).toContainText("Available");
  await expect(row).toContainText("Firmware copy");
  await row.getByText("Detach").click();
  await dialog.getByText("Confirm detach").click();
  await expect(dialog.locator(".location-row")).toHaveCount(3);
  // Details is one step past the overview, so Escape twice returns to Now.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveAccessibleName("Now");
  await portfolio(page);
  await page.getByRole("searchbox").fill("Controller");
  await expect(page.locator(".card")).toHaveCount(1);
});

test("named checks distinguish local and manifest entries and never execute in demo", async ({
  page,
}) => {
  await page.goto("/");
  await openFromNow(page, "Pocket Synth");
  const d = view(page);
  await projectLink(page, "Details and locations");
  await d.getByText("Add folder").click();
  await d.getByLabel("Sample location").selectOption({ label: "Design" });
  await d.getByText("Confirm attachment").click();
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
  await openFromNow(page, "Pocket Synth");
  await projectLink(page, "Details and locations");
  await expect(d.locator(".launches article").last()).toContainText("manifest");
  await expect(d.getByText("Review and run")).toHaveCount(0);
  await d.getByText("Remove launch").first().click();
  await expect(d.locator(".launches article")).toHaveCount(1);
});

test("a hold removes Claim and refuses Done until the owner lifts it (B70)", async ({ page }) => {
  await page.goto("/");
  await openFromNow(page, "Pocket Synth");
  const d = view(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  const claim = d.getByRole("button", { name: "Claim", exact: true });
  await projectLink(page, "All work");
  await press("New item");
  await d.getByLabel("Item title").fill("Wire the jack");
  await press("Save item");
  await expect(claim).toBeVisible();
  await d.getByLabel("Reason for a hold").fill("Wait for the board");
  await press("Hold");
  await expect(d.locator(".inspector")).toContainText("On hold · Wait for the board");
  await expect(claim).toHaveCount(0);
  await d.getByLabel("Move to stage").selectOption("Done");
  await expect(d.getByText("This item is on hold. Lift the hold before")).toBeVisible();
  await expect(d.getByLabel("Move to stage")).toHaveValue("To do");
  // An edit that does not start the item keeps the hold.
  await d.getByLabel("Move to lane").selectOption("Next");
  await expect(d.locator(".inspector")).toContainText("On hold · Wait for the board");
  await press("Lift hold");
  await expect(d.getByLabel("Reason for a hold")).toBeVisible();
  await press("Claim");
  await expect(d.getByLabel("Move to stage")).toHaveValue("Doing");
});

test("an item reserves what it writes until the reservation is released (B72)", async ({
  page,
}) => {
  await page.goto("/");
  await openFromNow(page, "Pocket Synth");
  const d = view(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  const claim = d.getByRole("button", { name: "Claim", exact: true });
  const inspector = d.locator(".inspector");
  const add = async (title: string, writes?: string) => {
    await press("New item");
    await d.getByLabel("Item title").fill(title);
    if (writes) await d.getByLabel("Writes", { exact: true }).fill(writes);
    await press("Save item");
  };
  await projectLink(page, "All work");
  await add("Rework the filter", "./firmware/filter/");
  await expect(inspector).toContainText("Writes · firmware/filter");
  await press("Claim");
  await expect(inspector).toContainText("Writes · firmware/filter · reserved");
  // Releasing the claim keeps the reservation.
  await press("Release");
  await expect(inspector).toContainText("reserved");

  await add("Tune the cutoff", "Firmware/Filter/cutoff.c");
  await expect(inspector).toContainText("Reserved by Rework the filter · firmware/filter");
  await expect(claim).toHaveCount(0);
  await d.getByLabel("Move to stage").selectOption("Doing");
  await expect(d.getByText("Another item in Doing or Review writes the same files")).toBeVisible();
  await expect(d.getByLabel("Move to stage")).toHaveValue("To do");
  await page.screenshot({ path: "test-results/reserved.png", fullPage: true });

  // The owner reconciles the first item and releases its reservation.
  await inspector.getByRole("button", { name: "Rework the filter" }).click();
  await press("Release reservation");
  await expect(inspector).toContainText("Writes · firmware/filter");
  await expect(inspector).not.toContainText("reserved");
  await d.locator(".ticket").filter({ hasText: "Tune the cutoff" }).click();
  await press("Claim");
  await expect(d.getByLabel("Move to stage")).toHaveValue("Doing");

  // With the project rule on, work says what it writes before it starts.
  await d.getByLabel("Require Writes").check();
  await add("Check the manual");
  await press("Claim");
  await expect(d.getByText("This project needs to know what the work writes")).toBeVisible();
  await press("Edit item");
  await d.getByLabel("Writes nothing").check();
  await press("Save item");
  await expect(inspector).toContainText("Writes · nothing");
  await press("Claim");
  await expect(d.getByLabel("Move to stage")).toHaveValue("Doing");
});

test("a review is returned for corrections or accepted in one step (B73)", async ({ page }) => {
  await page.goto("/");
  await openFromNow(page, "Pocket Synth");
  const d = view(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  const inspector = d.locator(".inspector");
  const stage = d.getByLabel("Move to stage");
  await projectLink(page, "All work");
  await press("New item");
  await d.getByLabel("Item title").fill("Wire the jack");
  await d.getByLabel("Writes", { exact: true }).fill("board/jack");
  await press("Save item");
  await press("Claim");
  await d.getByLabel("Activity note").fill("Soldered and tested");
  await press("Review");
  await expect(stage).toHaveValue("Review");

  // Sent back with a reason: Doing again, nobody holds it, and it says so.
  await d.getByLabel("Activity note").fill("The left channel is silent");
  await press("Return for corrections");
  await expect(stage).toHaveValue("Doing");
  await expect(inspector).toContainText("Returned for corrections · waiting for Owner to claim it");
  await expect(inspector).toContainText("The left channel is silent");
  await expect(inspector).toContainText("Writes · board/jack · reserved");
  await page.screenshot({ path: "test-results/returned.png", fullPage: true });
  await press("Claim");
  await expect(inspector).not.toContainText("Returned for corrections");
  await d.getByLabel("Activity note").fill("Fixed the left channel");
  await press("Review");
  await press("Release");

  // Accepted without opening the edit form. What it writes is kept.
  await press("Accept as Done");
  await expect(stage).toHaveValue("Done");
  await expect(inspector).toContainText("Writes · board/jack");
  await expect(inspector).not.toContainText("reserved");
});

test("a retest is tied to the candidate its prerequisite's review delivered (B74)", async ({
  page,
}) => {
  await page.goto("/");
  await openFromNow(page, "Pocket Synth");
  const d = view(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  const inspector = d.locator(".inspector");
  const ticket = (title: string) => d.locator(".ticket").filter({ hasText: title });
  await projectLink(page, "All work");
  await press("New item");
  await d.getByLabel("Item title").fill("Shared core");
  await press("Save item");
  await press("New item");
  await d.getByLabel("Item title").fill("Retest the pads");
  await d.getByRole("checkbox", { name: "Shared core" }).check();
  await press("Save item");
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
  await openFromNow(page, "Pocket Synth");
  await projectLink(page, "All work");

  // The provider's review says what it delivers.
  await ticket("Shared core").click();
  await press("Claim");
  await d.getByLabel("Activity note").fill("Ready for the retest");
  await d.getByLabel("Candidate for review (optional)").fill("9d2f04a");
  await press("Review");
  await expect(inspector).toContainText("Delivered · 9d2f04a");
  await press("Release");

  // The retest names another candidate: flagged, and it cannot start.
  await ticket("Retest the pads").click();
  await expect(inspector).toContainText(
    "Retest of Shared core names 8c1941c, but 9d2f04a was delivered. Check again on what was delivered.",
  );
  await expect(inspector).toContainText("Blocked by Shared core");
  await page.screenshot({ path: "test-results/recheck.png", fullPage: true });

  // Named again on what was delivered, it may start.
  await press("Edit item");
  await d.getByLabel("Retest candidate · Shared core").fill("9d2f04a");
  await press("Save item");
  await expect(inspector).not.toContainText("Check again");
  await expect(inspector).not.toContainText("Blocked by");
  await press("Claim");
  await expect(d.getByLabel("Move to stage")).toHaveValue("Doing");
});

test("work views share selection and claims, notes and sources survive reload", async ({
  page,
}) => {
  await page.goto("/");
  await openFromNow(page, "Pocket Synth");
  const d = view(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  await projectLink(page, "All work");
  await press("New item");
  await d.getByLabel("Item title").fill("Prototype");
  await d.getByLabel("Item kind").selectOption("Epic");
  await press("Save item");
  await press("New item");
  await d.getByLabel("Item title").fill("Assemble kit");
  await d.getByLabel("Parent item").selectOption({ label: "Prototype" });
  await d.getByLabel("Assignee name").fill("Sam");
  await d.getByLabel("Worker kind").selectOption("Agent");
  await d.getByLabel("Worker name").fill("Builder");
  await d.getByLabel("Reviewer name").fill("Alex");
  await d.getByLabel("Due date").fill("2027-02-03");
  await press("Save item");
  await d.getByLabel("Move to lane").selectOption("Next");
  await expect(d.getByLabel("Move to lane")).toHaveValue("Next");
  await d.getByLabel("Move to lane").selectOption("Later");
  await press("Claim");
  await expect(d.getByLabel("Move to stage")).toHaveValue("Doing");
  await press("Table");
  await expect(d.getByRole("row").filter({ hasText: "Assemble kit" })).toContainText("Later");
  await press("Hierarchy");
  await expect(d.locator(".inspector")).toContainText("Prototype");
  await d.getByLabel("Activity note").fill("Tested on fixture");
  await press("Progress");
  await expect(d.locator(".inspector")).toContainText("Tested on fixture");
  await press("Release");
  await projectLink(page, "Docs");
  await press("New document");
  await d.getByLabel("Document title").fill("Test plan");
  await d.getByLabel("Document body").fill("Measure clearance");
  await press("Save document");
  await d.getByText(/^Source · v/).click();
  await expect(d.getByText("Revision data")).toBeVisible();
  await press("Edit document");
  await d.getByLabel("Document body").fill("Measure depth");
  await press("Save document");
  await page.reload();
  await openFromNow(page, "Pocket Synth");
  await projectLink(page, "All work");
  await d.getByText("Assemble kit", { exact: true }).first().click();
  await expect(d.locator(".inspector")).toContainText("Builder");
  await expect(d.getByLabel("Move to lane")).toHaveValue("Later");
  await projectLink(page, "Docs");
  await d.getByLabel("Search knowledge").fill("depth");
  await d.getByText("Test plan", { exact: true }).first().click();
  await expect(d.locator(".inspector")).toContainText("Measure depth");
  await d.getByText("Earlier versions").click();
  await expect(d.locator(".inspector")).toContainText("Measure clearance");
});

test("dependency controls, inert attachments and a narrow revisit queue", async ({ page }) => {
  await page.goto("/");
  await openFromNow(page, "Pocket Synth");
  const d = view(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  await projectLink(page, "All work");
  await press("New item");
  await d.getByLabel("Item title").fill("First release");
  await d.getByLabel("Item kind").selectOption("Milestone");
  await press("Save item");
  await press("New item");
  await d.getByLabel("Item title").fill("Measure");
  await d
    .getByRole("combobox", { name: "Milestone", exact: true })
    .selectOption({ label: "First release" });
  await press("Save item");
  await press("New item");
  await d.getByLabel("Item title").fill("Verify");
  await d.getByLabel("Parent item").selectOption({ label: "Measure" });
  await d.getByLabel("Item kind").selectOption("Subtask");
  await d.getByRole("checkbox", { name: "Measure" }).check();
  await press("Save item");
  await expect(d.locator(".warning")).toContainText("Measure");
  await d.getByLabel("Move to stage").selectOption("Done");
  await expect(d.getByRole("alert")).toContainText("Resolve dependencies");
  await d.locator(".warning").getByText("Measure").click();
  await press("Edit item");
  await d.getByRole("checkbox", { name: "Verify" }).check();
  await press("Save item");
  await expect(d.getByRole("alert")).toContainText("cycle");
  await d.getByRole("checkbox", { name: "Verify" }).uncheck();
  await d.getByRole("combobox", { name: "Stage", exact: true }).selectOption("Done");
  await press("Save item");
  await d.locator(".ticket").filter({ hasText: "Verify" }).click();
  await press("Claim");
  await d.getByLabel("Activity note").fill("Needs a second pass");
  await press("Comment");
  await expect(d.getByText("Needs a second pass")).toBeVisible();
  await d.getByLabel("Activity note").fill("All clear");
  await press("Review");
  await d.getByLabel("Attach text file").setInputFiles({
    name: "evidence.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("<img src=x>"),
  });
  await d.getByText("evidence.txt").click();
  await expect(d.getByText("<img src=x>")).toBeVisible();
  await d.screenshot({ path: "test-results/work.png" });
  await press("Hand off");
  await d.getByLabel("Recipient name").fill("Mika");
  await d.getByLabel("Handoff note").fill("Ready");
  await press("Confirm handoff");
  await expect(d.getByRole("button", { name: "Claim", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 720 });
  await expect.poll(() => d.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  // All work is one step past the overview, and Now is the page before it.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(d).toHaveAccessibleName("Now");
  await more(page, "Revisit queue");
  const queue = page.getByRole("dialog");
  const row = queue.getByRole("article").filter({ hasText: "Pocket Synth" });
  await row.getByText("Snooze 7 days").click();
  await expect(row).toContainText("Upcoming");
  await expect.poll(() => queue.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.reload();
  await more(page, "Revisit queue");
  await expect(row).toContainText("Upcoming");
});

test("offline context is opt-in and rejecting a cited draft preserves the brief", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await openFromNow(page, "Pocket Synth");
  await context.setOffline(true);
  const dialog = view(page);
  const click = (name: string) => dialog.getByRole("button", { name, exact: true }).click();
  await projectLink(page, "Docs");
  await click("New document");
  await dialog.getByLabel("Document title").fill("Private decision");
  await dialog.getByLabel("Document body").fill("Do not share this");
  await click("Save document");
  await projectLink(page, "Details and locations");
  await dialog.getByText("Draft a brief or next action").click();
  const help = dialog.getByRole("button", { name: "How drafting works" });
  await help.focus();
  await expect(dialog.getByRole("tooltip")).toContainText("Only checked notes");
  await help.press("Escape");
  await expect(dialog.getByRole("tooltip")).toHaveCount(0);
  const brief = "Tune the oscillator and test the new filter circuit.";
  await dialog.getByLabel("Include Brief").check();
  await dialog.getByLabel("Draft model").selectOption("anthropic-sim");
  await expect(dialog.locator(".context-preview")).not.toContainText("Do not share this");
  await expect(dialog.locator(".context-preview")).toContainText(brief);
  await click("Generate draft");
  await expect(dialog.getByLabel("Proposed text")).toHaveValue(/\[Brief v2\]/);
  await click("Reject draft");
  await expect(dialog.getByText(brief, { exact: true }).first()).toBeVisible();
  await dialog.getByLabel("Draft task").selectOption("nextAction");
  await expect(dialog.getByLabel("Draft model")).toHaveValue("fake");
  await click("Generate draft");
  await click("Save next action");
  await expect(dialog).toContainText("Follow up on Tune the oscillator");
  await context.setOffline(false);
  await page.reload();
  await openFromNow(page, "Pocket Synth");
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
  await more(page, "Ideas");
  await click("New idea");
  const form = page.getByRole("dialog", { name: "Add an idea" });
  await form.getByText("Category and opening question").click();
  await form.getByLabel("Start from").selectOption({ label: "Workshop" });
  await form.getByLabel("Opening question").fill("What space is available?");
  await form.getByLabel("What's the idea?").fill("Plant shelf\nFit the window");
  await form.getByRole("button", { name: "Add idea" }).click();
  const dialog = page.getByRole("dialog", { name: "Planning" });
  await expect(dialog).toContainText("What space is available?");
  for (const [kind, text] of [
    ["Alternative", "Use pine"],
    ["Alternative", "Try bamboo"],
    ["Research", "Check moisture"],
    ["Feasibility", "Measure span"],
    ["Requirement", "Hold three plants"],
  ] as const) {
    await page.getByLabel("Turn type").selectOption(kind);
    await page.getByLabel("Message", { exact: true }).fill(text);
    await page.getByLabel("Source or reference").fill("Field notes");
    await click("Send message");
    await expect(dialog.getByText(text, { exact: true })).toBeVisible();
  }
  await click("Compare alternatives");
  await expect(dialog.locator(".comparison")).toContainText("Try bamboo");
  await page.reload();
  await more(page, "Ideas");
  await expect(dialog).toContainText("Check moisture");
  await click("New idea");
  await form.getByText("Category and opening question").click();
  await form.getByLabel("Start from").selectOption({ label: "Reuse · Plant shelf" });
  await expect(form.getByLabel("Opening question")).toHaveValue("What space is available?");
  await click("Cancel");
  const before = await page.evaluate(() => localStorage.getItem("hub.demo.v2"));
  await click("Make it a project");
  await expect(page.getByLabel("Prototype plan")).toHaveValue(/Measure span/);
  await expect(dialog.getByRole("textbox", { name: "Requirements", exact: true })).toHaveValue(
    /Hold three plants/,
  );
  await click("Cancel");
  expect(await page.evaluate(() => localStorage.getItem("hub.demo.v2"))).toBe(before);
  await click("Make it a project");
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
  await expect(dialog).toContainText("Field notes");
  await expect(dialog.getByText("Make it a project")).toHaveCount(0);
  await click("Open project");
  await expect(dialog).toHaveCount(0);
  await projectLink(page, "Details and locations");
  await click("Project workflow");
  await expect(dialog).toContainText("Approved acceptance criteria");
  await page.reload();
  await expect(page.locator("main").getByText("Window garden")).toHaveCount(1);
  await more(page, "Ideas");
  // It isn't an idea any more, so it is with what became of the others (B65).
  await dialog.getByText("What became of 1 more").click();
  await dialog.getByRole("button", { name: /Plant shelf/ }).click();
  await expect(dialog).toContainText("Fit the window");
});

test("written versions preserve pinned instructions, gates and evidence", async ({ page }) => {
  await page.goto("/");
  const click = async (name: string) => page.getByRole("button", { name, exact: true }).click();
  const d = page.getByRole("dialog");
  await more(page, "Workflows");
  for (const kind of ["Skill", "Workflow"]) {
    await click(`New ${kind.toLowerCase()}`);
    await d.getByLabel(`${kind} title`).fill(kind === "Skill" ? "Inspect" : "Build");
    await d.getByLabel("Purpose").fill("Check a sample");
    await d.getByLabel("Instruction 1").fill(`Original ${kind}`);
    await d.getByLabel("Expected evidence 1").fill("Signed notes");
    await d.getByLabel("Human approval required").check();
    if (kind === "Workflow")
      await d.getByLabel("Pin skill 1").selectOption({ label: "Inspect · 1.0.0" });
    await click("Save version");
  }
  for (const kind of ["Workflow", "Skill"]) {
    await click("New version");
    await d.getByLabel("Instruction 1").fill(`Changed ${kind}`);
    await click("Save version");
    await expect(d.locator(".reading")).toContainText(`Changed ${kind}`);
    if (kind === "Workflow") await click("Open Inspect · 1.0.0");
  }
  await page.reload();
  await page.setViewportSize({ width: 360, height: 760 });
  await more(page, "Workflows");
  await d.locator(".ticket").filter({ hasText: "Build" }).click();
  await d.getByRole("combobox", { name: "Version", exact: true }).selectOption({ label: "1.0.0" });
  await expect(d.locator(".reading")).toContainText("Original Workflow");
  await click("Open Inspect · 1.0.0");
  for (const text of ["Original Skill", "Human approval required", "Signed notes"])
    await expect(d.locator(".reading")).toContainText(text);
  expect(await d.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
});

test("offline discovery reviews one match, preserves a manual cover and dates GitHub data", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await portfolio(page);
  await expect(page.locator("main").getByText("Pocket Synth")).toBeVisible();
  await context.setOffline(true);
  const click = async (name: string) => page.getByRole("button", { name, exact: true }).click();
  const d = page.getByRole("dialog");
  const replacement = await page.locator(".art").last().screenshot();
  await click("Discover");
  await click("Scan sample folders");
  await d.getByRole("button", { name: "Desk Lamp", exact: true }).click();
  await click("Approve render · render.png");
  await expect(d.locator("img")).toHaveJSProperty("naturalWidth", 960);
  await click("Close discovery");
  expect(await page.evaluate(() => localStorage.getItem("hub.demo.v2"))).toBeNull();
  await click("Discover");
  await click("Scan sample folders");
  await d.getByRole("button", { name: "Orbit Planner", exact: true }).click();
  await click("Suggest category offline");
  await expect(d.getByLabel("Category", { exact: true })).toHaveValue("");
  await click("Use Software");
  await click("Preview · screenshot.png");
  await expect(d.locator("img")).toHaveJSProperty("naturalWidth", 960);
  await expect(d.getByRole("button", { name: "Import selected project" })).toBeDisabled();
  await d.getByLabel("Include this project").check();
  await click("Preview · damaged.png");
  await expect(d).toContainText("Invalid or oversized");
  await click("Import selected project");
  await expect(d).toContainText("Imported Orbit Planner");
  await click("Close discovery");
  const card = page.getByRole("button", { name: /Orbit Planner/ });
  await expect(card.locator("img")).toHaveJSProperty("naturalWidth", 960);
  const original = await card.locator("img").getAttribute("src");
  await card.click();
  const project = view(page);
  await projectLink(page, "Details and locations");
  await project.getByText("Git and GitHub").click();
  await click("Check local status");
  await expect(project).toContainText("main · Changes");
  await project.getByLabel("Public GitHub repository").fill("demo/sample");
  await click("Link GitHub");
  await expect(project.getByText(/Cached ·/)).toBeVisible();
  await click("Edit project");
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "manual.png", mimeType: "image/png", buffer: replacement });
  await click("Save changes");
  await click("Back");
  await click("Back");
  await expect(card.locator("img")).not.toHaveAttribute("src", original ?? "");
  await click("Discover");
  await click("Scan sample folders");
  await expect(d.getByText("Desk Lamp")).toBeVisible();
  await expect(d.getByRole("checkbox", { name: "Select Orbit Planner" })).toHaveCount(0);
  await click("Close discovery");
  await context.setOffline(false);
  await page.reload();
  await portfolio(page);
  await expect(card.locator("img")).toHaveJSProperty("naturalWidth", 960);
  await expect(card.locator("img")).not.toHaveAttribute("src", original ?? "");
  await expect(page.getByText("Desk Lamp", { exact: true })).toHaveCount(0);
  await card.click();
  await projectLink(page, "Details and locations");
  await project.getByText("Git and GitHub").click();
  await expect(project.getByText(/Cached ·/)).toBeVisible();
  await click("Unlink GitHub");
  await expect(project.getByText(/Cached ·/)).toHaveCount(0);
});

test("quarantine and advance one approved operation at a time", async ({ page }) => {
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.goto("/");
  await openFromNow(page, "Pocket Synth");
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
  await openFromNow(page, "Pocket Synth");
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
  await openFromNow(page, "Pocket Synth");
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
  await openFromNow(page, "Pocket Synth");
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
  await openFromNow(page, "Pocket Synth");
  await projectLink(page, "All work");
  await expect(page.locator(".ticket").filter({ hasText: "Inspect the new panel" })).toHaveCount(1);
});

test("review offline categories and import a selection once", async ({ page }) => {
  await page.goto("/");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  // Discover moved from the header to Settings › Open (B58).
  await click("Settings");
  await click("Discover projects");
  await click("Scan sample folders");
  await click("Select all");
  await expect(page.getByRole("button", { name: "Remove Software" })).toBeVisible();
  await click("Review import");
  await click("Import 2 projects");
  await expect(page.getByText(/Imported 2 projects/)).toBeVisible();
  await click("Close discovery");
  await page.reload();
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
  await expect(d.getByLabel("Behaves like")).toHaveCount(0);
  await click("Add");
  await d.getByLabel("Default").selectOption({ label: "Waiting for parts" });
  await click("Issue stages");
  await d.getByLabel("New name").fill("Inspection");
  await d.getByLabel("Behaves like").selectOption("Review");
  await click("Add");
  await click("Issue types");
  await d.getByLabel("New name").fill("Repair");
  await click("Add");
  await click("Save settings");
  await click("New project");
  await expect(
    d.getByRole("combobox", { name: "Status", exact: true }).locator("option:checked"),
  ).toHaveText("Waiting for parts");
  await d.getByLabel("Title").fill("New build");
  await click("Create project");
  await click("All work across projects");
  const issues = view(page);
  await expect(issues).toHaveAccessibleName("All work");
  for (const [index, title] of [
    "Align knobs",
    "Check clearance",
    "Review filter",
    "Order capacitors",
  ].entries()) {
    await click("New issue");
    await issues
      .getByRole("combobox", { name: "Project", exact: true })
      .selectOption(index % 2 ? "bench" : "synth");
    await issues.getByLabel("Item title").fill(title);
    await issues.getByLabel("Item kind").selectOption({ label: "Repair" });
    await issues
      .getByRole("combobox", { name: "Stage", exact: true })
      .selectOption({ label: index % 2 ? "To do" : "Inspection" });
    await issues.getByLabel("Issue priority").selectOption(index % 2 ? "Normal" : "High");
    if (!index) await issues.getByLabel("Due date").fill("2020-01-01");
    if (index === 1) await issues.getByLabel("Assignee name").fill("Jamie");
    if (index === 3) await issues.getByRole("checkbox", { name: "Check clearance" }).check();
    await click("Save item");
    await click("← All issues");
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
  await click("Edit item");
  await issues.getByLabel("Assignee name").fill("Sam");
  await click("Save item");
  await issues.getByLabel("Move to stage").selectOption("Done");
  await expect(issues.getByLabel("Move to stage")).toHaveValue("Done");
  await click("Open Pocket Synth");
  await projectLink(page, "All work");
  await issues.getByRole("button", { name: /Align knobs/ }).click();
  await expect(issues.locator(".inspector")).toContainText("Sam");
  await expect(issues.locator(".inspector")).toContainText("Inspection");
  await context.setOffline(false);
  await page.reload();
  await click("All work across projects");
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
  await click("Discover projects");
  await click("Scan sample folders");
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
  await click("Close discovery");
  await page.reload();
  await portfolio(page);
  await click("Completed 2");
  await page.getByRole("combobox", { name: "Tag", exact: true }).selectOption("Archive");
  await page.getByRole("combobox", { name: "Priority", exact: true }).selectOption("High");
  await expect(page.locator(".card")).toHaveCount(1);
  await expect(page.locator(".card")).toContainText("Electronics");
  await expect(page.locator(".card")).toContainText("Desk Lamp");
  await click("Discover");
  await click("Scan sample folders");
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
  await page.getByLabel("Automatic scans").uncheck();
  await page.getByLabel("Interval in minutes").fill("10");
  await page.getByLabel("Skip these folder names").fill("Generated");
  await click("Save watch");
  await expect(page.getByText("Watch saved.")).toBeVisible();
  await click("AI providers");
  await expect(page.getByLabel("Enable AI")).not.toBeChecked();
  await page.getByLabel("Enable AI").check();
  await page.getByLabel("Cover previews").uncheck();
  await page.getByLabel("Default provider").selectOption("Claude");
  await click("Save provider settings");
  await expect(page.getByText("Provider settings saved.")).toBeVisible();
  const claude = page.locator(".providers article").last();
  await claude.getByText("Save key from clipboard").click();
  await expect(claude.getByText("Key saved")).toBeVisible();
  await claude.getByText("Test connection").click();
  await expect(page.getByText("Model connection verified.")).toBeVisible();
  await page.screenshot({ path: "test-results/providers.png" });
  await click("Remove key");
  await expect(claude.getByText("No saved key")).toBeVisible();
  await click("Watched folders");
  await expect(page.getByLabel("Interval in minutes")).toHaveValue("10");
  await expect(page.getByLabel("Automatic scans")).not.toBeChecked();
  await click("Remove watch");
  await expect(page.getByLabel("Automatic scans")).toHaveCount(0);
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
  await portfolio(page);
  await click("Discover");
  await click("Scan sample folders");
  await d.getByRole("checkbox", { name: "Select folder Completed" }).check();
  await d.locator(".plan-step").getByLabel("Status").selectOption("Completed");
  await d.locator(".plan-step").getByLabel("Tags", { exact: true }).fill("Imported");
  await click("Apply to selection");
  await d.getByRole("button", { name: "Orbit Planner", exact: true }).click();
  await expect(d.getByRole("button", { name: "Remove Imported" })).toBeVisible();
  await expect(d.getByRole("button", { name: "Remove Programs" })).toBeVisible();
  await click("Preview · screenshot.png");
  await click("Import selected project");
  await expect(d).toContainText("Imported Orbit Planner");
  await click("Close discovery");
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
  await portfolio(page);
  await expect(page.locator(".card").filter({ hasText: "A new thing" })).toContainText(
    "Mechanical",
  );
});

test("folder corrections never add unchecked projects to the import", async ({ page }) => {
  await page.setViewportSize({ width: 1340, height: 925 });
  await page.goto("/");
  await portfolio(page);
  const d = page.getByRole("dialog");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Discover");
  await click("Scan sample folders");
  await expect(d.getByText("Review folder roles")).toHaveCount(0);
  await expect(d.getByRole("button", { name: /^Only / })).toHaveCount(0);
  await expect(d).toContainText("2 detected");
  await click("Expand Desk Lamp");
  await d.getByRole("button", { name: "Firmware", exact: true }).click({ button: "right" });
  await click("Make project");
  await expect(d).toContainText("3 detected");
  await click("Actions for Desk Lamp");
  await page.screenshot({ path: "test-results/actions.png" });
  await click("Treat descendants as project contents");
  await expect(d).toContainText("2 detected");
  await click("Undo");
  await expect(d).toContainText("3 detected");
  await click("Actions for Firmware");
  await click("Exclude branch");
  await expect(d).toContainText("2 detected");
  await d.getByLabel("Show excluded").check();
  await click("Actions for Firmware");
  await click("Restore branch");
  await expect(d).toContainText("3 detected");
  await click("Actions for Desk Lamp");
  await click("Make immediate children projects");
  await expect(d).toContainText("3 detected");
  await d.getByLabel("Select Photos", { exact: true }).check();
  await d.getByLabel("Select Firmware", { exact: true }).check();
  await click("Bulk actions");
  await click("Exclude selected branches");
  await expect(d).toContainText("1 detected");
  await click("Close discovery");
  await click("Discover");
  await click("Scan sample folders");
  await expect(d).toContainText("2 detected");
  await d.getByLabel("Expand to depth").selectOption("0");
  await expect(d.getByText("Desk Lamp", { exact: true })).toHaveCount(0);
  await d.getByLabel("Search folders").fill("workbench");
  await click("Actions for Workbench");
  await click("Make project");
  await expect(d).toContainText("3 detected");
  await d.getByLabel("Search folders").fill("");
  await d.getByLabel("Expand to depth").selectOption("-1");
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
  await click("Close discovery");
  await click("Completed 1");
  await expect(page.locator(".card")).toContainText("Workbench");
});

test("folder corrections retain checked rows and keep new matches out of partial groups", async ({
  page,
}) => {
  await page.goto("/");
  await portfolio(page);
  const d = page.getByRole("dialog");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  const check = (name: string) => d.getByLabel(`Select ${name}`, { exact: true });
  await click("Discover");
  await click("Scan sample folders");
  await check("folder Completed").check();
  await check("folder Workbench").check();
  const status = d.locator(".plan-step").getByLabel("Status");
  await status.selectOption("Completed");
  await click("Actions for Workbench");
  await click("Make project");
  await expect(check("Orbit Planner")).toBeChecked();
  await expect(check("Desk Lamp")).toBeChecked();
  await expect(check("Workbench")).toBeChecked();
  await expect(status).toHaveValue("Completed");
  await expect(d.getByText("Apply to 3 selected")).toBeVisible();
  await click("Expand Desk Lamp");
  await click("Actions for Firmware");
  await click("Make project");
  await expect(check("Firmware")).not.toBeChecked();
  await expect(check("folder Completed")).toHaveJSProperty("indeterminate", true);
  await expect(d.getByText("Apply to 3 selected")).toBeVisible();
  await click("Actions for Workbench");
  await click("Exclude branch");
  await expect(d.getByText("Apply to 2 selected")).toBeVisible();
  await click("Bulk actions");
  await expect(d.locator(".scan-menu strong")).toHaveText("2 selected branches");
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
  await portfolio(page);
  const d = page.getByRole("dialog");
  const click = (name: string) => d.getByRole("button", { name, exact: true }).click();
  await page.getByRole("button", { name: "Discover", exact: true }).click();
  await click("Choose folder to scan");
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
  await portfolio(page);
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
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByLabel("Title").fill("Markdown clock");
  await page.getByRole("button", { name: "Create project" }).click();
  await page.getByRole("button", { name: /Markdown clock/ }).click();
  await projectLink(page, "Details and locations");
  await page.getByRole("button", { name: "Edit project" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Status brief")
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

test("the project page maps areas, next up and ideas, and closes back to Now (B58)", async ({
  page,
}) => {
  await page.goto("/");
  const card = page
    .getByRole("region", { name: "Projects" })
    .getByRole("button", { name: "Pocket Synth", exact: true });
  await card.click();
  const d = view(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  await expect(d.getByRole("heading", { level: 2, name: "Areas" })).toBeVisible();
  await expect(d.locator(".map-empty")).toContainText("No work yet");
  await projectLink(page, "All work");
  const add = async (title: string, parent?: string) => {
    await press("New item");
    await d.getByLabel("Item title").fill(title);
    if (parent) await d.getByLabel("Parent item").selectOption({ label: parent });
    else await d.getByLabel("Item kind").selectOption("Epic");
    await press("Save item");
  };
  await add("Filter");
  await add("Cutoff knob", "Filter");
  await press("Claim");
  await add("Resonance", "Filter");
  await projectLink(page, "Overview");
  await d.getByLabel("Add to project").fill("Case sketch");
  await d.getByLabel("Add to project").press("Enter");
  const filter = d.locator(".map-row").filter({ hasText: "Filter" });
  await expect(filter.locator(".chip")).toHaveText([
    /PS-2.*Cutoff knob.*In work/,
    /PS-3.*Resonance.*To do/,
  ]);
  await expect(filter).toContainText("0 done");
  await expect(d.locator(".map-row")).toHaveCount(1);
  await expect(d.locator(".project-map .section-head")).toContainText("0 of 2 done");
  // Owner-held work is in work too; an idea is not a chip.
  await expect(d.getByRole("region", { name: "In work" })).toContainText("Cutoff knob");
  await expect(d.locator(".next-up")).toContainText("Resonance");
  await expect(d.locator(".next-up")).not.toContainText("Case sketch");
  await expect(d.locator(".idea-chips")).toContainText("Case sketch");
  await expect(d.getByRole("link", { name: "All work (2 open)" })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 740 });
  const overflow = await d.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // Escape in a field with the cursor in it leaves the page open.
  await d.getByLabel("Add to project").blur();
  await page.keyboard.press("Escape");
  await expect(d).toHaveAccessibleName("Now");
  await expect(card).toBeFocused();
  await card.click();
  await expect(d.locator(".map-row")).toHaveCount(1);
});

test("areas open beside the map, quick add survives a conflict and Plan opens items", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await openFromNow(page, "Pocket Synth");
  const d = view(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
  await projectLink(page, "All work");
  await press("New item");
  await d.getByLabel("Item title").fill("Filter");
  await d.getByLabel("Item kind").selectOption("Epic");
  await press("Save item");
  await press("New item");
  await d.getByLabel("Item title").fill("Cutoff knob");
  await d.getByLabel("Parent item").selectOption({ label: "Filter" });
  await press("Save item");
  await projectLink(page, "Overview");
  const area = d.getByRole("button", { name: "Filter", exact: true });
  await area.click();
  await expect(area).toHaveAttribute("aria-pressed", "true");
  await expect(d.getByRole("heading", { name: "Filter" })).toBeFocused();
  await expect(d.getByRole("region", { name: "Filter · Planned" })).toContainText("Cutoff knob");
  await d.getByLabel("Add to Filter").fill("Notch mode");
  await d.getByLabel("Add to Filter").press("Enter");
  await expect(d.getByRole("region", { name: "Filter · Ideas" })).toContainText("Notch mode");
  await expect(d.getByLabel("Add to Filter")).toHaveValue("");
  await d.getByRole("radio", { name: "Planned" }).check();
  await d.getByLabel("Add to Filter").fill("Wire jack");
  await press("Add");
  await expect(d.getByRole("region", { name: "Filter · Planned" })).toContainText("Wire jack");
  await expect(d.locator(".next-up")).toContainText("Wire jack");
  // Escape clears the area and returns to it; the next Escape goes Back.
  await d.getByRole("button", { name: "Close", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(d).toBeVisible();
  await expect(area).toBeFocused();
  await expect(area).toHaveAttribute("aria-pressed", "false");
  const other = await context.newPage();
  await other.goto("/");
  await openFromNow(other, "Pocket Synth");
  await other.getByLabel("Add to project").fill("From elsewhere");
  await other.getByLabel("Add to project").press("Enter");
  await expect(other.locator(".idea-chips")).toContainText("From elsewhere");
  await other.close();
  await d.getByLabel("Add to project").fill("Write manual");
  await press("Add");
  await expect(d.getByRole("alert")).toContainText("The project changed");
  await expect(d.getByLabel("Add to project")).toHaveValue("Write manual");
  await press("Reload work");
  await expect(d.locator(".idea-chips")).toContainText("From elsewhere");
  await press("Add");
  await expect(d.locator(".next-up")).toContainText("Write manual");
  await projectLink(page, "Plan");
  const row = d.getByRole("row").filter({ hasText: "Filter" });
  await expect(row.getByRole("cell").nth(0)).toContainText("Notch mode");
  await expect(row.getByRole("cell").nth(1)).toContainText("Wire jack");
  await expect(d.getByRole("row").filter({ hasText: "Other" })).toContainText("Write manual");
  await row.getByRole("button", { name: "Wire jack" }).click();
  await expect(d.getByRole("link", { name: /^All work/ })).toHaveAttribute("aria-current", "page");
  await expect(d.locator(".inspector")).toContainText("Wire jack");
  await d.getByRole("button", { name: "Back", exact: true }).click();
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
  const click = async (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("New project");
  await page.getByLabel("Title").fill("Studio clock");
  await click("Create project");
  await page.getByRole("button", { name: /Studio clock/ }).click();
  const d = view(page);
  await expect(d.locator(".project-bar .prefix")).toHaveText("SC");
  await projectLink(page, "All work");
  await click("New item");
  await d.getByLabel("Item title").fill("Gear train");
  await click("Save item");
  await expect(d.locator(".ticket").first()).toContainText("SC-1");
  await expect(d.locator(".inspector .key")).toHaveText("SC-1");
  await click("Copy branch name");
  await expect(d.locator(".inspector")).toContainText("Copied sc-1-gear-train");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("sc-1-gear-train");
  await projectLink(page, "Details and locations");
  await click("Edit project");
  await page.getByLabel("Key prefix").fill("clk");
  await click("Save changes");
  await expect(d.locator(".project-bar .prefix")).toHaveText("CLK");
  await projectLink(page, "History");
  await expect(d).toContainText("Key prefix · SC → CLK");
  await projectLink(page, "All work");
  await expect(d.locator(".ticket").first()).toContainText("CLK-1");
  // Sub-pages replace each other, so Escape returns to the overview, then Now.
  await page.keyboard.press("Escape");
  await expect(d.getByRole("heading", { level: 1, name: "Studio clock" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(d).toHaveAccessibleName("Now");
  await portfolio(page);
  await page.getByRole("searchbox").fill("sc-1");
  await expect(page.locator(".card")).toHaveCount(1);
  await page.getByRole("searchbox").fill("CLK-1");
  await expect(page.locator(".card")).toContainText("Studio clock");
  await page.getByRole("searchbox").fill("");
  await click("New project");
  await page.getByLabel("Title").fill("Spare clock");
  await page.getByLabel("Key prefix").fill("sc");
  await click("Create project");
  await expect(page.getByRole("alert")).toContainText(
    "Another project uses or used that key prefix",
  );
  await page.getByLabel("Key prefix").fill("");
  await click("Create project");
  await page.getByRole("button", { name: /Spare clock/ }).click();
  await expect(d.locator(".project-bar .prefix")).toHaveText("SCP");
});

test("owner accepts or drops agent ideas and reorders Next up without changing priority", async ({
  page,
}) => {
  await page.goto("/");
  await openFromNow(page, "Pocket Synth");
  const d = view(page);
  const press = async (name: string) => d.getByRole("button", { name, exact: true }).click();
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
  // Synthetic agent suggestions: the browser demo has no agents to create them.
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem("hub.demo.v2") ?? "{}");
    for (const p of data.projects)
      for (const h of p.history)
        if (h.work?.type === "create" && ["Notch mode", "Wavefolder"].includes(h.work.item.title))
          Object.assign(h.work.item, {
            suggestion: "open",
            creator: { kind: "Agent", name: "Builder" },
          });
    localStorage.setItem("hub.demo.v2", JSON.stringify(data));
  });
  await page.reload();
  await openFromNow(page, "Pocket Synth");
  await expect(rows).toHaveText(["Cut panel", "Paint case", "Drill jacks"]);
  await expect(d.locator(".review-count")).toHaveText("2 to review");
  await expect(d.locator(".suggestions li").first()).toContainText("Idea from Builder");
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
  await expect(d.locator(".suggestion-row")).toContainText("You dropped this.");
  await press("Put back in triage");
  await expect(ticket).toContainText("In triage");
  await press("Accept");
  await expect(ticket).not.toContainText("In triage");
  await d.locator(".ticket").filter({ hasText: "Drill jacks" }).click();
  await expect(d.locator(".inspector")).toContainText("Normal");
  await projectLink(page, "Overview");
  await expect(rows.last()).toHaveText("Wavefolder");
  await expect(d.locator(".suggestions")).toHaveCount(0);
});

test("project Back stays in reach while scrolling and returns to the card (B30)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 990, height: 540 });
  await page.goto("/");
  await portfolio(page);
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
test("header, breadcrumb, palette and Back move between pages (B30, B58)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.goto("/");
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  const now = header(page).getByRole("link", { name: /^Now/ });
  const list = page.getByRole("region", { name: "Projects" });
  const synth = list.getByRole("button", { name: "Pocket Synth", exact: true });
  // Hub opens on Now and leaves focus alone. The demo's sample question and check are counted in amber.
  await expect(view(page)).toHaveAccessibleName("Now");
  await expect(now).toHaveAttribute("aria-current", "page");
  await expect(now).toHaveAccessibleName("Now, 2 need you");
  await expect(now.locator("[data-tone=wait]")).toHaveText("2");
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await synth.click();
  await expect(view(page)).toHaveAccessibleName("Pocket Synth");
  await expect(now).not.toHaveAttribute("aria-current", "page");
  // Now, the category as plain text, then the project.
  await expect(crumbs.getByRole("listitem")).toHaveText(["Now", "Electronics", "Pocket Synth"]);
  await expect(crumbs.getByRole("button")).toHaveText(["Now"]);
  await expect(crumbs.getByRole("heading", { level: 1 })).toBeFocused();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const input = palette.getByRole("combobox");
  await input.fill("oak");
  await input.press("Enter");
  await expect(view(page)).toHaveAccessibleName("Oak Workbench");
  await page.screenshot({ path: "test-results/shell.png" });
  await page.getByRole("button", { name: "Back" }).click();
  await expect(view(page)).toHaveAccessibleName("Pocket Synth");
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveAccessibleName("Now");
  await expect(synth).toBeFocused();

  // Items are found by key, and the palette offers no destructive command.
  await synth.click();
  await projectLink(page, "All work");
  await view(page).getByRole("button", { name: "New item" }).click();
  await view(page).getByLabel("Item title").fill("Gear train");
  await view(page).getByRole("button", { name: "Save item" }).click();
  await expect(view(page).locator(".ticket").first()).toContainText("PS-1");
  await projectLink(page, "Details and locations");
  await page.keyboard.press("Control+k");
  await expect(input).toBeFocused();
  for (const command of ["Now", "Projects", "Needs you", "Requests", "Portfolio", "Settings"])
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
  await expect(view(page).getByRole("link", { name: /^All work/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(view(page).locator(".inspector .key")).toHaveText("PS-1");
  // The old name still finds All work.
  await page.keyboard.press("Control+k");
  await input.fill("issues");
  await input.press("ArrowDown");
  await input.press("ArrowUp");
  await input.press("Enter");
  await expect(view(page)).toHaveAccessibleName("All work");
  await expect(crumbs.getByRole("listitem")).toHaveText(["Now", "All work"]);
  await page.getByRole("button", { name: "Back" }).click();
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
  await page.getByRole("button", { name: "Back" }).click();
  await expect(view(page)).toHaveAccessibleName("Pocket Synth");
  // Escape closes More without going Back.
  const moreButton = header(page).getByRole("button", { name: "More", exact: true });
  await moreButton.click();
  await expect(moreButton).toHaveAttribute("aria-expanded", "true");
  // The demo has no agents of its own, so More offers no control room.
  await expect(header(page).getByRole("button", { name: "Control room" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(moreButton).toHaveAttribute("aria-expanded", "false");
  await expect(moreButton).toBeFocused();
  await expect(view(page)).toHaveAccessibleName("Pocket Synth");

  // The Now crumb goes home, back to the row that opened the project.
  await crumbs.getByRole("button", { name: "Now" }).click();
  await expect(view(page)).toHaveAccessibleName("Now");
  await expect(synth).toBeFocused();
  await expect(page.getByRole("button", { name: "Back" })).toHaveCount(0);
  // Away from the portfolio, / and the header's search open the palette.
  await page.keyboard.press("/");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await header(page).getByRole("button", { name: "Search" }).click();
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expect(palette).toHaveCount(0);

  // More opens the portfolio as a page; / focuses its search there; Back returns to More.
  await portfolio(page);
  await expect(crumbs.getByRole("listitem")).toHaveText(["Now", "Portfolio"]);
  await expect(crumbs.getByRole("heading", { level: 1, name: "Portfolio" })).toBeFocused();
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox")).toBeFocused();
  await page.getByRole("searchbox").press("Tab");
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveAccessibleName("Now");
  await expect(moreButton).toBeFocused();
  // Projects opens Now at its list.
  await header(page).getByRole("link", { name: "Projects" }).click();
  await expect(list.getByRole("heading", { name: "Projects" })).toBeFocused();
  // Needs you in the palette is Now's list, the one the header counts.
  await page.keyboard.press("Control+k");
  await input.fill("needs you");
  await input.press("Enter");
  await expect(view(page)).toHaveAccessibleName("Now");
  await expect(view(page).getByRole("heading", { name: /^Needs you/ })).toBeFocused();

  // Narrow windows keep one column, with the header on two rows.
  await page.setViewportSize({ width: 360, height: 740 });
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
  await click("Discover projects");
  await click("Scan sample folders");
  await d.getByLabel("Select Desk Lamp", { exact: true }).check();
  await click("Review import");
  await click("Import 1 project");
  await expect(d.getByText("Desk Lamp", { exact: true })).toHaveCount(0);
  await click("Scan sample folders");
  await d.getByLabel("Select Orbit Planner", { exact: true }).check();
  await d.getByLabel("Search folders").fill("Desk Lamp");
  await expect(d.locator(".scan-line")).toHaveCount(0);
  await d.getByLabel("Show linked").check();
  await expect(d.locator(".scan-line").filter({ hasText: "Linked" })).toHaveCount(1);
  await expect(d.getByLabel("Select Desk Lamp", { exact: true })).toHaveCount(0);
  await click("Actions for Firmware");
  await click("Make project");
  await d.getByLabel("Show linked").uncheck();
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
  const d = page.getByRole("region", { name: "Agent access and activity" });
  async function add(name: string) {
    await d.getByLabel("Agent name").fill(name);
    await d.getByRole("button", { name: "Review access" }).click();
    await expect(d.getByRole("button", { name: "Revoke " + name })).toBeVisible();
  }
  await add("Planner");
  await expect(d).toContainText("Completed");
  await add("Reviewer");
  await expect(d).toContainText("Running");
  await page.screenshot({ path: "test-results/agents.png" });
  // Back returns to Now, where the header counts the agent still at work.
  await d.getByRole("button", { name: "Back" }).click();
  await expect(d).toHaveCount(0);
  await expect(view(page)).toHaveAccessibleName("Now");
  await expect(header(page).getByRole("button", { name: "1 agent working" })).toBeVisible();
  await expect(header(page).getByRole("button", { name: "Settings" })).toBeFocused();
  await agentsPage(page, "Agent access");
  await d.getByRole("button", { name: "Revoke Planner" }).click();
  await expect(d.getByRole("button", { name: "Revoke Reviewer" })).toBeVisible();
  await expect(d.getByRole("button", { name: "Revoke Planner" })).toHaveCount(0);
  await add("Assistant");
  await d.getByRole("button", { name: "Revoke all" }).click();
  await expect(d.getByRole("button", { name: /Revoke/ })).toHaveCount(0);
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
  await agentsPage(page, "Agent sessions");
  const d = page.getByRole("region", { name: "Agent access and activity" });
  const tab = (name: string) => d.getByRole("button", { name, exact: true }).click();
  await expect(d.getByRole("button", { name: "Sessions", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // B40: a one-time notice names the folders before Hub reads this computer.
  const notice = d.getByRole("region", { name: "Read sessions on this computer" });
  await expect(notice).toContainText("/home/owner/.claude");
  await expect(notice).toContainText("/home/owner/.codex");
  await notice.getByRole("button", { name: "Not now" }).click();
  await expect(d).toContainText("Off. Hub reads nothing until you turn it on.");
  await expect(notice).toHaveCount(0);
  await d.getByRole("button", { name: "Open Sources" }).click();

  // B31 Sources: port, version, Read now, machine cards, capability reasons and link rules.
  const sources = d.getByRole("region", { name: "Sources" });
  await sources.getByRole("checkbox", { name: "Read Agent Lookout" }).check();
  await expect(sources).toContainText("Agent Lookout 0.2.32 · port 4777");
  await sources.getByRole("button", { name: "Read now" }).click();
  await expect(sources.getByText("Read just now.")).toBeVisible();
  const box = sources.getByRole("article", { name: "build-box · Codex" });
  await expect(box).toContainText("stale");
  await expect(box).toContainText("Read over SSH at 10:02");
  await expect(box).toContainText("Add the SSH key to keep reading");
  const caps = sources.getByRole("table", { name: "What each harness reports" });
  const codex = caps.getByRole("row").filter({ hasText: "build-box" });
  await expect(codex.getByRole("cell").nth(1)).toHaveText("NoNot recorded");
  await expect(codex.getByRole("cell").nth(2)).toHaveText("PartlyOnly while the log grows");
  await expect(sources.locator(".link-rules")).toContainText("Item key in the branch or name1");
  const computer = sources.getByRole("checkbox", {
    name: "Read Claude Code and Codex on this computer",
  });
  await expect(computer).not.toBeChecked();
  await computer.check();
  await expect(sources.getByRole("list", { name: "This computer" })).toContainText(
    "Reads /home/owner/.claude",
  );
  await expect(caps.getByRole("row").filter({ hasText: "Claude Code" })).toHaveCount(1);
  // B41: answering shows the plugin commands to copy; Hub never runs them.
  const answers = sources.getByRole("region", { name: "Permission requests" });
  await expect(answers.getByLabel("Install commands", { exact: true })).toHaveCount(0);
  await answers
    .getByRole("checkbox", { name: "Answer Claude Code permission requests from the inbox" })
    .check();
  await expect(answers.getByLabel("Install commands", { exact: true })).toContainText(
    "claude plugin install project-hub@project-hub",
  );
  await expect(answers).toContainText("Listening while Hub is open.");
  await page.screenshot({ path: "test-results/sources.png" });

  // B31 Sessions: Needs you, then quiet sources labelled as unable to report waits, then the table.
  await tab("Sessions");
  const board = d.getByRole("region", { name: "Sessions" });
  const waits = board.getByRole("region", { name: /Needs you/ });
  await expect(waits).toContainText("Sweep agent");
  await expect(waits).toContainText("Needs you · permission");
  await expect(waits).toContainText("Run: npm test");
  await expect(waits).toContainText("PS-2 · Pocket Synth");
  const quietList = board.getByRole("region", { name: /Quiet for 10 minutes/ });
  // A source that cannot report waits shows quiet time, never Needs you.
  await expect(quietList).toContainText("Working · quiet 12 min · cannot report waits");
  await expect(quietList).not.toContainText("Needs you");
  await expect(board.locator("img")).toHaveCount(0);
  const table = board.getByRole("table", { name: "All sessions" });
  await expect(table.locator("tr.group")).toHaveText(["Pocket Synth · 1", "Not linked · 2"]);
  await board.getByRole("combobox", { name: "Group by" }).selectOption("machine");
  await expect(table.locator("tr.group")).toHaveText(["build-box · 1", "This computer · 2"]);
  const name = '<img src=x onerror="window.pwned=1"> hinge';
  await table.getByRole("button", { name }).click();
  const details = board.getByRole("complementary", { name: "Session details" });
  await expect(details).toContainText("Not linked");
  await details
    .getByRole("combobox", { name: `Link ${name}` })
    .selectOption({ label: "FDL-1 Hinge" });
  await expect(details).toContainText("Because you linked it on this computer");
  await page.screenshot({ path: "test-results/harness.png" });
  await details.getByRole("button", { name: `Unlink ${name}` }).click();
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
  await expect(details).toContainText("Because you linked it on this computer");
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
  await expect(d.getByRole("button", { name: "Sessions", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Back on Now, the session that needs you is a row, counted in the header, that opens Sessions.
  await d.getByRole("button", { name: "Back" }).click();
  const needs = page.getByRole("list", { name: "Needs you" });
  const waiting = needs.getByRole("button", { name: /Sweep agent/ });
  await expect(waiting).toContainText("Session");
  const total = await needs.getByRole("listitem").count();
  await expect(header(page).getByRole("link", { name: /^Now/ })).toHaveAccessibleName(
    `Now, ${total} ${total === 1 ? "needs" : "need"} you`,
  );
  // Moving takes the session's wait: the work it holds waits on you, in amber.
  const moved = page
    .getByRole("region", { name: "Moving" })
    .locator("tbody tr", { hasText: "Filter sweep" });
  await expect(moved).toContainText("Sweep agent");
  await expect(moved.locator("[data-tone=wait]")).toHaveText("Needs you · permission");
  await waiting.click();
  await expect(board.getByRole("region", { name: /Needs you/ })).toBeVisible();
  await d.getByRole("button", { name: "Back" }).click();

  await openFromNow(page, "Pocket Synth");
  const p = page.getByRole("region", { name: "Pocket Synth" });
  // The session that needs you is in the strip, and its work's chip and In work row agree, both amber.
  await expect(p.getByRole("region", { name: "1 needs you here" })).toContainText(
    "Session PS-2 Sweep agent",
  );
  const sweep = p.locator(".map-row", { hasText: "Audio" }).locator(".chip");
  await expect(sweep).toHaveText([/PS-2.*Filter sweep.*Needs you · permission/]);
  await expect(sweep).toHaveAttribute("data-state", "waiting");
  await expect(sweep.locator("[data-tone=wait]")).toHaveText("Needs you · permission");
  const held = p.locator(".inwork-row", { hasText: "Filter sweep" });
  await expect(held).toContainText("Audio");
  await expect(held).toContainText("Sweep agent (agent)");
  await expect(held.locator("[data-tone=wait]")).toHaveText("Needs you · permission");
  // A linked session is shown on its work, not again as a loose session.
  await expect(p.getByRole("region", { name: "Sessions" })).toHaveCount(0);
  await page.screenshot({ path: "test-results/harness-project.png" });
  await held.getByRole("button", { name: /Filter sweep/ }).click();
  await expect(p.getByRole("link", { name: /^All work/ })).toHaveAttribute("aria-current", "page");
  // B29: the linked session shows on its card and, read-only, in the inspector.
  const card = p.locator(".ticket", { hasText: "Filter sweep" });
  await expect(card.locator(".session-chip.wait")).toHaveText(
    "Claude Code · Needs you · permission",
  );
  const inspector = p.getByRole("region", { name: "Linked sessions" });
  await expect(inspector).toContainText("ps-2-filter-sweep");
  await expect(inspector).toContainText("Because its branch or name contains the item key");
  await expect(inspector).toContainText("Run: npm test");
  await expect(inspector).toContainText("Answer it in VS Code.");
  await expect(inspector.getByRole("link")).toHaveCount(0);
  await p.getByRole("combobox", { name: "Rows" }).selectOption("holder");
  await expect(
    p.locator(".swimlane", { hasText: "Harness sessions" }).locator(".ticket"),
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
  await portfolio(page);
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
    /Missing location.*No next action/s,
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
    page.getByRole("navigation", { name: "Portfolio views" }).getByRole("button", {
      name: "Missing locations 1+",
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
  const views_ = page.getByRole("navigation", { name: "Portfolio views" });
  await expect(views_.getByRole("button", { name: "Needs attention 2" })).toBeVisible();
  await views_.getByRole("button", { name: "Missing locations 1" }).click();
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
  await expect(page.getByRole("heading", { name: "Portfolio" })).toBeVisible();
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
  await portfolio(page);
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
  await portfolio(page);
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
  await portfolio(page);
  await expect(page.getByRole("button", { name: "Small cards" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(card("Clock")).toContainText("No next action");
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
  await expect(page.getByRole("region", { name: "Bulk change" })).toContainText("3 selected");
  await expect(page.locator("main > .page")).toHaveCount(0);
  const bulk = page.getByRole("region", { name: "Bulk change" });
  await bulk.getByRole("combobox", { name: "Change" }).selectOption("Set priority");
  await bulk.getByRole("combobox", { name: "Value" }).selectOption("High");
  await bulk.getByRole("button", { name: "Apply to 3" }).click();
  await expect(bulk.getByRole("status")).toHaveText("Saved 2 of 3, 1 changed elsewhere.");
  await expect(bulk.getByRole("list", { name: "Not saved" })).toHaveText(
    "Radio: changed elsewhere. Reload, then try again.",
  );
  // A bulk status change never offers a folder move, even for a linked folder.
  await bulk.getByRole("combobox", { name: "Change" }).selectOption("Set status");
  await bulk.getByRole("combobox", { name: "Value" }).selectOption("Paused");
  await bulk.getByRole("button", { name: "Apply to 3" }).click();
  await expect(bulk.getByRole("status")).toHaveText("Saved 2 of 3, 1 changed elsewhere.");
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

test("Needs you gathers held agent requests, reviews, handoffs and revisits, decided in Requests with keys (B34, B58)", async ({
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
  // Hub opens on Now: two requests, two reviews, a handoff and a revisit, counted in amber.
  const count = header(page).getByRole("link", { name: /^Now/ });
  await expect(count).toHaveAccessibleName("Now, 6 need you");
  await expect(count.locator("[data-tone=wait]")).toHaveCSS("color", "rgb(122, 70, 0)");
  const list = page.getByRole("list", { name: "Needs you" });
  await expect(list.getByRole("listitem")).toHaveCount(6);
  await expect(list).toContainText("Bulb socket");
  // A row opens Requests with that request focused, not the heading.
  await list.getByRole("button", { name: /Move this folder to Archive/ }).click();
  const inbox = page.getByRole("region", { name: "Requests" });
  await expect(inbox.getByRole("heading", { level: 1 })).toHaveText("Requests");
  const tabs = inbox.getByRole("navigation", { name: "Request filters" });
  await expect(tabs.getByRole("button", { name: "All 6" })).toHaveAttribute("aria-pressed", "true");
  const rows = inbox.locator(".inbox-row");
  await expect(rows.filter({ hasText: "Move this folder to Archive" })).toBeFocused();
  await tabs.getByRole("button", { name: "Approve 2" }).click();
  const status = inbox.getByRole("status");
  await expect(rows).toHaveCount(2);
  await rows.first().focus();
  const details = inbox.getByRole("complementary", { name: "Details" });
  await expect(details).toContainText("From D:\\Work\\Lamp");
  await expect(details).toContainText("Builder");
  await inbox.screenshot({ path: "test-results/inbox.png" });

  // a opens the native confirmation; cancelling there keeps the request waiting.
  await page.keyboard.press("a");
  await expect(status).toHaveText("Cancelled at the confirmation. The request is still waiting.");
  await expect(rows).toHaveCount(2);
  await page.keyboard.press("a");
  await expect(status).toHaveText("Approved. The agent's request goes ahead.");
  await expect(rows).toHaveCount(1);

  // d starts a denial with an optional comment for the agent.
  await rows.first().focus();
  await expect(details).toContainText("npm test");
  await page.keyboard.press("d");
  await expect(details.getByLabel("Comment for the agent (optional)")).toBeFocused();
  await page.keyboard.type("Use the fake runner");
  await details.getByRole("button", { name: "Deny", exact: true }).click();
  await expect(status).toHaveText("Denied. The agent was told.");
  await expect(inbox).toContainText("Nothing is waiting on you here.");
  expect((await calls()).filter((c) => (c as { type: string }).type !== "list")).toEqual([
    { type: "approve", id: pending[0]?.id },
    { type: "approve", id: pending[0]?.id },
    { type: "deny", id: pending[1]?.id, comment: "Use the fake runner" },
  ]);

  // Reviews, handoffs and revisits, oldest first, with j and k.
  await tabs.getByRole("button", { name: "All 4" }).click();
  await expect(rows).toHaveText([
    /Review.*Filter sweep.*SY-1.*Builder/s,
    /Review.*Bulb socket.*DE-1.*Tester/s,
    /Handoff.*Wire switch.*LA-1/s,
    /Revisit.*Desk.*Order bulbs/s,
  ]);
  await rows.first().focus();
  // A claimed item cannot be closed from the inbox, and the reason is given.
  await page.keyboard.press("a");
  await expect(status).toHaveText(
    "An agent holds this item. Open it to release the claim, or wait for its lease to end.",
  );
  await page.keyboard.press("d");
  await page.keyboard.type("Add a test");
  await details.getByRole("button", { name: "Send back" }).click();
  await expect(status).toHaveText("Asked for changes on SY-1.");
  await rows.first().focus();
  await page.keyboard.press("j");
  await expect(rows.nth(1)).toBeFocused();
  await expect(details).toContainText("Socket wired");
  await page.keyboard.press("j");
  await expect(rows.nth(2)).toBeFocused();
  await expect(details).toContainText("Needs a soldering iron");
  await page.keyboard.press("j");
  await page.keyboard.press("k");
  await expect(rows.nth(2)).toBeFocused();
  await page.keyboard.press("j");
  await page.keyboard.press("e");
  await expect(status).toHaveText("Snoozed Desk for 7 days.");
  await expect(rows).toHaveCount(3);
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
  // Enter opens the handoff's item in its project, and Back returns to Requests.
  await rows.nth(2).focus();
  await page.keyboard.press("Enter");
  await expect(view(page)).toHaveAccessibleName("Lamp");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(inbox).toBeVisible();
});

test("control room dispatches ready work, shows agent lanes, takes over and pauses agents (B35)", async ({
  page,
}) => {
  const { defaults } = await import("../packages/contracts/preferences");
  const at = new Date(2026, 2, 14, 12);
  const iso = (minutes: number) => new Date(at.getTime() + minutes * 60_000).toISOString();
  const item = (title: string, over: Record<string, unknown> = {}) => ({
    kind: "Issue",
    title,
    description: "Keep this text",
    parent: null,
    milestone: null,
    dependencies: [] as string[],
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
  const fields = { title: "Synth", status: "Active", key: "SY" };
  type Entry = { revision: number; at: string; work?: Record<string, unknown> };
  const history: Entry[] = [{ revision: 1, at: iso(-600) }];
  const push = (work: Record<string, unknown>, minutes: number) => {
    const revision = history.length + 1;
    const w = { ...work, item: { ...(work.item as object), revision } };
    history.push({ revision, at: iso(minutes), work: w });
  };
  const builder = { kind: "Agent", name: "Builder" };
  const filter = item("Filter sweep");
  const tune = item("Tune", { lane: "Next" });
  const blocked = item("Blocked", { dependencies: [filter.id] });
  const running = item("Running", { assignee: builder });
  const stalled = item("Stalled", { assignee: builder });
  for (const i of [filter, tune, blocked, running, stalled])
    push({ type: "create", item: i }, -300);
  push({ type: "edit", item: running }, -200);
  push(
    {
      type: "claim",
      item: {
        ...running,
        stage: "Doing",
        worker: builder,
        lease: { client: "b", until: iso(-150) },
      },
    },
    -180,
  );
  push(
    {
      type: "claim",
      item: {
        ...stalled,
        stage: "Doing",
        worker: builder,
        lease: { client: "b", until: iso(-60) },
      },
    },
    -90,
  );
  push(
    {
      type: "progress",
      item: { ...running, stage: "Doing", worker: builder, lease: { client: "b", until: iso(25) } },
      note: "Halfway through the sweep",
    },
    -5,
  );
  const project = {
    ...fields,
    id: crypto.randomUUID(),
    revision: history.length,
    locations: [],
    history: history.map((h) => ({
      ...h,
      actor: "Owner",
      before: null as typeof fields | null,
      after: fields,
    })),
  };
  await page.clock.install({ time: at });
  await page.addInitScript(
    ({ projects, prefs, fields, now }) => {
      const calls: unknown[] = [];
      let paused = false;
      const grants = [
        { id: "g1", name: "Builder", started: now },
        {
          id: "g2",
          name: "Reader",
          started: now,
          scope: { projectId: projects[0]?.id, write: false, expires: now + 3_600_000 },
        },
      ];
      const state = () => ({ grants, events: [], changes: 0, paused });
      Object.assign(window, {
        calls,
        portfolio: {
          list: async () => ({ version: 2, projects }),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
          usage: async () => 0,
          discover: async () => ({ kind: "watches", roots: [] }),
          inbox: async () => ({ state: { pending: [] } }),
          access: async (req: { type: string; paused?: boolean }) => {
            if (req.type !== "status") calls.push(req);
            if (req.type === "pause") paused = !!req.paused;
            return state();
          },
          work: async (cmd: {
            projectId: string;
            action: { type: string; id: string; fields?: object; worker?: object };
          }) => {
            calls.push(cmd.action);
            const p = projects[0] as (typeof projects)[number];
            const items = new Map<string, Record<string, unknown>>();
            for (const h of p.history) {
              const w = (h as { work?: { item: Record<string, unknown> } }).work;
              if (w) items.set(w.item.id as string, w.item);
            }
            const current = items.get(cmd.action.id) as Record<string, unknown>;
            const lease = current.lease as { until: string } | null;
            const live = !!lease && Date.parse(lease.until) > Date.now();
            if (cmd.action.type === "claim" && live) return { ok: false, reason: "claimed" };
            const revision = p.revision + 1;
            const next =
              cmd.action.type === "edit"
                ? { ...cmd.action.fields, id: current.id, lease: current.lease, revision }
                : {
                    ...current,
                    revision,
                    stage: "Doing",
                    worker: cmd.action.worker,
                    lease: {
                      client: "owner",
                      until: new Date(Date.now() + 1_800_000).toISOString(),
                    },
                  };
            const work = { type: cmd.action.type, item: next };
            const updated = {
              ...p,
              revision,
              history: [
                ...p.history,
                {
                  revision,
                  at: new Date().toISOString(),
                  actor: "Owner",
                  before: fields,
                  after: fields,
                  work,
                },
              ],
            };
            projects.splice(0, 1, updated);
            return { ok: true, project: updated };
          },
        },
      });
    },
    { projects: [project], prefs: defaults(), fields, now: at.getTime() },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const calls = () => page.evaluate(() => (window as unknown as { calls: unknown[] }).calls);
  // The header counts agents at work; the control room is under More (B58).
  const working = header(page).getByRole("button", { name: /^(\d+|No) agents? working$/ });
  await expect(working).toBeVisible();
  const before = (await working.textContent()) ?? "";
  await more(page, "Control room");
  await expect(
    page
      .getByRole("navigation", { name: "Agent views" })
      .getByRole("button", { name: "Control room" }),
  ).toHaveAttribute("aria-pressed", "true");
  const room = page.getByRole("region", { name: "Control room" });
  const ready = room.getByRole("region", { name: "Ready to dispatch" });
  const status = room.getByRole("status");
  // Unblocked To do work in Next up order; blocked and assigned items are not offered.
  await expect(ready.locator(".ready-open")).toHaveText([/SY-1.*Filter sweep/s, /SY-2.*Tune/s]);
  // A read-only grant is never offered; the full session is.
  const agentFor = ready.getByLabel("Agent for SY-1");
  await expect(agentFor.locator("option")).toHaveText(["Builder"]);
  const lane = room.getByRole("region", { name: "Agent Builder" });
  await expect(lane).toContainText("1 running · 0 queued");
  await expect(
    lane.getByRole("list", { name: "Builder recent activity" }).locator("li"),
  ).toHaveCount(5);
  await room.screenshot({ path: "test-results/control-room.png" });

  await ready.getByRole("button", { name: "Dispatch", exact: true }).first().click();
  await expect(status).toHaveText("Dispatched SY-1 to Builder. It appears in that agent's queue.");
  await expect(ready.locator(".ready-open")).toHaveText([/SY-2.*Tune/s]);
  await expect(lane).toContainText("1 running · 1 queued");
  const dispatched = (await calls()).at(-1) as { type: string; fields: Record<string, unknown> };
  expect(dispatched).toMatchObject({
    type: "edit",
    id: filter.id,
    fields: { title: "Filter sweep", description: "Keep this text", assignee: builder },
  });
  expect(dispatched.fields).not.toHaveProperty("lease");

  // The time window narrows the activity shown; counts stay current.
  await room.getByRole("button", { name: "Last hour" }).click();
  await expect(
    lane.getByRole("list", { name: "Builder recent activity" }).locator("li"),
  ).toHaveText([/Dispatched.*Filter sweep/s, /Progress.*Running.*Halfway through the sweep/s]);

  // Take over: a live lease is reported with its end, an ended lease is claimed for the owner.
  await lane.getByRole("button", { name: "Take over SY-4" }).click();
  await expect(status).toHaveText(/^Builder holds SY-4 until \d/);
  await lane.getByRole("button", { name: "Take over SY-5" }).click();
  await expect(status).toHaveText("You hold SY-5 now. Builder can no longer change it.");
  expect((await calls()).at(-1)).toEqual({
    type: "claim",
    id: stalled.id,
    worker: { kind: "Human", name: "Owner" },
  });

  // Pause all agents, with the header showing it in plain colours: nothing waits on the owner.
  await room.getByRole("button", { name: "Pause all agents" }).click();
  await expect(status).toHaveText(
    "Agents paused. They can still read; writes and requests wait for you.",
  );
  await expect(room.getByRole("button", { name: "Resume agents" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const paused = header(page).getByRole("button", { name: "Agents paused" });
  await expect(paused).toBeVisible();
  await expect(paused).not.toHaveCSS("color", "rgb(122, 70, 0)");
  await expect(paused).not.toHaveCSS("background-color", "rgb(253, 241, 223)");
  await expect(paused.locator("[data-tone=wait]")).toHaveCount(0);
  await room.getByRole("button", { name: "Resume agents" }).click();
  await expect(status).toHaveText("Agents resumed.");
  await expect(header(page).getByRole("button", { name: before })).toBeVisible();
  expect((await calls()).filter((c) => (c as { type: string }).type === "pause")).toEqual([
    { type: "pause", paused: true },
    { type: "pause", paused: false },
  ]);
  // The count opens Now at what is moving.
  await header(page).getByRole("button", { name: before }).click();
  await expect(view(page)).toHaveAccessibleName("Now");
  await expect(view(page).getByRole("heading", { name: "Moving" })).toBeFocused();
  await expect(view(page).getByRole("region", { name: "Moving" })).toContainText("Builder");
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
    "so they don't need this folder. You'll generally use one or the other.",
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

test("notes dropped in the context folder wait on Now and in Needs you as unverified handoffs (B43, B58)", async ({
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
  // On Now, each note is a Triage row from an unverified author.
  await view(page)
    .getByRole("navigation", { name: "Needs you filters" })
    .getByRole("button", { name: /^Triage/ })
    .click();
  const needs = page.getByRole("list", { name: "Needs you" });
  const dropped = needs.getByRole("button", { name: /ideas\.md/ });
  await expect(dropped).toContainText("Dropped note");
  await expect(dropped).toContainText("Author unverified");
  await expect(needs.getByRole("button", { name: /notes\.txt/ })).toBeVisible();
  // The row opens Requests with that note selected and focused.
  await dropped.click();
  const inbox = page.getByRole("region", { name: "Requests" });
  await expect(inbox.locator(".inbox-row").filter({ hasText: "ideas.md" })).toBeFocused();
  await expect(page.getByRole("complementary", { name: "Details" })).toContainText(
    "Unverified: anyone who can write to the folder",
  );
  await inbox
    .getByRole("navigation", { name: "Request filters" })
    .getByRole("button", { name: /Triage/ })
    .click();
  const list = page.getByRole("list", { name: "Triage" });
  await expect(list).toContainText("ideas.md");
  await expect(list).toContainText("Author unverified");
  await list.getByRole("button", { name: /ideas\.md/ }).click();
  const detail = page.getByRole("complementary", { name: "Details" });
  await expect(detail).toContainText("Unverified: anyone who can write to the folder");
  await expect(detail).toContainText("No item named: accepting adds a To do issue");
  // Markdown renders as inert elements; raw HTML stays visible text (B46).
  const note = detail.locator(".inbox-note");
  await expect(note.getByRole("heading", { name: "Case ideas" })).toBeVisible();
  await expect(note).toContainText('<img src=x onerror="window.hacked=1">');
  await expect(note.locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as { hacked?: number }).hacked)).toBeUndefined();
  await detail.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Accepted." })).toBeVisible();
  await expect(list).not.toContainText("ideas.md");
  await list.getByRole("button", { name: /notes\.txt/ }).click();
  await detail.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Dismissed." })).toBeVisible();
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
  const d = page.getByRole("region", { name: "Agent access and activity" });
  await d.getByLabel("Agent name").fill("Claude");
  await d.getByRole("combobox", { name: "Access" }).selectOption("remember");
  await expect(d).toContainText("No Node install or pasted token is needed.");
  await expect(d).toContainText("Use that folder only for agents that can't connect.");
  await d.getByRole("button", { name: "Review access" }).click();
  await expect(d).toContainText("Claude is remembered.");
  await expect(d).toContainText("Full access · Remembered until revoked");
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
  await expect(d).toContainText("Setup copied. It holds no secret.");
  await page.screenshot({ path: "test-results/remembered-app.png" });
  await d.getByRole("button", { name: "Revoke Claude" }).click();
  await expect(d.getByRole("button", { name: "Revoke Claude" })).toHaveCount(0);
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

test("Now shows what needs you, what is moving and what landed (B58)", async ({ page }) => {
  const at = new Date(2026, 2, 14, 12);
  const { iso, make, item, add } = b58Kit(at);
  const builder = { kind: "Agent", name: "Builder" };
  const planner = { kind: "Agent", name: "Planner" };
  const asBuilder = { agent: "Builder", session: "s1" };
  // Synth: an agent review that names no reviewer, an issue whose task an agent works on,
  // a lapsed claim, work an agent closed today, an agent idea and planned work.
  const filter = item("Filter sweep");
  const tune = item("Tune resonance", { lane: "Next" });
  // Builder's own task under the owner's issue rolls up into it (B59).
  const measure = item("Measure", { kind: "Subtask", parent: tune.id, creator: builder });
  const jack = item("Wire jack");
  const topology = item("Pick topology");
  const idea = item("Ladder variant", { lane: "Later", suggestion: "open", creator: planner });
  const demo = item("Record demo");
  let synth = make("Synth");
  for (const i of [filter, tune]) synth = add(synth, { type: "create", item: i }, -300);
  synth = add(synth, { type: "create", item: measure }, -300, asBuilder);
  for (const i of [jack, topology]) synth = add(synth, { type: "create", item: i }, -300);
  synth = add(synth, { type: "create", item: idea }, -30, { agent: "Planner" });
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
  synth = add(synth, { type: "edit", item: { ...topology, stage: "Done" } }, -600, {
    agent: "Builder",
  });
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
  // Hub opens on Now. The header counts the same needs and agents, amber only on the needs.
  const now = page.getByRole("region", { name: "Now", exact: true });
  await expect(now.locator(".now-summary")).toHaveText(
    "5 things need you, 1 agent is working, 1 claim has lapsed and 1 piece of work landed this week.",
  );
  const home = header(page).getByRole("link", { name: /^Now/ });
  await expect(home).toHaveAccessibleName("Now, 5 need you");
  await expect(home.locator("[data-tone=wait]")).toHaveText("5");
  await expect(header(page).getByRole("button", { name: "1 agent working" })).toBeVisible();

  // Needs you: every kind in order, with a filter and count for each; no sessions without a source.
  const filters = now.getByRole("navigation", { name: "Needs you filters" });
  await expect(filters.getByRole("button")).toHaveText([
    "All 5",
    "Decide 0",
    "Verify 0",
    "Approve 1",
    "Review 1",
    "Triage 1",
    "Handoff 1",
    "Revisit 1",
  ]);
  const rows = now.locator(".now-row");
  await expect(rows).toHaveText([
    /Approve.*Move this folder to Archive\?.*Lamp · Builder.*destinations · move.*3 min/s,
    /Review.*Filter sweep.*Synth · SY-1 · Builder.*Ready: resonance fixed.*10 min/s,
    /Triage.*Ladder variant.*Synth · SY-6 · Planner/s,
    /Handoff.*Order bulbs.*Lamp · LA-1 · Planner.*Needs a soldering iron/s,
    /Revisit.*Lamp.*Due 2026-03-14/s,
  ]);
  await page.screenshot({ path: "test-results/now.png", fullPage: true });
  await rows.first().focus();
  await page.keyboard.press("j");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("j");
  await page.keyboard.press("k");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await expect(rows.nth(1)).toBeFocused();

  // Enter opens Requests with that row selected and focused; Back returns to it.
  await page.keyboard.press("Enter");
  const inbox = page.getByRole("region", { name: "Requests" });
  const review = inbox.locator(".inbox-row[data-kind=review]");
  await expect(review).toBeFocused();
  await expect(review).toHaveAttribute("aria-current", "true");
  await expect(inbox.getByRole("complementary", { name: "Details" })).toContainText("Filter sweep");
  await page.keyboard.press("Escape");
  await expect(rows.nth(1)).toBeFocused();
  await filters.getByRole("button", { name: "Review 1" }).click();
  await expect(rows).toHaveCount(1);
  await filters.getByRole("button", { name: "All 5" }).click();

  // Landed, agents by state and the work agents hold, in words.
  const landed = now.getByRole("region", { name: "Landed this week" });
  await expect(landed).toContainText("SY-5 Pick topology");
  await expect(landed).toContainText("Synth · Closed by Builder (agent) · Today");
  const agents = now.getByRole("region", { name: "Agents" });
  await expect(agents.locator(".now-states > div")).toHaveText([
    "Working1",
    "Waiting on you1",
    "Quiet0",
    "Claim lapsed1",
  ]);
  const moving = now.getByRole("region", { name: "Moving" });
  await expect(moving.locator("tbody tr")).toHaveText([
    /SY-1 Filter sweep.*Synth.*Builder · session s1.*No agent tasks.*10 min ago.*Waiting on you/s,
    /SY-2 Tune resonance.*Synth.*Builder · session s1.*0 of 1 agent tasks done.*3 min ago.*Working/s,
    /SY-4 Wire jack.*Synth.*Planner.*No agent tasks.*2 h ago.*Claim lapsed/s,
  ]);
  const amber = "rgb(122, 70, 0)";
  await expect(moving.getByText("Waiting on you")).toHaveCSS("color", amber);
  await expect(moving.getByText("Claim lapsed")).not.toHaveCSS("color", amber);

  // Projects: needs and next item, or a due revisit for a paused project.
  const table = now.getByRole("region", { name: "Projects" });
  await expect(table.getByRole("navigation", { name: "Project filters" })).toContainText("Open 2");
  await expect(table.locator("tbody tr")).toHaveText([
    /Lamp.*LA.*Paused.*0 of 1 done.*3 waiting on you.*None.*Revisit due 2026-03-14/s,
    /Synth.*SY.*Active.*1 of 5 done.*2 waiting on you.*1 working · 1 waiting on you · 1 claim lapsed.*SY-7 Record demo/s,
  ]);
  await table.getByRole("button", { name: "Synth", exact: true }).click();
  await expect(view(page)).toHaveAccessibleName("Synth");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(table.getByRole("button", { name: "Synth", exact: true })).toBeFocused();

  // Portfolio counts the same, on its cards and in its table (B88).
  await portfolio(page);
  const card = (title: string) => page.locator(".card", { hasText: title }).locator(".card-meta");
  await expect(card("Lamp")).toContainText("3 waiting on you");
  await expect(card("Synth")).toContainText("2 waiting on you");
  await expect(card("Synth").getByText("2 waiting on you")).toHaveCSS("color", amber);
  await page.screenshot({ path: "test-results/portfolio-needs.png", fullPage: true });
  await page.getByRole("button", { name: "Table view" }).click();
  await expect(page.getByRole("row", { name: /Lamp/ })).toContainText("3 waiting on you");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(now).toBeVisible();

  // Pausing is not amber; nothing is amber except what waits on you, here or in the header.
  await agents.getByRole("button", { name: "Pause all agents" }).click();
  await expect(agents.getByRole("button", { name: "Resume agents" })).toBeVisible();
  await expect(agents).toContainText("Agents are paused.");
  await expect(header(page).getByRole("button", { name: "Agents paused" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { calls: unknown[] }).calls)).toEqual([
    { type: "pause", paused: true },
  ]);
  for (const root of [now, header(page)]) {
    const strays = await root.evaluate((el) =>
      [...el.querySelectorAll("*")]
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
    await expect(root.locator("[data-tone=wait]").first()).toBeVisible();
  }

  // One column at 360 pixels, with the tables stacked.
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  const needs = await now.getByRole("region", { name: "Needs you" }).boundingBox();
  const done = await landed.boundingBox();
  expect(needs?.x).toBe(done?.x);
  await expect(moving.locator("thead")).toBeHidden();
  await expect(moving.locator("tbody td").first()).toHaveCSS("display", "block");
  await page.screenshot({ path: "test-results/now-narrow.png", fullPage: true });
});

/**
 * Synth for the project page (B58, B59): an agent review, the owner's issue Tune resonance with the
 * owner's own subtask Log readings and Builder's task Measure, blocked and planned work, a person's
 * work, an agent idea, an idea of the owner's and finished work; and one held request.
 */
function projectSynth(at: Date) {
  const { iso, make, item, add } = b58Kit(at);
  const builder = { kind: "Agent", name: "Builder" };
  const asBuilder = { agent: "Builder", session: "s1" };
  // Synth: an agent review, an issue whose task an agent works on, blocked and planned work,
  // a person's work, an agent idea, an idea of the owner's and finished work.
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
  const idea = item("Ladder variant", {
    lane: "Later",
    suggestion: "open",
    creator: { kind: "Agent", name: "Planner" },
  });
  synth = add(synth, { type: "create", item: idea }, -30, { agent: "Planner" });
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
  await openFromNow(page, "Synth");
  const d = view(page);
  await expect(d.getByRole("heading", { level: 1, name: "Synth" })).toBeFocused();
  await expect(d.locator(".project-bar")).toContainText("SY");
  await expect(d.locator(".project-bar")).toContainText("Active");

  // What needs you here, by the same rule and count as Now.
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
  const inbox = page.getByRole("region", { name: "Requests" });
  await expect(inbox.locator(".inbox-row[data-kind=review]")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(strip.getByRole("button", { name: /Filter sweep/ })).toBeFocused();

  // Areas: open top-level work as chips, waiting first, with the stage in words.
  const map = d.getByRole("region", { name: "Areas" });
  await expect(map.locator(".section-head")).toContainText("1 of 6 done");
  await expect(map.locator(".map-row")).toHaveText([
    /Sound.*1 done.*SY-2.*Filter sweep.*Waiting on you.*SY-3.*Tune resonance.*Working.*SY-5.*Wire jack.*Blocked/s,
    /Other.*0 done.*SY-7.*Paint case.*In work.*SY-6.*Pick knobs.*To do/s,
  ]);
  // Choosing a chip shows its detail beside the map; agent text is inert Markdown.
  const chip = map.getByRole("button", { name: /Filter sweep/ });
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  const detail = map.getByRole("region", { name: "SY-2 Filter sweep" });
  await expect(detail.getByRole("heading", { name: "SY-2 Filter sweep" })).toBeFocused();
  await expect(detail.locator(".work-stage")).toHaveText(
    "Waiting on you · Sound · Builder (agent)",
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
  const more = header(page).getByRole("button", { name: "More", exact: true });
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(more).toBeFocused();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(detail).toBeVisible();
  // Open in All work, then Back returns to the chosen chip's detail.
  await detail.getByRole("button", { name: "Open in All work" }).click();
  await expect(d.getByRole("link", { name: "All work (6 open)" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(d.locator(".inspector")).toContainText("Filter sweep");
  await page.keyboard.press("Escape");
  await expect(detail.getByRole("button", { name: "Open in All work" })).toBeFocused();
  // Escape clears the chip and returns to it; the next Escape goes Back.
  await page.keyboard.press("Escape");
  await expect(chip).toBeFocused();
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await expect(detail).toHaveCount(0);
  await expect(map.getByLabel("Add to project")).toBeVisible();

  // In work: agent and owner work with who holds it, tasks, last heard and state.
  const work = d.getByRole("region", { name: "In work" });
  await expect(work.locator(".inwork-row")).toHaveText([
    /SY-2 Filter sweep.*Sound.*Builder \(agent\).*session s1.*No agent tasks.*Heard 10 min ago.*Waiting on you/s,
    /SY-3 Tune resonance.*Sound.*Builder \(agent\).*session s1.*0 of 1 agent tasks done.*Heard 3 min ago.*Working/s,
    /SY-7 Paint case.*Other.*Sam.*No agent tasks.*In work/s,
  ]);
  // Show agent work is off by default and stays as set for the session.
  const toggle = work.getByRole("checkbox", { name: "Show agent work" });
  await expect(toggle).not.toBeChecked();
  await expect(work.locator(".agent-tasks")).toHaveCount(0);
  await toggle.check();
  await expect(
    work.getByRole("list", { name: "Tasks under Tune resonance" }).locator("li"),
  ).toHaveText([/SY-10.*Measure.*Agent task · Builder.*In work/]);
  // Log readings is the owner's own subtask, not an agent task (B59).
  await expect(work).not.toContainText("Log readings");
  await d.getByRole("button", { name: "Back", exact: true }).click();
  await openFromNow(page, "Synth");
  await expect(work.getByRole("checkbox", { name: "Show agent work" })).toBeChecked();

  // Up next, Triage and Ideas; then links to the rest of the project.
  await expect(d.getByRole("region", { name: "Up next" })).toContainText("Pick knobs");
  await expect(d.getByRole("region", { name: /Triage/ })).toContainText("Ladder variant");
  await expect(d.getByRole("region", { name: "Ideas" })).toContainText("Case sketch");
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
  await expect(chip.locator("[data-tone=wait]")).toHaveText("Waiting on you");
  await expect(
    map.getByRole("button", { name: /Wire jack/ }).locator("[data-tone=wait]"),
  ).toHaveCount(0);

  // The overview, the header and Now agree on what needs you.
  const home = header(page).getByRole("link", { name: /^Now/ });
  await expect(home).toHaveAccessibleName("Now, 3 need you");
  await home.click();
  const projects = page.getByRole("region", { name: "Projects" });
  await expect(projects.locator("tbody tr", { hasText: "Synth" })).toContainText(
    "3 waiting on you",
  );
  await expect(
    page.getByRole("region", { name: "Now" }).getByRole("heading", { name: /^Needs you/ }),
  ).toHaveText("Needs you 3");
  await openFromNow(page, "Synth");

  // One column at 360 pixels.
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  const rows = await map.locator(".map-rows").boundingBox();
  const side = await map.locator(".map-detail").boundingBox();
  expect(side?.x).toBe(rows?.x);
  const next = await d.getByRole("region", { name: "Up next" }).boundingBox();
  const ideas = await d.getByRole("region", { name: "Ideas" }).boundingBox();
  expect(ideas?.x).toBe(next?.x);
  await page.screenshot({ path: "test-results/project-narrow.png", fullPage: true });
  await page.keyboard.press("Escape");
  await expect(d).toHaveAccessibleName("Now");
});

test("Show agent work reveals agent tasks in every view and changes no count (B59)", async ({
  page,
}) => {
  const at = new Date(2026, 2, 14, 12);
  // Measure (SY-10) is Builder's task under Tune resonance (SY-3); Log readings (SY-4) is the owner's.
  const { synth, pending, make } = projectSynth(at);
  await stubDesktop(page, at, [synth, make("Lamp")], pending);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const home = header(page).getByRole("link", { name: /^Now/ });
  await expect(home).toHaveAccessibleName("Now, 3 need you");
  const synthRow = page.getByRole("region", { name: "Projects" }).locator("tbody tr", {
    hasText: "Synth",
  });
  const projectsRow = await synthRow.textContent();
  // Now never lists agent tasks: Moving counts them on the owner's issue.
  await expect(
    page.getByRole("region", { name: "Moving" }).locator("tbody tr", { hasText: "Tune resonance" }),
  ).toContainText("0 of 1 agent tasks done");

  // Off at launch. The project page lists the owner's work, with Builder's task as a count.
  await openFromNow(page, "Synth");
  const d = view(page);
  const map = d.getByRole("region", { name: "Areas" });
  await map.getByRole("button", { name: /Tune resonance/ }).click();
  const detail = map.getByRole("region", { name: "SY-3 Tune resonance" });
  const detailTasks = detail.getByRole("list", { name: "Tasks under Tune resonance" });
  await expect(detail.locator(".work-rollup")).toHaveText("0 of 1 agent tasks done");
  await expect(detailTasks.getByRole("listitem")).toHaveText([/SY-4.*Log readings.*To do/s]);
  const work = d.getByRole("region", { name: "In work" });
  await expect(work.getByRole("checkbox", { name: "Show agent work" })).not.toBeChecked();
  await expect(work.locator(".agent-tasks")).toHaveCount(0);
  await expect(work).toContainText("0 of 1 agent tasks done");
  const upNext = await d.getByRole("region", { name: "Up next" }).textContent();
  const areas = await map.locator(".section-head").textContent();

  // All work on the project: the issue carries the roll-up and its owner subtask shows; the task does not.
  await projectLink(page, "All work");
  await expect(d.getByRole("link", { name: "All work (6 open)" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(d.getByRole("checkbox", { name: "Show agent work" })).not.toBeChecked();
  const tickets = d.locator(".ticket");
  await expect(tickets.filter({ hasText: "SY-3 ·" })).toContainText("0 of 1 agent tasks done");
  await expect(tickets.filter({ hasText: "SY-4 ·" })).toContainText("Log readings");
  await expect(tickets.filter({ hasText: "Measure" })).toHaveCount(0);

  // The palette finds a hidden task by its exact key only, and opens it marked as Builder's.
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const input = palette.getByRole("combobox");
  await input.fill("measure");
  await expect(palette.getByRole("option", { name: /SY-10/ })).toHaveCount(0);
  await input.fill("sy-10");
  await expect(palette.getByRole("option").first()).toHaveText(
    /SY-10 Measure.*Synth · Agent task · Builder/,
  );
  await input.press("Enter");
  await expect(d.locator(".inspector .key")).toHaveText("SY-10");
  await expect(d.locator(".inspector")).toContainText("Agent task · Builder");
  await expect(tickets.filter({ hasText: "Measure" })).toHaveCount(0);

  // The cross-project list: the same.
  await page.keyboard.press("Control+k");
  await input.fill("all work");
  await input.press("Enter");
  const all = page.getByRole("region", { name: "All work" });
  const rows = all.locator("tbody tr");
  await expect(all.locator("th").first()).toHaveText("Work item · 10");
  await expect(rows.filter({ hasText: "SY-3 ·" })).toContainText("0 of 1 agent tasks done");
  await expect(rows.filter({ hasText: "Measure" })).toHaveCount(0);

  // The control room shows Builder's task on the issue, and Take over says it claims the issue.
  await more(page, "Control room");
  const room = page.getByRole("region", { name: "Control room" });
  const ready = await room.getByRole("region", { name: "Ready to dispatch" }).textContent();
  const lane = room.getByRole("region", { name: "Agent Builder" });
  await expect(lane.locator(".lane-item")).toHaveText([
    /SY-2 Filter sweep.*Leased until/s,
    /SY-3 Tune resonance.*0 of 1 agent tasks done.*Working on an agent task under it/s,
  ]);
  await expect(
    lane.getByRole("button", { name: "Take over SY-3, not the agent tasks under it" }),
  ).toBeVisible();
  await expect(lane.getByRole("list", { name: "Builder recent activity" })).not.toContainText(
    "Measure",
  );

  // On: the task shows itself, and Take over acts on it.
  const toggle = room.getByRole("checkbox", { name: "Show agent work" });
  await toggle.check();
  await expect(lane.locator(".lane-item")).toHaveText([
    /SY-2 Filter sweep.*Leased until/s,
    /SY-10 Measure.*Agent task · Builder.*Leased until/s,
  ]);
  await expect(lane.getByRole("button", { name: "Take over SY-10", exact: true })).toBeVisible();
  await expect(lane.getByRole("list", { name: "Builder recent activity" })).toContainText(
    /Claimed.*SY-10.*Measure.*Agent task · Builder/s,
  );
  expect(await room.getByRole("region", { name: "Ready to dispatch" }).textContent()).toBe(ready);

  // The palette turns it off and on again.
  await page.keyboard.press("Control+k");
  await input.fill("agent work");
  await expect(palette.getByRole("option")).toHaveText([
    /Hide agent work\s*Command/,
    /Running work with agents\s*Command/,
  ]);
  await input.press("Enter");
  await expect(toggle).not.toBeChecked();
  await expect(lane).toContainText("SY-3 Tune resonance");
  await page.keyboard.press("Control+k");
  await input.fill("agent work");
  await expect(palette.getByRole("option")).toHaveText([
    /Show agent work\s*Command/,
    /Running work with agents\s*Command/,
  ]);
  await input.press("Enter");
  await expect(toggle).toBeChecked();

  // It stays on from page to page; the header, Now's tables and the project counts do not move.
  await home.click();
  await expect(home).toHaveAccessibleName("Now, 3 need you");
  expect(await synthRow.textContent()).toBe(projectsRow);
  await openFromNow(page, "Synth");
  await expect(work.getByRole("checkbox", { name: "Show agent work" })).toBeChecked();
  await expect(
    work.getByRole("list", { name: "Tasks under Tune resonance" }).getByRole("listitem"),
  ).toHaveText([/SY-10.*Measure.*Agent task · Builder.*In work/s]);
  await map.getByRole("button", { name: /Tune resonance/ }).click();
  await expect(detail.locator(".work-rollup")).toHaveText("0 of 1 agent tasks done");
  await expect(detailTasks.getByRole("listitem")).toHaveText([
    /SY-4.*Log readings.*To do/s,
    /SY-10.*Measure.*Agent task · Builder.*In work/s,
  ]);
  expect(await d.getByRole("region", { name: "Up next" }).textContent()).toBe(upNext);
  expect(await map.locator(".section-head").textContent()).toBe(areas);
  await projectLink(page, "All work");
  await expect(d.getByRole("link", { name: "All work (6 open)" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(d.getByRole("checkbox", { name: "Show agent work" })).toBeChecked();
  await expect(tickets.filter({ hasText: "Measure" })).toContainText("Agent task · Builder");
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
    "SY-10 · Subtask · Agent task · Builder",
  );
  await page.screenshot({ path: "test-results/agent-work.png", fullPage: true });

  // One column at 360 pixels, with the tasks shown.
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await projectLink(page, "Overview");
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
    synth = add(synth, { type: "create", item: task }, -40 + n, { agent: "Builder" });
  }
  await stubDesktop(page, at, [synth, make("Lamp")], pending);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  // Builder's task in review is not the owner's to review.
  const home = header(page).getByRole("link", { name: /^Now/ });
  await expect(home).toHaveAccessibleName("Now, 3 need you");
  await openFromNow(page, "Synth");
  const d = view(page);
  const work = d.getByRole("region", { name: "In work" });
  await expect(work).toContainText("2 of 12 agent tasks done, 3 blocked");
  await work.getByRole("checkbox", { name: "Show agent work" }).check();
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
  await work.getByRole("checkbox", { name: "Show agent work" }).uncheck();

  // The control room at 360 pixels: the roll-up on Builder's row wraps inside the page.
  await more(page, "Control room");
  const room = page.getByRole("region", { name: "Control room" });
  const lane = room.getByRole("region", { name: "Agent Builder" });
  await page.setViewportSize({ width: 360, height: 740 });
  const tier = lane.locator(".lane-tier");
  await expect(tier).toHaveText("2 of 12 agent tasks done, 3 blocked");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  const box = await tier.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(360);
  await page.screenshot({ path: "test-results/control-narrow.png", fullPage: true });
});

test("an agent's review stays out of Needs you and shows quietly in Moving and In work (B58)", async ({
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

  // Needs you and its count leave the agent's reviews out.
  const home = header(page).getByRole("link", { name: /^Now/ });
  await expect(home).toHaveAccessibleName("Now, 3 need you");
  const now = page.getByRole("region", { name: "Now", exact: true });
  await expect(now.locator(".now-row")).toHaveCount(3);
  await expect(now.getByRole("region", { name: "Needs you" })).not.toContainText("Pick knobs");
  await expect(now.getByRole("region", { name: "Agents" }).locator(".now-states > div")).toHaveText(
    ["Working1", "Waiting on you1", "Quiet0", "Claim lapsed0"],
  );

  // Moving lists the owner's work under review in plain words, never amber.
  const moving = now.getByRole("region", { name: "Moving" });
  await expect(moving.locator("tbody tr")).toHaveText([
    /SY-2 Filter sweep.*Builder.*Waiting on you/s,
    /SY-3 Tune resonance.*Builder.*0 of 2 agent tasks done.*Working/s,
    /SY-6 Pick knobs.*Builder · session s1.*No agent tasks.*20 min ago.*In review by Coordinator/s,
  ]);
  const amber = "rgb(122, 70, 0)";
  const review = moving.getByText("In review by Coordinator");
  await expect(review).not.toHaveAttribute("data-tone", "wait");
  await expect(review).not.toHaveCSS("color", amber);

  // The project page: not in the strip, and In work says who reviews it, without amber.
  await openFromNow(page, "Synth");
  const d = view(page);
  const strip = d.getByRole("region", { name: "3 need you here" });
  await expect(strip).not.toContainText("Pick knobs");
  const work = d.getByRole("region", { name: "In work" });
  const row = work.locator(".inwork-row", { hasText: "Pick knobs" });
  await expect(row).toHaveText(/SY-6 Pick knobs.*Builder \(agent\).*In review by Coordinator/s);
  await expect(row.locator("[data-tone=wait]")).toHaveCount(0);
  const map = d.getByRole("region", { name: "Areas" });
  const chip = map.getByRole("button", { name: /Pick knobs/ });
  await expect(chip).toContainText("In review by Coordinator");
  await expect(chip.locator("[data-tone=wait]")).toHaveCount(0);

  // Builder's own task under review stays hidden until Show agent work is on.
  await expect(work).not.toContainText("Calibrate");
  await work.getByRole("checkbox", { name: "Show agent work" }).check();
  const tasks = work.getByRole("list", { name: "Tasks under Tune resonance" });
  await expect(tasks.getByRole("listitem").filter({ hasText: "Calibrate" })).toContainText(
    "In review by Coordinator",
  );
  await expect(tasks.locator("[data-tone=wait]")).toHaveCount(0);
  await expect(home).toHaveAccessibleName("Now, 3 need you");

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

  // A long review line wraps on Now at 360 pixels.
  await work.getByRole("checkbox", { name: "Show agent work" }).uncheck();
  await home.click();
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(moving.getByText("In review by Coordinator")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});
