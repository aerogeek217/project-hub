import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { leave } from "./fixtures/idea-page";
import { pane as inboxPane, rows as inboxRows, openRow } from "./fixtures/inbox";
import { says, start } from "./fixtures/messages";
import {
  edit,
  entry,
  expectNeedYou,
  expectStatus,
  fold,
  goTo,
  issue,
  issueRow,
  moreFields,
  needYou,
  newTask,
  openPart,
  openProject,
  projectLink,
  projectLinks,
  ready,
  strip,
  view,
  writeBox,
} from "./fixtures/nav";

/* The display keeps up with what is saved, whoever saves it (B141, W21). */

/** About a second, with room for a busy machine. The question every four seconds is slower. */
const soon = { timeout: 1500 };
const toOwner = { to: { kind: "Owner" } };
type Hub = Awaited<ReturnType<typeof openHub>>;
/** With nobody connected to sort them, reports come to the owner (B129). */
const alone = (hub: Hub) => {
  hub.grants = [];
  hub.issue("Filter sweep");
};
/** An agent takes work and says how far it is. */
function progress(hub: Hub, id: string, note: string, agent = "Scout") {
  const revision = () => hub.list().projects[0]?.revision;
  const item = hub
    .list()
    .projects[0]?.history.slice()
    .reverse()
    .find((e) => {
      return e.work && "item" in e.work && e.work.item.id === id;
    })?.work;
  const free = !(item && "item" in item && item.item.lease);
  if (free) hub.agent(agent, "claim", { id, expectedRevision: revision() });
  hub.agent(agent, "progress", { id, note, expectedRevision: revision() });
}
/** The title in the form for a new requirement, on the open project. */
async function requirement(page: Page) {
  const wants = await openPart(page, "Requirements");
  await wants.getByRole("button", { name: "Add requirement", exact: true }).click();
  return view(page).getByRole("textbox", { name: "Title" });
}
/** What a page offers while the owner is in it, where a row that came by itself would move others. */
const newer = (page: Page) => view(page).getByRole("button", { name: "Show new changes" });
const until = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("what an agent saves is on screen within about a second, on every page", async ({ page }) => {
  const hub = await openHub(page, { before: alone });
  await ready(page);
  // Several in a row, so that none is there by luck, just as Hub asked.
  for (const [n, title] of ["Softer attack", "Longer release", "Warmer reverb"].entries()) {
    hub.report(title);
    await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(n + 1), soon);
    await expect(inboxRows(page).filter({ hasText: title })).toBeVisible(soon);
    await until(700);
  }
  await goTo(page, "Issues");
  await leave(page);
  for (const title of ["Hum at 50 Hz", "Click on start"]) {
    hub.report(title);
    await expect(issueRow(page, title)).toBeVisible(soon);
    await until(700);
  }
  await openProject(page, "Radio");
  await leave(page);
  for (const n of [6, 7]) {
    hub.report(`Report ${n}`);
    await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(n), soon);
    await expect(projectLinks(page)).toContainText(`Issues (${n + 1} open)`, soon);
    await until(700);
  }
  hub.close();
});

test("what is said in Messages is in the menu, and with the issue it is about, as soon", async ({
  page,
}) => {
  let topic = "";
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      id = hub.issue("Filter sweep");
      topic = hub.agent("App", "discuss", start("Which bus?", "CAN or ARINC?")).discussion;
    },
  });
  await ready(page);
  // Away from the Inbox, which would open what is for the owner and so read it.
  await goTo(page, "Agents");
  const menu = entry(page, "Messages");
  await expect(menu).toHaveAccessibleName("Messages, agents wrote to each other");
  for (const n of [2, 3]) {
    hub.agent("Nav", "discuss", says(topic, `Thought ${n} for you, @Owner`));
    await expect(menu).toHaveAccessibleName(`Messages, ${n - 1} for you`, soon);
  }

  await goTo(page, "Issues");
  await issueRow(page, "Filter sweep").click();
  const messages = issue(page).getByRole("button", { name: "Show it", exact: true });
  await expect(issue(page).getByRole("heading", { name: "Filter sweep" })).toBeVisible();
  await expect(messages).toHaveCount(0);
  hub.agent("App", "discuss", { discussion: topic, action: { type: "link", item: id } });
  await expect(messages).toBeVisible(soon);
  await messages.click();
  const list = issue(page).getByRole("list", { name: "Topics about this" });
  await expect(list).toContainText("Which bus?");
  // How it stands there shows as well, which changes nothing in the project.
  const requestId = crypto.randomUUID();
  const action = { type: "resolve", text: "CAN", rationale: "It fits", seen: 4 };
  const command = { requestId, projectId: hub.id, discussion: topic, action };
  expect(hub.discuss({ type: "write", command })).toMatchObject({ ok: true });
  await expect(list).toContainText("Closed", soon);
  hub.close();
});

test("what is said is read a few times a second at most, and only where something was", async ({
  page,
}) => {
  let other = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      other = hub.add("Air data", "AD");
      hub.issue("Filter sweep");
    },
  });
  const { waiting } = hub;
  let asked = 0;
  hub.waiting = () => {
    asked++;
    return waiting();
  };
  await ready(page);
  await until(1200);
  asked = 0;
  hub.reads.length = 0;
  // Writes that say nothing in Messages ask for nothing there.
  for (let n = 0; n < 15; n++) {
    hub.report(`Report ${n}`);
    await until(100);
  }
  await until(600);
  expect(asked).toBe(0);
  expect(hub.reads).toEqual([]);
  for (let n = 0; n < 20; n++) {
    hub.agent("App", "discuss", start(`Topic ${n}`, "Which one?", toOwner));
    await until(100);
  }
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages, 20 for you", soon);
  await expectNeedYou(page, 35);
  expect(asked).toBeLessThan(12);
  expect(hub.reads.length).toBeLessThan(12);
  expect(hub.reads).not.toContain(other);
  hub.close();
});

test("what the owner answers in Hub's own window, which no agent wrote, shows as soon", async ({
  page,
}) => {
  const hub = await openHub(page, { before: alone });
  await ready(page);
  await goTo(page, "Issues");
  await leave(page);
  hub.issue("From another window");
  await expect(issueRow(page, "From another window")).toBeVisible(soon);
  hub.close();
});

test("a load that is under way is shown, however often something is saved meanwhile", async ({
  page,
}) => {
  const reads: number[] = [];
  let slow = 0;
  const hub = await openHub(page, {
    before: (hub) => {
      alone(hub);
      const list = hub.list;
      hub.list = ((had?: unknown) => {
        reads.push(Date.now());
        const read = list(had);
        return slow ? until(slow).then(() => read) : read;
      }) as typeof list;
    },
  });
  await ready(page);
  await goTo(page, "Agents");
  slow = 1500;
  const before = reads.length;
  const from = Date.now();
  let made = 0;
  const writes = setInterval(() => hub.report(`Report ${++made}`), 300);
  // All of this goes on while agents write three times a second.
  await expect(entry(page, "Inbox")).not.toHaveAccessibleName("Inbox", { timeout: 6000 });
  await until(4000);
  // One follows the other, and none waits in a row.
  expect(reads.length - before).toBeLessThanOrEqual(Math.ceil((Date.now() - from) / slow) + 1);
  clearInterval(writes);
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(made), { timeout: 5000 });
  hub.close();
});

test("a window that comes back looks at once", async ({ page }) => {
  const hub = await openHub(page, { before: alone });
  await ready(page);
  // Nothing tells the page, as when it was hidden and its clock slowed down.
  await page.evaluate(() =>
    addEventListener("portfolio:changed", (e) => e.stopImmediatePropagation(), true),
  );
  for (const n of [1, 2, 3]) {
    hub.report(`Report ${n}`);
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(n), soon);
  }
  hub.close();
});

test("a form stops nothing outside it, and keeps what is typed, the focus and the cursor", async ({
  page,
}) => {
  const hub = await openHub(page, { before: alone });
  await ready(page);
  await goTo(page, "Issues");
  await issueRow(page, "Filter sweep").click();
  const note = writeBox(page).getByRole("textbox");
  await note.fill("Try 5 ms");
  await note.press("ArrowLeft");
  await note.press("ArrowLeft");
  hub.report("Softer attack");
  await expect(newer(page)).toBeVisible(soon);
  await expectNeedYou(page, 1);
  await expect(note).toBeFocused();
  expect(await note.evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBe(6);
  await expect(note).toHaveValue("Try 5 ms");
  // Nobody changed this issue, so it can be sent.
  await writeBox(page).getByRole("button", { name: "Send" }).click();
  await expect(note).toHaveValue("");
  await expect(await fold(page, "Messages")).toContainText("Try 5 ms");
  hub.close();
});

test("a part of Details that is left open stops nothing, and stays open as it was", async ({
  page,
}) => {
  const hub = await openHub(page, { before: alone });
  await ready(page);
  await openProject(page, "Radio");
  const part = await openPart(page, "Folders and repositories");
  const title = await requirement(page);
  await title.fill("Stay in tu");
  for (const n of [1, 2]) {
    hub.report(`Report ${n}`);
    await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(n), soon);
    await expect(part).toHaveAttribute("open", "");
    await expect(title).toBeFocused();
    await expect(title).toHaveValue("Stay in tu");
  }
  // It opens again as they come back, and stops nothing then either.
  await projectLink(page, "History");
  hub.report("Report 3");
  await newer(page).click();
  await expect(view(page)).toContainText("Report 3");
  await projectLink(page, "Details");
  await expect(part).toHaveAttribute("open", "");
  hub.report("Report 4");
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(4), soon);
  hub.close();
});

test("an issue shows at once what an agent changes, also while the owner writes in it", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      id = hub.issue("Filter sweep");
      hub.issue("Hiss");
    },
  });
  await ready(page);
  await goTo(page, "Issues");
  await issueRow(page, "Filter sweep").click();
  progress(hub, id, "Halfway there");
  const activity = await fold(page, "History");
  await expect(activity.locator("article").first()).toContainText("Halfway there", soon);
  await expectStatus(page, "In progress");
  await fold(page, "Messages");
  const note = writeBox(page).getByRole("textbox");
  await note.fill("Try 5 ms");
  const before = await note.boundingBox();
  progress(hub, id, "Nearly done");
  const news = issue(page).locator(".panel-news");
  await expect(news).toContainText("Scout changed this while you were writing:", soon);
  await expect(news).toContainText("Nearly done");
  await expect(activity.locator("article").first()).toContainText("Nearly done");
  await expect(note).toBeFocused();
  await expect(note).toHaveValue("Try 5 ms");
  expect(await note.boundingBox()).toEqual(before);
  // It is said once, and what they wrote is sent as it is.
  await news.getByRole("button", { name: "Close this message" }).click();
  await expect(news).toBeHidden();
  progress(hub, id, "Done, I think");
  await expect(news).toContainText("Done, I think", soon);
  await expect(news).not.toContainText("Nearly done");
  await writeBox(page).getByRole("button", { name: "Send" }).click();
  await expect(note).toHaveValue("");
  await expect((await fold(page, "Messages")).getByRole("listitem").first()).toContainText(
    "Try 5 ms",
  );
  await expect(news).toBeHidden();
  await expect(issue(page).getByRole("alert")).toHaveCount(0);
  hub.close();
});

/** An agent changes some fields of an issue, as it was last saved. */
function changes(hub: Hub, id: string, fields: object, agent = "Scout") {
  const [project] = hub.list().projects;
  const now = project?.history
    .map((e) => e.work)
    .filter((w) => w && "item" in w && w.item.id === id)
    .at(-1);
  if (!project || !now || !("item" in now)) throw Error("No such issue");
  const { kind, kindId, title, description, priority, stage, stageId, lane } = now.item;
  const had = { kind, kindId, title, description, priority, stage, stageId, lane };
  const action = { type: "edit", id, fields: { ...had, ...fields } };
  const { id: projectId, revision: expectedRevision } = project;
  hub.work({ projectId, requestId: crypto.randomUUID(), expectedRevision, action }, agent);
}

test("the form for an issue saves what the owner changed on what agents wrote, and asks for the same", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      id = hub.issue("Filter sweep");
    },
  });
  await ready(page);
  await goTo(page, "Issues");
  await issueRow(page, "Filter sweep").click();
  const save = issue(page).getByRole("button", { name: "Save", exact: true });
  const title = issue(page).getByLabel("Title", { exact: true });
  const description = issue(page).getByRole("textbox", { name: "Description" });
  const news = issue(page).locator(".panel-news");
  await edit(page);
  await title.fill("Filter sweep, slower");
  // Something else in the project, and another field of the same issue.
  hub.report("Hum at 50 Hz");
  changes(hub, id, { description: "From low to high" });
  await expect(news).toContainText("Scout changed this while you were writing:", soon);
  await expect(news).toContainText("Scout changed Description.");
  await expect(description).toHaveValue("From low to high");
  await expect(title).toBeFocused();
  await expect(title).toHaveValue("Filter sweep, slower");
  await save.click();
  const heading = issue(page).getByRole("heading", { level: 2 });
  await expect(heading).toHaveText("Filter sweep, slower");
  await expect(issue(page)).toContainText("From low to high");

  // The same field: both are shown, and the owner says which.
  await edit(page);
  await title.fill("Filter sweep, half as fast");
  await description.fill("From high to low");
  changes(hub, id, { title: "Filter sweep, twice as fast" });
  await expect(news).toBeVisible(soon);
  await expect(title).toHaveValue("Filter sweep, half as fast");
  await save.click();
  const asks = issue(page).getByRole("alert");
  await expect(asks).toContainText("This has changed while you were editing");
  await expect(asks).toContainText("Now: Filter sweep, twice as fast");
  await expect(asks).toBeFocused();
  await asks.getByRole("button", { name: "Use latest version" }).click();
  await expect(title).toHaveValue("Filter sweep, twice as fast");
  await expect(description).toHaveValue("From high to low");
  await expect(save).toBeFocused();
  await title.fill("Filter sweep, half as fast");
  changes(hub, id, { title: "Filter sweep, three times as fast" });
  await expect(news).toContainText("three times", soon);
  await save.click();
  await expect(asks).toContainText("Now: Filter sweep, three times as fast");
  await issue(page).getByRole("button", { name: "Keep my version" }).click();
  await expect(heading).toHaveText("Filter sweep, half as fast");
  await expect(issue(page)).toContainText("From high to low");
  hub.close();
});

test("what the owner presses in a list goes on the newest one, box by box (B142)", async ({
  page,
}) => {
  let [id, knob, jack, lid] = ["", "", "", ""];
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      id = hub.issue("Filter sweep");
      [knob, jack, lid] = [hub.issue("Knob"), hub.issue("Jack"), hub.issue("Lid")];
      changes(hub, id, { dependencies: [knob], resources: ["src/knob"] });
    },
  });
  /** What Scout makes of both lists. */
  const lists = (dependencies: string[], resources: string[] | null) =>
    changes(hub, id, { dependencies, resources });
  const saved = () => {
    const work = hub
      .list()
      .projects[0]?.history.map((e) => e.work)
      .filter((w) => w && "item" in w && w.item.id === id)
      .at(-1);
    if (!work || !("item" in work)) throw Error("No such issue");
    return [work.item.dependencies, work.item.resources];
  };
  await ready(page);
  await goTo(page, "Issues");
  await issueRow(page, "Filter sweep").click();
  const save = issue(page).getByRole("button", { name: "Save", exact: true });
  const waits = issue(page).getByRole("group", { name: "Blocked by" });
  const box = (name: string) => waits.getByRole("checkbox", { name });
  const files = issue(page).getByRole("textbox", { name: "Affected files" });
  const none = issue(page).getByRole("checkbox", { name: "Changes no files" });
  const asks = issue(page).getByRole("alert");
  const open = async () => {
    await edit(page);
    await moreFields(page);
  };

  // Scout added one after the owner's first press, and the owner takes it out.
  await open();
  await box("Lid").check();
  await none.check();
  await none.uncheck();
  lists([knob, jack], ["src/knob", "src/jack"]);
  await expect(box("Jack")).toBeChecked(soon);
  await expect(files).toHaveValue("src/knob\nsrc/jack");
  await box("Jack").uncheck();
  await files.fill("src/knob");
  await save.click();
  await expect(strip(page)).toBeVisible();
  expect(saved()).toEqual([[knob, lid], ["src/knob"]]);

  // Scout took one out after the owner's first press, and the owner puts it back.
  await open();
  await box("Jack").check();
  await none.check();
  await none.uncheck();
  lists([lid], ["src/lid"]);
  await expect(box("Knob")).not.toBeChecked(soon);
  await expect(files).toHaveValue("src/lid");
  await box("Knob").check();
  await files.fill("src/lid\nsrc/knob");
  await save.click();
  await expect(strip(page)).toBeVisible();
  expect(saved()).toEqual([
    [lid, jack, knob],
    ["src/lid", "src/knob"],
  ]);

  // A box that is back as it was is no longer theirs, so what Scout does with it stays.
  await open();
  await box("Jack").uncheck();
  await box("Jack").check();
  lists([lid, knob], ["src/lid", "src/knob"]);
  await expect(box("Jack")).not.toBeChecked(soon);
  await save.click();
  await expect(strip(page)).toBeVisible();
  expect(saved()[0]).toEqual([lid, knob]);

  // Each takes out what the other left. Hub asks, and the form says the list of the owner.
  await open();
  await box("Lid").uncheck();
  await files.fill("src/lid\nsrc/knob\nsrc/jack");
  lists([lid], []);
  await expect(box("Knob")).not.toBeChecked(soon);
  await expect(none).not.toBeChecked();
  await save.click();
  await expect(asks).toContainText("These have changed while you were editing");
  await expect(asks).toContainText("Now: RA-4");
  await expect(asks).toContainText("Now: no files");
  await expect(box("Knob")).toBeChecked();
  await expect(box("Lid")).not.toBeChecked();
  expect(saved()).toEqual([[lid], []]);
  await issue(page).getByRole("button", { name: "Keep my version" }).click();
  await expect(strip(page)).toBeVisible();
  expect(saved()).toEqual([[knob], ["src/lid", "src/knob", "src/jack"]]);

  // A question that was answered isn't asked again.
  await edit(page);
  await expect(asks).toHaveCount(0);
  await expect(save).toBeVisible();
  hub.close();
});

test("the list that Hub asks about is the owner's only once they say so (B142)", async ({
  page,
}) => {
  let [id, knob, jack, lid] = ["", "", "", ""];
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      id = hub.issue("Filter sweep");
      [knob, jack, lid] = [hub.issue("Knob"), hub.issue("Jack"), hub.issue("Lid")];
      changes(hub, id, { dependencies: [knob, lid] });
    },
  });
  const item = () => {
    const [project] = hub.list().projects;
    const work = project?.history.flatMap(({ work }) =>
      work && "item" in work && work.item.id === id ? [work.item] : [],
    );
    return work?.at(-1);
  };
  await ready(page);
  await goTo(page, "Issues");
  const row = issueRow(page, "Filter sweep");
  const save = issue(page).getByRole("button", { name: "Save", exact: true });
  const mine = issue(page).getByRole("button", { name: "Keep my version" });
  const waits = issue(page).getByRole("group", { name: "Blocked by" });
  const box = (name: string) => waits.getByRole("checkbox", { name });
  const version = issue(page).getByRole("textbox", { name: "Version to review of Knob" });
  const question = issue(page).locator(".editor-clash");
  const open = async () => {
    await edit(page);
    await moreFields(page);
  };
  await row.click();

  // The owner takes out Lid, and Scout all but Lid.
  await open();
  await box("Lid").uncheck();
  changes(hub, id, { dependencies: [lid] });
  await expect(box("Knob")).not.toBeChecked(soon);
  await save.click();
  await expect(question).toContainText("Now: RA-4");
  await expect(box("Knob")).toBeChecked();

  // They go without an answer, and Scout puts Jack on the list.
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(issue(page)).toHaveCount(0);
  changes(hub, id, { dependencies: [lid, jack] });
  await row.click();
  await open();
  await expect(question).toHaveCount(0);
  await expect(box("Jack")).toBeChecked();
  await expect(box("Lid")).not.toBeChecked();
  await expect(box("Knob")).not.toBeChecked();
  await save.click();
  await expect(strip(page)).toBeVisible();
  expect(item()?.dependencies).toEqual([jack]);

  // It asks again when nobody has answered it, also once they pressed something else in it.
  const retests = [{ dependency: knob, candidate: "v1" }];
  changes(hub, id, { dependencies: [knob, lid], retests });
  await open();
  await expect(box("Lid")).toBeChecked(soon);
  await box("Lid").uncheck();
  changes(hub, id, { dependencies: [lid], retests: [] });
  await expect(box("Knob")).not.toBeChecked(soon);
  await save.click();
  await expect(question).toBeVisible();
  await expect(version).toHaveValue("v1");
  await box("Jack").check();
  await box("Jack").uncheck();
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await row.click();
  await open();
  await expect(question).toHaveCount(0);
  await save.click();
  await expect(question).toContainText("Now: RA-4");

  // Refused for something else, it stays, and says what Scout does meanwhile.
  await issue(page).getByLabel("Start date").fill("2026-03-02");
  await issue(page).getByLabel("Due date").fill("2026-03-01");
  await mine.click();
  await expect(issue(page).locator(".panel-alert")).toBeVisible();
  await expect(question).toContainText("Now: RA-4");
  await expect(box("Knob")).toBeChecked();
  await expect(version).toHaveValue("v1");
  changes(hub, id, { dependencies: [lid, jack] });
  await expect(box("Jack")).toBeChecked(soon);
  await expect(question).toContainText("RA-3");
  await issue(page).getByLabel("Due date").fill("2026-03-03");
  await mine.click();
  await expect(strip(page)).toBeVisible();
  expect(item()).toMatchObject({ dependencies: [jack, knob], retests });
  hub.close();
});

test("naming a file says that the work changes some (B72)", async ({ page }) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      id = hub.issue("Filter sweep");
      changes(hub, id, { resources: [] });
    },
  });
  const files = (title: string) =>
    hub
      .list()
      .projects[0]?.history.flatMap(({ work }) =>
        work && "item" in work && work.item.title === title ? [work.item] : [],
      )
      .at(-1)?.resources;
  await ready(page);
  await goTo(page, "Issues");
  await issueRow(page, "Filter sweep").click();
  const save = issue(page).getByRole("button", { name: "Save", exact: true });
  const named = issue(page).getByRole("textbox", { name: "Affected files" });
  const none = issue(page).getByRole("checkbox", { name: "Changes no files" });
  await edit(page);
  await moreFields(page);
  await expect(none).toBeChecked();
  await named.pressSequentially("src/sweep");
  await expect(none).not.toBeChecked();
  await save.click();
  await expect(strip(page)).toBeVisible();
  expect(files("Filter sweep")).toEqual(["src/sweep"]);
  // Ticked after that, it is what they said last.
  await edit(page);
  await moreFields(page);
  await named.fill("src/sweep\nsrc/knob");
  await none.check();
  await save.click();
  await expect(strip(page)).toBeVisible();
  expect(files("Filter sweep")).toEqual([]);

  // The same in a new issue, also after the panel was closed.
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await newTask(page);
  await issue(page).getByLabel("Title", { exact: true }).fill("Lid");
  await moreFields(page);
  await none.check();
  await named.fill("src/lid");
  await expect(none).not.toBeChecked();
  await save.click();
  await expect(strip(page)).toBeVisible();
  expect(files("Lid")).toEqual(["src/lid"]);
  hub.close();
});

/** Agents ask about work of the owner, and each question is a row of its own in the Inbox. */
function asks(hub: Hub, projects: string[], n: number) {
  const project = projects[n % projects.length];
  const id = hub.issue(`Part ${n}`, project);
  const { revision: expectedRevision } =
    hub.list().projects.find((p) => p.id === (project ?? hub.id)) ?? {};
  const options = [{ title: "Low-pass" }, { title: "Band-pass" }];
  const question = { question: `Which filter for ${n}?`, options, default: "Low-pass" };
  hub.agent(`Scout ${n % 7}`, "decide", { id, expectedRevision, ...question }, project);
}

test("a document that an agent changes while the owner writes in it says so in its form", async ({
  page,
}) => {
  let id = "";
  const radio = (hub: Hub) => hub.list().projects.find((p) => p.title === "Radio");
  const write = (hub: Hub, body: string, source: number, name?: string) => {
    const project = radio(hub);
    const fields = { kind: "Decision", title: "Filter", body, source };
    const requestId = crypto.randomUUID();
    const action = { type: "document", ...(id ? { id } : {}), fields };
    const [projectId, expectedRevision] = [project?.id, project?.revision];
    hub.work({ requestId, projectId, expectedRevision, action }, name);
    id ||= requestId;
  };
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      write(hub, "Two poles", 1);
    },
  });
  await ready(page);
  await openProject(page, "Radio");
  await projectLink(page, "Docs");
  await view(page).getByRole("button", { name: "Edit", exact: true }).click();
  const text = view(page).getByLabel("Text");
  await expect(view(page).getByLabel("The change it's about")).toHaveValue("1");
  await text.fill("Three poles");
  write(hub, "Four poles", 2, "Scout");
  const news = view(page).locator(".document-news");
  await expect(news).toContainText("Scout changed this while you were writing. Now it says:", soon);
  await expect(news).toContainText("Four poles");
  await expect(text).toBeFocused();
  // Another part of it goes with what Scout wrote, and the same part asks.
  const save = view(page).getByRole("button", { name: "Save", exact: true });
  await save.click();
  const asks = view(page).getByRole("alert");
  await expect(asks).toContainText("Now: Four poles");
  // The owner never touched what it is about, so that isn't asked, and stays as Scout wrote it.
  await expect(asks).not.toContainText("The change it's about");
  await expect(text).toHaveValue("Three poles");
  await asks.getByRole("button", { name: "Use latest version" }).click();
  await expect(text).toHaveValue("Four poles");
  await view(page).getByLabel("Title", { exact: true }).fill("Which filter");
  hub.report("Hum at 50 Hz");
  await save.click();
  await expect(text).toHaveCount(0);
  await expect(view(page)).toContainText("Which filter");
  await expect(view(page)).toContainText("Four poles");
  const work = radio(hub)?.history.at(-1)?.work;
  expect(work?.type === "document" && work.document.source).toBe(2);
  hub.close();
});

test("nothing the owner reads in the Inbox moves when rows come in above it", async ({ page }) => {
  const projects: string[] = [];
  const hub = await openHub(page, {
    before: (hub) => {
      projects.push(hub.id, hub.add("Synth", "SY"), hub.add("Cockpit", "CO"));
      for (let n = 1; n <= 30; n++) asks(hub, projects, n);
    },
  });
  await ready(page);
  await expect(inboxRows(page)).toHaveCount(30);
  const at = await openRow(page, "Which filter for 15?").then(() =>
    inboxRows(page).filter({ hasText: "Which filter for 15?" }),
  );
  await at.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await until(200);
  const top = async () => Math.round((await at.boundingBox())?.y ?? -1);
  // How many there are in all is the one thing that goes on.
  const says = async () => (await inboxPane(page).innerText()).replace(/\d+ of \d+/, "");
  const text = await says();
  const was = await top();
  for (const n of [31, 32, 33]) asks(hub, projects, n);
  hub.report("Hum at 50 Hz");
  await expect(inboxRows(page)).toHaveCount(34, soon);
  await until(200);
  expect(Math.abs((await top()) - was)).toBeLessThanOrEqual(1);
  expect(await says()).toBe(text);
  hub.close();
});

test("rows that come in above a long Inbox take none away at its end (B136, B141, W21)", async ({
  page,
}) => {
  const projects: string[] = [];
  const hub = await openHub(page, {
    before: (hub) => {
      projects.push(hub.id, hub.add("Synth", "SY"));
      for (let n = 1; n <= 55; n++) asks(hub, projects, n);
    },
  });
  await ready(page);
  // On the newest, which comes first, since some after the open one are always drawn.
  const order = view(page).getByLabel("Order");
  await order.selectOption("newest");
  await openRow(page, "Which filter for 55?");
  await order.selectOption("stops");
  await order.selectOption("newest");
  await expect(inboxRows(page)).toHaveCount(50);
  const last = inboxRows(page).filter({ hasText: "Which filter for 6?" });
  await expect(last).toHaveCount(1);
  asks(hub, projects, 56);
  await expect(inboxRows(page).first()).toContainText("Which filter for 56?", soon);
  await expect(last).toHaveCount(1);
  await expect(inboxRows(page)).toHaveCount(51);
  hub.close();
});

test("nothing the owner reads in a long list of issues moves, nor in the panel beside it", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      for (let n = 1; n <= 60; n++) id = hub.issue(`Part ${n}`);
      for (let n = 1; n <= 12; n++) progress(hub, id, `Step ${n}`);
    },
  });
  await ready(page);
  await goTo(page, "Issues");
  await issueRow(page, "Part 60").click();
  const activity = await fold(page, "History");
  await activity.getByRole("button", { name: /^Show all \d+$/ }).click();
  const entryAt = activity.locator("article", { hasText: "Step 6" });
  const rowAt = issueRow(page, "Part 30");
  await entryAt.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await rowAt.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await until(200);
  const top = async (one: typeof rowAt) => Math.round((await one.boundingBox())?.y ?? -1);
  const was = [await top(rowAt), await top(entryAt)];
  hub.report("Hum at 50 Hz");
  hub.report("Click on start");
  progress(hub, id, "Step 13");
  await expect(activity).toContainText("Step 13", soon);
  await expect(newer(page)).toBeVisible(soon);
  await until(200);
  const now = [await top(rowAt), await top(entryAt)];
  expect(now.map((y, n) => Math.abs(y - (was[n] ?? 0)) <= 1)).toEqual([true, true]);
  hub.close();
});

test("a project that can't be read is named, and everything else keeps up", async ({ page }) => {
  let air = "";
  let broken = false;
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      air = hub.add("Air data", "AD");
      hub.issue("Filter sweep");
      const { list } = hub;
      hub.list = (had) => {
        const news = list(had);
        const { projects } = news;
        if (!broken) return news;
        const unread = [{ id: air, title: "Air data" }];
        return { ...news, projects: projects.filter((p) => p.id !== air), unread };
      };
    },
  });
  await ready(page);
  await goTo(page, "Issues");
  await expect(issueRow(page, "Filter sweep")).toBeVisible();
  broken = true;
  hub.report("Knob squeaks", air);
  const box = page.locator(".may-be-old");
  await expect(box).toHaveText(
    "Hub can't read Air data right now, so what you see for it may be out of date. All your other projects are up to date.Try again",
    soon,
  );
  // The others go on.
  const { id, revision } = hub.list().projects.find((p) => p.title === "Radio") ?? {};
  const action = { type: "create", fields: { kind: "Issue", title: "Softer attack" } };
  const command = { requestId: crypto.randomUUID(), projectId: id, expectedRevision: revision };
  expect(hub.work({ ...command, action })).toMatchObject({ ok: true });
  await expect(issueRow(page, "Softer attack")).toBeVisible(soon);
  broken = false;
  await expect(box).toBeEmpty({ timeout: 8000 });
  hub.close();
});

test("the window reads the rest of an agent's long notes where they show (B160)", async ({
  page,
}) => {
  let id = "";
  let broken = false;
  let asked = 0;
  const long = (n: number) => `Step ${n}. ${"The case is sanded and oiled. ".repeat(40)}Done ${n}.`;
  const hub: Hub = await openHub(page, {
    also: {
      notes(input) {
        const { projectId, revisions } = input as { projectId: string; revisions: number[] };
        asked = Math.max(asked, revisions.length);
        if (broken) throw Error("Down");
        return [...hub.store.notes(projectId, revisions)];
      },
    },
    before: (hub) => {
      hub.grants = [];
      id = hub.issue("Oak case");
      for (let n = 1; n <= 55; n++) progress(hub, id, long(n));
    },
  });
  await ready(page);
  await goTo(page, "Issues");
  await issueRow(page, "Oak case").click();
  const howFar = page.locator("section.sheet-text", { hasText: "Progress" });
  await howFar.getByRole("button", { name: "Show all" }).click();
  await expect(howFar).toContainText("Done 55.");
  const activity = await fold(page, "History");
  await activity.getByRole("button", { name: /^Show all \d+$/ }).click();
  await expect(activity.locator("article", { hasText: "Step 1." })).toContainText("Done 1.");
  for (const n of [2, 30, 54]) await expect(activity).toContainText(`Done ${n}.`);
  expect(asked).toBe(50);
  // When the rest can't be read, it says so, and what there is of it stays.
  broken = true;
  progress(hub, id, long(56));
  const last = activity.locator("article", { hasText: "Step 56." });
  await expect(last).toContainText("(Hub couldn't read the rest of this note.)", soon);
  await expect(last).not.toContainText("Done 56.");
  hub.close();
});

/** What the owner can ask of the saved states, as the desktop answers it (B160). */
const states = (hub: () => Hub, full: () => boolean = () => false) => ({
  states(input: unknown) {
    const { type, ids = [] } = input as { type: string; ids?: string[] };
    if (type === "rebuild" && !full()) for (const id of ids) hub().store.rebuildState(id);
    return { differs: hub().store.differs(), ...(full() ? { why: "full" } : {}) };
  },
});

test("a project whose saved state differs is named until the owner has it rebuilt (B160)", async ({
  page,
}) => {
  let full = true;
  const hub: Hub = await openHub(page, {
    also: states(
      () => hub,
      () => full,
    ),
    before: (hub) => {
      hub.grants = [];
      hub.issue("Filter sweep");
    },
  });
  await ready(page);
  await goTo(page, "Issues");
  await expect(issueRow(page, "Filter sweep")).toBeVisible();
  const box = page.locator(".may-be-old");
  await expect(box).toBeEmpty();
  hub.store.differ(hub.id, 1);
  await expect(box).toHaveText(
    "The saved state of Radio doesn't match its history. Nothing is lost. Hub uses the history until you rebuild the saved state.Rebuild it",
    soon,
  );
  // Work goes on meanwhile.
  hub.issue("Softer attack");
  await expect(issueRow(page, "Softer attack")).toBeVisible(soon);
  await box.getByRole("button", { name: "Rebuild it" }).click();
  await expect(box).toContainText("The rebuild failed because the disk is full.");
  full = false;
  await box.getByRole("button", { name: "Try again" }).click();
  await expect(box).toBeEmpty(soon);
  await expect(issueRow(page, "Filter sweep")).toBeVisible();
  hub.close();
});

test("a history that was probably damaged is said, and not that nothing is lost (PH-141)", async ({
  page,
}) => {
  const hub: Hub = await openHub(page, { also: states(() => hub), before: alone });
  await ready(page);
  const box = page.locator(".may-be-old");
  await expect(box).toBeEmpty();
  hub.store.differ(hub.id, 1, "changed");
  const said =
    "Part of the history of Radio has probably been damaged on the disk, so some of what you see may be wrong.";
  await expect(box).toHaveText(
    `${said} The saved state still has what was there before. If you rebuild it, Hub keeps a copy of the old one with your backups. For help, see Catalog and recovery in Hub's guide.Rebuild it`,
    soon,
  );
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "Backup", exact: true }).click();
  await dialog.getByRole("button", { name: "Check now" }).click();
  await expect(dialog).toContainText(said);
  await expect(dialog).not.toContainText("doesn't match its history");
  await dialog.getByRole("button", { name: "Rebuild it" }).click();
  await expect(dialog).toContainText("Every saved state matches its history.");
  await expect(box).toBeEmpty(soon);
  hub.close();
});

test("details of a folder that are missing are said, with nothing to press, and not made up (B104)", async ({
  page,
}) => {
  const said =
    "Some details about the folders or old file checks of Radio are missing or don't match its history. Its folders stay linked. An older backup may still have the details.";
  const hub: Hub = await openHub(page, {
    also: states(() => hub),
    before(hub) {
      alone(hub);
      const place = { kind: "folder" as const, path: "D:\\Quince Lane\\Radio", platform: "win32" };
      const at = { projectId: hub.id, expectedRevision: hub.store.get(hub.id)?.revision };
      hub.store.setLocation(
        { ...at, action: "attach", kind: "folder" },
        { ...place, id: crypto.randomUUID(), rootDevice: "1", device: "1", fileId: "2" },
      );
      hub.store.differ(hub.id, 1, "lost");
      // As the store gives such an entry when its details aren't there.
      const { list } = hub;
      hub.list = (had) => {
        const news = list(had);
        const projects = news.projects.map((p) => ({
          ...p,
          history: p.history.map(({ location, ...e }) =>
            location ? { ...e, computer: "location" as const } : e,
          ),
        }));
        return { ...news, projects };
      };
    },
  });
  await ready(page);
  const box = page.locator(".may-be-old");
  await expect(box).toHaveText(said);
  await expect(box.getByRole("button")).toHaveCount(0);
  await openProject(page, "Radio");
  await projectLink(page, "History");
  const change = view(page).locator(".project-history article").first();
  await expect(change).toContainText("You changed a folder or repository of this project");
  await expect(change).toContainText("This computer doesn't have the details.");
  await projectLink(page, "Details");
  const folders = await openPart(page, "Folders and repositories");
  await expect(folders).toContainText("D:\\Quince Lane\\Radio");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "Backup", exact: true }).click();
  await dialog.getByRole("button", { name: "Check now" }).click();
  await expect(dialog).toContainText(said);
  await expect(dialog).not.toContainText("Every saved state matches its history.");
  await expect(dialog.getByRole("button", { name: "Rebuild it" })).toHaveCount(0);
  hub.close();
});

test("a history that can't be read is said, with nothing to press, and the project stays (B160)", async ({
  page,
}) => {
  const said =
    "Hub can't read part of the history of Radio, probably because its file on disk is damaged. The project still works, but Hub may not be able to make new backups. For help, see Catalog and recovery in Hub's guide.";
  const hub: Hub = await openHub(page, { also: states(() => hub), before: alone });
  await ready(page);
  await goTo(page, "Issues");
  const box = page.locator(".may-be-old");
  await expect(box).toBeEmpty();
  // As the store says it after it compared them.
  hub.store.differs = () => [{ id: hub.id, title: "Radio", damaged: true }];
  hub.issue("Softer attack");
  await expect(box).toHaveText(said, soon);
  await expect(box.getByRole("button")).toHaveCount(0);
  await expect(issueRow(page, "Softer attack")).toBeVisible(soon);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "Backup", exact: true }).click();
  await dialog.getByRole("button", { name: "Check now" }).click();
  await expect(dialog).toContainText(said);
  await expect(dialog).not.toContainText("Every saved state matches its history.");
  await expect(dialog.getByRole("button", { name: "Rebuild it" })).toHaveCount(0);
  hub.close();
});

test("the owner checks the saved states in Settings, and rebuilds one there (B160)", async ({
  page,
}) => {
  const hub: Hub = await openHub(page, { also: states(() => hub), before: alone });
  await ready(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "Backup", exact: true }).click();
  await dialog.getByRole("button", { name: "Check now" }).click();
  await expect(dialog).toContainText("Every saved state matches its history.");
  hub.store.differ(hub.id, 1);
  await dialog.getByRole("button", { name: "Check now" }).click();
  await expect(dialog).toContainText("The saved state of Radio doesn't match its history.");
  await dialog.getByRole("button", { name: "Rebuild it" }).click();
  await expect(dialog).toContainText("Every saved state matches its history.");
  expect(hub.store.differs()).toEqual([]);
  hub.close();
});

test("when Hub can't read for ten seconds, a line says that this may be old, with Try again", async ({
  page,
}) => {
  let down = false;
  const hub = await openHub(page, {
    before: (hub) => {
      alone(hub);
      const list = hub.list;
      hub.list = ((had?: unknown) => {
        if (down) throw Error("Down");
        return list(had);
      }) as typeof list;
    },
  });
  await ready(page);
  const line = page.getByText(/may be out of date/);
  down = true;
  hub.report("Softer attack");
  await until(6000);
  await expect(line).toHaveCount(0);
  await expect(line).toBeVisible({ timeout: 9000 });
  await expect(line).toContainText(/\d:\d\d/);
  // What was there stays there.
  await expect(view(page)).toHaveAccessibleName(/Inbox/);
  await expect(page.getByText("Hub couldn't open your projects")).toHaveCount(0);
  // Hub also tries by itself all the time, so it comes back only with the press.
  await page.exposeFunction("isBack", () => {
    down = false;
  });
  await page.evaluate(() => {
    const { isBack } = window as unknown as { isBack: () => void };
    window.addEventListener("click", () => isBack(), { capture: true, once: true });
  });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  await expect(line).toHaveCount(0);
  hub.close();
});
