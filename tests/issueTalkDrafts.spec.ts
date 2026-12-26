import { expect, type Locator, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane, rows } from "./fixtures/inbox";
import { said, showWhose, topic, topicRow } from "./fixtures/messages";
import { allSaid, entry, find, goTo, issue, issueRow, needYou, strip, view } from "./fixtures/nav";

/* What the owner has typed on an issue and not sent is never lost: it's one reply for each topic,
   wherever that shows, and goes along when the topic or the issue goes elsewhere (B150, W28). */
const soon = { timeout: 15_000 };
type Hub = Awaited<ReturnType<typeof openHub>>;
const talk = (page: Page) => issue(page).getByRole("region", { name: "Conversation" });
const thread = (page: Page, words: string | RegExp) =>
  talk(page).locator(".here-list > li").filter({ hasText: words });
/** The same in the Inbox, where the issue looks as it does in its panel (B181). */
const threadIn = (page: Page, words: string | RegExp) =>
  pane(page).locator(".sheet-talk .here-list > li").filter({ hasText: words });
const box = (page: Page) => talk(page).getByRole("form", { name: "Write about this issue" });
const on = (item: string, body: string, more: object = {}) => ({
  action: { type: "start", item, body, ...more },
});
const asks = { kind: "question" };
const toOwner = { ...asks, to: { kind: "Owner" } };
const move = (discussion: string, item: string | null) => ({
  discussion,
  action: { type: "move", item },
});
const grants = [{ name: "Builder" }, { name: "Nav" }];
async function open(page: Page, title: string) {
  await goTo(page, "Issues");
  await issueRow(page, title).click();
  await expect(issue(page).getByRole("heading", { name: title })).toBeVisible();
  await allSaid(issue(page));
}
/** The owner writes something that isn't in this window yet. */
function work(hub: Hub, action: object) {
  const expectedRevision = hub.list().projects[0]?.revision;
  const command = { projectId: hub.id, requestId: crypto.randomUUID(), expectedRevision, action };
  const result = hub.work(command);
  if (!result.ok) throw Error(JSON.stringify(result));
}
const starts = (hub: Hub) =>
  hub.store
    .discussions(hub.id)
    .map((all) => all.flatMap((e) => ("body" in e ? `${e.by.kind}: ${e.body}` : [])));

test("a reply is the same one on the issue, in Messages and in the Inbox (B150, B60)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "Blue or green?", toOwner));
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, "Blue or green?");
  await strip(pane(page)).getByRole("button", { name: "Answer" }).click();
  const there = threadIn(page, "Blue or green?");
  const inbox = there.getByRole("textbox");
  await inbox.fill("Green, I");
  // The same button for the same question, and what it's for goes along too.
  await expect(there.getByRole("button", { name: "Answer", exact: true })).toBeVisible();
  await there.getByRole("checkbox", { name: "This answers the question" }).uncheck();
  await expect(there.getByRole("button", { name: "Reply", exact: true })).toBeVisible();
  await find(page, "RA-1");
  const here = thread(page, "Blue or green?");
  await expect(here.getByRole("textbox")).toHaveValue("Green, I");
  await expect(here.getByRole("checkbox")).not.toBeChecked();
  await here.getByRole("checkbox").check();
  // Both are on the page now, and one follows the other.
  await here.getByRole("textbox").fill("Green, I think");
  await expect(inbox).toHaveValue("Green, I think");
  await inbox.fill("Green, I think, or");
  await expect(here.getByRole("textbox")).toHaveValue("Green, I think, or");
  await here.getByRole("textbox").fill("Green");
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(inbox).toHaveValue("Green");
  await there.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(0), soon);
  // Once it is sent it is nowhere any more.
  await open(page, "Rear cover");
  await expect(thread(page, "Blue or green?").getByRole("textbox")).toHaveCount(0);
  expect(starts(hub)).toEqual([["Agent: Blue or green?", "Owner: Green"]]);
  hub.close();
});

test("a topic that goes elsewhere while the owner writes in it leaves a line, and the text is there (B150)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.issue("Front cover");
      ({ discussion: id } = hub.agent(
        ...(["Nav", "discuss"] as const),
        on("RA-1", "Which hinge?", { ...asks, subject: "Hinges" }),
      ));
      hub.agent("Nav", "discuss", on("RA-1", "It squeaks."));
    },
  });
  await open(page, "Rear cover");
  await thread(page, "Which hinge?").getByRole("button", { name: "Reply" }).click();
  await thread(page, "Which hinge?").getByRole("textbox").fill("The brass one, since");
  hub.agent("Nav", "discuss", move(id, null));
  const left = thread(page, "What you haven't sent yet is there too.");
  await expect(left).toHaveText(
    "“Hinges” is among the topics about the whole project now. What you haven't sent yet is there too.",
    soon,
  );
  // It keeps its place among the others, and the keys go on from there.
  await expect(talk(page).locator(".here-list > li")).toHaveText([/Hinges/, /It squeaks/]);
  await expect(left.getByRole("button")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(topic(page).getByRole("heading", { name: "Hinges" })).toBeVisible();
  await expect(topic(page).getByRole("textbox", { name: "Your reply" })).toHaveValue(
    "The brass one, since",
  );
  // On another issue it's in the form there, which stands open.
  hub.agent("Nav", "discuss", move(id, "RA-2"));
  await expect(topic(page).getByRole("button", { name: "Open RA-2" })).toBeVisible(soon);
  await open(page, "Front cover");
  await expect(thread(page, "Which hinge?").getByRole("textbox")).toHaveValue(
    "The brass one, since",
  );
  hub.agent("Nav", "discuss", move(id, "RA-1"));
  const there = thread(page, "Hinges").getByRole("button", { name: "RA-1 Rear cover" });
  await there.click(soon);
  await expect(issue(page).getByRole("heading", { name: "Rear cover" })).toBeVisible();
  await expect(thread(page, "Which hinge?").getByRole("textbox")).toBeFocused();
  hub.close();
});

test("what the owner writes on an issue goes along when that is merged, and no text is lost (B150)", async ({
  page,
}) => {
  let [into, from] = ["", ""];
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      into = hub.issue("Rear cover");
      from = (hub.report("Back lid bends") as unknown as { id: string }).id;
      hub.agent("Nav", "discuss", on("RA-2", "Since the last batch?", asks));
    },
  });
  await open(page, "Rear cover");
  await box(page).getByRole("textbox").fill("Ask for a thicker one");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog", { name: "Search" });
  await search.getByRole("combobox").fill("RA-2");
  await search
    .getByRole("option", { name: /Back lid/ })
    .first()
    .click();
  await allSaid(issue(page));
  await thread(page, "Since the last batch?").getByRole("button", { name: "Reply" }).click();
  await thread(page, "Since the last batch?").getByRole("textbox").fill("Yes, since May");
  await box(page).getByRole("textbox").fill("Have a look at the mould");
  await box(page).getByRole("checkbox", { name: "I need an answer" }).check();
  await box(page).getByRole("textbox").focus();
  work(hub, { type: "triage", id: from, outcome: "merge", into, note: "Same" });
  await expect(talk(page)).toContainText(
    "This was merged, so messages about this are on RA-1 Rear cover. What you haven't sent yet is in the box there.",
    soon,
  );
  await expect(talk(page).getByRole("button", { name: "RA-1 Rear cover" }).last()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(issue(page).getByRole("heading", { name: "Rear cover" })).toBeVisible();
  await expect(thread(page, "Since the last batch?").getByRole("textbox")).toHaveValue(
    "Yes, since May",
  );
  await expect(box(page).getByRole("textbox")).toHaveValue(
    "Ask for a thicker one\n\nHave a look at the mould",
  );
  await expect(box(page).getByRole("checkbox", { name: "I need an answer" })).toBeChecked();
  hub.close();
});

test("a topic with a reply that wasn't sent is never behind Show older (B150)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      for (let n = 1; n <= 6; n++) hub.agent("Nav", "discuss", on("RA-1", `Remark number ${n}.`));
    },
  });
  await open(page, "Rear cover");
  const older = talk(page).getByRole("button", { name: /^Show \d+ older/ });
  // What the owner has seen folds away the next time.
  await expect(async () => {
    await issue(page).getByRole("button", { name: "Close", exact: true }).click();
    await issueRow(page, "Rear cover").click();
    await allSaid(issue(page));
    await expect(older).toHaveText("Show 3 older", { timeout: 1000 });
  }).toPass(soon);
  await older.click();
  await thread(page, "number 1.").getByRole("button", { name: "Reply" }).click();
  await thread(page, "number 1.").getByRole("textbox").fill("Not yet");
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await issueRow(page, "Rear cover").click();
  await expect(thread(page, "number 1.").getByRole("textbox")).toHaveValue("Not yet");
  await expect(older).toHaveText("Show 2 older");
  await older.click();
  await expect(thread(page, "number 2.")).toBeVisible();
  hub.close();
});

test("a question that needs no answer is closed in two clicks, and stops nothing any more (B150, W26)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "Shall I send a photo?", toOwner));
      hub.agent("Nav", "discuss", on("RA-1", "Blue or green?", toOwner));
    },
  });
  await open(page, "Rear cover");
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(2), soon);
  const photo = thread(page, "Shall I send a photo?");
  await photo.getByRole("button", { name: "Close topic…" }).click();
  await expect(photo.getByRole("textbox", { name: "Why (optional)" })).toBeFocused();
  await photo.getByRole("button", { name: "Close topic", exact: true }).click();
  await expect(photo).toContainText("This needs no answer.");
  await expect(photo).toContainText("Closed");
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  // It is as near while they are answering, and what they typed stays.
  const color = thread(page, "Blue or green?");
  await color.getByRole("button", { name: "Answer" }).click();
  await color.getByRole("textbox").fill("Whichever");
  await color.getByRole("button", { name: "Close topic…" }).click();
  await color.getByRole("textbox", { name: "Why (optional)" }).fill("Whichever you like.");
  await color.getByRole("button", { name: "Cancel" }).click();
  await expect(color.getByRole("textbox")).toHaveValue("Whichever");
  await color.getByRole("button", { name: "Close topic…" }).click();
  await color.getByRole("textbox", { name: "Why (optional)" }).fill("Take the cheaper one.");
  await color.getByRole("button", { name: "Close topic", exact: true }).click();
  await expect(color).toContainText("Why: Take the cheaper one.");
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(0), soon);
  const ends = hub.store
    .discussions(hub.id)
    .flatMap((all) =>
      all.flatMap((e) => (e.type === "resolve" ? `${e.by.kind}: ${e.rationale}` : [])),
    );
  expect(ends.sort()).toEqual([
    "Owner: Take the cheaper one.",
    "Owner: The owner closed this without an answer.",
  ]);
  hub.close();
});

test("each button says which topic it is for, and what was sent is said (B150, W6)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "Blue or green?", toOwner));
      hub.agent("Nav", "discuss", on("RA-1", "It squeaks."));
    },
  });
  await open(page, "Rear cover");
  for (const name of [
    ...["Answer: “Blue or green?”", "Reply: “It squeaks.”"],
    ...["Open in Messages: “Blue or green?”", "Open in Messages: “It squeaks.”"],
  ])
    await expect(talk(page).getByRole("button", { name, exact: true })).toBeVisible();
  const told = talk(page).getByRole("status");
  await box(page).getByRole("textbox").fill("The paint is here");
  await box(page).getByRole("button", { name: "Send" }).click();
  await expect(told.last()).toHaveText("Your message was sent.");
  await expect(box(page).getByRole("textbox")).toBeFocused();
  await expect(box(page).getByRole("textbox")).toHaveValue("");
  await page.keyboard.type("And");
  await expect(told.last()).toHaveText("");
  await talk(page).getByRole("button", { name: "Reply: “It squeaks.”" }).click();
  await page.keyboard.type("Oil it");
  await thread(page, "It squeaks.").getByRole("button", { name: "Reply", exact: true }).click();
  await expect(told.last()).toHaveText("Your reply was sent.");
  await expect(talk(page).getByRole("button", { name: "Reply: “It squeaks.”" })).toBeFocused();
  hub.close();
});

const crew = [{ name: "Builder" }, { name: "Nav" }, { name: "Cam" }];
const reply = (discussion: string, body: string) => ({
  discussion,
  action: { type: "reply", to: null, body },
});
const first = (hub: Hub) => hub.store.discussions(hub.id)[0]?.[0]?.id ?? "";
/** What was written last in the first topic, and the message it replies to. */
function lastIn(hub: Hub) {
  const all = hub.store.discussions(hub.id)[0] ?? [];
  const bodies = new Map(all.flatMap((e) => ("body" in e ? [[e.id, e.body] as const] : [])));
  const last = all.at(-1);
  if (last?.type !== "reply") throw Error("That isn't a reply");
  return { body: last.body, to: bodies.get(last.to ?? "") };
}
/** Both rows are named after the topic, and the older one stands first. */
const [nav, cam] = [0, 1];
async function openNth(page: Page, n: number) {
  await rows(page).nth(n).click();
  await expect(rows(page).nth(n)).toHaveAttribute("aria-current", "true");
}
/** Nav's remark about the project, and Cam's below it. Each waits for the owner in a row of its own. */
function twoAsk(hub: Hub) {
  hub.grants = crew;
  hub.issue("Rear cover");
  const { discussion } = hub.agent("Nav", "discuss", {
    action: {
      ...{ type: "start", kind: "update", subject: "Paint", to: null, audience: "project" },
      body: "Paint is matte. @Owner, fine?",
    },
  });
  hub.agent("Cam", "discuss", reply(discussion, "I'd drill it first. @Owner, may I?"));
  return discussion;
}
const camsText = "I'd drill it first. @Owner, may I?";
const answer = "No, don't drill anything";

test("a reply from the Inbox goes to whoever wrote what is open there, and says so (B150, B181)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = crew;
      hub.issue("Rear cover");
      const { discussion } = hub.agent(
        ...(["Nav", "discuss"] as const),
        on("RA-1", "Paint is matte. @Owner, fine?", { subject: "Paint" }),
      );
      hub.agent("Cam", "discuss", reply(discussion, "I'd drill it first. @Owner, may I?"));
    },
  });
  await goTo(page, "Inbox");
  await expect(rows(page)).toHaveCount(2, soon);
  // Both are about the same issue, and the conversation shows the one whose row it is.
  await openNth(page, cam);
  await strip(pane(page)).getByRole("button", { name: "Read it" }).click();
  const here = threadIn(page, "matte");
  await here.getByRole("button", { name: /^Reply/ }).click();
  await expect(here.getByRole("button", { name: `To Cam: “${camsText}”` })).toBeVisible();
  await here.getByRole("textbox").fill(answer);
  // In Nav's row it is still the one for Cam.
  await openNth(page, nav);
  await expect(here.getByRole("textbox")).toHaveValue(answer);
  await expect(here.getByRole("button", { name: `To Cam: “${camsText}”` })).toBeVisible();
  // The buttons stay below the text.
  const top = async (one: Locator) => (await one.boundingBox())?.y ?? 0;
  expect(await top(here.getByRole("button", { name: "Reply", exact: true }))).toBeGreaterThan(
    await top(here.getByRole("textbox")),
  );
  await here.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(view(page)).toContainText(
    "You replied to Cam. What Nav wrote is still waiting for you.",
    soon,
  );
  await expect(here.getByRole("textbox")).toHaveCount(0);
  expect(lastIn(hub)).toEqual({ body: answer, to: camsText });
  // Nav still waits, since that was for Cam.
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  hub.close();
});

test("in the row of another agent a reply says whom it was begun for, and changes only on a press (B150)", async ({
  page,
}) => {
  const hub = await openHub(page, { before: twoAsk });
  await goTo(page, "Inbox");
  await openNth(page, cam);
  await pane(page).getByRole("textbox").fill(answer);
  await openNth(page, nav);
  const begun = pane(page).getByText("You began this as a reply to Cam");
  await expect(begun).toContainText(`You began this as a reply to Cam: “${camsText}”`);
  // What it says and what the button does go together.
  await expect(pane(page).getByRole("textbox", { name: "Reply to Cam" })).toHaveValue(answer);
  await expect(pane(page)).toContainText("Cam gets your reply.");
  await pane(page).getByRole("button", { name: "Reply", exact: true }).click();
  await expect(view(page)).toContainText(
    "You replied to Cam. What Nav wrote is still waiting for you.",
    soon,
  );
  expect(lastIn(hub)).toEqual({ body: answer, to: camsText });
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);

  // The other way: they make it one for the row they are in.
  hub.agent("Cam", "discuss", reply(first(hub), "Then I glue it. @Owner, ok?"));
  await openNth(page, cam);
  await pane(page).getByRole("textbox").fill("Yes, both");
  await openNth(page, nav);
  await pane(page).getByRole("button", { name: "Make it a reply to Nav" }).click();
  await expect(begun).toHaveCount(0);
  const field = pane(page).getByRole("textbox", { name: "Reply to Nav" });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Yes, both");
  await openNth(page, cam);
  await expect(pane(page)).toContainText(
    "You began this as a reply to Nav: “Paint is matte. @Owner, fine?”",
  );
  await openNth(page, nav);
  await pane(page).getByRole("button", { name: "Reply", exact: true }).click();
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  expect(lastIn(hub)).toEqual({ body: "Yes, both", to: "Paint is matte. @Owner, fine?" });
  hub.close();
});

test("a message chosen in Messages stays what the reply is for in the Inbox (B150)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = crew;
      hub.issue("Rear cover");
      const { discussion } = hub.agent("Nav", "discuss", {
        action: {
          ...{ type: "start", kind: "update", subject: "Paint", to: null, audience: "project" },
          body: "Matte is fine. @Owner, ok?",
        },
      });
      hub.agent("Cam", "discuss", reply(discussion, "I'd drill it first."));
    },
  });
  await goTo(page, "Messages");
  await showWhose(page, "All topics");
  await topicRow(page, "Paint").click();
  await said(page, 2).hover();
  await said(page, 2)
    .getByRole("button", { name: /^Reply/ })
    .first()
    .click();
  const form = topic(page).getByRole("form", { name: "Reply" });
  // Chosen without a word, it has nothing to say anywhere else yet.
  await goTo(page, "Inbox");
  await openRow(page, /Paint/);
  await expect(pane(page).getByRole("textbox", { name: "Reply to Nav" })).toBeVisible();
  await expect(pane(page)).not.toContainText("You began this");
  await goTo(page, "Messages");
  await form.getByRole("textbox").fill(answer);
  await expect(form).toContainText("To Cam: “I'd drill it first.”");
  await goTo(page, "Inbox");
  await openRow(page, /Paint/);
  await expect(pane(page).getByRole("textbox", { name: "Reply to Cam" })).toHaveValue(answer);
  await pane(page).getByRole("button", { name: "Reply", exact: true }).click();
  await expect.poll(() => lastIn(hub).body, soon).toBe(answer);
  expect(lastIn(hub).to).toBe("I'd drill it first.");
  hub.close();
});

test("the line about a topic that moved is there when the owner comes back to the issue (B150)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.issue("Front cover");
      ({ discussion: id } = hub.agent(
        ...(["Nav", "discuss"] as const),
        on("RA-1", "Which hinge?", { ...asks, subject: "Hinges" }),
      ));
    },
  });
  await open(page, "Rear cover");
  await thread(page, "Which hinge?").getByRole("button", { name: "Reply" }).click();
  await thread(page, "Which hinge?").getByRole("textbox").fill("The brass one, since");
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  hub.agent("Nav", "discuss", move(id, "RA-2"));
  await open(page, "Rear cover");
  const left = thread(page, "What you haven't sent yet is there too.");
  await expect(left).toHaveText(
    "“Hinges” is on RA-2 Front cover now. What you haven't sent yet is there too.",
    soon,
  );
  // Also when they come from elsewhere, and once more.
  await open(page, "Front cover");
  await expect(thread(page, "Which hinge?").getByRole("textbox")).toHaveValue(
    "The brass one, since",
  );
  await open(page, "Rear cover");
  // It says so wherever the topic goes on to.
  hub.agent("Nav", "discuss", move(id, null));
  await expect(left).toHaveText(
    "“Hinges” is among the topics about the whole project now. What you haven't sent yet is there too.",
    soon,
  );
  await left.getByRole("button").click();
  await topic(page).getByRole("form", { name: "Reply" }).getByRole("button").last().click();
  await expect(topic(page).getByRole("textbox", { name: "Your reply" })).toHaveValue("", soon);
  // Once it is sent there is nothing to look for any more.
  await open(page, "Rear cover");
  await expect(talk(page).locator(".here-list > li")).toHaveCount(0);
  hub.close();
});

test("Messages says where a topic went that the owner was writing in there (B150)", async ({
  page,
}) => {
  let id = "";
  const general = { kind: "question", item: undefined, to: null, audience: "project" };
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      const start = (subject: string, body: string) =>
        hub.agent("Nav", "discuss", { action: { type: "start", ...general, subject, body } });
      id = start("Hinges", "Which hinge?").discussion;
      start("Paint", "Matte or not?");
    },
  });
  await goTo(page, "Messages");
  await showWhose(page, "All topics");
  await topicRow(page, "Hinges").click();
  await topic(page).getByRole("textbox", { name: "Your reply" }).fill("The brass one, since");
  await goTo(page, "Agents");
  hub.agent("Nav", "discuss", move(id, "RA-1"));
  await goTo(page, "Messages");
  await topicRow(page, "Paint").click();
  await goTo(page, "Agents");
  await goTo(page, "Messages");
  const line = view(page).getByText("“Hinges” is on");
  await expect(line).toHaveText(
    "“Hinges” is on RA-1 Rear cover now. What you haven't sent yet is there too.",
    soon,
  );
  await line.getByRole("button").click();
  const field = thread(page, "Which hinge?").getByRole("textbox");
  await expect(field).toHaveValue("The brass one, since");
  await expect(field).toBeFocused();
  // Thrown away, it leaves nothing behind.
  await field.fill("");
  await goTo(page, "Messages");
  await expect(topicRow(page, "Paint")).toBeVisible();
  await expect(line).toHaveCount(0);
  hub.close();
});

test("a reply begun in the Inbox is still to be seen when others can read the topic (B150, PH-14)", async ({
  page,
}) => {
  let [id, other] = ["", ""];
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      other = hub.add("Synth", "SY");
      id = hub.agent("Nav", "discuss", on("RA-1", "Blue or green?", toOwner)).discussion;
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, "Blue or green?");
  await strip(pane(page)).getByRole("button", { name: "Answer" }).click();
  const question = threadIn(page, "Blue or green?");
  await question.getByRole("textbox").fill("Green, because of the sea");
  const share = { type: "share", guest: { project: other, name: null }, from: null, seen: 1 };
  const written = hub.discuss({
    type: "write",
    command: {
      ...{ requestId: crypto.randomUUID(), projectId: hub.id },
      discussion: id,
      action: share,
    },
  });
  expect(written.ok).toBe(true);
  // It says who reads it before it goes, and what they typed is still there.
  await expect(question).toContainText("Every agent in Radio and Synth can read this.", soon);
  await expect(question.getByRole("textbox")).toHaveValue("Green, because of the sea");
  hub.close();
});

test("messages that the owner folded away say that a reply there isn't sent (B150)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "Which hinge? @Owner", asks));
    },
  });
  await open(page, "Rear cover");
  await talk(page).getByRole("button", { name: "Show less" }).click();
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await goTo(page, "Inbox");
  await openRow(page, /Which hinge/);
  await strip(pane(page)).getByRole("button", { name: "Read it" }).click();
  await threadIn(page, "Which hinge?")
    .getByRole("button", { name: /^Reply/ })
    .click();
  await threadIn(page, "Which hinge?").getByRole("textbox").fill("The brass one, since");
  await goTo(page, "Issues");
  await issueRow(page, "Rear cover").click();
  await expect(talk(page).locator(":scope > header .ip-dim")).toHaveText("1 open, 1 not sent");
  hub.close();
});
