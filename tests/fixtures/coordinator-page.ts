import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { runnerImport } from "vite";
import type { CoordinatorDesk } from "./coordinator-desk";

/* Hub's window on the desk of the one agent that finishes what others did (B138). */

export const shopTime = new Date(2026, 11, 22, 12);
export async function coordinatorDesk() {
  const { module } = await runnerImport<typeof import("./coordinator-desk")>(
    fileURLToPath(new URL("./coordinator-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.CoordinatorDesk(shopTime);
}
export async function openShop(
  page: Page,
  d: CoordinatorDesk,
  size = { width: 1280, height: 740 },
) {
  await page.clock.install({ time: shopTime });
  await page.exposeFunction("hubProjects", () => d.projects());
  await page.exposeFunction("hubWork", (cmd: unknown) => d.work(cmd));
  await page.exposeFunction("hubGrants", () => d.grants());
  await page.exposeFunction("hubSettings", (input?: unknown) => d.settings(input ?? undefined));
  await page.addInitScript(() => {
    const hub = window as unknown as Record<string, (input?: unknown) => Promise<unknown>>;
    let changes = 0;
    Object.assign(window, {
      changed: () => {
        changes++;
      },
      portfolio: {
        list: async () => ({ version: 2, projects: await hub.hubProjects?.() }),
        work: (cmd: unknown) => hub.hubWork?.(cmd),
        planning: async () => [],
        preferences: (input?: unknown) => hub.hubSettings?.(input),
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: async () => ({ grants: await hub.hubGrants?.(), events: [], changes }),
        images: async () => ({ type: "read", problem: "gone" }),
      },
    });
  });
  await page.setViewportSize(size);
  await page.goto("/");
}
/** Something else writes while the page is open, and the page sees it at its next look. */
export async function meanwhile(page: Page, write: () => void) {
  write();
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(5000);
}
