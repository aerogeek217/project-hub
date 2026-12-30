import type { DiscoveryResult } from "../../packages/contracts";

type Reason = Extract<DiscoveryResult, { kind: "error" }>["reason"];

const charged = "You may still be charged for this one.";
/**
 * Why an AI provider gave no suggestion, in the same words whatever it was asked for (PH-119).
 * `from` is who was asked. The rest depends on where it happened.
 */
export const noSuggestion = (from: string): Partial<Record<Reason, string>> => ({
  late: `${from} took too long to answer, so Hub stopped waiting. Try again later. ${charged}`,
  unreached: `Hub has no connection to ${from}. Check your internet connection, then try again. If your request got through, you may still be charged for it.`,
  cut: `${from}'s answer was too long and got cut off. Try again, or choose another model in Settings, under AI providers. ${charged}`,
  unusable: `${from} answered, but Hub can't use the answer. Try again, or choose another model in Settings, under AI providers. ${charged}`,
  gone: `${from} no longer has this model, or your key can't use it. Choose another model in Settings, under AI providers.`,
  provider: `${from} refused this. Check your key, your balance there and whether the key can use this model. If all of that is fine, try again later.`,
  quota:
    "This could take you past today's limit. It starts again at midnight UTC, or you can raise it in Settings, under AI providers.",
});

/** Why something with folders, GitHub or an AI provider came to nothing, for the owner. */
const messages: Partial<Record<Reason, string>> = {
  ...noSuggestion("The AI provider"),
  disabled: "Switch this on first, in Settings under AI providers.",
  credential: "Copy the API key or a fine-grained GitHub token first, then try again.",
  cancelled: "Nothing was changed.",
  denied: "Hub can't see this repository on GitHub. Only public ones work here.",
  limited: "Hub has sent GitHub too many requests. Try again later.",
  offline: "Hub can't reach GitHub. Check your connection, then try again.",
  unsafe: "Hub couldn't check or save this. Check the folder or file, then open this page again.",
  changed: "This changed in the meantime. Scan the folder or open the project again.",
  invalid: "Hub can't use this. Check what you entered.",
};
const unknown = "That didn't work, and Hub can't tell why. Try again.";
/** `from` is the AI provider, where one was asked. */
export function failure(result: DiscoveryResult, from?: string) {
  if (result.kind !== "error") return unknown;
  const { why, reason } = result;
  return why ?? (from && noSuggestion(from)[reason]) ?? messages[reason] ?? unknown;
}
