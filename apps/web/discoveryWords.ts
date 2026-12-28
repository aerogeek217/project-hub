import type { DiscoveryResult } from "../../packages/contracts";

/** Why something with folders, GitHub or an AI provider came to nothing, for the owner. */
const messages = {
  disabled: "Switch this on first, in Settings under AI providers.",
  quota:
    "This request could go past your limit for today. The next day starts at midnight UTC, or raise the limit in Settings under AI providers.",
  cut: "The answer was too long for one request and was cut off. Try again, or choose another model in Settings under AI providers. You may still pay for this one.",
  provider:
    "The AI provider refused this. Check your key, whether it can use this model, and your balance there.",
  credential: "Copy the API key or a fine-grained GitHub token first, then try again.",
  cancelled: "Nothing was changed.",
  denied: "GitHub won't show this repository. Only public ones work here.",
  limited: "Hub has asked GitHub too often. Try again later.",
  offline: "Hub can't reach GitHub. Check your connection, then try again.",
  unsafe: "Hub couldn't check or save this. Check the folder or file, then open this page again.",
  changed: "This has changed in the meantime. Scan the folder again, or open the project again.",
  invalid: "Hub can't use this. Check what you entered.",
};
export function failure(result: DiscoveryResult) {
  return result.kind === "error"
    ? (result.why ?? messages[result.reason])
    : "That didn't work, and Hub can't tell why. Try again.";
}
