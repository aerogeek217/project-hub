import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { IdeaDesk } from "./fixtures/idea-desk";

/* One kind of idea in the owner's window (H38, B65): the one list, what can become of a loose
   idea, the form with its project, and what a project says of ideas and of what is planned for
   later. A stubbed desktop answers by the store's rules. Everything in it is made up. */
const at = new Date(2026, 11, 23, 12);
const view = (page: Page) => page.locator("main > .page");
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const part = (page: Page, name: string | RegExp) => view(page).getByRole("region", { name });
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const ideas = (page: Page) => page.getByRole("dialog", { name: "Planning" });
const rows = (page: Page) => ideas(page).getByRole("region", { name: "Ideas" });
const form = (page: Page) => page.getByRole("dialog", { name: "Add an idea" });
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/ideas-${name}.png` });
/** Whether all of it shows: in the window, and with nothing lying over its middle or its corners. */
const uncovered = (element: Element) => {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  const [x, y] = [(left + right) / 2, (top + bottom) / 2];
  return [
    [x, y],
    [left + 9, top + 9],
    [right - 9, bottom - 9],
  ].every(([at = 0, down = 0]) => element.contains(document.elementFromPoint(at, down)));
};
/** At 360 wide. Nothing scrolls sideways. */
async function narrow(page: Page, open: Locator, name: string) {
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await open.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0);
  await shot(page, `${name}-360`);
  await page.setViewportSize({ width: 1280, height: 900 });
}

/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
async function desk() {
  const { module } = await runnerImport<typeof import("./fixtures/idea-desk")>(
    fileURLToPath(new URL("./fixtures/idea-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.IdeaDesk(at);
}
async function open(page: Page, d: IdeaDesk) {
  await page.clock.install({ time: at });
  await page.exposeFunction("hubProjects", () => d.projects());
  await page.exposeFunction("hubWork", (cmd: unknown) => d.work(cmd));
  await page.exposeFunction("hubSettings", (input?: unknown) => d.settings(input ?? undefined));
  await page.exposeFunction("hubEntries", () => d.entries);
  await page.exposeFunction("hubPlan", (cmd: Parameters<IdeaDesk["journal"]>[0]) => d.journal(cmd));
  await page.addInitScript(() => {
    const hub = window as unknown as Record<string, (input?: unknown) => Promise<unknown>>;
    Object.assign(window, {
      portfolio: {
        holding: async () => {},
        list: async () => ({ version: 2, projects: await hub.hubProjects?.() }),
        work: (cmd: unknown) => hub.hubWork?.(cmd),
        planning: () => hub.hubEntries?.(),
        plan: (cmd: unknown) => hub.hubPlan?.(cmd),
        preferences: (input?: unknown) => hub.hubSettings?.(input),
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: async () => ({ grants: [], events: [], changes: 0 }),
      },
    });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Now", exact: true, level: 1 })).toBeVisible();
}
async function openIdeas(page: Page) {
  const header = page.getByRole("banner");
  await button(header, "More").click();
  await button(header, "Ideas").click();
  await expect(ideas(page)).toBeVisible();
}
async function openProject(page: Page, name = "Synth") {
  await button(page.getByRole("region", { name: "Projects" }), name).click();
  await expect(view(page)).toHaveAccessibleName(name);
}
const parked = (d: IdeaDesk, title: string) => {
  const id = d.idea(title, "", { agent: "" });
  d.decide(id, { outcome: "park" }, -10, "");
  return id;
};

test("one list has every idea, with its project or none yet (B65)", async ({ page }) => {
  const d = await desk();
  parked(d, "Tape echo");
  d.idea("Second voice");
  await d.loose("Plant shelf");
  const lamp = await d.loose("Desk lamp", "Warm light", "Scout");
  const old = await d.loose("Old hook");
  await d.tell({ type: "drop", ideaId: old });
  await open(page, d);
  await openIdeas(page);
  const listed = rows(page).locator(":scope > .ticket");
  await expect(listed).toHaveCount(3);
  await expect(rows(page).getByRole("button", { name: /Desk lamp/ })).toContainText(
    "No project yet · from Scout",
  );
  await expect(rows(page).getByRole("button", { name: /Tape echo/ })).toContainText("Synth · SY-1");
  await shot(page, "list");
  await narrow(page, ideas(page), "list");

  // What was dropped is behind the fold, and can be put back.
  await expect(rows(page).getByRole("button", { name: /Old hook/ })).toBeHidden();
  await rows(page).getByText("What became of 1 more").click();
  await rows(page)
    .getByRole("button", { name: /Old hook/ })
    .click();
  await expect(ideas(page)).toContainText("You dropped this.");
  await expect(ideas(page).getByRole("textbox", { name: "Message", exact: true })).toHaveCount(0);
  await button(ideas(page), "Put back").click();
  await expect(ideas(page).getByRole("heading", { name: "Old hook" })).toBeFocused();
  await expect(listed).toHaveCount(4);
  await button(ideas(page), "Drop").click();
  await expect(ideas(page)).toContainText("You dropped this.");
  await expect(listed).toHaveCount(3);

  const show = ideas(page).getByLabel("Show");
  await show.selectOption("No project yet");
  await expect(listed).toHaveCount(2);
  await show.selectOption("Synth");
  await expect(listed).toHaveCount(1);
  await listed.click();
  await expect(ideas(page)).toHaveCount(0);
  await expect(view(page).getByRole("heading", { name: "Tape echo" })).toBeFocused();

  await openIdeas(page);
  await button(ideas(page), "1 idea waits in Triage").click();
  await expect(ideas(page)).toHaveCount(0);
  await expect(view(page)).toContainText("Second voice");
  expect(d.entries.filter((e) => "ideaId" in e.action && e.action.ideaId === lamp)).toEqual([]);
});

test("an idea goes into a project once the owner knows who can read it there (B65)", async ({
  page,
}) => {
  const d = await desk();
  const lamp = await d.loose("Desk lamp", "Warm light");
  await open(page, d);
  await openIdeas(page);
  const message = ideas(page).getByRole("textbox", { name: "Message", exact: true });
  await message.fill("In brass");
  // A message that isn't sent yet would be lost.
  await button(ideas(page), "Put it in a project…").click();
  const line = ideas(page).getByRole("alert");
  await expect(line).toHaveText("Send this message first, or clear it.");
  await expect(message).toBeFocused();
  // Both can be seen, with nothing over them, in a low window too.
  for (const height of [900, 560]) {
    await page.setViewportSize({ width: 1280, height });
    await button(ideas(page), "Put it in a project…").click();
    for (const one of [line, message]) await expect.poll(() => one.evaluate(uncovered)).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await button(ideas(page), "Send message").click();
  await expect(message).toHaveValue("");
  await expect(message).toBeFocused();

  // A message that comes while the owner makes a project of it shows above what they changed.
  const more = { type: "turn", ideaId: lamp, kind: "Note", source: "" } as const;
  await button(ideas(page), "Make it a project").click();
  await ideas(page).getByLabel("Project title").fill("Bright lamp");
  await d.tell({ ...more, text: "It flickers" }, "You");
  await button(ideas(page), "Create project").click();
  await expect(line).toContainText("changed since you read it");
  const news = ideas(page).getByRole("region", { name: "Written since you opened this" });
  await expect(news).toContainText("You (agent)");
  await expect(news).toContainText("It flickers");
  await expect(news.getByRole("heading")).toBeFocused();
  await expect(ideas(page).getByLabel("Project title")).toHaveValue("Bright lamp");
  await shot(page, "since");
  await button(ideas(page), "Cancel").click();

  await button(ideas(page), "Put it in a project…").click();
  const project = ideas(page).getByLabel("Project");
  await expect(project).toBeFocused();
  await project.selectOption("Synth");
  await expect(ideas(page).getByRole("status")).toHaveText(
    "Agents that work in Synth can then read all of this, every message included. It goes on as an idea there, and can't be taken out again.",
  );
  await shot(page, "put");
  await button(ideas(page), "Cancel").click();
  await expect(button(ideas(page), "Put it in a project…")).toBeFocused();
  await button(ideas(page), "Put it in a project…").click();
  await project.selectOption("Synth");
  // An agent writes in it before the owner is done, and they read that first.
  await d.tell({ ...more, text: "It gets hot" }, "Scout");
  await button(ideas(page), "Put it in the project").click();
  await expect(ideas(page).getByRole("alert")).toContainText("changed since you read it");
  await expect(ideas(page)).toContainText("It gets hot");
  await button(ideas(page), "Put it in the project").click();
  await expect(ideas(page)).toContainText("You put this in Synth. It goes on there as SY-1.");
  await expect(message).toHaveCount(0);
  await button(ideas(page), "Open SY-1").click();
  await expect(view(page).getByRole("heading", { name: "Desk lamp" })).toBeFocused();
  await expect(view(page)).toContainText("In brass");
});

test("the form adds an idea to a project or to none, and keeps the words when that changes (B65)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await button(view(page), "Add idea").click();
  const what = form(page).getByLabel("What's the idea?");
  const project = form(page).getByLabel("Project");
  await expect(what).toBeFocused();
  await expect(project.locator("option:checked")).toHaveText("Synth");
  await what.fill("Desk lamp\nWarm light");
  await project.selectOption("No project yet");
  await expect(project).toHaveAccessibleDescription(
    "It's kept under Ideas. You can put it in a project later, or make it one.",
  );
  await form(page).getByText("Category and opening question").click();
  await form(page).getByLabel("Start from").selectOption("Workshop");
  await expect(form(page).getByLabel("Category", { exact: true })).toHaveValue("Workshop");
  await form(page).getByLabel("Opening question").fill("Which wood?");
  await shot(page, "form");
  await narrow(page, form(page), "form");
  // A project has no place for either, and the form says what becomes of them.
  await project.selectOption("Synth");
  await expect(project).toHaveAccessibleDescription(
    "It's kept under Ideas. No agent works on it until you accept it. The opening question goes into its description. The category “Workshop” doesn't go along.",
  );
  await project.selectOption("No project yet");
  // Closed and opened again, it is all still there.
  await page.keyboard.press("Escape");
  await button(view(page), "Add idea").click();
  await expect(what).toHaveValue("Desk lamp\nWarm light");
  await expect(project.locator("option:checked")).toHaveText("No project yet");
  await expect(form(page)).toContainText("This is what you had before, for no project yet.");
  await button(form(page), "Add idea").click();
  await expect(form(page)).toHaveCount(0);
  await expect(bar(page)).toContainText("Added “Desk lamp” to Ideas.");
  expect(d.entries.map((e) => e.action)).toEqual([
    {
      type: "idea",
      title: "Desk lamp",
      category: "Workshop",
      prompt: "Which wood?",
      text: "Warm light",
    },
  ]);
  await button(bar(page), "Open").click();
  await expect(ideas(page).getByRole("heading", { name: "Desk lamp" })).toBeVisible();

  // The same form opens from the window, which then shows what it saved.
  await button(ideas(page), "New idea").click();
  await expect(project.locator("option:checked")).toHaveText("No project yet");
  await what.fill("Tape echo");
  await project.selectOption("Synth");
  await button(form(page), "Add idea").click();
  await expect(rows(page).getByRole("button", { name: /Tape echo/ })).toContainText("Synth · SY-1");
  await button(ideas(page), "New idea").click();
  await what.fill("Plant shelf");
  await button(form(page), "Add idea").click();
  await expect(ideas(page).getByRole("heading", { name: "Plant shelf" })).toBeVisible();
  await button(ideas(page), "Close planning").click();
  await button(bar(page), "Undo").last().click();
  await expect(bar(page)).toContainText("Dropped “Plant shelf”.");
});

test("a start keeps the opening question the owner typed, and fills in any other (PH-48)", async ({
  page,
}) => {
  const d = await desk();
  const prompt = "How much light is there?";
  const text = "Plant shelf";
  await d.tell({ type: "idea", title: text, category: "Home", prompt, text });
  await open(page, d);
  await openIdeas(page);
  await button(ideas(page), "New idea").click();
  await form(page).getByText("Category and opening question").click();
  const start = form(page).getByLabel("Start from");
  const chosen = start.locator("option:checked");
  const category = form(page).getByLabel("Category", { exact: true });
  const question = form(page).getByLabel("Opening question");

  // With nothing typed, each start brings its own question, also in place of another start's.
  await start.selectOption("Workshop");
  await expect(question).toHaveValue(/^What materials/);
  await start.selectOption("Reuse · Plant shelf");
  await expect(question).toHaveValue(prompt);
  await start.selectOption("Freeform");
  await expect(question).toHaveValue("");

  // What the owner typed stays, whatever they choose, and the form shows what that was.
  await question.fill("How heavy can it be?");
  for (const [name, its] of [
    ["Electronics", "Electronics"],
    ["Reuse · Plant shelf", "Home"],
    ["Freeform", "General"],
    ["Workshop", "Workshop"],
  ] as const) {
    await start.selectOption(name);
    await expect(question).toHaveValue("How heavy can it be?");
    await expect(category).toHaveValue(its);
    await expect(chosen).toHaveText(name);
  }
  await shot(page, "own-question");

  // Once the box is empty the same start can be chosen again, and fills it in.
  await question.fill("");
  await expect(chosen).toHaveText("Freeform");
  await start.selectOption("Workshop");
  await expect(question).toHaveValue(/^What materials/);

  // A start's question that the owner changed is theirs too, and is what is saved.
  await question.fill("What materials do I have?");
  await start.selectOption("Software");
  await expect(question).toHaveValue("What materials do I have?");
  await form(page).getByLabel("What's the idea?").fill("Desk lamp");
  await button(form(page), "Add idea").click();
  await expect(form(page)).toHaveCount(0);
  expect(d.entries.at(-1)?.action).toEqual({
    type: "idea",
    title: "Desk lamp",
    category: "Software",
    prompt: "What materials do I have?",
    text: "Desk lamp",
  });
});

test("a project shows what is planned for later, and says once what Hub sorted (B65)", async ({
  page,
}) => {
  const d = await desk();
  for (const title of ["Tape echo", "Fold flat"]) d.issue(title, { lane: "Later" });
  d.issue("Order the case", { lane: "Later", priority: "High" });
  d.sort();
  await open(page, d);
  await openProject(page);
  const note =
    "When it was updated, Hub kept 2 entries from Later as ideas. The other one in Later now counts as planned.";
  await expect(part(page, "Ideas")).toContainText(note);
  await expect(part(page, "Up next")).toContainText("Nothing is planned to come next.");
  await part(page, "Ideas").scrollIntoViewIfNeeded();
  await shot(page, "sorted");
  await button(part(page, "Ideas"), "Got it").click();
  await expect(part(page, "Ideas").getByRole("heading", { name: "Ideas" })).toBeFocused();
  await page.reload();
  await openProject(page);
  await expect(part(page, "Ideas")).toContainText("Tape echo");
  await expect(part(page, "Ideas")).not.toContainText("When it was updated");

  await button(part(page, "Up next"), "1 planned for later").click();
  await expect(button(view(page), "Roadmap")).toHaveAttribute("aria-pressed", "true");
  await view(page)
    .getByRole("button", { name: /Tape echo/ })
    .click();
  const panel = view(page).locator(".inspector");
  await expect(panel).toContainText("Kept as an idea at the update");
  await expect(panel).toContainText("Hub");
  await expect(panel).not.toContainText("Migration");
});

test("the owner makes an idea of planned work nobody has started (B65)", async ({ page }) => {
  const d = await desk();
  d.issue("Order the case", { lane: "Next" });
  const begun = d.issue("Wire the jack");
  d.claim(begun, -5);
  await open(page, d);
  await openProject(page);
  await view(page)
    .getByRole("link", { name: /^All work/ })
    .click();
  const panel = view(page).locator(".inspector");
  const ticket = (name: RegExp) => view(page).locator(".ticket").filter({ hasText: name });
  await ticket(/Wire the jack/).click();
  await expect(panel.getByRole("heading", { name: "Wire the jack" })).toBeVisible();
  await expect(button(panel, "Make it an idea")).toHaveCount(0);
  await ticket(/Order the case/).click();
  await shot(page, "make");
  await button(panel, "Make it an idea").click();
  await expect(panel.getByRole("heading", { name: "Order the case" })).toBeFocused();
  await expect(button(panel, "Make it an idea")).toHaveCount(0);
  expect(d.sent).toMatchObject([{ type: "triage", outcome: "park" }]);
  await view(page).getByRole("link", { name: "Overview", exact: true }).click();
  await expect(part(page, "Ideas")).toContainText("Order the case");
  await expect(part(page, "Up next")).not.toContainText("Order the case");
});
