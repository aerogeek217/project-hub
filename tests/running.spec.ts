import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { WorkInput } from "../packages/contracts/work";
import { agents, lineOf, overview } from "./fixtures/agents";
import { moreAbout, openRow } from "./fixtures/inbox";
import type { LevelsDesk } from "./fixtures/levels-desk";
import {
  command,
  howAgentsWork,
  issue,
  issuesView,
  openProject,
  projectIssues,
  ready,
  view,
} from "./fixtures/nav";

/* Working with agents, on screen (B114 to B121). A stubbed desktop answers by the rules every write
   follows, on synthetic projects. No agent and no runner is started. */
const at = new Date(2026, 11, 22, 12);
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/running-${name}.png`, fullPage: true });
const folder = "/Users/sam/Library/Application Support/Project Hub/agents";
type Hub = { grants: object[]; runs: object[]; workflow: object; asked: object[] };
/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
async function desk() {
  const { module } = await runnerImport<typeof import("./fixtures/levels-desk")>(
    fileURLToPath(new URL("./fixtures/levels-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.LevelsDesk(at);
}
async function open(page: Page, d: LevelsDesk, more: Partial<Hub> = {}, width = 1280) {
  await page.clock.install({ time: at });
  await page.exposeFunction("hubProjects", () => d.projects());
  await page.exposeFunction("hubWork", (cmd: unknown) => d.work(cmd));
  await page.exposeFunction("hubSettings", (input?: unknown) => d.settings(input ?? undefined));
  await page.addInitScript(
    (given) => {
      const hub = window as unknown as {
        hubProjects: () => Promise<unknown[]>;
        hubWork: (cmd: unknown) => Promise<unknown>;
        hubSettings: (input?: unknown) => Promise<unknown>;
      };
      const state = {
        grants: given.grants ?? [],
        runs: given.runs ?? [],
        workflow: {
          ...{ stayOpen: false, returns: {} as Record<string, number> },
          ...given.workflow,
        },
        events: [],
        changes: 0,
        script: "/Applications/Project Hub.app/Contents/Resources/client.cjs",
        runtime: "/Applications/Project Hub.app/Contents/MacOS/Project Hub",
      };
      const asked: unknown[] = [];
      Object.assign(window, {
        asked,
        portfolio: {
          list: async () => ({ version: 2, projects: await hub.hubProjects() }),
          work: (cmd: unknown) => hub.hubWork(cmd),
          planning: async () => [],
          preferences: (input?: unknown) => hub.hubSettings(input),
          checkLocations: async () => ({}),
          discover: async () => ({ kind: "watches", roots: [] }),
          inbox: async () => ({ state: { pending: [] } }),
          images: async () => ({ type: "read", problem: "gone" }),
          access: async (cmd: {
            type: string;
            change?: { stayOpen?: boolean; projectId?: string; returns?: number | null };
          }) => {
            if (cmd.type !== "status") asked.push(cmd);
            const { change } = cmd;
            if (change?.stayOpen !== undefined) state.workflow.stayOpen = change.stayOpen;
            if (change?.projectId) {
              delete state.workflow.returns[change.projectId];
              if (change.returns) state.workflow.returns[change.projectId] = change.returns;
            }
            return structuredClone(state);
          },
        },
      });
    },
    { grants: more.grants, runs: more.runs, workflow: more.workflow },
  );
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
  await ready(page);
}
const asked = (page: Page) =>
  page.evaluate(() => (window as unknown as { asked: unknown[] }).asked);
const app = (name: string) => ({
  id: name,
  name,
  started: 0,
  grantFile: `${folder}/${name.toLowerCase()}-1a2b3c4d.grant`,
});

/** The backlog of the one project, where what agents changed about it stands. */
async function backlog(page: Page) {
  await openProject(page);
  await projectIssues(page);
  await issuesView(page, "Backlog");
}

test("without agents nothing of this shows in the backlog, on Agents or in a check (B115, B116, B117)", async ({
  page,
}) => {
  const d = await desk();
  const id = d.issue("Trim the oscillator");
  d.move(id, "Doing", -20);
  await open(page, d);
  await backlog(page);
  await expect(view(page).getByRole("region", { name: "Backlog" })).toBeVisible();
  await expect(view(page).locator(".groomed")).toHaveCount(0);
  await overview(page);
  await expect(view(page)).toContainText("No agent is connected yet.");
  await expect(lineOf(page, "Agent runs")).toHaveCount(0);
  expect(await asked(page)).toEqual([]);
});

test("the owner reads what a coordinator changed, and puts one back (B115)", async ({ page }) => {
  const d = await desk();
  const [first, second] = [d.issue("Trim the oscillator"), d.issue("Write the manual")];
  const why = "The demo on Friday needs it";
  const groom = (id: string, more: object, minutes: number) =>
    d.act({ type: "groom", id, note: why, ...more } as WorkInput, minutes, "Coordinator");
  groom(second, { place: "top" }, -30);
  groom(first, { change: { field: "priority", from: null, to: "Low" } }, -20);
  await open(page, d);
  await backlog(page);
  const next = view(page).getByRole("region", { name: "Backlog" });
  await expect(next.getByRole("listitem").first()).toContainText("Write the manual");
  const line = next.getByText("Coordinator changed 2 issues today");
  await line.click();
  await expect(next).toContainText("Coordinator set the priority to Low, 20 min ago");
  await expect(next).toContainText("Coordinator moved it to the top of the backlog, 30 min ago");
  await expect(next).toContainText(why);
  await shot(page, "groomed");
  await next.getByRole("button", { name: /^Undo .*priority/ }).click();
  // It stays in the list as something that was done, with nothing more to undo.
  await expect(next.getByRole("button", { name: /^Undo/ })).toHaveCount(1);
  await expect(next.getByRole("listitem").first()).toContainText("Write the manual");
  await next.getByRole("button", { name: /^Undo .*moved it to the top/ }).click();
  await expect(next.getByRole("button", { name: /^Undo/ })).toHaveCount(0);
  await expect(next.getByText("Changed since")).toHaveCount(2);
  await expect(next.getByRole("listitem").first()).toContainText("Trim the oscillator");
  await expect(next).toContainText("Coordinator changed 2 issues today");
});

test("Agents shows runs, one gone quiet and a usage limit (B116)", async ({ page }) => {
  const d = await desk();
  const id = d.issue("Trim the oscillator");
  const done = d.issue("Write the manual");
  d.move(done, "Done", -18);
  const minutes = (n: number) => at.getTime() + n * 60_000;
  const run = (more: object) => ({
    run: crypto.randomUUID(),
    projectId: d.p.id,
    item: id,
    role: "worker",
    service: "claude",
    state: "running",
    by: "Runner",
    started: minutes(-12),
    seen: minutes(-1),
    ...more,
  });
  const until = new Date(minutes(90)).toISOString();
  const runs = [
    run({}),
    run({ role: "reviewer", started: minutes(-60), seen: minutes(-20) }),
    run({ role: "coordinator", item: undefined, state: "finished", ended: minutes(-30) }),
    run({ service: "codex", state: "limited", until, ended: minutes(-5) }),
    // What this one was for is done, so nobody waits for it.
    run({ by: "Sam", item: done, started: minutes(-60), seen: minutes(-20) }),
  ];
  await open(page, d, { runs, grants: [app("Runner")] });
  await overview(page);
  const list = lineOf(page, "Agent runs");
  await expect(list.locator("summary")).toHaveText(
    /^Agent runs \(1 running, 1 stopped reporting, Codex at its usage limit until [^)]+\)$/,
  );
  await list.locator("summary").click();
  await expect(list.getByRole("listitem")).toHaveText([
    /Worker on Claude.*Trim the oscillator.*Running, started 12 min ago/,
    /Reviewer on Claude.*Stopped reporting, started 1 h ago/,
    /Coordinator on Claude.*Finished 30 min ago/,
    /Worker on Codex.*Stopped at its usage limit 5 min ago/,
    /Worker on Claude.*Write the manual.*Stopped reporting/,
  ]);
  await expect(list).toContainText("Codex at its usage limit until");
  await expect(agents(page).filter({ hasText: "Sam" })).toHaveCount(0);
  await shot(page, "runs");
  await list
    .getByRole("button", { name: /Trim the oscillator/ })
    .first()
    .click();
  await expect(issue(page).getByRole("heading", { level: 2 })).toHaveText("Trim the oscillator");
  await expect(issue(page).getByRole("button", { name: "Open Synth" })).toBeVisible();
});

test("a check says how often agents sent the work back (B117)", async ({ page }) => {
  const d = await desk();
  d.delegate();
  d.connect();
  const id = d.issue("Trim the oscillator");
  const by = (action: object, minutes: number, agent: string) =>
    d.act({ id, ...action } as WorkInput, minutes, agent);
  by({ type: "claim", worker: { kind: "Agent", name: "Builder" } }, -60, "Builder");
  by({ type: "review", note: "Ready", release: true }, -50, "Builder");
  by({ type: "return", note: "It still clicks at the top" }, -45, "Coordinator");
  d.judged = { ...d.judged, returns: 1 };
  by({ type: "claim", worker: { kind: "Agent", name: "Builder" } }, -40, "Builder");
  by({ type: "review", note: "Fixed the click", release: true }, -30, "Builder");
  await open(page, d);
  await openRow(page, "Trim the oscillator");
  await moreAbout(page);
  const line = page.getByText("Agents have sent this back once before");
  await line.click();
  await expect(page.locator(".sent-back")).toContainText("Coordinator");
  await expect(page.locator(".sent-back")).toContainText("It still clicks at the top");
  await shot(page, "sent-back");
});

test("the page says how to run work with agents, and its settings are off at first (B117, B118, B121)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d, { grants: [app("Worker"), app("Reviewer"), app("Coordinator")] });
  await howAgentsWork(page, /^Running work with agents/);
  const guide = page.getByRole("region", { name: "Running work with agents" });
  await expect(guide).toContainText("It's optional.");
  await expect(guide).toContainText("Worker, Reviewer and Coordinator have full access now.");
  await expect(guide).toContainText(
    "You haven't let an agent approve finished work in any project yet.",
  );
  await expect(guide).toContainText("No runner has reported yet.");
  // Looking changes nothing.
  expect(await asked(page)).toEqual([]);
  await guide.getByRole("button", { name: "Copy what to tell a coordinator" }).click();
  await expect(guide.getByText("Copied")).toBeVisible();

  const stay = guide.getByRole("checkbox", { name: "Keep running in the background" });
  await expect(stay).not.toBeChecked();
  await stay.check();
  await expect(stay).toBeChecked();
  const times = guide.getByRole("combobox", { name: /Escalate to me after/ });
  await expect(times).toHaveValue("");
  await times.selectOption("2");
  await expect(guide).toContainText("Switched on for Synth (after 2 returns).");
  await times.selectOption("");
  await expect(guide).not.toContainText("Switched on for Synth");
  expect(await asked(page)).toEqual([
    { type: "workflow", change: { stayOpen: true } },
    { type: "workflow", change: { projectId: d.p.id, returns: 2 } },
    { type: "workflow", change: { projectId: d.p.id, returns: null } },
  ]);

  await guide.getByText("Set up runner").click();
  await guide.getByRole("combobox", { name: "Reviewer", exact: true }).selectOption("Worker");
  await expect(guide.getByRole("alert")).toContainText("The worker has the same name");
  await guide.getByRole("combobox", { name: "Reviewer", exact: true }).selectOption("Reviewer");
  await expect(guide.getByRole("alert")).toHaveCount(0);
  await guide.getByRole("combobox", { name: "Reviewer runs in" }).selectOption("codex");
  await expect(guide.getByRole("note")).toHaveCount(0);
  await guide.getByRole("combobox", { name: "Worker runs in" }).selectOption("codex");
  await expect(guide.getByRole("note")).toContainText("can't commit");
  await guide.getByRole("combobox", { name: "Worker runs in" }).selectOption("claude");
  await expect(guide).toContainText(`"grantFile": "${folder}/reviewer-1a2b3c4d.grant"`);
  await expect(guide).toContainText(
    "runner.cjs' --settings /Users/sam/hub-runner/settings.json --dry-run",
  );
  // Every start says how long it may run (B165), and so does the one to copy.
  await expect(guide).toContainText(
    "runner.cjs' --settings /Users/sam/hub-runner/settings.json --for 3h",
  );
  await expect(guide).toContainText(
    "Keep the terminal window open, because the time limit only works while the runner is running.",
  );
  await expect(guide).toContainText(
    "For a different time limit, replace --for 3h with --for 45m or --until 23:30, or with --no-limit to keep it running until you stop it.",
  );
  await shot(page, "page");
  await guide.getByRole("button", { name: "Agent access", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: /^Agents with access/ })).toBeVisible();
});

test("settings from before the page moved are as they were (B156, PH-67)", async ({ page }) => {
  const d = await desk();
  const workflow = { stayOpen: true, returns: { [d.p.id]: 3 } };
  await open(page, d, { grants: [app("Worker")], workflow });
  await howAgentsWork(page, /^Running work with agents/);
  const guide = page.getByRole("region", { name: "Running work with agents" });
  await expect(guide.getByRole("checkbox", { name: /^Keep running/ })).toBeChecked();
  await expect(guide).toContainText("Switched on for Synth (after 3 returns).");
  expect(await asked(page)).toEqual([]);
});

test("the page fits a narrow window, and the palette finds it (B121)", async ({ page }) => {
  const d = await desk();
  await open(page, d, { grants: [app("Worker")] }, 390);
  await command(page, "Running work with agents");
  await expect(page.getByRole("heading", { name: "Running work with agents" })).toBeVisible();
  await expect(view(page)).toHaveAccessibleName("How agents work");
  await page.getByText("Set up runner").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await shot(page, "page-narrow");
});
