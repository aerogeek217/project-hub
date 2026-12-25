import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import {
  answer,
  hint,
  openTopic,
  people,
  pick,
  replyText,
  said,
  says,
  showWhose,
  start,
  tooWide,
  topic,
  topicRow,
  topics,
} from "./fixtures/messages";
import { entry, goTo, issue, settingsButton, view } from "./fixtures/nav";

/*
 * Reading in Messages: what counts as read, that nothing moves meanwhile, and what the owner sees
 * first (B135, W21, PH-15).
 */
const soon = { timeout: 15_000 };
const toOwner = { to: { kind: "Owner" } };
type Hub = Awaited<ReturnType<typeof openHub>>;
const heading = (page: Page) => topic(page).getByRole("heading", { level: 2 });
const flow = (page: Page) => topic(page).locator(".ip-scroll");
const count = (page: Page) => view(page).locator(".talk-count").getByRole("status");
const newer = (page: Page) => view(page).getByRole("button", { name: "Show new changes" });
/** So long that no screen here has room for two. */
const long = (n: number) => Array.from({ length: 30 }, (_, i) => `Line ${i} of ${n}.`).join("\n");
/** How many messages the owner has read, as Hub keeps it. */
function read(hub: Hub) {
  const all = hub.discuss({ type: "read", projectId: hub.id });
  return all.ok ? (all.kept?.receipts ?? []).filter((r) => r.reader === "owner").length : 0;
}
/** Straight through to the end without a stop, as with a wheel. */
async function through(page: Page) {
  await flow(page).hover();
  const at = () =>
    flow(page).evaluate((el) => [el.scrollTop, el.scrollHeight - el.clientHeight - 1] as const);
  for (;;) {
    const [top, end] = await at();
    if (top >= end) return;
    await page.mouse.wheel(0, 500);
    // On a busy computer the page moves a while after the wheel.
    await expect.poll(async () => (await at())[0], soon).toBeGreaterThan(top);
    await page.waitForTimeout(40);
  }
}
const y = async (page: Page, n: number) => (await said(page, n).boundingBox())?.y ?? Number.NaN;
const sizes = [
  [1440, 900],
  [1024, 768],
  [360, 740],
] as const;

test("a message under a panel or a dialog isn't read (PH-15)", async ({ page }) => {
  const hub = await openHub(page, { size: { width: 1024, height: 768 } });
  hub.issue("Draw the needle");
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "See RA-1"));
  await openTopic(page, /Which bus/);
  await expect.poll(() => read(hub), soon).toBe(1);
  await said(page, 1).getByRole("button", { name: "RA-1" }).click();
  await expect(issue(page)).toBeVisible();
  hub.agent("Nav", "discuss", says(discussion, "Stop! This is wrong"));
  await expect(said(page, 2)).toHaveCount(1, soon);
  await page.waitForTimeout(2000);
  expect(read(hub)).toBe(1);
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  await expect.poll(() => read(hub), soon).toBe(2);

  await settingsButton(page).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings).toBeVisible();
  hub.agent("Nav", "discuss", says(discussion, "And this"));
  await expect(said(page, 3)).toHaveCount(1, soon);
  await page.waitForTimeout(2000);
  expect(read(hub)).toBe(2);
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await expect.poll(() => read(hub), soon).toBe(3);
  hub.close();
});

test("a message is read once it has been in sight for a second, and with it what came before (PH-15)", async ({
  page,
}) => {
  const hub = await openHub(page);
  await goTo(page, "Agents");
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "Short"));
  // Each is to the owner, so none of them folds.
  for (let n = 2; n <= 40; n++) hub.agent("Nav", "discuss", says(discussion, `${long(n)} @Owner`));
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages, 39 for you", soon);
  await openTopic(page, /Which bus/);
  // It opens at the first of those, too long to be read without scrolling.
  await expect(said(page, 2)).toBeInViewport();
  await said(page, 1).evaluate((el) => el.scrollIntoView({ block: "end" }));
  await expect.poll(() => read(hub), soon).toBe(1);
  // Without a stop nothing counts yet.
  for (const n of [2, 3]) {
    await said(page, n).evaluate((el) => el.scrollIntoView({ block: "end" }));
    await page.waitForTimeout(50);
  }
  expect(read(hub)).toBe(1);
  // Then the one they stopped at does, with the one they came past.
  await expect.poll(() => read(hub), soon).toBe(3);
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages, 37 for you", soon);
  // A jump to the end leaves unread what is for them and was never on the screen, and says so.
  await flow(page).evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect.poll(() => read(hub), soon).toBe(4);
  await expect(hint(page, "above")).toHaveText("36 for you above");
  await hint(page, "above").click();
  await expect(said(page, 4)).toBeInViewport();
  // Straight through to the end, as with a wheel, reads it all.
  await through(page);
  await expect.poll(() => read(hub), soon).toBe(40);
  await expect(hint(page, "above")).toHaveCount(0);
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages", soon);
  hub.close();
});

test("scrolling to the bottom clears the dot, and Hub remembers it (B148)", async ({ page }) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start("Which map?", "Paper?"));
  await page.waitForTimeout(5);
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "CAN or ARINC?"));
  // Agents with each other, too few in a row to fold, and what was done in between.
  for (let n = 1; n <= 10; n++) {
    for (const name of ["Nav", "App", "Nav"])
      hub.agent(name, "discuss", says(discussion, `Pin ${n}.\nIt's on the bench.\nTwice.`));
    hub.agent("App", "discuss", {
      discussion,
      action: { type: "link", item: hub.issue(`Pin ${n}`) },
    });
  }
  await goTo(page, "Messages");
  const bus = topicRow(page, /Which bus/);
  await expect(bus).toContainText("31 new between agents", soon);
  await bus.click();
  await expect(said(page, 1)).toBeInViewport();
  await through(page);
  // On to another at once, as somebody does who is through with it.
  await topicRow(page, /Which map/).click();
  await expect(bus).not.toContainText("new between agents", soon);
  expect(read(hub)).toBeGreaterThanOrEqual(31);
  await bus.click();
  await expect(said(page, 31)).toBeInViewport();
  await expect(topic(page).locator(".talk-fresh")).toHaveCount(0);
  // Also after a new start.
  await page.reload();
  await goTo(page, "Messages");
  await expect(bus).toBeVisible(soon);
  await expect(bus).not.toContainText("new between agents");
  await topicRow(page, /Which map/).click();
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages", soon);
  hub.close();
});

test("the list keeps its order under the pointer when Hub has read all topics (W21)", async ({
  page,
}) => {
  let oldest = "";
  const hub = await openHub(page, {
    before: (hub) => {
      for (let n = 0; n < 10; n++) hub.add(`P${n}`, `P${n}`);
      oldest = hub.agent("App", "discuss", start("Oldest", "Hm?")).discussion;
    },
  });
  for (const subject of ["Two", "Three", "Four"]) {
    await page.waitForTimeout(5);
    hub.agent("App", "discuss", start(subject, "Hm?"));
  }
  const order = () => topics(page).locator("b").allTextContents();
  await goTo(page, "Messages");
  await expect.poll(order, soon).toEqual(["Four", "Three", "Two", "Oldest"]);
  await goTo(page, "Agents");
  const read = hub.hold("read");
  hub.agent("Nav", "discuss", says(oldest, "News"));
  await goTo(page, "Messages");
  const three = await topicRow(page, /Three/).boundingBox();
  if (!three) throw Error("No row");
  await page.mouse.move(three.x + 50, three.y + 20);
  await page.mouse.move(three.x + 52, three.y + 21);
  // A read that takes a while is said, and then nothing moves away under the pointer.
  await expect(count(page)).toHaveText("4 topics, looking for new messages…");
  read();
  await expect(count(page)).toHaveText("4 topics", soon);
  await expect(newer(page)).toBeVisible();
  expect(await order()).toEqual(["Four", "Three", "Two", "Oldest"]);
  await newer(page).click();
  await expect.poll(order).toEqual(["Oldest", "Four", "Three", "Two"]);

  // With the pointer elsewhere the page opens in the order that is right by then.
  await goTo(page, "Agents");
  hub.agent("Nav", "discuss", says(oldest, "More news"));
  hub.agent("App", "discuss", start("Five", "Hm?"));
  await goTo(page, "Messages");
  await expect.poll(order, soon).toEqual(["Five", "Oldest", "Four", "Three", "Two"]);
  hub.close();
});

for (const [width, height] of sizes)
  test(`the text stays where it is when others join, at ${width} (B135)`, async ({ page }) => {
    const hub = await openHub(page, { size: { width, height } });
    const { discussion } = hub.agent("App", "discuss", start("Which bus?", long(1)));
    await openTopic(page, /Which bus/);
    await expect(people(page)).toHaveText("App");
    const at = await y(page, 1);
    const header = await topic(page).locator("header").boundingBox();
    const join = (from: number, to: number) => {
      for (let n = from; n <= to; n++)
        hub.agent(`Builder of part ${n}`, "discuss", says(discussion, "Me too"));
    };
    join(1, 3);
    await expect(people(page)).toContainText("App, Builder of part 1", soon);
    expect(await y(page, 1)).toBeCloseTo(at, 0);
    join(4, 29);
    await expect(people(page)).toHaveText(
      "App, Builder of part 1, Builder of part 2 and 27 others",
      soon,
    );
    expect(await y(page, 1)).toBeCloseTo(at, 0);
    expect((await topic(page).locator("header").boundingBox())?.height).toBe(header?.height);
    // All of them are behind it, and Escape goes back.
    await people(page).press("Enter");
    const list = topic(page).getByRole("list", { name: "Who takes part" });
    await expect(list.getByRole("listitem")).toHaveCount(30);
    await expect(list).toBeInViewport({ ratio: 1 });
    expect(await tooWide(page)).toBe(0);
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
    await expect(people(page)).toBeFocused();
    hub.close();
  });

test("a long title is there to read, also on a phone (W21)", async ({ page }) => {
  const words =
    "Should the radio send airspeed in knots over CAN twice a second, or does the autopilot want it calibrated and in meters, and who changes the old panels";
  const hub = await openHub(page, { size: { width: 360, height: 740 } });
  hub.agent("App", "discuss", start(words, "See the title", toOwner));
  await goTo(page, "Messages");
  const row = topicRow(page, /Should the radio/);
  // Two lines in the list, with the whole in the tooltip and for screen readers.
  const title = row.locator("b");
  await expect(title).toHaveAttribute("title", words);
  await expect(row).toHaveAccessibleName(new RegExp(words));
  const lines = (el: Element) =>
    Math.round(el.clientHeight / Number.parseFloat(getComputedStyle(el).lineHeight));
  expect(await title.evaluate(lines)).toBe(2);
  await row.click();
  await expect(heading(page)).toHaveText(words);
  const cut = await heading(page).evaluate((el) =>
    [el, ...el.querySelectorAll("*")].some(
      (one) => one.scrollHeight > one.clientHeight + 1 && one.clientHeight > 0,
    ),
  );
  expect(cut).toBe(false);
  expect(await tooWide(page)).toBe(0);
  hub.close();
});

test("when nothing matches, the page says so and has a way back to all (W21)", async ({ page }) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start("Which bus?", "Hm?"));
  await goTo(page, "Messages");
  await expect(topics(page)).toHaveCount(1);
  // On its own page in one column, so nothing is open yet when the page gets wide.
  await page.setViewportSize({ width: 800, height: 900 });
  await goTo(page, "Agents");
  await goTo(page, "Messages");
  await view(page).getByRole("combobox", { name: "Show" }).selectOption("Closed");
  await goTo(page, "Agents");
  await page.setViewportSize({ width: 1280, height: 900 });
  await goTo(page, "Messages");
  await expect(view(page).locator(".ip-list")).toContainText("No topics match.");
  await expect(heading(page)).toHaveText("No topics match");
  await expect(view(page)).not.toContainText("No messages yet");
  await topic(page).getByRole("button", { name: "Show all topics" }).click();
  await expect(topics(page)).toHaveCount(1);
  await expect(heading(page)).toHaveText("Which bus?");
  hub.close();
});

test("an app that has access and is silent isn't called disconnected (PH-15)", async ({ page }) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [{ name: "Systems", silent: true }, { name: "Nav" }];
    },
  });
  const ask = (name: string) =>
    hub.agent("App", "discuss", start(`For ${name}`, "Hm?", { to: { kind: "Agent", name } }));
  for (const name of ["Systems", "Nav", "Flight"]) ask(name);
  await openTopic(page, /For Systems/);
  await expect(said(page, 1)).toContainText("Systems will see it when it next asks Hub.");
  await topicRow(page, /For Nav/).click();
  await expect(said(page, 1)).toContainText("Nav hasn't seen this yet.");
  await topicRow(page, /For Flight/).click();
  await expect(said(page, 1)).toContainText("Flight isn't connected.");
  hub.close();
});

test("a write of an agent reads the project it was in, and no other (B135)", async ({ page }) => {
  const ids: string[] = [];
  const hub = await openHub(page, {
    before: (hub) => {
      for (let n = 0; n < 12; n++) ids.push(hub.add(`P${n}`, `P${n}`));
      hub.agent("App", "discuss", start("Which bus?", "Hm?"));
    },
  });
  await openTopic(page, /Which bus/);
  await expect.poll(() => new Set(hub.reads).size, soon).toBe(13);
  await page.waitForTimeout(500);
  hub.reads.length = 0;
  const [, there = ""] = ids;
  hub.agent("Nav", "discuss", start("Which map?", "Hm?"), there);
  await expect(topicRow(page, /Which map/)).toHaveCount(0);
  await expect(newer(page)).toBeVisible(soon);
  // The one that is open is read too, for who has read what in it.
  expect(new Set(hub.reads)).toEqual(new Set([hub.id, there]));
  expect(hub.reads.length).toBeLessThanOrEqual(4);
  hub.close();
});

test("a search opens a topic at what it found, also in the last message (PH-12)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", long(1)));
  for (let n = 2; n <= 6; n++) hub.agent("Nav", "discuss", says(discussion, long(n)));
  hub.agent("Nav", "discuss", says(discussion, "The word is zebra"));
  await goTo(page, "Messages");
  await expect(topics(page)).toHaveCount(1);
  await view(page).getByRole("searchbox").fill("zebra");
  await expect(topicRow(page, /Which bus/)).toContainText("Nav: The word is zebra");
  await topicRow(page, /Which bus/).click();
  await expect(said(page, 7)).toHaveAttribute("data-target", "true");
  await expect(said(page, 7).locator(".talk-text")).toBeInViewport({ ratio: 1 });
  hub.close();
});

test("the topic that was open is in the list when the owner comes back (W21)", async ({ page }) => {
  const hub = await openHub(page, {
    before: (hub) => {
      for (let n = 1; n <= 70; n++) hub.agent("App", "discuss", start(`Topic ${n}`, "Hm?"));
    },
  });
  await goTo(page, "Messages");
  await view(page).getByRole("button", { name: "Show 10 more" }).click();
  await topics(page).nth(66).getByRole("button").click();
  const title = await heading(page).innerText();
  const current = view(page).locator(".ip-row[aria-current]");
  await goTo(page, "Agents");
  await goTo(page, "Messages");
  await expect(heading(page)).toHaveText(title);
  await expect(current).toContainText(title);
  await expect(current).toBeInViewport();
  // One that was unread when it was chosen has been read since.
  await view(page).getByRole("combobox", { name: "Show" }).selectOption("Unread");
  await topicRow(page, /Topic 1 /).click();
  await expect(topicRow(page, /Topic 1 /)).not.toContainText("1 new.", soon);
  await goTo(page, "Agents");
  await goTo(page, "Messages");
  await expect(current).toContainText("Topic 1 ");
  hub.close();
});

test("a person or an agent with the owner's name isn't taken for them (W24)", async ({ page }) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start("Which bus?", "Hm?", { to: { kind: "Human", name: "You" } }));
  hub.agent("Hub", "discuss", start("Which map?", "Hm?"));
  await openTopic(page, /Which bus/);
  await expect(topic(page).locator("header")).toContainText("Waiting for You (person) to answer");
  await expect(topicRow(page, /Which bus/)).not.toContainText("Waiting for your answer");
  await expect(entry(page, "Inbox")).toHaveAccessibleName("Inbox");
  await expect(topicRow(page, /Which map/)).toContainText("Hub (agent): Hm?");
  hub.close();
});

test("a number in a message leads to that message (PH-12)", async ({ page }) => {
  const hub = await openHub(page);
  hub.issue("Draw the needle");
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", long(1)));
  for (let n = 2; n <= 28; n++) hub.agent("Nav", "discuss", says(discussion, `Reason ${n}`));
  const text = "See #28 for RA-1, not #99 or a#2 or #2-3";
  hub.agent("App", "discuss", says(discussion, text));
  await openTopic(page, /Which bus/);
  const last = said(page, 29);
  await expect(last.locator(".talk-text")).toHaveText(text);
  await expect(last.locator(".talk-text").getByRole("button")).toHaveText(["#28", /RA-1/]);
  // Each has its number where one looks for it, and nowhere else.
  await expect(last.locator("time")).toHaveAttribute("title", /^Message 29, /);
  await last.hover();
  await last.getByRole("button", { name: "More for this message" }).click();
  await expect(last.locator(".popup")).toContainText("Message 29, ");
  await page.keyboard.press("Escape");
  await last.getByRole("button", { name: "#28" }).press("Enter");
  await expect(said(page, 28)).toBeFocused();
  await expect(said(page, 28)).toBeInViewport();
  hub.close();
});

test("a reply to the owner stands out from what agents say to each other (PH-15)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const id = crypto.randomUUID();
  const asked = { ...start("Which plug?", "Is it wired?"), requestId: id, discussion: null };
  hub.discuss({ type: "write", command: { projectId: hub.id, ...asked } });
  const { discussion } = hub.agent("App", "discuss", start("Which map?", "Hm?"));
  hub.agent("Nav", "discuss", says(discussion, "Paper"));
  hub.agent("App", "discuss", says(id, "It is wired"));
  await goTo(page, "Messages");
  await showWhose(page, "All topics");
  await topicRow(page, /Which map/).click();
  // The quote says it, and nothing says it again.
  await expect(topicRow(page, /Which plug/)).toContainText("App to you: It is wired");
  await expect(topicRow(page, /Which plug/)).toContainText("1 new for you.");
  await expect(topicRow(page, /Which map/)).not.toContainText("to you");
  // Nothing waits for them: it isn't in the Inbox, nor in the color of what is.
  await expect(topicRow(page, /Which plug/).locator("[data-tone=wait]")).toHaveCount(0);
  await expect(entry(page, "Inbox")).toHaveAccessibleName("Inbox");
  await topicRow(page, /Which plug/).click();
  await expect(topicRow(page, /Which plug/)).not.toContainText("to you", soon);
  hub.close();
});

test("the answer of a closed topic is at its top, with where it came from (PH-12)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const issues = ["Draw the bus", "Order cable", "Test the bus", "Label it", "Write it down"].map(
    (title) => hub.issue(title),
  );
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "Hm?"));
  const from = hub.agent("Nav", "discuss", says(discussion, "CAN has the reach")).message.id;
  const act = (action: object) => hub.agent("App", "discuss", { discussion, action });
  for (const item of issues) act({ type: "link", item });
  const { revision = 0 } = (
    hub.agent("App", "discussions", { id: discussion }) as never as {
      discussion: { revision: number };
    }
  ).discussion;
  act({
    type: "resolve",
    text: "CAN it is",
    rationale: "It reaches",
    answer: from,
    seen: revision,
  });
  for (let n = 3; n <= 20; n++) hub.agent("Nav", "discuss", says(discussion, long(n)));
  await openTopic(page, /Which bus/);
  const block = answer(page);
  await expect(block).toContainText("CAN it is");
  await expect(block).toContainText("Why: It reaches");
  await expect(block).toContainText("Closed by App");
  await expect(block).toContainText("Issues: RA-1");
  await expect(block.locator(".talk-issues")).toHaveText(
    "Issues: RA-1 Draw the bus, RA-2 Order cable, RA-3 Test the bus and 2 more",
  );
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await expect(block.getByText("CAN it is")).toBeInViewport();
    expect((await flow(page).boundingBox())?.height).toBeGreaterThan(height / 6);
    expect(await tooWide(page)).toBe(0);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await block.getByRole("button", { name: "2 more" }).click();
  await expect(block.getByRole("button", { name: /RA-5/ })).toBeVisible();
  await block.getByRole("button", { name: /Taken from Nav's message/ }).click();
  await expect(said(page, 2)).toBeFocused();
  await block.getByRole("button", { name: /RA-2/ }).click();
  await expect(issue(page)).toBeVisible();
  await page.keyboard.press("Escape");

  // An agent who reopens it moves nothing. What it says is true again at once.
  await said(page, 2).evaluate((el) => el.scrollIntoView({ block: "start" }));
  const at = await y(page, 2);
  const { resolution } = (
    hub.agent("App", "discussions", { id: discussion }) as never as {
      discussion: { resolution: { id: string } };
    }
  ).discussion;
  hub.agent("App", "discuss", {
    discussion,
    action: { type: "reopen", resolution: resolution.id, reason: "Too slow" },
  });
  const ended = topic(page).locator(".talk-stands");
  await expect(ended).toContainText("The answer until this was reopened", soon);
  await expect(topic(page).locator("header")).not.toContainText("Closed");
  expect(Math.abs((await y(page, 2)) - at)).toBeLessThan(2);
  hub.close();
});

test("the keyboard reaches the answer, and a long one leaves room for the rest (W21)", async ({
  page,
}) => {
  const hub = await openHub(page, { size: { width: 360, height: 740 } });
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "Hm?"));
  hub.agent("App", "discuss", {
    discussion,
    action: { type: "resolve", text: long(1), rationale: long(2), seen: 1 },
  });
  await goTo(page, "Messages");
  await topicRow(page, /Which bus/).click();
  await expect(answer(page)).toBeVisible();
  expect((await answer(page).boundingBox())?.height).toBeLessThanOrEqual(740 * 0.26 + 1);
  await expect(replyText(page)).toBeInViewport({ ratio: 1 });
  expect((await flow(page).boundingBox())?.height).toBeGreaterThan(100);
  await pick(page, "Reopen…");
  await expect(topic(page).getByLabel("What's still open?")).toBeFocused();
  // The form has the room while it is open.
  await expect(answer(page)).toBeHidden();
  await topic(page).getByRole("button", { name: "Cancel" }).click();
  await expect(answer(page)).toBeVisible();
  hub.close();
});

/** A topic of the owner's in which they and Nav take turns. */
function turns(hub: Hub, n: number) {
  const { discussion } = hub.agent("Nav", "discuss", start("Which bus?", "CAN or ARINC?", toOwner));
  for (let i = 0; i < n; i++) {
    hub.agent("Nav", "discuss", says(discussion, `Answer ${i}. I measured it twice.`));
    hub.discuss({
      type: "write",
      command: {
        ...{ requestId: crypto.randomUUID(), projectId: hub.id, discussion },
        action: { type: "reply", to: null, body: `And pin ${i}?` },
      },
    });
  }
  return discussion;
}

test("at the end of a topic an answer comes into sight, and the owner's place stays otherwise (B148)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const discussion = turns(hub, 12);
  await openTopic(page, /Which bus/);
  await through(page);
  await expect(said(page, 25)).toBeInViewport({ ratio: 1 });
  hub.agent("Nav", "discuss", says(discussion, "It's a DB9.\nIt has nine pins."));
  await expect(said(page, 26)).toBeInViewport({ ratio: 1, ...soon });
  await expect(topicRow(page, /Which bus/)).not.toContainText("new for you", soon);
  // What they answer stays in sight above eight lines of an answer.
  await replyText(page).click();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.type(`Line ${i}`);
    await page.keyboard.press("Shift+Enter");
  }
  await expect(said(page, 26)).toBeInViewport({ ratio: 1 });
  // One that is longer than the screen shows from its first line.
  await replyText(page).fill("");
  hub.agent("Nav", "discuss", says(discussion, long(1)));
  await expect(said(page, 27)).toBeInViewport(soon);
  const room = (await flow(page).boundingBox())?.y ?? 0;
  expect(await y(page, 27)).toBeGreaterThanOrEqual(room);
  // Further up nothing moves.
  await flow(page).evaluate((el) => el.scrollTo(0, 200));
  const place = await y(page, 10);
  hub.agent("Nav", "discuss", says(discussion, "And one more"));
  await expect(hint(page, "below")).toBeVisible(soon);
  expect(await y(page, 10)).toBe(place);
  hub.close();
});

test("the menu of a message is in sight in a low window, and a long answer leaves room to read (B148)", async ({
  page,
}) => {
  const hub = await openHub(page, { size: { width: 1280, height: 500 } });
  const discussion = turns(hub, 6);
  await openTopic(page, /Which bus/);
  for (const n of [4, 9, 13]) {
    await said(page, n).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await said(page, n).hover();
    await said(page, n).getByRole("button", { name: "More for this message" }).click();
    const copy = said(page, n).getByRole("button", { name: "Copy a link to this message" });
    await expect(copy).toBeInViewport({ ratio: 1 });
    const [box, at] = [await flow(page).boundingBox(), await copy.boundingBox()];
    if (!box || !at) throw Error("nothing there");
    expect(at.y).toBeGreaterThanOrEqual(box.y);
    expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height);
    await page.keyboard.press("Escape");
  }
  const closes = { type: "resolve", text: long(1), rationale: long(2), seen: 13 };
  const command = { requestId: crypto.randomUUID(), projectId: hub.id, discussion, action: closes };
  expect(hub.discuss({ type: "write", command }).ok).toBe(true);
  await expect(answer(page)).toBeVisible(soon);
  expect((await flow(page).boundingBox())?.height).toBeGreaterThan(70);
  hub.close();
});
