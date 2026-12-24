import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { runnerImport } from "vite";
import type { AgentsHub } from "./agents-hub";
import { goTo, view } from "./nav";

/* What a test finds on Agents (W24, H27). */

/** The day these agents work, which the page and the desk share. */
export const at = new Date(2026, 11, 22, 12);
type Opening = {
  every?: boolean;
  projects?: boolean;
  size?: { width: number; height: number };
  /** What else there is, made before the page opens. */
  before?: (hub: AgentsHub) => void;
};
/** Hub's window on made-up agents, answered by the rules every write follows. */
export async function openAgents(
  page: Page,
  { size = { width: 1440, height: 900 }, before, ...what }: Opening = {},
) {
  const { module } = await runnerImport<typeof import("./agents-hub")>(
    fileURLToPath(new URL("./agents-hub.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  const hub = module.agentsHub(at, what);
  before?.(hub);
  for (const [name, answer] of Object.entries(hub.desktop) as [string, (cmd: never) => unknown][])
    await page.exposeFunction(`desk_${name}`, answer);
  await page.addInitScript((names) => {
    const desk = window as unknown as Record<string, (cmd?: unknown) => Promise<unknown>>;
    Object.assign(window, {
      portfolio: {
        ...Object.fromEntries(
          names.map((name) => [name, (cmd: unknown) => desk[`desk_${name}`]?.(cmd)]),
        ),
        planning: async () => [],
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
      },
    });
  }, Object.keys(hub.desktop));
  await page.clock.install({ time: at });
  await page.setViewportSize(size);
  await page.goto("/");
  await goTo(page, "Agents");
  await expect(count(page)).toBeVisible();
  return hub;
}
/** How many there are and how many are stuck, as the head of the list says it. */
export const count = (page: Page) => view(page).locator(".ip-title").getByRole("status");
export const order = (page: Page) => view(page).getByRole("combobox", { name: "Order" });
export const agents = (page: Page) => view(page).locator(".ip-list .inbox-row");
export const agent = (page: Page, text: string | RegExp) => agents(page).filter({ hasText: text });
/** The heads of the groups, with how many are in each. */
export const groups = (page: Page) => view(page).locator(".ip-rows h2");
export const pane = (page: Page) => view(page).getByRole("complementary", { name: "Details" });
export const title = (page: Page) => pane(page).locator("h2").first();
/** A part of what is open, by its heading. */
export const part = (page: Page, name: string) =>
  pane(page).getByRole("region", { name, exact: true });
/** What came of something the owner did, under the list. */
export const did = (page: Page) => view(page).locator(".ip-after");
/** What is about all of them, where a narrow page has the list in its place. */
export async function overview(page: Page) {
  await goTo(page, "Agents");
  const row = agents(page).first();
  if (await row.isVisible()) await row.click();
  await expect(title(page)).toHaveText("Overview");
  return pane(page);
}
/** A line of it that opens in its place. */
export const lineOf = (page: Page, name: string) =>
  pane(page).locator(".agents-folds > details", { hasText: name });
/** What agents closed this week and the owner hasn't checked, opened to read it. */
export async function unchecked(page: Page) {
  await overview(page);
  const line = lineOf(page, "Closed without your check");
  if (!(await line.evaluate((d) => (d as HTMLDetailsElement).open)))
    await line.locator("summary").click();
  return line;
}
/** Opens one of them and waits until it shows, beside the list or in its place on a narrow page. */
export async function openAgent(page: Page, name: string) {
  await agent(page, new RegExp(`^${name}\\b`)).click();
  await expect(title(page)).toHaveText(name);
  return pane(page);
}
