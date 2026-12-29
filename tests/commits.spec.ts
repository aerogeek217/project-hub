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
async function bench(titles: string[], git = true, folders = ["/work/presets"]) {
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
      locations: folders.map((path, i) => ({
        ...{ id: crypto.randomUUID(), kind: "git" as const, path, platform: "linux" as const },
        ...{ rootDevice: "1", device: "1", fileId: `${i + 2}` },
      })),
    };
  return { b, ids };
}
type Stub = { said: CommitsResult | "fails"; asked: CommitsRequest[]; project: Project };
async function open(page: Page, p: Project, said: CommitsResult | "fails", old = false) {
  const { defaults } = await import("../packages/contracts/preferences");
  await page.clock.install({ time: new Date(noon) });
  await page.addInitScript(
    ({ p, said, prefs, old }) => {
      const stub: Stub = { said, asked: [], project: p };
      const commits = async (cmd: CommitsRequest) => {
        stub.asked.push(cmd);
        if (stub.said === "fails") throw Error("Unavailable");
        const { rows, ...rest } = stub.said;
        return { ...rest, rows: rows.filter(({ item }) => !cmd.item || cmd.item === item) };
      };
      Object.assign(window, {
        stub,
        portfolio: {
          list: async () => ({ version: 2, projects: [stub.project] }),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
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
/** Someone changed the project, and the window hears it. */
const change = (page: Page, project: Project) =>
  page.evaluate((project) => {
    (window as unknown as { stub: Stub }).stub.project = project;
    window.dispatchEvent(new Event("portfolio:changed"));
  }, project);
const list = (rows: CommitRow[], more: Partial<CommitsResult> = {}): CommitsResult => ({
  ...{ rows, looked: 3, finished: 3, more: 0, at: noon - 2 * minute },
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

test("an issue in review says in one line what Git has of it, with more behind a press (B164)", async ({
  page,
}) => {
  const { b, ids } = await bench(["Find items"]);
  const [id = ""] = ids;
  await open(page, b.state.p, list([row(id, { away: "remote", files: "changed", waits: true })]));
  await openProject(page, "Presets");
  await projectIssues(page, true);
  await settle(page);
  // Nobody has looked at an issue or the list yet.
  expect(await asked(page)).toEqual([]);
  await issueRow(page, "Find items").getByRole("button").first().click();
  await expect(issue(page).getByRole("heading", { name: /Find items/ })).toBeVisible();
  const top = line(page).locator("summary");
  await expect(top).toHaveText(`Commit ${commit}Looking in Git…`);
  /** Where the part below it would be. */
  const below = async () => {
    const box = await line(page).boundingBox();
    return (box?.y ?? 0) + (box?.height ?? 0);
  };
  const [was, high] = [await below(), (await top.boundingBox())?.height ?? 0];
  await settle(page);
  await expect(top).toHaveText(`Commit ${commit}Not merged, with uncommitted files`);
  // Nothing moved when the answer came, and it is one line.
  expect(await below()).toBe(was);
  expect(high).toBeLessThan(34);
  expect(await asked(page)).toEqual([{ projectId: "presets", item: id }]);
  await page.screenshot({ path: "test-results/commits-issue.png" });
  await top.click();
  await expect(line(page).locator("p")).toHaveText(
    `Commit ${commit} isn't in “main” yet, and no branch on GitHub has it. Once it's approved, push it and merge it. That's as of the last fetch or push, 3 days ago. The folder where the commit is checked out has uncommitted changes. Commit any that belong to this issue. Refresh`,
  );
  await page.screenshot({ path: "test-results/commits-issue-open.png" });

  // It stands as it was read, and says so once that was a while ago.
  await page.clock.runFor(10 * minute);
  await expect(line(page)).toContainText(/Last checked 1[12] min ago\. Refresh$/);
  expect(await asked(page)).toHaveLength(1);
  // When it can't look it says so, keeps what it knew, and the focus stays.
  await say(page, "fails");
  await press(line(page), "Refresh");
  await expect(line(page)).toContainText(
    /Last checked 1[12] min ago\. Hub couldn't look in Git just now\. Refresh$/,
  );
  await expect(line(page).getByRole("button", { name: "Refresh" })).toBeFocused();
  await say(page, list([row(id, { main: "unsure", why: "failed" })]));
  await press(line(page), "Refresh");
  await expect(line(page)).toContainText("isn't in “main” yet");
  await expect(line(page)).toContainText("Hub couldn't look in Git just now. Refresh");
  // Nothing is missing any more, and it says that too.
  await say(page, list([row(id, { away: "remote" })]));
  await press(line(page), "Refresh");
  await expect(top).toHaveText(`Commit ${commit}Not merged or pushed, as of 3 days ago`);
  // It has room for all of it.
  expect(await top.evaluate((one) => one.scrollWidth <= one.clientWidth)).toBe(true);
  await say(page, list([row(id, { main: "same", came: noon - 30 * day })]));
  await press(line(page), "Refresh");
  await expect(top).toHaveText(`Commit ${commit}Its files went into “main” on Nov 21, 2026`);
  await expect(line(page)).toContainText(
    "went into “main” on GitHub on Nov 21, 2026 exactly as committed",
  );
  await expect(line(page)).toContainText("Hub can't tell whether someone took them out later.");
  await expect(line(page)).not.toContainText("othing left");
  expect(await top.evaluate((one) => one.scrollWidth <= one.clientWidth)).toBe(true);
  await say(page, list([row(id, { main: "in", waits: true })]));
  await press(line(page), "Refresh");
  await expect(top).toHaveText(`Commit ${commit}Nothing is missing`);
  await expect(line(page)).toContainText("There's nothing left to push or merge.");
  await expect(line(page)).not.toContainText("couldn't");
  await expect(line(page).getByRole("button", { name: "Refresh" })).toBeFocused();
  expect((await asked(page)).at(-1)).toEqual({ projectId: "presets", item: id, again: true });

  // One that isn't finished says nothing, and Hub doesn't look.
  const before = (await asked(page)).length;
  await issueRow(page, "Still at it").getByRole("button").first().click();
  await expect(issue(page).getByRole("heading", { name: /Still at it/ })).toBeVisible();
  await settle(page);
  await expect(line(page)).toHaveCount(0);
  expect(await asked(page)).toHaveLength(before);
});

test("an issue says that Hub can't tell, and when it couldn't look at all (B164)", async ({
  page,
}) => {
  const { b, ids } = await bench(["Find items"]);
  const [id = ""] = ids;
  const name = "\u05de\u05d9\u05d9\u05df";
  await open(page, b.state.p, "fails");
  await openProject(page, "Presets");
  await projectIssues(page, true);
  await issueRow(page, "Find items").getByRole("button").first().click();
  await settle(page);
  const top = line(page).locator("summary");
  await expect(top).toHaveText(`Commit ${commit}Hub couldn't look`);
  await say(page, list([row(id, { main: "unsure", why: "changed", branch: name })]));
  await top.click();
  await press(line(page), "Refresh");
  await expect(top).toHaveText(`Commit ${commit}Hub can't tell if it's merged`);
  // A name that runs the other way leaves the words around it where they are.
  await expect(line(page).locator("bdi")).toHaveText(`“${name}”`);
  await expect(line(page)).toContainText("has different versions of the files in commit");
  // The longest that it says fits.
  await say(page, list([row(id, { main: "part", files: "new" })]));
  await press(line(page), "Refresh");
  await expect(top).toContainText("Not fully merged, with uncommitted files");
  expect(await top.evaluate((one) => one.scrollWidth <= one.clientWidth)).toBe(true);
  expect((await top.boundingBox())?.height).toBeLessThan(34);
});

test("an issue says when its hand-in doesn't name one commit, and how an agent does (B164)", async ({
  page,
}) => {
  const { b, ids } = await bench(["Find items"]);
  const [id = ""] = ids;
  b.act({ type: "return", id, note: "Commit all of it" });
  b.deliver(id, "It works, but the tests aren't committed", { candidate: commit });
  await open(page, b.state.p, list([row(id)]));
  await openProject(page, "Presets");
  await projectIssues(page, true);
  await issueRow(page, "Find items").getByRole("button").first().click();
  const top = line(page).locator("summary");
  await expect(top).toHaveText("Commit: the hand-in doesn't name one clearly");
  await expect(line(page).locator("p")).toBeHidden();
  await top.click();
  await expect(line(page).locator("p")).toHaveText(
    "The hand-in mentions something that isn't committed, so Hub can't tell which commit has all of the work. Tell the agent to commit its work and hand it in again.",
  );
  await page.screenshot({ path: "test-results/commits-unclear.png" });
  await settle(page);
  expect(await asked(page)).toEqual([]);
});

test("a project with two remotes says which folder's main branch lacks it (B164)", async ({
  page,
}) => {
  const folders = ["/work/app", "/work/copy/app"];
  const { b, ids } = await bench(["Find items", "Name a preset"], true, folders);
  const [one = "", two = ""] = ids;
  const [folder = "", other = ""] = b.state.p.locations.map(({ id }) => id);
  const rows = [
    row(one, { main: "in", folder, other: { folder: other, branch: "main", main: "no" } }),
    row(two, { main: "in", folder, other: { folder: other, branch: "main", main: "unsure" } }),
  ];
  await open(page, b.state.p, list(rows));
  await openProject(page, "Presets");
  const part = await openPart(page, "Finished work in Git");
  await settle(page);
  const missing = part.getByRole("region", { name: "Something is missing (1)" });
  await expect(missing.getByRole("listitem")).toHaveText([
    `PS-1 Find itemsReview. For the folder “work/app”, commit ${commit} is in “main” on GitHub. For “copy/app”, which has a different remote, it's only partly in “main”, or not at all. Merge it there too, if this project's work belongs there.`,
  ]);
  const unsure = part.locator("details.fold");
  await unsure.locator("summary").click();
  await expect(unsure).toContainText("These are in one remote's main branch");
  await expect(unsure.getByRole("listitem")).toContainText([
    "which has a different remote, Hub can't tell.",
  ]);
  await page.screenshot({ path: "test-results/commits-two.png", fullPage: true });
  await missing.getByRole("button").click();
  await settle(page);
  await expect(line(page)).toContainText("In one main branch, but not in another");
});

test("a project that was copied from another one says what only that one lacks (B164)", async ({
  page,
}) => {
  const { b, ids } = await bench(["Find items", "Name a preset", "Sort by age"]);
  const [one = "", two = "", three = ""] = ids;
  const own = { main: "in", repo: "me/app", heard: noon - 40 * day } as const;
  const rows = [
    row(three, { main: "unsure", why: "early", waits: true }),
    row(one, { ...own, source: { repo: "them/app", is: "no" } }),
    row(two, { ...own, source: { repo: "them/app", is: "no" } }),
  ];
  await open(page, b.state.p, list(rows));
  await openProject(page, "Presets");
  const part = await openPart(page, "Finished work in Git");
  await settle(page);
  await expect(part).toContainText("Nothing else seems to be missing.");
  const unsure = part.locator("details.fold");
  await expect(unsure.locator("summary")).toHaveText("Hub can't tell (3)");
  await unsure.locator("summary").click();
  await expect(unsure.locator("section > p")).toHaveText([
    "The commits in these hand-ins were there before the work began, so Hub can't tell which ones have the work.",
    "These are in “main” of me/app, but not in the original project (them/app). That's as of the last fetch or push, 40 days ago.",
  ]);
  await expect(unsure.getByRole("listitem")).toHaveText([
    `PS-3 Sort by ageReview. Commit ${commit}.`,
    `PS-1 Find itemsReview. Commit ${commit}.`,
    `PS-2 Name a presetReview. Commit ${commit}.`,
  ]);
  await page.screenshot({ path: "test-results/commits-copied.png", fullPage: true });
  await unsure.getByRole("button", { name: /Find items/ }).click();
  await settle(page);
  await expect(line(page)).toContainText("In the main branch, not in the original");
  await unsure.getByRole("button", { name: /Sort by age/ }).click();
  await settle(page);
  await expect(line(page)).toContainText("Was there before the work began");
});

test("a project lists its finished issues with something missing (B164)", async ({ page }) => {
  const { b, ids } = await bench([
    ...["Find items", "Name a preset", "Undo a rename", "Sort by age", "Count items"],
  ]);
  const [one = "", two = "", three = "", four = "", five = ""] = ids;
  b.pass(two);
  b.pass(five);
  const rows = [
    row(one, { waits: true }),
    row(three, { main: "here", away: "remote", waits: true }),
    row(five, { main: "unsure", why: "unseen" }),
    row(two, { main: "unsure", why: "changed", away: "remote" }),
    row(four, { main: "unsure", why: "changed", waits: true }),
  ];
  await open(page, b.state.p, list(rows, { looked: 5, finished: 41 }));
  await openProject(page, "Presets");
  await settle(page);
  expect(await asked(page)).toEqual([]);
  const part = await openPart(page, "Finished work in Git");
  await settle(page);
  await expect(part.getByRole("status")).toHaveText(
    "Hub looked at 5 of 41 finished issues, 2 minutes ago. The other 36 don't say clearly which commit has the work. Hub's information about GitHub is from the last fetch or push, 3 days ago.",
  );
  const missing = part.getByRole("region", { name: "Something is missing (2)" });
  await expect(missing.getByRole("listitem")).toHaveText([
    `PS-1 Find itemsReview. Commit ${commit} isn't in “main” yet. Once it's approved, merge it.`,
    `PS-3 Undo a renameReview. Commit ${commit} is in “main” on this computer, but not on GitHub yet. Once it's approved, push “main”.`,
  ]);
  // What Hub can't tell is one closed line, and its reason stands once.
  const unsure = part.locator("details.fold");
  await expect(unsure.locator("summary")).toHaveText("Hub can't tell (3)");
  await expect(unsure.getByRole("listitem")).toHaveCount(0);
  await page.screenshot({ path: "test-results/commits-list.png", fullPage: true });
  await unsure.locator("summary").click();
  await expect(unsure.getByText("has different versions of the files")).toHaveCount(1);
  // The likeliest to be missing come first, under a line of their own.
  await expect(unsure.locator("section > p").first()).toContainText(
    "Hub didn't find anything from these commits in “main” on GitHub the way it was delivered.",
  );
  await expect(unsure.getByRole("listitem")).toHaveText([
    `PS-5 Count itemsDone. Commit ${commit}.`,
    `PS-2 Name a presetDone. Commit ${commit}. No branch on GitHub has the commit itself.`,
    `PS-4 Sort by ageReview. Commit ${commit}.`,
  ]);
  await page.screenshot({ path: "test-results/commits-list-open.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: "test-results/commits-narrow.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  await missing.getByRole("button", { name: /Undo a rename/ }).click();
  await expect(issue(page).getByRole("heading", { name: /Undo a rename/ })).toBeVisible();
  await settle(page);
  await expect(line(page)).toContainText("Merged here, but not on GitHub yet");

  // It reads each time it is opened and not in between.
  await press(issue(page), "Close");
  const before = (await asked(page)).filter(({ item }) => !item).length;
  await part.locator("summary").first().click();
  await settle(page);
  await part.locator("summary").first().click();
  await say(page, list([], { looked: 3 }));
  await settle(page);
  await expect(part).toContainText("Nothing seems to be missing from these.");
  expect((await asked(page)).filter(({ item }) => !item)).toHaveLength(before + 1);

  // When it can't look, what it read last stays, and it says that it couldn't.
  await say(page, "fails");
  await press(part, "Refresh");
  await expect(part).toContainText("Hub couldn't look in Git just now. Refresh");
  await expect(part).toContainText("Nothing seems to be missing from these.");
  await expect(part.getByRole("button", { name: "Refresh" })).toBeFocused();
  const none = { rows: [], looked: 3, finished: 3, more: 0, at: noon };
  await say(page, { ...none, why: "away" });
  await press(part, "Refresh");
  await expect(part).toContainText(
    "This project's Git folder can't be reached right now, so Hub can't tell whether these commits are in the main branch.",
  );
  await expect(part).not.toContainText("Nothing seems to be missing");
  await say(page, { ...none, alone: true });
  await press(part, "Refresh");
  await expect(part).toContainText(
    "This project's Git folder has no remote, such as GitHub, so as far as Hub knows its commits are only on this computer.",
  );
  await expect(part).toContainText("Nothing else seems to be missing.");
});

test("the list stays as it is while the owner reads, until they want what is new (B164, W21)", async ({
  page,
}) => {
  const { b, ids } = await bench(["Find items", "Name a preset"]);
  const [one = "", two = ""] = ids;
  await open(page, b.state.p, list([row(one)]));
  await openProject(page, "Presets");
  const part = await openPart(page, "Finished work in Git");
  await settle(page);
  const missing = part.getByRole("listitem");
  await expect(missing).toHaveCount(1);
  const newer = view(page).getByRole("button", { name: "Show new changes" });
  await expect(newer).toBeHidden();
  // An agent hands in another commit while the owner has the pointer on the list.
  await missing.first().hover();
  await say(page, list([row(two), row(one)]));
  b.act({ type: "return", id: two, note: "More" });
  b.deliver(two, "Now it does", { candidate: "9f8e7d6" });
  const before = (await asked(page)).length;
  await change(page, b.state.p);
  await settle(page);
  await expect.poll(async () => (await asked(page)).length).toBe(before + 1);
  await expect(newer).toBeVisible();
  await expect(missing).toHaveCount(1);
  await newer.click();
  await expect(missing).toHaveCount(2);
  await expect(newer).toBeHidden();
  // What they ask for themselves shows at once.
  await say(page, list([]));
  await press(part, "Refresh");
  await expect(missing).toHaveCount(0);
  await expect(newer).toBeHidden();
});

test("a long list shows a part at a time (B164)", async ({ page }) => {
  const titles = Array.from({ length: 30 }, (_, i) => `Item ${i + 1}`);
  const { b, ids } = await bench(titles);
  await open(
    page,
    b.state.p,
    list(
      ids.map((id) => row(id)),
      { looked: 30, finished: 30 },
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
