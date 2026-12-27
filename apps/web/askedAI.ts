import { useEffect, useRef, useSyncExternalStore } from "react";
import type { DiscoveryResult } from "../../packages/contracts";
import type { AIState } from "../../packages/contracts/discovery";
import { askedFor } from "../../packages/core/suggest";
import { discover } from "./catalog";

/** What Hub may ask a model for, as main last said. A window asks once, and Settings tells it more. */
let known: AIState | undefined;
let asking = false;
const watchers = new Set<() => void>();
export function aiIs(state: AIState | undefined) {
  known = state;
  for (const tell of watchers) tell();
}
async function askOnce() {
  if (known || asking) return;
  asking = true;
  const result = await discover({ action: "ai" });
  asking = false;
  if (result.kind === "ai" && !known) aiIs(result);
}
const watch = (tell: () => void) => {
  watchers.add(tell);
  return () => void watchers.delete(tell);
};

type Problem = Extract<DiscoveryResult, { kind: "error" }>["reason"];
/** Why nothing came of it. `nothing` is what the provider gave, when that is the reason. */
export const failed = (from: string, reason: Problem, nothing: string) =>
  reason === "quota"
    ? "This request could go past your limit for today. You can raise it in Settings, under AI providers."
    : reason === "cut"
      ? `The answer from ${from} was too long for one request and was cut off. Try again, or choose another model in Settings, under AI providers. You may still pay for this one.`
      : reason === "credential" || reason === "disabled"
        ? "Your AI settings have changed. Look at them in Settings, under AI providers."
        : reason === "changed"
          ? "Hub is still waiting for something else you asked for. Try again in a moment."
          : `${from} gave ${nothing}.`;

/** Who is asked for this (B146), or undefined when the owner hasn't turned it on or saved a key. */
export function useAsked(what: "titles" | "details") {
  const ai = useSyncExternalStore(watch, () => known);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    void askOnce();
    return () => {
      here.current = false;
    };
  }, []);
  return {
    from: ai && askedFor(ai, what),
    /** Whether the page still shows it, for an answer that took a while. */
    here,
    /** Asks main again after an answer that says the settings aren't what they were. */
    look(reason: Problem) {
      if (reason !== "credential" && reason !== "disabled") return;
      aiIs(undefined);
      void askOnce();
    },
  };
}
