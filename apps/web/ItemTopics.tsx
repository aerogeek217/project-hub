import { useEffect, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type Discussion,
  linkedTo,
  readDiscussion,
  seenFrom,
} from "../../packages/core/discussions";
import { standsWords } from "../../packages/core/topics";
import { demo, discuss } from "./catalog";
import { Fold } from "./Fold";

/** The topics in Messages that an issue is linked to, in its panel (PH-12). */
export function ItemTopics({
  project: { id, revision },
  item,
  open,
}: {
  project: Project;
  item: string;
  open: (topic: string) => void;
}) {
  const [about, show] = useState<Discussion[] | null>();
  // A topic that is linked moves the project on, and then it is read again.
  useEffect(() => {
    let live = true;
    void discuss({ type: "read", projectId: id }).then((result) => {
      if (!live) return;
      if (!result.ok) return show((had) => had ?? null);
      const guest = { project: id, name: null };
      const all = [
        ...result.discussions.map(readDiscussion),
        ...(result.shared ?? []).flatMap(
          ({ entries }) => seenFrom(readDiscussion(entries), guest) ?? [],
        ),
      ];
      show(linkedTo(all, item));
    });
    return () => {
      live = false;
    };
  }, [id, revision, item]);
  if (!demo && !window.portfolio?.discuss) return null;
  if (about === null)
    return (
      <p className="quiet">
        Hub couldn't check whether Messages has something about this. Close this and open it again.
      </p>
    );
  if (!about?.length) return null;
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
              ].join(" · ")}
            </small>
          </li>
        ))}
      </ul>
    </Fold>
  );
}
