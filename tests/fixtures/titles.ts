import type { Page } from "@playwright/test";
import { type Discovery, initialAI } from "../../packages/contracts/discovery";

/**
 * Gives an open page a made-up AI provider for titles (B146), which is never asked for real.
 * It answers with `replies` in turn, when the test says so, and `asked` is all it was sent.
 */
export async function suggestsTitles(page: Page, replies: object[]) {
  const settings = { ...initialAI(), enabled: true, titles: true };
  const asked: Extract<Discovery, { action: "title" }>[] = [];
  let answer = () => {};
  await page.exposeFunction("hubTitle", async (cmd: (typeof asked)[number]) => {
    asked.push(cmd);
    await new Promise<void>((done) => {
      answer = done;
    });
    return replies.shift();
  });
  await page.evaluate((settings) => {
    const hub = window as unknown as {
      hubTitle: (cmd: unknown) => Promise<unknown>;
      portfolio: { discover?: (cmd: { action: string }) => Promise<unknown> };
    };
    const { discover } = hub.portfolio;
    hub.portfolio.discover = async (cmd) =>
      cmd.action === "title"
        ? hub.hubTitle(cmd)
        : cmd.action === "ai"
          ? {
              kind: "ai",
              settings,
              secure: true,
              usage: { day: "2026-12-22", count: 0 },
              stored: { OpenAI: false, Claude: true },
            }
          : discover?.(cmd);
  }, settings);
  return { asked, answer: () => answer() };
}
