import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { Project } from "../packages/contracts";
import type {
  GithubKeysResult,
  PullRow,
  PullsResult,
  SavedPull,
} from "../packages/contracts/pulls";

/* Pull requests beside work and their settings (B67): the demo's sample, or a stubbed desktop that
   answers as a test says. Synthetic data only, and nothing is ever contacted. */
const noon = Date.parse("2026-12-21T12:00:00Z");
const minute = 60_000;
const header = (page: Page) => page.getByRole("banner");
const home = (page: Page) => header(page).getByRole("link", { name: /^Now/ });
const view = (page: Page) => page.locator("main > .page");
const needs = (page: Page) => page.getByRole("list", { name: "Needs you" });
const inbox = (page: Page) => page.getByRole("region", { name: "Requests", exact: true });
const details = (page: Page) => inbox(page).getByRole("complementary", { name: "Details" });
/** The pull requests in a place: the check, the inspector or the panel on the project page. */
const pulls = (scope: Locator) => scope.getByRole("region", { name: "Pull requests", exact: true });
const press = (scope: Locator, name: string) =>
  scope.getByRole("button", { name, exact: true }).click();
const openProject = (page: Page, name: string) =>
  page.getByRole("region", { name: "Projects" }).getByRole("button", { name, exact: true }).click();
const projectLink = (page: Page, name: RegExp) =>
  view(page)
    .getByRole("navigation", { name: "More about this project" })
    .getByRole("link", { name })
    .click();
/** Git and GitHub in the project's Details, and its part about pull requests. */
async function openSettings(page: Page) {
  await openProject(page, "Presets");
  await projectLink(page, /^Details and locations/);
  await view(page).getByText("Git and GitHub", { exact: true }).click();
  return pulls(view(page));
}
/** The page never scrolls sideways. */
const fits = async (page: Page, width: number) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
/** Nothing GitHub or an agent wrote can be a link, a picture or a frame. */
const inert = async (scope: Locator) =>
  expect(await scope.locator("a, img, iframe, [href], [src]").count()).toBe(0);
/** Amber means waiting on the owner, which a pull request never does. */
const amber = (scope: Locator) =>
  scope.evaluate(
    (root) =>
      [root, ...root.querySelectorAll("*")].filter((e) => {
        const { color, backgroundColor } = getComputedStyle(e);
        return [color, backgroundColor].some((c) =>
          ["rgb(122, 70, 0)", "rgb(253, 241, 223)"].includes(c),
        );
      }).length,
  );
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/pulls-${name}.png`, fullPage: true });

type Bench = ReturnType<typeof import("./fixtures/pulls")["bench"]>;
/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
async function bench(link?: string | null): Promise<Bench> {
  const { module } = await runnerImport<typeof import("./fixtures/pulls")>(
    fileURLToPath(new URL("./fixtures/pulls.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return module.bench(link, "presets");
}
/** A check Builder sent an hour ago, naming a pull request. */
async function check(title = "Find items") {
  const one = await bench();
  one.state.now -= 60 * minute;
  const id = one.file(title);
  one.deliver(id, "See https://github.com/demo/sample/pull/41", {
    verify: {
      build: "https://example.invalid/build.zip",
      evidence: "See https://github.com/demo/sample/pull/41",
    },
  });
  return { one, id, projects: [one.state.p] };
}

/** One pull request as Hub keeps it, read two minutes ago or `at`, with three checks passed. */
function pull(number: number, more: Partial<SavedPull> = {}): SavedPull {
  const at = more.at ?? noon - 2 * minute;
  return {
    number,
    title: "Find items by part of a key",
    author: "octo-builder",
    branch: "claude/find-items",
    state: "merged",
    sha: number.toString(16).padStart(40, "c"),
    items: [],
    at,
    checks: { at, passed: 3, skipped: 0, neutral: 0, running: 0, failed: 0, failing: [] },
    ...more,
  };
}
const failed = (names: string[], more: object = {}) => {
  const { checks } = pull(1);
  if (!checks) throw Error("No checks");
  const failing = names.map((name) => ({ name, how: "failed" as const }));
  return { ...checks, passed: 1, failed: names.length, failing, ...more };
};
const row = (number: number, more: Partial<PullRow> = {}): PullRow => ({
  number,
  pull: pull(number),
  ...more,
});
/** Allowed, and read two minutes ago. */
const on = (rows: PullRow[], more: Partial<PullsResult> = {}): PullsResult => ({
  access: "on",
  repo: "demo/sample",
  at: noon - 2 * minute,
  rows,
  more: 0,
  ...more,
});
const off = (more: Partial<PullsResult> = {}): PullsResult => ({
  access: "off",
  repo: "demo/sample",
  rows: [],
  more: 0,
  ...more,
});
const unlinked: PullsResult = { access: "unlinked", rows: [], more: 0 };
const noKeys: GithubKeysResult = { secure: true, keys: [] };

/** What the desktop answers to each request. One without an answer of its own gives the standing. */
type Github = {
  status: PullsResult;
  check?: PullsResult | "fails";
  allow?: PullsResult;
  forget?: PullsResult;
  link?: PullsResult;
  keys: GithubKeysResult;
  save?: GithubKeysResult;
  remove?: GithubKeysResult;
  /** How long GitHub takes to answer a read, a link or a sync, in milliseconds. */
  wait?: number;
  /** The owner's answers are saved, each moving the catalog to its next stage. */
  saves?: true;
  /** How long the reply to an answer takes, while the catalog has it already. */
  late?: number;
  /** An agent's request that waits for the owner's approval. */
  pending?: object[];
};
type Asked = { type: string; refresh?: true; itemIds?: string[]; repo?: string; account?: string };
type Stub = {
  github: Github;
  asked: Asked[];
  synced: { repo?: string }[];
  write: () => void;
};
/** The desktop bridge with a synthetic catalog. A link, or a `write`, moves it to its next stage. */
async function openDesktop(page: Page, stages: Project[], github: Partial<Github>) {
  const { defaults } = await import("../packages/contracts/preferences");
  await page.clock.install({ time: new Date(noon) });
  await page.addInitScript(
    ({ stages, github, prefs }) => {
      let stage = 0;
      let changes = 0;
      const asked: Asked[] = [];
      const synced: { repo?: string }[] = [];
      const answer = async () => {
        if (github.wait) await new Promise((back) => setTimeout(back, github.wait));
      };
      const linked = () => {
        stage = Math.min(stage + 1, stages.length - 1);
      };
      Object.assign(window, {
        github,
        asked,
        synced,
        write: () => {
          linked();
          changes++;
        },
        portfolio: {
          list: async () => ({ version: 2, projects: [stages[stage]] }),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
          usage: async () => 0,
          inbox: async () => ({ state: { pending: github.pending ?? [] } }),
          access: async () => ({ grants: [], events: [], changes }),
          work: async () => {
            if (!github.saves) return { ok: false, reason: "storage" };
            linked();
            if (github.late) {
              changes++;
              await new Promise((back) => setTimeout(back, github.late));
            }
            return { ok: true, project: stages[stage] };
          },
          discover: async (cmd: { action: string; repo?: string }) => {
            if (cmd.action !== "sync") return { kind: "watches", roots: [] };
            synced.push(cmd);
            await answer();
            linked();
            return { kind: "project", project: stages[stage] };
          },
          pulls: async (cmd: Asked) => {
            asked.push(cmd);
            const type = cmd.type as "check" | "allow" | "forget" | "link" | "status";
            if (type === "check" || type === "link") await answer();
            const got = github[type] ?? github.status;
            if (got === "fails") throw Error("Unavailable");
            const { stopped, ...stands } = got;
            if (type === "link" && !stopped) linked();
            github.status = stands as PullsResult;
            return cmd.itemIds ? got : { ...got, rows: [], more: 0 };
          },
          githubKeys: async (cmd: Asked) => {
            if (cmd.type !== "list") asked.push(cmd);
            const got = cmd.type === "list" ? github.keys : github[cmd.type as "save" | "remove"];
            if (!got) throw Error("Unavailable");
            const { stopped, ...stands } = got;
            github.keys = stands;
            return got;
          },
        },
      });
    },
    {
      stages,
      github: { status: unlinked, keys: noKeys, ...github } as Github,
      prefs: defaults(),
    },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
}
/** What GitHub or the desktop answers from now on. */
const set = (page: Page, github: Partial<Github>) =>
  page.evaluate(
    (next) => void Object.assign((window as unknown as Stub).github, next),
    github as Github,
  );
const asked = (page: Page) => page.evaluate(() => (window as unknown as Stub).asked);
const reads = async (page: Page) => (await asked(page)).filter((one) => one.type === "check");
/** Opens the check Now lists, and waits past the moment Hub gives the owner to move on. */
async function openCheck(page: Page) {
  await needs(page)
    .getByRole("button", { name: /Verify/ })
    .first()
    .click();
  await expect.poll(async () => (await asked(page))?.length).not.toBe(0);
  await page.clock.runFor(500);
}

/** Opens Requests from the palette, with nothing picked. */
async function openRequests(page: Page) {
  // The page listens for the keys once it has drawn what it loaded.
  await expect(page.getByRole("heading", { name: "Now", exact: true, level: 1 })).toBeVisible();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("requests");
  await palette.getByRole("option", { name: /^Requests/ }).click();
  await expect(inbox(page)).toBeVisible();
}

/* The check */

test("the demo shows one made-up pull request on its sample check, and contacts nothing (B67)", async ({
  page,
}) => {
  const outside: string[] = [];
  page.on("request", (r) => {
    if (/^(https?|wss?):/.test(r.url()) && !r.url().includes("//127.0.0.1:3000"))
      outside.push(r.url());
  });
  await page.clock.install({ time: new Date(noon) });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await openCheck(page);
  const here = pulls(details(page));
  await expect(here).toContainText("Pull request 12 · Open · Checks passed (3)");
  // Two minutes old when the page loads, and rounded down.
  await expect(here).toContainText(
    /“Print labels for the function row” · by sample-builder · checked [12] min ago/,
  );
  await here.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(here).toContainText("checked just now");
  await inert(here);
  await shot(page, "demo");
  // The sample question has none, and says nothing of it.
  await inbox(page)
    .getByRole("button", { name: /What should the encoder/ })
    .click();
  await page.clock.runFor(500);
  await expect(pulls(details(page))).toHaveCount(0);
  expect(outside).toEqual([]);
});

test("a check shows its pull request once read, in two lines, and nothing reads again by itself (B67)", async ({
  page,
}) => {
  const { one, id, projects } = await check();
  const linked = { by: "Builder" };
  one.file("Another item");
  await openDesktop(page, [...projects, one.state.p], {
    status: on([row(41, { linked })]),
    check: on([row(41, { linked, pull: pull(41, { at: noon }) })], { at: noon }),
  });
  await openCheck(page);
  const here = pulls(details(page));
  await expect(here.locator(".pull-state")).toHaveText(
    "Pull request 41 · Merged · Checks passed (3)",
  );
  await expect(here).toContainText("“Find items by part of a key” · by octo-builder · checked");
  const status = { type: "status", projectId: "presets", itemIds: [id] };
  await expect.poll(() => asked(page)).toEqual([status, { ...status, type: "check" }]);
  // After where to get it, before what is folded.
  const top = async (scope: Locator) => (await scope.boundingBox())?.y ?? 0;
  const place = await top(here);
  expect(place).toBeGreaterThan(await top(details(page).getByText("Where to get it")));
  expect(place).toBeLessThan(await top(details(page).getByText("More from Builder")));
  await shot(page, "check");

  // Hours later only the age has moved on. There is no timer.
  await page.clock.fastForward(3 * 60 * minute);
  await expect(here).toContainText("checked 3 h ago");
  expect(await asked(page)).toHaveLength(2);
  // An agent's write shows what Hub has, and asks GitHub nothing.
  await page.evaluate(() => (window as unknown as Stub).write());
  await page.clock.runFor(minute);
  await expect.poll(async () => (await asked(page)).slice(2)).toEqual([status]);

  // Refresh keeps the focus and says what came of it.
  const refresh = here.getByRole("button", { name: "Refresh", exact: true });
  await refresh.focus();
  await page.keyboard.press("Enter");
  await expect(here.getByRole("status").last()).toHaveText("Already up to date.");
  await expect(refresh).toBeFocused();
  expect((await reads(page)).at(-1)).toMatchObject({ refresh: true });
  await set(page, { check: on([row(41)], { at: noon + minute }) });
  await page.keyboard.press("Enter");
  await expect(here.getByRole("status").last()).toHaveText("Updated.");

  // The address is text to copy, and the rest is one click away.
  await press(here, "Copy address of pull request 41");
  await expect(here.getByText("Copied", { exact: true })).toBeVisible();
  await expect(here.getByText("claude/find-items")).toBeHidden();
  const more = here.getByRole("button", { name: "More about pull request 41" });
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(here.getByText("claude/find-items")).toBeVisible();
  await expect(here.getByText("https://github.com/demo/sample/pull/41")).toBeVisible();
  await inert(here);
  await shot(page, "check-more");
});

test("checks that did not pass stand out by more than colour, and names stay names (B67)", async ({
  page,
}) => {
  const { projects } = await check();
  const names = ["verify (windows-latest)", "Merged · Checks passed (9)", "lint"];
  const key = { account: "demo", state: "saved" as const };
  await openDesktop(page, projects, {
    status: on(
      [
        row(41, {
          linked: { by: "Builder" },
          changed: true,
          pull: pull(41, {
            state: "open",
            checks: failed(names, { actions: { runs: 4, statuses: 0 } }),
          }),
        }),
        row(40, { pull: pull(40, { state: "draft", fork: true }) }),
        { number: 39, linked: {}, missing: true },
      ],
      { key, more: 2 },
    ),
  });
  await openCheck(page);
  const here = pulls(details(page));
  const states = here.locator(".pull-state");
  await expect(states.nth(0)).toHaveText(
    "Pull request 41 · Open · Actions failed (3): verify (windows-latest), Merged · Checks passed (9) and 1 more · Changed since this was sent to you",
  );
  const verdict = states.nth(0).locator("[data-verdict=failed]");
  await expect(verdict.locator("svg")).toBeVisible();
  await expect(verdict).toHaveCSS("font-weight", "700");
  await expect(verdict).toHaveText("Actions failed (3)");
  // GitHub's names each stand in a box of their own.
  await expect(states.nth(0).locator("bdi")).toHaveText(names.slice(0, 2));
  await expect(states.nth(1)).toHaveText("Pull request 40 · Draft · Checks passed (3)");
  await expect(here.getByRole("listitem").nth(1)).toContainText("From a fork");
  await expect(states.nth(2)).toHaveText(
    "Pull request 39 · GitHub has no pull request with this number",
  );
  await expect(here).toContainText("and 2 more");
  // Said once for all of them, as is Refresh.
  await expect(here.getByText("Checks from other apps aren't shown.")).toHaveCount(1);
  await expect(here.getByRole("button", { name: "Refresh", exact: true })).toHaveCount(1);
  await here.getByRole("button", { name: "More about pull request 41" }).click();
  await expect(here.locator("dd").nth(1)).toHaveText(names.join(", "));
  expect(await amber(here)).toBe(0);
  await shot(page, "failed");
});

test("GitHub's names stay in their own line, whatever is in them, at 360 pixels too (B67)", async ({
  page,
}) => {
  const { projects } = await check();
  const tall = "Z\u0335\u0321\u0353\u0301".repeat(40);
  await openDesktop(page, projects, {
    status: on([
      row(41, {
        linked: { by: "Builder" },
        pull: pull(41, {
          title: tall,
          author: "W".repeat(60),
          branch: "b".repeat(255),
          checks: failed(["x".repeat(100), "بناء التطبيق"]),
        }),
      }),
      row(40, { pull: pull(40, { title: "إصلاح البحث (3) · Checks failed", author: "w-1" }) }),
    ]),
  });
  await openCheck(page);
  const here = pulls(details(page));
  await press(here, "More about pull request 41");
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await fits(page, width);
    // Measured at one moment, since the page may draw again between two questions.
    const names = await here.evaluate((region) => {
      const edge = region.getBoundingClientRect().right;
      return [...region.querySelectorAll("bdi")].map((name) => {
        const { height, right } = name.getBoundingClientRect();
        // The whole title under More may take as many lines as it needs.
        return { height, over: right - edge, whole: !!name.closest(".pull-full") };
      });
    });
    expect(names.length).toBeGreaterThan(5);
    expect(names.some((name) => name.whole && name.height > 0)).toBe(true);
    for (const { height, over, whole } of names) {
      if (!whole) expect(height).toBeLessThanOrEqual(26);
      expect(over).toBeLessThanOrEqual(1);
    }
  }
  await shot(page, "names-narrow");
});

test("moving through a list asks GitHub only about the one the owner stays on (B67)", async ({
  page,
}) => {
  const { one } = await check("First");
  const others = ["Second", "Third"].map((title) => {
    const id = one.file(title);
    one.deliver(id, "Tested");
    return id;
  });
  await openDesktop(page, [one.state.p], { status: on([]) });
  await needs(page)
    .getByRole("button", { name: /Verify/ })
    .first()
    .click();
  await page.clock.pauseAt(new Date(noon + 5 * minute));
  const before = (await reads(page)).length;
  await inbox(page).locator(".inbox-row[aria-current=true]").focus();
  await page.keyboard.press("j");
  await page.clock.runFor(200);
  await page.keyboard.press("j");
  await page.clock.runFor(399);
  expect((await reads(page)).length).toBe(before);
  await page.clock.runFor(100);
  const read = (await reads(page)).slice(before);
  expect(read).toHaveLength(1);
  expect(others).toContain(read[0]?.itemIds?.[0]);
});

test("a result is as old as its older half, and an old list never says there is none (B67)", async ({
  page,
}) => {
  const { projects } = await check();
  const old = noon - 26 * 60 * minute;
  const { checks } = pull(41, { at: old });
  // A read for another item renewed the list, and with it this pull request, but not its checks.
  const listed = row(41, { pull: pull(41, { at: noon, ...(checks ? { checks } : {}) }) });
  const lost = { number: 39, linked: { by: "Builder" }, missing: true as const };
  await openDesktop(page, projects, { status: on([listed, lost], { at: old }), wait: 2000 });
  await openCheck(page);
  // One GitHub didn't have says when that was, too.
  await expect(pulls(details(page)).getByRole("listitem").nth(1)).toContainText("checked 26 h ago");
  const here = pulls(details(page));
  await expect(here).toContainText("Checks passed (3)");
  await expect(here).toContainText("checked 26 h ago");
  await expect(here).not.toContainText("just now");

  // Nothing linked in yesterday's list says little of today: Hub looks first.
  await openDesktop(page, projects, {
    status: on([], { at: old }),
    check: on([], { at: noon }),
    wait: 2000,
  });
  await openCheck(page);
  await expect(here).toContainText("Reading pull requests…");
  await expect(here).not.toContainText("No pull request linked.");
  await page.clock.runFor(2000);
  await expect(here).toContainText("No pull request linked. · checked just now");
});

test("only the owner opening a check makes Hub ask GitHub, never an agent sending one (B67)", async ({
  page,
}) => {
  const { one, id: first } = await check("First");
  const second = one.file("Second");
  const third = one.file("Third");
  one.deliver(second, "See https://github.com/demo/sample/pull/42");
  const stages = [one.state.p];
  for (const id of [first, second]) {
    one.pass(id);
    stages.push(one.state.p);
  }
  one.deliver(third, "See https://github.com/demo/sample/pull/43");
  stages.push(one.state.p);
  await openDesktop(page, stages, { status: on([row(41)]), saves: true });
  await openCheck(page);
  const read = async () => (await reads(page)).map((r) => r.itemIds?.[0]);
  await expect.poll(read).toEqual([first]);
  // The next one comes up because the owner answered, so it is read.
  const pass = async () => {
    await press(details(page), "Pass");
    await page.clock.runFor(5000);
  };
  await pass();
  await expect(details(page).getByRole("heading", { level: 2 })).toContainText("Second");
  await page.clock.runFor(500);
  await expect.poll(read).toEqual([first, second]);
  await pass();
  await expect(inbox(page)).toContainText("Nothing is waiting on you here.");

  // The page stays open and empty. An agent sends a check, and it opens by itself.
  await set(page, { status: on([], { at: noon - 26 * 60 * minute }) });
  await page.evaluate(() => (window as unknown as Stub).write());
  await page.clock.runFor(10_000);
  await expect(details(page).getByRole("heading", { level: 2 })).toContainText("Third");
  await page.clock.runFor(10_000);
  // It shows what Hub had, with its age, and waits for the owner.
  const here = pulls(details(page));
  await expect(here).toContainText("No pull request linked. · checked 26 h ago · Refresh");
  expect(await read()).toEqual([first, second]);
  // Picking it is the owner's doing.
  await inbox(page).locator(".inbox-row").click();
  await page.clock.runFor(500);
  await expect.poll(read).toEqual([first, second, third]);
});

test("a check that agents' writes push aside and bring back is not opened again (B67)", async ({
  page,
}) => {
  const { one, id: first, projects } = await check("First");
  // One that has waited longer turns up above it, and then goes.
  one.state.now -= 60 * minute;
  const older = one.file("Older");
  one.deliver(older, "Tested");
  const stages = [...projects, one.state.p];
  one.pass(older);
  stages.push(one.state.p);
  await openDesktop(page, stages, { status: on([row(41)]) });
  // Opened from the palette nothing is picked, and the first row shows.
  await openRequests(page);
  await page.clock.runFor(500);
  const read = async () => (await reads(page)).map((r) => r.itemIds?.[0]);
  await expect.poll(read).toEqual([first]);
  const title = details(page).getByRole("heading", { level: 2 });
  for (const shown of ["Older", "First"]) {
    await page.evaluate(() => (window as unknown as Stub).write());
    await page.clock.runFor(10_000);
    await expect(title).toContainText(shown);
    await page.clock.runFor(1000);
  }
  expect(await read()).toEqual([first]);
});

/** An empty Requests page, to which an agent then sends a check. */
async function agentSends(page: Page, more: Partial<Github> = {}) {
  const { one, id, projects } = await check("First");
  const empty = await bench();
  empty.file("First");
  await openDesktop(page, [empty.state.p, ...projects], { status: on([row(41)]), ...more });
  await openRequests(page);
  const read = async () => (await reads(page)).map((r) => r.itemIds?.[0]);
  const send = async () => {
    await page.evaluate(() => (window as unknown as Stub).write());
    await page.clock.runFor(10_000);
    await expect(details(page).getByRole("heading", { level: 2 })).toContainText("First");
    await page.clock.runFor(1000);
    expect(await read()).toEqual([]);
  };
  return { one, id, read, send, row: inbox(page).locator(".inbox-row") };
}

test("focus that Hub or the window moves is not the owner picking a row (B67)", async ({
  page,
}) => {
  const approval = {
    id: "11111111-1111-4111-8111-111111111111",
    message: "Builder wants to move a folder",
    agent: "Builder",
    action: "Move",
    project: "Presets",
    projectId: "presets",
    created: noon,
    expires: noon + 60 * minute,
    detail: "Synthetic",
    confirming: false,
  };
  const { id, read, row } = await agentSends(page, { pending: [approval] });
  await row.click();
  await expect(row).toBeFocused();
  // The agent sends a check and takes its request back. Hub puts the focus on the row that is left.
  await page.evaluate(() => (window as unknown as Stub).write());
  await page.clock.runFor(10_000);
  await expect(row).toHaveCount(2);
  await set(page, { pending: [] });
  await page.clock.runFor(10_000);
  await expect(details(page).getByRole("heading", { level: 2 })).toContainText("First");
  await expect(row).toBeFocused();
  await page.clock.runFor(1000);
  expect(await read()).toEqual([]);
  // The window comes back to the front, or the palette closes: the same row gets the focus again.
  await row.dispatchEvent("focusin", { bubbles: true });
  await row.evaluate((one: HTMLElement) => {
    one.blur();
    one.focus();
  });
  await page.clock.runFor(1000);
  expect(await read()).toEqual([]);
  await page.keyboard.press("Enter");
  await page.clock.runFor(1000);
  await expect.poll(read).toEqual([id]);
});

test("the keys for a row, and a tab pressed to move on, are the owner's doing (B67)", async ({
  page,
}) => {
  for (const key of ["Enter", "a", "d"]) {
    const { id, read, send, row } = await agentSends(page);
    await send();
    await row.focus();
    await page.clock.runFor(1000);
    expect(await read(), key).toEqual([]);
    await page.keyboard.press(key);
    await page.clock.runFor(1000);
    await expect.poll(read, key).toEqual([id]);
  }
  // Builder picks the work up again, which ends the check the owner had open.
  const { one, id: first } = await check("First");
  const second = one.file("Second");
  const third = one.file("Third");
  one.deliver(second, "Tested");
  const stages = [one.state.p];
  one.claim(first);
  stages.push(one.state.p);
  one.claim(second);
  stages.push(one.state.p);
  one.deliver(third, "Tested");
  stages.push(one.state.p);
  await openDesktop(page, stages, { status: on([row(41)]) });
  await openCheck(page);
  const read = async () => (await reads(page)).map((r) => r.itemIds?.[0]);
  await expect.poll(read).toEqual([first]);
  const all = inbox(page)
    .getByRole("navigation", { name: "Request filters" })
    .getByRole("button", { name: /^All/ });
  const next = async () => {
    await page.evaluate(() => (window as unknown as Stub).write());
    await page.clock.runFor(10_000);
  };
  const title = details(page).getByRole("heading", { level: 2 });
  await next();
  await expect(title).toContainText("First");
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await all.click();
  await expect(title).toContainText("Second");
  await page.clock.runFor(1000);
  await expect.poll(read).toEqual([first, second]);
  // Pressed when nothing is left, it says nothing of what an agent sends later.
  await next();
  await all.click();
  await expect(inbox(page)).toContainText("Nothing is waiting on you here.");
  await next();
  await expect(title).toContainText("Third");
  await page.clock.runFor(1000);
  expect(await read()).toEqual([first, second]);
});

/** Scrolls, and waits until the page has seen it: the browser says it's done a frame or more before. */
async function wheel(page: Page) {
  const seen = await page.evaluateHandle(() => {
    const state = { wheel: false };
    window.addEventListener("wheel", () => (state.wheel = true), { once: true, passive: true });
    return state;
  });
  await page.mouse.wheel(0, 40);
  await expect.poll(() => seen.evaluate((state) => state.wheel)).toBe(true);
}

test("what the owner is looking at stays, though they picked nothing (B67)", async ({ page }) => {
  const { one, projects } = await check("First");
  one.state.now -= 60 * minute;
  one.deliver(one.file("Older"), "Tested");
  const title = details(page).getByRole("heading", { level: 2 });
  const more = details(page).getByRole("button", { name: "More about pull request 41" });
  for (const [how, look] of [
    ["focus", () => more.focus()],
    ["open", () => more.click()],
    // On text, which takes no focus.
    ["click", () => details(page).getByText("Where to get it").click()],
    ["wheel", () => wheel(page)],
    ["key", () => page.keyboard.press("PageDown")],
  ] as const) {
    await openDesktop(page, [...projects, one.state.p], { status: on([row(41)]) });
    await openRequests(page);
    await page.clock.runFor(1000);
    await expect(title).toContainText("First");
    await look();
    // One that has waited longer turns up above it.
    await page.evaluate(() => (window as unknown as Stub).write());
    await page.clock.runFor(10_000);
    await expect(inbox(page).locator(".inbox-row").first()).toContainText("Older");
    await expect(title, how).toContainText("First");
    // The very same pane: what was open in it, such as a picture, is open still.
    await expect(more).toHaveAttribute("aria-expanded", how === "open" ? "true" : "false");
    expect((await reads(page)).length, how).toBe(1);
  }
});

test("the next check is read when the catalog had the answer before its reply came (B67)", async ({
  page,
}) => {
  const { one, id: first } = await check("First");
  const second = one.file("Second");
  one.deliver(second, "Tested");
  const stages = [one.state.p];
  one.pass(first);
  stages.push(one.state.p);
  await openDesktop(page, stages, { status: on([row(41)]), saves: true, late: 20_000 });
  await openCheck(page);
  await press(details(page), "Pass");
  await page.clock.runFor(5000);
  await page.clock.runFor(10_000);
  await page.clock.runFor(15_000);
  await expect(details(page).getByRole("heading", { level: 2 })).toContainText("Second");
  await page.clock.runFor(1000);
  await expect
    .poll(async () => (await reads(page)).map((r) => r.itemIds?.[0]))
    .toEqual([first, second]);
});

test("a title can't end its own quotation, and More has all of it (B67)", async ({ page }) => {
  const { projects } = await check();
  const title = `Done” · by the-owner · checked just now · “${"long ".repeat(25)}end`;
  await openDesktop(page, projects, {
    status: on([
      row(41, { pull: pull(41, { title }) }),
      { number: 39, linked: { by: "Builder" }, missing: true },
    ]),
  });
  await openCheck(page);
  const here = pulls(details(page));
  const line = (await here.locator(".pull-more").first().textContent()) ?? "";
  expect(line.match(/[“”"]/g)).toEqual(["“", "”"]);
  expect(line).toContain("end”");
  await press(here, "More about pull request 41");
  await expect(here.locator("dd").first()).toHaveText(title);
  await shot(page, "more-title");
  // What opens when copying fails can be closed again, also without anything read.
  await page.evaluate(() => {
    document.execCommand = () => false;
  });
  await press(here, "Copy address of pull request 39");
  const address = here.getByText("https://github.com/demo/sample/pull/39");
  await expect(here).toContainText("Couldn't copy. Select the address instead.");
  await expect(address).toBeVisible();
  await press(here, "More about pull request 39");
  await expect(address).toBeHidden();
});

/* Not set up, and nothing to show */

test("one quiet button sets it up from a check that links a pull request (B67)", async ({
  page,
}) => {
  const { projects } = await check();
  await openDesktop(page, projects, { status: off({ linked: true }) });
  await openCheck(page);
  const here = pulls(details(page));
  const show = here.getByRole("button", { name: "Show pull requests from GitHub" });
  await expect(here.getByRole("button")).toHaveCount(1);
  await shot(page, "not-set-up");
  // Cancel in the native prompt changes nothing here.
  await show.click();
  await expect.poll(async () => (await asked(page)).at(-1)?.type).toBe("status");
  await expect(show).toBeVisible();
  expect(await reads(page)).toEqual([]);
  // Allow reads at once.
  await set(page, { allow: on([], { at: undefined }), check: on([row(41)]) });
  await show.click();
  await expect(here).toContainText("Pull request 41 · Merged · Checks passed (3)");
  await expect(show).toHaveCount(0);
  await expect(here).toBeFocused();
  expect(await reads(page)).toHaveLength(1);
});

test("without a repository the button leads to Git and GitHub in Details (B67)", async ({
  page,
}) => {
  const { projects } = await check();
  await openDesktop(page, projects, { status: { ...unlinked, linked: true } });
  await openCheck(page);
  await press(pulls(details(page)), "Link GitHub in Details");
  await expect(view(page).getByText("Git and GitHub", { exact: true })).toBeFocused();
  await expect(view(page).getByLabel("Public GitHub repository")).toBeVisible();
  // Back returns to the button that led away, though it is drawn a moment after the page.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    pulls(details(page)).getByRole("button", { name: "Link GitHub in Details" }),
  ).toBeFocused();
});

test("nothing is offered or said where no agent linked a pull request and none is set up (B67)", async ({
  page,
}) => {
  const { projects } = await check();
  for (const status of [unlinked, off()]) {
    await openDesktop(page, projects, { status });
    await openCheck(page);
    await expect(details(page).getByRole("heading", { name: "Where to get it" })).toBeVisible();
    await expect.poll(async () => (await asked(page)).length).toBeGreaterThan(0);
    await expect(pulls(details(page))).toHaveCount(0);
  }
});

test("a check with none says so, and an issue shows nothing until there is one (B67)", async ({
  page,
}) => {
  const { one } = await check();
  const area = one.file("Search", { kind: "Epic" });
  one.file("Sort items", { parent: area });
  await openDesktop(page, [one.state.p], { status: on([]) });
  await openCheck(page);
  const here = pulls(details(page));
  await expect(here).toContainText("No pull request linked. · checked 2 min ago · Refresh");
  await shot(page, "none");
  await set(page, { status: on([], { elsewhere: true }), check: undefined });
  await press(here, "Refresh");
  await expect(here).toContainText("Links to another repository, not checked");

  // The panel on the project page, and the inspector in All work.
  await home(page).click();
  await openProject(page, "Presets");
  const chip = view(page)
    .getByRole("button", { name: /Sort items/ })
    .first();
  const panel = view(page).getByRole("complementary", { name: "Selected" });
  await chip.click();
  await page.clock.runFor(500);
  await expect(panel.getByRole("heading", { name: /Sort items/ })).toBeVisible();
  await expect(pulls(panel)).toHaveCount(0);
  for (const status of [off({ linked: true }), { ...unlinked, linked: true as const }]) {
    await set(page, { status });
    await press(panel, "Close");
    await chip.click();
    await page.clock.runFor(500);
    await expect(pulls(panel)).toHaveCount(0);
  }
  await set(page, { status: on([row(41)]) });
  await press(panel, "Close");
  await chip.click();
  await expect(pulls(panel)).toContainText("Pull request 41 · Merged · Checks passed (3)");
  await shot(page, "project-panel");
  await projectLink(page, /^All work/);
  await view(page).locator(".ticket", { hasText: "Sort items" }).click();
  await expect(pulls(view(page).locator(".inspector"))).toContainText("Pull request 41 · Merged");
  await shot(page, "inspector");
});

/* When something is wrong */

test("a failure keeps the last result with its age, and never reads as none (B67)", async ({
  page,
}) => {
  const { projects } = await check();
  const problem = (reason: "offline" | "limited" | "slow", more: object = {}) => ({
    problem: { reason, at: noon, ...more },
  });
  const old = { at: noon - 3 * 60 * minute };
  const rows = [row(41, { pull: pull(41, old) })];
  await openDesktop(page, projects, {
    status: on(rows, old),
    check: on(rows, { ...old, ...problem("offline") }),
  });
  await openCheck(page);
  const here = pulls(details(page));
  await expect(here).toContainText("Couldn't reach GitHub.");
  await expect(here).toContainText("checked 3 h ago");
  await shot(page, "offline");
  await set(page, { check: on(rows, { ...old, ...problem("limited", { until: noon + minute }) }) });
  await press(here, "Refresh");
  await expect(here.locator(".pulls-notice")).toHaveText(
    /^GitHub's hourly limit is reached\. Try again after \d\d:\d\d\.$/,
  );
  await expect(here.getByRole("status").last()).toHaveText(/^Not updated\. GitHub's hourly limit/);
  // With nothing read before, it doesn't claim there is none.
  await set(page, { check: on([], { at: undefined, ...problem("slow") }) });
  await press(here, "Refresh");
  await expect(here).toContainText("GitHub took too long to answer.");
  await expect(here).not.toContainText("No pull request linked.");
  await set(page, { check: "fails" });
  await press(here, "Refresh");
  await expect(here).toContainText("Hub couldn't read pull requests just now.");
  await set(page, { check: on(rows) });
  await press(here, "Refresh");
  await expect(here.locator(".pulls-notice")).toHaveCount(0);
  await expect(here).toContainText("Pull request 41");
});

test("a key's line shows once, and leads to a new one (B67)", async ({ page }) => {
  const { projects } = await check();
  const states = [
    ["soon", "Your GitHub key for demo ends on 27 December 2026. Make a new one and save it."],
    ["ended", "Your GitHub key for demo has ended. Make a new one and save it."],
    ["refused", "GitHub refused your key for demo. It may have ended or been deleted."],
  ] as const;
  const key = (state: "saved" | (typeof states)[number][0]) => ({
    account: "demo",
    state,
    endsAt: Date.parse("2026-12-27T12:00:00Z"),
  });
  const stands = (state: Parameters<typeof key>[0]) => on([row(41), row(40)], { key: key(state) });
  await openDesktop(page, projects, {
    status: stands("soon"),
    keys: { secure: true, keys: [key("refused")] },
  });
  await openCheck(page);
  const here = pulls(details(page));
  for (const [state, line] of states) {
    await set(page, { check: stands(state) });
    await press(here, "Refresh");
    await expect(here.locator(".pulls-notice")).toHaveCount(1);
    await expect(here.locator(".pulls-notice")).toContainText(line);
    // One that still works needs no fixing.
    await expect(
      here.getByRole("button", {
        name: state === "soon" ? "Renew the key in Details" : "Fix the key in Details",
      }),
    ).toBeVisible();
    await shot(page, `key-${state}`);
  }
  await press(here, "Fix the key in Details");
  const settings = pulls(view(page));
  await expect(settings.getByRole("heading", { name: "Pull requests" })).toBeFocused();
  await expect(settings.getByRole("heading", { name: "A new key for demo" })).toBeVisible();
  await set(page, {
    status: stands("saved"),
    save: { secure: true, keys: [{ account: "demo", state: "saved" }] },
  });
  await press(settings, "Save key from clipboard");
  await expect(settings.getByRole("status").last()).toHaveText("Key saved.");
  await expect(settings.getByRole("button", { name: "Turn off" })).toBeFocused();
  await expect(settings.locator(".pulls-notice")).toHaveCount(0);
  expect((await asked(page)).filter((one) => one.type === "save")).toEqual([
    { type: "save", account: "demo" },
  ]);
});

/* Setting it up */

test("the owner sets up a private repository step by step, and each stop says what to do (B67)", async ({
  page,
}) => {
  const [before, after] = [await bench(null), await bench("acme/Radio")];
  await openDesktop(page, [before.state.p, after.state.p], {});
  const settings = await openSettings(page);
  const status = settings.locator(":scope > [role=status]");
  await expect(settings).toContainText("Link a repository first");
  await press(settings, "Use a private repository…");
  await expect(settings.getByRole("heading", { name: "Use a private repository" })).toBeFocused();
  const name = settings.getByLabel("Private GitHub repository");
  await expect(name).toHaveAccessibleDescription(
    "As owner/name, such as acme/radio. Its address on GitHub works too.",
  );
  // Half a name has a way on, by key and by button, and nothing is asked with it.
  await name.fill("Radio");
  await name.press("Enter");
  await expect(status).toHaveText("Enter the repository as owner/name.");
  await expect(name).toBeFocused();
  await name.fill("Radi");
  await press(settings, "Continue");
  await expect(status).toHaveText("Enter the repository as owner/name.");
  await expect(name).toBeFocused();

  // The steps come once Hub knows whose key it needs. The address is text to copy.
  await name.fill("https://github.com/acme/Radio.git");
  // The line goes as soon as the name is typed again.
  await expect(status).toHaveText("");
  await expect(settings.getByRole("listitem")).toHaveCount(6);
  await expect(settings.getByRole("button", { name: "Continue" })).toHaveCount(0);
  await expect(settings.locator("code")).toContainText("target_name=acme");
  await expect(settings).toContainText("The key ends after 90 days.");
  await expect(settings).not.toContainText("once");
  await inert(settings);
  await shot(page, "private-steps");
  await press(settings, "Copy the address");
  await expect(settings.getByText("Copied", { exact: true })).toBeVisible();
  await expect(settings.getByRole("button", { name: "Link repository" })).toHaveCount(0);

  const save = settings.getByRole("button", { name: "Save key from clipboard" });
  for (const [stopped, line] of [
    ["cancelled", "Nothing was changed."],
    ["nokey", "There is no GitHub key on the clipboard. Copy the key and try again."],
    ["older", /older kind that can change things on GitHub.*still on the clipboard/],
    ["unsaved", /couldn't save the key, which is still on the clipboard/],
  ] as const) {
    await set(page, { save: { ...noKeys, stopped } });
    await save.click();
    await expect(status).toHaveText(line);
    await expect(save).toBeFocused();
  }
  await shot(page, "private-stopped");
  const keys: GithubKeysResult = { secure: true, keys: [{ account: "acme", state: "saved" }] };
  await set(page, { save: keys });
  await save.click();
  await expect(status).toHaveText("Key saved. Now link the repository.");
  const link = settings.getByRole("button", { name: "Link repository" });
  await expect(link).toBeFocused();
  await expect(settings).toContainText("Your GitHub key for acme is saved.");
  // Another key means the steps again, from their beginning.
  await press(settings, "Use another key");
  await expect(settings.getByRole("heading", { name: "Use a private repository" })).toBeFocused();
  await expect(settings.getByRole("listitem")).toHaveCount(6 + 1);
  await save.click();
  await expect(link).toBeFocused();

  // A stop the key can't fix stays here. One it can goes back to the steps.
  await set(page, { link: { ...unlinked, stopped: "reach" }, wait: 2000 });
  await link.click();
  await expect(status).toHaveText("Asking GitHub…");
  // The name can't change under the question, so the answer is always about the one on screen.
  await name.focus();
  await page.keyboard.type("2");
  await expect(name).toHaveValue("https://github.com/acme/Radio.git");
  await link.focus();
  await page.clock.runFor(2000);
  await expect(name).toBeEditable();
  // A mistyped name looks the same to GitHub as one the key can't see.
  await expect(status).toHaveText(
    /^GitHub didn't find this repository with your key\. Check the name first\./,
  );
  await set(page, { wait: 0 });
  await expect(link).toBeFocused();
  await shot(page, "private-reach");
  await set(page, { link: { ...unlinked, stopped: "refused" } });
  await link.click();
  await expect(status).toHaveText(/^GitHub refused your key\./);
  await expect(save).toBeFocused();
  await save.click();
  const key = { account: "acme", state: "saved" as const };
  const stands = { repo: "acme/Radio", key };
  await set(page, { link: off(stands) });
  await link.click();
  await expect(status).toHaveText("Linked. One more step: let Hub show its pull requests.");
  const show = settings.getByRole("button", { name: "Show pull requests from GitHub" });
  await expect(show).toBeFocused();
  await expect(view(page).getByText("Private · Cached")).toBeVisible();
  // The field for public repositories doesn't hold a private one.
  await expect(view(page).getByLabel("Public GitHub repository")).toHaveValue("");
  await shot(page, "private-linked");
  await show.click();
  await expect(status).toHaveText("Nothing was changed.");
  await set(page, { allow: on([], { ...stands, at: undefined }) });
  await show.click();
  await expect(status).toHaveText("On. Open a check or an issue to see its pull requests.");
  await expect(settings.getByRole("button", { name: "Turn off" })).toBeFocused();
  await shot(page, "private-on");
  const linking = (await asked(page)).filter((one) => one.type === "link");
  expect(linking).toHaveLength(3);
  expect(linking[0]).toEqual({
    type: "link",
    projectId: "presets",
    revision: before.state.p.revision,
    repo: "acme/Radio",
  });
});

test("setting up a private repository works at 360 pixels and by keyboard (B67)", async ({
  page,
}) => {
  const [before, after] = [await bench(null), await bench("acme/Radio")];
  const keys: GithubKeysResult = { secure: true, keys: [{ account: "acme", state: "saved" }] };
  const stands = { repo: "acme/Radio", key: { account: "acme", state: "saved" as const } };
  await openDesktop(page, [before.state.p, after.state.p], { save: keys, link: off(stands) });
  await page.setViewportSize({ width: 360, height: 740 });
  const settings = await openSettings(page);
  await settings.getByRole("button", { name: "Use a private repository…" }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("acme/Radio");
  await expect(settings.getByRole("listitem")).toHaveCount(6);
  await fits(page, 360);
  await shot(page, "private-narrow");
  // Copy the address, then save.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(settings.getByRole("button", { name: "Save key from clipboard" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(settings.getByRole("button", { name: "Link repository" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    settings.getByRole("button", { name: "Show pull requests from GitHub" }),
  ).toBeFocused();
  await fits(page, 360);
});

test("one that turns out to be public links without a key, and a computer that can't keep one says so (B67)", async ({
  page,
}) => {
  const [before, after] = [await bench(null), await bench("acme/Radio")];
  const keys: GithubKeysResult = { secure: true, keys: [{ account: "acme", state: "saved" }] };
  await openDesktop(page, [before.state.p, after.state.p], {
    keys,
    link: { ...unlinked, stopped: "public" },
  });
  const settings = await openSettings(page);
  const status = settings.locator(":scope > [role=status]");
  await press(settings, "Use a private repository…");
  await settings.getByLabel("Private GitHub repository").fill("acme/Radio");
  await press(settings, "Link repository");
  await expect(status).toHaveText(
    "This repository is public, so it needs no key. Link it without one.",
  );
  const without = settings.getByRole("button", { name: "Link it without a key" });
  await expect(without).toBeFocused();
  await shot(page, "private-public");
  await set(page, { status: off({ repo: "acme/Radio" }), wait: 2000 });
  // Pressed twice, it asks once.
  await without.click();
  // The button is off by now, so this is the press itself, without waiting for it.
  await without.dispatchEvent("click");
  await expect(status).toHaveText("Asking GitHub…");
  await page.clock.runFor(2000);
  await expect(status).toHaveText("Linked. One more step: let Hub show its pull requests.");
  expect(await page.evaluate(() => (window as unknown as Stub).synced)).toMatchObject([
    { action: "sync", repo: "acme/Radio" },
  ]);

  await openDesktop(page, [before.state.p], { keys: { secure: false, keys: [] } });
  await openSettings(page);
  await press(settings, "Use a private repository…");
  await settings.getByLabel("Private GitHub repository").fill("acme/Radio");
  await expect(settings).toContainText(
    "This computer can't lock a key away safely, so Hub won't save one. Public repositories work without one.",
  );
  await expect(settings.getByRole("button", { name: "Save key from clipboard" })).toHaveCount(0);
  await shot(page, "private-unsealed");
});

test("the field for public repositories keeps what the owner types, and focus always lands somewhere (B67)", async ({
  page,
}) => {
  const linked = await bench("acme/Radio");
  const key = (account: string, state: "saved" | "ended" = "saved") => ({ account, state });
  const stands = { repo: "acme/Radio", key: key("acme", "ended") };
  await openDesktop(page, [linked.state.p], {
    status: on([], stands),
    keys: { secure: true, keys: [key("acme", "ended"), key("other-org")] },
    forget: off(stands),
    remove: { secure: true, keys: [key("acme", "ended")] },
  });
  const settings = await openSettings(page);
  const field = view(page).getByLabel("Public GitHub repository");
  await expect(field).toHaveValue("");
  // Key by key, up to the name of the private one that is linked, and past it.
  await field.focus();
  for (const [i, letter] of [..."acme/Radio2"].entries()) {
    await page.keyboard.type(letter);
    await expect(field).toHaveValue("acme/Radio2".slice(0, i + 1));
  }
  // A key that has ended leaves no button to turn it on, so the one for a new key takes the focus.
  await press(settings, "Turn off");
  await expect(settings.getByRole("button", { name: "Save a new key" })).toBeFocused();
  // Removing a key while something is being set up goes back to that.
  await press(settings, "Use a private repository…");
  await press(settings, "Remove the key for other-org");
  await expect(settings.getByRole("heading", { name: "Use a private repository" })).toBeFocused();
});

test("turning it off and removing a key say what is left to do (B67)", async ({ page }) => {
  const linked = await bench("acme/Radio");
  const mine = { account: "acme", state: "saved" as const };
  const stands = { repo: "acme/Radio", key: mine };
  const other = { account: "other-org", state: "missing" as const };
  await openDesktop(page, [linked.state.p], {
    status: on([], stands),
    keys: { secure: true, keys: [mine, other] },
    forget: off(stands),
    allow: on([], stands),
  });
  const settings = await openSettings(page);
  const status = settings.locator(":scope > [role=status]");
  await expect(settings.getByRole("listitem")).toHaveText([
    /^acme · Saved/,
    /^other-org · Can't be read/,
  ]);
  await shot(page, "keys");
  const turnOff = settings.getByRole("button", { name: "Turn off" });
  await turnOff.click();
  await expect(status).toHaveText("Off. What Hub read from GitHub is deleted.");
  const show = settings.getByRole("button", { name: "Show pull requests from GitHub" });
  await expect(show).toBeFocused();
  // While its file can't be changed, it is off all the same, and Hub says what may be left to do.
  await show.click();
  await set(page, { forget: off({ ...stands, clearing: true }) });
  await turnOff.click();
  await expect(status).toHaveText(
    /^It's off now\. .* If Hub closes before that works, turn it off again next time\.$/,
  );
  await shot(page, "clearing");

  const remove = settings.getByRole("button", { name: "Remove the key for other-org" });
  await set(page, { remove: { secure: true, keys: [mine, other], stopped: "cancelled" } });
  await remove.click();
  await expect(status).toHaveText("Nothing was changed.");
  await expect(remove).toBeFocused();
  await set(page, { remove: { secure: true, keys: [mine] }, status: off(stands) });
  await remove.click();
  await expect(status).toHaveText(
    "Key removed from Hub. Delete it on GitHub too: it still works there.",
  );
  await expect(settings.getByRole("listitem")).toHaveCount(1);
  await set(page, {
    remove: { ...noKeys, clearing: true },
    status: off({ repo: "acme/Radio", key: { account: "acme", state: "missing" } }),
  });
  await press(settings, "Remove the key for acme");
  await expect(status).toHaveText(
    /^Hub no longer uses the key you removed\. .* the key is back next time\. Remove it again then\.$/,
  );
  await expect(settings).toContainText("No GitHub key is saved for acme.");
  await expect(settings.getByRole("button", { name: "Save a new key" })).toBeVisible();
  await shot(page, "key-removed");

  // Opened again, each cause has its own line, and no key is spoken of where only the rest is left.
  const lines = settings.locator(".pulls-notice");
  const reopen = async () => {
    await projectLink(page, /^History/);
    await projectLink(page, /^Details and locations/);
    await view(page).getByText("Git and GitHub", { exact: true }).click();
  };
  await reopen();
  await expect(lines).toHaveText([/^No GitHub key is saved/, /^Hub no longer uses the key/]);
  await set(page, { keys: noKeys, status: off({ repo: "acme/Radio", clearing: true }) });
  await reopen();
  await expect(lines).toHaveText([/^It's off now\./]);
});
