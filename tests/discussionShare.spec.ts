import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";

/* One discussion shared with another project (PH-14), all of it made up. */
const view = (page: Page) => page.locator("main > .page");
const message = (page: Page, n: number) =>
  view(page).getByRole("article", { name: `Message ${n}`, exact: true });
const list = (page: Page) => view(page).getByRole("list", { name: "Discussions" });
async function visit(page: Page, project: string) {
  await page.getByRole("link", { name: "Now" }).first().click();
  await page
    .getByRole("region", { name: "Projects" })
    .getByRole("button", { name: project, exact: true })
    .click();
  await view(page)
    .getByRole("navigation", { name: "More about this project" })
    .getByRole("link", { name: "Discussions" })
    .click();
}
const post = async (page: Page, text: string) => {
  await view(page).getByRole("textbox", { name: "Reply", exact: true }).fill(text);
  await view(page).getByRole("button", { name: "Post reply" }).click();
};

test("the owner shares a discussion from a message on, and stops it again (PH-14)", async ({
  page,
}) => {
  await page.goto("/");
  await visit(page, "Pocket Synth");
  const d = view(page);
  await d.getByRole("button", { name: "New discussion" }).click();
  await d.getByLabel("Subject").fill("Which connector?");
  await d.getByLabel("Message", { exact: true }).fill("Private: we have only two weeks");
  await d.getByRole("button", { name: "Start discussion" }).click();
  await post(page, "USB-C or barrel?");
  await expect(message(page, 2)).toContainText("USB-C or barrel?");

  // Where it starts has to be chosen, and the form says what that gives.
  await d.getByRole("button", { name: "Share", exact: true }).click();
  const form = d.getByRole("form", { name: "Share" });
  await form.getByLabel("Project").selectOption("Oak Workbench");
  await form.getByRole("button", { name: "Share", exact: true }).click();
  await expect(form).toBeVisible();
  await form.getByLabel("What they can read").selectOption("Everything so far");
  await expect(form).toContainText("messages #1 to #2 and everything written from now on");
  await form.getByLabel("What they can read").selectOption("From message #2");
  await expect(form).toContainText("message #2 and everything written from now on");
  await expect(form).toContainText("1 earlier message stays private");
  await form.getByRole("button", { name: "Share", exact: true }).click();
  const shared = d.getByRole("region", { name: "Shared with" });
  await expect(shared).toContainText("Oak Workbench · everyone");
  await expect(shared).toContainText("from message #2");
  await expect(d.getByRole("form", { name: "Reply" })).toContainText("and those of Oak Workbench");
  await page.screenshot({ path: "test-results/share-home.png", fullPage: true });

  // The other project's page shows what its agents get, and leads back.
  await visit(page, "Oak Workbench");
  await expect(list(page)).toContainText("Shared by Pocket Synth");
  await list(page)
    .getByRole("button", { name: /Which connector/ })
    .click();
  await expect(d).toContainText("1 earlier message is not shared");
  await expect(message(page, 2)).toContainText("USB-C or barrel?");
  await expect(d).not.toContainText("two weeks");
  await expect(d.getByRole("button", { name: "Share", exact: true })).toHaveCount(0);
  await d.getByLabel("Search discussions").fill("weeks");
  await expect(d).toContainText("No discussions match");
  await d.getByLabel("Search discussions").fill("");
  await post(page, "USB-C, please");
  await expect(message(page, 3)).toContainText("USB-C, please");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "test-results/share-guest.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  // A project that was not chosen has nothing of it.
  await visit(page, "Macro Pad");
  await expect(d).toContainText("No discussions yet");

  await visit(page, "Oak Workbench");
  await list(page)
    .getByRole("button", { name: /Which connector/ })
    .click();
  await d.getByRole("button", { name: "Open it in Pocket Synth" }).click();
  await expect(message(page, 1)).toContainText("two weeks");
  await expect(message(page, 3)).toContainText("USB-C, please");
  await shared.getByRole("button", { name: "Stop sharing with Oak Workbench" }).click();
  await expect(shared).toContainText("Nobody now");
  await expect(shared).toContainText("Earlier sharing (1)");
  await visit(page, "Oak Workbench");
  await expect(d).toContainText("No discussions yet");
});

test("an agent in the other project answers, and a draft for one project is not sent to two (PH-14)", async ({
  page,
}) => {
  const { module } = await runnerImport<typeof import("./fixtures/discussions")>(
    fileURLToPath(new URL("./fixtures/discussions.ts", import.meta.url)),
  );
  const { module: prefs } = await runnerImport<typeof import("../packages/contracts/preferences")>(
    fileURLToPath(new URL("../packages/contracts/preferences.ts", import.meta.url)),
  );
  const hub = await module.hub();
  const air = hub.add("Air data", "AD");
  await page.exposeFunction("hubList", () => hub.list());
  await page.exposeFunction("hubDiscuss", (input: unknown) => hub.discuss(input));
  await page.exposeFunction("hubWaiting", () => hub.waiting());
  await page.exposeFunction("hubAccess", () => ({
    grants: [
      {
        id: "g",
        name: "Systems",
        started: 0,
        scope: { projectId: air, write: true, expires: Date.now() + 600_000 },
      },
    ],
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
  const { discussion } = hub.agent("App", "discuss", {
    action: {
      type: "start",
      kind: "question",
      subject: "Which airspeed?",
      body: "Indicated or calibrated?",
      to: { kind: "Agent", name: "Systems" },
      audience: "project",
    },
  });
  await page.goto("/");
  await visit(page, "Radio");
  await list(page)
    .getByRole("button", { name: /Which airspeed/ })
    .click();
  await expect(message(page, 1)).toContainText("Systems has no open access");
  // A draft from before the sharing is kept, and is sent only once the audience was shown.
  await view(page).getByRole("textbox", { name: "Reply", exact: true }).fill("Between us: hurry");
  const guest = { project: air, name: "Systems" };
  const share = { type: "share", guest, from: discussion, seen: 1 };
  hub.discuss({
    type: "write",
    command: { requestId: crypto.randomUUID(), projectId: hub.id, discussion, action: share },
  });
  await view(page).getByRole("button", { name: "Post reply" }).click();
  const reply = view(page).getByRole("form", { name: "Reply" });
  await expect(reply.getByRole("alert")).toContainText("shared with another project");
  await expect(reply).toContainText("and those of Systems in Air data");
  await expect(reply.getByRole("textbox", { name: "Reply", exact: true })).toHaveValue(
    "Between us: hurry",
  );
  await expect(message(page, 1)).toContainText("Waits in Hub for Systems");
  hub.agent(
    "Systems",
    "discuss",
    {
      discussion,
      action: { type: "reply", to: null, body: "Calibrated", answer: true, audience: "shared" },
    },
    air,
  );
  await expect(message(page, 2)).toContainText("Systems (agent, s1) from Air data", {
    timeout: 15_000,
  });
  await page.screenshot({ path: "test-results/share-agent.png", fullPage: true });
  hub.close();
});
