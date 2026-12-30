import { expect, type Page, test } from "@playwright/test";
import type { Unsaved } from "../packages/contracts/syncing";
import type {
  ProjectSync,
  SyncChoice,
  SyncDesk,
  SyncDone,
  SyncOffer,
  SyncState,
} from "../packages/core/syncShown";
import { goTo, issuesView, openProject, projectCard, projectLink, view } from "./fixtures/nav";

/* The switch for sync at the top of a project (B203, PH-23), in the browser demo. Nothing gives it a
   state yet, so each test does that in the place of what will sync. */
const offer: SyncOffer = {
  ...{ issues: 2, messages: 14, pictures: 3, places: 0 },
  computers: [
    { key: "office", name: "Office PC" },
    { key: "laptop", name: "Laptop" },
  ],
};
type Asked = Awaited<ReturnType<ProjectSync["actions"]["offer"]>>;
type Fake = {
  asked: (string | [string, SyncChoice | number])[];
  offer: Asked;
  answer: SyncDone;
  /** While it's there, an action is answered only once this is done. */
  slow: Promise<void> | undefined;
  show: (state: SyncState | undefined, unsaved?: Unsaved[]) => void;
};
type Hub = { fake: Fake; go?: () => void };

/** Puts something that knows how every project syncs behind the page. */
async function give(page: Page, state: SyncState) {
  await page.evaluate(
    async ({ state, offer }) => {
      const module = "/projectSync.ts";
      const { syncBy } = (await import(module)) as { syncBy: (desk: SyncDesk) => void };
      const heard = new Set<() => void>();
      const fake: Fake = {
        ...{ asked: [], offer: { ok: true, offer }, answer: { ok: true }, slow: undefined },
        show: (state, unsaved) => {
          one = state && { state, actions, ...(unsaved ? { unsaved } : {}) };
          for (const tell of heard) tell();
        },
      };
      const does = (name: string) => async () => {
        fake.asked.push(name);
        await fake.slow;
        return fake.answer;
      };
      const actions: ProjectSync["actions"] = {
        offer: async () => {
          fake.asked.push("offer");
          return fake.offer;
        },
        start: async (choice) => {
          fake.asked.push(["start", choice]);
          await fake.slow;
          if (fake.answer.ok) fake.show({ is: "sending" });
          return fake.answer;
        },
        stop: does("stop"),
        takeBack: does("takeBack"),
        settle: does("settle"),
        forget: async (id) => {
          fake.asked.push(["forget", id]);
          return fake.answer;
        },
      };
      let one: ProjectSync | undefined = { state, actions };
      (window as unknown as Hub).fake = fake;
      syncBy({
        of: () => one,
        watch: (tell) => {
          heard.add(tell);
          return () => heard.delete(tell);
        },
      });
    },
    { state, offer },
  );
}
const set = (page: Page, more: Partial<Pick<Fake, "offer" | "answer">>) =>
  page.evaluate((more) => {
    Object.assign((window as unknown as Hub).fake, more);
  }, more);
const show = (page: Page, state?: SyncState) =>
  page.evaluate((state) => (window as unknown as Hub).fake.show(state), state);
const unsaved = (page: Page, unsaved: Unsaved[]) =>
  page.evaluate(
    (unsaved) => (window as unknown as Hub).fake.show({ is: "current" }, unsaved),
    unsaved,
  );
const asked = (page: Page) => page.evaluate(() => (window as unknown as Hub).fake.asked);

const toggle = (page: Page) => view(page).getByRole("switch", { name: "Sync", exact: true });
const beside = (page: Page) => view(page).locator(".sync-beside");
const line = (page: Page) => view(page).locator(".sync-line");
const window_ = (page: Page) => page.getByRole("dialog", { name: "Sync Macro Pad?", exact: true });
const said = (page: Page) =>
  page.getByRole("complementary", { name: "Your answers" }).locator(".answer-text");
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/sync-${name}.png` });

/** The page that opens on a click on the project. */
async function start(page: Page, state?: SyncState) {
  await page.goto("/");
  const card = await projectCard(page, "Macro Pad");
  await card.getByRole("button", { name: "Macro Pad", exact: true }).click();
  await expect(view(page).locator(".approval-pick")).toBeVisible();
  if (state) await give(page, state);
}

test("nothing of sync shows until something knows of it (PH-23)", async ({ page }) => {
  await start(page);
  await expect(toggle(page)).toHaveCount(0);
  await expect(view(page).getByText("Sync", { exact: true })).toHaveCount(0);
  await openProject(page, "Macro Pad");
  await expect(toggle(page)).toHaveCount(0);
  // Nor of one project alone that it doesn't know.
  await give(page, { is: "off" });
  await expect(toggle(page)).toBeVisible();
  await show(page);
  await expect(toggle(page)).toHaveCount(0);
});

test("turning it on sends nothing before Start syncing (PH-23, S04)", async ({ page }) => {
  await start(page, { is: "off" });
  await expect(toggle(page)).toHaveAttribute("aria-checked", "false");
  await expect(beside(page)).toBeEmpty();
  await toggle(page).focus();
  await page.keyboard.press("Space");
  const box = window_(page);
  await expect(box).toBeVisible();
  await expect(box.locator("dd")).toHaveText([
    "2 issues, 14 messages, 3 pictures (covers and the ones you kept) and the whole history",
    "your files, your code, the location of your folders and any pictures you haven't kept",
  ]);
  await expect(box).toContainText(
    "Older versions of your texts are sent too, and so are all your lists in Settings and anything hidden in older pictures, such as where a photo was taken.",
  );
  const copies = box.getByRole("group", { name: "Computers that get a copy" });
  await expect(copies.getByRole("checkbox", { name: "This computer" })).toBeDisabled();
  for (const name of ["This computer", "Office PC", "Laptop"])
    await expect(copies.getByRole("checkbox", { name })).toBeChecked();
  const may = box.getByRole("group", {
    name: "Let agents on this computer do work that comes from the cloud?",
  });
  await expect(may.getByRole("radio", { name: "Ask me first" })).toBeChecked();
  // The switch stays off behind it, and every way out leaves it so.
  await expect(page.locator(".sync-switch")).toHaveAttribute("aria-checked", "false");
  await shot(page, "window");
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(toggle(page)).toBeFocused();
  await expect(toggle(page)).toHaveAttribute("aria-checked", "false");
  for (const name of ["Cancel", "Close"]) {
    await toggle(page).click();
    await box.getByRole("button", { name, exact: true }).click();
    await expect(box).toHaveCount(0);
  }
  expect(await asked(page)).toEqual(["offer", "offer", "offer"]);

  await toggle(page).click();
  await copies.getByRole("checkbox", { name: "Laptop" }).uncheck();
  await may.getByRole("radio", { name: "Yes" }).check();
  await box.getByRole("button", { name: "Start syncing", exact: true }).click();
  await expect(box).toHaveCount(0);
  expect((await asked(page)).at(-1)).toEqual(["start", { computers: ["office"], cloudWork: true }]);
  await expect(toggle(page)).toHaveAttribute("aria-checked", "true");
  await expect(toggle(page)).toHaveAccessibleDescription("Syncing…");
  await expect(toggle(page)).toBeFocused();
  await show(page, { is: "current" });
  await expect(beside(page)).toHaveText("Up to date");
});

test("the window says why it can't start, and keeps what was chosen (PH-23)", async ({ page }) => {
  await start(page, { is: "off" });
  const box = window_(page);
  const go = box.getByRole("button", { name: "Start syncing", exact: true });
  const why = "Another synced project is called MP too. Change one of them first.";
  await set(page, { offer: { ok: false, text: why } });
  await toggle(page).click();
  await expect(box.getByRole("alert")).toHaveText(why);
  await expect(go).toHaveCount(0);
  await box.getByRole("button", { name: "Cancel", exact: true }).click();

  await set(page, { offer: { ok: true, offer: { ...offer, places: 3 } } });
  await toggle(page).click();
  await expect(box).toContainText("3 texts seem to have a folder path or an address in them.");
  await box.getByRole("checkbox", { name: "Laptop" }).uncheck();
  await set(page, { answer: { ok: false, text: "Your server doesn't answer. Try again." } });
  await page.evaluate(() => {
    const hub = window as unknown as Hub;
    hub.fake.slow = new Promise((done) => {
      hub.go = done;
    });
  });
  await go.click();
  // It stays while something is on its way, and starts only once.
  await expect(box.getByRole("button", { name: "Starting…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(box).toBeVisible();
  await page.evaluate(() => (window as unknown as Hub).go?.());
  await expect(box.getByRole("alert")).toHaveText("Your server doesn't answer. Try again.");
  await expect(box.getByRole("checkbox", { name: "Laptop" })).not.toBeChecked();
  await expect(page.locator(".sync-switch")).toHaveAttribute("aria-checked", "false");
  expect((await asked(page)).filter((one) => one[0] === "start")).toHaveLength(1);
});

test("a line says what isn't as usual, on each page of the project (PH-23)", async ({ page }) => {
  await start(page, { is: "offline" });
  await projectLink(page, "Epics");
  const lost =
    "Hub can't reach your server. You can read this project, but not change it until the connection is back. If that server is gone for good, open Settings, then Sync, and choose Leave the server. Then you can turn off Sync here, and the project continues on this computer only.";
  for (const name of ["List", "Board", "Backlog", "Epics"] as const) {
    await issuesView(page, name);
    await expect(line(page)).toHaveText(lost);
    await expect(beside(page)).toHaveText("No connection");
  }
  await shot(page, "offline-epics");
  await openProject(page, "Macro Pad");
  for (const name of ["Docs", "History", "Details"] as const) {
    await projectLink(page, name);
    await expect(line(page)).toHaveText(lost);
  }
  // It can't be turned off now.
  await expect(toggle(page)).toHaveAttribute("aria-disabled", "true");
  await toggle(page).click({ force: true });
  expect(await asked(page)).toEqual([]);

  await show(page, { is: "away", computer: "Office PC" });
  await expect(toggle(page)).toHaveAttribute("aria-checked", "false");
  await expect(beside(page)).toHaveText("Only on Office PC");
  await toggle(page).click({ force: true });
  await expect(window_(page)).toHaveCount(0);
  await line(page).getByRole("button", { name: "I no longer have it…", exact: true }).click();
  expect(await asked(page)).toEqual(["takeBack"]);

  // Where several projects are open there is neither the switch nor the line.
  await goTo(page, "Issues");
  await expect(view(page).locator(".issues-head")).toBeVisible();
  await expect(toggle(page)).toHaveCount(0);
  await expect(line(page)).toHaveCount(0);
});

test("a project that takes long shows how far it is (PH-179)", async ({ page }) => {
  await start(page, { is: "sending" });
  const bar = view(page).getByRole("progressbar", { name: "Syncing Macro Pad" });
  const heard = view(page).locator(".sync .sr-only[role=status]");
  await expect(beside(page)).toHaveText("Syncing…");
  await expect(bar).toHaveCount(0);
  for (const [percent, words] of [
    [4, ""],
    [31, "Syncing Macro Pad, 25%"],
    [48, "Syncing Macro Pad, 25%"],
    [80, "Syncing Macro Pad, 75%"],
  ] as const) {
    await show(page, { is: "sending", percent });
    await expect(bar).toHaveJSProperty("value", percent);
    await expect(view(page).locator(".how-far")).toHaveText(`${percent}%`);
    await expect(heard).toHaveText(words);
    // What a screen reader hears at each change stays the same.
    await expect(beside(page)).toHaveText("Syncing…");
  }
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 720 });
    await page.screenshot({ path: `test-results/sync-far-${width}.png`, animations: "disabled" });
  }
  await show(page, { is: "current" });
  await expect(bar).toHaveCount(0);
  await expect(heard).toBeEmpty();
});

test("turning it off is left to what syncs, and the bar says what went wrong (PH-23)", async ({
  page,
}) => {
  await start(page, { is: "current" });
  await toggle(page).click();
  await expect(window_(page)).toHaveCount(0);
  expect(await asked(page)).toEqual(["stop"]);
  await expect(toggle(page)).toHaveAttribute("aria-checked", "true");
  await set(page, { answer: { ok: false, text: "Your server doesn't answer. Try again." } });
  await toggle(page).click();
  await expect(said(page)).toHaveText("Your server doesn't answer. Try again.");
});

for (const width of [1280, 1024, 360])
  test(`both stand beside the name of the project at ${width} pixels (B203)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await start(page, { is: "current" });
    const states: SyncState[] = [
      { is: "current" },
      { is: "off" },
      { is: "limit", until: new Date(Date.now() + 60_000).toISOString() },
      { is: "away", computer: "The big computer in the workshop" },
    ];
    for (const where of ["epics", "details"]) {
      if (where === "details") await openProject(page, "Macro Pad");
      for (const state of states) {
        await show(page, state);
        await expect(toggle(page)).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      }
      await shot(page, `${where}-away-${width}`);
      await show(page, { is: "current" });
      const [name, pick, sync] = await Promise.all(
        [view(page).getByRole("heading", { level: 1 }), view(page).locator(".approval-pick")]
          .concat(toggle(page))
          .map((one) => one.boundingBox()),
      );
      const middle = (box: typeof name) => (box?.y ?? 0) + (box?.height ?? 0) / 2;
      if (width === 1280) {
        // One line, so that the page has as much room as before.
        expect(Math.abs(middle(name) - middle(pick))).toBeLessThan(6);
        expect(Math.abs(middle(pick) - middle(sync))).toBeLessThan(6);
      } else expect(middle(pick)).toBeGreaterThan(middle(name) - 6);
      await shot(page, `${where}-${width}`);
    }
  });

test("what wasn't saved stands at the top until the owner removes it (PH-23, S04)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
  await start(page, { is: "current" });
  const text = `The hinge is on the left.\n${"Oil it once a year. ".repeat(40)}`;
  const one = { projectId: "p", title: "Macro Pad", at: "2026-01-05T09:30:00.000Z" };
  await unsaved(page, [
    { ...one, id: 2, says: "You commented on “Door”.", text },
    { ...one, id: 1, says: "Painter changed “Gate”.", text: "", unsure: true },
  ]);
  const lines = view(page).locator(".unsaved-line");
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toContainText("This wasn't saved. You commented on “Door”.");
  await expect(lines.nth(0).locator("blockquote")).toHaveText(text);
  await expect(lines.nth(1)).toContainText("This may not have been saved. Painter changed “Gate”.");
  await expect(lines.nth(1).getByRole("button")).toHaveText(["Remove"]);
  await shot(page, "unsaved");
  // A long text scrolls, so the project stays in view.
  expect((await lines.nth(0).boundingBox())?.height).toBeLessThan(260);
  await lines.nth(0).getByRole("button", { name: "Copy text", exact: true }).click();
  await expect(lines.nth(0).getByRole("status")).not.toBeEmpty();
  await lines.nth(0).getByRole("button", { name: "Remove…", exact: true }).click();
  expect(await asked(page)).toEqual([["forget", 2]]);
  await page.setViewportSize({ width: 420, height: 800 });
  await shot(page, "unsaved-narrow");
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(wide).toBeLessThanOrEqual(420);
  const many = [5, 4, 3, 2, 1].map((id) => ({ ...one, id, says: "You did something.", text: "" }));
  await unsaved(page, many);
  await expect(lines).toHaveCount(3);
  await expect(view(page).locator(".unsaved-more")).toHaveText(
    "2 more changes weren't saved. You'll see them here once you've removed these.",
  );
  await unsaved(page, []);
  await expect(lines).toHaveCount(0);
  await expect(view(page).locator(".unsaved-more")).toHaveCount(0);
});

test("a card on Projects says how its project syncs, and what needs the owner stands out (B235)", async ({
  page,
}) => {
  await page.goto("/");
  const card = await projectCard(page, "Macro Pad");
  const mark = card.locator(".sync-mark");
  // While nothing knows of sync there is nothing to say.
  await expect(card).toBeVisible();
  await expect(mark).toHaveCount(0);
  await give(page, { is: "current" });
  await expect(mark).toHaveText("Sync: Up to date");
  await expect(mark).toHaveAttribute("data-tone", "calm");
  const box = await card.boundingBox();
  for (const [state, says, tone] of [
    [{ is: "off" }, "This computer only", "calm"],
    [{ is: "sending", percent: 64 }, "Syncing… 64%", "calm"],
    [{ is: "away", computer: "Laptop" }, "Only on Laptop", "calm"],
    [{ is: "offline" }, "No connection", "wait"],
    [{ is: "stopped", text: "Something doesn't fit." }, "Sync stopped", "wait"],
  ] as const) {
    await show(page, state);
    await expect(mark).toHaveText(`Sync: ${says}`);
    await expect(mark).toHaveAttribute("data-tone", tone);
    // Whatever it says, it has the same room.
    expect(await card.boundingBox()).toEqual(box);
  }
  await unsaved(page, [
    {
      ...{ id: 1, projectId: "any", title: "Macro Pad", at: "2026-12-24T12:00:00.000Z" },
      ...{ says: "You wrote a note.", text: "Two layers" },
    },
  ]);
  await expect(mark).toHaveText("Sync: 1 unsaved change");
  await expect(mark).toHaveAttribute("data-tone", "wait");
});
