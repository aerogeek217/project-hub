import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { runnerImport } from "vite";

const load = async <T>(file: string) =>
  (await runnerImport<T>(fileURLToPath(new URL(file, import.meta.url)))).module;
type Hub = Awaited<ReturnType<typeof import("./discussions")["hub"]>>;

/** Hub's window on a synthetic catalog with the real rules, which agents and the test write to. */
export async function openHub(
  page: Page,
  { size = { width: 1280, height: 900 }, before }: Opening = {},
) {
  const hub = await (await load<typeof import("./discussions")>("./discussions.ts")).hub();
  const { defaults } = await load<typeof import("../../packages/contracts/preferences")>(
    "../../packages/contracts/preferences.ts",
  );
  const { changedEvent } = await load<typeof import("../../packages/contracts")>(
    "../../packages/contracts/index.ts",
  );
  before?.(hub);
  hub.onSaved(() => {
    // The page can be gone by then.
    page.evaluate((name) => dispatchEvent(new Event(name)), changedEvent).catch(() => {});
  });
  const calls = {
    hubList: (had?: unknown) => hub.list(had),
    hubDiscuss: async (input: unknown) => {
      const { type, projectId } = input as { type: string; projectId: string };
      const ms = hub.slow[type];
      if (ms) await new Promise((done) => setTimeout(done, ms));
      if (type === "read") hub.reads.push(projectId);
      if (hub.down) throw Error("Down");
      const result = hub.discuss(input);
      if (hub.lose && type === "write") {
        hub.lose = false;
        throw Error("Lost");
      }
      return result;
    },
    hubWaiting: () => hub.waiting(),
    hubWork: (input: unknown) => hub.work(input),
    hubAccess: () => ({
      grants: hub.grants.map(({ name, projectId, silent }) => ({
        ...{ id: name, name, started: 0, ...(silent ? {} : { heard: [] }) },
        ...(projectId ? { scope: { projectId, write: true, expires: Date.now() + 600_000 } } : {}),
      })),
      crew: hub.told,
      events: [],
      ...hub.changes(),
      saved: hub.saved(),
    }),
  };
  for (const [name, run] of Object.entries(calls)) await page.exposeFunction(name, run);
  await page.addInitScript((prefs) => {
    const hub = window as unknown as Record<string, (input?: unknown) => Promise<unknown>>;
    Object.assign(window, {
      portfolio: {
        list: (had: unknown) => hub.hubList?.(had),
        planning: async () => [],
        preferences: async () => prefs,
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: () => hub.hubAccess?.(),
        discuss: (input: unknown) => hub.hubDiscuss?.(input),
        discussionsWaiting: () => hub.hubWaiting?.(),
        work: (input: unknown) => hub.hubWork?.(input),
      },
    });
  }, defaults());
  await page.setViewportSize(size);
  await page.goto("/");
  return hub;
}
type Opening = { size?: { width: number; height: number }; before?: (hub: Hub) => void };
