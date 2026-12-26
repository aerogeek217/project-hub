import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { runnerImport } from "vite";

const load = async <T>(file: string) =>
  (await runnerImport<T>(fileURLToPath(new URL(file, import.meta.url)))).module;
type Hub = Awaited<ReturnType<typeof import("./discussions")["hub"]>>;

/** Hub's window on a synthetic catalog with the real rules, which agents and the test write to. */
export async function openHub(
  page: Page,
  { size = { width: 1280, height: 900 }, before, also = {} }: Opening = {},
) {
  const hub = await (await load<typeof import("./discussions")>("./discussions.ts")).hub();
  const { defaults } = await load<typeof import("../../packages/contracts/preferences")>(
    "../../packages/contracts/preferences.ts",
  );
  const { changedEvent } = await load<typeof import("../../packages/contracts")>(
    "../../packages/contracts/index.ts",
  );
  const { newOnly } = await load<typeof import("../../packages/core/since")>(
    "../../packages/core/since.ts",
  );
  // Two agents never write in the same millisecond, but here a quick computer does it, and then
  // nothing says which of them came first.
  const { agent } = hub;
  hub.agent = (...call) => {
    const reply = agent(...call);
    for (const at = Date.now(); Date.now() === at; ) {}
    return reply;
  };
  before?.(hub);
  hub.onSaved(() => {
    // The page can be gone by then.
    page.evaluate((name) => dispatchEvent(new Event(name)), changedEvent).catch(() => {});
  });
  const calls = {
    hubList: (had?: unknown) => hub.list(had),
    hubDiscuss: async (input: unknown) => {
      const { type, projectId } = input as { type: string; projectId: string };
      await hub.held[type];
      if (type === "read") hub.reads.push(projectId);
      if (hub.down) throw Error("Down");
      const result = hub.discuss(input);
      if (hub.lose && type === "write") {
        hub.lose = false;
        throw Error("Lost");
      }
      return result;
    },
    hubWaiting: (sure?: string) => hub.waiting(sure),
    // As the desktop answers, with only what the page doesn't have (B160).
    hubWork: (input: unknown) => newOnly(hub.work(input), input),
    hubNotes: (input: unknown) => {
      const { projectId, revisions } = input as { projectId: string; revisions: number[] };
      return [...hub.store.notes(projectId, revisions)];
    },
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
  for (const [name, run] of Object.entries(also))
    await page.exposeFunction(`also_${name}`, (input: unknown) => run(input));
  const given = { prefs: defaults(), names: Object.keys(also) };
  await page.addInitScript(({ prefs, names }) => {
    const hub = window as unknown as Record<string, (input?: unknown) => Promise<unknown>>;
    Object.assign(window, {
      portfolio: {
        list: (had: unknown) => hub.hubList?.(had),
        planning: async () => [],
        preferences: async () => prefs,
        checkLocations: async () => ({}),
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: () => hub.hubAccess?.(),
        discuss: (input: unknown) => hub.hubDiscuss?.(input),
        discussionsWaiting: (sure?: string) => hub.hubWaiting?.(sure),
        work: (input: unknown) => hub.hubWork?.(input),
        notes: (input: unknown) => hub.hubNotes?.(input),
        ...Object.fromEntries(
          names.map((name) => [name, (input: unknown) => hub[`also_${name}`]?.(input)]),
        ),
      },
    });
  }, given);
  await page.setViewportSize(size);
  await page.goto("/");
  return hub;
}
type Opening = {
  size?: { width: number; height: number };
  before?: (hub: Hub) => void;
  /** Parts of the desktop that aren't in the catalog, by the name the window calls them by. */
  also?: Record<string, (input: unknown) => unknown>;
};
