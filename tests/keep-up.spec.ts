import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { leave } from "./fixtures/idea-page";
import { pane as inboxPane, rows as inboxRows, openRow } from "./fixtures/inbox";
import {
  entry,
  expectNeedYou,
  fold,
  goTo,
  issue,
  issueRow,
  needYou,
  openPart,
  openProject,
  projectLink,
  projectLinks,
  ready,
  status,
  view,
} from "./fixtures/nav";

/* The display keeps up with what is saved, whoever saves it (B141, W21). */

/** About a second, with room for a busy machine. The question every four seconds is slower. */
const soon = { timeout: 1500 };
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
  const note = (await fold(page, "Activity")).getByRole("textbox", { name: "Note" });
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
  await issue(page).getByRole("button", { name: "Comment" }).click();
  await expect(note).toHaveValue("");
  await expect(issue(page).locator("article").first()).toContainText("Try 5 ms");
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
    await expect(newer(page)).toBeVisible(soon);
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

test("an issue that an agent changes while the owner writes in it says so there", async ({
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
  // Without anything typed it simply keeps up.
  progress(hub, id, "Halfway there");
  const activity = await fold(page, "Activity");
  await expect(activity.locator("article").first()).toContainText("Halfway there", soon);
  await expect(status(page)).toHaveValue(/.+/);
  const note = activity.getByRole("textbox", { name: "Note" });
  await note.fill("Try 5 ms");
  progress(hub, id, "Nearly done");
  const said = issue(page).getByText("Scout changed this while you were writing.");
  await expect(said).toBeVisible(soon);
  await expect(activity).not.toContainText("Nearly done");
  await expect(note).toBeFocused();
  // Until the owner has seen it, nothing of theirs is saved over it, and Hub says why.
  await issue(page).getByRole("button", { name: "Comment" }).click();
  await expect(issue(page).getByRole("alert")).toContainText("changed");
  await expect(note).toHaveValue("Try 5 ms");
  await issue(page).getByRole("button", { name: "Show the change" }).click();
  await expect(activity).toContainText("Nearly done");
  await expect(note).toHaveValue("Try 5 ms");
  await issue(page).getByRole("button", { name: "Comment" }).click();
  await expect(activity.locator("article").first()).toContainText("Try 5 ms");
  await expect(said).toBeHidden();
  hub.close();
});

test("the form for an issue that an agent changes meanwhile says so, and takes the change up", async ({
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
  await issue(page).getByRole("button", { name: "Edit" }).click();
  const title = issue(page).getByLabel("Title", { exact: true });
  await title.fill("Filter sweep, slower");
  hub.report("Hum at 50 Hz");
  await expectNeedYou(page, 1);
  progress(hub, id, "Halfway there");
  const said = issue(page).getByText("Scout changed this while you were writing.");
  await expect(said).toBeVisible(soon);
  await expect(title).toBeFocused();
  await issue(page).getByRole("button", { name: "Save" }).click();
  await expect(issue(page).getByRole("alert")).toContainText("changed");
  await issue(page).getByRole("button", { name: "Show the change" }).click();
  await expect(issue(page)).toContainText("Halfway there");
  await expect(title).toHaveValue("Filter sweep, slower");
  // While Scout works on it nobody else changes it, and that is a reason of its own.
  hub.agent("Scout", "release", { id, expectedRevision: hub.list().projects[0]?.revision });
  await issue(page).getByRole("button", { name: "Show the change" }).click();
  await issue(page).getByRole("button", { name: "Save" }).click();
  await expect(issue(page).getByRole("heading", { name: "Filter sweep, slower" })).toBeVisible();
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
  const write = (hub: Hub, body: string, name?: string) => {
    const [project] = hub.list().projects.filter((p) => p.title === "Radio");
    const fields = { kind: "Decision", title: "Filter", body, source: 1 };
    const requestId = crypto.randomUUID();
    const action = { type: "document", ...(id ? { id } : {}), fields };
    const [projectId, expectedRevision] = [project?.id, project?.revision];
    hub.work({ requestId, projectId, expectedRevision, action }, name);
    id ||= requestId;
  };
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      write(hub, "Two poles");
    },
  });
  await ready(page);
  await openProject(page, "Radio");
  await projectLink(page, "Docs");
  await view(page).getByRole("button", { name: "Edit", exact: true }).click();
  const text = view(page).getByLabel("Text");
  await text.fill("Three poles");
  write(hub, "Four poles", "Scout");
  const said = view(page).getByText("Scout changed this while you were writing.");
  await expect(said).toBeVisible(soon);
  await expect(text).toBeFocused();
  await view(page).getByRole("button", { name: "Save" }).click();
  await expect(view(page).getByRole("alert")).toContainText("nothing was saved");
  await view(page).getByRole("button", { name: "Show the change" }).click();
  await expect(view(page).getByRole("status").filter({ hasText: "Four poles" })).toBeVisible();
  await expect(view(page).getByRole("alert")).toHaveCount(0);
  await expect(text).toHaveValue("Three poles");
  await view(page).getByRole("button", { name: "Save" }).click();
  await expect(text).toHaveCount(0);
  await expect(view(page)).toContainText("Three poles");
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
  const activity = await fold(page, "Activity");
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
  const line = page.getByText(/may be old/);
  down = true;
  hub.report("Softer attack");
  await until(6000);
  await expect(line).toHaveCount(0);
  await expect(line).toBeVisible({ timeout: 9000 });
  await expect(line).toContainText(/\d:\d\d/);
  // What was there stays there.
  await expect(view(page)).toHaveAccessibleName(/Inbox/);
  await expect(page.getByText("Hub couldn't open your projects")).toHaveCount(0);
  down = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  await expect(line).toHaveCount(0);
  hub.close();
});
