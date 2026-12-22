import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";

/* What waits on the owner in discussions (PH-15), with a synthetic catalog behind the bridge. */
const view = (page: Page) => page.locator("main > .page");
const start = {
  type: "start",
  kind: "decision",
  subject: "Which bus?",
  body: "CAN or ARINC?",
  to: { kind: "Owner" },
  audience: "project",
};
async function open(page: Page, size = { width: 1280, height: 900 }) {
  const { module } = await runnerImport<typeof import("./fixtures/discussions")>(
    fileURLToPath(new URL("./fixtures/discussions.ts", import.meta.url)),
  );
  const { module: prefs } = await runnerImport<typeof import("../packages/contracts/preferences")>(
    fileURLToPath(new URL("../packages/contracts/preferences.ts", import.meta.url)),
  );
  const hub = await module.hub();
  await page.exposeFunction("hubList", () => hub.list());
  await page.exposeFunction("hubDiscuss", (input: unknown) => hub.discuss(input));
  await page.exposeFunction("hubWaiting", () => hub.waiting());
  await page.exposeFunction("hubAccess", () => ({
    grants: hub.grants.map((name) => ({ id: name, name, started: 0 })),
    events: [],
    changes: hub.changes(),
  }));
  await page.addInitScript((prefs) => {
    const hub = window as unknown as Record<string, (input?: unknown) => Promise<unknown>>;
    Object.assign(window, {
      portfolio: {
        list: () => hub.hubList?.(),
        planning: async () => [],
        preferences: async () => prefs,
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: () => hub.hubAccess?.(),
        discuss: (input: unknown) => hub.hubDiscuss?.(input),
        discussionsWaiting: () => hub.hubWaiting?.(),
      },
    });
  }, prefs.defaults());
  await page.setViewportSize(size);
  await page.goto("/");
  return hub;
}
const needs = (page: Page) => view(page).getByRole("list", { name: "Needs you" });
const message = (page: Page, n: number) =>
  view(page).getByRole("article", { name: `Message ${n}`, exact: true });

test("a decision put to the owner is on Now, opens at its message and goes when settled (PH-15)", async ({
  page,
}) => {
  const hub = await open(page);
  await expect(view(page).getByRole("region", { name: "Needs you" })).toContainText(
    "Nothing is waiting on you.",
  );
  // It comes while the page is open. What agents ask each other does not.
  const { discussion } = hub.agent("App", "discuss", { action: start });
  hub.agent("App", "discuss", {
    action: { ...start, subject: "Not yours", to: { kind: "Agent", name: "Systems" } },
  });
  const row = needs(page).getByRole("button");
  await expect(row).toHaveCount(1, { timeout: 15_000 });
  await expect(row).toContainText("Discussion");
  await expect(row).toContainText("Which bus?");
  await expect(row).toContainText("CAN or ARINC?");
  await expect(view(page).getByRole("button", { name: "Discussion 1" })).toBeVisible();
  await page.screenshot({ path: "test-results/discussion-now.png" });
  await row.click();

  await expect(message(page, 1)).toBeFocused();
  await expect(message(page, 1)).toContainText("New");
  const list = view(page).getByRole("list", { name: "Discussions" });
  const entry = list.getByRole("button", { name: /Which bus/ });
  // Opened is seen, so it is no longer new. It still waits.
  await expect(entry).toContainText("Waits on you");
  await expect(entry).not.toContainText("new");
  await expect(list.getByRole("button", { name: /Not yours/ })).toContainText("1 new");
  await expect(list.getByRole("button", { name: /Not yours/ })).not.toContainText("Waits on you");
  await view(page).getByLabel("Show").selectOption("For you");
  await expect(list.getByRole("button")).toHaveCount(1);

  const thread = view(page).getByRole("region", { name: "Which bus?", exact: true });
  await thread.getByRole("button", { name: "Record the decision" }).click();
  const form = thread.getByRole("form", { name: "Resolve" });
  await form.getByRole("textbox").first().fill("CAN");
  await form.getByRole("textbox").nth(1).fill("The panel has it");
  await form.getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(thread).toContainText("Resolved");
  await expect(view(page)).toContainText("No discussions match.");
  await page.getByRole("button", { name: "Back" }).first().click();
  await expect(view(page).getByRole("region", { name: "Needs you" })).toContainText(
    "Nothing is waiting on you.",
  );
  // And the one who asked has the outcome.
  const feed = hub.agent("App", "feed", { mine: true }) as unknown as {
    discussions: { kind: string; discussion: string }[];
  };
  expect(feed.discussions).toMatchObject([{ kind: "outcome", discussion }]);
  hub.close();
});

test("a thread shows how far a message got, and the owner follows or mutes it (PH-15)", async ({
  page,
}) => {
  const hub = await open(page, { width: 390, height: 844 });
  const { discussion } = hub.agent("App", "discuss", {
    action: { ...start, kind: "update", subject: "Bus moved", to: null, body: "@Systems, @Nav" },
  });
  // Only so that Hub knows the name.
  hub.agent("Nav", "discuss", { action: { ...start, kind: "update", subject: "Hi", to: null } });
  await view(page)
    .getByRole("region", { name: "Projects" })
    .getByRole("button", { name: "Radio" })
    .first()
    .click();
  await view(page)
    .getByRole("navigation", { name: "More about this project" })
    .getByRole("link", { name: "Discussions" })
    .click();
  const list = view(page).getByRole("list", { name: "Discussions" });
  await list.getByRole("button", { name: /Bus moved/ }).click();
  // Systems has not been in the project, and only an open grant says it is known.
  await expect(message(page, 1)).toContainText("Nav has no open access");
  await hub.agent("Systems", "discussions", { id: discussion });
  hub.agent("Systems", "discuss", {
    discussion,
    action: { type: "reply", to: null, body: "Seen it" },
  });
  await expect(message(page, 2)).toContainText("Seen it", { timeout: 15_000 });
  await expect(message(page, 1)).toContainText("Acknowledged by Systems");

  const entry = list.getByRole("button", { name: /Bus moved/ });
  await expect(entry).not.toContainText("News for you");
  const watch = view(page)
    .getByRole("region", { name: "Bus moved", exact: true })
    .getByRole("combobox", { name: "For you" });
  await watch.selectOption("Every new message");
  await expect(view(page)).toContainText("Following: every new message counts");
  await page.screenshot({ path: "test-results/discussion-follow.png", fullPage: true });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wide).toBeLessThanOrEqual(0);
  hub.agent("Systems", "discuss", {
    discussion,
    action: { type: "reply", to: null, body: "One more" },
  });
  await expect(message(page, 3)).toContainText("New", { timeout: 15_000 });
  await expect(entry).toContainText("News for you");
  await watch.selectOption("Only what names you");
  await expect(entry).not.toContainText("News for you");
  hub.close();
});
