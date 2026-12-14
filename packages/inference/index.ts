import type { Adapter } from "../core/inference";

// Both adapters are offline. Neither accepts credentials or constructs a network request.
export const fake: Adapter = {
  async complete({ context, task }) {
    return {
      lines: context.map(({ text }) =>
        task === "resume" ? text.trim() : `Follow up on ${text.trim().split("\n")[0]}`,
      ),
      actual: 0,
    };
  },
};
export const anthropicSimulation: Adapter = {
  async complete({ context, task, tokens }) {
    const content = context.map(({ text }) => ({
      type: "text",
      text:
        task === "resume"
          ? (text.trim().split("\n")[0] ?? "")
          : `Review ${text.trim().slice(0, 140)}`,
    }));
    const usage = {
      input_tokens: tokens,
      output_tokens: Math.ceil(content.reduce((count, c) => count + c.text.length, 0) / 4),
    };
    return {
      lines: content.map((c) => c.text),
      actual: Math.ceil(usage.input_tokens / 100) + Math.ceil(usage.output_tokens / 200),
    };
  },
};
export const adapters = { fake, "anthropic-sim": anthropicSimulation };
