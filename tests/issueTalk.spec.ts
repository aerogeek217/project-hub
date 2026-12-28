import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { allSaid, entry, fold, goTo, issue, issueRow, needYou, says } from "./fixtures/nav";

/* Talk on an issue in its panel (B150, B181, W28), with a synthetic catalog and Hub's real rules. */
const soon = { timeout: 15_000 };
type Hub = Awaited<ReturnType<typeof openHub>>;
type Reply = { [key: string]: unknown } & { said?: { body: string }[] };
const talk = (page: Page) => issue(page).getByRole("region", { name: "Conversation" });
/** Beside its heading: what is open in it or new. */
const note = (page: Page) => talk(page).locator(":scope > header .ip-dim");
const showAll = (page: Page) => talk(page).getByRole("button", { name: /^Show (it|all \d+)$/ });
const threads = (page: Page) => talk(page).getByRole("list", { name: "Messages about this" });
/** One topic, by something that is said in it. */
const thread = (page: Page, words: string | RegExp) =>
  threads(page).locator(":scope > li").filter({ hasText: words });
const box = (page: Page) => talk(page).getByRole("form", { name: "Write about this issue" });
/** An agent writes about an issue by its key. */
const on = (item: string, body: string, more: object = {}) => ({
  action: { type: "start", item, body, ...more },
});
const asks = { kind: "question" };
const toOwner = { ...asks, to: { kind: "Owner" } };
const answers = (discussion: string, body: string, more: object = {}) => ({
  discussion,
  action: { type: "reply", to: null, body, ...more },
});
const report = (hub: Hub, name: string, operation: string, id: string, more: object = {}) =>
  hub.agent(name, operation, {
    ...{ id, expectedRevision: hub.list().projects[0]?.revision, ...more },
  }) as unknown as Reply;
async function open(page: Page, title: string) {
  await goTo(page, "Issues");
  await issueRow(page, title).click();
  await expect(issue(page).getByRole("heading", { name: title })).toBeVisible();
}
const grants = [{ name: "Builder" }, { name: "Nav" }];

test("the owner reads a question on the issue and answers it there, and whoever asked hears it (B150, W28)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover");
      report(hub, "Builder", "claim", id);
      hub.agent("Nav", "discuss", on("RA-1", "The hinge is out of stock."));
      hub.agent("Builder", "discuss", on("RA-1", "Blue or green?", toOwner));
    },
  });
  await open(page, "Rear cover");
  // The latest shows with the box to write in, and the rest is one press away, in the order of time.
  await expect(note(page)).toHaveText("1 open");
  await expect(talk(page).locator(".sheet-last")).toContainText("Blue or green?");
  await expect(box(page).getByRole("textbox")).toBeInViewport({ ratio: 1 });
  await showAll(page).click();
  await expect(threads(page).locator(":scope > li")).toHaveText([
    /The hinge is out of stock\./,
    /Blue or green\?/,
  ]);
  const question = thread(page, "Blue or green?");
  await expect(question).toContainText("Builder");
  // That it waits for them stands once, at the top (W26).
  await expect(says(issue(page))).toHaveText(
    "Builder asked you something here, and you haven't answered yet.",
  );
  await expect(threads(page)).not.toContainText("Waiting");
  await question.getByRole("button", { name: "Answer: “Blue or green?”", exact: true }).click();
  const form = question.getByRole("form", { name: "Your answer" });
  await expect(form.getByRole("textbox")).toBeFocused();
  await form.getByRole("textbox").fill("Blue, like the front.");
  await form.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(question).toContainText("Blue, like the front.");
  await expect(question).toContainText("Answered");
  await expect(says(issue(page))).not.toContainText("asked you", soon);
  await expect(form).toHaveCount(0);
  await expect(note(page)).toHaveCount(0);
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(0), soon);
  // The agent hears it as it reports, without asking for it, and the owner's words come first.
  const next = report(hub, "Builder", "progress", id, { note: "Going on" });
  expect(next.said).toMatchObject([
    { kind: "answer", body: "Blue, like the front.", by: { kind: "Owner" } },
    { kind: "message", body: "The hinge is out of stock.", by: { kind: "Agent", name: "Nav" } },
  ]);
  hub.close();
});

test("what the owner writes on an issue reaches whoever has it, and says who that is (B150, W28)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover");
      hub.issue("Front cover");
      report(hub, "Builder", "claim", id);
    },
  });
  await open(page, "Rear cover");
  // Nothing is there yet but the box, without anything to open first (B181).
  await expect(showAll(page)).toHaveCount(0);
  await expect(box(page)).toContainText("Builder will see this.");
  const text = box(page).getByRole("textbox");
  await text.fill("Use the short screws.");
  await box(page).getByRole("button", { name: "Send" }).click();
  await expect(talk(page).locator(".sheet-last")).toContainText("Use the short screws.");
  await showAll(page).click();
  await expect(thread(page, "Use the short screws.")).toContainText("You");
  await expect(text).toHaveValue("");
  await expect(note(page)).toHaveCount(0);
  await text.fill("Which screws did you take?");
  await box(page).getByRole("checkbox", { name: "I need an answer" }).check();
  await box(page).getByRole("button", { name: "Send" }).click();
  await expect(thread(page, "Which screws")).toContainText("Waiting for Builder to answer");
  await expect(note(page)).toHaveText("1 open");
  await expect(box(page).getByRole("checkbox")).not.toBeChecked();
  const { said } = report(hub, "Builder", "progress", id, { note: "Going on" });
  expect(said?.map((one) => one.body).sort()).toEqual([
    "Use the short screws.",
    "Which screws did you take?",
  ]);
  // Its answer shows here by itself, below the question.
  const { discussions } = hub.agent("Builder", "discussions", { waiting: true }) as unknown as {
    discussions: { id: string }[];
  };
  hub.agent(
    "Builder",
    "discuss",
    answers(discussions[0]?.id ?? "", "The short ones.", { answer: true }),
  );
  await expect(thread(page, "Which screws")).toContainText("The short ones.", soon);
  await expect(thread(page, "Which screws")).toContainText("Answered");

  // Where nobody has the issue yet, it says so.
  await open(page, "Front cover");
  await expect(box(page)).toContainText(
    "Nobody is working on this right now. The agent that takes it on will see what you write.",
  );
  await box(page).getByRole("checkbox").check();
  await expect(box(page)).toContainText("Any agent in this project can answer this.");
  hub.close();
});

test("a long talk shows what is open and the latest, and the rest when it's asked for (B150)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "Which hinge?", asks));
      for (let n = 1; n <= 9; n++) hub.agent("Nav", "discuss", on("RA-1", `Remark ${n}.`));
      const { discussion } = hub.agent("Nav", "discuss", on("RA-1", "A long one."));
      for (let n = 1; n <= 6; n++)
        hub.agent("Builder", "discuss", answers(discussion, `Reply ${n}.`));
      // They have read all of it.
      for (const [first, ...more] of hub.store.discussions(hub.id))
        if (first)
          hub.discuss({
            ...{ type: "seen", projectId: hub.id, discussion: first.id },
            revision: more.at(-1)?.revision ?? first.revision,
          });
    },
  });
  await open(page, "Rear cover");
  await expect(note(page)).toHaveText("1 open");
  await showAll(page).click();
  const rows = threads(page).locator(":scope > li");
  await expect(rows).toHaveText([/Which hinge\?/, /Remark 8\./, /Remark 9\./, /A long one\./]);
  const last = thread(page, "A long one.");
  await expect(last).toContainText("Reply 5.");
  await expect(last).not.toContainText("Reply 4.");
  await last.getByRole("button", { name: "Show 4 more replies" }).click();
  await expect(last).toContainText("Reply 1.");
  await talk(page).getByRole("button", { name: "Show 7 older" }).click();
  await expect(rows).toHaveCount(11);
  await expect(rows.nth(1)).toContainText("Remark 1.");
  await expect(rows.nth(1).getByRole("listitem").first()).toBeFocused();
  hub.close();
});

test("what agents wrote on an issue is read once the owner has seen it there (B150)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const action = { type: "start", item: hub.issue("Rear cover"), body: "Is the hinge here?" };
      const command = { requestId: crypto.randomUUID(), projectId: hub.id, discussion: null };
      hub.discuss({ type: "write", command: { ...command, action } });
      hub.agent("Nav", "discuss", answers(command.requestId, "The hinge is out of stock."));
    },
  });
  await goTo(page, "Agents");
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages, 1 for you", soon);
  await open(page, "Rear cover");
  await expect(note(page)).toHaveText("1 new");
  await expect(talk(page).locator(".sheet-last")).toContainText("New");
  await showAll(page).click();
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages", soon);
  // It stays where it is while they are here.
  await expect(thread(page, "The hinge")).toBeVisible();
  hub.close();
});

test("nothing moves under what the owner writes, and a reply waits for what came meanwhile (B141, B150)", async ({
  page,
}) => {
  let asked = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      asked = hub.agent("Nav", "discuss", on("RA-1", "Which hinge?", asks)).discussion;
    },
  });
  await open(page, "Rear cover");
  await showAll(page).click();
  const text = box(page).getByRole("textbox");
  await text.fill("Take the");
  const place = async () => Math.round((await text.boundingBox())?.y ?? 0);
  const before = await place();
  hub.agent("Builder", "discuss", on("RA-1", "I have two hinges."));
  await expect(thread(page, "two hinges")).toBeVisible(soon);
  expect(Math.abs((await place()) - before)).toBeLessThanOrEqual(1);
  await expect(text).toBeFocused();
  await expect(text).toHaveValue("Take the");
  // A reply waits until they have read what came while they wrote it.
  const question = thread(page, "Which hinge?");
  await question.getByRole("button", { name: "Reply" }).click();
  await question.getByRole("textbox").fill("The brass one");
  hub.agent("Nav", "discuss", answers(asked, "Or the steel one?"));
  await expect(question).toContainText("Or the steel one?", soon);
  await question.getByRole("button", { name: "Reply" }).click();
  await expect(question.getByRole("alert")).toHaveText(
    "Nav wrote more while you were writing, so your reply hasn't been sent yet. Read that first, then press Reply again.",
  );
  await question.getByRole("button", { name: "Reply" }).click();
  await expect(question.getByRole("alert")).toHaveCount(0);
  await expect(question.getByRole("textbox")).toHaveCount(0);
  await expect(question).toContainText("The brass one");
  // Closed and opened again, what they typed is still there.
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await issueRow(page, "Rear cover").click();
  await expect(text).toHaveValue("Take the");
  hub.close();
});

test("a question with choices stands in Messages, and only there (B150, W26)", async ({ page }) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover");
      report(hub, "Builder", "claim", id);
      report(hub, "Builder", "decide", id, {
        ...{ question: "Blue or green?", why: "The front has both", default: "Blue" },
        options: [{ title: "Blue" }, { title: "Green" }],
        recommend: 0,
      });
    },
  });
  await open(page, "Rear cover");
  await expect(issue(page).getByText("Blue or green?", { exact: true })).toHaveCount(1);
  await expect(issue(page).getByRole("radio")).toHaveCount(3);
  hub.close();
});

test("talk about a step or about merged work leads to the issue that has it (B150)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const id = hub.issue("Rear cover");
      report(hub, "Builder", "claim", id);
      const expectedRevision = () => hub.list().projects[0]?.revision;
      const step = { parent: id, title: "Hinge", expectedRevision: expectedRevision() };
      hub.agent("Builder", "task", step);
      const found = { title: "Back lid bends", scope: "s", acceptance: "a", dependencies: [] };
      const filed = { ...found, expectedRevision: expectedRevision() };
      const { key, id: other } = hub.agent("Nav", "issue", filed) as unknown as {
        [key: string]: string;
      };
      hub.agent("Nav", "discuss", on(key ?? "", "It bends in the middle."));
      const request = { projectId: hub.id, expectedRevision: expectedRevision() };
      const action = { type: "triage", id: other, outcome: "merge", into: id, note: "The same" };
      hub.work({ ...request, requestId: crypto.randomUUID(), action });
    },
  });
  await open(page, "Rear cover");
  await showAll(page).click();
  await expect(thread(page, "It bends in the middle.")).toBeVisible();
  await (await fold(page, "Agent subtasks")).getByRole("button", { name: "Hinge" }).click();
  await expect(issue(page).getByRole("heading", { name: "Hinge" })).toBeVisible();
  await allSaid(issue(page));
  await expect(talk(page)).toContainText("Messages about this are on RA-1 Rear cover");
  await expect(box(page)).toHaveCount(0);
  await talk(page).getByRole("button", { name: "RA-1 Rear cover" }).click();
  await expect(issue(page).getByRole("heading", { name: "Rear cover" })).toBeVisible();
  hub.close();
});

test("a topic that is shared says who else reads the reply (B150, PH-14)", async ({ page }) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const other = hub.add("Air data", "AD");
      hub.issue("Rear cover");
      const { discussion } = hub.agent("Nav", "discuss", on("RA-1", "Which bus?", toOwner));
      const action = { type: "share", guest: { project: other, name: null }, from: discussion };
      const command = { projectId: hub.id, discussion, action: { ...action, seen: 1 } };
      hub.discuss({ type: "write", command: { requestId: crypto.randomUUID(), ...command } });
    },
  });
  await open(page, "Rear cover");
  await showAll(page).click();
  const topic = thread(page, "Which bus?");
  await expect(topic).toContainText("Every agent in Radio and Air data can read this.");
  await topic.getByRole("button", { name: "Answer: “Which bus?”", exact: true }).click();
  await topic.getByRole("textbox").fill("The first one.");
  await topic.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(topic).toContainText("Answered");
  hub.close();
});
