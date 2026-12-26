import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { keptWords } from "../../packages/core/drafts";
import type { InboxRow } from "../../packages/core/inboxPage";
import { heldRow, rowsOf } from "../../packages/core/issueStands";
import { itemKeys } from "../../packages/core/keys";
import { quoted } from "../../packages/core/requests";
import { nameList } from "../../packages/core/runningWork";
import { workspace } from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { noteIn } from "./DiscussionForm";
import { useUnsentIn } from "./IssueTalk";
import { useTypedAt } from "./ownReply";
import { requestOf } from "./RowOpen";
import type { Topics } from "./useTopics";
import { WentTo } from "./WentTo";

/**
 * What the Inbox can't show as a row of its messages (B150), below the list, where it stays in
 * sight and moves no row: the projects whose messages Hub can't read, since its count is short by
 * what is asked there, and where a reply or a message is that the owner began here and never sent,
 * once nothing of its topic or its issue waits for them any more.
 */
export function TalkLines({
  projects,
  topics,
  rows,
  shows,
}: {
  /** Those the page shows. */
  projects: readonly Project[];
  topics: Topics;
  /** All that waits for the owner, also what a filter leaves out. */
  rows: readonly InboxRow[];
  /** The issue whose page is open here, with the box in it. */
  shows: string | undefined;
}) {
  const answers = useAnswerDesk();
  const typed = useTypedAt("inbox");
  const unsent = useUnsentIn();
  const asks = new Set(rows.map(({ itemId }) => itemId));
  /** Several new bugs can be in one row, and that is about none of them alone. */
  const waiting = (id: string) => id === shows || asks.has(id) || rowsOf(rows, id).length > 0;
  /** What they typed for finished work that is on hold now, which has no row until it is off hold. */
  const answer = (project: Project, item: Item) => {
    const held = heldRow(project, item);
    const asked = held && requestOf(held);
    // Sent, it is on its way, and the bar says so.
    const sent = asked && ["waiting", "sending"].includes(answers.of(asked.id)?.state ?? "");
    if (asked) return !sent && !!keptWords(answers.peek(asked.id) ?? {});
    return !!held && !!noteIn(held.id);
  };
  const wrote = projects.flatMap((project) =>
    [...workspace(project).items.values()]
      .filter((item) => !waiting(item.id) && (unsent(project.id, item.id) || answer(project, item)))
      .map((item) => ({ project, item })),
  );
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
      {wrote.map(({ project, item }) => (
        <p key={item.id}>
          What you wrote on{" "}
          <button
            type="button"
            className="text-link"
            onClick={() => answers.open(project.id, { item: item.id, label: "Open" })}
          >
            {itemKeys(project).get(item.id)} <bdi>{item.title}</bdi>
          </button>{" "}
          isn't sent yet. It's still there.
        </p>
      ))}
      {left.map(({ id, d, project, on }) => (
        <WentTo key={id} {...{ project, d, on: on?.spot.item }} unsent waited />
      ))}
    </div>
  );
}
