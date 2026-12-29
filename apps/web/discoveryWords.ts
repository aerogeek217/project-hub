import type { DiscoveryResult } from "../../packages/contracts";

/** Why something with folders, GitHub or an AI provider came to nothing, for the owner. */
const messages = {
  disabled: "Switch this on first, in Settings under AI providers.",
  quota:
    "This request could go over your limit for today. It resets at midnight UTC, or you can raise it in Settings under AI providers.",
  cut: "The answer was too long for one request and was cut off. Try again, or choose another model in Settings under AI providers. You may still be charged for this one.",
  provider:
    "The AI provider refused this. Check your key, your balance there and whether the key can use this model.",
  credential: "Copy the API key or a fine-grained GitHub token first, then try again.",
  cancelled: "Nothing was changed.",
  denied: "Hub can't see this repository on GitHub. Only public ones work here.",
  limited: "Hub has sent GitHub too many requests. Try again later.",
  offline: "Hub can't reach GitHub. Check your connection, then try again.",
  unsafe: "Hub couldn't check or save this. Check the folder or file, then open this page again.",
  changed: "This changed in the meantime. Scan the folder or open the project again.",
  invalid: "Hub can't use this. Check what you entered.",
};
export function failure(result: DiscoveryResult) {
  return result.kind === "error"
    ? (result.why ?? messages[result.reason])
    : "That didn't work, and Hub can't tell why. Try again.";
}
