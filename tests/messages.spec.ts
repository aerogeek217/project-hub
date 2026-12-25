import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { bar, pane, row, title, waits } from "./fixtures/inbox";
import {
  note,
  openTopic,
  people,
  pick,
  pickFor,
  reply,
  replyText,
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
import { choose, entry, goTo, needYou, openProject, projectLink, view } from "./fixtures/nav";

/* Messages (B135, W21): the topics of all projects and one of them, with a synthetic catalog. */
const soon = { timeout: 15_000 };
const toOwner = { to: { kind: "Owner" } };
const count = (page: Page) => view(page).locator(".talk-count").getByRole("status");
const newer = (page: Page) => view(page).getByRole("button", { name: "Show new changes" });
const below = (page: Page) => topic(page).getByRole("button", { name: /new below/ });
const flow = (page: Page) => topic(page).locator(".ip-scroll");
const heading = (page: Page) => topic(page).getByRole("heading", { level: 2 });
const top = (page: Page) => flow(page).evaluate((el) => el.scrollTop);
/** So long that no screen here has room for two. */
const long = (n: number) => Array.from({ length: 30 }, (_, i) => `Line ${i} of ${n}.`).join("\n");
/** Whether agents wrote something to each other that the owner hasn't read, as the menu has it. */
const unread = (page: Page, some: boolean) =>
  expect(entry(page, "Messages")).toHaveAccessibleName(
    some ? "Messages, agents wrote to each other" : "Messages",
    soon,
  );
/** And how many there are in a topic, as its row has it. */
const unreadIn = (page: Page, says: RegExp, n: number) =>
  expect(topicRow(page, says)).toContainText(`${n} new between agents.`, soon);
type Hub = Awaited<ReturnType<typeof openHub>>;
/** A topic between agents with so many long messages. */
function talk(hub: Hub, subject: string, messages: number) {
  const { discussion } = hub.agent("App", "discuss", start(subject, long(1)));
  for (let n = 2; n <= messages; n++) hub.agent("Nav", "discuss", says(discussion, long(n)));
  return discussion;
}

test("the topics of all projects are listed, the last written first, and one is open beside them (W21)", async ({
  page,
}) => {
  let air = "";
  const hub = await openHub(page, {
    before: (hub) => {
      air = hub.add("Air data", "AD");
      hub.told.push({ by: "App", session: "s1", model: "Opus 5.6", at: Date.now() });
      hub.agent("App", "discuss", start("Which bus?", "CAN or ARINC?"));
    },
  });
  await unread(page, true);
  await page.waitForTimeout(20);
  hub.agent("Nav", "discuss", start("Which map?", "Paper or none?", toOwner), air);
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  await goTo(page, "Messages");
  // First only those the owner has a part in.
  await expect(topics(page)).toHaveText([/Which map/], soon);
  await showWhose(page, "All topics");
  // The first is open beside them, so it is read.
  await expect(topics(page)).toHaveText(
    [
      /^Which map\?.*Nav: Paper or none\?.*Air data.*Waiting for your answer/,
      /1 new between agents\. .*Which bus\?.*App: CAN or ARINC\?.*Radio/,
    ],
    soon,
  );
  await expect(count(page)).toHaveText("2 topics");
  await topicRow(page, /Which map/).click();
  await expect(topicRow(page, /Which map/)).toHaveAttribute("aria-current", "true");
  await expect(heading(page)).toHaveText("Which map?");
  await expect(topicRow(page, /Which map/)).not.toContainText("1 new");
  await topicRow(page, /Which bus/).click();
  await expect(heading(page)).toHaveText("Which bus?");
  await expect(topic(page).locator("header")).toContainText("Radio. Nobody has answered yet");
  await expect(people(page)).toHaveText("App");
  await expect(said(page, 1)).toContainText("App Opus 5.6");
  await expect(said(page, 1).locator("time")).toHaveText(/^\d+:\d\d [AP]M$/);
  await expect(note(page)).toContainText("Every agent in Radio can read this.");
  await unread(page, false);

  // Other projects are left out in words, and what waits for the owner there is named.
  await choose(page, "Radio");
  await expect(topics(page)).toHaveText([/Which bus\?/]);
  await expect(view(page).locator(".left-out")).toContainText(
    "1 more in another project, which is waiting for you",
  );
  await view(page).getByRole("button", { name: "Show all projects" }).click();
  await expect(topics(page)).toHaveCount(2);
  hub.close();
});

for (const inList of [false, true])
  test(`what was only just written to the owner is what Messages opens with, ${inList ? "unless they are in the list by then" : "also before Hub has read it"} (B148, W21)`, async ({
    page,
  }) => {
    const hub = await openHub(page, {
      before: (hub) => void hub.agent("App", "discuss", start("Which bus?", "CAN or ARINC?")),
    });
    await unread(page, true);
    const read = hub.hold("read");
    hub.agent("Nav", "discuss", start("Which map?", "Paper or none?", toOwner));
    await goTo(page, "Messages");
    // What it knows shows, and nothing opens by itself.
    await expect(topics(page)).toHaveText([/Which bus/]);
    await expect(heading(page)).toHaveCount(0);
    if (inList) await topics(page).first().hover();
    read();
    const whose = view(page).getByRole("group", { name: "Which topics" });
    await expect(
      whose.getByRole("button", { name: inList ? "All topics" : "For you" }),
    ).toHaveAttribute("aria-pressed", "true", soon);
    if (inList) await expect(newer(page)).toBeVisible();
    else await expect(topics(page)).toHaveText([/Which map/]);
    await expect(heading(page)).toHaveText(inList ? "Which bus?" : "Which map?");
    hub.close();
  });

test("a decision for the owner is in the Inbox and in Messages, and an answer in one shows in the other (PH-15)", async ({
  page,
}) => {
  const hub = await openHub(page);
  await expect(waits(page)).toHaveText("Empty");
  const decision = start("Which bus?", "CAN or ARINC?", { ...toOwner, kind: "decision" });
  const { discussion } = hub.agent("App", "discuss", decision);
  hub.agent("App", "discuss", start("Not yours", "Hm?", { to: { kind: "Agent", name: "Nav" } }));
  await expect(row(page, "Which bus?")).toHaveAttribute("data-word", "Message", soon);
  await expect(title(page)).toHaveText("Which bus?");
  await bar(page).getByRole("button", { name: /^Open/ }).click();

  await expect(said(page, 1)).toBeFocused();
  const waiting = topicRow(page, /Which bus/);
  await expect(waiting).toContainText("Waiting for your answer");
  // What was read in the Inbox is no longer new.
  await expect(waiting).not.toContainText("new for you");
  await showWhose(page, "All topics");
  await expect(topicRow(page, /Not yours/)).toContainText("1 new between agents.");
  await expect(topicRow(page, /Not yours/)).not.toContainText("Waiting");
  await view(page).getByRole("combobox", { name: "Show" }).selectOption("Waiting for you");
  await expect(topics(page)).toHaveCount(1);
  await expect(count(page)).toHaveText("1 of 2 topics");

  // It is the owner's to decide, unless they say that they only ask back.
  await expect(reply(page).getByLabel("This is my decision")).toBeChecked();
  await send(page, "CAN");
  await expect(said(page, 2)).toContainText("Meant as the decision");
  await expect(topic(page).locator("header")).toContainText("Answered, but not decided yet");
  await view(page).getByRole("button", { name: "Back", exact: true }).click();
  await expect(waits(page)).toHaveText("Empty");
  const feed = hub.agent("App", "feed", { mine: true }) as unknown as {
    discussions: { discussion: string }[];
  };
  expect(feed.discussions).toMatchObject([{ discussion }]);

  // And the other way round.
  hub.agent("App", "discuss", start("Which map?", "Paper?", toOwner));
  await expect(title(page)).toHaveText("Which map?", soon);
  await pane(page).getByRole("textbox").fill("Paper");
  await bar(page).getByRole("button", { name: "Answer", exact: true }).click();
  await expect(waits(page)).toHaveText("Empty");
  await openTopic(page, /Which map/);
  await expect(topicRow(page, /Which map/)).not.toContainText("Waiting for your answer");
  await expect(said(page, 2)).toContainText("Paper");
  hub.close();
});

test("what the owner got to is read, and a new message moves nothing (W21)", async ({ page }) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      id = talk(hub, "Which bus?", 5);
    },
  });
  await unread(page, true);
  await openTopic(page, /Which bus/);
  // Not even the first fits, so it isn't read to its end yet.
  await expect(below(page)).toHaveText("4 new below");
  await page.waitForTimeout(1_500);
  await unreadIn(page, /Which bus/, 5);
  await flow(page).hover();
  await page.mouse.wheel(0, 700);
  await unreadIn(page, /Which bus/, 4);
  await expect(below(page)).toHaveText("3 new below");
  const place = await top(page);
  const foot = await reply(page).boundingBox();
  hub.agent("App", "discuss", says(id, "One more"));
  await expect(below(page)).toHaveText("4 new below", soon);
  expect(await top(page)).toBe(place);
  expect(await reply(page).boundingBox()).toEqual(foot);

  // To the first of them, and on to the end, which reads what is between agents before it.
  await below(page).click();
  await expect(said(page, 3)).toBeFocused();
  await expect(said(page, 3)).toBeInViewport();
  await flow(page).evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(below(page)).toBeHidden();
  await expect(topicRow(page, /Which bus/)).not.toContainText("new between agents", soon);

  // It opens at the first that came since.
  await goTo(page, "Agents");
  for (const n of [7, 8, 9]) hub.agent("Nav", "discuss", says(id, long(n)));
  await goTo(page, "Messages");
  await expect(heading(page)).toHaveText("Which bus?");
  await expect(below(page)).toHaveText("2 new below", soon);
  await expect(said(page, 7)).toBeInViewport();
  // A reply goes under what is there. What is new before it stays in sight first.
  await send(page, "Got it");
  await expect(said(page, 8)).toBeInViewport();
  await expect(said(page, 10)).toContainText("Got it");
  hub.close();
});

test("a topic with nothing new opens at its end, and a link to a message opens there (PH-12)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const id = talk(hub, "Which bus?", 4);
  hub.discuss({ type: "seen", projectId: hub.id, discussion: id, revision: 4 });
  await openTopic(page, /Which bus/);
  await expect(said(page, 4)).toBeInViewport();
  await expect(said(page, 1)).not.toBeInViewport();
  await flow(page).evaluate((el) => el.scrollTo(0, 0));
  await pickFor(page, 1, "Copy a link to this message");
  await expect(note(page)).toContainText("Link copied.");
  const first = await said(page, 1).getAttribute("data-entry");
  const second = await said(page, 2).getAttribute("data-entry");
  hub.agent(
    "Nav",
    "discuss",
    start("Units settled", `See hub:discussion/${id}/${second} and https://example.invalid`),
  );
  await expect(newer(page)).toBeVisible(soon);
  await newer(page).click();
  await topicRow(page, /Units settled/).click();
  await expect(topic(page).getByRole("link")).toHaveCount(0);
  await said(page, 1).getByRole("button", { name: "Message from Nav in “Which bus?”" }).click();
  await expect(said(page, 2)).toBeFocused();
  await expect(said(page, 2)).toBeInViewport();
  await view(page).getByRole("button", { name: "Back", exact: true }).click();
  await expect(heading(page)).toHaveText("Units settled");
  await expect(said(page, 1).getByRole("button", { name: /Which bus/ })).toBeFocused();
  // The search takes a link as well.
  await view(page)
    .getByRole("searchbox", { name: "Search messages" })
    .fill(`hub:discussion/${id}/${first}`);
  await topicRow(page, /Which bus/).click();
  await expect(said(page, 1)).toBeInViewport();
  await expect(said(page, 1)).toHaveAttribute("data-target", "true");
  hub.close();
});

test("search and the two choices find a topic, and Back brings them back as they were (PH-12)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "CAN or ARINC?"));
  hub.agent("Systems", "discuss", says(discussion, "Ours, in knots."));
  hub.agent("App", "discuss", says(discussion, "Thanks"));
  hub.agent("Nav", "discuss", start("Units settled", "Knots.", { kind: "update" }));
  await goTo(page, "Messages");
  const search = view(page).getByRole("searchbox", { name: "Search messages" });
  const agent = view(page).getByRole("combobox", { name: "Agent" });
  await search.fill("ours KNOTS");
  // The row says where it was found, and opens there.
  await expect(topics(page)).toHaveText([/Which bus\?.*Systems: Ours, in knots\./]);
  await topicRow(page, /Which bus/).click();
  await expect(said(page, 2)).toHaveAttribute("data-target", "true");
  await search.fill("nothing like it");
  await expect(view(page)).toContainText("No topics match.");
  await expect(heading(page)).toHaveText("Which bus?");
  await view(page).getByRole("button", { name: "Show all topics" }).click();
  await expect(search).toBeFocused();
  await expect(topics(page)).toHaveCount(2);
  await expect(agent.locator("option")).toHaveText(["Every agent", "App", "Nav", "Systems"]);
  await agent.selectOption("Nav");
  await expect(topics(page)).toHaveText([/Units settled/]);
  await topicRow(page, /Units settled/).click();
  await goTo(page, "Agents");
  await goTo(page, "Messages");
  await expect(agent).toHaveValue("Nav");
  await expect(topics(page)).toHaveCount(1);
  await expect(heading(page)).toHaveText("Units settled");
  await agent.selectOption("Every agent");
  await view(page).getByRole("combobox", { name: "Show" }).selectOption("Closed");
  await expect(topics(page)).toHaveCount(0);
  hub.close();
});

test("the list stays as it is while the owner is in it (W21)", async ({ page }) => {
  const hub = await openHub(page);
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "CAN or ARINC?"));
  await page.waitForTimeout(20);
  hub.agent("Nav", "discuss", start("Which map?", "Paper?"));
  await goTo(page, "Messages");
  await topicRow(page, /Which map/).click();
  await expect(newer(page)).toBeHidden();
  const line = await topicRow(page, /Which bus/).boundingBox();
  hub.agent("Systems", "discuss", says(discussion, "CAN, please"));
  // What a row says is always true. Where it stands changes once the owner wants it to.
  await expect(topicRow(page, /Which bus/)).toContainText("Systems: CAN, please", soon);
  await expect(newer(page)).toBeVisible();
  expect(await topicRow(page, /Which bus/).boundingBox()).toEqual(line);
  await expect(heading(page)).toHaveText("Which map?");
  await newer(page).click();
  await expect(topics(page)).toHaveText([/Which bus/, /Which map/]);
  await expect(newer(page)).toBeHidden();
  await expect(heading(page)).toHaveText("Which map?");
  await expect(heading(page)).toBeFocused();
  // What the owner writes themselves shows at once.
  await send(page, "Paper, please");
  await expect(topics(page)).toHaveText([/Which map.*You: Paper, please/, /Which bus/]);
  hub.close();
});

test("the keyboard goes through the list, into a topic and back (W21)", async ({ page }) => {
  const hub = await openHub(page, { size: { width: 1024, height: 768 } });
  for (const subject of ["Topic three", "Topic two", "Topic one"]) {
    hub.agent("App", "discuss", start(subject, "Hm?"));
    await page.waitForTimeout(5);
  }
  await goTo(page, "Messages");
  await expect(topics(page)).toHaveCount(3);
  await topicRow(page, /Topic one/).focus();
  await page.keyboard.press("j");
  await expect(heading(page)).toHaveText("Topic two");
  await expect(topicRow(page, /Topic two/)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("k");
  await expect(heading(page)).toHaveText("Topic two");
  await page.keyboard.press("Enter");
  await expect(heading(page)).toBeFocused();
  await page.keyboard.press("j");
  await expect(heading(page)).toHaveText("Topic three");
  await expect(heading(page)).toBeFocused();
  // In the reply they are letters.
  await replyText(page).focus();
  await page.keyboard.type("jk");
  await expect(replyText(page)).toHaveValue("jk");
  await expect(heading(page)).toHaveText("Topic three");
  // Escape closes the menu, and nothing else.
  await topic(page).getByRole("button", { name: "More for this topic" }).press("Enter");
  await expect(topic(page).getByRole("button", { name: "Link an issue…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(topic(page).getByRole("button", { name: "Link an issue…" })).toBeHidden();
  await expect(topic(page).getByRole("button", { name: "More for this topic" })).toBeFocused();
  expect(await tooWide(page)).toBeLessThanOrEqual(0);
  hub.close();
});

test("on a phone a topic opens in the place of the list (W21)", async ({ page }) => {
  const hub = await openHub(page, { size: { width: 360, height: 740 } });
  hub.add("A project whose name goes on for longer than any phone is wide", "LO");
  const wide = "Which-of-the-many-buses-that-have-no-space-in-their-names-do-we-take?";
  const { discussion } = hub.agent("App", "discuss", start(wide, long(1)));
  hub.agent("Nav", "discuss", start("Which map?", "Paper?"));
  await goTo(page, "Messages");
  await expect(topics(page)).toHaveCount(2);
  await expect(topic(page)).toHaveCount(0);
  expect(await tooWide(page)).toBeLessThanOrEqual(0);
  await topicRow(page, /Which-of/).click();
  await expect(topics(page)).toHaveCount(0);
  await expect(heading(page)).toBeFocused();
  expect(await tooWide(page)).toBeLessThanOrEqual(0);
  // The reply is in reach, however long the topic is.
  await expect(reply(page).getByRole("button", { name: "Reply" })).toBeInViewport({ ratio: 1 });
  hub.agent("Systems", "discuss", says(discussion, "CAN"));
  await expect(below(page)).toHaveText("1 new below", soon);
  for (const name of ["Close with an answer…", "Share with another project…"]) {
    await pick(page, name);
    expect(await tooWide(page)).toBeLessThanOrEqual(0);
    await topic(page).getByRole("button", { name: "Cancel" }).click();
  }
  await page.keyboard.press("Escape");
  await expect(topicRow(page, /Which-of/)).toBeFocused();
  await view(page).getByRole("button", { name: "New topic" }).click();
  await expect(topics(page)).toHaveCount(0);
  expect(await tooWide(page)).toBeLessThanOrEqual(0);
  await view(page).getByRole("button", { name: "Back to the list" }).click();
  await expect(topics(page)).toHaveCount(2);
  hub.close();
});

test("how far a message got shows where it matters, and a muted topic is quiet (PH-15)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const news = start("Bus moved", "@Systems, @Nav", { kind: "update" });
  const { discussion } = hub.agent("App", "discuss", news);
  // Only so that Hub knows the name.
  hub.agent("Nav", "discuss", start("Hi", "Hello", { kind: "update" }));
  await openTopic(page, /Bus moved/);
  // Between agents it is there for whoever asks.
  await expect(said(page, 1)).not.toContainText("connected", { useInnerText: true });
  await said(page, 1).getByRole("button", { name: "More for this message" }).click();
  await expect(said(page, 1)).toContainText("Nav isn't connected", { useInnerText: true });
  await page.keyboard.press("Escape");
  await send(page, "@Nav, which one?");
  await expect(said(page, 2)).toContainText("App and Nav aren't connected.", {
    useInnerText: true,
  });

  await pick(page, "Mute this topic");
  await expect(note(page)).toContainText("Muted. Hub still tells you when someone asks you");
  await topicRow(page, /Hi/).click();
  await unread(page, false);
  hub.agent("Systems", "discuss", says(discussion, "One more"));
  await expect(topicRow(page, /Bus moved/)).toContainText("Systems: One more", soon);
  await expect(topicRow(page, /Bus moved/)).not.toContainText("new between");
  await unread(page, false);
  await topicRow(page, /Bus moved/).click();
  await pick(page, "Stop muting this topic");
  await expect(note(page)).toContainText("No longer muted.");
  hub.close();
});

test("what an agent answered the owner waits until they have seen it (PH-15)", async ({ page }) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start("Other", "Hm?"));
  const id = crypto.randomUUID();
  const mine = { requestId: id, projectId: hub.id, discussion: null };
  hub.discuss({ type: "write", command: { ...mine, ...start("Which bus?", "Is it wired?") } });
  await goTo(page, "Messages");
  await showWhose(page, "All topics");
  await topicRow(page, /Other/).click();
  await expect(topicRow(page, /Which bus/)).toContainText("You: Is it wired?");
  hub.agent("App", "discuss", says(id, "It is", { answer: true }));
  await expect(topicRow(page, /Which bus/)).toContainText("Answered you", soon);
  await topicRow(page, /Which bus/).click();
  await reply(page).getByRole("button", { name: "Mark as seen" }).click();
  await expect(topicRow(page, /Which bus/)).not.toContainText("Answered you");
  await expect(reply(page).getByRole("button", { name: "Mark as seen" })).toHaveCount(0);
  hub.close();
});

test("a project leads to its topics, and an empty Hub says what comes here (W21)", async ({
  page,
}) => {
  const hub = await openHub(page);
  await goTo(page, "Messages");
  await expect(view(page)).toContainText("No messages yet");
  await expect(view(page)).toContainText("You can start a topic yourself, too.");
  await expect(count(page)).toHaveText("0 topics");
  hub.add("Air data", "AD");
  hub.agent("App", "discuss", start("Which bus?", "Hm?"));
  await expect(heading(page)).toHaveText("Which bus?", soon);
  await openProject(page, "Air data");
  await projectLink(page, "Messages");
  await expect(entry(page, "Projects")).toHaveAttribute("aria-current", "true");
  await expect(view(page).getByRole("navigation", { name: "Breadcrumb" })).toContainText(
    "Air data",
  );
  await expect(view(page)).toContainText("Nobody has written anything in this project yet.");
  await expect(view(page).locator(".left-out")).toContainText("1 more in another project");
  // The menu has the topics of every project that is chosen, and none is there either.
  await goTo(page, "Inbox");
  await choose(page, "Air data");
  await goTo(page, "Messages");
  await expect(entry(page, "Messages")).toHaveAttribute("aria-current", "page");
  await expect(view(page)).toContainText(
    "Nobody has written anything in the projects you've chosen.",
  );
  hub.close();
});

test("messages that can't be read aren't said to be missing (W21)", async ({ page }) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.agent("App", "discuss", start("Which bus?", "Hm?"));
      hub.down = true;
    },
  });
  await goTo(page, "Messages");
  await expect(heading(page)).toHaveText("Hub couldn't read your messages");
  await expect(topic(page).getByRole("alert")).toContainText("Nothing is lost.");
  await expect(view(page)).not.toContainText("No messages yet");
  await expect(count(page)).toHaveText("");
  // By the keyboard, as the page also tries again by itself and may take the button away first.
  await topic(page).getByRole("button", { name: "Try again" }).focus();
  hub.down = false;
  await page.keyboard.press("Enter");
  await expect(heading(page)).toHaveText("Which bus?");
  await expect(count(page)).toHaveText("1 topic");
  hub.close();
});

test("a long list comes in parts (B135)", async ({ page }) => {
  const hub = await openHub(page, {
    before: (hub) => {
      for (let n = 1; n <= 70; n++) hub.agent("App", "discuss", start(`Topic ${n}`, "Hm?"));
    },
  });
  await goTo(page, "Messages");
  await expect(topics(page)).toHaveCount(60);
  await expect(count(page)).toHaveText("70 topics");
  await view(page).getByRole("button", { name: "Show 10 more" }).click();
  await expect(topics(page)).toHaveCount(70);
  await expect(topics(page).nth(60).getByRole("button")).toBeFocused();
  hub.close();
});
