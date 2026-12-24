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
import { choose, entry, goTo, view } from "./fixtures/nav";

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
/** Agents who go on with each other, a few lines each. Each says first which message it answers. */
function chat(hub: Hub, discussion: string, n: number, from = ["Nav", "App"], to?: string) {
  for (let i = 0; i < n; i++) {
    const body = `Pin ${i + 1}.\nIt's on the bench.\nI measured it twice.`;
    const more = i >= from.length || !to ? {} : { to };
    hub.agent(from[i % from.length] ?? "", "discuss", says(discussion, body, more));
  }
}
/** The outcome that stands in a discussion. */
function outcomeOf(hub: Hub, discussion: string) {
  const all = hub.discuss({ type: "read", projectId: hub.id });
  const entries = all.ok ? all.discussions.find(([one]) => one?.id === discussion) : undefined;
  return entries?.filter((e) => e.type === "resolve").at(-1)?.id;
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
  await expect(view(page).locator(".talk-count")).toContainText("3 of 4 topics");
  const whose = view(page).getByRole("group", { name: "Which topics" });
  await expect(whose.getByRole("button")).toHaveText(["For you1 new", /Everything/]);
  await expect(whose.getByRole("button", { name: "Everything" })).toHaveAccessibleName(
    "Everything, agents wrote something new",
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
    expect(await marks(page, 24)).toEqual(["To you"]);
    await expect(said(page, 24)).toContainText("You wrote: What does CAN cost?");
    // One line says where the new ones begin, over the fold that has the first.
    const line = topic(page).locator(".talk-fresh");
    await expect(line).toHaveText("New messages");
    await expect(line.locator("+ li")).toHaveText(/^9 messages between Nav and App/);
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
    expect(await marks(page, 24)).toEqual(["To you"]);
    // Pressing the quote goes to what they wrote, whose neighbors stay folded.
    await said(page, 24)
      .getByRole("button", { name: /You wrote/ })
      .click();
    await expect(said(page, 14)).toBeFocused();
    hub.close();
  });

test("a question to the owner and one to agents say whom they are for, in a chat with two sides (B148)", async ({
  page,
}) => {
  const hub = await openHub(page);
  await goTo(page, "Agents");
  const { discussion } = hub.agent("App", "discuss", start("Hinge", "Which hinge?", toOwner));
  hub.agent("App", "discuss", says(discussion, "Has anyone measured how far the lid opens?"));
  hub.agent("Nav", "discuss", says(discussion, "110 degrees."));
  hub.agent("Nav", "discuss", says(discussion, "On the bench."));
  own(hub, discussion, { type: "reply", to: null, body: "The brass one." });
  hub.agent("App", "discuss", says(discussion, "@Nav does that one open to 110?"));
  hub.agent("App", "discuss", says(discussion, "@Owner polished, or as it comes?"));
  await openTopic(page, /Hinge/);
  const all = [["To you"], ["To anyone"], [], [], [], ["To Nav"], ["To you"]];
  for (const [i, words] of all.entries()) expect(await marks(page, i + 1)).toEqual(words);
  // The owner's stand at the right, and all others at the left under a name, given once for a group.
  const pane = await flow(page).boundingBox();
  const side = async (n: number) => {
    const box = await said(page, n).locator(".talk-bubble").boundingBox();
    if (!box || !pane) throw Error("Not there");
    return box.x - pane.x < pane.x + pane.width - box.x - box.width ? "left" : "right";
  };
  expect(await Promise.all([1, 3, 4, 5, 6].map(side))).toEqual([
    "left",
    "left",
    "left",
    "right",
    "left",
  ]);
  await expect(said(page, 3).locator(".talk-by")).toHaveText("Nav");
  await expect(said(page, 4).locator(".talk-by")).toHaveCount(0);
  await expect(said(page, 4)).toContainText("Nav");
  await expect(said(page, 5)).toContainText("You");
  await expect(topic(page).locator(".talk-day")).toHaveText("Today");
  await expect(said(page, 5)).toContainText("App isn't connected");
  // The Inbox says the same.
  await goTo(page, "Inbox");
  const chips = inbox(page).locator(".ip-messages .talk-by em");
  await expect(chips).toHaveText(["To you", "To anyone", "To Nav", "To you"]);
  hub.close();
});

test("the menu of a message stays inside, on whichever side it is (B148)", async ({ page }) => {
  const hub = await openHub(page, { size: { width: 390, height: 844 } });
  const { discussion } = hub.agent("App", "discuss", start("Hinge", "Hm?"));
  own(hub, discussion, { type: "reply", to: null, body: "Brass" });
  await openTopic(page, /Hinge/);
  for (const n of [1, 2]) {
    await said(page, n).hover();
    await said(page, n).getByRole("button", { name: "More for this message" }).click();
    const menu = said(page, n).locator(".popup");
    await expect(menu).toBeInViewport({ ratio: 1 });
    expect(await tooWide(page)).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
  }
  await said(page, 2).getByRole("button", { name: "Reply to your message" }).click();
  await expect(topic(page).locator(".talk-answers")).toContainText("Brass");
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

const inbox = (page: Page) => view(page).getByRole("complementary");
const inboxRow = (page: Page, says: RegExp) => view(page).getByRole("button", { name: says });
/** The messages the owner has read, by their number in the topic. */
function readOf(hub: Hub, discussion: string) {
  const all = hub.discuss({ type: "read", projectId: hub.id });
  if (!all.ok) throw Error("Not read");
  const entries = all.discussions.find(([one]) => one?.id === discussion) ?? [];
  const read = new Set(all.kept?.receipts.filter((r) => r.reader === "owner").map((r) => r.entry));
  return entries.flatMap((e, i) => (read.has(e.id) ? [i + 1] : []));
}

test("the Inbox reads only what it showed, and says what is for the owner in the rest (B148)", async ({
  page,
}) => {
  const hub = await openHub(page);
  await goTo(page, "Agents");
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "CAN?"));
  const id = own(hub, discussion, { type: "reply", to: null, body: "What does it cost?" });
  const cost = hub.agent("Nav", "discuss", says(discussion, "Forty euros", { to: id })).message.id;
  chat(hub, discussion, 3, ["Nav", "App"], cost);
  hub.agent("App", "discuss", says(discussion, "@Owner, can you pay?"));
  hub.agent("Nav", "discuss", says(discussion, "It's cheap"));
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages, 2 for you", soon);
  await goTo(page, "Inbox");
  await expect(inbox(page)).toContainText("can you pay?");
  const earlier = inbox(page).locator("summary", { hasText: "6 earlier messages" });
  await expect(earlier).toHaveText("6 earlier messages, 1 new for you");
  await expect.poll(() => readOf(hub, discussion), soon).toEqual([7, 8]);
  await page.waitForTimeout(1500);
  expect(readOf(hub, discussion)).toEqual([7, 8]);
  // The reply from before is still to be read, and the menu says so.
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages, 1 for you", soon);
  await page.screenshot({ path: "test-results/for-you-inbox-1280.png" });
  await earlier.click();
  await expect.poll(() => readOf(hub, discussion), soon).toEqual([3, 4, 7, 8]);
  await inbox(page).locator(".ip-earlier li").last().scrollIntoViewIfNeeded();
  await expect.poll(() => readOf(hub, discussion), soon).toEqual([3, 4, 5, 6, 7, 8]);
  await expect(earlier).toHaveText("6 earlier messages");
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages");
  hub.close();
});

for (const width of [1280, 390])
  test(`what closed the owner's question is in the Inbox once, until it's read, at ${width} (B148)`, async ({
    page,
  }) => {
    const hub = await openHub(page, { size: { width, height: 844 } });
    await goTo(page, "Agents");
    const to = { to: { kind: "Agent", name: "Systems" } };
    const asked = own(hub, null, start("Which unit?", "Knots or meters?", to).action);
    // A plain reply stays out of the Inbox.
    hub.agent("App", "discuss", says(asked, "Good question"));
    await expect(entry(page, "Messages")).toHaveAccessibleName("Messages, 1 for you", soon);
    await expect(entry(page, "Inbox")).toHaveAccessibleName("Inbox");
    const closes = { type: "resolve", text: "In knots", rationale: "Pilots read knots", seen: 2 };
    hub.agent("Systems", "discuss", { discussion: asked, action: closes });
    await expect(entry(page, "Inbox")).toHaveAccessibleName("Inbox, 1 waiting for you", soon);
    hub.agent("App", "discuss", start("Which pin?", "Four, @Owner?"));
    await goTo(page, "Inbox");
    if (width < 900) await inboxRow(page, /Which unit/).click();
    else await expect(inboxRow(page, /Which unit/)).toHaveAttribute("aria-current", "true");
    const pane = inbox(page);
    await expect(pane).toContainText("Systems answered what you asked in Messages.");
    await expect(pane).toContainText("Answer by Systems");
    await expect(pane).toContainText("In knots");
    await expect(pane).toContainText("Why: Pilots read knots");
    await expect(pane.locator(".ip-earlier summary")).toHaveText(
      "2 earlier messages, 1 new for you",
    );
    expect(await tooWide(page)).toBeLessThanOrEqual(0);
    // Read, but it stays while they have it open.
    await page.waitForTimeout(2500);
    await expect(pane).toContainText("In knots");
    await page.screenshot({ path: `test-results/for-you-closed-${width}.png` });
    if (width < 900) await view(page).getByRole("button", { name: "Back to the list" }).click();
    else await inboxRow(page, /Which pin/).click();
    await expect(entry(page, "Inbox")).toHaveAccessibleName("Inbox, 1 waiting for you", soon);
    await expect(inboxRow(page, /Which unit/)).toHaveCount(0);
    // What was folded there is still new in Messages.
    await goTo(page, "Messages");
    await expect(topicRow(page, /Which unit/)).toContainText("App to you: Good question", soon);
    // Then the answer is taken back. Only why is new, with the answer they had.
    const reopens = {
      type: "reopen",
      resolution: outcomeOf(hub, asked),
      reason: "The map is in kilometers",
    };
    hub.agent("Systems", "discuss", { discussion: asked, action: reopens });
    await expect(entry(page, "Inbox")).toHaveAccessibleName("Inbox, 1 waiting for you", soon);
    await goTo(page, "Inbox");
    await inboxRow(page, /Which unit/).click();
    await expect(pane).toContainText("Systems reopened what you asked in Messages.");
    await expect(pane).toContainText("Reopened by Systems");
    await expect(pane).toContainText("The map is in kilometers");
    await expect(pane).toContainText("The answer until then: In knots");
    expect(await tooWide(page)).toBeLessThanOrEqual(0);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `test-results/for-you-reopened-${width}.png` });
    // Read, it goes as they go on, and it isn't new in Messages either.
    await goTo(page, "Agents");
    await expect(entry(page, "Inbox")).toHaveAccessibleName("Inbox, 1 waiting for you", soon);
    await expect.poll(() => readOf(hub, asked), soon).toEqual([3, 4]);
    await goTo(page, "Inbox");
    await expect(inboxRow(page, /Which pin/)).toBeVisible();
    await expect(inboxRow(page, /Which unit/)).toHaveCount(0);
    // Once more, and this time they go on to the topic. It opens at the reopening.
    hub.agent("Systems", "discuss", { discussion: asked, action: { ...closes, seen: 4 } });
    const again = {
      ...reopens,
      resolution: outcomeOf(hub, asked),
      reason: "The legend says miles",
    };
    hub.agent("Systems", "discuss", { discussion: asked, action: again });
    await inboxRow(page, /Which unit/).click();
    await page.getByRole("button", { name: "Open the topic" }).click();
    const undone = page.locator(".talk-event").filter({ hasText: "The legend says miles" });
    await expect(undone).toBeInViewport();
    await expect(undone).toContainText("To you");
    await expect(undone).toBeFocused();
    await page.screenshot({ path: `test-results/for-you-undone-${width}.png` });
    hub.close();
  });

test("the answer to the owner's question goes when they say they've seen it, or read it in Messages (B148)", async ({
  page,
}) => {
  const hub = await openHub(page);
  await goTo(page, "Agents");
  const to = { to: { kind: "Agent", name: "Systems" } };
  const close = (subject: string) => {
    const discussion = own(hub, null, start(subject, "Hm?", to).action);
    const action = { type: "resolve", text: `${subject} Yes`, rationale: "I looked", seen: 1 };
    hub.agent("Systems", "discuss", { discussion, action });
  };
  close("Is it wired?");
  close("Is it sealed?");
  await goTo(page, "Inbox");
  await expect(inbox(page)).toContainText("Is it wired? Yes", soon);
  await page.getByRole("button", { name: "Mark as seen" }).click();
  await expect(inbox(page)).toContainText("Is it sealed? Yes", soon);
  await expect(entry(page, "Inbox")).toHaveAccessibleName("Inbox, 1 waiting for you", soon);
  await page.getByRole("button", { name: "Open the topic" }).click();
  // Straight to the answer, which stands at the top there and is marked as theirs.
  await expect(answer(page)).toContainText("Is it sealed? Yes");
  await expect(answer(page)).toContainText("To you");
  await expect(entry(page, "Inbox")).toHaveAccessibleName("Inbox", soon);
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages", soon);
  hub.close();
});

test("marked as seen or answered in the Inbox, it isn't new in Messages (B148)", async ({
  page,
}) => {
  const hub = await openHub(page);
  await goTo(page, "Agents");
  for (const one of ["Which bus?", "Which map?"]) {
    const { discussion } = hub.agent("App", "discuss", start(one, "Hm?"));
    seen(hub, discussion);
    hub.agent("Nav", "discuss", says(discussion, "@Owner, look"));
  }
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages, 2 for you", soon);
  await goTo(page, "Inbox");
  await page.getByRole("button", { name: "Mark as seen" }).click();
  await expect(entry(page, "Inbox")).toHaveAccessibleName("Inbox, 1 waiting for you", soon);
  await expect(inbox(page)).toContainText("Which map?");
  await inbox(page).getByRole("textbox", { name: "Reply to Nav" }).fill("I did");
  await inbox(page).getByRole("button", { name: "Reply", exact: true }).click();
  await expect(entry(page, "Inbox")).toHaveAccessibleName("Inbox", soon);
  // At once, and not only after a while in sight.
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages", soon);
  hub.close();
});

for (const width of [1280, 390])
  test(`a search among what is for the owner says what matches beyond it, at ${width} (B148)`, async ({
    page,
  }) => {
    const hub = await openHub(page, { size: { width, height: 844 } });
    own(hub, null, start("Which plug?", "USB-C?").action);
    hub.agent("App", "discuss", start("Which bus?", "The crimping tool is broken"));
    await goTo(page, "Messages");
    await expect(topics(page)).toHaveCount(1, soon);
    const search = view(page).getByRole("searchbox", { name: "Search messages" });
    const none = view(page).locator(".talk-none");
    await search.fill("crimping");
    await expect(none).toContainText("Nothing for you matches. 1 topic in Everything does.");
    expect(await tooWide(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/for-you-beyond-${width}.png` });
    // It keeps the words, and the owner's place in them.
    await none.getByRole("button", { name: "Show it in Everything" }).press("Enter");
    await expect(topicRow(page, /Which bus/)).toBeVisible();
    await expect(search).toHaveValue("crimping");
    await expect(search).toBeFocused();
    await showWhose(page, "For you");
    hub.agent("Nav", "discuss", start("Which tool?", "Is crimping needed?"));
    await expect(none).toContainText("Nothing for you matches. 2 topics in Everything do.", soon);
    await expect(none.getByRole("button")).toHaveText("Show them in Everything");
    // Where nothing matches at all there is only the way back to all.
    await search.fill("nothing like it");
    await expect(none).toContainText("No topics match.");
    await none.getByRole("button", { name: "Show all topics" }).click();
    await expect(search).toHaveValue("");
    await expect(topics(page)).toHaveCount(3);
    hub.close();
  });

test("what is new for the owner in another project is said when one is chosen (B148)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const other = hub.add("Panel", "PA");
  const { discussion } = hub.agent("App", "discuss", start("Which knob?", "Hm?"), other);
  const action = { type: "reply", to: null, body: "The big one?" };
  const command = { projectId: other, requestId: crypto.randomUUID(), discussion, action };
  hub.discuss({ type: "write", command });
  hub.agent("App", "discuss", says(discussion, "Yes, that one"), other);
  hub.agent("App", "discuss", start("Which bus?", "CAN?"));
  await goTo(page, "Agents");
  await choose(page, "Radio");
  await goTo(page, "Messages");
  await expect(view(page).locator(".left-out")).toContainText(
    "1 more in another project, which has something new for you",
    soon,
  );
  hub.close();
});
