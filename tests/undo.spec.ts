import { expect, type Locator, type Page, test } from "@playwright/test";
import { linkEvent } from "../packages/contracts/links";
import { bar, openRow, pane, row, title } from "./fixtures/inbox";
import type { InboxHub } from "./fixtures/inbox-hub";
import { openInbox } from "./fixtures/inbox-page";
import { openTopic, topic } from "./fixtures/messages";
import { fold, goTo, issue, issuesView, markDone, ready, strip, work } from "./fixtures/nav";

/* Undo after every decision of the owner (B166, W29): in the bar and on the issue, for as long as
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
/** Opens an issue beside the page, as a link to it does. */
async function openIssue(page: Page, key: string) {
  await page.evaluate(
    ([name, detail]) => window.dispatchEvent(new CustomEvent(name ?? "", { detail })),
    [linkEvent, key],
  );
  await expect(issue(page)).toBeVisible();
}
const box = async (what: Locator) => {
  const { x = 0, y = 0, width = 0, height = 0 } = (await what.boundingBox()) ?? {};
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height };
};
/** Undo, or the place it had, and the × beside it. */
const places = async (page: Page) => ({
  undo: await box(answers(page).locator(".answer-undo")),
  close: await box(answers(page).getByRole("button", { name: "Close this message" })),
});
/** What a press in the middle of this would reach: itself, or what lies over it. */
const reached = (what: Locator) =>
  what.evaluate((one) => {
    const { left, top, width, height } = one.getBoundingClientRect();
    const on = document.elementFromPoint(left + width / 2, top + height / 2);
    return on === one || one.contains(on) ? "itself" : (on?.className ?? "nothing");
  });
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
  await expect(answers(page)).toContainText("Saving in 5 seconds.");
  await expect(undo(page)).toBeFocused();
  await expect.poll(() => types(hub.orbit), soon).toEqual(["close"]);
  await expect(answers(page)).toContainText("You approved OS-5. It's closed now.");
  // What an agent does elsewhere doesn't take it away.
  hub.pad.issue("Print the legend");
  hub.changed();
  await page.waitForTimeout(3000);
  await expect(undo(page)).toBeVisible();
  expect(speed(hub).item().stage).toBe("Done");
  await undo(page).click();
  await expect(answers(page)).toContainText("Undone. OS-5 is waiting for your review again.");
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

test("the message goes by itself after a while, and Undo is on the issue then (B215)", async ({
  page,
}) => {
  await page.clock.install();
  const hub = await openInbox(page);
  const line = answers(page).locator(".answer");
  const after = (ms: number) => page.clock.runFor(ms);
  const away = () => page.mouse.move(640, 200);
  await openRow(page, "Speed control");
  await press(page, "Approve and close");
  await after(5_000);
  await expect.poll(() => types(hub.orbit), soon).toEqual(["close"]);
  await expect(answers(page)).toContainText("You approved OS-5. It's closed now.");
  // It stays while the mouse is on it, and goes soon after.
  await line.hover();
  await after(30_000);
  await expect(undo(page)).toBeVisible();
  // What an agent does is news, which has its own time.
  const next = hub.orbit.issue("Show the speed", { dependencies: [speed(hub).id] });
  hub.orbit.claim(next, 0);
  hub.changed();
  await after(1_000);
  await expect(answers(page)).toContainText("Builder has already started on OS-6");
  await away();
  await after(8_000);
  await expect(line).toBeVisible();
  await after(3_000);
  await expect(line).toHaveCount(0);
  await expect(page.locator("body")).not.toBeFocused();
  // The answer before is as undoable as it was.
  await openRow(page, "Volume jumps");
  await press(page, "Add to backlog");
  await after(1_000);
  await expect(answers(page)).toContainText("You added MP-2 to the backlog.");
  await away();
  await after(12_000);
  await expect(line).toHaveCount(0);
  await openIssue(page, "MP-2");
  await last(page).getByRole("button", { name: "Undo" }).click();
  await after(1_000);
  await expect(answers(page)).toContainText("Undone.");
  expect(types(hub.pad)).toEqual(["triage", "undo"]);
  await away();
  await after(12_000);
  await expect(line).toHaveCount(0);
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
  await expect(answers(page)).toContainText("You decided not to do MP-2.");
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
  await openIssue(page, "OS-5");
  await expect(last(page)).toHaveText(/^You approved this at \d+:\d\d [AP]M\.Undo$/);
  await last(page).getByRole("button", { name: "Undo" }).click();
  await expect(answers(page)).toContainText("Undone. OS-5 is waiting for your review again.");
  await expect(last(page)).toHaveText("Undone. OS-5 is waiting for your review again.");
  expect(item().stage).toBe("Review");
  // Approved once more, on the issue this time.
  await strip(issue(page)).getByRole("button", { name: "Approve and close", exact: true }).click();
  await expect.poll(() => types(hub.orbit), soon).toEqual(["close", "undo", "close"]);
  const next = hub.orbit.issue("Show the speed", { dependencies: [id] });
  hub.changed();
  hub.orbit.claim(next, 0);
  hub.changed();
  const says = "Builder has already started on OS-6, which was blocked by this.";
  await expect(last(page)).toContainText(says, soon);
  await expect(answers(page)).toContainText(`You approved OS-5. ${says}`);
  await expect(undo(page)).toHaveCount(0);
  await last(page).getByRole("button", { name: "Stop Builder's work on OS-6" }).click();
  await expect(answers(page)).toContainText("You stopped Builder's work on OS-6.");
  expect(hub.orbit.item(next).lease ?? null).toBeNull();
  await last(page).getByRole("button", { name: "Reopen" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Reopen", exact: true }).click();
  await expect.poll(() => item().stage).toBe("To do");
});

test("an agent that was a moment faster is named, and nothing is half done (B166)", async ({
  page,
}) => {
  const hub = await openInbox(page);
  await openRow(page, "Plan:");
  await press(page, "Approve and start");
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
  await answers(page).getByRole("button", { name: "Stop Builder's work" }).click();
  await expect(answers(page)).toContainText("You stopped Builder's work on MP-1.");
});

test("a requirement goes back the same way (B166)", async ({ page }) => {
  await openInbox(page);
  await openRow(page, "Shelves open");
  await press(page, "Approve the requirement");
  await expect(answers(page)).toContainText("approved");
  await undo(page).click();
  await expect(title(page)).toHaveText("Shelves open from chat");
  await expect(answers(page)).toContainText("Undone.");
});

test("Hub says before Allow and Deny that they can't be undone, and neither has an Undo (B166)", async ({
  page,
}) => {
  const hub = await openInbox(page);
  await approve(page, hub);
  await openRow(page, "Fixer wants");
  await expect(pane(page)).toContainText("You can't undo either answer.");
  await bar(page).getByRole("button", { name: "Deny…" }).click();
  await expect(pane(page)).toContainText("You can't undo that.");
  await press(page, "Deny");
  await expect(row(page, "Fixer wants")).toHaveCount(0);
  // The approval before it keeps its Undo on the issue. In the bar it would look like one for this.
  await expect(undo(page)).toHaveCount(0);
  await openIssue(page, "OS-5");
  await expect(last(page).getByRole("button", { name: "Undo" })).toBeVisible();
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
  await expect(answers(page)).toContainText("You approved MP-2. It's closed now.", soon);
  await undo(page).click();
  await expect(answers(page)).toContainText("Undone. MP-2 is waiting for your review again.");
  await expect(title(page)).toHaveText("Label the function row");
  // What the browser stored reads the same.
  await open();
  await openRow(page, "Label the function row");
  await press(page, "Approve and close");
  await expect(answers(page)).toContainText("You approved MP-2. It's closed now.", soon);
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

const sizes = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
];
for (const size of sizes)
  test(`Undo and the × keep their place, and nothing comes where Undo was, ${size.width} wide (B166)`, async ({
    page,
  }) => {
    const hub = await openInbox(page, { size });
    await openRow(page, "Speed control");
    await press(page, "Approve and close");
    await expect(undo(page)).toBeVisible();
    const from = await places(page);
    await expect.poll(() => types(hub.orbit), soon).toEqual(["close"]);
    await expect(answers(page)).toContainText("It's closed now.");
    expect(await places(page)).toEqual(from);
    await undo(page).click();
    await expect(answers(page)).toContainText("Undone. OS-5 is waiting for your review again.");
    // The place is empty, a second click there does nothing, and the buttons below are free.
    const { undo: gone, close } = await places(page);
    expect([gone.width, gone.x, close.x]).toEqual([from.undo.width, from.undo.x, from.close.x]);
    await page.mouse.click(gone.x + gone.width / 2, gone.y + gone.height / 2);
    await expect(answers(page)).toContainText("Undone. OS-5 is waiting for your review again.");
    expect(types(hub.orbit)).toEqual(["close", "undo"]);
    for (const button of await page.locator(".ip-foot").getByRole("button").all())
      expect(await reached(button)).toBe("itself");
    // The same when an agent acts: what can still be done stands on a line of its own.
    await page.waitForTimeout(700);
    await press(page, "Approve and close");
    await expect.poll(() => types(hub.orbit), soon).toEqual(["close", "undo", "close"]);
    await expect(answers(page)).toContainText("It's closed now.");
    const before = await places(page);
    const next = hub.orbit.issue("Show the speed", { dependencies: [speed(hub).id] });
    hub.orbit.claim(next, 0);
    hub.changed();
    await expect(answers(page)).toContainText("Builder has already started on OS-6", soon);
    await expect(undo(page)).toHaveCount(0);
    expect((await places(page)).undo).toEqual(before.undo);
    for (const one of ["Stop Builder's work on OS-6", "Reopen"]) {
      const at = await box(answers(page).getByRole("button", { name: one }));
      const clear = at.x + at.width <= before.undo.x || at.y + at.height <= before.undo.y;
      expect(clear, one).toBe(true);
    }
  });

for (const size of sizes)
  test(`the bar belongs to the panel when the answer was given there, ${size.width} wide (B166)`, async ({
    page,
  }) => {
    const hub = await openInbox(page, { size });
    await openIssue(page, "OS-5");
    await strip(issue(page))
      .getByRole("button", { name: "Approve and close", exact: true })
      .click();
    const panel = await box(issue(page));
    const line = answers(page).locator(".answer-one");
    const inside = async () => {
      const at = await box(line);
      return at.x >= panel.x && at.x + at.width <= panel.x + panel.width;
    };
    await expect(undo(page)).toBeVisible();
    expect(await inside()).toBe(true);
    await expect.poll(() => types(hub.orbit), soon).toEqual(["close"]);
    await undo(page).click();
    await expect(last(page)).toHaveText("Undone. OS-5 is waiting for your review again.");
    await expect(last(page).locator(":focus")).toHaveCount(1);
    expect(await inside()).toBe(true);
    // Every button of the panel can be scrolled free of the bar.
    for (const button of await issue(page).locator("button:visible").all()) {
      await button.scrollIntoViewIfNeeded();
      expect(await reached(button)).toBe("itself");
    }
    // Opened for something answered on the page, the panel has no bar over it.
    if (size.width < 1000) return;
    await issue(page).getByRole("button", { name: "Close", exact: true }).click();
    await openRow(page, "Shelves open");
    await press(page, "Approve the requirement");
    await openIssue(page, "OS-5");
    const beside = await box(line);
    expect(beside.x + beside.width).toBeLessThanOrEqual(panel.x);
  });

test("only the last answer is in the bar, and the one before is saved at once (B166)", async ({
  page,
}) => {
  const hub = await openInbox(page);
  await openRow(page, "Speed control");
  await press(page, "Approve and close");
  await expect(answers(page)).toContainText("You approved OS-5. Saving in 5 seconds.");
  expect(types(hub.orbit)).toEqual([]);
  await openRow(page, "Volume jumps");
  await press(page, "Add to backlog");
  // Not in five seconds, but now.
  await expect.poll(() => types(hub.orbit), { timeout: 2000 }).toEqual(["close"]);
  await expect(answers(page).locator(".answer")).toHaveCount(1);
  await expect(answers(page)).toContainText("You added MP-2 to the backlog.");
  await expect(answers(page)).not.toContainText("OS-5");
  // A word about the first one that comes later doesn't take the bar.
  const next = hub.orbit.issue("Show the speed", { dependencies: [speed(hub).id] });
  hub.orbit.claim(next, 0);
  hub.changed();
  await page.waitForTimeout(1500);
  await expect(answers(page)).not.toContainText("OS-");
  await openIssue(page, "OS-5");
  await expect(last(page)).toContainText("Builder has already started on OS-6");
  // The × saves what still waits, and Undo is on the issue then.
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await openRow(page, "Which filter");
  await pane(page)
    .getByRole("radio", { name: /Low-pass/ })
    .check();
  await press(page, "Answer");
  await expect(answers(page)).toContainText("Saving in 5 seconds.");
  expect(types(hub.synth)).toEqual([]);
  await answers(page).getByRole("button", { name: "Close this message" }).click();
  await expect(answers(page).locator(".answer")).toHaveCount(0);
  await expect.poll(() => types(hub.synth), { timeout: 2000 }).toEqual(["answer"]);
});

test("the page of what went with its answer says so (B166)", async ({ page }) => {
  const hub = await openInbox(page, {
    before: ({ orbit }) => {
      const fields = { kind: "Issue", title: "Glow in the dark" };
      orbit.act({ type: "create", fields, suggest: "park", origin: "idea" } as never, 0);
      orbit.act({ type: "undo", event: orbit.p.revision }, 0);
    },
  });
  await openRow(page, "Speed control");
  await press(page, "Approve with follow-ups…");
  await pane(page).getByLabel("Follow-ups, one per line").fill("Slow it down more");
  await press(page, "Approve with follow-up");
  await expect.poll(() => types(hub.orbit), soon).toEqual(["close"]);
  await undo(page).click();
  await expect(answers(page)).toContainText("Undone. OS-5 is waiting for your review again.");
  const why = "You undid the answer that added this, so nobody will work on it.";
  await openIssue(page, "OS-7");
  await expect(issue(page)).toContainText("Slow it down more");
  await expect(issue(page)).toContainText(why);
  await expect(issue(page)).not.toContainText("You decided not to do this.");
  await fold(page, "History");
  await expect(issue(page)).toContainText("You undid this");
  await expect(issue(page)).not.toContainText("won't do");
  // It stays like that when it was brought back and that is undone.
  await work(issue(page));
  await issue(page).getByRole("button", { name: "Restore" }).click();
  await expect(issue(page)).not.toContainText(why);
  await last(page).getByRole("button", { name: "Undo" }).click();
  await expect(last(page)).toContainText("Undone. OS-7 is dropped again.");
  await expect(issue(page)).toContainText(why);
  await openIssue(page, "OS-6");
  await expect(issue(page)).toContainText("Glow in the dark");
  await expect(issue(page)).toContainText(why);
  await expect(issue(page)).not.toContainText("You decided not to do this.");
});

test("on another page the bar goes by the buttons of that one (B166)", async ({ page }) => {
  await openInbox(page, { size: { width: 390, height: 844 } });
  await openRow(page, "Speed control");
  await press(page, "Approve and close");
  await expect(undo(page)).toBeFocused();
  await openTopic(page, /The case colour/);
  // Right above the reply, and not where the buttons of the Inbox had put it.
  const reply = topic(page).getByRole("textbox");
  await expect
    .poll(async () => {
      const [over, under] = [await box(answers(page)), await box(reply)];
      const gap = under.y - over.y - over.height;
      return gap > 0 && gap < 100;
    })
    .toBe(true);
  await reply.click();
  await expect(reply).toBeFocused();
});

test("a double-click or a second Enter on Undo does one thing (B166)", async ({ page }) => {
  const hub = await openInbox(page);
  await approve(page, hub);
  // The second press comes once the first has done its work, on a place with nothing in it.
  await undo(page).dblclick({ delay: 60 });
  await expect(answers(page)).toContainText("Undone. OS-5 is waiting for your review again.");
  await page.waitForTimeout(800);
  expect(types(hub.orbit)).toEqual(["close", "undo"]);
  await expect(answers(page)).toContainText("Undone. OS-5 is waiting for your review again.");
  await expect(row(page, "Speed control")).toBeFocused();
  await openRow(page, "Speed control");
  await press(page, "Approve and close");
  await expect(undo(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(answers(page)).toContainText("Undone. OS-5 is waiting for your review again.");
  await page.waitForTimeout(800);
  // Neither the row nor its answer was pressed by the second one, and nothing was written.
  expect(types(hub.orbit)).toEqual(["close", "undo"]);
  await expect(undo(page)).toHaveCount(0);
  await expect(title(page)).toHaveText("Speed control");
  await expect(page.locator("body:focus")).toHaveCount(0);
});

test("the focus is never lost when an agent acts while Undo has it (B166)", async ({ page }) => {
  const hub = await openInbox(page);
  await approve(page, hub);
  await undo(page).focus();
  const next = hub.orbit.issue("Show the speed", { dependencies: [speed(hub).id] });
  hub.orbit.claim(next, 0);
  hub.changed();
  await expect(answers(page)).toContainText("Builder has already started on OS-6", soon);
  await expect(answers(page).locator(":focus")).toHaveCount(1);
  // Enter there does nothing, and Tab goes on to what can still be done.
  await page.keyboard.press("Enter");
  expect(types(hub.orbit)).toEqual(["close"]);
  await page.keyboard.press("Tab");
  await expect(
    answers(page).getByRole("button", { name: "Stop Builder's work on OS-6" }),
  ).toBeFocused();
});

test("after agents went on, the bar says how things stand now (B166)", async ({ page }) => {
  const hub = await openInbox(page);
  await openRow(page, "Speed control");
  await press(page, "Send back to fix…");
  await pane(page)
    .getByLabel(/What went wrong/)
    .fill("It stops too late");
  await press(page, "Send back");
  await expect.poll(() => types(hub.orbit), soon).toEqual(["return"]);
  const { id, item } = speed(hub);
  hub.orbit.claim(id, 0);
  hub.changed();
  await expect(answers(page)).toContainText("Builder has already", soon);
  // It is with the owner again, and that is what counts.
  const again = { type: "review", id, note: "It stops at once now", release: true };
  hub.orbit.act(again as never, 1, "Builder");
  hub.changed();
  await expect(answers(page)).toContainText("Builder has handed it in again.", soon);
  expect(item().stage).toBe("Review");
  await answers(page).getByRole("button", { name: "Open the review" }).click();
  await expect(title(page)).toHaveText("Speed control");
});

test("the older answer of an issue doesn't come up under the pointer (B166)", async ({ page }) => {
  const hub = await openInbox(page);
  await openRow(page, "Volume jumps");
  await press(page, "Add to backlog");
  await expect.poll(() => types(hub.pad), soon).toHaveLength(1);
  await openIssue(page, "MP-2");
  await expect(last(page)).toContainText("You added this to the backlog");
  await markDone(page);
  await expect(last(page)).toContainText("You closed this", soon);
  await last(page).getByRole("button", { name: "Undo" }).click();
  await expect(last(page)).toHaveText(/^Undone\./);
  await expect(last(page).getByRole("button")).toHaveCount(0);
  // It is there again once they have been elsewhere.
  await openIssue(page, "OS-5");
  await openIssue(page, "MP-2");
  await expect(last(page)).toContainText("You added this to the backlog");
  await expect(last(page).getByRole("button", { name: "Undo" })).toBeVisible();
});

test("the line on an issue says nothing while a new answer is on its way (B166)", async ({
  page,
}) => {
  const hub = await openInbox(page);
  await approve(page, hub);
  await openIssue(page, "OS-5");
  const answer = strip(issue(page));
  await last(page).getByRole("button", { name: "Undo" }).click();
  const undone = "Undone. OS-5 is waiting for your review again.";
  await expect(last(page)).toHaveText(undone);
  const again = answer.getByRole("button", { name: "Approve and close", exact: true });
  await again.click();
  await expect(answers(page)).toContainText("You approved OS-5. Saving in 5 seconds.");
  await expect(last(page)).toHaveCount(0);
  // Nothing was written of that one, so what was said before is so again.
  await undo(page).click();
  await expect(last(page)).toHaveText(undone);
  await again.click();
  await expect(last(page)).toHaveCount(0);
  await expect.poll(() => types(hub.orbit), soon).toEqual(["close", "undo", "close"]);
  await expect(last(page)).toHaveText(/^You approved this at .*Undo$/);
});

test("a double-click on the × presses nothing beneath the bar (B166)", async ({ page }) => {
  const hub = await openInbox(page, {
    before: ({ orbit }) => {
      for (let i = 1; i <= 40; i++) orbit.issue(`Try stage ${i}`);
    },
  });
  await openRow(page, "Volume jumps");
  await press(page, "Won't do");
  await expect(answers(page)).toContainText("You decided not to do MP-2.");
  await goTo(page, "Issues");
  await issuesView(page, "List");
  await expect(undo(page)).toBeVisible();
  const close = answers(page).getByRole("button", { name: "Close this message" });
  const { x = 0, y = 0, width = 0, height = 0 } = (await close.boundingBox()) ?? {};
  const [left, top] = [x + width / 2, y + height / 2];
  await close.dblclick({ delay: 60 });
  await expect(answers(page)).toHaveCount(0);
  await page.waitForTimeout(800);
  await expect(issue(page)).toHaveCount(0);
  // There was something beneath it.
  await page.mouse.click(left, top);
  await expect(issue(page)).toBeVisible();
  expect(types(hub.pad)).toEqual(["triage"]);
});

test("Enter or Space pressed twice answers and doesn't undo, and a meant Undo works (B166)", async ({
  page,
}) => {
  const hub = await openInbox(page);
  for (const key of ["Enter", "Space"]) {
    await openRow(page, "Speed control");
    await pane(page).getByRole("button", { name: "Approve and close", exact: true }).focus();
    await page.keyboard.press(key);
    await page.keyboard.press(key);
    await expect(undo(page)).toBeFocused();
    await expect(answers(page)).toContainText("You approved OS-5. Saving in 5 seconds.");
    // Reading what the bar says takes longer than that.
    await page.waitForTimeout(600);
    await page.keyboard.press(key);
    await expect(answers(page)).toContainText("Undone. OS-5 is waiting for your review again.");
    await expect(row(page, "Speed control")).toBeFocused();
    await page.waitForTimeout(700);
  }
  // Going there with Tab and pressing it is no double press, and nor is a click.
  await pane(page).getByRole("button", { name: "Approve and close", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(answers(page)).toContainText("Undone. OS-5 is waiting for your review again.");
  await page.waitForTimeout(700);
  await pane(page).getByRole("button", { name: "Approve and close", exact: true }).focus();
  await page.keyboard.press("Enter");
  await undo(page).click();
  await expect(answers(page)).toContainText("Undone. OS-5 is waiting for your review again.");
  expect(hub.orbit.sent).toEqual([]);
});

test("two windows that gave the same answer both say when it was taken back (B166)", async ({
  page,
  context,
}) => {
  const hub = await openInbox(page);
  const other = await context.newPage();
  const desktop = hub.desktop as unknown as Record<string, (cmd: unknown) => unknown>;
  await openInbox(other, { instead: (name, cmd) => desktop[name]?.(cmd) });
  const both = [page, other];
  for (const [from, sent] of [
    [page, 1],
    [other, 2],
  ] as const) {
    for (const one of both) await openRow(one, "Speed control");
    for (const one of both) await press(one, "Approve and close");
    for (const one of both) {
      await expect(answers(one)).toContainText("You approved OS-5. It's closed now.", soon);
      await expect(undo(one)).toBeVisible();
    }
    await undo(from).click();
    hub.changed();
    for (const one of both)
      await expect(answers(one)).toContainText(
        "Undone. OS-5 is waiting for your review again.",
        soon,
      );
    expect(types(hub.orbit).filter((type) => type === "undo")).toHaveLength(sent);
  }
});
