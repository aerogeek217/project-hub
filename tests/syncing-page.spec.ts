import { expect, type Page, test } from "@playwright/test";
import type { ServerRequest, ServerState } from "../packages/contracts/joined";
import type { SyncReply, SyncRequest, SyncState, SyncStatus } from "../packages/contracts/syncing";
import type { hub as newHub } from "./fixtures/discussions";
import { openHub } from "./fixtures/hub-page";
import { goTo, openProject, projectIssues, projectLink, view } from "./fixtures/nav";

/*
 * What Hub's window shows of the projects that sync, with a desktop that says it (B106, PH-23): the
 * switch, the projects on other computers, and work that comes from the cloud. All of it is made up.
 */
type Hub = Awaited<ReturnType<typeof newHub>>;
const cloud = "key-00000000-0000-4000-8000-000000000001/night";
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/syncing-${name}.png` });

async function open(
  page: Page,
  more: Partial<SyncStatus> = {},
  before?: (hub: Hub) => void,
  server?: (input: ServerRequest, hub: Hub) => ServerState,
) {
  const desk = {
    asked: [] as SyncRequest[],
    status: { projects: [], others: [], differs: false, out: false, ...more } as SyncStatus,
    /** What comes of anything but reading. Without it the desktop does nothing. */
    does: undefined as ((input: SyncRequest) => Partial<SyncReply> | undefined) | undefined,
  };
  let shown: Hub | undefined;
  const hub = await openHub(page, {
    before: (hub) => before?.(hub),
    also: {
      sync: (input) => {
        const cmd = input as SyncRequest;
        if (cmd.type !== "status") desk.asked.push(cmd);
        const said = cmd.type === "status" ? {} : desk.does?.(cmd);
        return { ok: true, status: desk.status, ...said };
      },
      planning: () => shown?.store.planning() ?? [],
      ...(server && {
        server: (input: unknown) => server(input as ServerRequest, shown as Hub),
      }),
    },
  });
  shown = hub;
  return { hub, desk };
}
const sync = (hub: Hub, more: Partial<SyncStatus["projects"][number]> = {}) => ({
  projects: hub.store.sync
    .standing()
    .map((one) => ({ ...one, state: { is: "current" as const }, ...more })),
});
/** The desktop has news for the window. */
const news = (page: Page) => page.evaluate(() => dispatchEvent(new Event("portfolio:changed")));
/** An agent in the cloud creates an issue. */
function handsOut(hub: Hub, title: string) {
  const requestId = crypto.randomUUID();
  const expectedRevision = hub.store.get(hub.id)?.revision ?? 0;
  const creator = { kind: "Agent", name: "Night shift" };
  const action = { type: "create", fields: { kind: "Issue", title }, creator };
  hub.store.work({ projectId: hub.id, requestId, expectedRevision, action }, cloud, "Night shift");
  return requestId;
}

test("nothing of it shows while this computer isn't in a server", async ({ page }) => {
  const { hub } = await open(page);
  await openProject(page, "Radio");
  await expect(view(page).locator(".sync-switch")).toHaveCount(0);
  await goTo(page, "Projects");
  await expect(page.getByRole("heading", { name: "On your other computers" })).toHaveCount(0);
  expect(hub.id).toBeTruthy();
});

test("the switch follows what the desktop says, and gives it what the owner chose", async ({
  page,
}) => {
  const { hub, desk } = await open(page);
  desk.status = { ...desk.status, ...sync(hub, { state: { is: "off" } }) };
  const offer = {
    ...{ issues: 3, messages: 2, pictures: 0, places: 1 },
    computers: [{ key: "a".repeat(42).concat("A"), name: "Laptop" }],
  };
  desk.does = (cmd) => {
    if (cmd.type === "offer") return { ok: true, offer };
    if (cmd.type === "start")
      desk.status = { ...desk.status, ...sync(hub, { state: { is: "sending" } }) };
    if (cmd.type === "stop") return { ok: false, text: "Hub can't reach your server." };
    return undefined;
  };
  await news(page);
  await openProject(page, "Radio");
  const toggle = view(page).getByRole("switch", { name: "Sync" });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  const box = page.getByRole("dialog");
  await expect(box).toContainText("3 issues, 2 messages and the whole history");
  await expect(box).toContainText("1 text seems to have a folder path");
  await shot(page, "window");
  await box.getByRole("button", { name: "Start syncing" }).click();
  await expect(box).toHaveCount(0);
  await expect(toggle).toBeChecked();
  await expect(view(page).locator(".sync-beside")).toHaveText("Syncing…");
  desk.status = { ...desk.status, ...sync(hub) };
  await news(page);
  await expect(view(page).locator(".sync-beside")).toHaveText("Up to date");
  expect(desk.asked).toEqual([
    { type: "offer", projectId: hub.id },
    {
      ...{ type: "start", projectId: hub.id, cloudWork: false },
      computers: [offer.computers[0]?.key],
    },
  ]);
  await toggle.click();
  await expect(page.getByText("Hub can't reach your server.")).toBeVisible();
  await expect(toggle).toBeChecked();
});

test("a project that just began to sync is offered to the keys that are there (PH-181)", async ({
  page,
}) => {
  const mine = `${"a".repeat(42)}A`;
  const day = 24 * 60 * 60_000;
  const agent = (n: number, name: string, projects: string[], more: object = {}) => ({
    ...{ id: `key-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, name, projects },
    ...{ level: "work" as const, made: Date.now() - day, by: mine, ends: Date.now() + day },
    ...more,
  });
  let agents = [agent(1, "Night shift", ["other"]), agent(2, "Over", ["other"], { ends: 1 })];
  let can = true;
  const asked: ServerRequest[] = [];
  let answer: "no" | "offline" | "yes" = "no";
  const { hub, desk } = await open(page, {}, undefined, (cmd, hub) => {
    if (cmd.type !== "status" && cmd.type !== "check") asked.push(cmd);
    if (cmd.type === "changeKeys" && answer === "yes")
      agents = agents.map((one) =>
        cmd.keys.includes(one.id) ? { ...one, projects: [...one.projects, hub.id] } : one,
      );
    return {
      secure: true,
      at: {
        ...{ state: "joined", address: "https://hub.example.com", name: "Desk", key: mine },
        ...{ computers: [{ key: mine, name: "Desk", joined: 1 }], fresh: [], freshAgents: [] },
        ...{ agents, projects: ["other"], ...(can ? { changes: [] } : {}) },
      },
      ...(cmd.type === "changeKeys" && answer === "offline" ? { stop: "offline" as const } : {}),
    };
  });
  const isNow = async (is: "off" | "sending" | "current") => {
    desk.status = { ...desk.status, ...sync(hub, { state: { is } }) };
    await news(page);
  };
  desk.does = (cmd) => {
    if (cmd.type === "offer")
      return { ok: true, offer: { issues: 0, messages: 0, pictures: 0, places: 0, computers: [] } };
    if (cmd.type === "start")
      desk.status = { ...desk.status, ...sync(hub, { state: { is: "sending" } }) };
    return undefined;
  };
  const toggle = view(page).getByRole("switch", { name: "Sync" });
  const starts = async () => {
    await isNow("off");
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await page.getByRole("dialog").getByRole("button", { name: "Start syncing" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };
  await isNow("current");
  await openProject(page, "Radio");
  const offer = view(page).locator(".key-offer");
  const give = offer.getByRole("button", { name: "Allow access…" });
  // One that has synced for long isn't offered.
  await expect(toggle).toBeChecked();
  await expect(offer).toHaveCount(0);
  await starts();
  // The server doesn't have it yet, so no key could be for it.
  await expect(view(page).locator(".sync-beside")).toHaveText("Syncing…");
  await expect(offer).toHaveCount(0);
  await isNow("current");
  await expect(offer).toContainText(
    "This project is on your server now. Should “Night shift” get access to it?",
  );
  await expect(offer.getByRole("checkbox")).toHaveCount(0);
  await shot(page, "key-offer");
  // A no in Hub's own question leaves it, and so does what goes wrong.
  await give.click();
  await expect(offer).toBeVisible();
  answer = "offline";
  await give.click();
  await expect(offer.getByRole("alert")).toContainText("Hub couldn't reach the server.");
  answer = "yes";
  await give.click();
  await expect(offer).toHaveCount(0);
  await expect(
    view(page)
      .getByRole("status")
      .filter({ hasText: "“Night shift” can get into this project now." }),
  ).toHaveCount(1);
  expect(asked).toEqual(
    Array(3).fill({ type: "changeKeys", keys: [agents[0]?.id], add: [hub.id], remove: [] }),
  );
  // With several of them the owner says which.
  agents = [agent(1, "Night shift", ["other"]), agent(3, "Reader", ["other"])];
  await starts();
  await isNow("current");
  await expect(offer).toContainText("Which agents in the cloud should get access to it?");
  await expect(give).toHaveAttribute("aria-disabled", "true");
  await offer.getByRole("checkbox", { name: "Reader" }).check();
  await shot(page, "key-offers");
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await expect(give).toBeInViewport();
  await shot(page, "key-offers-360");
  await page.setViewportSize({ width: 1280, height: 900 });
  await give.click();
  await expect(offer).toHaveCount(0);
  expect(asked.at(-1)).toMatchObject({ keys: [agents[1]?.id] });
  // The owner can leave it, and it doesn't come back by itself.
  await starts();
  await isNow("current");
  await expect(offer).toContainText("Should “Night shift” get access to it?");
  await offer.getByRole("button", { name: "Not now" }).click();
  await expect(offer).toHaveCount(0);
  await expect(page.locator(":focus")).toHaveCount(1);
  await openProject(page, "Radio");
  await expect(offer).toHaveCount(0);
  // An older server can't do it, so there's nothing to ask.
  can = false;
  await starts();
  await isNow("current");
  await expect(view(page).locator(".sync-beside")).toHaveText("Up to date");
  await expect(offer).toHaveCount(0);
  expect(asked).toHaveLength(4);
});

test("what stopped a project is said on its page, with the way on", async ({ page }) => {
  const { hub, desk } = await open(page);
  const text = "Your server has less of it than this computer.";
  desk.status = { ...desk.status, ...sync(hub, { state: { is: "stopped", text } }) };
  await news(page);
  await openProject(page, "Radio");
  await expect(view(page).locator(".sync-line")).toContainText(text);
  await shot(page, "stopped");
  await view(page).getByRole("button", { name: "Decide what to do…" }).click();
  expect(desk.asked).toEqual([{ type: "settle", projectId: hub.id }]);
});

test("the owner gets a project that only another computer has", async ({ page }) => {
  const here = "It's on this computer too, but it isn't syncing here.";
  const changed =
    "It was changed on this computer too, so Hub won't replace what's here until you say so. Press Get a copy to choose.";
  const others = [
    { id: "p2", title: "Garden shed", key: "GS" },
    { id: "p3", title: "Kite workshop", key: "KW", computer: "Office PC" },
    { id: "p4", title: "Tool shelf", key: "TS", text: here },
    { id: "p5", title: "Bread oven", text: changed },
  ];
  const { desk } = await open(page, { others });
  const text = "Another project here has the same issue prefix.";
  desk.does = () => ({ ok: false, text });
  await goTo(page, "Projects");
  const list = page.getByRole("region", { name: "On your other computers" });
  await expect(list.getByRole("listitem")).toHaveCount(4);
  await expect(list.getByRole("listitem").nth(2)).toContainText(here);
  await expect(list).toContainText("Only on Office PC for now, so you could only read it here.");
  await shot(page, "others");
  await list.getByRole("button", { name: "Get a copy of Garden shed" }).click();
  await expect(list.getByRole("alert")).toHaveText(text);
  desk.does = () => {
    desk.status = { ...desk.status, others: others.slice(1) };
    return undefined;
  };
  await list.getByRole("button", { name: "Get a copy of Garden shed" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(3);
  expect(desk.asked).toEqual(Array(2).fill({ type: "bring", projectId: "p2" }));
});

test("a project that comes shows how far it is, and says it at each quarter (PH-179)", async ({
  page,
}) => {
  const shed = { id: "p2", title: "Garden shed", key: "GS" };
  const { desk } = await open(page, { others: [{ ...shed, percent: 12 }] });
  await goTo(page, "Projects");
  const list = page.getByRole("region", { name: "On your other computers" });
  const bar = list.getByRole("progressbar", { name: "Getting Garden shed" });
  const said = list.getByRole("status");
  await expect(bar).toHaveJSProperty("value", 12);
  await expect(said).toBeEmpty();
  for (const [percent, words] of [
    [26, "Getting Garden shed, 25%"],
    [49, "Getting Garden shed, 25%"],
    [62, "Getting Garden shed, 50%"],
  ] as const) {
    desk.status = { ...desk.status, others: [{ ...shed, percent }] };
    await news(page);
    await expect(list).toContainText(`${percent}%`);
    await expect(said).toHaveText(words);
  }
  await shot(page, "getting");
  // It comes by itself, so asking for it changes nothing.
  await list.getByRole("button", { name: "Getting a copy of Garden shed" }).click({ force: true });
  expect(desk.asked).toEqual([]);
  desk.status = { ...desk.status, others: [shed] };
  await news(page);
  await expect(bar).toHaveCount(0);
  await expect(list.getByRole("button", { name: "Get a copy of Garden shed" })).toBeEnabled();
});

test("work from the cloud waits for the owner, for one issue or for all of a project", async ({
  page,
}) => {
  let made = "";
  const { hub, desk } = await open(page, {}, (hub) => {
    made = handsOut(hub, "Oil the hinge");
    handsOut(hub, "Sand the door");
  });
  desk.status = { ...desk.status, ...sync(hub) };
  await news(page);
  await openProject(page, "Radio");
  await expect(view(page).locator(".sync-line")).toContainText("2 issues here");
  await shot(page, "cloud-project");
  await projectIssues(page);
  await page
    .getByRole("button", { name: /Oil the hinge/ })
    .first()
    .click();
  const panel = page.locator(".issue-panel");
  await expect(panel).toContainText("agents on this computer leave it alone until you allow it");
  await shot(page, "cloud-issue");
  const seen = hub.store.get(hub.id)?.revision ?? 0;
  desk.does = (cmd) => {
    if (cmd.type === "allow")
      hub.store.sync.allowCloud(hub.id, cmd.item ? { item: made, seen } : { all: true });
    desk.status = { ...desk.status, ...sync(hub) };
    return undefined;
  };
  await panel.getByRole("button", { name: "Allow it here…" }).click();
  await expect(panel.getByText("Comes from the cloud").first()).toBeHidden();
  await panel.getByRole("button", { name: /^Details/ }).click();
  await expect(panel).toContainText("Agents on this computer may work on it too.");
  expect(desk.asked).toEqual([{ type: "allow", projectId: hub.id, item: { id: made, seen } }]);
  await openProject(page, "Radio");
  await expect(view(page).locator(".sync-line")).toContainText("1 issue here");
  await projectLink(page, "Details");
  const choice = view(page).getByRole("combobox", { name: "Work from the cloud" });
  await expect(choice).toHaveValue("ask");
  await shot(page, "cloud-details");
  await choice.selectOption("yes");
  await expect(choice).toHaveValue("yes");
  await expect(view(page).locator(".sync-line")).toHaveCount(0);
});

test("Hub says on every page when the owner has to choose the lists, or was taken out", async ({
  page,
}) => {
  const { desk } = await open(page, { differs: true });
  const note = page.locator(".may-be-old");
  await expect(note).toContainText("different from the ones on your server");
  await shot(page, "lists");
  await note.getByRole("button", { name: "Choose the lists…" }).click();
  expect(desk.asked).toEqual([{ type: "lists" }]);
  desk.status = { ...desk.status, differs: false, out: true };
  await news(page);
  await expect(note).toContainText("no longer connected to your server");
  await note.getByRole("button", { name: "Open Settings" }).click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
});

test("Hub says on every page that the server can't be reached, once that has lasted", async ({
  page,
}) => {
  await page.clock.install();
  const { hub, desk } = await open(page);
  const note = page.locator(".may-be-old");
  const stands = async (state: SyncState) => {
    desk.status = { ...desk.status, ...sync(hub, { state }) };
    await news(page);
    await page.clock.runFor(1_000);
  };
  const gone = "Hub can't reach your server. You can read synced projects, but not change them.";
  await stands({ is: "offline" });
  await page.clock.runFor(30_000);
  await expect(note).toBeHidden();
  // A moment without a network was all.
  await stands({ is: "current" });
  await stands({ is: "offline" });
  await page.clock.runFor(30_000);
  await expect(note).toBeHidden();
  const at = page.getByRole("button", { name: "Settings", exact: true }).first();
  await at.focus();
  await page.clock.runFor(20_000);
  await expect(note.locator("p")).toHaveText([gone]);
  await expect(note.getByRole("button")).toHaveCount(0);
  await expect(note).toHaveRole("status");
  await expect(at).toBeFocused();
  await goTo(page, "Issues");
  await expect(note.locator("p")).toHaveText([gone]);
  await shot(page, "unanswered");
  await page.setViewportSize({ width: 600, height: 800 });
  await shot(page, "unanswered-narrow");
  // The limit of the day is over at a time that Hub knows, so it says that at once.
  await stands({ is: "limit", until: new Date(Date.now() + 3_600_000).toISOString() });
  await expect(note).toContainText("You've reached today's free limit on Cloudflare.");
  await expect(note).toContainText("Syncing continues");
  await stands({ is: "current" });
  await expect(note).toBeHidden();
});

test("Hub says on every page that the server only answers with errors, once that has lasted (B218)", async ({
  page,
}) => {
  await page.clock.install();
  const { hub, desk } = await open(page);
  const note = page.locator(".may-be-old");
  const stands = async (state: SyncState) => {
    desk.status = { ...desk.status, ...sync(hub, { state }) };
    await news(page);
    await page.clock.runFor(1_000);
  };
  const failing: SyncState = { is: "closed", text: "It fails.", failing: true };
  // A few seconds of it say nothing.
  await stands(failing);
  await page.clock.runFor(30_000);
  await stands({ is: "current" });
  await stands(failing);
  await page.clock.runFor(30_000);
  await expect(note).toBeHidden();
  // Whether it can't be reached for a moment in between makes no difference.
  await stands({ is: "offline" });
  await page.clock.runFor(10_000);
  await stands(failing);
  await page.clock.runFor(10_000);
  await expect(note.locator("p")).toHaveText([/^Your server answers with errors right now/]);
  await expect(note).toContainText("If you paused all agents on another computer");
  await goTo(page, "Issues");
  await expect(note.locator("p")).toHaveCount(1);
  await shot(page, "failing");
  // What only one project has says nothing here.
  await stands({ is: "closed", text: "This one is full." });
  await expect(note).toBeHidden();
});

test("Hub says on every page while the server doesn't have Pause all agents", async ({ page }) => {
  const { desk } = await open(page, { unsent: "paused" });
  const note = page.locator(".may-be-old");
  await expect(note).toContainText("only paused on this computer so far");
  await expect(note.getByRole("button")).toHaveCount(0);
  await shot(page, "pause");
  await page.setViewportSize({ width: 600, height: 800 });
  await shot(page, "pause-narrow");
  desk.status = { ...desk.status, unsent: "resumed", differs: true };
  await news(page);
  await expect(note).toContainText("only running again on this computer so far");
  await expect(note.getByRole("button", { name: "Choose the lists…" })).toBeVisible();
  await shot(page, "pause-lists");
  // They were paused by Hub, since a computer that the owner had removed changed something.
  desk.status = { ...desk.status, unsent: undefined, differs: false, held: "Laptop" };
  await news(page);
  await expect(note).toContainText("paused because “Laptop” changed something");
  await expect(note).toContainText("press Resume agents on the Agents page");
  await shot(page, "pause-held");
  desk.status = { ...desk.status, held: undefined };
  await news(page);
  await expect(note).toBeHidden();
});

test("Hub says on every page whom a pause doesn't reach, and which code is missing", async ({
  page,
}) => {
  const { desk } = await open(page, { unreached: ["Kitchen"] });
  const note = page.locator(".may-be-old");
  await expect(note.locator("p")).toHaveText(
    "You haven't confirmed this computer on “Kitchen” yet, so pausing here won't stop the agents there. Enter this computer's code there, in Settings under Sync, or remove “Kitchen” if you no longer use it.",
  );
  await expect(note.getByRole("button", { name: "Open Settings" })).toHaveCount(1);
  await shot(page, "unreached");
  // On that computer itself.
  desk.status = { ...desk.status, unreached: undefined, unconfirmed: ["Laptop", "Desk"] };
  await news(page);
  await expect(note).toContainText(
    "You haven't confirmed “Laptop” and “Desk” on this computer yet",
  );
  await shot(page, "unconfirmed");
  await page.setViewportSize({ width: 600, height: 800 });
  await shot(page, "unconfirmed-narrow");
  // Both at once have one button.
  desk.status = { ...desk.status, unreached: ["Kitchen"], unconfirmed: ["Tower"] };
  await news(page);
  await expect(note).toContainText("You haven't confirmed “Tower” on this computer yet");
  await expect(note.locator("p")).toHaveCount(2);
  await expect(note.getByRole("button", { name: "Open Settings" })).toHaveCount(1);
  await shot(page, "unheard-both");
  // One sentence is enough while a pause doesn't get anywhere at all.
  desk.status = { ...desk.status, unconfirmed: undefined, unreached: ["Kitchen"], unsent: "alone" };
  await news(page);
  await expect(note).toContainText("You haven't confirmed this computer on your other ones yet");
  await expect(note).not.toContainText("confirmed this computer on “Kitchen”");
  desk.status = {
    ...desk.status,
    unreached: undefined,
    unsent: undefined,
    unconfirmed: ["Laptop"],
  };
  await news(page);
  await expect(note).toContainText("You haven't confirmed “Laptop” on this computer yet");
  await note.getByRole("button", { name: "Open Settings" }).click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
});

test("an idea says before it goes into a project that syncs that it leaves the computer", async ({
  page,
}) => {
  const { hub, desk } = await open(page);
  const idea = { type: "idea", title: "Lamp", category: "Home", prompt: "", text: "Warm" };
  const given = { requestId: crypto.randomUUID(), expected: 0, action: idea };
  await hub.store.plan(given, undefined);
  await news(page);
  await goTo(page, "Projects");
  const ideas = page.getByRole("region", { name: "Ideas without a project" });
  await ideas.getByRole("button", { name: "Lamp" }).click();
  const says = page.getByRole("status").filter({ hasText: "Agents working in" });
  await expect(says).toContainText("including every message. You can't take it back out.");
  desk.status = { ...desk.status, ...sync(hub) };
  await news(page);
  await expect(says).toContainText("This project syncs, so all of this also goes to your server");
  await shot(page, "idea");
});
