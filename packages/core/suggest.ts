import type { AIState, Provider } from "../contracts/discovery";
import { clip } from "./index";

/*
 * Titles that an AI model suggests for what the owner types (B146). Main asks the model, and the
 * window only offers the button when main could.
 */

/**
 * Who is asked for a title, or undefined when nobody can be. It takes a saved key, since the
 * owner agreed once to what the button sends and Hub never reads the clipboard for it.
 */
export function titleFrom({ settings, stored }: Pick<AIState, "settings" | "stored">) {
  if (!settings.enabled || !settings.titles) return undefined;
  const other: Provider = settings.preferred === "Claude" ? "OpenAI" : "Claude";
  return [settings.preferred, other].find((one) => stored[one]);
}

/** A model's title as one plain line, without the quotes and the full stop models like to add. */
export function tidyTitle(said: string) {
  const line = said
    .replace(/[\p{C}\p{Z}]+/gu, " ")
    .trim()
    .replace(/^(["'“‘«]+)(.*?)(["'”’»]+)$/u, "$2")
    .replace(/(?<!\.)\.$/, "")
    .trim();
  return clip(line, 160).trim();
}
