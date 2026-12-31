import { Globe, GlobeOff } from "lucide-react";
import { useEffect, useState } from "react";
import { publishing, publishingReady } from "./catalog";

/** What the website said last, so that coming back to Projects shows it at once. */
let last: ReadonlySet<string> | undefined;

/**
 * The projects that are online, for the tiles on Projects (PH-192). Hub asks the owner's website when
 * the page opens. Undefined while nobody can say: no key, no answer, or not yet.
 */
export function usePublished() {
  const [online, set] = useState(last);
  useEffect(() => {
    if (!publishingReady()) return;
    let here = true;
    const heard = (ids?: readonly string[]) => {
      last = ids && new Set(ids);
      if (here) set(last);
    };
    publishing({ type: "projects" }).then(
      ({ published }) => heard(published),
      () => heard(),
    );
    return () => {
      here = false;
    };
  }, []);
  return online;
}

/** Whether friends can find the project on the owner's website. */
export function PublishMark({ on }: { on: boolean }) {
  const Icon = on ? Globe : GlobeOff;
  return (
    <span className="card-mark publish-mark" data-on={on || undefined}>
      <Icon size={15} aria-hidden="true" />
      <span>{on ? "Published" : "Not published"}</span>
    </span>
  );
}
