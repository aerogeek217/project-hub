import type { Project } from "../../packages/contracts";
import { standsWords, topicsAbout } from "../../packages/core/topics";
import { demo } from "./catalog";
import { Fold } from "./Fold";
import type { Topics } from "./useTopics";

/** The topics in Messages that an issue is linked to, in its panel (PH-12), as they are now (B141). */
export function ItemTopics({
  project: { id },
  item,
  topics: { talks, failed },
  open,
}: {
  project: Project;
  item: string;
  topics: Topics;
  open: (topic: string) => void;
}) {
  if (!demo && !window.portfolio?.discuss) return null;
  if (failed && !talks?.has(id))
    return (
      <p className="quiet">
        Hub couldn't check whether Messages has something about this. Open Messages to try again.
      </p>
    );
  const about = topicsAbout(talks ?? new Map(), id, item);
  if (!about.length) return null;
  return (
    <Fold name="Messages" note={about.length === 1 ? "1 topic" : `${about.length} topics`}>
      <ul className="item-topics" aria-label="Topics about this">
        {about.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              className="text-link"
              data-nav={`item-topic:${d.id}`}
              onClick={() => open(d.id)}
            >
              {d.subject}
            </button>
            <small>
              {[
                ...(d.items.some((i) => i.id === item && i.created)
                  ? ["This was made from it"]
                  : []),
                ...(standsWords(d) ? [standsWords(d)] : []),
              ].join(". ")}
            </small>
          </li>
        ))}
      </ul>
    </Fold>
  );
}
