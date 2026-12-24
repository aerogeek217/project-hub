import { Sparkles } from "lucide-react";
import { useId, useRef, useState } from "react";
import { titleText } from "../../packages/contracts/discovery";
import { clip } from "../../packages/core";
import { failed, useAsked } from "./askedAI";
import { discover } from "./catalog";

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
  const { from, here, look } = useAsked("titles");
  const [busy, wait] = useState(false);
  const [said, say] = useState<{ text: string } | { now: string; was: string | undefined }>();
  const latest = useRef(value);
  latest.current = value;
  // What went wrong stays readable when the settings that had the button are gone.
  if (!from) return said && "text" in said ? <p role="status">{said.text}</p> : null;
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
    say({
      text: failed(from, reason, "no title that Hub can use. Try again, or write one yourself"),
    });
    look(reason);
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
