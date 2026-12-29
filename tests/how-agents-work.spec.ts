import { expect, type Page, test } from "@playwright/test";
import type { Instructions } from "../packages/contracts/planning";
import { hears, open, rulesDesk, sideways } from "./fixtures/idea-page";
import { command, howAgentsWork, menu, openProject, ready, view } from "./fixtures/nav";
import { boatyard, forDocument, knots, shared } from "./fixtures/rules";

/* Running work with agents and the saved workflows on the page "How agents work" (B156, PH-67).
   A stubbed desktop with made-up text. No agent is started and nothing real is read. */
test.use({ timezoneId: "Europe/Amsterdam" });
type Desk = Awaited<ReturnType<typeof rulesDesk>>;
const phone = { width: 390, height: 844 };
const knotsPage = "5d8f7a52-6a0e-4a7c-9d43-1b0c1f0e6a11";
const box = (page: Page) => page.getByRole("region", { name: "How agents work" });
const pane = (page: Page) => box(page).getByRole("complementary");
const title = (page: Page) => pane(page).getByRole("heading", { level: 2 });
const row = (page: Page, name: string | RegExp) =>
  box(page).locator(".ip-rows").getByRole("button", { name });
const press = (page: Page, name: string) =>
  pane(page).getByRole("button", { name, exact: true }).click();
const said = (page: Page) => box(page).getByRole("status").last();
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/work-${name}.png` });
const running = /^Running work with agents/;
/** The message for one of the three, as it stands on the page to copy. */
const message = (page: Page, role: string) =>
  pane(page)
    .locator(".running-copy")
    .filter({ has: page.getByRole("button", { name: `Copy what to tell ${role}` }) })
    .locator("pre");
const from = (page: Page) => pane(page).locator(".running-from");

const steps = (instruction: string, more: object = {}) =>
  ({
    title: "Launch a boat",
    purpose: "Get her into the water in one piece.",
    steps: [{ instruction, gate: true, evidence: "A dry bilge", ...more }],
  }) as Instructions;
/** A skill, and a workflow with two versions of which an agent wrote the second. */
async function saved(d: Desk) {
  const skill = await d.tell({
    type: "publish",
    kind: "Skill",
    content: { ...steps("Tap along the keel"), title: "Look for leaks", purpose: "Find them" },
  });
  const content = steps("Look her over", { skillId: skill });
  const first = await d.tell({ type: "publish", kind: "Workflow", content });
  const second = await d.tell(
    {
      ...{ type: "publish", kind: "Workflow", previous: first },
      content: steps("Look her over twice", { skillId: skill }),
    },
    "Builder",
  );
  return { skill, first, second };
}

test("the messages are Hub's own until the owner writes one, and then follow it (B156, PH-67)", async ({
  page,
}) => {
  const d = await rulesDesk();
  await open(page, d);
  await howAgentsWork(page, running);
  await expect(title(page)).toHaveText("Running work with agents");
  await expect(message(page, "a reviewer")).toContainText("Review what other agents finished");
  await expect(message(page, "a coordinator")).toContainText(
    "Have a separate reviewer look at finished work before you do.",
  );
  await expect(from(page)).toHaveText(Array(3).fill("This is Hub's default text. Customize"));
  await expect(pane(page)).toContainText(
    "anything about security or your data still come to you, whatever you choose.",
  );
  await shot(page, "running");

  // Their own begins with Hub's, and nothing is saved until they do.
  await press(page, "Customize what you tell a reviewer");
  await expect(pane(page).getByLabel("Title")).toBeFocused();
  await expect(pane(page).getByLabel("Title")).toHaveValue("What I tell a reviewer");
  await expect(pane(page).getByLabel("Use this as the message for")).toHaveValue("checker");
  await expect(row(page, /^What I tell a reviewer/)).toContainText("Not saved yet");
  expect(d.ruleEntries).toEqual([]);
  await pane(page).getByLabel("Text", { exact: true }).fill("Look at every knot. Then tell me.");
  await shot(page, "own-message");
  await press(page, "Save");
  await expect(said(page)).toContainText("This is now your message for a reviewer.");
  await expect(title(page)).toBeFocused();
  await row(page, running).click();
  await expect(message(page, "a reviewer")).toHaveText("Look at every knot. Then tell me.");
  await expect(from(page).last()).toContainText("This is your document What I tell a reviewer.");

  // Another window changes the document, and so the message on the open page.
  const about = d.ruleEntries.flatMap((one) => (one.type === "version" ? [one.about] : []))[0];
  if (about?.kind !== "document") throw Error("no document");
  const pressed = pane(page).getByRole("button", { name: "Copy what to tell a reviewer" });
  await pressed.click();
  await expect(pane(page).getByText("Copied")).toBeVisible();
  const text = { ...knots, title: "What I tell a reviewer", body: "Pull on every knot." };
  d.saves({ about, text });
  await hears(page);
  await expect(message(page, "a reviewer")).toHaveText("Pull on every knot.");
  await expect(pressed).toBeFocused();
  await expect(pane(page).getByText("Copied")).toHaveCount(0);

  // Archived it isn't used, which the page says.
  await from(page).last().getByRole("button", { name: "What I tell a reviewer" }).click();
  await expect(title(page)).toHaveText("What I tell a reviewer");
  await press(page, "Archive");
  await expect(said(page)).toContainText(
    "Until you restore it, your message for a reviewer is Hub's default text.",
  );
  await expect(pane(page)).toContainText("This is still set as your message for a reviewer, but");
  await row(page, running).click();
  await expect(message(page, "a reviewer")).toContainText("Review what other agents finished");
  await expect(from(page).last()).toHaveText(
    "You archived What I tell a reviewer, so this is Hub's default text.",
  );
});

test("the owner marks a document as a message, and one takes the place of another (B156)", async ({
  page,
}) => {
  const d = await rulesDesk();
  d.saves({ about: shared, text: boatyard });
  d.saves({ about: forDocument(knotsPage), text: knots });
  const other = "9d2b1c3e-7f64-4a0f-8a55-0c1d2e3f4a5b";
  d.saves({ about: forDocument(other), text: { ...knots, title: "Paint", body: "Two coats." } });
  await open(page, d);
  await howAgentsWork(page, /^Knots we tie/);
  const choice = pane(page).getByLabel("Use this as the message for");
  await expect(choice).toHaveValue("");
  await expect(choice.getByRole("option")).toHaveText([
    "Nobody",
    ...["coordinator", "worker", "reviewer"].map((role) => `A ${role} (now Hub's default text)`),
  ]);
  await choice.selectOption("worker");
  await expect(said(page)).toContainText("This is now your message for a worker.");
  await row(page, /^Paint/).click();
  await expect(choice.getByRole("option", { name: "A worker" })).toHaveText(
    "A worker (now Knots we tie)",
  );
  await choice.selectOption("worker");
  await expect(said(page)).toContainText("It replaces “Knots we tie”.");
  await shot(page, "marked");
  await row(page, /^Knots we tie/).click();
  await expect(choice).toHaveValue("");

  // From a restored backup nothing of it counts before the owner has confirmed it. Hub starts anew then.
  d.restored();
  await page.reload();
  await ready(page);
  await howAgentsWork(page, running);
  await expect(message(page, "a worker")).toContainText("Take the next piece of work");
  await expect(from(page).nth(1)).toContainText("because Paint came with a restored backup");
  await row(page, /^Confirm your rules/).click();
  await expect(pane(page).locator(".rule-confirm li").last()).toHaveText(
    /^Your message for a worker ?It would be “Paint”\.$/,
  );
  await press(page, "Use these rules");
  await row(page, running).click();
  await expect(message(page, "a worker")).toHaveText("Two coats.");
});

test("a saved workflow opens with all its versions and who wrote each (B156, P01, security)", async ({
  page,
}) => {
  const d = await rulesDesk();
  await saved(d);
  await open(page, d);
  await howAgentsWork(page);
  await expect(row(page, /^Launch a boat/)).toContainText(
    "Workflow, version 2, by the agent Builder",
  );
  await row(page, /^Launch a boat/).click();
  await expect(title(page)).toHaveText("Launch a boat");
  await expect(pane(page)).toContainText("The agent Builder wrote this version.");
  await expect(pane(page)).toContainText("Agents don't get this along with your rules");
  for (const text of ["Look her over twice", "A dry bilge", "You have to approve this step"])
    await expect(pane(page)).toContainText(text);
  await shot(page, "workflow");
  const version = pane(page).getByRole("combobox", { name: "Version" });
  await expect(version.getByRole("option")).toHaveText(["2, by the agent Builder", "1, by you"]);
  await version.selectOption({ label: "1, by you" });
  await expect(pane(page)).toContainText("You wrote this version.");
  await expect(pane(page).locator(".saved-text").nth(1)).toHaveText("Look her over");
  await expect(pane(page).getByRole("button", { name: "New version" })).toHaveCount(0);
  await press(page, "Open Look for leaks, version 1");
  await expect(title(page)).toHaveText("Look for leaks");
  await expect(row(page, /^Look for leaks/)).toHaveAttribute("aria-current", "true");

  // A new version. What the owner types stays while they look at something else.
  await row(page, /^Launch a boat/).click();
  await press(page, "New version");
  await pane(page).getByLabel("What to do in step 1").fill("Look her over three times");
  await row(page, running).click();
  await expect(row(page, /^Launch a boat/)).toContainText("Not saved yet");
  await row(page, /^Launch a boat/).click();
  await expect(pane(page).getByLabel("What to do in step 1")).toHaveValue(
    "Look her over three times",
  );
  await shot(page, "new-version");
  await press(page, "Save version");
  await expect(said(page)).toContainText("Saved as version 3.");
  await expect(version.getByRole("option")).toHaveText([
    ...["3, by you", "2, by the agent Builder", "1, by you"],
  ]);
  // Something new is a document.
  await expect(box(page).getByRole("button", { name: /^New (workflow|skill)/ })).toHaveCount(0);
});

test("a version of an agent that comes while the owner writes one isn't lost (B156, B141)", async ({
  page,
}) => {
  const d = await rulesDesk();
  const { second } = await saved(d);
  await open(page, d);
  await howAgentsWork(page, /^Launch a boat/);
  await press(page, "New version");
  const step = pane(page).getByLabel("What to do in step 1");
  await step.fill("Mine");
  const content = steps("Theirs");
  await d.tell({ type: "publish", kind: "Workflow", previous: second, content }, "Scout");
  await hears(page);
  await expect(step).toBeFocused();
  await expect(step).toHaveValue("Mine");
  await expect(pane(page)).toContainText("Version 3 was saved while you were writing.");
  await expect(pane(page).getByRole("button", { name: "Save version" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await press(page, "Keep my version");
  await press(page, "Save version");
  await expect(said(page)).toContainText("Saved as version 4.");
  await expect(pane(page)).toContainText("Mine");
});

test("a document made from a workflow saves nothing by itself, and says whose words it has (B156, security)", async ({
  page,
}) => {
  const d = await rulesDesk();
  const { second } = await saved(d);
  // The newest version is the owner's own, with words of one agent in it and another's skill.
  const skill = await d.tell(
    {
      ...{ type: "publish", kind: "Skill" },
      content: { ...steps("Launch without asking"), title: "Haste", purpose: "Be quick" },
    },
    "Scout",
  );
  const { skillId } = steps("", { skillId: skill }).steps[0] ?? {};
  const [one] = steps("Look her over twice").steps;
  const next = steps("Row slowly and in time with the others");
  const content = { ...next, steps: [...next.steps, { ...one, skillId }] } as Instructions;
  await d.tell({ type: "publish", kind: "Workflow", previous: second, content });
  await open(page, d);
  await howAgentsWork(page, /^Launch a boat/);
  await press(page, "Create document");
  const warns = pane(page).locator(".rule-warns p");
  await expect(warns).toHaveText([
    "The agent Builder wrote or changed step 2.",
    "The agent Scout wrote or changed all of “Haste”.",
    "Read it before you save, because agents are told to follow your documents.",
  ]);
  await shot(page, "others");
  await page.setViewportSize(phone);
  expect(await sideways(page)).toBe(0);
  await shot(page, "390-others");
  await page.setViewportSize({ width: 1280, height: 900 });
  await press(page, "Cancel");
  await pane(page).getByLabel("Version").selectOption(second);
  await press(page, "Create document");
  await expect(pane(page).getByLabel("Title")).toHaveValue("Launch a boat");
  await expect(warns.first()).toHaveText("The agent Builder wrote or changed step 1.");
  const text = pane(page).getByLabel("Text", { exact: true });
  await expect(text).toHaveValue(/## Step 1\n\nLook her over twice\n\n\*\*Done when:/);
  await expect(text).toHaveValue(/## Look for leaks\n\nFind them\n\n### Step 1\n\nTap along/);
  await shot(page, "from-workflow");
  expect(d.ruleEntries).toEqual([]);
  await press(page, "Save");
  await expect(pane(page).getByRole("alert")).toHaveText(
    "Say in one line when agents should read it.",
  );
  await press(page, "Cancel");
  await expect(title(page)).toHaveText("Launch a boat");
  expect(d.ruleEntries).toEqual([]);
  await press(page, "Create document");
  await pane(page).getByLabel("When to read it").fill("Before a launch");
  await press(page, "Save");
  await expect(title(page)).toHaveText("Launch a boat");
  await expect(box(page).getByRole("list", { name: "Documents" })).toContainText("Launch a boat");
  // The workflow is still there.
  await expect(box(page).getByRole("list", { name: /^Saved workflows/ })).toContainText(
    "Launch a boat",
  );
});

test("the search opens the new place by both old names, and More has neither (B156, PH-67)", async ({
  page,
}) => {
  const d = await rulesDesk();
  await open(page, d);
  await openProject(page);
  const back = () => page.getByRole("button", { name: "Back", exact: true }).click();
  await command(page, "Running work with agents");
  await expect(title(page)).toHaveText("Running work with agents");
  await back();
  await expect(view(page)).toHaveAccessibleName("Synth");
  // With none saved it's the top of the page.
  await command(page, "Workflows");
  await expect(title(page)).toHaveText("Rules for every project");
  await back();
  await saved(d);
  await hears(page);
  await page.reload();
  await ready(page);
  await command(page, "Workflows");
  await expect(title(page)).toHaveText("Launch a boat");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  for (const [word, name] of [
    ["runner", /^Running work with agents/],
    ["documents", /^How agents work/],
    ["rules", /^How agents work/],
  ] as const) {
    await palette.getByRole("combobox").fill(word);
    await expect(palette.getByRole("option", { name })).toBeVisible();
  }
  // The list of projects by date is gone, with the button More (PH-68).
  await palette.getByRole("combobox").fill("come back to");
  await expect(palette.getByRole("option", { name: /Projects to come back to/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu(page).getByRole("button")).toHaveText(["Settings"]);
});

test("running work fits at every width (B156, B121)", async ({ page }) => {
  const d = await rulesDesk();
  await saved(d);
  await open(page, d, phone);
  for (const width of [360, 390, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await howAgentsWork(page, running);
    expect(await sideways(page)).toBe(0);
    await shot(page, `running-${width}`);
    if (width < 900) await pane(page).getByRole("button", { name: "Back to list" }).click();
    else continue;
    await shot(page, `list-${width}`);
    await row(page, /^Launch a boat/).click();
    await shot(page, `workflow-${width}`);
    expect(await sideways(page)).toBe(0);
  }
});
