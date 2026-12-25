import type { Project } from "../../packages/contracts";
import type { InboxRow } from "../../packages/core/inboxPage";
import { quoted } from "../../packages/core/requests";
import { nameList } from "../../packages/core/runningWork";
import { useTypedAt } from "./ownReply";
import type { Topics } from "./useTopics";
import { WentTo } from "./WentTo";

/**
 * What the Inbox can't show as a row of its messages (B150), below the list, where it stays in
 * sight and moves no row: the projects whose messages Hub can't read, since its count is short by
 * what is asked there, and where a reply is that the owner began here and never sent, once nothing
 * of its topic waits for them any more.
 */
export function TalkLines({
  projects,
  topics,
  rows,
}: {
  /** Those the page shows. */
  projects: readonly Project[];
  topics: Topics;
  /** All that waits for the owner, also what a filter leaves out. */
  rows: readonly InboxRow[];
}) {
  const typed = useTypedAt("inbox");
  const waits = new Set(
    rows.flatMap(({ opens }) => (opens.pane === "discuss" ? [opens.waiting.discussion] : [])),
  );
  const left = topics.rows.filter(
    ({ id, project }) =>
      typed.has(id) && !waits.has(id) && projects.some((one) => one.id === project.id),
  );
  const missed = projects.filter(({ id }) => topics.missed.includes(id));
  return (
    <div className="ip-lines">
      {/* It is there from the start, so that what comes in it is read out. */}
      <div role="status">
        {missed.length > 0 && (
          <p>
            Hub can't read the messages of{" "}
            <bdi>
              {nameList(
                missed.map(({ title }) => quoted(title)),
                3,
              )}
            </bdi>
            , so questions from there may be missing here.{" "}
            <button type="button" className="text-link" onClick={() => void topics.refresh()}>
              Try again
            </button>
          </p>
        )}
      </div>
      {left.map(({ id, d, project, on }) => (
        <WentTo key={id} {...{ project, d, on: on?.spot.item }} unsent waited />
      ))}
    </div>
  );
}
