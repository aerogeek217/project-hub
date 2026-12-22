import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";

/* Forms in Discussions while agents write and the owner looks around (PH-12 to PH-15), all made up. */
const view = (page: Page) => page.locator("main > .page");
const message = (page: Page, n: number) =>
  view(page).getByRole("article", { name: `Message ${n}`, exact: true });
const row = (page: Page, subject: RegExp) =>
  view(page).getByRole("list", { name: "Discussions" }).getByRole("button", { name: subject });
/** A window whose Hub is the test's own catalog, with one question in it. */
async function live(page: Page) {
  const load = async <T>(path: string) =>
    (await runnerImport<T>(fileURLToPath(new URL(path, import.meta.url)))).module;
  const { hub: make } = await load<typeof import("./fixtures/discussions")>(
    "./fixtures/discussions.ts",
  );
  const { defaults } = await load<typeof import("../packages/contracts/preferences")>(
    "../packages/contracts/preferences.ts",
  );
  const hub = await make();
  const air = hub.add("Air data", "AD");
  let gone = false;
  await page.exposeFunction("hubList", () => hub.list());
  await page.exposeFunction("hubDiscuss", (input: unknown) => {
    if (gone) throw Error("gone");
    return hub.discuss(input);
  });
  await page.exposeFunction("hubWaiting", () => hub.waiting());
  await page.exposeFunction("hubAccess", () => ({
    grants: [],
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
  }, defaults());
  const ask = (subject: string) =>
    hub.agent("App", "discuss", {
      action: {
        type: "start",
        kind: "question",
        subject,
        body: "Indicated or calibrated?",
        to: null,
        audience: "project",
      },
    }).discussion;
  const id = ask("Which airspeed?");
  const says = (body: string, more: object = {}) =>
    hub.agent("Systems", "discuss", {
      discussion: id,
      action: { type: "reply", to: null, body, ...more },
    });
  await page.goto("/");
  await page.getByRole("link", { name: "Now" }).first().click();
  await page
    .getByRole("region", { name: "Projects" })
    .getByRole("button", { name: "Radio", exact: true })
    .click();
  await view(page)
    .getByRole("navigation", { name: "More about this project" })
    .getByRole("link", { name: "Discussions" })
    .click();
  await row(page, /Which airspeed/).click();
  await expect(message(page, 1)).toBeVisible();
  return { hub, air, id, ask, says, setGone: (is: boolean) => (gone = is) };
}
const soon = { timeout: 15_000 };

test("an outcome is not recorded over a reply that came while it was written (PH-12)", async ({
  page,
}) => {
  const { hub, says } = await live(page);
  const d = view(page);
  await d.getByRole("button", { name: "Resolve with an answer" }).click();
  const form = d.getByRole("form", { name: "Resolve" });
  await form.getByLabel("Answer", { exact: true }).fill("Indicated");
  await form.getByLabel("Why").fill("Nobody said otherwise");
  says("Calibrated, or the autopilot is off");
  await expect(message(page, 2)).toContainText("Calibrated", soon);
  // The page has read it, and the owner may not have.
  await expect(d.getByText("Written since you opened this")).toContainText("#2 by Systems");
  await form.getByRole("button", { name: "Resolve" }).click();
  await expect(form.getByRole("alert")).toContainText("Someone has written since you read it");
  await expect(form.getByLabel("Answer", { exact: true })).toHaveValue("Indicated");
  await page.screenshot({ path: "test-results/discussion-since.png", fullPage: true });
  // What the owner marks as seen here is no news, and leaves the form as it is.
  await message(page, 2).getByRole("button", { name: "Mark as seen" }).click();
  await expect(d.getByText("Marked #2 as seen")).toBeVisible();
  await form.getByLabel("Answer", { exact: true }).fill("Calibrated");
  await form.getByRole("button", { name: "Resolve" }).click();
  await expect(form).toHaveCount(0);
  await expect(d.locator(".discussion-outcome")).toContainText("Calibrated");
  await expect(d.getByRole("heading", { name: "Which airspeed?" })).toBeFocused();
  hub.close();
});

test("a message written meanwhile is not shared unread, nor a reply sent to more than knew (PH-14)", async ({
  page,
}) => {
  const { hub, air, id, says } = await live(page);
  const d = view(page);
  const reply = d.getByRole("form", { name: "Reply" });
  const text = reply.getByRole("textbox", { name: "Reply", exact: true });
  await text.fill("Between us: hurry");
  await d.getByRole("button", { name: "Share", exact: true }).click();
  const form = d.getByRole("form", { name: "Share" });
  await form.getByLabel("Project").selectOption("Air data");
  await form.getByLabel("What they can read").selectOption("Everything so far");
  says("Between us: the sensor drifts");
  await expect(message(page, 2)).toContainText("drifts", soon);
  await form.getByRole("button", { name: "Share", exact: true }).click();
  await expect(form.getByRole("alert")).toContainText("Someone has written since you read it");
  await form.getByLabel("What they can read").selectOption("Only what is written from now on");
  await form.getByRole("button", { name: "Share", exact: true }).click();
  await expect(d.getByRole("region", { name: "Shared with" })).toContainText("Air data");
  // The reply was begun before, so it goes nowhere until the owner was told.
  await expect(reply).toContainText("and those of Air data");
  await reply.getByRole("button", { name: "Post reply" }).click();
  await expect(reply.getByRole("alert")).toContainText("shared with others while you wrote");
  await expect(text).toHaveValue("Between us: hurry");
  await text.fill("Hurry, please");
  await reply.getByRole("button", { name: "Post reply" }).click();
  await expect(message(page, 3)).toContainText("Hurry, please");
  const got = hub.agent("Systems", "discussions", { id }, air) as unknown as {
    discussion: { messages: { body: string }[] };
  };
  expect(got.discussion.messages.map((m) => m.body)).toEqual(["Hurry, please"]);
  hub.close();
});

test("what is typed is there again after a look elsewhere, until it is sent or cancelled (PH-12)", async ({
  page,
}) => {
  const { hub, ask } = await live(page);
  const d = view(page);
  const reply = d.getByRole("textbox", { name: "Reply", exact: true });
  const resolve = d.getByRole("form", { name: "Resolve" });
  await reply.fill("I think it is");
  await d.getByRole("button", { name: "Resolve with an answer" }).click();
  await resolve.getByLabel("Why").fill("Half a reason");
  ask("Which altitude?");
  await expect(row(page, /Which altitude/)).toBeVisible(soon);
  await row(page, /Which altitude/).click();
  await expect(reply).toHaveValue("");
  await expect(resolve).toHaveCount(0);
  await d.getByRole("button", { name: "New discussion" }).click();
  await d.getByLabel("Subject").fill("Which heading?");
  await d.getByLabel("Addressed to").selectOption("An agent");
  await d.getByLabel("Agent's name").fill("Systems");
  await row(page, /Which airspeed/).click();
  await expect(reply).toHaveValue("I think it is");
  await expect(resolve.getByLabel("Why")).toHaveValue("Half a reason");
  await d.getByRole("button", { name: "New discussion" }).click();
  await expect(d.getByLabel("Subject")).toHaveValue("Which heading?");
  await expect(d.getByLabel("Agent's name")).toHaveValue("Systems");
  await d.getByRole("button", { name: "Cancel" }).click();
  await d.getByRole("button", { name: "New discussion" }).click();
  await expect(d.getByLabel("Subject")).toHaveValue("");
  await d.getByRole("button", { name: "Cancel" }).click();
  // Cancel gives the focus back to what opened the form.
  await resolve.getByRole("button", { name: "Cancel" }).click();
  const opener = d.getByRole("button", { name: "Resolve with an answer" });
  await expect(opener).toBeFocused();
  await opener.click();
  await expect(resolve.getByLabel("Why")).toHaveValue("");
  hub.close();
});

test("a read that fails leaves the page and its forms as they are (PH-13)", async ({ page }) => {
  const { hub, says, setGone } = await live(page);
  const d = view(page);
  const reply = d.getByRole("textbox", { name: "Reply", exact: true });
  await reply.fill("I think it is");
  setGone(true);
  says("Calibrated");
  await expect(d.getByRole("alert")).toContainText("Could not read the latest", soon);
  await expect(message(page, 1)).toBeVisible();
  await expect(reply).toHaveValue("I think it is");
  setGone(false);
  await d.getByRole("button", { name: "Try again" }).click();
  await expect(message(page, 2)).toContainText("Calibrated");
  await expect(d.getByRole("alert")).toHaveCount(0);
  await expect(reply).toHaveValue("I think it is");
  hub.close();
});

test("work an agent links while the page is open has its key and title (PH-12)", async ({
  page,
}) => {
  const { hub, id } = await live(page);
  const { revision = 0 } = hub.list().projects[0] ?? {};
  const filed = hub.agent("Systems", "issue", {
    expectedRevision: revision,
    title: "Publish calibrated airspeed",
    scope: "The radio's page",
    acceptance: "It shows calibrated airspeed",
    dependencies: [],
  }) as unknown as { id: string };
  hub.agent("Systems", "discuss", { discussion: id, action: { type: "link", item: filed.id } });
  await expect(view(page).getByRole("region", { name: "Linked work" })).toContainText(
    "RA-1 · Publish calibrated airspeed",
    soon,
  );
  hub.close();
});
