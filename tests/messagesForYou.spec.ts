import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import {
  answer,
  fold,
  hint,
  openTopic,
  pick,
  said,
  says,
  send,
  showWhose,
  start,
  tooWide,
  topic,
  topicRow,
  topics,
} from "./fixtures/messages";
import { entry, goTo, view } from "./fixtures/nav";

/*
 * What is written to the owner stands apart from what agents say to each other: in the menu, in the
 * list and in a topic (B148, W21).
 */
const soon = { timeout: 15_000 };
type Hub = Awaited<ReturnType<typeof openHub>>;
const toOwner = { to: { kind: "Owner" } };
const names = (page: Page) => topics(page).locator("b").allTextContents();
const marks = (page: Page, n: number) => said(page, n).locator(".talk-by em").allTextContents();
const flow = (page: Page) => topic(page).locator(".ip-scroll");
/** What the owner writes, with the ID of the message or the topic. */
function own(hub: Hub, discussion: string | null, action: object) {
  const id = crypto.randomUUID();
  const command = { projectId: hub.id, requestId: id, discussion, action };
  const result = hub.discuss({ type: "write", command });
  if (!result.ok) throw Error(JSON.stringify(result));
  return id;
}
/** Agents who go on with each other, a few lines each. The first says which message it answers. */
function chat(hub: Hub, discussion: string, n: number, from = ["Nav", "App"], to?: string) {
  for (let i = 0; i < n; i++) {
    const body = `Pin ${i + 1}.\nIt's on the bench.\nI measured it twice.`;
    const more = i || !to ? {} : { to };
    hub.agent(from[i % from.length] ?? "", "discuss", says(discussion, body, more));
  }
}
const seen = (hub: Hub, discussion: string) =>
  hub.discuss({ type: "seen", projectId: hub.id, discussion, revision: 999 });
/** A long talk between agents in which one replied to the owner, and the rest went on. */
function busy(hub: Hub) {
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "CAN or ARINC?"));
  const first = hub.agent("Nav", "discuss", says(discussion, "CAN")).message.id;
  chat(hub, discussion, 11, ["App", "Nav"]);
  const id = own(hub, discussion, { type: "reply", to: null, body: "What does CAN cost?" });
  seen(hub, discussion);
  chat(hub, discussion, 9, ["Nav", "App"], first);
  hub.agent("Systems", "discuss", says(discussion, "Forty euros, all in", { to: id }));
  chat(hub, discussion, 14, ["Nav", "App", "Systems"]);
  return discussion;
}

test("the menu counts what is written to the owner, and only that (B148)", async ({ page }) => {
  const hub = await openHub(page);
  const messages = entry(page, "Messages");
  await expect(messages).toHaveAccessibleName("Messages");
  // The Inbox opens what waits by itself, and then that is read.
  await goTo(page, "Agents");
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "Hm?"));
  await expect(messages).toHaveAccessibleName("Messages, agents wrote to each other", soon);
  // A dot and no number. What waits in the Inbox and this have the same strong look.
  await expect(messages.locator(".menu-dot")).toBeVisible();
  await expect(messages.locator(".menu-note")).toHaveCount(0);
  hub.agent("App", "discuss", start("Which map?", "Paper?", toOwner));
  hub.agent("Nav", "discuss", says(discussion, "@Owner, do you know?"));
  await expect(messages).toHaveAccessibleName("Messages, 2 for you", soon);
  await expect(entry(page, "Inbox")).toHaveAccessibleName("Inbox, 2 waiting for you", soon);
  const look = (name: "Messages" | "Inbox") =>
    entry(page, name)
      .locator(".menu-note.text")
      .evaluate((el) => {
        const { backgroundColor, color, fontWeight } = getComputedStyle(el);
        return { text: el.textContent, backgroundColor, color, fontWeight };
      });
  expect(await look("Messages")).toEqual(await look("Inbox"));
  hub.close();
});

test("the owner's topics stand first and quote what is for them, and a choice shows all (B148)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const quiet = hub.agent("App", "discuss", start("Which map?", "Paper?")).discussion;
  await page.waitForTimeout(5);
  busy(hub);
  await page.waitForTimeout(5);
  hub.agent("App", "discuss", start("Which pin?", "Four, @Owner?"));
  const mine = own(hub, null, start("Which plug?", "USB-C?").action);
  await page.waitForTimeout(5);
  hub.agent("Nav", "discuss", says(quiet, "Paper it is"));
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages, 2 for you", soon);
  await goTo(page, "Messages");
  // Only the ones they have a part in, unless they want to see everything. The first is open.
  await expect.poll(() => names(page), soon).toEqual(["Which pin?", "Which bus?", "Which plug?"]);
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages, 1 for you", soon);
  const bus = topicRow(page, /Which bus/);
  await expect(bus).toContainText("Systems to you: Forty euros, all in");
  await expect(bus).toContainText("Replied to you");
  await expect(view(page).locator(".talk-count")).toContainText("3 of 4 topics");
  const whose = view(page).getByRole("group", { name: "Which topics" });
  await expect(whose.getByRole("button")).toHaveText(["For you1 new", /Everything/]);
  await expect(whose.getByRole("button", { name: "Everything" })).toHaveAccessibleName(
    "Everything with something new",
  );
  await showWhose(page, "Everything");
  // The one with news for them is over the ones that agents wrote in later.
  await expect
    .poll(() => names(page))
    .toEqual(["Which bus?", "Which map?", "Which plug?", "Which pin?"]);
  // Once read it keeps its place while they are here, and nothing says that something changed.
  await bus.click();
  await expect(entry(page, "Messages")).toHaveAccessibleName(
    "Messages, agents wrote to each other",
    soon,
  );
  await expect(bus).not.toContainText("to you");
  expect((await names(page))[0]).toBe("Which bus?");
  await expect(view(page).getByRole("button", { name: "Show new changes" })).toHaveCount(0);
  // The choice is still there after the page was elsewhere, and after a new start.
  await goTo(page, "Agents");
  await goTo(page, "Messages");
  await expect
    .poll(() => names(page))
    .toEqual(["Which map?", "Which plug?", "Which pin?", "Which bus?"]);
  await page.reload();
  await goTo(page, "Messages");
  await expect(whose.getByRole("button", { name: "Everything" })).toHaveAttribute(
    "aria-pressed",
    "true",
    soon,
  );
  // Pressing the one that is open goes to what has come for them since.
  await topicRow(page, /Which plug/).click();
  hub.agent("Nav", "discuss", says(mine, "It is"));
  await topicRow(page, /Nav to you: It is/).click();
  await expect(said(page, 2)).toBeInViewport();
  hub.close();
});

test("where only agents have written, everything shows until the owner chooses (B148)", async ({
  page,
}) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start("Which map?", "Paper?"));
  await goTo(page, "Messages");
  await expect.poll(() => names(page), soon).toEqual(["Which map?"]);
  await showWhose(page, "For you");
  await expect(view(page)).toContainText("Nobody has written to you here yet.");
  await view(page).getByRole("button", { name: "Show everything" }).first().click();
  await expect.poll(() => names(page)).toEqual(["Which map?"]);
  // What an agent's page leads to is all that it wrote.
  await showWhose(page, "For you");
  await expect(topics(page)).toHaveCount(0);
  hub.close();
});

for (const [width, height] of [
  [1280, 900],
  [390, 844],
] as const)
  test(`a topic opens at the reply to the owner, with the agents' talk folded, at ${width} (B148)`, async ({
    page,
  }) => {
    const hub = await openHub(page, { size: { width, height } });
    busy(hub);
    await goTo(page, "Messages");
    await expect(topicRow(page, /Which bus/)).toBeVisible(soon);
    await page.screenshot({ path: `test-results/for-you-list-${width}.png` });
    await topicRow(page, /Which bus/).click();
    // The reply to them is number 24: after 12 messages, their own, and 9 more.
    await expect(said(page, 24)).toBeInViewport();
    expect(await marks(page, 24)).toEqual(["To you", "New"]);
    await expect(said(page, 24)).toContainText("You wrote: “What does CAN cost?”");
    expect(await marks(page, 37)).toEqual(["New"]);
    await expect(fold(page, "12 messages between Nav and App")).toHaveCount(1);
    await expect(fold(page, "9 messages between Nav and App 9 new")).toHaveCount(1);
    await expect(fold(page, "11 messages between Nav, App and Systems 11 new")).toBeVisible();
    await expect(said(page, 14)).toHaveCount(1);
    await expect(said(page, 15)).toHaveCount(0);
    expect(await tooWide(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/for-you-topic-${width}.png` });
    // Opened by key, it stays open while they are here, and what comes doesn't close it.
    const last = fold(page, /^11 messages/);
    await last.focus();
    await page.keyboard.press("Enter");
    await expect(last).toHaveAttribute("aria-expanded", "true");
    await expect(last).toBeFocused();
    await expect(said(page, 25)).toBeInViewport();
    await page.screenshot({ path: `test-results/for-you-open-${width}.png` });
    await page.keyboard.press("Enter");
    await expect(said(page, 25)).toHaveCount(0);
    // It says "To you" also once it's read, and nothing is counted any more.
    await expect(entry(page, "Messages")).not.toHaveAccessibleName(/for you/, soon);
    expect(await marks(page, 24)).toEqual(["To you", "New"]);
    // Pressing the quote goes to what they wrote, whose neighbors stay folded.
    await said(page, 24)
      .getByRole("button", { name: /You wrote/ })
      .click();
    await expect(said(page, 14)).toBeFocused();
    hub.close();
  });

test("a link into folded messages opens them, and so does a search (B148)", async ({ page }) => {
  const hub = await openHub(page);
  const discussion = busy(hub);
  hub.agent("Nav", "discuss", says(discussion, "See #5 for the pins"));
  seen(hub, discussion);
  await openTopic(page, /Which bus/);
  await expect(said(page, 5)).toHaveCount(0);
  await topic(page).getByRole("button", { name: "#5", exact: true }).click();
  await expect(said(page, 5)).toBeFocused();
  await expect(said(page, 5)).toBeInViewport();
  await expect(fold(page, "12 messages between Nav and App")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  // The others stay as they were.
  await expect(said(page, 16)).toHaveCount(0);
  await goTo(page, "Agents");
  await goTo(page, "Messages");
  await view(page).getByRole("searchbox").fill("Pin 7");
  await topicRow(page, /Pin 7/).click();
  await expect(said(page, 9)).toBeInViewport(soon);
  hub.close();
});

test("what is new out of sight is said above and below, the owner's first (B148)", async ({
  page,
}) => {
  const hub = await openHub(page, { size: { width: 1280, height: 620 } });
  await goTo(page, "Agents");
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "CAN?"));
  const long = Array.from({ length: 20 }, (_, i) => `Line ${i}.`).join("\n");
  const add = (body: string) => hub.agent("Nav", "discuss", says(discussion, body));
  for (let n = 2; n <= 4; n++) add(long);
  add(`${long} @Owner`);
  add(long);
  add(`${long} @Owner`);
  add(`${long} @Owner`);
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages, 3 for you", soon);
  await openTopic(page, /Which bus/);
  await expect(said(page, 5)).toBeInViewport();
  // Three of the agents' and what began it are over it.
  await expect(hint(page, "above")).toHaveText("4 new above");
  await expect(hint(page, "below")).toHaveText("2 for you below");
  const head = await topic(page).locator("header").boundingBox();
  await hint(page, "below").click();
  await expect(said(page, 7)).toBeFocused();
  await expect(said(page, 7)).toBeInViewport();
  await flow(page).evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(hint(page, "below")).toHaveCount(0);
  // What they went past is for them, so that comes before the agents' own.
  await expect(hint(page, "above")).toHaveText(/ for you above/);
  await hint(page, "above").click();
  await expect(said(page, 5)).toBeFocused();
  // Nothing moved for it.
  expect(await topic(page).locator("header").boundingBox()).toEqual(head);
  // All at once, when they don't care for the rest.
  await pick(page, "Mark everything here as read");
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages", soon);
  await expect(hint(page, "above")).toHaveCount(0);
  hub.close();
});

test("the owner's own reply takes them to what is for them first (B148)", async ({ page }) => {
  const hub = await openHub(page);
  const discussion = busy(hub);
  await openTopic(page, /Which bus/);
  await expect(said(page, 24)).toBeInViewport();
  await send(page, "Take it");
  await expect(said(page, 39)).toBeInViewport(soon);
  // Closed with an answer, that is to them too, also in the block at the top.
  const theirs = own(hub, null, start("Which plug?", "USB-C?").action);
  hub.agent("App", "discuss", says(theirs, "Yes", { answer: true }));
  const closes = { type: "resolve", text: "USB-C", rationale: "It fits", seen: 2 };
  own(hub, theirs, closes);
  await openTopic(page, /Which plug/);
  await expect(answer(page)).toBeVisible();
  await expect(answer(page)).not.toContainText("To you");
  expect(discussion).toBeTruthy();
  hub.close();
});
