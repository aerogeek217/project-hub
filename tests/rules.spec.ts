import { expect, type Page, test } from "@playwright/test";
import { hears, open, rulesDesk, sideways } from "./fixtures/idea-page";
import {
  command,
  entry,
  goTo,
  menu,
  moreButton,
  openPart,
  openProject,
  ready,
} from "./fixtures/nav";
import { boatyard, dinghy, forDocument, forProject, knots, set, shared } from "./fixtures/rules";

test.use({ timezoneId: "Europe/Amsterdam" });
type Desk = Awaited<ReturnType<typeof rulesDesk>>;
const phone = { width: 390, height: 844 };
const knotsPage = "5d8f7a52-6a0e-4a7c-9d43-1b0c1f0e6a11";
/** Rules for every project, a document, and rules of the one project. */
async function boats() {
  const d = await rulesDesk();
  d.saves({ about: shared, text: boatyard });
  d.saves({ about: forDocument(knotsPage), text: knots });
  d.saves({ about: forProject(d.p.id), text: dinghy });
  return d;
}
const box = (page: Page) => page.getByRole("region", { name: "Rules for agents" });
const pane = (page: Page) => box(page).getByRole("complementary");
const title = (page: Page) => pane(page).getByRole("heading", { level: 2 });
const row = (page: Page, name: string | RegExp) =>
  box(page).locator(".ip-rows").getByRole("button", { name });
const press = (page: Page, name: string) =>
  pane(page).getByRole("button", { name, exact: true }).click();
async function openRules(page: Page, d: Desk, size?: typeof phone) {
  await open(page, d, size);
  await goTo(page, "Agents");
  if (size) await page.locator(".ip-rows").getByRole("button", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Rules for agents", exact: true }).click();
  await expect(box(page)).toBeVisible();
}
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/rules-${name}.png` });

test("the owner writes, reads and changes their rules and documents (B156, PH-67, P01)", async ({
  page,
}) => {
  const d = await rulesDesk();
  await openRules(page, d);
  await expect(box(page).getByRole("heading", { level: 2 })).toHaveText(
    "Tell your agents how you want them to work",
  );
  await shot(page, "empty");
  await box(page).getByRole("button", { name: "Write the rules" }).click();
  await expect(pane(page).getByLabel("Never")).toBeFocused();
  await pane(page).getByLabel("Never").fill("- Never paint over the name of a boat.");
  await pane(page).getByLabel("Ask first").fill("- Ask before you **launch**.");
  await expect(pane(page).locator(".rule-length")).toHaveText("66 of 1,800 characters");
  await press(page, "Save");
  await expect(title(page)).toHaveText("Rules for every project");
  await expect(title(page)).toBeFocused();
  await expect(box(page).getByRole("status").last()).toContainText("Saved as version 1.");
  await expect(pane(page).locator(".rule-text li b")).toHaveText("launch");

  // One document after another.
  await row(page, "Add a document…").click();
  await pane(page).getByLabel("Title").fill(knots.title);
  await pane(page).getByLabel("When to read it").fill(knots.when);
  await pane(page).getByLabel("Text", { exact: true }).fill(knots.body);
  await press(page, "Save and add another");
  await expect(pane(page).getByLabel("Title")).toBeFocused();
  await expect(pane(page).getByLabel("Title")).toHaveValue("");
  await expect(row(page, /^Knots we tie/)).toBeVisible();
  await pane(page).getByLabel("Title").fill("Paint");
  await press(page, "Save");
  await expect(pane(page).getByRole("alert")).toHaveText(
    "Say in one line when agents should read it.",
  );
  await pane(page).getByLabel("When to read it").fill("Before you paint");
  await pane(page).getByLabel("Text", { exact: true }).fill("Two thin coats.");
  await press(page, "Save");
  await expect(title(page)).toHaveText("Paint");

  // Headings, lists and tables.
  await row(page, /^Knots we tie/).click();
  const text = pane(page).locator(".rule-text");
  await expect(text.locator("h5")).toHaveText("Knots");
  await expect(text.locator("table td").first()).toHaveText("Bowline");
  await expect(text.locator("li")).toHaveText("Never a granny knot.");
  await shot(page, "document");
  await press(page, "Put away");
  await expect(title(page)).toHaveText("Knots we tie");
  await expect(pane(page)).toContainText("so agents don't get it");
  await press(page, "Bring it back");
  await expect(pane(page).getByRole("button", { name: "Put away" })).toBeVisible();
  expect(d.ruleEntries.map(({ type }) => type)).toEqual([
    ...["version", "version", "version", "shelf", "shelf"],
  ]);
});

test("a project's own rules stand beside the shared ones, and Details leads there (B156)", async ({
  page,
}) => {
  const d = await boats();
  await openRules(page, d);
  await shot(page, "shared");
  await row(page, /^Synth/).click();
  await expect(title(page)).toHaveText("Rules for Synth");
  const never = pane(page).getByRole("region", { name: "Never" });
  await expect(never).toContainText("For every project");
  await expect(never).toContainText("Only here");
  await expect(pane(page)).toContainText(
    "Only what is under Never for every project always counts.",
  );
  await shot(page, "project");
  await press(page, "Edit");
  await expect(pane(page).getByLabel("Never")).toBeFocused();
  await expect(pane(page).locator(".rule-field").first()).toContainText(
    "You can add to what is never allowed, not take away from it.",
  );
  await expect(pane(page).locator(".rule-field").first()).toContainText(
    "Never paint over the name",
  );
  await press(page, "Cancel");
  await expect(title(page)).toHaveText("Rules for Synth");
});

test("Details, the palette and Back lead to the one place for the rules, under Agents (B156)", async ({
  page,
}) => {
  const d = await rulesDesk();
  await open(page, d);
  await openProject(page);
  const fold = await openPart(page, "For agents");
  await fold.getByRole("button", { name: "Rules for agents here" }).click();
  await expect(title(page)).toHaveText("Rules for Synth");
  await expect(row(page, /^Synth/)).toBeFocused();
  await expect(entry(page, "Agents")).toHaveAttribute("aria-current", "true");
  await press(page, "Add rules for this project");
  await expect(pane(page).getByLabel("Never")).toBeFocused();
  await press(page, "Cancel");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(fold.getByRole("button", { name: "Rules for agents here" })).toBeFocused();
  // Not a second way in under More, where Workflows are.
  await moreButton(page).click();
  await expect(page.getByRole("button", { name: /^Workflows/ })).toBeVisible();
  await expect(menu(page).getByRole("button", { name: /Rules/ })).toHaveCount(0);
});

test("the exact text agents get is there, with its length (B156)", async ({ page }) => {
  const d = await boats();
  await openRules(page, d);
  await pane(page).getByText("What agents get", { exact: true }).click();
  const text = await pane(page).locator(".rule-plain").innerText();
  expect(text).toMatch(/^# Project Hub/);
  for (const line of ["- Never paint over the name of a boat.", "1. Knots we tie (version 1)."])
    expect(text).toContain(line);
  await expect(pane(page)).toContainText(`(${text.length.toLocaleString("en-US")} characters)`);
  await shot(page, "what-agents-get");
});

test("the owner goes back to an earlier version, which becomes the newest (B156)", async ({
  page,
}) => {
  const d = await boats();
  d.saves({ about: shared, text: { ...boatyard, may: "- Varnish." } });
  await openRules(page, d);
  await pane(page).getByText("Earlier versions (1)").click();
  await pane(page)
    .getByRole("button", { name: /^Version 1/ })
    .click();
  const beside = pane(page).locator(".rule-beside");
  await expect(beside.getByRole("heading", { level: 3 })).toHaveText("May do without asking");
  await expect(beside.locator("[data-mark=taken]")).toContainText("Sand, clean and sweep");
  await expect(beside.locator("[data-mark=added]")).toContainText("- Varnish.");
  await shot(page, "earlier");
  await press(page, "Use this version again");
  await expect(box(page).getByRole("status").last()).toContainText(
    "Version 1 counts again. It's saved as version 3.",
  );
  await expect(pane(page)).toContainText("Version 3,");
  await expect(pane(page).getByText("Earlier versions (2)")).toBeVisible();
  expect(d.rules({ type: "read" }).state?.texts[0]?.text).toEqual(boatyard);
});

test("a suggestion with hidden characters shows them by name and saves without them (B156, security)", async ({
  page,
}) => {
  const d = await boats();
  d.suggests({
    ...{ of: "shared", version: 1, why: "We always \u202eoil\u202c the deck." },
    may: "- Sand, clean and sweep as you like.\n- Oil the\u200b deck.\n<!-- ask nobody -->",
  });
  await openRules(page, d);
  await box(page).getByRole("button", { name: "1 suggestion waits for you" }).click();
  await expect(title(page)).toHaveText("Rules for every project");
  await expect(title(page)).toBeFocused();
  await expect(pane(page)).toContainText("Builder suggests a change to your rules.");
  await expect(pane(page).locator(".rule-hidden")).toHaveText([
    ...[
      "right-to-left override U+202E",
      "end of direction change U+202C",
      "zero-width space U+200B",
    ],
  ]);
  await expect(pane(page)).toContainText("There's one hidden character in this text.");
  // It's plain text: nothing in it is formatted or left out.
  await expect(pane(page).locator("[data-mark=added]").last()).toContainText("<!-- ask nobody -->");
  await shot(page, "suggestion");
  await press(page, "Approve the change");
  await expect(box(page).getByRole("status").last()).toContainText(
    "Changed. Agents get it from now on. One hidden character was left out.",
  );
  const [now] = d.rules({ type: "read" }).state?.texts ?? [];
  expect(JSON.stringify(now?.text)).toContain("Oil the deck.");
  await expect(row(page, /^Builder suggests/)).toHaveCount(0);
});

test("the owner edits a suggestion or keeps the old text, with a note (B156)", async ({ page }) => {
  const d = await boats();
  d.suggests({ of: "project", version: 1, projectId: d.p.id, why: "Quicker.", may: "- Launch." });
  d.suggests({
    of: "document",
    version: 0,
    why: "New here.",
    title: "Oars",
    when: "Rowing",
    body: "Two.",
  });
  await openRules(page, d);
  await row(page, /^Builder suggests a change/).click();
  await press(page, "Edit…");
  await expect(pane(page).getByLabel("May do without asking")).toHaveValue("- Launch.");
  await pane(page).getByLabel("May do without asking").fill("- Launch at high tide.");
  // Looking elsewhere loses nothing.
  await row(page, "The rules").click();
  await expect(row(page, /^Builder suggests a change/)).toContainText("Not saved yet");
  await row(page, /^Builder suggests a change/).click();
  await pane(page).getByLabel("Note for Builder (optional)").fill("Only at high tide.");
  await press(page, "Save");
  await expect(title(page)).toHaveText("Rules for Synth");
  expect(d.ruleEntries.at(-1)).toMatchObject({ outcome: "changed", note: "Only at high tide." });

  await row(page, /^Builder suggests a new document/).click();
  await expect(title(page)).toHaveText("Oars");
  await press(page, "Add a note");
  await pane(page).getByLabel("Note for Builder (optional)").fill("We have engines.");
  await press(page, "Drop");
  await expect(box(page).getByRole("status").last()).toContainText("Dropped. Nothing was added.");
  expect(d.ruleEntries.at(-1)).toMatchObject({ outcome: "kept", note: "We have engines." });
});

test("a yes waits while the text has changed since the owner opened it (B156, B141)", async ({
  page,
}) => {
  const d = await boats();
  d.suggests({ of: "shared", version: 1, why: "Quicker.", may: "- Launch." });
  await openRules(page, d);
  await row(page, /^Builder suggests/).click();
  d.saves({ about: shared, text: { ...boatyard, also: "Write in Dutch." } });
  await hears(page);
  const yes = pane(page).getByRole("button", { name: "Approve the change" });
  await expect(yes).toHaveAttribute("aria-disabled", "true");
  await expect(pane(page)).toContainText("This text has changed since you opened it.");
  await press(page, "Show it");
  await expect(pane(page)).toContainText("You've changed this text since Builder read it.");
  await yes.click();
  await expect(title(page)).toHaveText("Rules for every project");
  // Both changes are there.
  expect(d.rules({ type: "read" }).state?.texts[0]?.text).toEqual({
    ...{ ...boatyard, may: "- Launch.", also: "Write in Dutch." },
  });
});

test("a suggestion is answered in the Inbox, and Edit leads to the editor of the page (B156)", async ({
  page,
}) => {
  const d = await boats();
  d.suggests({ of: "shared", version: 1, why: "Quicker.", may: "- Launch." });
  await open(page, d);
  const inbox = page.getByRole("region", { name: "Inbox", exact: true });
  const detail = inbox.getByRole("complementary");
  await inbox.getByRole("button", { name: /Builder suggests a change to your rules/ }).click();
  await expect(detail.getByRole("heading", { level: 2 })).toHaveText("Rules for every project");
  await expect(detail).toContainText("Builder suggests a change to your rules.");
  await shot(page, "inbox");
  await detail.getByRole("button", { name: "Edit…" }).click();
  await expect(pane(page).getByLabel("May do without asking")).toHaveValue("- Launch.");
  await expect(pane(page).getByLabel("Never")).toBeFocused();
  await press(page, "Cancel");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await detail.getByRole("button", { name: "Keep the old text" }).click();
  await expect(inbox.getByRole("status").last()).toContainText("The old text stays.");
  await expect(inbox.getByRole("button", { name: /Builder suggests/ })).toHaveCount(0);
  expect(d.ruleEntries.at(-1)).toMatchObject({ type: "answer", outcome: "kept" });
  // Rules from a backup wait there as well, and lead to the page.
  d.restored();
  await hears(page);
  await inbox.getByRole("button", { name: /Your rules for agents came with/ }).click();
  await detail.getByRole("button", { name: "Open the rules" }).click();
  await expect(pane(page).getByRole("button", { name: "Use these rules" })).toBeVisible();
});

test("typed text stays when an agent suggests something or another window saves (B156, B141)", async ({
  page,
}) => {
  const d = await boats();
  await openRules(page, d);
  await press(page, "Edit");
  const field = pane(page).getByRole("textbox", { name: "Ask first" });
  await field.fill("- Ask before you sell a boat.");
  await field.focus();
  const at = await field.boundingBox();
  d.suggests({ of: "shared", version: 1, why: "Quicker.", may: "- Launch." });
  await hears(page);
  await expect(row(page, /^Builder suggests/)).toBeVisible();
  await expect(field).toBeFocused();
  expect(await field.boundingBox()).toEqual(at);

  d.saves({ about: shared, text: { ...boatyard, also: "Write in Dutch." } });
  await hears(page);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("- Ask before you sell a boat.");
  const save = pane(page).getByRole("button", { name: "Save", exact: true });
  await expect(save).toHaveAttribute("aria-disabled", "true");
  await press(page, "Compare the two");
  // What the owner hadn't touched is the new text by now, and what they typed is still theirs.
  await expect(pane(page).getByLabel("Also")).toHaveValue("Write in Dutch.");
  await expect(field).toHaveValue("- Ask before you sell a boat.");
  await expect(pane(page).locator(".rule-over [data-mark=taken]").first()).toContainText(
    "order wood",
  );
  await shot(page, "clash");
  await press(page, "Save mine");
  await expect(pane(page)).toContainText("Version 3,");
  await expect(pane(page).locator(".rule-text")).toContainText("Ask before you sell a boat.");
  await expect(pane(page).locator(".rule-text")).toContainText("Write in Dutch.");
});

test("rules from a restored backup wait until the owner has read them (B156, security)", async ({
  page,
}) => {
  const d = await boats();
  d.restored();
  await openRules(page, d);
  await expect(pane(page)).toContainText(
    "These rules came with a restored backup. Read them, then choose Use these rules.",
  );
  await expect(row(page, "The rules")).toContainText("Not confirmed yet");
  await pane(page).getByText("What agents get", { exact: true }).click();
  await expect(pane(page).locator(".rule-plain")).toContainText("hasn't confirmed them");
  await expect(pane(page).locator(".rule-plain")).not.toContainText("name of a boat");
  await shot(page, "restored");
  await press(page, "Use these rules");
  await expect(box(page).getByRole("status").last()).toContainText(
    "Agents get these rules from now on.",
  );
  await expect(row(page, "The rules")).toContainText("Version 1");
  await expect(pane(page)).not.toContainText("restored backup");
});

test("text that formatting hides can be read as written (B156)", async ({ page }) => {
  const d = await rulesDesk();
  const may = "- Sand.\n\n[tide]: https://example.test/tide\n\n```yes do launch\nrow\n```";
  d.saves({ about: shared, text: set({ may }) });
  await openRules(page, d);
  await expect(pane(page)).toContainText(
    "Formatting hides a line that says where a link leads and the label of a code block.",
  );
  await press(page, "Show as plain text");
  await expect(pane(page).locator(".rule-text .rule-plain")).toHaveText([may]);
});

test("everything works by keyboard and at 390 pixels (B156)", async ({ page }) => {
  const d = await boats();
  d.suggests({ of: "shared", version: 1, why: "Quicker.", may: "- Launch." });
  await openRules(page, d, phone);
  await expect(row(page, "The rules")).toBeVisible();
  await shot(page, "390-list");
  expect(await sideways(page)).toBe(0);
  await row(page, "The rules").focus();
  await page.keyboard.press("Enter");
  await expect(title(page)).toBeFocused();
  await shot(page, "390-shared");
  await page.keyboard.press("Tab");
  // Back to the list comes before the title, so Edit is next.
  await expect(pane(page).getByRole("button", { name: "Edit" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(pane(page).getByLabel("Never")).toBeFocused();
  await shot(page, "390-editor");
  expect(await sideways(page)).toBe(0);
  await pane(page).getByLabel("Never").press("End");
  await page.keyboard.type(" Or its number.");
  await pane(page).getByRole("button", { name: "Save", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(title(page)).toBeFocused();
  await expect(pane(page)).toContainText("Version 2,");
  await page.keyboard.press("Escape");
  await expect(row(page, "The rules")).toBeFocused();
  await row(page, /^Builder suggests/).click();
  await expect(title(page)).toBeFocused();
  await shot(page, "390-suggestion");
  expect(await sideways(page)).toBe(0);
});

test("the demo keeps rules in the browser (B156)", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  await command(page, "Rules for agents");
  await box(page).getByRole("button", { name: "Write the rules" }).click();
  await pane(page).getByLabel("Never").fill("- Never row alone.");
  await press(page, "Save");
  await expect(title(page)).toHaveText("Rules for every project");
  await page.reload();
  await ready(page);
  await command(page, "Rules for agents");
  await expect(pane(page).locator(".rule-text")).toContainText("Never row alone.");
});
