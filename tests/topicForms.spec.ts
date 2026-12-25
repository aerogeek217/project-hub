import { expect, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import {
  answer,
  note,
  openTopic,
  pick,
  pickFor,
  reply,
  replyText,
  said,
  says,
  send,
  start,
  topic,
  topicRow,
  topics,
} from "./fixtures/messages";
import { fold, goTo, issue, issuesView, view } from "./fixtures/nav";

/* What the owner does in a topic (PH-12 to PH-15, B135), all of it made up. */
const soon = { timeout: 15_000 };
const question = "Which airspeed?";

test("a topic goes from open to answered to closed, and back (PH-12)", async ({ page }) => {
  const hub = await openHub(page);
  await goTo(page, "Messages");
  await view(page).getByRole("button", { name: "New topic" }).click();
  const form = view(page).getByRole("form", { name: "New topic" });
  await expect(view(page).getByRole("heading", { name: "New topic" })).toBeFocused();
  await expect(form).toContainText("Every agent with access to the project can read this");
  // Hub knows Systems, since it is connected. Somebody it doesn't know is named.
  await form.getByLabel("Who is it for?").selectOption("Another agent");
  await form.getByLabel("Agent's name").fill("Flight");
  await form.getByLabel("Who is it for?").selectOption("Systems");
  await expect(form.getByLabel("Agent's name")).toHaveCount(0);
  await form.getByLabel("Title").fill("Who owns the airspeed signal?");
  await form.getByLabel("Message").fill("Which units, and how often?");
  await form.getByRole("button", { name: "Start topic" }).click();
  const t = topic(page);
  await expect(t.getByRole("heading", { level: 2 })).toHaveText("Who owns the airspeed signal?");
  await expect(t).toContainText("Waiting for Systems to answer");
  await expect(said(page, 1)).toContainText("Systems hasn't seen this yet");

  const [id = ""] = await topics(page)
    .getByRole("button")
    .evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.nav));
  const { message } = hub.agent("Systems", "discuss", says(id, "Systems, in knots."));
  hub.agent("Flight", "discuss", {
    ...says(id, "<img src=x onerror=alert(1)> At 50 Hz?", { to: message.id }),
  });
  await expect(said(page, 3)).toContainText("Systems wrote: Systems, in knots.", soon);
  // An agent's text stays text.
  await expect(said(page, 3)).toContainText("<img src=x onerror=alert(1)>");
  await expect(t.locator("img")).toHaveCount(0);
  await expect(said(page, 1)).toContainText("Read by Systems");

  // Seen, answered and closed are three things.
  await pickFor(page, 2, "Mark as seen");
  await expect(note(page)).toContainText("Marked as seen.");
  await said(page, 2).getByRole("button", { name: "More for this message" }).click();
  await expect(said(page, 2)).toContainText("Read by you");
  await expect(said(page, 2).getByRole("button", { name: "Mark as seen" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(t).toContainText("Waiting for Systems to answer");
  await said(page, 3).getByRole("button", { name: "Reply to Flight" }).click();
  await expect(replyText(page)).toBeFocused();
  await expect(replyText(page)).toHaveAccessibleName("Your reply to Flight");
  await replyText(page).fill("Yes, 50 Hz.");
  await reply(page).getByLabel("This answers the question").check();
  await reply(page).getByRole("button", { name: "Answer", exact: true }).click();
  await expect(said(page, 4)).toContainText("Flight wrote: ");
  await expect(said(page, 4)).toContainText("Meant as the answer");
  await expect(replyText(page)).toHaveValue("");
  await expect(replyText(page)).toHaveAccessibleName("Your reply");
  await expect(t).toContainText("Answered, but still open");

  await pick(page, "Close with an answer…");
  const close = t.getByRole("form", { name: "Close this topic" });
  await expect(close.getByLabel("Which message is it from?")).toHaveValue(/./);
  await close.getByLabel("Answer", { exact: true }).fill("Systems, in knots at 50 Hz");
  await close.getByLabel("Why").fill("It already publishes it");
  await close.getByRole("button", { name: "Close topic" }).click();
  await expect(t.getByRole("heading", { level: 2 })).toBeFocused();
  await expect(t.locator("header")).toContainText("Closed");
  await expect(topicRow(page, /airspeed signal/)).toContainText("Closed");
  await expect(answer(page)).toContainText("Answer Closed by you");
  await expect(answer(page)).toContainText("Systems, in knots at 50 Hz");
  await expect(answer(page)).toContainText("Why: It already publishes it");
  await expect(answer(page)).toContainText("Taken from your message: “Yes, 50 Hz.”");
  await expect(t.locator(".talk-event").last()).toContainText(
    "You closed this topic with the answer at the top",
  );

  await pick(page, "Reopen…");
  const reopen = t.getByRole("form", { name: "Reopen this topic" });
  await reopen.getByLabel("What's still open?").fill("The rate is wrong");
  await reopen.getByRole("button", { name: "Reopen" }).click();
  await expect(t).toContainText("You reopened this topic");
  await expect(t).toContainText("The rate is wrong");
  await expect(t.locator("header")).not.toContainText("Closed");
  // What it was closed with stays there to read, in its place among the messages.
  await expect(answer(page)).toHaveCount(0);
  await expect(t.locator(".talk-outcome")).toContainText("Systems, in knots at 50 Hz");
  hub.close();
});

test("a topic isn't closed over a message that came while it was written (PH-12)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const { discussion } = hub.agent("App", "discuss", start(question, "Indicated or calibrated?"));
  await openTopic(page, question);
  const t = topic(page);
  await pick(page, "Close with an answer…");
  const form = t.getByRole("form", { name: "Close this topic" });
  await form.getByLabel("Answer", { exact: true }).fill("Indicated");
  await form.getByLabel("Why").fill("Nobody said otherwise");
  hub.agent("Systems", "discuss", says(discussion, "Calibrated, or the autopilot is off"));
  await expect(said(page, 2)).toContainText("Calibrated", soon);
  await expect(t).toContainText("Systems wrote more while you were writing.");
  await form.getByRole("button", { name: "Close topic" }).click();
  await expect(form.getByRole("alert")).toContainText("Read what's new, then send it again");
  await expect(form.getByLabel("Answer", { exact: true })).toHaveValue("Indicated");
  // What the owner marks as seen here is no news, and leaves the form as it is.
  await pickFor(page, 2, "Mark as seen");
  await expect(note(page)).toContainText("Marked as seen.");
  await form.getByLabel("Answer", { exact: true }).fill("Calibrated");
  await form.getByRole("button", { name: "Close topic" }).click();
  await expect(form).toHaveCount(0);
  await expect(answer(page)).toContainText("Calibrated");
  hub.close();
});

test("an issue is made once, another is linked, and both lead back to the topic (PH-12)", async ({
  page,
}) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start(question, "Indicated or calibrated?"));
  hub.issue("Draw the needle");
  await openTopic(page, question);
  const t = topic(page);
  await pick(page, "Make an issue from this…");
  const make = t.getByRole("form", { name: "Make an issue from this" });
  await expect(make.getByLabel("Title")).toHaveValue(question);
  await make.getByLabel("Title").fill("Publish airspeed");
  await make.getByRole("button", { name: "Make issue" }).dblclick();
  await expect(t).toContainText("You made an issue from this topic: RA-2 Publish airspeed");
  await expect(make).toHaveCount(0);
  const work = () => JSON.stringify(hub.list().projects[0]);
  expect(work().match(/"title":"Publish airspeed"/g)).toHaveLength(1);

  // One that exists is linked, and isn't changed by it.
  const before = work();
  await pick(page, "Link an issue…");
  const link = t.getByRole("form", { name: "Link an issue" });
  await expect(link.getByLabel("Issue").locator("option")).toHaveText([
    "Choose an issue",
    "RA-1 Draw the needle",
  ]);
  await link.getByLabel("Issue").selectOption({ index: 1 });
  await link.getByRole("button", { name: "Link", exact: true }).click();
  await expect(t).toContainText("You linked RA-1 Draw the needle");
  expect(work()).toBe(before);

  // The issue lies over the topic, and leads back to it, from any page.
  await t.getByRole("button", { name: /Publish airspeed/ }).click();
  await fold(page, "Messages");
  const about = issue(page).getByRole("list", { name: "Topics about this" });
  await expect(about).toContainText("This was made from it. Nobody has answered yet");
  await about.getByRole("button", { name: question }).click();
  await expect(issue(page)).toHaveCount(0);
  await goTo(page, "Issues");
  await issuesView(page, "List");
  await view(page).getByText("Publish airspeed").first().click();
  await fold(page, "Messages");
  await about.getByRole("button", { name: question }).click();
  await expect(issue(page)).toHaveCount(0);
  await expect(t.getByRole("heading", { level: 2 })).toHaveText(question);
  await view(page).getByRole("button", { name: "Back", exact: true }).click();
  await expect(about).toBeVisible();
  hub.close();
});

test("what couldn't be confirmed is sent again without a second copy (PH-12)", async ({ page }) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start(question, "Indicated or calibrated?"));
  await openTopic(page, question);
  const t = topic(page);
  hub.lose = true;
  await send(page, "In knots, please.");
  await expect(reply(page).getByRole("alert")).toContainText("it won't be there twice");
  await expect(replyText(page)).toHaveValue("In knots, please.");
  await reply(page).getByRole("button", { name: "Reply", exact: true }).click();
  await expect(replyText(page)).toHaveValue("");
  await expect(t.getByRole("listitem", { name: /^Message/ })).toHaveCount(2);

  await pick(page, "Make an issue from this…");
  const form = t.getByRole("form", { name: "Make an issue from this" });
  hub.lose = true;
  await form.getByRole("button", { name: "Make issue" }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  await form.getByRole("button", { name: "Make issue" }).click();
  await expect(form).toHaveCount(0);
  await expect(t.getByText("made an issue from this topic")).toHaveCount(1);
  hub.close();
});

test("an issue is made from a topic whatever agents save in that moment (B141)", async ({
  page,
}) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start(question, "Indicated or calibrated?"));
  await openTopic(page, question);
  const { discuss } = hub;
  let writes = 0;
  // Just before it arrives, an agent reports something in the same project.
  hub.discuss = (input) => {
    if ((input as { type: string }).type === "write" && ++writes === 1) hub.report("Hum at 50 Hz");
    return discuss(input);
  };
  await pick(page, "Make an issue from this…");
  const form = topic(page).getByRole("form", { name: "Make an issue from this" });
  await form.getByRole("button", { name: "Make issue" }).click();
  await expect(form).toHaveCount(0);
  await expect(topic(page).getByText("made an issue from this topic")).toHaveCount(1);
  expect(writes).toBe(2);
  hub.close();
});

test("what is typed is there again after a look elsewhere, until it is sent or cancelled (PH-12)", async ({
  page,
}) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start(question, "Indicated or calibrated?"));
  hub.agent("App", "discuss", start("Which altitude?", "Feet or meters?"));
  await openTopic(page, question);
  const t = topic(page);
  await replyText(page).fill("I think it is");
  await topicRow(page, "Which altitude?").click();
  await expect(replyText(page)).toHaveValue("");
  await topicRow(page, question).click();
  await expect(replyText(page)).toHaveValue("I think it is");
  await pick(page, "Close with an answer…");
  const close = t.getByRole("form", { name: "Close this topic" });
  await close.getByLabel("Why").fill("Half a reason");
  await view(page).getByRole("button", { name: "New topic" }).click();
  const fresh = view(page).getByRole("form", { name: "New topic" });
  await fresh.getByLabel("Title").fill("Which heading?");
  await fresh.getByLabel("Who is it for?").selectOption("Another agent");
  await fresh.getByLabel("Agent's name").fill("Flight");
  // Also after another page.
  await goTo(page, "Agents");
  await openTopic(page, question);
  await expect(close.getByLabel("Why")).toHaveValue("Half a reason");
  await close.getByRole("button", { name: "Cancel" }).click();
  // Cancel gives the focus back to what opened the form.
  await expect(t.getByRole("button", { name: "More for this topic" })).toBeFocused();
  await expect(replyText(page)).toHaveValue("I think it is");
  await pick(page, "Close with an answer…");
  await expect(close.getByLabel("Why")).toHaveValue("");
  await view(page).getByRole("button", { name: "New topic" }).click();
  await expect(fresh.getByLabel("Title")).toHaveValue("Which heading?");
  await expect(fresh.getByLabel("Agent's name")).toHaveValue("Flight");
  // Without a new one, the topic from before is back.
  await fresh.getByRole("button", { name: "Cancel" }).click();
  await expect(t.getByRole("heading", { level: 2 })).toHaveText(question);
  await view(page).getByRole("button", { name: "New topic" }).click();
  await expect(fresh.getByLabel("Title")).toHaveValue("");
  hub.close();
});

test("the owner shares a topic from a message on, and stops it again (PH-14)", async ({ page }) => {
  const hub = await openHub(page);
  const air = hub.add("Air data", "AD");
  hub.agent("App", "discuss", start(question, "Private: we have only two weeks"));
  await openTopic(page, question);
  const t = topic(page);
  await send(page, "Knots or meters?");
  await expect(said(page, 2)).toContainText("Knots or meters?");

  // Where it starts has to be chosen, and the form says what that gives.
  await pick(page, "Share with another project…");
  const form = t.getByRole("form", { name: "Share this topic" });
  await form.getByLabel("Project").selectOption("Air data");
  await form.getByRole("button", { name: "Share", exact: true }).click();
  await expect(form).toBeVisible();
  await form.getByLabel("What can they read?").selectOption("Everything so far");
  await expect(form).toContainText("They'll see the title, all 2 messages so far and everything");
  await form.getByLabel("What can they read?").selectOption({ index: 2 });
  await expect(form).toContainText("the last message and everything that's written from now on");
  await expect(form).toContainText("One earlier message stays private.");
  await form.getByRole("button", { name: "Share", exact: true }).click();
  await expect(t.locator("header")).toContainText("Radio, shared with Air data");
  await expect(note(page)).toContainText("Every agent in Radio and Air data can read this.");
  // The line stands where they start to read, so the owner sees what they have.
  await expect(t.locator(".talk-line + li")).toHaveAccessibleName("Message 2");
  await expect(t.locator(".talk-line")).toContainText("Air data can read this from here on");
  await expect(t).toContainText("You shared part of this topic with Air data");

  const got = hub.agent("Nav", "discussions", {}, air) as unknown as { discussions: unknown[] };
  expect(JSON.stringify(got)).not.toContain("two weeks");
  await pick(page, "Change who it's shared with…");
  await t.getByRole("button", { name: "Stop sharing with Air data" }).click();
  await expect(note(page)).toContainText("Agents in Air data can't read this any more.");
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(t.locator("header")).not.toContainText("shared with");
  await expect(t).toContainText("You stopped sharing this topic with Air data");
  hub.close();
});

test("a message written meanwhile isn't shared unread, nor a reply sent to more than knew (PH-14)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const air = hub.add("Air data", "AD");
  const { discussion } = hub.agent("App", "discuss", start(question, "Indicated or calibrated?"));
  await openTopic(page, question);
  const t = topic(page);
  await replyText(page).fill("Between us: hurry");
  await pick(page, "Share with another project…");
  const form = t.getByRole("form", { name: "Share this topic" });
  await form.getByLabel("Project").selectOption("Air data");
  await form.getByLabel("What can they read?").selectOption("Everything so far");
  hub.agent("Systems", "discuss", says(discussion, "Between us: the sensor drifts"));
  await expect(said(page, 2)).toContainText("drifts", soon);
  await form.getByRole("button", { name: "Share", exact: true }).click();
  await expect(form.getByRole("alert")).toContainText("Read what's new, then send it again");
  await form.getByLabel("What can they read?").selectOption("Only what's written from now on");
  await form.getByRole("button", { name: "Share", exact: true }).click();
  await expect(t.locator("header")).toContainText("shared with Air data");
  // The reply was begun before, so it goes nowhere until the owner was told.
  await reply(page).getByRole("button", { name: "Reply", exact: true }).click();
  await expect(reply(page).getByRole("alert")).toContainText("shared while you were writing");
  await expect(note(page)).toContainText("Every agent in Radio and Air data can read this.");
  await expect(replyText(page)).toHaveValue("Between us: hurry");
  await send(page, "Hurry, please");
  await expect(said(page, 3)).toContainText("Hurry, please");
  const got = hub.agent("Systems", "discussions", { id: discussion }, air) as unknown as {
    discussion: { messages: { body: string }[] };
  };
  expect(got.discussion.messages.map((m) => m.body)).toEqual(["Hurry, please"]);
  hub.close();
});

test("an agent of the other project answers, and a draft for one project isn't sent to two (PH-14)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [{ name: "Systems", projectId: hub.add("Air data", "AD") }];
    },
  });
  const air = hub.grants[0]?.projectId as string;
  const to = { kind: "Agent", name: "Systems" };
  const { discussion } = hub.agent("App", "discuss", start(question, "Indicated?", { to }));
  await openTopic(page, question);
  await expect(said(page, 1)).toContainText("Systems isn't connected");
  // It is shared behind the back of what the owner types.
  await replyText(page).fill("Between us: hurry");
  const guest = { project: air, name: "Systems" };
  hub.discuss({
    type: "write",
    command: {
      ...{ requestId: crypto.randomUUID(), projectId: hub.id, discussion },
      action: { type: "share", guest, from: discussion, seen: 1 },
    },
  });
  await reply(page).getByRole("button", { name: "Reply", exact: true }).click();
  await expect(reply(page).getByRole("alert")).toContainText("your message wasn't sent");
  await expect(note(page)).toContainText(
    "Every agent in Radio can read this, and so can Systems in Air data.",
  );
  await expect(replyText(page)).toHaveValue("Between us: hurry");
  await expect(said(page, 1)).toContainText("Systems hasn't seen this yet");
  hub.agent(
    "Systems",
    "discuss",
    says(discussion, "Calibrated", { answer: true, audience: "shared" }),
    air,
  );
  await expect(said(page, 2)).toContainText("Systems from Air data", soon);
  hub.close();
});

test("a read that fails leaves the page and its forms as they are (PH-13)", async ({ page }) => {
  const hub = await openHub(page);
  const { discussion } = hub.agent("App", "discuss", start(question, "Indicated or calibrated?"));
  await openTopic(page, question);
  await replyText(page).fill("I think it is");
  hub.down = true;
  hub.agent("Systems", "discuss", says(discussion, "Calibrated"));
  const alert = view(page).getByRole("alert");
  await expect(alert).toContainText("Hub couldn't read all of your messages", soon);
  await expect(said(page, 1)).toBeVisible();
  await expect(replyText(page)).toHaveValue("I think it is");
  hub.down = false;
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(said(page, 2)).toContainText("Calibrated");
  await expect(alert).toHaveCount(0);
  await expect(replyText(page)).toHaveValue("I think it is");
  hub.close();
});

test("topics work in the demo too, and are there after it is opened again (PH-12)", async ({
  page,
}) => {
  await page.goto("/");
  await goTo(page, "Messages");
  await view(page).getByRole("button", { name: "New topic" }).click();
  const form = view(page).getByRole("form", { name: "New topic" });
  await form.getByRole("combobox", { name: "Project" }).selectOption("Pocket Synth");
  await form.getByLabel("What do you need?").selectOption("Nothing, it's just news");
  await form.getByLabel("Title").fill("Units settled");
  await form.getByLabel("Message").fill("Knots everywhere.");
  await form.getByRole("button", { name: "Start topic" }).click();
  await send(page, "And feet.");
  await expect(said(page, 2)).toContainText("And feet.");
  // News asks for nothing, so there is nothing to answer or to close.
  await expect(reply(page).getByRole("checkbox")).toHaveCount(0);
  await topic(page).getByRole("button", { name: "More for this topic" }).click();
  await expect(topic(page).getByRole("button", { name: /^Close with/ })).toHaveCount(0);
  await page.reload();
  await openTopic(page, "Units settled");
  await expect(said(page, 2)).toContainText("And feet.");
});
