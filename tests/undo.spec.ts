import { expect, type Locator, type Page, test } from "@playwright/test";
import { linkEvent } from "../packages/contracts/links";
import { bar, openRow, pane, row, title } from "./fixtures/inbox";
import type { InboxHub } from "./fixtures/inbox-hub";
import { openInbox } from "./fixtures/inbox-page";
import { openTopic } from "./fixtures/messages";
import { fold, issue, ready } from "./fixtures/nav";

/* Undo after every decision of the owner (B166, W26): in the bar and on the issue, for as long as
   nobody has acted on the answer, and after that what happened and what still works. */

/** An answer is saved after five seconds, and what an agent wrote comes by itself. */
const soon = { timeout: 15_000 };
const answers = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const undo = (page: Page) => answers(page).getByRole("button", { name: "Undo", exact: true });
const press = (page: Page, name: string) =>
  pane(page).getByRole("button", { name, exact: true }).click();
const types = (d: InboxHub["orbit"]) => d.sent.map(({ type }) => type);
const last = (page: Page) => issue(page).locator(".last-answer");
/** Approves the finished speed control in the Inbox, and waits until that is saved. */
async function approve(page: Page, hub: InboxHub) {
  await openRow(page, "Speed control");
  await press(page, "Approve and close");
  await expect.poll(() => types(hub.orbit), soon).toEqual(["close"]);
}
const speed = (hub: InboxHub) => {
  const id = hub.orbit.sent.flatMap((one) => ("id" in one ? [one.id ?? ""] : []))[0] ?? "";
  return { id, item: () => hub.orbit.item(id) };
};

test("the same Undo stays after an approval is saved, and brings the check back (B166)", async ({
  page,
}) => {
  const hub = await openInbox(page);
  await openRow(page, "Speed control");
  await press(page, "Approve and close");
  await expect(answers(page)).toContainText("Hub saves this in 5 seconds.");
  await expect(undo(page)).toBeFocused();
  await expect.poll(() => types(hub.orbit), soon).toEqual(["close"]);
  await expect(answers(page)).toContainText("OS-5 is approved and closed.");
  // Nothing takes it away: neither time nor something an agent does elsewhere.
  hub.pad.issue("Print the legend");
  hub.changed();
  await page.waitForTimeout(9000);
  await expect(undo(page)).toBeVisible();
  expect(speed(hub).item().stage).toBe("Done");
  await undo(page).click();
  await expect(answers(page)).toContainText("Undone. OS-5 waits for your check again.");
  await expect(undo(page)).toHaveCount(0);
  await expect(title(page)).toHaveText("Speed control");
  await expect(row(page, "Speed control")).toHaveAttribute("aria-current", "true");
  await expect(
    title(page).or(row(page, "Speed control")).and(page.locator(":focus")),
  ).toBeVisible();
  expect(types(hub.orbit)).toEqual(["close", "undo"]);
  expect(speed(hub).item().stage).toBe("Review");
  // It can be answered another way, which has an Undo of its own.
  await press(page, "Send back to fix…");
  await pane(page)
    .getByLabel(/What went wrong/)
    .fill("It stops too late");
  await press(page, "Send back");
  await expect.poll(() => types(hub.orbit), soon).toEqual(["close", "undo", "return"]);
  await expect(undo(page)).toBeVisible();
});

test("what the owner had typed is in the form again (B166)", async ({ page }) => {
  const hub = await openInbox(page);
  await openRow(page, "Speed control");
  await press(page, "Send back to fix…");
  await pane(page)
    .getByLabel(/What went wrong/)
    .fill("It stops too late");
  await press(page, "Send back");
  await expect.poll(() => types(hub.orbit), soon).toEqual(["return"]);
  await undo(page).click();
  await expect(title(page)).toHaveText("Speed control");
  await expect(pane(page).getByLabel(/What went wrong/)).toHaveValue("It stops too late");
  // The bug it filed is put away with it.
  const bugs = [...hub.orbit.p.history].filter(
    ({ work }) => work && "item" in work && work.item.title === "It stops too late",
  );
  expect(bugs.at(-1)?.work).toMatchObject({ item: { suggestion: "dismissed" } });

  await openRow(page, "Volume jumps");
  await press(page, "Add a reason");
  const why = pane(page).getByLabel("Why? (optional)");
  await why.fill("Only on the old pads");
  await press(page, "Won't do");
  await expect(answers(page)).toContainText("won't be done");
  await undo(page).click();
  await expect(title(page)).toHaveText("Volume jumps");
  await expect(why).toHaveValue("Only on the old pads");
});

test("the issue has it as well, and says who has started and what still works (B166)", async ({
  page,
}) => {
  const hub = await openInbox(page);
  await approve(page, hub);
  const { id, item } = speed(hub);
  // Another window, or Hub after a restart, knows nothing but the log.
  await page.reload();
  await expect(answers(page)).toHaveCount(0);
  const open = async () => {
    await page.evaluate(
      (name) => window.dispatchEvent(new CustomEvent(name, { detail: "OS-5" })),
      linkEvent,
    );
    await expect(issue(page)).toBeVisible();
  };
  await open();
  await expect(last(page)).toHaveText(/^You approved this at \d+:\d\d [AP]M\.Undo$/);
  await last(page).getByRole("button", { name: "Undo" }).click();
  await expect(answers(page)).toContainText("Undone. OS-5 waits for your check again.");
  await expect(last(page)).toHaveCount(0);
  expect(item().stage).toBe("Review");
  // Approved once more, on the issue this time.
  const checks = await fold(page, "Questions and checks");
  await checks.getByRole("button", { name: "Approve and close", exact: true }).click();
  await expect.poll(() => types(hub.orbit), soon).toEqual(["close", "undo", "close"]);
  const next = hub.orbit.issue("Show the speed", { dependencies: [id] });
  hub.changed();
  hub.orbit.claim(next, 0);
  hub.changed();
  const says = "Builder has already started on OS-6, which was waiting for this.";
  await expect(last(page)).toContainText(says, soon);
  await expect(answers(page)).toContainText(`OS-5 is approved and closed. ${says}`);
  await expect(undo(page)).toHaveCount(0);
  await last(page).getByRole("button", { name: "Take OS-6 back" }).click();
  await expect(answers(page)).toContainText("You took OS-6 back from Builder.");
  expect(hub.orbit.item(next).lease ?? null).toBeNull();
  await last(page).getByRole("button", { name: "Open the issue again" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Open it again" }).click();
  await expect.poll(() => item().stage).toBe("To do");
});

test("an agent that was a moment faster is named, and nothing is half done (B166)", async ({
  page,
}) => {
  const hub = await openInbox(page);
  await openRow(page, "Plan:");
  await press(page, "Approve and start work");
  await expect.poll(() => types(hub.pad), soon).toEqual(["answer"]);
  const { id = "" } = hub.pad.sent[0] as { id?: string };
  // The page hasn't read this when they press.
  hub.pad.claim(id, 0);
  await undo(page).click();
  await expect(answers(page)).toContainText(
    "You approved the plan for MP-1. Builder has already started on this.",
  );
  await expect(undo(page)).toHaveCount(0);
  expect(hub.pad.item(id).stage).toBe("Doing");
  await answers(page).getByRole("button", { name: "Take the work back" }).click();
  await expect(answers(page)).toContainText("You took MP-1 back from Builder.");
});

test("a requirement, a note and several at once go back the same way (B166)", async ({ page }) => {
  const hub = await openInbox(page);
  await openRow(page, "Shelves open");
  await press(page, "Approve the requirement");
  await expect(answers(page)).toContainText("approved");
  await undo(page).click();
  await expect(title(page)).toHaveText("Shelves open from chat");
  await expect(answers(page)).toContainText("Undone.");

  await openRow(page, "from-the-train.txt");
  await press(page, "Make it an issue");
  await expect(answers(page)).toContainText("The note is an issue now.");
  await undo(page).click();
  await expect(title(page)).toHaveText("from-the-train.txt");
  await expect(answers(page)).toContainText("is put away");
  const made = hub.orbit.p.history.filter(
    ({ work }) => work && "item" in work && work.item.title.startsWith("Handoff:"),
  );
  expect(made.at(-1)?.work).toMatchObject({ item: { suggestion: "dismissed" } });
  await press(page, "Dismiss");
  await expect(row(page, "from-the-train.txt")).toHaveCount(0);
  await undo(page).click();
  await expect(title(page)).toHaveText("from-the-train.txt");
});

test("Hub says before Allow and Deny that they can't be undone, and neither has an Undo (B166)", async ({
  page,
}) => {
  await openInbox(page);
  await openRow(page, "Fixer wants");
  await expect(pane(page)).toContainText("You can't undo either answer.");
  await bar(page).getByRole("button", { name: "Deny…" }).click();
  await expect(pane(page)).toContainText("You can't undo that.");
  await press(page, "Deny");
  await expect(row(page, "Fixer wants")).toHaveCount(0);
  await expect(undo(page)).toHaveCount(0);
});

test("the bar and the line on the issue fit a narrow window (B166)", async ({ page }) => {
  const hub = await openInbox(page, { size: { width: 390, height: 780 } });
  await approve(page, hub);
  const next = hub.orbit.issue("Show the speed", { dependencies: [speed(hub).id] });
  hub.orbit.claim(next, 0);
  hub.changed();
  await expect(answers(page)).toContainText("Builder has already started on OS-6", soon);
  const wide = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll(".answer")]
      .filter((e) => e.scrollWidth > e.clientWidth + 1)
      .map((e) => e.className || "page"),
  );
  expect(wide).toEqual([]);
  for (const button of await answers(page).getByRole("button").all())
    await expect(button).toBeInViewport({ ratio: 1 });
});

test("the demo in a browser has it too, also after a reload (B166)", async ({ page }) => {
  const open = async () => {
    await page.goto("/");
    await ready(page);
  };
  await open();
  await openRow(page, "Label the function row");
  await press(page, "Approve and close");
  await expect(answers(page)).toContainText("MP-2 is approved and closed.", soon);
  await undo(page).click();
  await expect(answers(page)).toContainText("Undone. MP-2 waits for your check again.");
  await expect(title(page)).toHaveText("Label the function row");
  // What the browser stored reads the same.
  await open();
  await openRow(page, "Label the function row");
  await press(page, "Approve and close");
  await expect(answers(page)).toContainText("MP-2 is approved and closed.", soon);
});

for (const size of [
  { width: 1280, height: 720 },
  { width: 390, height: 780 },
])
  test(`the bar stays over the reply and under the last message, ${size.width} wide (B166)`, async ({
    page,
  }) => {
    const hub = await openInbox(page, { size });
    await approve(page, hub);
    await openTopic(page, /The case colour/);
    const flow = page.locator(".talk-flow");
    await expect(flow).toContainText("Is dark green fine?");
    await page.locator(".ip-scroll").evaluate((box) => box.scrollTo(0, box.scrollHeight));
    const at = async (what: Locator) => {
      const { y = 0, height = 0 } = (await what.boundingBox()) ?? {};
      return { top: y, bottom: y + height };
    };
    const over = await at(answers(page).locator(".answer"));
    expect((await at(page.locator(".talk-bubble").last())).bottom).toBeLessThan(over.top);
    expect((await at(page.locator(".talk-foot"))).top).toBeGreaterThanOrEqual(over.bottom);
  });
