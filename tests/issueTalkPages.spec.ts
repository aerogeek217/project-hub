import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane, row } from "./fixtures/inbox";
import { showWhose, start, topic, topicRow, topics } from "./fixtures/messages";
import {
  allSaid,
  entry,
  find,
  goTo,
  issue,
  issueRow,
  needYou,
  says,
  strip,
  view,
} from "./fixtures/nav";

/* What Messages, the Inbox and an approval make of talk on an issue (B150, W28), with a synthetic
   catalog and Hub's real rules. */
const soon = { timeout: 15_000 };
type Hub = Awaited<ReturnType<typeof openHub>>;
const talk = (page: Page) => issue(page).getByRole("region", { name: "Conversation" });
const thread = (page: Page, words: string | RegExp) =>
  talk(page).locator(".here-list > li").filter({ hasText: words });
const last = (page: Page) =>
  view(page).getByText("Messages about an issue are on that issue. Search finds them here too.");
const on = (item: string, body: string, more: object = {}) => ({
  action: { type: "start", item, body, ...more },
});
const asks = { kind: "question" };
const toOwner = { ...asks, to: { kind: "Owner" } };
const reply = (discussion: string, body: string, more: object = {}) => ({
  discussion,
  action: { type: "reply", to: null, body, ...more },
});
const revision = (hub: Hub) => hub.list().projects[0]?.revision;
const act = (hub: Hub, name: string, operation: string, id: string, more: object = {}) =>
  hub.agent(name, operation, { id, expectedRevision: revision(hub), ...more });
/** The owner writes, on another page or before. */
function mine(hub: Hub, action: object, discussion: string | null = null) {
  const command = { requestId: crypto.randomUUID(), projectId: hub.id, discussion, action };
  const result = hub.discuss({ type: "write", command });
  if (!result.ok) throw Error(result.reason);
  return command.requestId;
}
async function open(page: Page, title: string) {
  await goTo(page, "Issues");
  await issueRow(page, title).click();
  await expect(issue(page).getByRole("heading", { name: title })).toBeVisible();
  await allSaid(issue(page));
}
const grants = [{ name: "Builder" }, { name: "Nav" }];
const news = { kind: "update" };

test("Messages has the topics about a project, and one line says where the rest is (B150, W28)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", start("How we name files", "By date.", news));
      hub.agent("Nav", "discuss", on("RA-1", "Which hinge?", asks));
      hub.agent("Builder", "discuss", on("RA-1", "The left hinge is on order."));
    },
  });
  await goTo(page, "Messages");
  await expect(topics(page)).toHaveCount(1, soon);
  await expect(topics(page)).toContainText("How we name files");
  await expect(last(page)).toBeVisible();
  await expect(view(page)).toContainText("1 topic");
  // A search looks on every issue too, and what it finds begins with the key.
  const search = view(page).getByRole("searchbox", { name: "Search messages" });
  await search.fill("hinge");
  await expect(topics(page)).toHaveCount(2);
  await expect(topicRow(page, /RA-1.*Which hinge\?/)).toBeVisible();
  await expect(last(page)).toHaveCount(0);
  await topicRow(page, /Which hinge\?/).click();
  await expect(topic(page).getByRole("heading", { name: "Rear cover" })).toBeVisible();
  // From there the key leads to the thread on the issue.
  await topic(page).getByRole("button", { name: "Open RA-1" }).click();
  await expect(thread(page, "Which hinge?").getByRole("listitem").first()).toBeFocused();
  await search.fill("");
  await expect(topicRow(page, "How we name files")).toBeVisible();
  hub.close();
});

test("an answer to the owner on an issue is in For you with the key, and gone after they read it (B150, W28)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const item = hub.issue("Rear cover");
      const asked = mine(hub, { type: "start", item, ...asks, body: "Did the hinge come?" });
      hub.agent("Nav", "discuss", reply(asked, "It came today.", { answer: true }));
      hub.agent("Nav", "discuss", start("How we name files", "By date.", news));
      hub.agent("Nav", "discuss", start("Paint", "Matte, @Owner.", news));
    },
  });
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages, 2 for you", soon);
  // The answer ends it, so only the mention waits in the Inbox.
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1));
  await goTo(page, "Messages");
  await showWhose(page, "For you");
  const answered = topicRow(page, /RA-1.*Rear cover/);
  await expect(answered).toContainText("Nav to you: It came today.");
  await answered.click();
  await expect(topic(page)).toContainText("It came today.");
  // It was answered, so what they write now is a reply and no answer.
  await expect(
    topic(page).getByRole("checkbox", { name: "This answers the question" }),
  ).toHaveCount(0);
  await expect(entry(page, "Messages")).not.toHaveAccessibleName("Messages, 2 for you", soon);
  // It stays while they are here, and nothing says that the list has changed.
  await expect(answered).toBeVisible();
  await expect(view(page).locator('.newer[data-on="true"]')).toHaveCount(0);
  await goTo(page, "Agents");
  await goTo(page, "Messages");
  await expect(topicRow(page, "Paint")).toBeVisible();
  await expect(answered).toHaveCount(0);
  hub.close();
});

test("a question on an issue is in the Inbox once, with its key, and leads to the issue (B150, W22)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "Blue or green?", toOwner));
    },
  });
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages");
  await goTo(page, "Inbox");
  await expect(row(page, "Blue or green?")).toContainText("RA-1");
  await openRow(page, "Blue or green?");
  // It opens as the issue itself, the conversation at the question (B181).
  const nav = "Nav asked you something here, and you have to answer it.";
  await expect(says(pane(page))).toHaveText(nav);
  await expect(pane(page).getByRole("heading", { name: "Rear cover" })).toBeVisible();
  await expect(pane(page).getByRole("list", { name: "Messages about this" })).toContainText(
    "Blue or green?",
  );
  await find(page, "RA-1");
  await expect(says(issue(page))).toHaveText(nav);
  // At the top it says so once, and the way from there is the form in the thread.
  await strip(issue(page)).getByRole("button", { name: "Answer" }).click();
  const answer = thread(page, "Blue or green?").getByRole("form", { name: "Your answer" });
  await expect(answer.getByRole("textbox")).toBeFocused();
  await answer.getByRole("textbox").fill("Green.");
  await answer.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(0), soon);
  await expect(says(issue(page))).not.toContainText("asked you");
  hub.close();
});

test("a message that only names the owner on an issue goes with one press at the top (B184, W21)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
    },
  });
  await open(page, "Rear cover");
  const above = strip(issue(page));
  await expect(above).toContainText("Nav wrote to you. Reply or mark it as read.", soon);
  await expect(above.locator(".sheet-turn")).toHaveText("New message");
  // The topic has the same button, for an issue with several.
  await expect(thread(page, "squeaks").getByRole("button", { name: "Mark as read" })).toBeVisible();
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1));
  await above.getByRole("button", { name: "Mark as read" }).click();
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(0), soon);
  await expect(issue(page).getByRole("heading", { name: "Rear cover" })).toBeFocused();
  await expect(above).not.toContainText("wrote to you");
  await expect(thread(page, "squeaks").getByRole("button", { name: "Mark as read" })).toHaveCount(
    0,
  );
  hub.close();
});

test("Approve waits for a question on the issue, and leads to it there (B150, W26)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const id = hub.issue("Rear cover");
      act(hub, "Builder", "claim", id);
      hub.agent("Builder", "discuss", on("RA-1", "Blue or green?", toOwner));
      act(hub, "Builder", "review", id, {
        ...{
          note: "It fits.",
          evidence: "Photos",
          verification: "Fitted twice",
          remaining: "None",
        },
        ...{ test: "Fit it", expected: "It closes" },
      });
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /Rear cover/);
  await expect(pane(page)).toContainText("Builder asked you something about this", soon);
  await pane(page).getByRole("button", { name: "Approve and close" }).click({ force: true });
  await expect(pane(page)).toContainText(
    "Builder asked you something about this. Answer that first, and then you can approve it.",
  );
  await expect(pane(page).getByRole("button", { name: "Answer it" })).toBeFocused();
  await pane(page).getByRole("button", { name: "Answer it" }).click();
  const answer = thread(page, "Blue or green?").getByRole("form", { name: "Your answer" });
  await expect(answer.getByRole("textbox")).toBeFocused();
  await answer.getByRole("textbox").fill("Green.");
  await answer.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(pane(page)).not.toContainText("Builder asked you something about this", soon);
  hub.close();
});

test("the owner moves a topic to the issue it names, and back (B150)", async ({ page }) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Front cover");
      hub.issue("Rear cover");
      ({ discussion: id } = hub.agent(
        ...(["Nav", "discuss"] as const),
        start("Hinges", "I'd use the brass hinge on RA-2.", news),
      ));
    },
  });
  await goTo(page, "Messages");
  await topicRow(page, "Hinges").click();
  const choose = async (name: string) => {
    await topic(page).getByRole("button", { name: "More for this topic" }).click();
    await topic(page).getByRole("button", { name, exact: true }).click();
  };
  await choose("Move to issue…");
  const form = topic(page).getByRole("form", { name: "Move to issue" });
  await expect(form.getByRole("combobox")).toHaveValue(/.+/);
  await expect(form.locator("option:checked")).toHaveText("RA-2 Rear cover");
  await form.getByRole("button", { name: "Move", exact: true }).click();
  await expect(topic(page)).toContainText("You moved this to RA-2 Rear cover");
  // It's on the issue with its title, its writer and its number, and no longer among the others.
  await topic(page).getByRole("button", { name: "Open RA-2" }).click();
  await expect(thread(page, "brass hinge")).toContainText("Hinges");
  await expect(thread(page, "brass hinge")).toContainText("Nav");
  const [entries] = hub.store.discussions(hub.id);
  expect(entries?.map((e) => [e.type, e.by.kind])).toEqual([
    ["start", "Agent"],
    ["move", "Owner"],
  ]);
  expect(entries?.[0]?.id).toBe(id);
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await choose("Move off RA-2");
  await expect(topic(page)).toContainText(
    "moved this back among the topics about the whole project",
  );
  await goTo(page, "Agents");
  await goTo(page, "Messages");
  await expect(topicRow(page, "Hinges").locator(".key")).toHaveCount(0);
  hub.close();
});

test("a question that names nobody comes to the owner once they have the issue (B150)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "Which hinge?", asks));
    },
  });
  await open(page, "Rear cover");
  await expect(thread(page, "Which hinge?")).toContainText("Nobody has answered yet");
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(0));
  await issue(page)
    .getByRole("combobox", { name: "Assignee", exact: true })
    .selectOption({ label: "You" });
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  await expect(says(issue(page))).toContainText("Nav asked you something here");
  await expect(thread(page, "Which hinge?").getByRole("button", { name: "Answer" })).toBeVisible();
  hub.close();
});

test("Messages says what is true when all there is stands on issues, or was read (B150, B148)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks."));
    },
  });
  await goTo(page, "Messages");
  await expect(view(page)).toContainText("No topics here", soon);
  await expect(view(page)).toContainText(
    "Everything your agents and you wrote so far is on an issue.",
  );
  await expect(view(page)).not.toContainText("Nobody has written");
  // Away from Messages first, or the new topic could open there and be the one to come back to.
  await goTo(page, "Issues");
  // Something for them on an issue, which they have read since.
  hub.agent("Nav", "discuss", on("RA-1", "The paint is here, @Owner."));
  hub.agent("Nav", "discuss", start("How we name files", "By date.", news));
  await open(page, "Rear cover");
  await expect(thread(page, "The paint is here")).toBeVisible(soon);
  await thread(page, "The paint is here").getByRole("button", { name: "Mark as read" }).click();
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(0), soon);
  // A narrow window opens no topic by itself, so none stands beside the list once it's wide.
  await page.setViewportSize({ width: 390, height: 844 });
  await goTo(page, "Messages");
  await showWhose(page, "For you");
  await expect(topics(page)).toHaveCount(0);
  await expect(view(page)).toContainText("Nothing new for you here.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(view(page)).toContainText(
    "You've read what was written to you. What is about an issue is on that issue.",
  );
  await expect(view(page)).not.toContainText("only written to each other");
  hub.close();
});

test("a search under For you says how many more there are, also when it finds some (B150, B148)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", start("Hinges", "Which hinge, @Owner?", news));
      hub.agent("Nav", "discuss", start("Suppliers", "The hinge maker closed.", news));
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks."));
    },
  });
  await goTo(page, "Messages");
  await showWhose(page, "For you");
  const search = view(page).getByRole("searchbox", { name: "Search messages" });
  await search.fill("hinge");
  await expect(topics(page)).toHaveCount(1);
  await expect(view(page)).toContainText("2 more topics match under All topics.");
  await view(page).getByRole("button", { name: "Show them" }).click();
  await expect(topics(page)).toHaveCount(3);
  await expect(view(page)).not.toContainText("under All topics");
  await expect(search).toHaveValue("hinge");
  hub.close();
});

test("a reply begun in Messages is still there after its topic went to an issue (B150)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      ({ discussion: id } = hub.agent("Nav", "discuss", start("Hinges", "Which hinge?", asks)));
      hub.agent("Nav", "discuss", start("Paint", "Matte.", news));
    },
  });
  await goTo(page, "Messages");
  await showWhose(page, "All topics");
  await topicRow(page, "Hinges").click();
  await topic(page).getByRole("textbox", { name: "Your reply" }).fill("The brass one, since");
  hub.agent("Nav", "discuss", { discussion: id, action: { type: "move", item: "RA-1" } });
  await expect(topic(page)).toContainText("moved this to", soon);
  await goTo(page, "Agents");
  await goTo(page, "Messages");
  await expect(topic(page).getByRole("textbox", { name: "Your reply" })).toHaveValue(
    "The brass one, since",
  );
  await open(page, "Rear cover");
  await expect(thread(page, "Which hinge?").getByRole("textbox")).toHaveValue(
    "The brass one, since",
  );
  hub.close();
});
