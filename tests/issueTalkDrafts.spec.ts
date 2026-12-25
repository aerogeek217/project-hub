import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane } from "./fixtures/inbox";
import { topic } from "./fixtures/messages";
import { entry, goTo, issue, issueRow, needYou } from "./fixtures/nav";

/* What the owner has typed on an issue and not sent is never lost: it's one reply for each topic,
   wherever that shows, and goes along when the topic or the issue goes elsewhere (B150, W28). */
const soon = { timeout: 15_000 };
type Hub = Awaited<ReturnType<typeof openHub>>;
const talk = (page: Page) => issue(page).locator('details[data-fold="Messages"]');
const thread = (page: Page, says: string | RegExp) =>
  talk(page).locator(".here-list > li").filter({ hasText: says });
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
  const inbox = pane(page).getByRole("textbox");
  await inbox.fill("Green, I");
  // The same button for the same question, and what it's for goes along too.
  await expect(pane(page).getByRole("button", { name: "Answer", exact: true })).toBeVisible();
  await pane(page).getByRole("checkbox", { name: "This answers the question" }).uncheck();
  await expect(pane(page).getByRole("button", { name: "Reply", exact: true })).toBeVisible();
  await pane(page).getByRole("button", { name: "Open the issue" }).click();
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
  await here.getByRole("button", { name: "Open in Messages" }).count();
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(inbox).toHaveValue("Green");
  await pane(page).getByRole("button", { name: "Answer", exact: true }).click();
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
  await talk(page).locator(":scope > summary").click();
  await box(page).getByRole("textbox").fill("Ask for a thicker one");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog", { name: "Search" });
  await search.getByRole("combobox").fill("RA-2");
  await search
    .getByRole("option", { name: /Back lid/ })
    .first()
    .click();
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
    if ((await talk(page).getAttribute("open")) === null)
      await talk(page).locator(":scope > summary").click();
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
  const says = talk(page).getByRole("status");
  await box(page).getByRole("textbox").fill("The paint is here");
  await box(page).getByRole("button", { name: "Send" }).click();
  await expect(says.last()).toHaveText("Your message was sent.");
  await expect(box(page).getByRole("textbox")).toBeFocused();
  await expect(box(page).getByRole("textbox")).toHaveValue("");
  await page.keyboard.type("And");
  await expect(says.last()).toHaveText("");
  await talk(page).getByRole("button", { name: "Reply: “It squeaks.”" }).click();
  await page.keyboard.type("Oil it");
  await thread(page, "It squeaks.").getByRole("button", { name: "Reply", exact: true }).click();
  await expect(says.last()).toHaveText("Your reply was sent.");
  await expect(talk(page).getByRole("button", { name: "Reply: “It squeaks.”" })).toBeFocused();
  hub.close();
});
