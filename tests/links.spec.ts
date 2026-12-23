import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import { openHub } from "./fixtures/hub-page";
import {
  goTo,
  issue,
  newTask,
  openProject,
  projectLink,
  ready,
  settingsButton,
  view,
} from "./fixtures/nav";

/* Links from a chat (B128, W24): what the page does with a key, the switch, and what Chromium sends. */

/** What the window hears when a link opens: one event with a key. */
const link = (page: Page, key: unknown) =>
  page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent("portfolio:link", { detail })),
    key,
  );
const line = (page: Page) => page.locator(".link-line");
const said = (page: Page) => line(page).getByRole("status");
const item = (page: Page, title: string) =>
  issue(page).getByRole("heading", { name: title, exact: true });
const issues = (hub: Awaited<ReturnType<typeof openHub>>) => {
  hub.issue("Tune the filter");
  hub.issue("Draw the panel");
};

test("a link opens its issue beside the page, and closing it gives the page back (W24)", async ({
  page,
}) => {
  const hub = await openHub(page, { before: issues });
  await ready(page);
  await goTo(page, "Issues");
  await link(page, "RA-2");
  await expect(item(page, "Draw the panel")).toBeVisible();
  // In small letters too, as in a branch.
  await link(page, "ra-1");
  await expect(item(page, "Tune the filter")).toBeVisible();
  // One that was filed a moment ago, and that this window hasn't read yet.
  hub.issue("Solder the board");
  await link(page, "RA-3");
  await expect(item(page, "Solder the board")).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Issues", level: 1 })).toBeVisible();
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(issue(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Issues", level: 1 })).toBeVisible();
});

test("a link that comes before the catalog is read opens once it is, and only the last (W24)", async ({
  page,
}) => {
  await openHub(page, { before: issues });
  await page.addInitScript(() => {
    const { portfolio } = window as unknown as { portfolio: { list: () => Promise<unknown> } };
    const list = portfolio.list;
    portfolio.list = () => new Promise((done) => setTimeout(() => list().then(done), 700));
  });
  await page.reload();
  await expect(page.getByText("Loading projects…")).toBeVisible();
  await link(page, "RA-1");
  await link(page, "RA-2");
  await expect(item(page, "Draw the panel")).toBeVisible();
  await ready(page);
});

test("a key that nothing has changes nothing, and Hub says so (W24)", async ({ page }) => {
  await openHub(page, { before: issues });
  await ready(page);
  await goTo(page, "Issues");
  await link(page, "RA-99");
  await expect(said(page)).toHaveText("There is no RA-99 in this Hub.");
  await expect(page.getByRole("heading", { name: "Issues", level: 1 })).toBeFocused();
  await line(page).getByRole("button", { name: "Close this message" }).click();
  await expect(line(page)).toHaveCount(0);
  // Anything that isn't a key isn't even looked up.
  for (const other of ["", "RA", "RA-1/approve", "<b>RA-1</b>", 7, null, { key: "RA-1" }])
    await link(page, other);
  await page.waitForTimeout(500);
  await expect(line(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Issues", level: 1 })).toBeVisible();
  // The next link takes the place of what was said.
  await link(page, "XX-1");
  await expect(said(page)).toHaveText("There is no XX-1 in this Hub.");
  await link(page, "RA-1");
  await expect(item(page, "Tune the filter")).toBeVisible();
  await expect(line(page)).toHaveCount(0);
});

test("a link waits for a dialog, says so there, and opens when it closes (W24)", async ({
  page,
}) => {
  await openHub(page, { before: issues });
  await ready(page);
  await settingsButton(page).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByLabel("New name").fill("Someday");
  await link(page, "RA-1");
  await link(page, "RA-2");
  // In the dialog, since nothing outside it can be read or pressed while it is open.
  await expect(settings.getByRole("status").filter({ hasText: "RA-2" })).toHaveText(
    "RA-2 opens when you close this.",
  );
  await page.waitForTimeout(700);
  await expect(settings.getByLabel("New name")).toHaveValue("Someday");
  await expect(settings.getByLabel("New name")).toBeFocused();
  await settings.getByRole("button", { name: "Cancel" }).click();
  await expect(item(page, "Draw the panel")).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  // The owner can also let it go.
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await link(page, "RA-1");
  await palette.getByRole("button", { name: "Close this message" }).click();
  await expect(line(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(item(page, "Draw the panel")).toBeVisible();
});

test("a link never takes what the owner is writing (W24)", async ({ page }) => {
  await openHub(page, { before: issues });
  await ready(page);
  await openProject(page, "Radio");
  await projectLink(page, "Discussions");
  await view(page).getByRole("button", { name: "New discussion" }).click();
  const subject = view(page).getByRole("textbox", { name: "Subject" });
  await subject.fill("Which capacitor?");
  // It opens beside what is typed on the page.
  await link(page, "RA-2");
  await expect(item(page, "Draw the panel")).toBeVisible();
  await expect(subject).toHaveValue("Which capacitor?");
  await expect(line(page)).toHaveCount(0);

  // In the panel it would take the place of what is typed there.
  await issue(page).getByRole("button", { name: "Edit", exact: true }).click();
  const title = issue(page).getByLabel("Title", { exact: true });
  await title.fill("Draw the front panel");
  const waits = "RA-1 opens when you've saved or closed what you're writing.";
  await link(page, "RA-1");
  await expect(said(page)).toHaveText(waits);
  await page.waitForTimeout(700);
  await expect(title).toHaveValue("Draw the front panel");
  await issue(page).getByRole("button", { name: "Save item" }).click();
  await expect(item(page, "Tune the filter")).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  // Saved, and the page still has what was typed there.
  await issue(page).getByRole("button", { name: "Back to the issue before" }).click();
  await expect(item(page, "Draw the front panel")).toBeVisible();
  await expect(subject).toHaveValue("Which capacitor?");

  // A new task counts as well, and the owner can let the link go.
  await newTask(page);
  await issue(page).getByLabel("Title", { exact: true }).fill("Order the case");
  await link(page, "RA-1");
  await expect(said(page)).toHaveText(waits);
  await line(page).getByRole("button", { name: "Close this message" }).click();
  await expect(line(page)).toHaveCount(0);
  await issue(page).getByRole("button", { name: "Save item" }).click();
  await expect(item(page, "Order the case")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(item(page, "Order the case")).toBeVisible();
});

test("Settings has one switch for links, and says when another program has the address (W24)", async ({
  page,
}) => {
  await openHub(page);
  await page.addInitScript(() => {
    const state = { on: true, state: "listening", fails: false };
    Object.assign(window, { links: state });
    const { portfolio } = window as unknown as { portfolio: object };
    Object.assign(portfolio, {
      links: async (input: { type: string; on?: boolean }) => {
        if (state.fails) throw Error("No");
        if (input.type === "open") {
          state.on = !!input.on;
          state.state = input.on ? "taken" : "off";
        }
        return { on: state.on, state: state.state };
      },
    });
  });
  await page.reload();
  await ready(page);
  await settingsButton(page).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  const panel = settings.getByRole("region", { name: "Links from chats" });
  const open = () => settings.getByRole("button", { name: "Links from chats" }).click();
  const box = panel.getByRole("checkbox", { name: "Open issues from links in a chat" });
  const taken = "Another program uses the address for links, so links from chats don't open here.";
  await open();
  await expect(box).toBeChecked();
  await expect(panel).toContainText("It works while Hub is open.");
  await expect(panel.getByRole("status")).toBeEmpty();
  await box.uncheck();
  await expect(box).not.toBeChecked();
  await expect(panel.getByRole("status")).toBeEmpty();
  await box.check();
  await expect(panel.getByRole("status")).toHaveText(taken);
  // A switch that didn't go through stays as it was.
  await page.evaluate(() =>
    Object.assign((window as never as { links: object }).links, { fails: true }),
  );
  await box.click();
  await expect(panel.getByRole("alert")).toHaveText("That didn't work. Try again.");
  await expect(box).toBeChecked();
  await page.evaluate(() =>
    Object.assign((window as never as { links: object }).links, {
      fails: false,
      state: "elsewhere",
    }),
  );
  await settings.getByRole("button", { name: "Backup" }).click();
  await open();
  await expect(box).toBeDisabled();
  await expect(panel.getByRole("status")).toHaveText(
    "Links open in the Hub you use every day, and this is another copy.",
  );
});

test("the browser demo has no links from chats (W24)", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  await link(page, "PS-1");
  await link(page, "XX-99");
  await page.waitForTimeout(500);
  await expect(line(page)).toHaveCount(0);
  await ready(page);
  await settingsButton(page).click();
  await expect(
    page
      .getByRole("dialog", { name: "Settings" })
      .getByRole("button", { name: "Links from chats" }),
  ).toHaveCount(0);
});

test("a real browser opens a link that comes from outside, and none from a web page (W24)", async ({
  page,
}) => {
  const file = fileURLToPath(new URL("../packages/platform/links.ts", import.meta.url));
  const { listenForLinks } = (await runnerImport<typeof import("../packages/platform/links")>(file))
    .module;
  const opened: string[] = [];
  let time = 0;
  const server = await listenForLinks({
    port: 0,
    open: (key) => opened.push(key),
    now: () => {
      time += 5000;
      return time;
    },
  });
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  try {
    const at = `http://localhost:${server.port}/PH-48`;
    // As another program does: nobody's page asks for it.
    await page.goto(at);
    await expect(page.locator("body")).toHaveText("Hub is opening PH-48. You can close this tab.");
    await expect(page.locator("body")).toHaveCSS("text-align", "center");
    expect(opened).toEqual(["PH-48"]);
    expect(errors.filter((text) => /Content Security Policy/.test(text))).toEqual([]);
    await page.goto(`http://127.0.0.1:${server.port}/PH-49`);
    expect(opened).toEqual(["PH-48", "PH-49"]);

    // A web page can't, by a link, a new window, a redirect of its own, a frame or a request.
    await page.route("https://page.example/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<a href="${at}" rel="noreferrer">Open</a><iframe src="${at}"></iframe><img src="${at}">`,
      }),
    );
    await page.goto("https://page.example/");
    const heard = await page.evaluate(
      (url) =>
        fetch(url, { mode: "no-cors" }).then(
          () => "heard",
          () => "nothing",
        ),
      at,
    );
    expect(heard).toBe("nothing");
    const [popup] = await Promise.all([
      page.waitForEvent("popup"),
      page.evaluate((url) => void window.open(url), at),
    ]);
    await popup.waitForLoadState().catch(() => {});
    await popup.close();
    await page.getByRole("link", { name: "Open" }).click();
    await expect(page.locator("body")).toHaveText(/^Hub opens links from other programs/);
    await page.goto("https://page.example/");
    await page.evaluate((url) => void location.replace(url), at);
    await expect(page.locator("body")).toHaveText(/^Hub opens links from other programs/);
    expect(opened).toEqual(["PH-48", "PH-49"]);
  } finally {
    await server.close();
  }
});
