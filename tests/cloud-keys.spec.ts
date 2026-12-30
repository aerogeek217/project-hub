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
  ...{ secure: true },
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
const after = (
  at: Joined,
  { keys, agents = [], changes = [] }: Extract<ServerRequest, { type: "seen" }>,
) => ({
  ...at,
  ...(at.changes && {
    changes: at.changes.map((one) => {
      const seen = changes.find(({ id }) => id === one.id)?.at;
      return seen === undefined ? one : { ...one, seen };
    }),
  }),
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
  // A copied key can stay on the computer, and nobody would think of that by themselves (B212).
  await expect(made).toContainText("If your computer keeps a clipboard history, as Windows can,");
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
    ...["Codex (cloud environment)", "Codex (computer without Hub)"],
    ...["Antigravity", "Another app"],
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
  await expect(row).toContainText("An agent needs either Hub on its computer or a key, not both");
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

test("a key that only works in Claude's connectors has the steps for those alone", async ({
  page,
}) => {
  await open(page, ({ shed }) =>
    joined({
      projects: [shed],
      agents: [
        key(1, "Claude", { projects: [shed], addresses: ["160.79.104.0/21"] }),
        key(2, "Codex", { projects: [shed] }),
      ],
    }),
  );
  await toKeys(page);
  const claude = part(page).getByRole("listitem").filter({ hasText: "Set up Claude" }).first();
  await claude.getByText("Set up Claude").click();
  await expect(claude).toContainText("This key only works in a connector on claude.ai.");
  await expect(claude.getByRole("radio")).toHaveCount(0);
  await expect(claude.locator("dl")).toContainText("then Add custom connector");
  const codex = part(page).getByRole("listitem").filter({ hasText: "Set up Codex" }).first();
  await codex.getByText("Set up Codex").click();
  await expect(codex.getByRole("radio")).toHaveCount(7);
  await codex.getByRole("radio", { name: "Codex (cloud environment)" }).check();
  await expect(codex.locator("dl")).toContainText(
    "That doesn't run the script, so ask Codex to run it",
  );
  await expect(codex).not.toContainText("This key only works in");
});

test("a key that was just made with that limit has only those steps too", async ({ page }) => {
  const desk = await open(page, ({ shed }) => joined({ projects: [shed] }), {
    makeKey: ({ name, level, projects }: AgentKey) => ({
      ...joined({
        ...at(desk.state),
        agents: [key(1, name, { level, projects, addresses: ["160.79.104.0/21"] })],
      }),
      made: { id: idOf(1), key: secret },
    }),
  });
  await toKeys(page);
  await part(page).getByLabel("Agent name").fill("Claude");
  await part(page)
    .getByRole("checkbox", { name: /^Only from Claude's connectors/ })
    .check();
  await part(page).getByRole("button", { name: "Make key…" }).click();
  const made = page.getByRole("region", { name: "The key for Claude" });
  await expect(made).toContainText("This key only works in a connector on claude.ai.");
  await expect(made.getByRole("radio")).toHaveCount(0);
  await expect(made.locator("dl")).toContainText("then Add custom connector");
  expect(desk.sent).toContainEqual(expect.objectContaining({ type: "makeKey", connector: true }));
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
  await expect(row).toContainText("“Cabin” and one project that isn't on this computer.");
  await expect(row).toContainText("on this computer. Last used at");
  await expect(part(page).getByText("Revoked or expired (1)")).toBeVisible();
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
  await part(page).getByText("Revoked or expired (2)").click();
  const over = part(page).getByRole("listitem");
  await expect(over.first()).toContainText("on this computer. Made on");
  await expect(over.nth(1)).toContainText("on “Laptop”. Never used.");
  expect(desk.sent).toEqual([
    { type: "revokeKey", id: idOf(1) },
    { type: "revokeKey", id: idOf(1) },
  ]);
});

test("the projects of a key are changed in its row, and the key stays (PH-181)", async ({
  page,
}) => {
  let yes = false;
  const desk = await open(
    page,
    ({ shed, cabin }) =>
      joined({
        ...{ projects: [shed, cabin, "elsewhere"], changes: [] },
        agents: [
          key(1, "Night shift", { projects: [shed, "elsewhere"] }),
          key(2, "Reader", { level: "read", projects: [cabin] }),
        ],
      }),
    {
      changeKeys: ({ keys, add, remove }: Extract<ServerRequest, { type: "changeKeys" }>) => {
        if (!yes) return desk.state;
        const agents = at(desk.state).agents.map((one) =>
          keys.includes(one.id)
            ? { ...one, projects: [...one.projects.filter((id) => !remove.includes(id)), ...add] }
            : one,
        );
        const by = { at: Date.now(), by: mine };
        const changes = [...add, ...remove].map((project) => ({
          ...{ id: idOf(1), project, seen: by.at },
          ...(add.includes(project) ? { added: by } : { removed: by }),
        }));
        return joined({ ...at(desk.state), agents, changes });
      },
    },
  );
  await toKeys(page);
  const row = part(page).getByRole("listitem").first();
  const opens = row.getByRole("button", { name: "Change the projects of Night shift…" });
  await opens.click();
  await expect(opens).toHaveAttribute("aria-expanded", "true");
  const form = row.locator("form");
  const [shed, cabin] = [
    form.getByRole("checkbox", { name: "Radio" }),
    form.getByRole("checkbox", { name: "Cabin" }),
  ];
  await expect(shed).toBeChecked();
  await expect(cabin).not.toBeChecked();
  await expect(form).toContainText("It also has access to a project that isn't on this computer.");
  const save = form.getByRole("button", { name: "Save…" });
  await expect(save).toBeDisabled();
  await cabin.check();
  await shed.uncheck();
  await page.screenshot({ path: "test-results/cloud-keys-projects.png" });
  // A no in Hub's own question leaves what was chosen.
  await save.click();
  await expect(save).toBeFocused();
  await expect(cabin).toBeChecked();
  await expect(shed).not.toBeChecked();
  yes = true;
  await save.click();
  await expect(form).toHaveCount(0);
  await expect(opens).toBeFocused();
  await expect(part(page).getByRole("status").first()).toHaveText(
    "The projects of Night shift are changed.",
  );
  await expect(row).toContainText("Work, in “Cabin” and one project that isn't on this computer.");
  await expect(row).toContainText(/Its projects last changed on .+ on this computer\./);
  const cmd = { type: "changeKeys", keys: [idOf(1)], add: [desk.cabin], remove: [desk.shed] };
  expect(desk.sent).toEqual([cmd, cmd]);
  // It needs one, and the page says how to stop it instead.
  const other = part(page).getByRole("listitem").nth(1);
  await other.getByRole("button", { name: "Change the projects of Reader…" }).click();
  await other.getByRole("checkbox", { name: "Cabin" }).uncheck();
  await expect(other.getByRole("alert")).toHaveText(
    "A key needs at least one project. If nobody should use it any more, revoke it.",
  );
  await expect(other.getByRole("button", { name: "Save…" })).toBeDisabled();
  await page.setViewportSize({ width: 360, height: 740 });
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
  expect(await wide()).toBe(360);
  await page.setViewportSize({ width: 1280, height: 900 });
  await other.getByRole("button", { name: "Cancel" }).click();
  await expect(other.locator("form")).toHaveCount(0);
  await expect(other.getByRole("button", { name: "Change the projects of Reader…" })).toBeFocused();
  expect(desk.sent).toHaveLength(2);
});

test("a server from before that says what it needs, before anything is chosen (PH-181)", async ({
  page,
}) => {
  const desk = await open(page, ({ shed, cabin }) =>
    joined({ projects: [shed, cabin], agents: [key(1, "Night shift", { projects: [shed] })] }),
  );
  await toKeys(page);
  const row = part(page).getByRole("listitem").first();
  await row.getByRole("button", { name: "Change the projects of Night shift…" }).click();
  await expect(row.getByRole("alert")).toContainText("needs a newer version of Hub before");
  await expect(row.locator("form")).toHaveCount(0);
  expect(desk.sent).toEqual([]);
});

test("a key that another computer gave a project shows on every page (PH-181)", async ({
  page,
}) => {
  const by = { at: start + day, by: laptop };
  const desk = await open(page, ({ shed, cabin }) =>
    joined({
      projects: [shed, cabin],
      agents: [
        key(1, "Night shift", { projects: [shed, cabin] }),
        key(2, "Ghost", { projects: [shed], ended: Date.now(), endedBy: laptop }),
      ],
      changes: [
        { id: idOf(1), project: cabin, added: by },
        { id: idOf(2), project: cabin, added: by, removed: { ...by, at: by.at + 1 } },
      ],
    }),
  );
  await expect(line(page)).toContainText(
    "The projects of “Night shift” and “Ghost” were changed. If that wasn't you, look under Agent access at which computer did it, and remove that computer.",
  );
  await line(page).getByRole("button", { name: "Open Agent access" }).click();
  const row = part(page).getByRole("listitem").filter({ hasText: "Night shift" });
  await expect(row).toContainText("Changed");
  await expect(row).toContainText(/It got access to “Cabin” on .+ on “Laptop”\./);
  // The one that is over is among them, so its list is open.
  const over = part(page).getByRole("listitem").filter({ hasText: "Ghost" });
  await expect(over).toContainText(
    /“Cabin” on .+ on “Laptop”, and lost it again on .+ on “Laptop”/,
  );
  await page.screenshot({ path: "test-results/cloud-keys-changed.png" });
  await row.getByRole("button", { name: "It was me: Night shift" }).click();
  await expect(line(page)).toContainText("“Ghost” had access to “Cabin” for a while.");
  await expect(row).not.toContainText("It got access");
  await line(page).getByRole("button", { name: "It was me", exact: true }).click();
  await expect(line(page)).toBeEmpty();
  expect(desk.sent).toEqual([
    ...[1, 2].map((n) => ({
      ...{ type: "seen", keys: [], agents: [idOf(n)] },
      changes: [{ id: idOf(n), at: n === 1 ? by.at : by.at + 1 }],
    })),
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
  await expect(part(page)).toContainText("the only project on the server");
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
  await expect(part(page)).toContainText("None of your projects are on the server yet");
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
