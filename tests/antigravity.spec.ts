import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import { agent, at, openAgent, openAgents, pane, title } from "./fixtures/agents";
import { agentsPage, goTo, openSettings, view } from "./fixtures/nav";

/*
 * Antigravity beside Claude Code and Codex (B147, H29, H32, ADR 0073), on the desk that Hub has for
 * sessions, with a made-up folder and what the hooks would tell. No Antigravity takes part.
 */
const sizes = [
  { width: 1280, height: 860 },
  { width: 390, height: 844 },
];
const app = "/Applications/Project Hub.app/Contents";
const minute = 60_000;
const profiles: string[] = [];
const sources: { windowOpen(open: boolean): void }[] = [];
test.afterEach(() => {
  for (const source of sources.splice(0)) source.windowOpen(false);
  for (const profile of profiles.splice(0)) rmSync(profile, { recursive: true, force: true });
});

async function load<T>(path: string) {
  const file = join(import.meta.dirname, "..", path);
  return (await runnerImport<T>(file, { configFile: false, logLevel: "error" })).module;
}
/** The desk itself, on a folder of its own. */
async function desk() {
  const { harnessSource } =
    await load<typeof import("../apps/desktop/harness")>("apps/desktop/harness.ts");
  const { noteEvent } = await load<typeof import("../packages/platform/antigravity")>(
    "packages/platform/antigravity.ts",
  );
  const profile = mkdtempSync(join(tmpdir(), "hub-antigravity-page-"));
  profiles.push(profile);
  const source = harnessSource({
    ...{ profile, platform: "linux", valid: () => true, now: () => at.getTime() },
    local: {
      apps: [
        { id: "claude-code", folder: "/home/owner/.claude" },
        { id: "codex", folder: "/home/owner/.codex" },
      ],
      read: async () => ({ sources: [], sessions: [] }),
    },
    antigravity: { runtime: `${app}/MacOS/Project Hub`, script: `${app}/Resources/hook.cjs` },
  });
  // As Hub does while its window shows, so that the page hears of new sessions by itself.
  source.windowOpen(true);
  sources.push(source);
  /** What Antigravity would call the hook with, `ago` minutes before now. */
  const tell = (hookEventName: string, folder: string, ago: number) =>
    noteEvent(
      JSON.stringify({
        ...{ hookEventName, conversationId: `conversation-of-${folder}`, modelName: "a-model" },
        ...{ cwd: `/work/${folder}`, workspacePaths: [`/work/${folder}`], lastUserInput: "SECRET" },
      }),
      join(profile, "antigravity"),
      at.getTime() - ago * minute,
    );
  return { source, tell };
}
const wide = (page: Page) =>
  page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll(".ip-scroll,.ip-rows,.page")]
      .filter((e) => e.scrollWidth > e.clientWidth + 1)
      .map((e) => e.className || "page"),
  );
const shot = (page: Page, name: string) =>
  page.screenshot({
    path: `test-results/antigravity-${name}-${page.viewportSize()?.width}.png`,
    fullPage: true,
  });

for (const size of sizes) {
  test(`its sessions are turned on, seen and forgotten again at ${size.width} (B147, H29)`, async ({
    page,
  }) => {
    // It waits for Hub's own look every five seconds, which takes a busy computer past the usual limit.
    test.slow();
    const { source, tell } = await desk();
    await openAgents(page, {
      size,
      before: ({ desktop }) => {
        Object.assign(desktop, { harness: (cmd: unknown) => source.request(cmd) });
      },
    });
    await agentsPage(page, "Agent sessions");
    await expect(view(page)).toContainText("You choose the apps to see here in Settings");
    await shot(page, "off");
    await view(page).getByRole("button", { name: "Open Settings" }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    const part = settings
      .getByRole("group", { name: "Show sessions from" })
      .getByRole("group", { name: "Antigravity" });
    const box = part.getByRole("checkbox", { name: "Antigravity" });
    await expect(box).not.toBeChecked();
    await expect(part.locator("pre")).toHaveCount(0);
    await box.focus();
    await page.keyboard.press("Space");
    await expect(box).toBeChecked();
    await expect(part.getByRole("status")).toHaveText(
      "Now add the lines below to Antigravity's settings.",
    );
    await expect(part).toContainText("Hub has heard nothing from Antigravity in the last day.");
    await expect(part).toContainText("~/.gemini/config/hooks.json");
    await expect(part).toContainText("These steps follow Google's documentation.");
    await expect(part).not.toContainText("Nobody has tried");
    await expect(part).toContainText(
      "Hub can't see a session's title there, or when it waits for you.",
    );
    const lines = part.getByRole("figure", { name: "Lines for Antigravity's settings" });
    await expect(lines).toContainText('"PreInvocation"');
    await part.getByRole("button", { name: "Copy setup" }).click();
    await expect(part.getByRole("status")).toHaveText(
      "The setup is copied. There's nothing secret in it.",
    );
    expect(await wide(page)).toEqual([]);
    await part.scrollIntoViewIfNeeded();
    await shot(page, "sources");

    await tell("SessionStart", "tide-table", 40);
    await tell("PreInvocation", "tide-table", 30);
    await tell("Stop", "tide-table", 25);
    await tell("SessionStart", "star-map", 20);
    await tell("PreInvocation", "star-map", 14);
    await expect(part).toContainText("Antigravity tells Hub about its sessions.", {
      timeout: 15_000,
    });
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
    await view(page).getByText("What each program reports", { exact: true }).click();
    const seen = view(page).getByRole("table", { name: "What each program reports" });
    await expect(seen.getByRole("row", { name: /^Antigravity/ })).toContainText(
      "Antigravity doesn't tell Hub when it waits for you",
    );
    expect(await wide(page)).toEqual([]);

    // Its sessions, by folder, with the model and without a guess at what they wait for.
    const quiet = view(page).getByRole("region", { name: "Inactive for 10+ minutes" });
    await expect(quiet).toContainText("star-map");
    await expect(quiet).toContainText("Working, no activity for 14 min");
    const table = view(page).getByRole("table", { name: "All sessions" });
    await expect(table.getByRole("row", { name: /tide-table/ })).toContainText(
      "Idle, no activity for 25 min",
    );
    await expect(view(page)).not.toContainText("SECRET");
    await table.getByRole("button", { name: "star-map" }).click();
    const details = view(page).getByRole("complementary", { name: "Session details" });
    await expect(details).toContainText("ProgramAntigravityModela-model");
    await expect(details).toContainText("Folder/work/star-map");
    expect(await wide(page)).toEqual([]);
    await shot(page, "sessions");
    await details.getByRole("combobox", { name: "Link star-map" }).selectOption("Macro Pad");
    await expect(details).toContainText("Yes, because you linked it");

    // On Agents the one that works has a row. No agent's calls named that conversation.
    await goTo(page, "Agents");
    await expect(agent(page, "star-map")).toContainText("a-model session in Antigravity");
    await expect(agent(page, "tide-table")).toHaveCount(0);
    if (size.width > 900) await openAgent(page, "star-map");
    else await agent(page, "star-map").click();
    await expect(title(page)).toHaveText("star-map");
    await expect(pane(page)).toContainText(
      "Antigravity doesn't let Hub know when it's waiting for you.",
    );
    await expect(pane(page).locator(".agents-facts")).toContainText("Modela-model");
    expect(await wide(page)).toEqual([]);
    await shot(page, "agent");

    await openSettings(page, "Agents");
    await shot(page, "heard");
    // The tick follows what Hub did, not the click.
    await box.click();
    await expect(box).not.toBeChecked();
    await expect(part.getByRole("status")).toHaveText(
      "Hub has deleted what it knew about sessions in Antigravity and won't show new ones.",
    );
    await expect(part.locator("pre")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await goTo(page, "Agents");
    await expect(agent(page, "star-map")).toHaveCount(0);
  });

  test(`its agents get a setup of their own at ${size.width} (B147, H32, A04)`, async ({
    page,
  }) => {
    const calls: unknown[] = [];
    await openAgents(page, {
      size,
      before: (hub) => {
        const { access } = hub.desktop;
        const grant = {
          ...{ id: "11111111-2222-4333-8444-555555555555", name: "Gravity", started: 0 },
          grantFile: "/Users/owner/Library/Application Support/Project Hub/agents/gravity.grant",
        };
        Object.assign(hub.desktop, {
          access: (cmd: { type: string }) => {
            if (cmd.type !== "status") calls.push(cmd);
            const script = `${app}/Resources/client.cjs`;
            const status = access({ type: "status" });
            return { ...status, grants: [grant], script, runtime: `${app}/MacOS/Project Hub` };
          },
        });
      },
    });
    await agentsPage(page, "Agent access");
    const d = view(page);
    await d.getByText("Set up Gravity").click();
    await d.getByRole("radio", { name: "Antigravity" }).check();
    const setup = d.getByRole("figure", { name: "Setup for Antigravity" });
    await expect(setup).toContainText('"mcpServers"');
    await expect(setup).toContainText("gravity.grant");
    await expect(d).toContainText("Open ~/.gemini/config/mcp_config.json in a text editor.");
    await expect(d).toContainText(
      "Restart Antigravity. When it asks whether it can use Hub's tools, allow it.",
    );
    await expect(d).toContainText("These steps follow Google's documentation.");
    await expect(d).not.toContainText("Nobody has tried");
    expect(await wide(page)).toEqual([]);
    // On a phone it has the whole width, and "Revoke" is under it.
    const [text, form] = [
      await setup.boundingBox(),
      await d.getByLabel("Agent name").boundingBox(),
    ];
    if (size.width < 600) expect(text?.width ?? 0).toBeGreaterThan((form?.width ?? 0) * 0.9);
    await shot(page, "setup");
    await d.getByRole("button", { name: "Copy setup" }).click();
    await expect(d).toContainText("The setup is copied.");
    await d.getByRole("radio", { name: "One folder" }).check();
    await expect(d.getByRole("radio", { name: "Antigravity" })).toBeChecked();
    await expect(d).toContainText("Open .agents/mcp_config.json in the folder in a text editor.");
    await expect(d).toContainText("Keep that file out of Git");
    await d.getByRole("button", { name: "Copy setup" }).click();
    await expect.poll(() => calls.length).toBe(2);
    // For one run there is nothing to copy for it, so another program is picked.
    await d.getByRole("radio", { name: "One run" }).check();
    await expect(d.getByRole("radio", { name: "Antigravity" })).toHaveCount(0);
    const id = "11111111-2222-4333-8444-555555555555";
    expect(calls).toEqual([
      { type: "setup", id, host: "antigravity" },
      { type: "setup", id, host: "antigravity", reach: "folder" },
    ]);
  });
}
