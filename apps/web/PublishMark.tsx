import { Globe, GlobeOff } from "lucide-react";
import { useEffect, useState } from "react";
import { changedEvent } from "../../packages/contracts";
import type { PublishingState, PublishStand } from "../../packages/contracts/publishing";
import { keyChanged, publishing, publishingReady } from "./catalog";
import { onReturn } from "./keepUp";
import { firstClick } from "./press";

type Stands = PublishingState["published"];
/** What Hub said last, so that coming back to Projects shows it at once. */
let last: Stands;
/** After something was saved, before Hub is asked what that means for the tiles. */
const restMs = 500;

/** The owner closed the window about publishing, in which the website may have said something new. */
export const publishSeen = "publishing:seen";
/**
 * How the projects stand on the owner's website, for the tiles on Projects (PH-192). Hub asks the
 * website when the page opens, when the owner comes back to it and when the key changes. Then it
 * reads the files here, which can take a moment, to see where the website has older ones. What is
 * saved or uploaded meanwhile it knows by itself. Undefined while nobody can say: no key, no answer,
 * or not yet. Without `asks` it only repeats what Hub knows already, for the top of a project (PH-201).
 */
export function usePublished(asks = true) {
  const [stands, set] = useState(last);
  useEffect(() => {
    if (!publishingReady()) return;
    let turn = 0;
    /** What Hub says now, and whether there is more to come. Nothing once something else counts. */
    const hear = async (mine: number, step?: "files" | "more" | "known") => {
      const said = await publishing({ type: "projects", ...(step ? { step } : {}) }).catch(
        () => undefined,
      );
      if (mine !== turn) return undefined;
      last = said?.published;
      set(last);
      return last && said;
    };
    const ask = async () => {
      const mine = ++turn;
      if (!(await hear(mine))) return;
      let said = await hear(mine, "files");
      while (said?.reading) said = await hear(mine, "more");
    };
    const again = () => void (asks ? ask() : hear(++turn, "known"));
    again();
    addEventListener(keyChanged, again);
    const off = asks ? onReturn(again) : () => {};
    let rest: ReturnType<typeof setTimeout> | undefined;
    const saved = () => {
      rest ??= setTimeout(() => {
        rest = undefined;
        const had = last;
        // After an upload whose end nobody knows, the website is asked again.
        void hear(turn, "known").then((said) => {
          if (asks && had && !said && turn >= 0) again();
        });
      }, restMs);
    };
    addEventListener(changedEvent, saved);
    addEventListener(publishSeen, saved);
    return () => {
      turn = -1;
      clearTimeout(rest);
      off();
      removeEventListener(keyChanged, again);
      removeEventListener(changedEvent, saved);
      removeEventListener(publishSeen, saved);
    };
  }, [asks]);
  return stands;
}

const words: Record<PublishStand, string> = {
  online: "Published",
  behind: "Website out of date",
  none: "Not published",
};
/**
 * Whether the project is on the owner's website, and whether that has an older version. With `open`
 * it leads to what the owner can do about it.
 */
export function PublishMark({ stand, open }: { stand: PublishStand; open?: () => void }) {
  const Icon = stand === "none" ? GlobeOff : Globe;
  const look = {
    className: "card-mark publish-mark",
    "data-on": stand === "online" || undefined,
    "data-tone": stand === "behind" ? "wait" : undefined,
  };
  const says = (
    <>
      <Icon size={15} aria-hidden="true" />
      <span>{words[stand]}</span>
    </>
  );
  // In a narrow window the words beside Publish… aren't there, so the globe says them too.
  if (!open)
    return (
      <span {...look} title={words[stand]}>
        {says}
      </span>
    );
  return (
    <button
      type="button"
      {...look}
      title="Open Publishing"
      aria-haspopup="dialog"
      onClick={firstClick(open)}
    >
      {says}
    </button>
  );
}
