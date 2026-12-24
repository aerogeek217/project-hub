import { expect, type Page, test } from "@playwright/test";
import { fold, issue, openProject, projectLink, projectLinks, view } from "./fixtures/nav";

/* Discussions in a project (PH-12), in the browser demo with synthetic data. */
const visit = (page: Page, name: string) => projectLinks(page).getByRole("link", { name }).click();
const thread = (page: Page, subject: string) =>
  view(page).getByRole("region", { name: subject, exact: true });
const message = (page: Page, n: number) =>
  view(page).getByRole("article", { name: `Message ${n}`, exact: true });
type Row = { projectId: string; entries: { id: string; revision: number }[] };
type Demo = { discussions: Row[]; projects: { id: string; history: { work?: unknown }[] }[] };
const stored = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("hub.demo.v2") ?? "{}")) as Promise<Demo>;
/** Adds an entry to the only discussion, as another participant would. */
const say = (page: Page, entry: object) =>
  page.evaluate((entry) => {
    const data = JSON.parse(localStorage.getItem("hub.demo.v2") as string);
    const { entries } = data.discussions[0];
    const id = crypto.randomUUID();
    const at = new Date().toISOString();
    entries.push({ id, revision: entries.length + 1, at, to: entries[0].id, ...entry });
    localStorage.setItem("hub.demo.v2", JSON.stringify(data));
    return id;
  }, entry);
const agent = (name: string) => ({ kind: "Agent", name, grant: `g-${name}`, session: "s1" });
const subject = "Who owns the airspeed signal?";

async function ask(page: Page, project = "Pocket Synth") {
  await page.goto("/");
  await openProject(page, project);
  await visit(page, "Discussions");
  const d = view(page);
  await expect(d).toContainText("No discussions yet");
  await d.getByRole("button", { name: "New discussion" }).click();
  const form = d.getByRole("form", { name: "New discussion" });
  await expect(form).toContainText("Who can read it: you, and any agent with access");
  await form.getByLabel("Addressed to").selectOption("An agent");
  await form.getByLabel("Agent's name").fill("Systems");
  await form.getByLabel("Subject").fill(subject);
  await form.getByLabel("Message", { exact: true }).fill("Which units, and how often?");
  await form.getByRole("button", { name: "Start discussion" }).click();
  await expect(thread(page, subject)).toBeVisible();
}
/** Opens the discussion again after the page was reloaded. */
async function again(page: Page) {
  await page.reload();
  await openProject(page, "Pocket Synth");
  await visit(page, "Discussions");
  await view(page).getByRole("list", { name: "Discussions" }).getByRole("button").first().click();
}

test("a question goes from open to answered to resolved, and back (PH-12)", async ({ page }) => {
  await ask(page);
  const t = thread(page, subject);
  await expect(t).toContainText("Question · Open · to Systems (agent)");
  const first = await say(page, {
    type: "reply",
    by: agent("Systems"),
    body: "Systems, in knots.",
  });
  await say(page, {
    type: "reply",
    by: agent("Flight"),
    body: "<img src=x onerror=alert(1)> At 50 Hz?",
    to: first,
  });
  await again(page);
  await expect(t.getByRole("article")).toHaveCount(3);
  await expect(message(page, 2)).toContainText("#2 · Systems (agent, s1)");
  await expect(message(page, 2)).toContainText("replying to #1, Owner");
  await expect(message(page, 3)).toContainText("replying to #2, Systems (agent, s1)");
  // An agent's text stays text.
  await expect(message(page, 3)).toContainText("<img src=x onerror=alert(1)>");
  await expect(t.locator("img")).toHaveCount(0);

  // Seen, answered and resolved are three things.
  await message(page, 2).getByRole("button", { name: "Mark as seen" }).click();
  await expect(message(page, 2)).toContainText("Seen by Owner");
  await expect(message(page, 2).getByRole("button", { name: "Mark as seen" })).toHaveCount(0);
  await expect(message(page, 1).getByRole("button", { name: "Mark as seen" })).toHaveCount(0);
  await expect(t).toContainText("Question · Open");
  await message(page, 3).getByRole("button", { name: "Reply", exact: true }).click();
  const reply = t.getByRole("form", { name: "Reply" });
  const box = reply.getByLabel("Reply to #3, Flight (agent, s1)");
  await expect(box).toBeFocused();
  await box.fill("Yes, 50 Hz.");
  await reply.getByLabel("This answers it").check();
  await reply.getByRole("button", { name: "Post reply" }).click();
  await expect(message(page, 4)).toContainText("replying to #3");
  await expect(message(page, 4)).toContainText("Answer");
  await expect(reply.getByRole("textbox")).toHaveValue("");
  await expect(t).toContainText("Question · Answered, not resolved");

  await t.getByRole("button", { name: "Resolve with an answer" }).click();
  const resolve = t.getByRole("form", { name: "Resolve" });
  await resolve.getByLabel("Answer", { exact: true }).fill("Systems, in knots at 50 Hz");
  await resolve.getByLabel("Why").fill("It already publishes it");
  await resolve.getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(t).toContainText("Question · Resolved");
  await expect(t).toContainText("Answer by Owner");
  await expect(t).toContainText("adopts #4");

  await t.getByRole("button", { name: "Reopen" }).click();
  const reopen = t.getByRole("form", { name: "Reopen" });
  await reopen.getByLabel("Reason").fill("The rate is wrong");
  await reopen.getByRole("button", { name: "Reopen" }).click();
  await expect(t).toContainText("Question · Open");
  await again(page);
  await t.getByText("Earlier outcomes (1)").click();
  await expect(t).toContainText("Systems, in knots at 50 Hz");
  await expect(t).toContainText("Reopened by Owner");
  await expect(t).toContainText("The rate is wrong");
  await page.screenshot({ path: "test-results/discussion.png", fullPage: true });
});

test("an outcome never misses a reply written meanwhile (PH-12)", async ({ page }) => {
  await ask(page);
  const t = thread(page, subject);
  await t.getByRole("button", { name: "Resolve with an answer" }).click();
  const form = t.getByRole("form", { name: "Resolve" });
  await form.getByLabel("Answer", { exact: true }).fill("Flight");
  await form.getByLabel("Why").fill("Nobody else asked");
  await say(page, { type: "reply", by: agent("Systems"), body: "It is ours." });
  await form.getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(form.getByRole("alert")).toContainText("since you read it");
  // The reply is there to read, and the text typed is kept.
  await expect(message(page, 2)).toContainText("It is ours.");
  await expect(form.getByLabel("Answer", { exact: true })).toHaveValue("Flight");
  await form.getByLabel("Answer", { exact: true }).fill("Systems");
  await form.getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(t).toContainText("Question · Resolved");
});

test("a follow-up is made once and leads back to its discussion (PH-12)", async ({ page }) => {
  await ask(page, "Macro Pad");
  const t = thread(page, subject);
  await t.getByRole("button", { name: "Create a follow-up" }).click();
  const form = t.getByRole("form", { name: "Create a follow-up" });
  await expect(form.getByLabel("Title", { exact: true })).toHaveValue(subject);
  await form.getByLabel("Title", { exact: true }).fill("Publish airspeed");
  const create = form.getByRole("button", { name: "Create item" });
  await create.dblclick();
  const work = t.getByRole("region", { name: "Linked work" });
  await expect(work.getByRole("listitem")).toHaveCount(1);
  await expect(work).toContainText("follow-up created by Owner");
  const made = (await stored(page)).projects.flatMap((p) => p.history.flatMap((h) => h.work ?? []));
  expect(made.filter((w) => JSON.stringify(w).includes("Publish airspeed"))).toHaveLength(1);

  // An item that exists is linked, and is not changed by it.
  await t.getByRole("button", { name: "Link an item" }).click();
  const link = t.getByRole("form", { name: "Link an item" });
  const options = await link.getByLabel("Item").locator("option").allTextContents();
  expect(options.join()).not.toContain("Publish airspeed");
  const before = JSON.stringify((await stored(page)).projects);
  await link.getByLabel("Item").selectOption({ index: 1 });
  await link.getByRole("button", { name: "Link", exact: true }).click();
  await expect(work.getByRole("listitem")).toHaveCount(2);
  expect(JSON.stringify((await stored(page)).projects)).toBe(before);

  // To the item, which lies over the discussion it came from and leads back to it.
  await work.getByRole("button", { name: /Publish airspeed/ }).click();
  await fold(page, "Discussions");
  const from = issue(page).getByRole("list", { name: "Discussions of this item" });
  await expect(from).toContainText("This item was created from it · Open");
  await from.getByRole("button", { name: subject }).click();
  await expect(issue(page)).toHaveCount(0);
  await expect(thread(page, subject)).toBeVisible();
  // From another page it leads there too, and Back returns to the item as it was.
  await projectLink(page, "All work");
  await view(page).locator(".ticket", { hasText: "Publish airspeed" }).click();
  await fold(page, "Discussions");
  await from.getByRole("button", { name: subject }).click();
  await expect(issue(page)).toHaveCount(0);
  await expect(thread(page, subject)).toBeVisible();
  await view(page).getByRole("button", { name: "Back", exact: true }).click();
  await expect(from).toBeVisible();
  await expect(issue(page).getByRole("heading", { level: 2 })).toBeFocused();
});

test("a save that could not be confirmed is sent again without a second copy (PH-12)", async ({
  page,
}) => {
  await ask(page);
  const t = thread(page, subject);
  /** The next save is stored, and then its confirmation is lost. */
  const lose = () =>
    page.evaluate(() => {
      const { setItem } = Storage.prototype;
      Storage.prototype.setItem = function (key, value) {
        Storage.prototype.setItem = setItem;
        setItem.call(this, key, value);
        throw Error("Lost");
      };
    });
  const reply = t.getByRole("form", { name: "Reply" });
  await reply.getByLabel("Reply").fill("In knots, please.");
  await lose();
  await reply.getByRole("button", { name: "Post reply" }).click();
  await expect(reply.getByRole("alert")).toContainText("it is saved only once");
  await expect(reply.getByLabel("Reply")).toHaveValue("In knots, please.");
  await reply.getByRole("button", { name: "Post reply" }).click();
  await expect(reply.getByLabel("Reply")).toHaveValue("");
  await expect(t.getByRole("article")).toHaveCount(2);

  await t.getByRole("button", { name: "Create a follow-up" }).click();
  const form = t.getByRole("form", { name: "Create a follow-up" });
  await lose();
  await form.getByRole("button", { name: "Create item" }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  await form.getByRole("button", { name: "Create item" }).click();
  await expect(form).toHaveCount(0);
  await expect(t.getByRole("region", { name: "Linked work" }).getByRole("listitem")).toHaveCount(1);
  await projectLinks(page).getByRole("link", { name: "All work (1 open)" }).click();
  await expect(view(page).locator(".ticket")).toHaveCount(1);
});

test("search, filters and a message link find a message again (PH-12)", async ({ page }) => {
  await ask(page);
  const t = thread(page, subject);
  const d = view(page);
  const id = await say(page, { type: "reply", by: agent("Systems"), body: "Ours, in knots." });
  const root = (await stored(page)).discussions[0]?.entries[0]?.id;
  await again(page);
  await message(page, 2).getByRole("button", { name: "Copy link" }).click();
  await expect(t.getByRole("status")).toContainText("#2");
  // Another discussion refers to that message.
  await d.getByRole("button", { name: "New discussion" }).click();
  const form = d.getByRole("form", { name: "New discussion" });
  await form.getByLabel("Type").selectOption("update");
  await form.getByLabel("Subject").fill("Units settled");
  await form
    .getByLabel("Message", { exact: true })
    .fill(`See hub:discussion/${root}/${id} and https://example.invalid`);
  await form.getByRole("button", { name: "Start discussion" }).click();
  const update = thread(page, "Units settled");
  await expect(update).toContainText("Update · For information");
  await expect(update.getByRole("button", { name: "Resolve with an answer" })).toHaveCount(0);
  await expect(update.getByRole("link")).toHaveCount(0);
  await update.getByRole("button", { name: `#2 in ${subject}` }).click();
  await expect(message(page, 2)).toBeFocused();

  const list = d.getByRole("list", { name: "Discussions" });
  await expect(list.getByRole("button")).toHaveCount(2);
  await d.getByLabel("Show").selectOption("Open");
  await expect(list.getByRole("button")).toHaveText([
    new RegExp(`^${subject.replace("?", "\\?")}`),
  ]);
  await d.getByLabel("Show").selectOption("All");
  await d.getByLabel("Type").selectOption("Update");
  await expect(list.getByRole("button")).toHaveText([/^Units settled/]);
  await d.getByLabel("Type").selectOption("All types");
  const search = d.getByLabel("Search discussions");
  await search.fill("ours KNOTS");
  await expect(list.getByRole("button")).toHaveText([/#2 Systems \(agent, s1\): Ours, in knots\./]);
  await search.fill("nothing like it");
  await expect(d).toContainText("No discussions match.");
  // The link works in the search field too.
  await search.fill(`hub:discussion/${root}/${id}`);
  await list.getByRole("button").click();
  await expect(message(page, 2)).toBeFocused();
});

test("a narrow window shows the open discussion first (PH-12)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ask(page);
  const list = view(page).getByRole("list", { name: "Discussions" });
  const top = async (l: typeof list) => (await l.boundingBox())?.y ?? 0;
  expect(await top(thread(page, subject))).toBeLessThan(await top(list));
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wide).toBeLessThanOrEqual(0);
  await page.screenshot({ path: "test-results/discussion-narrow.png", fullPage: true });
});

test("what an agent writes appears while the page is open, and a draft stays (PH-13)", async ({
  page,
}) => {
  const { defaults } = await import("../packages/contracts/preferences");
  const id = "a1300000-0000-4000-8000-000000000001";
  const at = "2026-12-21T14:00:00.000Z";
  const fields = { title: "Radio", categories: [], tags: [], status: "Active", brief: "" };
  const project = {
    ...fields,
    id: "radio",
    key: "RA",
    revision: 1,
    priority: "Normal",
    locations: [],
    history: [{ revision: 1, at, actor: "Owner", before: null, after: fields }],
  };
  const start = {
    id,
    revision: 1,
    at,
    by: { kind: "Owner" },
    type: "start",
    kind: "question",
    subject,
    body: "Which units?",
    to: null,
    audience: "project",
  };
  await page.addInitScript(
    ({ project, start, prefs }) => {
      const entries: unknown[] = [start];
      let changes = 0;
      Object.assign(window, {
        agentWrites: (entry: unknown) => {
          entries.push(entry);
          changes++;
        },
        portfolio: {
          list: async () => ({ version: 2, projects: [project] }),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
          usage: async () => 0,
          discover: async () => ({ kind: "watches", roots: [] }),
          inbox: async () => ({ state: { pending: [] } }),
          access: async () => ({ grants: [], events: [], changes }),
          discuss: async () => ({ ok: true, discussions: [[...entries]] }),
        },
      });
    },
    { project, start, prefs: defaults() },
  );
  await page.goto("/");
  await openProject(page, "Radio");
  await visit(page, "Discussions");
  await view(page).getByRole("list", { name: "Discussions" }).getByRole("button").click();
  const t = thread(page, subject);
  await t.getByRole("button", { name: "Reply" }).first().click();
  const draft = t.getByRole("textbox", { name: "Reply" });
  await draft.fill("I think it is");
  await page.evaluate(
    (entry) => (window as unknown as { agentWrites(e: unknown): void }).agentWrites(entry),
    {
      id: "a1300000-0000-4000-8000-000000000002",
      revision: 2,
      at,
      by: agent("Systems"),
      type: "reply",
      body: "Knots, twice a second.",
      to: id,
      answer: true,
    },
  );
  await expect(message(page, 2)).toContainText("Knots, twice a second.", { timeout: 15_000 });
  await expect(message(page, 2)).toContainText("Systems (agent, s1)");
  await expect(draft).toHaveValue("I think it is");
  await expect(draft).toBeFocused();
});
