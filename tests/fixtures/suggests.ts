import type { Page } from "@playwright/test";
import { type Discovery, initialAI } from "../../packages/contracts/discovery";

/**
 * Gives an open page a made-up AI provider for what `of` names (B146), which is never asked for real.
 * It answers with `replies` in turn, when the test says so, and `asked` is all it was sent.
 */
export async function suggests<T extends "title" | "details">(
  page: Page,
  of: T,
  replies: object[],
) {
  const settings = { ...initialAI(), enabled: true, titles: true, details: true };
  const asked: Extract<Discovery, { action: T }>[] = [];
  let answer = () => {};
  await page.exposeFunction("hubSuggests", async (cmd: (typeof asked)[number]) => {
    asked.push(cmd);
    await new Promise<void>((done) => {
      answer = done;
    });
    return replies.shift();
  });
  await page.evaluate(
    ({ settings, of }) => {
      const hub = window as unknown as {
        hubSuggests: (cmd: unknown) => Promise<unknown>;
        portfolio: { discover?: (cmd: { action: string }) => Promise<unknown> };
      };
      const { discover } = hub.portfolio;
      hub.portfolio.discover = async (cmd) =>
        cmd.action === of
          ? hub.hubSuggests(cmd)
          : cmd.action === "ai"
            ? {
                kind: "ai",
                settings,
                secure: true,
                usage: { day: "2026-12-22", count: 0 },
                stored: { OpenAI: false, Claude: true },
              }
            : discover?.(cmd);
    },
    { settings, of: of as string },
  );
  return { asked, answer: () => answer() };
}
