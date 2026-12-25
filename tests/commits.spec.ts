import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { Project } from "../packages/contracts";
import type { CommitRow, CommitsRequest, CommitsResult } from "../packages/contracts/commits";
import { issue, issueRow, openPart, openProject, projectIssues, view } from "./fixtures/nav";

/* What Git has of finished work (B164): a line on the issue and a list in the project's Details.
   A stubbed desktop answers, with made-up commits. */
const noon = Date.parse("2026-12-21T12:00:00Z");
const minute = 60_000;
const day = 24 * 60 * minute;
const commit = "1a2b3c4";

/** A project linked to a Git folder, with issues handed in and one that is still being worked on. */
async function bench(titles: string[], git = true) {
  const { module } = await runnerImport<typeof import("./fixtures/pulls")>(
    fileURLToPath(new URL("./fixtures/pulls.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  const b = module.bench(null, "presets");
  b.state.now -= 60 * minute;
  const ids = titles.map((title, i) => {
    const id = b.file(title);
    b.deliver(id, "It works", { candidate: `${commit}${i}` });
    return id;
  });
  b.claim(b.file("Still at it"));
  if (git)
    b.state.p = {
      ...b.state.p,
      locations: [
        {
          ...{ id: crypto.randomUUID(), kind: "git", path: "/work/presets", platform: "linux" },
          ...{ rootDevice: "1", device: "1", fileId: "2" },
        },
      ],
    };
  return { b, ids };
}
type Stub = { said: CommitsResult | "fails"; asked: CommitsRequest[] };
async function open(page: Page, p: Project, said: CommitsResult | "fails", old = false) {
  const { defaults } = await import("../packages/contracts/preferences");
  await page.clock.install({ time: new Date(noon) });
  await page.addInitScript(
    ({ p, said, prefs, old }) => {
      const stub: Stub = { said, asked: [] };
      const commits = async (cmd: CommitsRequest) => {
        stub.asked.push(cmd);
        if (stub.said === "fails") throw Error("Unavailable");
        const { rows, ...rest } = stub.said;
        return { ...rest, rows: rows.filter(({ item }) => !cmd.item || cmd.item === item) };
      };
      Object.assign(window, {
        stub,
        portfolio: {
          list: async () => ({ version: 2, projects: [p] }),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
          usage: async () => 0,
          inbox: async () => ({ state: { pending: [] } }),
          access: async () => ({ grants: [], events: [], changes: 0 }),
          discover: async () => ({ kind: "watches", roots: [] }),
          ...(old ? {} : { commits }),
        },
      });
    },
    { p, said, prefs: defaults(), old },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
}
const asked = (page: Page) => page.evaluate(() => (window as unknown as { stub: Stub }).stub.asked);
const say = (page: Page, said: CommitsResult | "fails") =>
  page.evaluate((said) => {
    (window as unknown as { stub: Stub }).stub.said = said;
  }, said);
const list = (rows: CommitRow[], more: Partial<CommitsResult> = {}): CommitsResult => ({
  ...{ rows, looked: 3, more: 0, at: noon - 2 * minute },
  ...{ remote: "github", heard: noon - 3 * day },
  ...more,
});
const row = (item: string, more: Partial<CommitRow> = {}): CommitRow => ({
  ...{ item, commit, main: "no", branch: "main", remote: "github", heard: noon - 3 * day },
  ...more,
});
const line = (page: Page) => issue(page).locator(".commit-line");
const settle = (page: Page) => page.clock.runFor(500);
const press = (scope: Locator, name: string) =>
  scope.getByRole("button", { name, exact: true }).click();

test("an issue in review says what Git doesn't have of it, and how old that is (B164)", async ({
  page,
}) => {
  const { b, ids } = await bench(["Find items"]);
  const [id = ""] = ids;
  await open(page, b.state.p, list([row(id, { away: "remote", files: "changed" })]));
  await openProject(page, "Presets");
  await projectIssues(page, true);
  await settle(page);
  // Nobody has looked at an issue or the list yet.
  expect(await asked(page)).toEqual([]);
  await issueRow(page, "Find items").getByRole("button").first().click();
  await expect(issue(page).getByRole("heading", { name: /Find items/ })).toBeVisible();
  await settle(page);
  await expect(line(page)).toHaveText(
    `Commit ${commit} isn't in main. No branch on GitHub has it. That's as of the last fetch or push, 3 days ago. The folder where it is checked out has changes that aren't committed. Refresh`,
  );
  expect(await asked(page)).toEqual([{ projectId: "presets", item: id }]);
  await page.screenshot({ path: "test-results/commits-issue.png" });

  // It stands as it was read, and says so once that was a while ago.
  await page.clock.runFor(10 * minute);
  await expect(line(page)).toContainText(/Hub looked 1[12] min ago\. Refresh$/);
  expect(await asked(page)).toHaveLength(1);
  await say(page, list([]));
  await press(line(page), "Refresh");
  await expect(line(page)).toHaveCount(0);
  expect((await asked(page)).at(-1)).toEqual({ projectId: "presets", item: id, again: true });

  // One that isn't finished says nothing, and Hub doesn't look.
  await issueRow(page, "Still at it").getByRole("button").first().click();
  await expect(issue(page).getByRole("heading", { name: /Still at it/ })).toBeVisible();
  await settle(page);
  expect(await asked(page)).toHaveLength(2);
});

test("a project lists its finished issues with something missing (B164)", async ({ page }) => {
  const { b, ids } = await bench(["Find items", "Name a preset", "Undo a rename"]);
  const [one = "", two = "", three = ""] = ids;
  b.pass(two);
  const rows = [
    row(one),
    row(two, { maybe: true, away: "remote" }),
    row(three, { main: "here", away: "remote" }),
  ];
  await open(page, b.state.p, list(rows, { more: 1 }));
  await openProject(page, "Presets");
  await settle(page);
  expect(await asked(page)).toEqual([]);
  const part = await openPart(page, "Finished work in Git");
  await settle(page);
  await expect(part.getByRole("status")).toHaveText(
    "Hub looked at the commits of 3 finished issues, 2 minutes ago. It knows GitHub as of the last fetch or push, 3 days ago. Refresh",
  );
  const missing = part.getByRole("region", { name: "Something is missing (2)" });
  await expect(missing.getByRole("listitem")).toHaveText([
    `PS-1 Find itemsReview. Commit ${commit} isn't in main.`,
    `PS-3 Undo a renameReview. Commit ${commit} is in main on this computer, but not on GitHub yet.`,
  ]);
  const unsure = part.getByRole("region", { name: "Hub can't tell (1)" });
  await expect(unsure.getByRole("listitem")).toHaveText([
    `PS-2 Name a presetDone. Commit ${commit} isn't in main. If it went in by a squash or a rebase, Hub can't tell. No branch on GitHub has it.`,
  ]);
  await expect(part).toContainText("Hub left out 1 issue that was handed in longest ago.");
  await page.screenshot({ path: "test-results/commits-list.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: "test-results/commits-narrow.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  await missing.getByRole("button", { name: /Undo a rename/ }).click();
  await expect(issue(page).getByRole("heading", { name: /Undo a rename/ })).toBeVisible();
  await settle(page);
  await expect(line(page)).toContainText("not on GitHub yet");

  // It reads each time it is opened and not in between.
  await press(issue(page), "Close");
  const before = (await asked(page)).filter(({ item }) => !item).length;
  await part.locator("summary").click();
  await settle(page);
  await part.locator("summary").click();
  await say(page, list([]));
  await settle(page);
  await expect(part).toContainText("Hub found nothing missing.");
  expect((await asked(page)).filter(({ item }) => !item)).toHaveLength(before + 1);

  // When it can't look, what it read last stays, and it says that it couldn't.
  await say(page, "fails");
  await press(part, "Refresh");
  await expect(part).toContainText("Hub couldn't read this project's commits just now. Refresh");
  await expect(part).toContainText("Hub found nothing missing.");
  await say(page, { rows: [], looked: 3, more: 0, at: noon, why: "away" });
  await press(part, "Refresh");
  await expect(part).toContainText(
    "This project's Git folder can't be reached now, so Hub can't tell what was merged.",
  );
  await expect(part).not.toContainText("nothing missing");
  await say(page, { rows: [], looked: 3, more: 0, at: noon, alone: true });
  await press(part, "Refresh");
  await expect(part).toContainText(
    "This Git folder has no remote, so as far as Hub knows its commits are only on this computer.",
  );
  await expect(part).toContainText("Hub found nothing else missing.");
});

test("a long list shows a part at a time (B164)", async ({ page }) => {
  const titles = Array.from({ length: 30 }, (_, i) => `Item ${i + 1}`);
  const { b, ids } = await bench(titles);
  await open(
    page,
    b.state.p,
    list(
      ids.map((id) => row(id)),
      { looked: 30 },
    ),
  );
  await openProject(page, "Presets");
  const part = await openPart(page, "Finished work in Git");
  await settle(page);
  await expect(part.getByRole("listitem")).toHaveCount(20);
  await press(part, "Show more (10 left)");
  await expect(part.getByRole("listitem")).toHaveCount(30);
});

for (const [what, git, old] of [
  ["without Git", false, false],
  ["in an older app", true, true],
] as const)
  test(`there is nothing of it ${what} (B164)`, async ({ page }) => {
    const { b, ids } = await bench(["Find items"], git);
    await open(page, b.state.p, list(ids.map((id) => row(id))), old);
    await openProject(page, "Presets");
    await expect(view(page).getByText("Git and GitHub", { exact: true })).toBeVisible();
    await expect(view(page).getByText("Finished work in Git")).toHaveCount(0);
    await projectIssues(page, true);
    await issueRow(page, "Find items").getByRole("button").first().click();
    await settle(page);
    await expect(issue(page).getByRole("heading", { name: /Find items/ })).toBeVisible();
    await expect(line(page)).toHaveCount(0);
    expect(await asked(page)).toEqual([]);
  });
