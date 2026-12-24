import { Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { DiscoveryResult } from "../../packages/contracts";
import { type AIState, titleText } from "../../packages/contracts/discovery";
import { clip } from "../../packages/core";
import { titleFrom } from "../../packages/core/suggest";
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
const failed = (from: string, reason: Problem) =>
  reason === "quota"
    ? "Hub has reached your limit for today. You can raise it in Settings, under AI providers."
    : reason === "credential" || reason === "disabled"
      ? "Your AI settings have changed. Look at them in Settings, under AI providers."
      : reason === "changed"
        ? "Hub is still waiting for another title. Try again in a moment."
        : `${from} gave no title that Hub can use. Try again, or write one yourself.`;

/**
 * "Suggest a title" (B146), for what the owner typed. It is only there once they turned titles on
 * and saved a key, and nothing is sent before they press it. What comes back is theirs to change.
 */
export function SuggestTitle({
  of,
  text,
  about,
  value,
  take,
}: {
  of: "bug" | "idea";
  text: string;
  /** The title of the issue or the requirement the text is about. */
  about?: string | undefined;
  /** The title as it was typed or suggested, or undefined while it comes from the text. */
  value: string | undefined;
  take: (title: string | undefined) => void;
}) {
  const id = useId();
  const ai = useSyncExternalStore(watch, () => known);
  const [busy, wait] = useState(false);
  const [said, say] = useState<{ text: string } | { now: string; was: string | undefined }>();
  const latest = useRef(value);
  latest.current = value;
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    void askOnce();
    return () => {
      here.current = false;
    };
  }, []);
  const from = ai && titleFrom(ai);
  if (!from) return null;
  const words = clip(text.trim(), titleText).trim();
  async function ask() {
    if (busy || !words || !from) return;
    const was = value;
    wait(true);
    say(undefined);
    const result = await discover({
      action: "title",
      of,
      text: words,
      ...(about?.trim() ? { about: clip(about.trim(), 160).trim() } : {}),
    });
    if (!here.current) return;
    wait(false);
    if (result.kind === "title") {
      if (latest.current === was) {
        take(result.title);
        say({ now: result.title, was });
      } else
        say({ text: `You typed a title meanwhile, so it stays. ${from}'s was “${result.title}”.` });
      return;
    }
    const reason = result.kind === "error" ? result.reason : "invalid";
    say({ text: failed(from, reason) });
    if (reason === "credential" || reason === "disabled") aiIs(undefined);
  }
  const taken = said && "now" in said && said.now === value ? said : undefined;
  return (
    <div className="suggest">
      <button
        type="button"
        className="soft"
        aria-disabled={busy || !words || undefined}
        aria-describedby={`${id}-says`}
        onClick={() => void ask()}
      >
        <Sparkles size={15} aria-hidden="true" />
        Suggest a title
      </button>
      <span id={`${id}-says`} role="status">
        {busy
          ? `Asking ${from}…`
          : taken
            ? `Suggested by ${from}.`
            : said && "text" in said
              ? said.text
              : `Sends this text to ${from}.`}
      </span>
      {taken && (
        <button type="button" className="text-link" onClick={() => take(taken.was)}>
          Undo
        </button>
      )}
    </div>
  );
}
