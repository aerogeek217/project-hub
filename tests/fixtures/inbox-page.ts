import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { runnerImport } from "vite";
import { waits } from "./inbox";
import type { InboxHub } from "./inbox-hub";

export type Opening = {
  every?: boolean;
  questions?: number;
  /** One issue of each kind on the first project (B181). Goes with `every: false`. */
  kinds?: boolean;
  size?: { width: number; height: number };
  /** What else there is, made before the page opens. */
  before?: (hub: InboxHub) => void;
  /** Answers one of the desktop's calls in its place, or gives undefined to let it. */
  instead?: (name: string, cmd: { type?: string }) => unknown;
};
/** The Inbox on made-up projects, with a desktop that answers by the rules every write follows. */
export async function openInbox(
  page: Page,
  { size = { width: 1280, height: 900 }, before, instead, ...what }: Opening = {},
) {
  const { module } = await runnerImport<typeof import("./inbox-hub")>(
    fileURLToPath(new URL("./inbox-hub.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  const { defaults } = await import("../../packages/contracts/preferences");
  const hub: InboxHub = module.inboxHub(what);
  before?.(hub);
  for (const [name, answer] of Object.entries(hub.desktop) as [string, (cmd: never) => unknown][])
    await page.exposeFunction(
      `desk_${name}`,
      async (cmd: never) => (await instead?.(name, cmd)) ?? answer(cmd),
    );
  await page.addInitScript(
    ({ names, prefs }) => {
      const desk = window as unknown as Record<string, (cmd?: unknown) => Promise<unknown>>;
      const session = {
        id: "claude-code:1",
        source: "claude-code",
        name: "Sweep agent",
        cwd: "/work/synth",
        surface: "vscode",
        status: "needs-you",
        waitingReason: "permission",
        waitingText: "Run: npm test",
        startedAt: Date.now() - 3_600_000,
        statusSince: Date.now() - 60_000,
        stale: false,
      };
      const source = {
        id: "claude-code",
        label: "Claude Code",
        state: "ok",
        reportsWaits: true,
        capabilities: Object.fromEntries(
          ["status", "needsYou", "quietFor"].map((one) => [one, { level: "yes" }]),
        ),
      };
      Object.assign(window, {
        portfolio: {
          ...Object.fromEntries(
            names.map((name) => [name, (cmd: unknown) => desk[`desk_${name}`]?.(cmd)]),
          ),
          // A picture's bytes come as a list, since only plain values reach the page from here.
          images: async (cmd: unknown) => {
            const read = (await desk.desk_images?.(cmd)) as { picture?: { bytes: number[] } };
            const bytes = Uint8Array.from(read?.picture?.bytes ?? []);
            return read?.picture ? { ...read, picture: { ...read.picture, bytes } } : read;
          },
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
          discover: async () => ({ kind: "watches", roots: [] }),
          harness: async () => ({
            enabled: true,
            port: 4100,
            platform: "linux",
            state: "ok",
            version: "0.2.32",
            checkedAt: Date.now(),
            generatedAt: Date.now(),
            sources: [source],
            sessions: (window as unknown as { quiet?: boolean }).quiet ? [] : [session],
            links: {},
            local: { enabled: false, decided: false, folders: { claude: "/c", codex: "/x" } },
          }),
        },
      });
    },
    { names: Object.keys(hub.desktop), prefs: defaults() },
  );
  if (what.every === false) await page.addInitScript(() => Object.assign(window, { quiet: true }));
  await page.setViewportSize(size);
  await page.goto("/");
  await expect(waits(page)).toBeVisible();
  return hub;
}
