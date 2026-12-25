import { expect, type Page, test } from "@playwright/test";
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
  showWhose,
  start,
  topic,
  topicRow,
  topics,
} from "./fixtures/messages";
import { choose, goTo, view } from "./fixtures/nav";

/*
 * What the owner writes in Messages goes where they meant it, and is never lost without a word (B135,
 * PH-12 to PH-14).
 */
const soon = { timeout: 15_000 };
const toOwner = { to: { kind: "Owner" } };
const heading = (page: Page) => topic(page).getByRole("heading", { level: 2 });
const newForm = (page: Page) => view(page).getByRole("form", { name: "New topic" });
const newTopic = (page: Page) =>
  view(page).getByRole("button", { name: "New topic", exact: true }).click();
const chosen = (page: Page, label: string) =>
  newForm(page)
    .getByRole("combobox", { name: label })
    .evaluate((s) => (s as HTMLSelectElement).selectedOptions[0]?.text);
const replyButton = (page: Page) => reply(page).getByRole("button", { name: "Reply", exact: true });
/** What the page says of something in a topic that isn't open. */
const after = (page: Page) => view(page).locator(".talk-after");
type Hub = Awaited<ReturnType<typeof openHub>>;
/** The subjects of a project's topics, as Hub keeps them. */
function kept(hub: Hub, projectId = hub.id) {
  const read = hub.discuss({ type: "read", projectId });
  return read.ok
    ? read.discussions.map((entries) => {
        const [one] = entries;
        return one?.type === "start" ? { ...one, entries } : undefined;
      })
    : [];
}

test("a question back isn't sent as the answer (PH-15)", async ({ page }) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start("Which bus?", "CAN or ARINC?", toOwner));
  hub.agent("App", "discuss", start("Which map?", "Paper?"));
  await openTopic(page, /Which bus/);
  await showWhose(page, "All topics");
  const box = reply(page).getByRole("checkbox", { name: "This answers the question" });
  await expect(box).toBeChecked();
  await box.uncheck();
  await replyText(page).fill("What do you mean by ARINC?");
  await topicRow(page, /Which map/).click();
  await topicRow(page, /Which bus/).click();
  await expect(replyText(page)).toHaveValue("What do you mean by ARINC?");
  await expect(box).not.toBeChecked();
  await pick(page, "Link an issue…");
  await topic(page).getByRole("button", { name: "Cancel" }).click();
  await expect(box).not.toBeChecked();
  await goTo(page, "Agents");
  await goTo(page, "Messages");
  await expect(box).not.toBeChecked();
  await replyButton(page).click();
  await expect(said(page, 2)).toContainText("What do you mean by ARINC?");
  await expect(said(page, 2)).not.toContainText("Meant as the answer");
  await expect(topic(page).locator("header")).toContainText("Waiting for your answer");
  hub.close();
});

test("a new topic stays in the project it was written for, or isn't sent (PH-14)", async ({
  page,
}) => {
  let air = "";
  const hub = await openHub(page, {
    before: (hub) => {
      air = hub.add("Air data", "AD");
      hub.agent("App", "discuss", start("Which bus?", "Hm?"));
    },
  });
  await goTo(page, "Messages");
  await choose(page, "Air data");
  await newTopic(page);
  const form = newForm(page);
  await expect.poll(() => chosen(page, "Project")).toBe("Air data");
  await form.getByLabel("Title").fill("Only for Air data");
  await form.getByLabel("Message").fill("Between us");
  // Another choice at the top is about what shows, and not about this.
  await goTo(page, "Agents");
  await choose(page, "Radio", "Air data");
  await goTo(page, "Messages");
  if (!(await form.count())) await newTopic(page);
  expect(await chosen(page, "Project")).toBe("Air data");
  await expect(form.getByLabel("Title")).toHaveValue("Only for Air data");

  // When that project goes, it says so. Nothing is sent, and nothing is sent elsewhere.
  hub.gone.add(air);
  hub.agent("App", "discuss", start("Which map?", "Hm?"));
  await goTo(page, "Agents");
  await goTo(page, "Messages");
  if (!(await form.count())) await newTopic(page);
  const gone = "Air data can't be chosen any more. Choose another project, so this can be sent.";
  await expect(form.getByRole("alert")).toHaveText(gone, soon);
  expect(await chosen(page, "Project")).toBe("Air data");
  await form.getByRole("button", { name: "Start topic" }).click();
  await expect(form).toBeVisible();
  expect(new Set(kept(hub).map((one) => one?.subject))).toEqual(
    new Set(["Which bus?", "Which map?"]),
  );
  await form.getByRole("combobox", { name: "Project" }).selectOption("Radio");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await form.getByRole("button", { name: "Start topic" }).click();
  await expect(heading(page)).toHaveText("Only for Air data");
  await expect(topic(page).locator("header")).toContainText("Radio");
  hub.close();
});

test("who the owner chose stays chosen when that agent has no access any more (PH-13)", async ({
  page,
}) => {
  const hub = await openHub(page);
  await goTo(page, "Messages");
  await newTopic(page);
  const form = newForm(page);
  await form.getByLabel("Who is it for?").selectOption("Systems");
  await form.getByLabel("Title").fill("For Systems alone");
  await form.getByLabel("Message").fill("Can you do it?");
  hub.grants = [];
  await expect(form).toContainText("Systems has no access to Radio now.", soon);
  expect(await chosen(page, "Who is it for?")).toBe("Systems");
  await form.getByRole("button", { name: "Start topic" }).click();
  await expect(topic(page).locator("header")).toContainText("Waiting for Systems to answer");
  expect(kept(hub)[0]?.to).toEqual({ kind: "Agent", name: "Systems" });
  hub.close();
});

test("an issue in another project gets only what that project may read (PH-14)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const air = hub.add("Air data", "AD");
  const nav = hub.add("Nav", "NA");
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "Hm?"));
  const write = (action: object) =>
    expect(
      hub.discuss({
        type: "write",
        command: { requestId: crypto.randomUUID(), projectId: hub.id, discussion, action },
      }).ok,
    ).toBe(true);
  write({ type: "share", guest: { project: nav, name: null }, from: discussion, seen: 1 });
  write({ type: "resolve", text: "CAN", rationale: "We have two weeks", seen: 2 });
  write({ type: "share", guest: { project: air, name: null }, from: null, seen: 3 });
  await openTopic(page, /Which bus/);
  await pick(page, "Make an issue from this…");
  const make = topic(page).getByRole("form", { name: "Make an issue from this" });
  const description = make.getByLabel("Description");
  await expect(description).toHaveValue("CAN\n\nWhy: We have two weeks");
  await description.fill("CAN, since the client leaves");
  await make.getByRole("combobox", { name: "Project" }).selectOption("Air data");
  await expect(description).toHaveValue("");
  await expect(make).toContainText("What agents in Air data can't read of this topic isn't filled");
  // Nothing is lost by a look at another one, and the one that read it all along has it.
  await make.getByRole("combobox", { name: "Project" }).selectOption("Nav");
  await expect(description).toHaveValue("CAN, since the client leaves");
  await make.getByRole("combobox", { name: "Project" }).selectOption("Air data");
  await description.fill("Use CAN");
  await make.getByRole("button", { name: "Make issue" }).click();
  await expect(make).toHaveCount(0);
  const made = JSON.stringify(hub.list().projects.find((p) => p.id === air));
  expect(made).toContain("Use CAN");
  expect(made).not.toMatch(/two weeks|client leaves/);
  hub.close();
});

test("a topic that was started tells the owner so where they are by then (B135)", async ({
  page,
}) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start("Which bus?", "Hm?"));
  await goTo(page, "Messages");
  await expect(topics(page)).toHaveCount(1);
  const begin = async (title: string) => {
    await newTopic(page);
    await newForm(page).getByLabel("Title").fill(title);
    await newForm(page).getByLabel("Message").fill("Hm?");
    const go = hub.hold("write");
    await newForm(page).getByRole("button", { name: "Start topic" }).click();
    return go;
  };
  const plug = await begin("Which plug?");
  await topicRow(page, /Which bus/).click();
  await replyText(page).focus();
  await page.keyboard.type("I think that we ");
  plug();
  await page.keyboard.type("should jk take CAN", { delay: 40 });
  await expect(after(page)).toContainText("You started “Which plug?”.");
  await expect(heading(page)).toHaveText("Which bus?");
  await expect(replyText(page)).toBeFocused();
  await expect(replyText(page)).toHaveValue("I think that we should jk take CAN");
  await expect(after(page).locator("xpath=..")).toHaveRole("status");
  await after(page).getByRole("button", { name: "Open the topic" }).click();
  await expect(heading(page)).toHaveText("Which plug?");
  await expect(after(page)).toHaveCount(0);

  // On another page the bar at the bottom says it.
  const map = await begin("Which map?");
  await goTo(page, "Agents");
  map();
  const bar = page.getByRole("status").filter({ hasText: "You started “Which map?”." });
  await expect(bar).toBeVisible(soon);
  await page.getByRole("button", { name: "Open the topic" }).click();
  await expect(heading(page)).toHaveText("Which map?");
  hub.close();
});

test("what is typed while a reply is on its way stays for the next one (PH-12)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "Hm?"));
  hub.agent("Nav", "discuss", says(discussion, "I'd like CAN"));
  await openTopic(page, /Which bus/);
  await said(page, 2).getByRole("button", { name: "Reply to Nav" }).click();
  await replyText(page).fill("CAN");
  const go = hub.hold("write");
  await replyButton(page).click();
  await replyText(page).focus();
  await page.keyboard.press("End");
  await page.keyboard.type(" and one more thing", { delay: 10 });
  go();
  await expect(said(page, 3).locator(".talk-text")).toHaveText("CAN", soon);
  await expect(replyText(page)).toHaveValue("and one more thing");
  // It is still for the same one.
  await expect(replyText(page)).toHaveAccessibleName("Your reply to Nav");
  await expect(replyText(page)).toBeFocused();
  await replyButton(page).click();
  await expect(said(page, 4).locator(".talk-text")).toHaveText("and one more thing", soon);
  await expect(replyText(page)).toHaveValue("");
  await expect(replyText(page)).toHaveAccessibleName("Your reply");
  await expect(topics(page)).toHaveCount(1);
  hub.close();
});

test("a reply that was refused says so where the owner is by then (PH-12)", async ({ page }) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start("Which bus?", "Hm?"));
  hub.agent("App", "discuss", start("Which map?", "Hm?"));
  await openTopic(page, /Which bus/);
  let go = hub.hold("write");
  hub.down = true;
  await send(page, "CAN");
  await topicRow(page, /Which map/).click();
  go();
  // Hub had no answer, so it doesn't say that nothing was saved.
  await expect(after(page)).toContainText(
    "Hub can't tell whether your reply to “Which bus?” was sent.",
  );
  await expect(topicRow(page, /Which bus/)).toContainText("Maybe not sent");
  hub.down = false;
  await after(page).getByRole("button", { name: "Open the topic" }).click();
  await expect(heading(page)).toHaveText("Which bus?");
  await expect(replyText(page)).toHaveValue("CAN");
  await expect(reply(page).getByRole("alert")).toContainText("it won't be there twice");
  await expect(after(page)).toHaveCount(0);
  await expect(topicRow(page, /Which bus/)).not.toContainText("not sent");

  // On another page the bar says it, with why, and leads back to the text.
  go = hub.hold("write");
  await send(page, "CAN \u202e it is");
  await goTo(page, "Agents");
  go();
  const bar = page.getByRole("alert").filter({ hasText: "Your reply to “Which bus?” wasn't sent" });
  await expect(bar).toBeVisible(soon);
  await expect(bar).not.toContainText("Hub can't tell");
  await bar.getByRole("button").first().click();
  await expect(heading(page)).toHaveText("Which bus?");
  await expect(replyText(page)).toHaveValue("CAN \u202e it is");
  await expect(reply(page).getByRole("alert")).toBeVisible();
  hub.close();
});

test("a form opens with the focus in it, and gives it back (W21)", async ({ page }) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.add("Air data", "AD");
      hub.issue("Draw the needle");
    },
  });
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "@Owner, look"));
  for (let n = 2; n <= 12; n++) hub.agent("Nav", "discuss", says(discussion, "More"));
  await openTopic(page, /Which bus/);
  const more = topic(page).getByRole("button", { name: "More for this topic" });
  for (const [name, role, field] of [
    ["Close with an answer…", "textbox", "Answer"],
    ["Link an issue…", "combobox", "Issue"],
    ["Make an issue from this…", "textbox", "Title"],
    ["Share with another project…", "combobox", "Project"],
  ] as const) {
    await pick(page, name);
    const form = topic(page).locator(".talk-form");
    await expect(form.getByRole(role, { name: field, exact: true })).toBeFocused();
    await topic(page).getByRole("button", { name: "Cancel" }).click();
    await expect(more).toBeFocused();
  }
  // The same for a reply that is for everyone after all. The next key can come before the window
  // is drawn again, so nothing may take the focus as late as that.
  await page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
  });
  await said(page, 12).getByRole("button", { name: "Reply to Nav" }).click();
  await expect(replyText(page)).toBeFocused();
  await topic(page).getByRole("button", { name: "Reply to everyone instead" }).press("Enter");
  await expect(replyText(page)).toBeFocused();
  await expect(replyText(page)).toHaveAccessibleName("Your reply");
  hub.close();
});

test("a reply keeps its text and the focus while an agent writes (B135)", async ({ page }) => {
  const hub = await openHub(page);
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "Hm?", toOwner));
  await openTopic(page, /Which bus/);
  await replyText(page).focus();
  const writes = setInterval(() => hub.agent("Nav", "discuss", says(discussion, "More")), 500);
  const words = "0123456789".repeat(8);
  await page.keyboard.type(words, { delay: 80 });
  clearInterval(writes);
  await expect(topic(page).getByRole("listitem", { name: /^Message/ })).not.toHaveCount(1);
  await expect(replyText(page)).toHaveValue(words);
  await expect(replyText(page)).toBeFocused();
  hub.close();
});

test("an issue an agent files and links shows with its number and title (PH-12)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const { discussion } = hub.agent("App", "discuss", start("Which bus?", "Hm?"));
  await openTopic(page, /Which bus/);
  await page.evaluate(() => {
    const texts = new Set<string>();
    Object.assign(window, { texts });
    new MutationObserver(() => {
      for (const one of document.querySelectorAll(".talk-event")) texts.add(one.textContent ?? "");
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  const filed = hub.agent("Systems", "issue", {
    expectedRevision: hub.list().projects[0]?.revision,
    ...{ title: "Publish airspeed", scope: "Radio", acceptance: "Shows", dependencies: [] },
  }) as unknown as { id: string };
  hub.agent("Systems", "discuss", { discussion, action: { type: "link", item: filed.id } });
  await expect(topic(page).locator(".talk-event")).toContainText(
    /Systems linked .*RA-1.*Publish airspeed/,
    soon,
  );
  // Until Hub has read it, nothing says that it is gone.
  const texts = await page.evaluate(() => [...(window as unknown as { texts: Set<string> }).texts]);
  expect(texts.join("\n")).not.toContain("any more");
  hub.close();
});

test("what can't be done is said in the owner's words (PH-12)", async ({ page }) => {
  const hub = await openHub(page);
  const { discussion } = hub.agent(
    "App",
    "discuss",
    start("Which bus?", "@Owner, look at this", { kind: "update" }),
  );
  await openTopic(page, /Which bus/);
  await pick(page, "Link an issue…");
  await expect(topic(page).getByRole("combobox", { name: "Issue" })).toContainText(
    "This project has no issues yet.",
  );
  await topic(page).getByRole("button", { name: "Cancel" }).click();
  // Seen in the Inbox in the meantime, so it is as they want it.
  await said(page, 1).hover();
  await said(page, 1).getByRole("button", { name: "More for this message" }).click();
  // The page can't read that before they press.
  const read = hub.hold("read");
  hub.discuss({
    type: "write",
    command: {
      ...{ requestId: crypto.randomUUID(), projectId: hub.id, discussion },
      action: { type: "acknowledge", message: discussion },
    },
  });
  await said(page, 1).getByRole("button", { name: "Mark as seen" }).click();
  read();
  await expect(note(page)).toContainText("Marked as seen.");

  // An agent wrote while the answer was on its way: no word of revisions or of what agents do.
  await showWhose(page, "All topics");
  const asked = hub.agent("App", "discuss", start("Which map?", "Hm?")).discussion;
  await view(page).getByRole("button", { name: "Show new changes" }).click(soon);
  await topicRow(page, /Which map/).click();
  await pick(page, "Close with an answer…");
  const close = topic(page).getByRole("form", { name: "Close this topic" });
  await close.getByLabel("Answer", { exact: true }).fill("Paper");
  await close.getByLabel("Why").fill("It has no battery");
  const go = hub.hold("write");
  await close.getByRole("button", { name: "Close topic" }).click();
  hub.agent("Nav", "discuss", says(asked, "Wait"));
  go();
  await expect(close.getByRole("alert")).toHaveText(
    "Somebody wrote in this topic while you were writing, so this wasn't saved. Read what's new, then send it again.",
  );
  await close.getByRole("button", { name: "Close topic" }).click();
  await expect(answer(page)).toContainText("Paper");
  hub.close();
});

test("a button that was refused says so when the owner has gone on (PH-15)", async ({ page }) => {
  const hub = await openHub(page);
  hub.agent("App", "discuss", start("Which bus?", "@Owner, look", { kind: "update" }));
  hub.agent("App", "discuss", start("Which map?", "Hm?"));
  await openTopic(page, /Which bus/);
  await showWhose(page, "All topics");
  const go = hub.hold("write");
  hub.down = true;
  await pickFor(page, 1, "Mark as seen");
  await topicRow(page, /Which map/).click();
  go();
  await expect(after(page)).toContainText(
    "Hub can't tell whether your change to “Which bus?” was saved.",
  );
  await expect(topicRow(page, /Which bus/)).toContainText("Maybe not saved");
  hub.down = false;
  await topicRow(page, /Which bus/).click();
  await expect(note(page).getByRole("alert")).toContainText(
    "Hub can't tell whether this was saved",
  );
  await expect(after(page)).toHaveCount(0);
  hub.close();
});
