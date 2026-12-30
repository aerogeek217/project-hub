import { useEffect, useRef, useSyncExternalStore } from "react";
import type { DiscoveryResult } from "../../packages/contracts";
import type { AIState } from "../../packages/contracts/discovery";
import { askedFor } from "../../packages/core/suggest";
import { discover } from "./catalog";
import { noSuggestion } from "./discoveryWords";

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
/** Why nothing came of a suggestion for what the owner types. */
export const failed = (from: string, reason: Problem) =>
  noSuggestion(from)[reason] ??
  (reason === "credential" || reason === "disabled"
    ? "Your AI settings have changed. Check them in Settings, under AI providers."
    : reason === "changed"
      ? "Hub is still busy with another request. Try again in a moment."
      : "That didn't work, and Hub can't tell why. Try again.");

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
