import { Globe, GlobeOff } from "lucide-react";
import { useEffect, useState } from "react";
import type { PublishingState, PublishStand } from "../../packages/contracts/publishing";
import { keyChanged, publishing, publishingReady } from "./catalog";

type Stands = PublishingState["published"];
/** What Hub said last, so that coming back to Projects shows it at once. */
let last: Stands;

/**
 * How the projects stand on the owner's website, for the tiles on Projects (PH-192). Hub asks the
 * website when the page opens or the key changes. Then it reads the files here, which can take a
 * moment, to see where the website has older ones. Undefined while nobody can say: no key, no
 * answer, or not yet.
 */
export function usePublished() {
  const [stands, set] = useState(last);
  useEffect(() => {
    if (!publishingReady()) return;
    let turn = 0;
    const ask = async () => {
      const mine = ++turn;
      for (const files of [{}, { files: true }] as const) {
        const said = await publishing({ type: "projects", ...files }).then(
          ({ published }) => published,
          () => undefined,
        );
        if (mine !== turn) return;
        last = said;
        set(said);
        if (!said) return;
      }
    };
    const again = () => void ask();
    again();
    addEventListener(keyChanged, again);
    return () => {
      turn = -1;
      removeEventListener(keyChanged, again);
    };
  }, []);
  return stands;
}

const words: Record<PublishStand, string> = {
  online: "Published",
  behind: "Website out of date",
  none: "Not published",
};
/** Whether the project is on the owner's website, and whether that has an older version. */
export function PublishMark({ stand }: { stand: PublishStand }) {
  const Icon = stand === "none" ? GlobeOff : Globe;
  return (
    <span
      className="card-mark publish-mark"
      data-on={stand === "online" || undefined}
      data-tone={stand === "behind" ? "wait" : undefined}
    >
      <Icon size={15} aria-hidden="true" />
      <span>{words[stand]}</span>
    </span>
  );
}
