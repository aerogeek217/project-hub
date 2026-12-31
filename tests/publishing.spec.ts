import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import type { PublishingRequest, PublishingState } from "../packages/contracts/publishing";
import type { SyncState } from "../packages/contracts/syncing";
import { openHub } from "./fixtures/hub-page";
import { goTo, openProject, projectCard, ready, settingsButton } from "./fixtures/nav";

/* Publishing a project (PH-113): the fold in its Details and the key in Settings. The desktop is made
   up, and so is the site. */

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
    publishing: async (input: unknown) => {
      const cmd = input as PublishingRequest;
      d.asked.push(cmd);
      const { stopped: _stopped, about: _about, ...before } = d.state;
      d.state = { ...before, ...d.next[cmd.type] };
      return d.state;
    },
  };
  return d;
}
const place = { domain, name: "radio", kind: "folder", path } as const;
const fold = (page: Page) => page.locator('details[data-fold="Publishing"]');
const cover = "c".repeat(64);
const brief =
  "**A pocket radio** that finds the next station by itself.\n\nNotes for agents: none of this.";
/** Radio with a description and a cover, where a test needs them. */
async function details(page: Page, d: ReturnType<typeof desktop>, width = 1280, more = false) {
  await openHub(page, {
    also: {
      publishing: d.publishing,
      ...(more ? { cover: async () => readFileSync("tests/fixtures/solid.jpg", "base64") } : {}),
    },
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
  await fold(page).locator("summary").click();
  return fold(page);
}

test("from no key to published, one step after the other", async ({ page }) => {
  const d = desktop({ secure: true, domain: null });
  const box = await details(page, d);
  await expect(box.locator("summary")).toContainText("not set up");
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
  await expect(box).toContainText("by you. Nothing has changed since. It has no link yet");
  await expect(box.locator("summary")).toContainText("published");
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
    await expect(box).toContainText(
      "Your website doesn't have the latest cover or description yet.",
    );
    expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await box.screenshot({ path: `test-results/publish-card-${width}.png` });
    await box.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(box.getByText("has just changed")).toHaveRole("status");
    expect(d.asked.find(({ type }) => type === "publish")).toMatchObject({
      card: { about: "A pocket radio that finds the next station by itself.", cover },
    });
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

const tiles: [title: string, state: SyncState, says: string, published: boolean][] = [
  ["Radio", { is: "current" }, "Synced", true],
  ["Boat", { is: "current" }, "Synced", false],
  ["Kite", { is: "off" }, "Not synced", true],
  ["Lamp", { is: "off" }, "Not synced", false],
  ["Drone", { is: "sending", percent: 64 }, "Syncing… 64%", false],
  ["Pump", { is: "offline" }, "No connection", true],
];
const [green, blue, gray, amber] = ["27, 107, 85", "31, 79, 143", "95, 107, 102", "122, 70, 0"];

for (const width of [1280, 390])
  test(`tiles say whether a project is synced and published, in color, and gray where not, at ${width} (PH-192)`, async ({
    page,
  }) => {
    const asked: string[] = [];
    let says: Partial<PublishingState> | undefined;
    const hub = await openHub(page, {
      size: { width, height: 1000 },
      before: (hub) => {
        for (const [i, [title]] of tiles.entries()) if (i) hub.add(title, `T${i}`);
        const ids = hub.list().projects;
        says = {
          published: ids
            .filter((p) => tiles.some(([t, , , on]) => on && t === p.title))
            .map((p) => p.id),
        };
      },
      also: {
        publishing: async (input) => {
          const { type } = input as PublishingRequest;
          asked.push(type);
          return { secure: true, domain, ...(type === "projects" ? says : {}) };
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
      await expect(second).toHaveText(on ? "Published" : "Not published");
      const color = state.is === "offline" ? amber : state.is === "off" ? gray : green;
      await expect(first).toHaveCSS("color", `rgb(${color})`);
      await expect(second).toHaveCSS("color", `rgb(${on ? blue : gray})`);
      // Neither is cut.
      for (const mark of [first, second])
        expect(
          await mark
            .locator("span")
            .first()
            .evaluate((el) => el.scrollWidth <= el.clientWidth),
          title,
        ).toBe(true);
    }
    // One question for all of them.
    expect(asked.filter((type) => type === "projects")).toHaveLength(1);
    await page.screenshot({ path: `test-results/tiles-${width}.png`, fullPage: true });
    // The website can't be reached the next time, so nothing is claimed.
    says = {};
    await goTo(page, "Inbox");
    await goTo(page, "Projects");
    await expect((await projectCard(page, "Boat")).locator(".sync-mark")).toHaveText(
      "Sync: Synced",
    );
    await expect(page.locator(".publish-mark")).toHaveCount(0);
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
