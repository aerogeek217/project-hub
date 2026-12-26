import { expect, type Locator, type Page, test } from "@playwright/test";
import { defaults, type Preferences } from "../packages/contracts/preferences";
import type { WorkInput } from "../packages/contracts/work";
import { openHub } from "./fixtures/hub-page";
import { leave } from "./fixtures/idea-page";
import { rows } from "./fixtures/inbox";
import { says, start, topicRow } from "./fixtures/messages";
import {
  goTo,
  issue,
  issueRow,
  menu,
  details as moreOf,
  openPart,
  openProject,
  projectLink,
  projects,
  ready,
  status,
  view,
} from "./fixtures/nav";

/*
 * Every kind of change, and where the owner sees it (B141, W21). Hub's window is told whenever
 * something was saved, and shows it within about a second. What isn't saved in the catalog it has
 * to ask for: those say `asks`, with how often, and show with the next answer. A window that comes
 * back asks for all of it at once. A catalog that is restored from a backup isn't here, since Hub
 * puts it in place as it starts, and then reads everything. What the clock alone ends, such as a
 * work session, is in by-the-clock.spec.ts.
 */
type Hub = Awaited<ReturnType<typeof openHub>>;
/** The desktop's own side: what is there apart from the catalog. */
type Beside = {
  pending: object[];
  notes: object[];
  sessions: object[];
  watched: object[];
  pulls: object[];
  folders: Record<string, string>;
  prefs: Preferences;
};
type Kind = {
  what: string;
  where: string;
  /** How often Hub asks, in seconds, or when, for what no write says. */
  asks?: number | "as you open it";
  open: (page: Page, at: At) => Promise<unknown>;
  before?: (hub: Hub, at: At) => void;
  happens: (hub: Hub, at: At, beside: Beside) => void;
  shows: (page: Page) => Locator;
  /** What was there and goes. */
  goes?: true;
};
/** The issue there is, and its project. */
type At = { id: string; radio: string; topic: string };

const revision = (hub: Hub, of = hub.id) => hub.store.get(of)?.revision;
const scout = (hub: Hub, { id }: At, operation: string, more: object = {}) =>
  hub.agent("Scout", operation, { id, expectedRevision: revision(hub), ...more });
const own = (hub: Hub, action: object) =>
  hub.store.work(
    ...([
      {
        ...{ projectId: hub.id, requestId: crypto.randomUUID(), expectedRevision: revision(hub) },
        action: action as WorkInput,
      },
      "desktop-owner",
    ] as const),
  );
/** Only Planner finishes what other agents did, and Scout has just sent something (B138). */
const waitsForPlanner = (hub: Hub, at: At) => {
  hub.grants = [{ name: "Planner" }];
  own(hub, { type: "level", level: "delegated", coordinator: "Planner" });
  sends(hub, at);
};
const done = { evidence: "Commit", verification: "Tests", remaining: "None", release: true };
const sends = (hub: Hub, at: At) => {
  scout(hub, at, "claim");
  scout(hub, at, "review", { note: "Slower now", ...done });
};
const asks = (hub: Hub, at: At) =>
  scout(hub, at, "decide", {
    ...{ question: "Which filter?", options: [{ title: "Low" }, { title: "Band" }] },
    default: "Low",
  });
const folder = (path: string, id: string) => ({
  ...{ id, kind: "folder" as const, path, platform: "linux", rootDevice: "1" },
  ...{ device: "1", fileId: path },
});
const linked = "00000000-0000-4000-8000-00000000000a";
const links = (hub: Hub, path: string, action: "attach" | "relink") =>
  hub.store.setLocation(
    {
      ...{ projectId: hub.id, expectedRevision: revision(hub), action },
      ...(action === "attach" ? { kind: "folder" } : { locationId: linked }),
    },
    folder(path, linked),
  );
const time = Date.now();

const inbox = async () => {};
const issues = (page: Page) => goTo(page, "Issues");
const panel = async (page: Page) => {
  await issues(page);
  await issueRow(page, "Filter sweep").click();
  await expect(status(page)).toBeVisible();
};
const agents = (page: Page) => goTo(page, "Agents");
const allProjects = (page: Page) => goTo(page, "Projects");
const details = (page: Page) => openProject(page, "Radio");
const part = (name: Parameters<typeof openPart>[1]) => async (page: Page) => {
  await details(page);
  await openPart(page, name);
};
const inList = (words: string) => (page: Page) => rows(page).filter({ hasText: words });
const inIssues = (words: string | RegExp) => (page: Page) => issueRow(page, words);
const inPanel = (words: string | RegExp) => (page: Page) => issue(page).getByText(words).first();
const onPage = (words: string | RegExp) => (page: Page) => view(page).getByText(words).first();
const card = (name: string) => (page: Page) =>
  projects(page).getByRole("button", { name, exact: true });

const reports = (hub: Hub) => void hub.report("Knob squeaks");
const works = (hub: Hub, at: At) => {
  scout(hub, at, "claim");
  scout(hub, at, "progress", { note: "Halfway through the sweep" });
};
const kinds: Kind[] = [
  {
    what: "an issue",
    where: "Inbox",
    open: inbox,
    happens: reports,
    shows: inList("Knob squeaks"),
  },
  { what: "an issue", where: "Issues", open: issues, happens: reports, shows: inIssues("Knob") },
  { what: "an issue", where: "Details", open: details, happens: reports, shows: onPage(/2 open/) },
  {
    ...{ what: "who has an issue", where: "Issues", open: issues, happens: works },
    shows: inIssues(/Filter sweep.*Scout/s),
  },
  {
    ...{ what: "who has an issue", where: "Agents", open: agents, happens: works },
    shows: onPage("Filter sweep"),
  },
  {
    ...{ what: "progress", where: "the issue", open: panel, happens: works },
    shows: (page) => status(page).locator("option:checked", { hasText: "In progress" }),
  },
  { what: "a check", where: "Inbox", open: inbox, happens: sends, shows: inList("Filter sweep") },
  {
    ...{ what: "a check", where: "the issue", open: panel, happens: sends },
    shows: (page) => status(page).locator("option:checked", { hasText: "Review" }),
  },
  {
    ...{ what: "a question", where: "Inbox", open: inbox, happens: asks },
    shows: inList("Which filter?"),
  },
  {
    ...{ what: "a question", where: "the issue", open: panel, happens: asks },
    shows: inPanel("Scout asked you a question"),
  },
  {
    ...{ what: "a permission", where: "Inbox", asks: 1, open: inbox },
    happens: (_hub, { radio }, beside) =>
      beside.pending.push({
        ...{ id: crypto.randomUUID(), agent: "Scout", action: "Run a command" },
        ...{ message: "Scout wants to install the test tools", detail: "npm ci" },
        ...{ projectId: radio, project: "Radio", created: time, expires: time + 600_000 },
        confirming: false,
      }),
    shows: inList("install the test tools"),
  },
  {
    ...{ what: "a dropped note", where: "Inbox", asks: 4, open: inbox },
    happens: (_hub, { radio }, beside) =>
      beside.notes.push({
        ...{ id: "a".repeat(32), projectId: radio, project: "Radio", file: "scout.md" },
        ...{ text: "The knob is loose", size: 17, receivedAt: time },
      }),
    shows: inList("scout.md"),
  },
  {
    ...{ what: "a Claude Code session", where: "Agents", asks: 5, open: agents },
    happens: (_hub, _at, beside) =>
      beside.sessions.push({
        ...{ id: "claude-code:s1", source: "claude-code", name: "Fix the hum", cwd: "/work" },
        ...{ surface: "vscode", stale: false, status: "working" },
        ...{ startedAt: time - 60_000, statusSince: time - 60_000 },
      }),
    shows: onPage("Fix the hum"),
  },
  {
    ...{ what: "a work session", where: "Details", open: part("Work sessions") },
    happens: (hub) =>
      own(hub, {
        type: "session",
        action: {
          ...{ type: "start", objectives: ["Quieter filter"], coordinator: null },
          ...{ timeZone: "Europe/Amsterdam", length: { type: "minutes", minutes: 120 } },
        },
      }),
    shows: (page) => view(page).getByRole("timer"),
  },
  {
    ...{ what: "a message", where: "Inbox", open: inbox },
    happens: (hub) =>
      hub.agent("App", "discuss", start("Which map?", "Paper?", { to: { kind: "Owner" } })),
    shows: inList("Which map?"),
  },
  {
    ...{ what: "a message", where: "the menu", open: inbox },
    happens: (hub, { topic }) => hub.agent("App", "discuss", says(topic, "@Owner, or ARINC?")),
    // The number is of what is written to the owner (B148).
    shows: (page) => menu(page).getByRole("link", { name: "Messages, 1 for you" }),
  },
  {
    ...{ what: "a message", where: "Messages", open: (page) => goTo(page, "Messages") },
    happens: (hub, { topic }) => hub.agent("App", "discuss", says(topic, "Or ARINC")),
    shows: (page) => topicRow(page, /Or ARINC/),
  },
  {
    ...{ what: "a document", where: "Docs", happens: () => {} },
    open: async (page) => {
      await details(page);
      await projectLink(page, "Docs");
    },
    ...{
      happens: (hub) =>
        own(hub, {
          type: "document",
          fields: { kind: "Decision", title: "Two poles", body: "It rings less", source: 1 },
        }),
      shows: onPage("Two poles"),
    },
  },
  {
    ...{ what: "a requirement", where: "Inbox", open: inbox, shows: inList("Stay in tune") },
    happens: (hub) =>
      hub.agent("Scout", "propose", {
        ...{ expectedRevision: revision(hub), title: "Stay in tune", for: "user" },
        why: "An hour is short.",
      }),
  },
  {
    ...{ what: "a requirement", where: "Details", open: part("Requirements") },
    happens: (hub) => own(hub, { type: "requirement", fields: { title: "Stay in tune" } }),
    shows: onPage("Stay in tune"),
  },
  {
    ...{ what: "the settings", where: "the issue", open: panel },
    happens: (hub, _at, beside) => {
      for (const one of beside.prefs.priorities) one.name = `${one.name}!`;
      // It is a write to the catalog like any other.
      hub.report("Elsewhere");
    },
    shows: (page) => issue(page).locator("option", { hasText: "Normal!" }).first(),
  },
  {
    ...{ what: "a watched folder", where: "Projects", asks: 30, open: allProjects },
    happens: (_hub, _at, beside) =>
      beside.watched.push({
        ...{ location: folder("/work/music", linked), enabled: true, minutes: 60, exclusions: [] },
        last: { at: new Date().toISOString(), available: true, count: 3, limited: false },
      }),
    shows: (page) => page.getByText("3 new folders"),
  },
  {
    ...{ what: "whether a folder is there", where: "Details", asks: 30 },
    before: (hub) => links(hub, "/work/radio", "attach"),
    open: part("Folders and repositories"),
    happens: (_hub, _at, { folders }) => {
      for (const id of Object.keys(folders)) folders[id] = "missing";
    },
    shows: (page) => view(page).locator(".unavailable"),
  },
  {
    ...{ what: "what Git said", where: "Details", open: part("Git and GitHub") },
    happens: (hub) =>
      hub.store.recordRemote(hub.id, revision(hub) ?? 0, {
        ...{ repo: "demo/radio", branch: "main", stars: 7, issues: 0 },
        at: new Date().toISOString(),
      }),
    shows: (page) => view(page).locator('input[value="demo/radio"]'),
  },
  {
    ...{ what: "access given", where: "Agents", asks: 1, open: agents },
    happens: (hub) => hub.grants.push({ name: "Nav" }),
    shows: onPage("Nav"),
  },
  {
    ...{ what: "access revoked", where: "Agents", asks: 1, open: agents, goes: true },
    before: (hub) => hub.grants.push({ name: "Nav" }),
    happens: (hub) => void hub.grants.pop(),
    shows: onPage("Nav"),
  },
  {
    ...{ what: "a check whose coordinator is silent", where: "Inbox", asks: 1, open: inbox },
    before: waitsForPlanner,
    happens: (hub) => {
      hub.grants = [{ name: "Planner", silent: true }];
    },
    shows: inList("Planner hasn't been heard from"),
  },
  {
    ...{ what: "a check whose coordinator is back", where: "Inbox", asks: 1, open: inbox },
    before: (hub, at) => {
      waitsForPlanner(hub, at);
      hub.grants = [{ name: "Planner", silent: true }];
    },
    happens: (hub) => {
      hub.grants = [{ name: "Planner" }];
    },
    shows: inList("Planner hasn't been heard from"),
    goes: true,
  },
  {
    ...{ what: "a project that moved", where: "Details" },
    before: (hub) => links(hub, "/work/radio", "attach"),
    open: part("Folders and repositories"),
    happens: (hub) => links(hub, "/music/radio", "relink"),
    shows: onPage("/music/radio"),
  },
  {
    ...{ what: "a project that was imported", where: "Projects", open: allProjects },
    happens: (hub) => void hub.add("Air data", "AD"),
    shows: card("Air data"),
  },
  {
    ...{ what: "a project that was deleted", where: "Projects", open: allProjects, goes: true },
    before: (hub) => void hub.add("Air data", "AD"),
    happens: (hub) => {
      const id = hub.list().projects.find((p) => p.title === "Air data")?.id;
      if (id) hub.gone.add(id);
      hub.report("Elsewhere");
    },
    shows: card("Air data"),
  },
  {
    // GitHub tells Hub nothing, and Hub asks it only where the owner is (B67).
    ...{ what: "a pull request", where: "the issue", asks: "as you open it", open: issues },
    happens: (_hub, { id }, beside) => {
      const at = Date.now();
      const checks = { at, passed: 3, skipped: 0, neutral: 0, running: 0, failed: 0, failing: [] };
      const pull = {
        ...{ number: 12, title: "Slower sweep", author: "scout", branch: "sweep", state: "open" },
        ...{ sha: "b67".padEnd(40, "0"), items: [id], at, checks },
      };
      beside.pulls.push({ number: 12, linked: { by: "Scout" }, pull });
    },
    shows: (page) => issue(page).locator("summary", { hasText: "Pull requests" }),
  },
];

for (const { what, where, asks, open, before, happens, shows, goes } of kinds) {
  const every = typeof asks === "number" ? asks : 0;
  const often = every === 1 ? "every second" : every ? `every ${every} seconds` : asks;
  const how = often ? `, asked for ${often}` : "";
  test(`${what} shows in ${where}${how}`, async ({ page }) => {
    const at: At = { id: "", radio: "", topic: "" };
    const beside: Beside = {
      ...{ pending: [], notes: [], sessions: [], watched: [], folders: {}, pulls: [] },
      prefs: defaults(),
    };
    if (every > 5) await page.clock.install();
    const hub = await openHub(page, {
      before: (hub) => {
        hub.grants = [];
        at.radio = hub.id;
        at.id = hub.issue("Filter sweep");
        at.topic = hub.agent("App", "discuss", start("Which bus?", "CAN")).discussion;
        before?.(hub, at);
        for (const { id } of hub.store.get(hub.id)?.locations ?? [])
          beside.folders[id] = "available";
      },
      also: {
        inbox: () => ({ state: { pending: beside.pending } }),
        preferences: () => beside.prefs,
        context: () => ({
          state: {
            ...{ enabled: true, folder: "/hub", excluded: [], edited: [], skipped: [] },
            drops: beside.notes,
          },
        }),
        harness: () => ({
          ...{ enabled: true, port: 4100, platform: "linux", state: "ok", sources: [], links: {} },
          ...{ sessions: beside.sessions, version: "0.2.32", checkedAt: time, generatedAt: time },
          local: { enabled: false, decided: false, folders: { claude: "/c", codex: "/x" } },
        }),
        checkLocations: () => beside.folders,
        pulls: () => ({ access: "on", repo: "demo/radio", rows: beside.pulls, more: 0, at: time }),
        discover: () => ({ kind: "watches", roots: beside.watched }),
      },
    });
    await ready(page);
    await open(page, at);
    // While they are in a list, a new row says that it is there and waits until they ask.
    if (where !== "the issue") await leave(page);
    const there = shows(page);
    await expect(there).toHaveCount(goes ? 1 : 0, { timeout: 6000 });
    await happens(hub, at, beside);
    if (every > 5) await page.clock.runFor(every * 1000);
    if (asks === "as you open it") {
      await issueRow(page, "Filter sweep").click();
      await moreOf(issue(page));
    }
    // About a second, with room for a busy machine, and what is asked for has to come round first.
    const timeout = 1500 + (every <= 5 ? every * 1000 : 0);
    if (goes) await expect(there).toHaveCount(0, { timeout });
    else await expect(there.first()).toBeAttached({ timeout });
    hub.close();
  });
}
