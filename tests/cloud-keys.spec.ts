import { expect, type Page, test } from "@playwright/test";
import type { ServerRequest, ServerState } from "../packages/contracts/joined";
import type { AgentKey } from "../packages/contracts/keys";
import type { hub } from "./fixtures/discussions";
import { openHub } from "./fixtures/hub-page";
import { goTo, view } from "./fixtures/nav";

/** The keys of agents in the cloud, beside the access of agents on this computer (B105, A05, A06). */
const computer = (letter: string) => `${letter.repeat(42)}A`;
const [mine, laptop] = [computer("a"), computer("b")];
const address = "https://hub.example.com";
const day = 24 * 60 * 60_000;
const start = Date.now() - 3 * day;
const idOf = (n: number) => `key-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const secret = `hub_${"k".repeat(43)}`;
type Joined = Extract<ServerState["at"], { state: "joined" }>;
type Hub = Awaited<ReturnType<typeof hub>>;
const key = (n: number, name: string, more: Partial<AgentKey> = {}): AgentKey => ({
  ...{ id: idOf(n), name, level: "work", projects: ["there"], made: start, by: mine },
  ...{ ends: Date.now() + 60 * day },
  ...more,
});
const joined = (more: Partial<Joined> = {}): ServerState => ({
  ...{ shown: true, secure: true },
  at: {
    ...{ state: "joined", address, name: "Desk", key: mine, asked: Date.now(), fresh: [] },
    ...{ agents: [], freshAgents: [], projects: [] },
    computers: [
      { key: mine, name: "Desk", joined: start },
      { key: laptop, name: "Laptop", joined: start, by: mine },
    ],
    ...more,
  },
});
/** What is still new once the owner has seen those. */
const after = (at: Joined, { keys, agents = [] }: Extract<ServerRequest, { type: "seen" }>) => ({
  ...at,
  fresh: at.fresh.filter((one) => !keys.includes(one)),
  freshAgents: at.freshAgents.filter((one) => !agents.includes(one)),
});
type Answers = Partial<
  Record<ServerRequest["type"], (input: never) => ServerState | Promise<ServerState>>
>;
/** Hub's window on two projects, with a desktop that answers each step as the test says. */
async function open(
  page: Page,
  state: (ids: { shed: string; cabin: string }) => ServerState,
  answers: Answers = {},
) {
  const desk = { state: joined(), sent: [] as ServerRequest[], shed: "", cabin: "" };
  await openHub(page, {
    before: (hub: Hub) => {
      desk.shed = hub.id;
      desk.cabin = hub.add("Cabin", "CB");
      desk.state = state(desk);
    },
    also: {
      server: async (input) => {
        const cmd = input as ServerRequest;
        if (cmd.type !== "status" && cmd.type !== "check") desk.sent.push(cmd);
        const { stop: _, minutes: __, made: ___, ...rest } = desk.state;
        if (cmd.type === "seen" && rest.at.state === "joined") rest.at = after(rest.at, cmd);
        const next: ServerState = (await answers[cmd.type]?.(input as never)) ?? rest;
        // As the desktop does: the key is in this one answer, and nowhere after it.
        const { made: ____, ...kept } = next;
        desk.state = kept;
        return next;
      },
    },
  });
  return desk;
}
const part = (page: Page) => page.getByRole("region", { name: "Agents in the cloud" });
const line = (page: Page) => page.locator(".may-be-old");
const at = (state: ServerState) => state.at as Joined;
async function toKeys(page: Page) {
  await goTo(page, "Agents");
  await page
    .getByRole("navigation", { name: "Settings for agents" })
    .getByRole("button", { name: "Agent access" })
    .click();
  await expect(view(page)).toHaveAccessibleName("Agent access");
}

test("nothing of it shows until there is something to sync", async ({ page }) => {
  await open(page, ({ shed }) => ({
    ...joined({ agents: [key(1, "Night shift", { projects: [shed] })], freshAgents: [idOf(1)] }),
    shown: false,
  }));
  await toKeys(page);
  await expect(page.getByRole("heading", { name: /^Agents with access/ })).toBeVisible();
  await expect(part(page)).toHaveCount(0);
  await expect(line(page)).toBeEmpty();
});

test("without a server it says to join one first, and leads there", async ({ page }) => {
  await open(page, () => ({ ...joined(), at: { state: "none", name: "Desk" } }));
  await toKeys(page);
  await expect(part(page)).toContainText("Join your server first.");
  await part(page).getByRole("button", { name: "Open Sync settings" }).click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toContainText(
    "Sync between computers",
  );
});

test("a key is made for some projects, shown once, and gone when the owner is done", async ({
  page,
}) => {
  const desk = await open(page, ({ shed, cabin }) => joined({ projects: [shed, cabin] }), {
    makeKey: ({ name, level, projects }: AgentKey) => ({
      ...joined({
        ...{ ...at(desk.state), freshAgents: [idOf(1)] },
        agents: [key(1, name, { level, projects })],
      }),
      made: { id: idOf(1), key: secret },
    }),
  });
  await toKeys(page);
  await expect(part(page)).toContainText("No agent in the cloud has a key.");
  const name = part(page).getByLabel("Agent name");
  const make = part(page).getByRole("button", { name: "Make key…" });
  await expect(make).toBeDisabled();
  await name.fill("Night shift");
  await expect(make).toBeDisabled();
  await part(page)
    .getByRole("radio", { name: /^Coordinate/ })
    .check();
  await part(page).getByRole("checkbox", { name: "Cabin" }).check();
  // It works for 90 days, unless the owner says another day.
  const last = part(page).getByLabel("Last day it works");
  const in90 = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 90);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
      .map((n) => String(n).padStart(2, "0"))
      .join("-");
  });
  await expect(last).toHaveValue(in90);
  await make.click();
  const made = page.getByRole("region", { name: "The key for Night shift" });
  await expect(made.getByRole("heading", { name: "The key for Night shift" })).toBeFocused();
  await expect(made.getByText(secret, { exact: true })).toBeVisible();
  await expect(made.getByRole("button", { name: "Copy the key" })).toBeVisible();
  expect(desk.sent).toEqual([
    {
      ...{ type: "makeKey", name: "Night shift", level: "coordinate", projects: [desk.cabin] },
      ...{ until: in90, connector: false },
    },
    // It isn't new to whoever sees it.
    { type: "seen", keys: [], agents: [idOf(1)] },
  ]);
  await expect(line(page)).toBeEmpty();
  await expect(part(page).getByRole("button", { name: /^It was me/ })).toHaveCount(0);
  await expect(name).toHaveValue("");
  await expect(
    part(page).getByRole("listitem").filter({ hasText: "Coordinate, in" }),
  ).toContainText("Coordinate, in “Cabin”.");
  await made.getByRole("button", { name: "I have the key" }).click();
  await expect(made).toHaveCount(0);
  await expect(page.getByText(secret)).toHaveCount(0);
  await expect(part(page).getByRole("heading", { name: /^Agents in the cloud/ })).toBeFocused();
  // A name is only there once, on this computer and in the cloud.
  await name.fill("night  SHIFT");
  await expect(part(page).getByRole("alert").last()).toContainText("has that name already");
  const local = page.getByLabel("Agent name").first();
  await local.fill("Night shift");
  await expect(page.getByRole("button", { name: "Add agent…" })).toBeDisabled();
});

test("a key that nobody saw comes up as a new one", async ({ page }) => {
  let answer = () => {};
  const waits = new Promise<void>((done) => {
    answer = done;
  });
  const desk = await open(page, ({ shed }) => joined({ projects: [shed] }), {
    makeKey: async ({ name, projects }: AgentKey) => {
      await waits;
      const agents = [key(1, name, { projects })];
      return {
        ...joined({ ...at(desk.state), agents, freshAgents: [idOf(1)] }),
        made: { id: idOf(1), key: secret },
      };
    },
  });
  await toKeys(page);
  await part(page).getByLabel("Agent name").fill("Night shift");
  await part(page).getByRole("button", { name: "Make key…" }).click();
  await expect.poll(() => desk.sent.length).toBe(1);
  // The owner went elsewhere while Hub was still asking the server.
  await goTo(page, "Issues");
  answer();
  await expect(line(page)).toContainText("“Night shift” has a new key for agents in the cloud.");
  expect(desk.sent.map(({ type }) => type)).toEqual(["makeKey"]);
  await line(page).getByRole("button", { name: "Open Agent access" }).click();
  await expect(part(page).getByRole("listitem").filter({ hasText: "Night shift" })).toBeVisible();
  await expect(page.getByText(secret)).toHaveCount(0);
});

test("each app has its steps, with the key only right after it was made", async ({ page }) => {
  const desk = await open(
    page,
    ({ shed }) =>
      joined({ projects: [shed], agents: [key(1, "Night shift", { projects: [shed] })] }),
    {
      makeKey: () => ({
        ...joined({
          ...at(desk.state),
          agents: [key(2, "Night shift", { projects: [desk.shed] })],
        }),
        made: { id: idOf(2), key: secret },
      }),
    },
  );
  await toKeys(page);
  const row = part(page).getByRole("listitem").filter({ hasText: "Night shift" }).first();
  await row.getByText("Set up Night shift").click();
  const texts = async (of: ReturnType<typeof part>) => {
    const all: Record<string, string> = {};
    for (const app of await of.getByRole("radio").all()) {
      await app.check();
      const label = (await app.locator("..").innerText()).trim();
      all[label] = await of.locator("dl").innerText();
    }
    return all;
  };
  const before = await texts(row);
  expect(Object.keys(before)).toEqual([
    ...["Claude Code (cloud environment)", "Claude (connector)"],
    "Claude Code (computer without Hub)",
    ...["Codex", "Antigravity", "Another app"],
  ]);
  for (const text of Object.values(before)) {
    for (const part of ["Where the key goes", "How to check that it works", "How to replace it"])
      expect(text).toContain(part);
    expect(text).toMatch(/hub\.example\.com/);
    expect(text).not.toContain("hub_");
  }
  expect(before.Antigravity).toContain("Bearer PUT-THE-KEY-HERE");
  // The connector has a name of its own, and both ways into the cloud say how to keep it out here.
  expect(before["Claude (connector)"]).toContain("project-hub-cloud as the name");
  expect(before["Claude (connector)"]).toContain('"disableClaudeAiConnectors": true');
  for (const [app, text] of Object.entries(before))
    expect([app, text.includes("How to keep it out of sessions on your computer")]).toEqual([
      app,
      app === "Claude Code (cloud environment)" || app === "Claude (connector)",
    ]);
  await expect(row).toContainText("An agent needs only one of the two");
  // A new key takes the old one's name, projects and level.
  await row.getByRole("button", { name: "Replace the key of Night shift…" }).click();
  const made = page.getByRole("region", { name: "The key for Night shift" });
  await expect(made).toBeVisible();
  expect(desk.sent).toEqual([
    {
      ...{ type: "makeKey", name: "Night shift", level: "work", projects: [desk.shed] },
      ...{ until: expect.any(String), connector: false, replaces: idOf(1) },
    },
    { type: "seen", keys: [], agents: [idOf(2)] },
  ]);
  const now = await texts(made);
  expect(now.Antigravity).toContain(`Bearer ${secret}`);
  // Where the app keeps the key by itself or takes it from a variable, no text to copy has it.
  for (const [app, text] of Object.entries(now))
    if (app !== "Antigravity") expect([app, text.includes(secret)]).toEqual([app, false]);
  const command = now["Claude Code (computer without Hub)"];
  expect(command).toMatch(/--header 'Authorization: Bearer \$\{PROJECT_HUB_KEY\}'/);
  // Each says when somebody last went through it, or that nobody has.
  for (const text of Object.values(now)) expect(text).toMatch(/Nobody has tried|last tried on/);
});

test("a key is revoked, and the list says what became of it", async ({ page }) => {
  let yes = false;
  const desk = await open(
    page,
    ({ shed, cabin }) =>
      joined({
        projects: [shed, cabin],
        agents: [
          key(1, "Night shift", { projects: [shed, cabin, "elsewhere"], last: Date.now() }),
          key(2, "Old hand", { projects: [shed], ends: Date.now() - day, by: laptop }),
        ],
      }),
    {
      revokeKey: () => {
        if (!yes) return desk.state;
        const over = { ended: Date.now(), endedBy: mine };
        const [first, ...rest] = at(desk.state).agents;
        return joined({ ...at(desk.state), agents: [{ ...first, ...over } as AgentKey, ...rest] });
      },
    },
  );
  await toKeys(page);
  const row = part(page).getByRole("listitem").first();
  await expect(row).toContainText("“Cabin” and one project that isn't here.");
  await expect(row).toContainText("on this computer. Last used at");
  await expect(part(page).getByText("Revoked or ended (1)")).toBeVisible();
  const revoke = row.getByRole("button", { name: "Revoke the key of Night shift…" });
  // The owner thought better of it in Hub's own question.
  await revoke.click();
  await expect(revoke).toBeFocused();
  await expect(row).toContainText("Night shift");
  yes = true;
  await revoke.click();
  await expect(part(page)).toContainText("No agent in the cloud has a key.");
  await expect(part(page).getByRole("status").first()).toHaveText(
    "The key of Night shift is revoked.",
  );
  await expect(part(page).getByRole("heading", { name: /^Agents in the cloud/ })).toBeFocused();
  await part(page).getByText("Revoked or ended (2)").click();
  const over = part(page).getByRole("listitem");
  await expect(over.first()).toContainText("on this computer. Made on");
  await expect(over.nth(1)).toContainText("on “Laptop”. Never used.");
  expect(desk.sent).toEqual([
    { type: "revokeKey", id: idOf(1) },
    { type: "revokeKey", id: idOf(1) },
  ]);
});

test("a key that wasn't made here shows beside every page until the owner says so", async ({
  page,
}) => {
  const desk = await open(page, ({ shed }) =>
    joined({
      ...{ projects: [shed], fresh: [laptop], freshAgents: [idOf(1), idOf(2)] },
      agents: [
        key(1, "Night shift", { projects: [shed], by: laptop }),
        key(2, "Ghost", { projects: [shed], by: laptop, ended: Date.now(), endedBy: laptop }),
      ],
    }),
  );
  await expect(line(page)).toContainText("“Laptop” has joined your server.");
  await expect(line(page)).toContainText(
    "“Night shift” has a new key for agents in the cloud. If that wasn't you, revoke it under Agent access.",
  );
  await expect(line(page)).toContainText("“Ghost” had a key for agents in the cloud");
  await line(page).getByRole("button", { name: "Open Agent access" }).click();
  await part(page).getByRole("button", { name: "It was me: Night shift" }).click();
  await expect(line(page)).not.toContainText("Night shift");
  await expect(line(page)).toContainText("Ghost");
  // The one that is over is new too, so its list is open.
  await expect(part(page).getByRole("listitem").filter({ hasText: "Ghost" })).toBeVisible();
  await line(page).getByRole("button", { name: "It was me", exact: true }).click();
  await expect(line(page)).toBeEmpty();
  expect(desk.sent).toEqual([
    { type: "seen", keys: [], agents: [idOf(1)] },
    { type: "seen", keys: [laptop], agents: [idOf(2)] },
  ]);
});

test("what doesn't work is said, and what was typed stays", async ({ page }) => {
  let next: Partial<ServerState> = { stop: "offline" };
  const desk = await open(page, ({ shed }) => joined({ projects: [shed] }), {
    makeKey: () => ({ ...desk.state, ...next }),
  });
  await toKeys(page);
  await expect(part(page)).toContainText("the only one that's on the server");
  await part(page).getByLabel("Agent name").fill("Night shift");
  const make = part(page).getByRole("button", { name: "Make key…" });
  const alert = part(page).getByRole("alert").first();
  await make.click();
  await expect(alert).toContainText("Hub couldn't reach the server.");
  await expect(part(page).getByLabel("Agent name")).toHaveValue("Night shift");
  await expect(make).toBeFocused();
  next = { stop: "keyOften" };
  await make.click();
  await expect(alert).toContainText("Twenty keys were made within a day");
});

test("a project that isn't on the server gets no key, and that is said", async ({ page }) => {
  await open(page, () => joined());
  await toKeys(page);
  await expect(part(page)).toContainText("None of your projects is on the server yet");
  await expect(part(page).getByRole("button", { name: "Make key…" })).toHaveCount(0);
});

test("it fits a small window", async ({ page }) => {
  const long = "Anagentwithanamethatgoesonforawhilewithoutanyspace";
  await open(page, ({ shed }) =>
    joined({ projects: [shed], agents: [key(1, long, { projects: [shed] })] }),
  );
  await toKeys(page);
  await page.setViewportSize({ width: 400, height: 640 });
  await part(page).getByText(`Set up ${long}`).click();
  for (const app of await part(page).locator(".cloud-setup").getByRole("radio").all()) {
    await app.check();
    const out = await part(page).evaluate((of) => {
      const { right } = of.getBoundingClientRect();
      return [...of.querySelectorAll("*")]
        .filter((one) => one.getClientRects().length && !one.closest(".sr-only, [popover]"))
        .filter((one) => one.getBoundingClientRect().right > right + 1).length;
    });
    expect(out).toBe(0);
  }
});
