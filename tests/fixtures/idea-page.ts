import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { runnerImport } from "vite";
import type { IdeaDesk } from "./idea-desk";
import { goTo, issuesView, ready, view } from "./nav";
import type { RulesDesk } from "./rules-desk";

/** When every desk below was last written to. */
export const at = new Date(2026, 11, 23, 12);

/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
export async function desk() {
  const { module } = await runnerImport<typeof import("./idea-desk")>(
    fileURLToPath(new URL("./idea-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.IdeaDesk(at);
}
/** The same with the owner's rules for agents (B156). */
export async function rulesDesk() {
  const { module } = await runnerImport<typeof import("./rules-desk")>(
    fileURLToPath(new URL("./rules-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.RulesDesk(at);
}
/** The app on a stubbed desktop that answers by the store's rules, journal of ideas included. */
export async function open(page: Page, d: IdeaDesk, size = { width: 1280, height: 900 }) {
  await page.clock.install({ time: at });
  await page.exposeFunction("hubProjects", () => d.projects());
  await page.exposeFunction("hubWork", async (cmd: unknown) => {
    const result = d.work(cmd);
    await d.slow;
    return result;
  });
  await page.exposeFunction("hubSave", async (cmd: unknown) => {
    const result = d.save(cmd);
    await d.slow;
    return result;
  });
  await page.exposeFunction("hubGrants", () => d.grants());
  await page.exposeFunction("hubSettings", (input?: unknown) => d.settings(input ?? undefined));
  await page.exposeFunction("hubEntries", () => d.entries);
  await page.exposeFunction("hubPlan", (cmd: Parameters<IdeaDesk["journal"]>[0]) => d.journal(cmd));
  const rules = "rules" in d ? (d as RulesDesk) : undefined;
  await page.exposeFunction("hubRules", (input: unknown) => rules?.rules(input));
  await page.exposeFunction("hubRulesAt", () => rules?.ruleEntries.length);
  await page.addInitScript((rules) => {
    const hub = window as unknown as Record<string, (input?: unknown) => Promise<unknown>>;
    let changes = 0;
    const workflow = { stayOpen: false, returns: {} as Record<string, number> };
    type Change = { stayOpen?: boolean; projectId?: string; returns?: number | null };
    const set = ({ stayOpen, projectId, returns }: Change = {}) => {
      if (stayOpen !== undefined) workflow.stayOpen = stayOpen;
      if (!projectId) return;
      delete workflow.returns[projectId];
      if (returns) workflow.returns[projectId] = returns;
    };
    Object.assign(window, {
      changed: () => {
        changes++;
      },
      portfolio: {
        /** The last that main heard: what would be lost, and whether to close the window. */
        holding: async (...said: unknown[]) => {
          Object.assign(window, { held: said });
        },
        list: async () => ({ version: 2, projects: await hub.hubProjects?.() }),
        work: (cmd: unknown) => hub.hubWork?.(cmd),
        save: (cmd: unknown) => hub.hubSave?.(cmd),
        planning: () => hub.hubEntries?.(),
        plan: (cmd: unknown) => hub.hubPlan?.(cmd),
        preferences: (input?: unknown) => hub.hubSettings?.(input),
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: async (cmd: { change?: Change }) => {
          set(cmd.change);
          const run = {
            script: "/Applications/Project Hub.app/Contents/Resources/client.cjs",
            runtime: "/Applications/Project Hub.app/Contents/MacOS/Project Hub",
          };
          return {
            ...{ grants: await hub.hubGrants?.(), events: [], changes },
            ...(rules
              ? { rules: await hub.hubRulesAt?.(), ...structuredClone({ workflow }), ...run }
              : {}),
          };
        },
        ...(rules ? { rules: (input: unknown) => hub.hubRules?.(input) } : {}),
      },
    });
  }, !!rules);
  await page.setViewportSize(size);
  await page.goto("/");
  await ready(page);
}
/** The epics, of what is chosen at the top. */
export async function openPicture(page: Page) {
  await goTo(page, "Issues");
  await issuesView(page, "Epics");
}
/** The page hears that agents have written, which it asks for every few seconds. */
export async function hears(page: Page) {
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(4_000);
}

/** The pointer leaves the page's own part, so that everything goes where it belongs. */
export async function leave(page: Page) {
  await page.mouse.move(4, 4);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}
/** How far the page goes past the window at its side. */
export const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** Where everything on the page stands, and what it says. */
/** Where each row and card and each heading stands and how high it is, whatever it says. */
export const placed = (page: Page) =>
  view(page)
    .locator("[data-keeps],h1,h2")
    .evaluateAll((all) =>
      all.map((one) => {
        const { x, y, height } = one.getBoundingClientRect();
        return [one.tagName, ...[x, y, height].map(Math.round)].join(" ");
      }),
    );
