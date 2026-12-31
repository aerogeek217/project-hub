import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import type {
  PublishingRequest,
  PublishingState,
  PublishStand,
} from "../packages/contracts/publishing";
import type { SyncState } from "../packages/contracts/syncing";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane } from "./fixtures/inbox";
import { openInbox } from "./fixtures/inbox-page";
import {
  goTo,
  issuesView,
  openProject,
  projectCard,
  projectIssues,
  ready,
  settingsButton,
  view,
} from "./fixtures/nav";

/* Publishing a project (PH-113): the window that opens from its top and its tile (PH-201), and the key
   in Settings. The desktop is made up, and so is the site. */

const domain = "made-up.example";
const path = "/work/boat/dist";
const at = "2026-12-21T12:00:00.000Z";
type Online = NonNullable<PublishingState["online"]>;
const online: Online = {
  ...{ name: "radio", title: "Radio", at, by: "Owner", digest: null, shared: "none" },
};
/** A made-up desktop that remembers what it was asked. `next` is what it says to the next call. */
function desktop(state: PublishingState) {
  const d = {
    state,
    asked: [] as PublishingRequest[],
    next: {} as Partial<Record<PublishingRequest["type"], Partial<PublishingState>>>,
    /** How many of the next calls get no answer. */
    fails: {} as Partial<Record<PublishingRequest["type"], number>>,
    /** What the answer to Publish waits for. */
    wait: undefined as Promise<void> | undefined,
    publishing: async (input: unknown) => {
      const cmd = input as PublishingRequest;
      d.asked.push(cmd);
      if (cmd.type === "publish") await d.wait;
      const fails = d.fails[cmd.type] ?? 0;
      d.fails[cmd.type] = Math.max(0, fails - 1);
      if (fails) throw Error("No answer");
      const { stopped: _stopped, about: _about, ...before } = d.state;
      d.state = { ...before, ...d.next[cmd.type] };
      return d.state;
    },
  };
  return d;
}
const place = { domain, name: "radio", kind: "folder", path } as const;
const opened = (page: Page) => page.getByRole("dialog", { name: /^Publish / });
const publishButton = (page: Page) =>
  view(page).getByRole("button", { name: "Publish…", exact: true });
const answers = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
/** What the last step came to, below all else in the window. */
const saidIn = (box: Locator) => box.locator(".publishing > [role=status]");
const cover = "c".repeat(64);
const brief =
  "**A pocket radio** that finds the next station by itself.\n\nNotes for agents: none of this.";
/** Radio with a description and a cover, where a test needs them. */
async function details(
  page: Page,
  d: ReturnType<typeof desktop>,
  width = 1280,
  more = false,
  picture = async (): Promise<string | null> => readFileSync("tests/fixtures/solid.jpg", "base64"),
) {
  await openHub(page, {
    also: { publishing: d.publishing, ...(more ? { cover: picture } : {}) },
    size: { width, height: 900 },
    before: (hub) => {
      const { list } = hub;
      if (more)
        hub.list = (had) => {
          const all = list(had);
          return { ...all, projects: all.projects.map((p) => ({ ...p, brief, cover })) };
        };
    },
  });
  await ready(page);
  await openProject(page, "Radio");
  await publishButton(page).click();
  return opened(page);
}

test("from no key to published, one step after the other", async ({ page }) => {
  const d = desktop({ secure: true, domain: null });
  const box = await details(page, d);
  await expect(box).toContainText("Put this project on your own website");
  // Nothing is asked of a site before there is one.
  expect(d.asked.every(({ type }) => type === "status" || type === "projects")).toBe(true);

  d.next.saveKey = { stopped: "noclip" };
  await box.getByRole("button", { name: "Paste key" }).click();
  await expect(box.getByRole("status")).toContainText("There's no publishing key on the clipboard");
  d.next.saveKey = { domain };
  await box.getByRole("button", { name: "Paste key" }).click();

  const name = box.getByLabel("Address", { exact: true });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("radio");
  await expect(box).toContainText(`${domain}/projects/`);
  await name.fill("My Radio");
  await box.getByRole("button", { name: "Choose folder…" }).click();
  await expect(box.getByRole("alert")).toContainText("lowercase letters");
  await expect(name).toBeFocused();
  expect(d.asked.some(({ type }) => type === "choose")).toBe(false);
  await name.fill("radio");
  d.next.choose = { place, online: null };
  await box.getByRole("button", { name: "Choose folder…" }).click();
  expect(d.asked.find(({ type }) => type === "choose")).toMatchObject({
    kind: "folder",
    name: "radio",
  });
  await expect(box).toContainText(`${domain}/projects/radio`);
  await expect(box).toContainText("Not published yet.");
  await expect(box).toContainText(path);

  d.next.publish = { sending: { sent: 1024 * 1024, total: 4 * 1024 * 1024 } };
  await box.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(box.getByRole("status")).toContainText("Uploading 1.0 of 4.0 MB");
  await expect(box.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  const { sending: _sending, ...done } = d.state;
  d.state = { ...done, online, changed: false };
  await expect(box).toContainText(
    "by you. Your files haven't changed since. It has no link of its own.",
  );
  await expect(box.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await expect(box).toContainText(`https://admin.${domain}/`);
});

test("it asks the site when it opens, and says what changed and what went wrong", async ({
  page,
}) => {
  const d = desktop({ secure: true, domain, place });
  d.next.look = { online: { ...online, by: "Scout", shared: "on" }, changed: true };
  const box = await details(page, d);
  await expect(box).toContainText(
    "by Scout. Your files have changed since. Anyone with the link can open it.",
  );
  d.next.publish = { stopped: "large", about: "clip.mp4" };
  await box.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(box.getByText(/^That's too large\..*\(clip\.mp4\)$/)).toHaveRole("status");
  // The words that only some need stand behind a button, for the keyboard too.
  await box.getByRole("button", { name: "About links" }).focus();
  await expect(page.getByRole("tooltip").filter({ visible: true })).toContainText("keeps the link");
  await box.getByRole("button", { name: "Change what is published…" }).click();
  await box.getByRole("button", { name: "Cancel" }).click();
  await expect(box).toContainText(`${domain}/projects/radio`);
});

for (const width of [1280, 390])
  test(`the owner sees what friends will see, and only that is sent, at ${width} pixels (PH-191)`, async ({
    page,
  }) => {
    const d = desktop({ secure: true, domain, place });
    const there = { ...online, about: "An older line", picture: null };
    d.next.look = { online: there, changed: false, newCard: true };
    d.next.publish = { stopped: "card" };
    const box = await details(page, d, width, true);
    const card = box.getByRole("region", { name: "What friends will see" });
    await expect(card).toContainText("Radio");
    await expect(card).toContainText("A pocket radio that finds the next station by itself.");
    // The rest of the description stays here.
    await expect(card).not.toContainText("Notes for agents");
    await expect(card.locator("img")).toBeVisible();
    // Whoever can't see the picture hears that it goes along.
    await expect(card.getByRole("img", { name: "Cover" })).toHaveCount(1);
    await expect(box).toContainText(
      "Your website doesn't have the latest title, cover or description yet.",
    );
    expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await box.screenshot({ path: `test-results/publish-card-${width}.png` });
    await box.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(box.getByText("The title, description or cover has changed.")).toHaveRole(
      "status",
    );
    expect(d.asked.find(({ type }) => type === "publish")).toEqual({
      ...{ type: "publish", projectId: expect.any(String) },
      card: {
        title: "Radio",
        about: "A pocket radio that finds the next station by itself.",
        cover,
      },
    });
  });

test("what changed while nobody looked isn't sent before the owner has seen it (PH-191)", async ({
  page,
}) => {
  const d = desktop({ secure: true, domain, place });
  const about = "A pocket radio.";
  d.next.look = { online: { ...online, about, picture: null }, changed: false, newCard: false };
  let project = { title: "Radio", brief: about };
  const hub = await openHub(page, {
    also: { publishing: d.publishing },
    before: (hub) => {
      const { list } = hub;
      hub.list = (had) => {
        const all = list(had);
        return { ...all, projects: all.projects.map((p) => ({ ...p, ...project })) };
      };
    },
  });
  await ready(page);
  await openProject(page, "Radio");
  await publishButton(page).click();
  const box = opened(page);
  await expect(box).toContainText("Nothing has changed since.");
  const sent = () => d.asked.filter(({ type }) => type === "publish");
  const publish = box.getByRole("button", { name: "Publish", exact: true });
  const refused = box.getByText("Look at what friends will see, then press Publish again.");
  const steps = [
    { brief: "An agent wrote this while you looked away." },
    { title: "An agent's title" },
  ];
  for (const [n, change] of steps.entries()) {
    d.next.status = { newCard: true };
    project = { ...project, ...change };
    hub.issue(`Anything that saves ${n}`);
    const card = box.getByRole("region", { name: "What friends will see" });
    await expect(card).toContainText(Object.values(change).join());
    // The line above goes by what is there now.
    await expect(box).toContainText("Your website doesn't have the latest title, cover or");
    // A double click and a key that is held down are one press.
    if (n) {
      await publish.focus();
      for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
    } else await publish.dblclick({ delay: 40 });
    await expect(refused).toHaveRole("status");
    // And neither is one that comes sooner than anybody reads.
    await publish.click();
    await page.waitForTimeout(1100);
    expect(sent()).toHaveLength(n);
    // They have read it now.
    d.next.publish = { newCard: false };
    await publish.click();
    await expect.poll(() => sent().length).toBe(n + 1);
    await expect(refused).toHaveCount(0);
    expect(sent().at(-1)).toMatchObject({ card: { title: project.title, about: project.brief } });
  }
});

test("what friends will see goes by what is in Hub, and Hub's own refusal counts (PH-191)", async ({
  page,
}) => {
  let project = { title: "Radio", brief: "One" };
  let site = { title: "Radio", about: "One" };
  const sent: PublishingRequest[] = [];
  let let_ = () => {};
  let late: Promise<void> | undefined;
  const hub = await openHub(page, {
    also: {
      publishing: async (input) => {
        const cmd = input as PublishingRequest;
        const says = (more = {}) => ({
          ...{ secure: true, domain, place, changed: false },
          online: { ...online, ...site, picture: null },
          newCard: project.brief !== site.about || project.title !== site.title,
          ...more,
        });
        if (cmd.type !== "publish" || !cmd.card) return says();
        const { title, about } = cmd.card;
        await late;
        if (about !== project.brief) return says({ stopped: "card" });
        sent.push(cmd);
        site = { title, about };
        return says();
      },
    },
    before: (hub) => {
      const { list } = hub;
      hub.list = (had) => {
        const all = list(had);
        return { ...all, projects: all.projects.map((p) => ({ ...p, ...project })) };
      };
    },
  });
  await ready(page);
  await openProject(page, "Radio");
  await publishButton(page).click();
  const box = opened(page);
  await expect(box).toContainText("Nothing has changed since.");
  const card = box.getByRole("region", { name: "What friends will see" });
  const publish = box.getByRole("button", { name: "Publish", exact: true });
  const refused = box.getByText("Look at what friends will see, then press Publish again.");
  let saves = 0;
  const change = async (to: Partial<typeof project>, shows = Object.values(to).join()) => {
    project = { ...project, ...to };
    hub.issue(`Anything that saves ${saves++}`);
    await expect(card).toContainText(shows);
  };
  // Changed and changed back is as it was.
  await change({ brief: "Two" });
  await expect(box).toContainText("Your website doesn't have the latest");
  await change({ brief: "One" });
  await expect(box).toContainText("Nothing has changed since.");
  await expect(box).not.toContainText("Your website doesn't have the latest");

  // Hub has another text by the time of the press, and the page draws it before the refusal comes.
  // The one after that is new to the owner once more.
  late = new Promise((resolve) => {
    let_ = resolve;
  });
  await publish.click();
  await change({ brief: "Two" });
  let_();
  await expect(refused).toBeVisible();
  await change({ brief: "Three" });
  await page.waitForTimeout(1100);
  await publish.click();
  await page.waitForTimeout(1100);
  await expect(refused).toBeVisible();
  expect(sent).toEqual([]);
  await publish.click();
  await expect.poll(() => sent.length).toBe(1);

  // A mark that turns letters around isn't sent, so it isn't shown here either.
  await change({ title: "Boat \u202Efdp.exe" }, "fdp.exe");
  expect(await card.locator("b").innerText()).not.toContain("\u202E");
  await publish.click();
  await expect(refused).toBeVisible();
  await page.waitForTimeout(1100);
  const seen = await card.locator("b").innerText();
  await publish.click();
  await expect.poll(() => sent.at(-1)).toMatchObject({ card: { title: seen } });
});

for (const how of ["is gone", "never comes", "is broken"])
  test(`a cover that ${how} isn't sent, since the owner can't see it (PH-191)`, async ({
    page,
  }) => {
    const d = desktop({ secure: true, domain, place });
    d.next.look = { online: null };
    const jpeg = readFileSync("tests/fixtures/solid.jpg");
    const box = await details(page, d, 1280, true, async () =>
      how === "is gone"
        ? null
        : how === "is broken"
          ? jpeg.subarray(0, 100).toString("base64")
          : new Promise<string>(() => {}),
    );
    const card = box.getByRole("region", { name: "What friends will see" });
    await expect(card).toContainText("Radio");
    if (how !== "never comes")
      await expect(card).toContainText("Hub can't show the cover, so it won't send it.");
    await expect(card.getByRole("img")).toHaveCount(0);
    await box.getByRole("button", { name: "Publish", exact: true }).click();
    await expect.poll(() => d.asked.some(({ type }) => type === "publish")).toBe(true);
    expect(d.asked.find(({ type }) => type === "publish")).toMatchObject({
      card: { cover, hidden: true },
    });
  });

test("without an answer from the website the owner still sees what would go out (PH-191)", async ({
  page,
}) => {
  const d = desktop({ secure: true, domain, place });
  d.next.look = { stopped: "offline" };
  const box = await details(page, d, 1280, true);
  await expect(box).toContainText("Hub can't reach your website.");
  const card = box.getByRole("region", { name: "What friends will see" });
  await expect(card.getByRole("img", { name: "Cover" })).toHaveCount(1);
  await box.getByRole("button", { name: "Publish", exact: true }).click();
  await expect.poll(() => d.asked.some(({ type }) => type === "publish")).toBe(true);
  expect(d.asked.find(({ type }) => type === "publish")).toMatchObject({ card: { cover } });
});

test("a website from before gets the files alone, and nothing is shown that isn't sent (PH-191)", async ({
  page,
}) => {
  const d = desktop({ secure: true, domain, place });
  d.next.look = { online, changed: true };
  const box = await details(page, d);
  await expect(box).toContainText("Your files have changed since.");
  await expect(box.getByRole("region", { name: "What friends will see" })).toHaveCount(0);
  await box.getByRole("button", { name: "Publish", exact: true }).click();
  await expect.poll(() => d.asked.some(({ type }) => type === "publish")).toBe(true);
  expect(d.asked.find(({ type }) => type === "publish")).not.toHaveProperty("card");
});

const tiles: [title: string, state: SyncState, says: string, published?: PublishStand][] = [
  ["Radio", { is: "current" }, "Synced", "online"],
  ["Boat", { is: "current" }, "Synced", "none"],
  ["Kite", { is: "off" }, "Not synced", "behind"],
  ["Lamp", { is: "off" }, "Not synced", "none"],
  ["Drone", { is: "sending", percent: 64 }, "Syncing… 64%", "behind"],
  ["Pump", { is: "offline" }, "No connection", "online"],
  // It can be online from another computer, so nothing is said.
  ["Sail", { is: "current" }, "Synced"],
];
const words = { online: "Published", behind: "Website out of date", none: "Not published" };
const [green, blue, gray, amber] = ["27, 107, 85", "31, 79, 143", "95, 107, 102", "122, 70, 0"];

for (const width of [1280, 1000, 390])
  test(`a tile and the top of a project open the same window, and closing it leads back, at ${width} pixels (PH-201)`, async ({
    page,
  }) => {
    let stand: PublishStand = "behind";
    const asked: string[] = [];
    const says: { id: string } = { id: "" };
    const hub: Awaited<ReturnType<typeof openHub>> = await openHub(page, {
      size: { width, height: 900 },
      also: {
        publishing: async (input) => {
          const cmd = input as PublishingRequest;
          asked.push(cmd.type === "projects" ? `projects ${cmd.step ?? "site"}` : cmd.type);
          if (cmd.type === "publish") stand = "online";
          return {
            ...{ secure: true, domain, place, online, changed: stand === "behind" },
            ...(cmd.type === "projects" ? { published: { [says.id]: stand } } : {}),
          };
        },
        sync: () => ({
          ok: true,
          status: {
            ...{ others: [], differs: false, out: false },
            projects: hub.store.sync
              .standing()
              .map((one) => ({ ...one, state: { is: "current" as const } })),
          },
        }),
      },
    });
    says.id = hub.id;
    await ready(page);
    await page.evaluate(() => dispatchEvent(new Event("portfolio:changed")));
    const mark = (await projectCard(page, "Radio")).locator(".publish-mark");
    await expect(mark).toHaveText(words.behind);
    const box = opened(page);
    await mark.click();
    await expect(box).toHaveAccessibleName("Publish Radio");
    await expect(box).toContainText("Your files have changed since.");
    // The first click only opens it.
    expect(asked).not.toContain("publish");
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    await expect(mark).toBeFocused();
    // By the keyboard too.
    await page.keyboard.press("Enter");
    await expect(box).toBeVisible();
    await box.getByRole("button", { name: "Close" }).click();

    // On each page of the project the top has it, and says when the website is out of date. The
    // website isn't asked for that.
    const top = view(page).locator(".publish-top");
    await openProject(page, "Radio");
    await expect(top).toContainText(words.behind);
    await expect(view(page).locator('details[data-fold="Publishing"]')).toHaveCount(0);
    await page.screenshot({ path: `test-results/publish-top-details-${width}.png` });
    asked.length = 0;
    await projectIssues(page);
    await expect(top).toContainText(words.behind);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/publish-top-issues-${width}.png` });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
    expect(asked).not.toContain("look");
    expect(asked).not.toContain("projects site");
    await publishButton(page).click();
    await expect.poll(() => asked).toContain("look");
    await page.screenshot({ path: `test-results/publish-window-${width}.png` });
    await box.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(box).toContainText("Your files haven't changed since.");
    await page.keyboard.press("Escape");
    await expect(publishButton(page)).toBeFocused();
    // What came of it is there at once.
    await expect(top.locator(".publish-mark")).toHaveCount(0);
    await projectCard(page, "Radio");
    await expect(mark).toHaveText(words.online);
  });

for (const [width, title] of [
  [1200, "Radio"],
  [1280, "Pocket weather display"],
  [1440, "Pocket weather display"],
  [1920, "Radio"],
] as const)
  test(`the top of a project is one line in every view of its issues, at ${width} pixels (B244, B203)`, async ({
    page,
  }) => {
    let id = "";
    const hub: Awaited<ReturnType<typeof openHub>> = await openHub(page, {
      size: { width, height: 900 },
      before: (hub) => {
        if (title !== "Radio") hub.add(title, "PW");
        const one = hub.list().projects.find((one) => one.title === title);
        const action = { type: "create", fields: { kind: "Issue", title: "Solder the board" } };
        const command = { projectId: one?.id, expectedRevision: one?.revision, action };
        const requestId = crypto.randomUUID();
        expect(hub.work({ ...command, requestId })).toMatchObject({ ok: true });
      },
      also: {
        publishing: async (input) => ({
          ...{ secure: true, domain, place, online, changed: true },
          ...((input as PublishingRequest).type === "projects"
            ? { published: { [id]: "behind" as const } }
            : {}),
        }),
        sync: () => ({
          ok: true,
          status: {
            ...{ others: [], differs: false, out: false },
            projects: hub.store.sync
              .standing()
              .map((one) => ({ ...one, state: { is: "current" as const } })),
          },
        }),
      },
    });
    id = hub.list().projects.find((one) => one.title === title)?.id ?? "";
    await ready(page);
    await page.evaluate(() => dispatchEvent(new Event("portfolio:changed")));
    await expect((await projectCard(page, title)).locator(".publish-mark")).toHaveText(
      words.behind,
    );
    await expect((await projectCard(page, title)).locator(".sync-mark")).toHaveText("Sync: Synced");
    await openProject(page, title);
    await projectIssues(page);
    const top = view(page).locator(".issues-top");
    const seen = async () => {
      const box = await top.boundingBox();
      const parts = await top
        .locator(":scope > .crumbs, .approval, .sync, .publish-top, :scope > nav")
        .evaluateAll((all) =>
          all
            .map((one) => one.getBoundingClientRect())
            .filter(({ width }) => width)
            .map(({ left, right }) => [left, right]),
        );
      // Nothing lies over anything else or outside.
      for (const [n, [, right = 0]] of parts.entries())
        expect(right).toBeLessThanOrEqual(
          (parts[n + 1]?.[0] ?? (box?.x ?? 0) + (box?.width ?? 0)) + 1,
        );
      return { height: box?.height ?? 0, parts: parts.length };
    };
    for (const name of ["Epics", "List", "Board", "Backlog"] as const) {
      await issuesView(page, name);
      await page.screenshot({ path: `test-results/head-${width}-${name.toLowerCase()}.png` });
      const { height, parts } = await seen();
      expect(height, name).toBeLessThanOrEqual(42);
      expect(parts, name).toBe(5);
    }
    // An open issue beside the list leaves less room, and still no row moves for it.
    await issuesView(page, "List");
    const row = view(page).locator(".issue-list").getByRole("button", { name: "Solder the board" });
    const was = await row.boundingBox();
    await row.click();
    await expect(page.locator(".issue-panel")).toBeVisible();
    await page.screenshot({ path: `test-results/head-${width}-beside.png` });
    expect((await seen()).height).toBeLessThanOrEqual(42);
    expect((await row.boundingBox())?.y).toBe(was?.y);
    // On the board and the epics it lies over the page, and the views are still there to press.
    for (const name of ["Board", "Epics", "Backlog", "List"] as const) {
      await issuesView(page, name);
      await expect(page.locator(".issue-panel")).toBeVisible();
      await page.screenshot({
        path: `test-results/head-${width}-open-${name.toLowerCase()}.png`,
      });
      expect((await seen()).height, name).toBeLessThanOrEqual(42);
    }
    // In a narrow window nothing goes for it, and nothing runs out.
    for (const narrow of [1100, 700, 360]) {
      await page.setViewportSize({ width: narrow, height: 800 });
      await expect(top.locator(".project-top")).toHaveCSS("display", "contents");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(narrow);
    }
    // The page with every project has one line, too.
    await page.setViewportSize({ width, height: 900 });
    await page.keyboard.press("Escape");
    await goTo(page, "Issues");
    for (const name of ["Epics", "List", "Board", "Backlog"] as const) {
      await issuesView(page, name);
      await page.screenshot({ path: `test-results/head-${width}-all-${name.toLowerCase()}.png` });
      expect((await seen()).height, name).toBeLessThanOrEqual(42);
    }
  });

for (const width of [1280, 390])
  test(`a link to another website is entered, corrected and shown whole at ${width} pixels (PH-200)`, async ({
    page,
  }) => {
    const url = `https://made-up-games.example/boat/${"a-long-name-".repeat(12)}?v=2`;
    const d = desktop({ secure: true, domain });
    const box = await details(page, d, width, true);
    await box.getByRole("button", { name: "Link to a download" }).click();
    const link = box.getByLabel("Download link", { exact: true });
    await expect(link).toBeFocused();
    const use = box.getByRole("button", { name: "Use link…" });
    for (const [text, says] of [
      ["", "Enter the full web address"],
      ["http://made-up-games.example/boat", "It has to start with https://"],
      [`https://${domain}/p/abc`, "That address is on your own website."],
    ] as const) {
      await link.fill(text);
      await use.click();
      await expect(box.getByRole("alert")).toContainText(says);
      await expect(link).toBeFocused();
    }
    expect(d.asked.some(({ type }) => type === "link")).toBe(false);
    await box.screenshot({ path: `test-results/publish-link-wrong-${width}.png` });

    // What the owner typed is still there after the window was closed.
    await link.fill(url);
    await expect(box.getByRole("alert")).toHaveCount(0);
    await box.getByRole("button", { name: "Close" }).click();
    await publishButton(page).click();
    await expect(link).toHaveValue(url);
    await box.getByLabel("Address", { exact: true }).fill("radio-app");
    d.next.link = { stopped: "cancelled" };
    await link.press("Enter");
    await expect.poll(() => d.asked.filter(({ type }) => type === "link")).toHaveLength(1);
    await expect(link).toHaveValue(url);
    const made = { domain, name: "radio-app", kind: "link", url } as const;
    d.next.link = { place: made, online: null };
    await use.click();
    expect(d.asked.filter(({ type }) => type === "link").at(-1)).toMatchObject({
      ...{ url, name: "radio-app" },
    });
    await expect(box).toContainText(`Download link: ${url}`);
    const card = box.getByRole("region", { name: "What friends will see" });
    await expect(card).toContainText("Download from made-up-games.example");
    expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await box.screenshot({ path: `test-results/publish-link-${width}.png` });

    // It can change later, or give way to files again.
    await box.getByRole("button", { name: "Change what is published…" }).click();
    await expect(link).toHaveValue(url);
    await box.screenshot({ path: `test-results/publish-link-change-${width}.png` });
    await box.getByRole("button", { name: "Publish files instead" }).click();
    await expect(link).toHaveCount(0);
    await expect(box.getByLabel("Address", { exact: true })).toBeFocused();
    d.next.choose = { place: { ...place, name: "radio-app" }, changed: true };
    await box.getByRole("button", { name: "Choose folder…" }).click();
    await expect(box).toContainText(path);
    await expect(card).not.toContainText("Download from");
  });

test("an upload goes on without its window, and the bar says what became of it (PH-201)", async ({
  page,
}) => {
  const d = desktop({ secure: true, domain, place, online: null });
  const box = await details(page, d);
  const press = () => box.getByRole("button", { name: "Publish", exact: true }).click();
  const shut = () => box.getByRole("button", { name: "Close" }).click();
  const published = page.getByText("“Radio” is published.");
  const sending = { sending: { sent: 1024 * 1024, total: 4 * 1024 * 1024 }, ended: undefined };
  const ends = (ended: PublishingState["ended"], more: Partial<PublishingState> = {}) => {
    const { sending: _sending, ...rest } = d.state;
    d.state = { ...rest, ...more, ended };
  };
  // Hub couldn't be asked, so nothing is online and nobody says it is.
  d.fails.publish = 1;
  await press();
  await expect(saidIn(box)).toContainText("That didn't work. Try again.");
  await shut();
  await page.waitForTimeout(900);
  await expect(published).toHaveCount(0);

  // Refused, and closed before Hub had said so.
  await publishButton(page).click();
  let answer = () => {};
  d.wait = new Promise((resolve) => {
    answer = resolve;
  });
  d.next.publish = { stopped: "busy" };
  await press();
  await shut();
  answer();
  await expect(
    page.getByText("Publishing “Radio”: Hub is still publishing something else."),
  ).toBeVisible();
  await expect(published).toHaveCount(0);

  // One that fails. The window was opened and closed once more, and Hub misses a question.
  await publishButton(page).click();
  d.next.publish = sending;
  await press();
  await expect(saidIn(box)).toContainText("Uploading 1.0 of 4.0 MB");
  await shut();
  await publishButton(page).click();
  await shut();
  d.fails.status = 1;
  await page.waitForTimeout(900);
  expect(d.asked.some(({ type }) => type === "stop")).toBe(false);
  ends({ stopped: "large" });
  await expect(page.getByText("Publishing “Radio”: That's too large.")).toBeVisible();
  await expect(published).toHaveCount(0);
  // The window says it too, until the next try.
  await publishButton(page).click();
  await expect(saidIn(box)).toContainText("Last try: That's too large.");

  await press();
  await expect(saidIn(box)).toContainText("Uploading 1.0 of 4.0 MB");
  await shut();
  ends({}, { online });
  await expect(published).toBeVisible();
});

test("an upload that ends leaves an answer its time for Undo (PH-201)", async ({ page }) => {
  test.slow();
  const d = desktop({ secure: true, domain, place, online: null });
  const hub = await openInbox(page, {
    before: ({ desktop }) => Object.assign(desktop, { publishing: d.publishing }),
  });
  await openProject(page, "Pocket Synth");
  await publishButton(page).click();
  d.next.publish = { sending: { sent: 0, total: 1024 } };
  await opened(page).getByRole("button", { name: "Publish", exact: true }).click();
  await expect(saidIn(opened(page))).toContainText("Uploading");
  await opened(page).getByRole("button", { name: "Close" }).click();
  await goTo(page, "Inbox");
  await openRow(page, "Which filter");
  await pane(page)
    .getByRole("radio", { name: /Low-pass/ })
    .check();
  await pane(page).getByRole("button", { name: "Answer", exact: true }).click();
  const { sending: _sending, ...rest } = d.state;
  d.state = { ...rest, online, ended: {} };
  // By then it is over and the bar knows it. The answer still waits, and its Undo is there.
  await page.waitForTimeout(1600);
  const says = page.getByText("“Pocket Synth” is published.");
  const undo = answers(page).getByRole("button", { name: "Undo" });
  await expect(says).toHaveCount(0);
  await expect(undo).toBeVisible();
  expect(hub.synth.sent).toEqual([]);
  // Once it's saved it can still be undone, for as long as the bar has it.
  await expect.poll(() => hub.synth.sent.length, { timeout: 10_000 }).toBe(1);
  await page.waitForTimeout(500);
  await expect(undo).toBeVisible();
  await expect(says).toHaveCount(0);
  await expect(says).toBeVisible({ timeout: 20_000 });
  await expect(undo).toHaveCount(0);
});

test("the window says where the website leads when that isn't the chosen link (PH-200)", async ({
  page,
}) => {
  const url = "https://made-up-games.example/radio";
  const link = { domain, name: "radio", kind: "link", url } as const;
  const leads = (elsewhere: string) => ({ ...online, elsewhere });
  const d = desktop({ secure: true, domain, place: link, changed: false, online: leads(url) });
  const box = await details(page, d);
  await expect(box).toContainText(`Download link: ${url}`);
  await expect(box).not.toContainText("On your website now");
  const other = "https://made-up-games.example/other";
  d.next.publish = { online: leads(other), changed: true, stopped: "otherlink" };
  await box.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(box).toContainText(`On your website now: ${other}`);
  await expect(saidIn(box)).toContainText("isn't the one you chose");
  await page.screenshot({ path: "test-results/publish-other-link.png" });
});

for (const width of [1280, 390])
  test(`tiles say whether a project is synced and published, in color, and gray where not, at ${width} (PH-192)`, async ({
    page,
  }) => {
    const asked: string[] = [];
    let published: PublishingState["published"];
    let read = false;
    const hub = await openHub(page, {
      size: { width, height: 1000 },
      before: (hub) => {
        for (const [i, [title]] of tiles.entries()) if (i) hub.add(title, `T${i}`);
        published = Object.fromEntries(
          hub.list().projects.flatMap(({ id, title }) => {
            const stand = tiles.find(([t]) => t === title)?.[3];
            return stand ? [[id, stand]] : [];
          }),
        );
      },
      also: {
        publishing: async (input) => {
          const cmd = input as PublishingRequest;
          const step = cmd.type === "projects" ? cmd.step : undefined;
          asked.push(step ?? cmd.type);
          if (step === "more") read = true;
          // It reads the files after the website has answered, and says then which ones are older.
          const first = Object.entries(published ?? {}).map(([id, one]) => [
            id,
            one === "behind" && !read ? "online" : one,
          ]);
          return {
            ...{ secure: true, domain },
            ...(cmd.type === "projects" && published
              ? { published: Object.fromEntries(first) }
              : {}),
            ...(step === "files" ? { reading: true } : {}),
          };
        },
        sync: () => ({
          ok: true,
          status: {
            ...{ others: [], differs: false, out: false },
            projects: hub.store.sync.standing().map((one) => {
              const { title } = hub.store.get(one.id) ?? {};
              return { ...one, state: tiles.find(([t]) => t === title)?.[1] };
            }),
          },
        }),
      },
    });
    await ready(page);
    await page.evaluate(() => dispatchEvent(new Event("portfolio:changed")));
    for (const [title, state, sync, on] of tiles) {
      const card = await projectCard(page, title);
      const [first, second] = [card.locator(".sync-mark"), card.locator(".publish-mark")];
      await expect(first).toHaveText(`Sync: ${sync}`);
      if (on) await expect(second).toHaveText(words[on]);
      else await expect(second).toHaveCount(0);
      const color = state.is === "offline" ? amber : state.is === "off" ? gray : green;
      await expect(first).toHaveCSS("color", `rgb(${color})`);
      const tone = { online: blue, behind: amber, none: gray };
      if (on) await expect(second).toHaveCSS("color", `rgb(${tone[on]})`);
      // Neither is cut.
      for (const mark of on ? [first, second] : [first])
        expect(
          await mark
            .locator("span")
            .first()
            .evaluate((el) => el.scrollWidth <= el.clientWidth),
          title,
        ).toBe(true);
    }
    // One question for all of them, and one that reads the files.
    for (const step of ["projects", "files", "more"])
      expect(asked.filter((type) => type === step)).toHaveLength(1);
    await page.screenshot({ path: `test-results/tiles-${width}.png`, fullPage: true });
    // The website can't be reached the next time, so nothing is claimed.
    published = undefined;
    await goTo(page, "Inbox");
    await goTo(page, "Projects");
    await expect((await projectCard(page, "Boat")).locator(".sync-mark")).toHaveText(
      "Sync: Synced",
    );
    await expect(page.locator(".publish-mark")).toHaveCount(0);
  });

test("the tiles keep up while Projects is open, and ask the website only when the owner comes back (PH-192)", async ({
  page,
}) => {
  let stand: PublishStand | undefined = "behind";
  let id = "";
  const asked: string[] = [];
  const hub = await openHub(page, {
    also: {
      publishing: async (input) => {
        const cmd = input as PublishingRequest;
        if (cmd.type === "projects") asked.push(cmd.step ?? "site");
        // After an upload whose end nobody knows, only the website can say it.
        const says = stand ?? (cmd.type === "projects" && !cmd.step ? "online" : undefined);
        return { ...{ secure: true, domain }, ...(says ? { published: { [id]: says } } : {}) };
      },
    },
  });
  id = hub.id;
  await ready(page);
  const mark = (await projectCard(page, "Radio")).locator(".publish-mark");
  await expect(mark).toHaveText(words.behind);
  expect(asked).toEqual(["site", "files"]);
  // An agent publishes, or changes the description.
  asked.length = 0;
  stand = "online";
  hub.issue("Anything that saves");
  await expect(mark).toHaveText(words.online);
  expect(asked).not.toContain("site");
  asked.length = 0;
  stand = "none";
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await expect(mark).toHaveText(words.none);
  expect(asked.slice(0, 2)).toEqual(["site", "files"]);
  stand = undefined;
  asked.length = 0;
  hub.issue("Once more");
  await expect(mark).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(asked.filter((step) => step === "site")).toHaveLength(1);
});

test("the tiles know at once when the key is removed or a new one is saved (PH-192)", async ({
  page,
}) => {
  const d = desktop({ secure: true, domain });
  await openHub(page, {
    before: (hub) => {
      d.next.projects = { published: { [hub.id]: "online" } };
    },
    also: { publishing: d.publishing },
  });
  await ready(page);
  await goTo(page, "Projects");
  const mark = (await projectCard(page, "Radio")).locator(".publish-mark");
  await expect(mark).toHaveText("Published");
  await settingsButton(page).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Publishing", exact: true }).click();
  const had = d.next.projects;
  d.next.removeKey = { domain: null, published: undefined };
  d.next.projects = { published: undefined };
  await dialog.getByRole("button", { name: "Remove key" }).click();
  await expect(dialog.getByRole("button", { name: "Paste key" })).toBeVisible();
  await expect(mark).toHaveCount(0);
  d.next.projects = had ?? {};
  d.next.saveKey = { domain };
  await dialog.getByRole("button", { name: "Paste key" }).click();
  await expect(mark).toHaveText("Published");
});

test("the key in Settings is replaced and removed, on a narrow window too", async ({ page }) => {
  const d = desktop({ secure: true, domain });
  await openHub(page, { also: { publishing: d.publishing }, size: { width: 390, height: 780 } });
  await ready(page);
  await settingsButton(page).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Publishing", exact: true }).click();
  const part = dialog.getByRole("region", { name: "Publishing" });
  await expect(part).toContainText(`Hub can publish to ${domain} from this computer.`);
  await part.getByRole("button", { name: "Replace key" }).click();
  await expect(part.getByRole("button", { name: "Paste key" })).toBeVisible();
  expect(await part.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  d.next.removeKey = { domain: null };
  await part.getByRole("button", { name: "Remove key" }).click();
  await expect(part).toContainText("With a key, Hub can put your projects on your own website");
});
