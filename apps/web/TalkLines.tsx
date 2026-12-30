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
import { forget, noteIn, textIn, useFromInbox } from "./DiscussionForm";
import { shutIn, useUnsentIn } from "./IssueTalk";
import { useTypedAt } from "./ownReply";
import { requestOf } from "./RowOpen";
import type { Topics } from "./useTopics";
import { placeOf, WentTo } from "./WentTo";
import { editIn } from "./WorkForm";

/**
 * What the Inbox can't show as a row of its messages (B150), below the list, where it stays in
 * sight and moves no row: the projects whose messages Hub can no longer read, since its count is short by
 * what is asked there, and where a reply or a message is that the owner began here and never sent,
 * once nothing of its topic or its issue waits for them.
 */
export function TalkLines({
  projects,
  topics,
  rows,
  shows,
  edit,
}: {
  /** Those the page shows. */
  projects: readonly Project[];
  topics: Topics;
  /** All that waits for the owner, also what a filter leaves out. */
  rows: readonly InboxRow[];
  /** The issue whose page is open here, with the box in it. */
  shows: string | undefined;
  /** Opens the form that changes an issue. */
  edit: (p: Project, item: string) => void;
}) {
  const answers = useAnswerDesk();
  const typed = useTypedAt("inbox");
  const unsent = useUnsentIn();
  const shut = useFromInbox((form) => form.endsWith(shutIn("")));
  const edited = useFromInbox((form) => form.endsWith(editIn("")));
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
  /** Why they were closing a topic, where that is off the page as well (PH-172). */
  const reasons = topics.rows.filter(
    ({ id, project, on }) =>
      shut.has(shutIn(id)) &&
      !waiting(on?.spot.item.id ?? "") &&
      !waits.has(id) &&
      projects.some((one) => one.id === project.id),
  );
  const edits = projects.flatMap((project) =>
    [...workspace(project).items.values()]
      .filter((item) => edited.has(editIn(item.id)) && !waiting(item.id))
      .map((item) => ({ project, item })),
  );
  const missed = projects.filter(({ id }) => topics.missed.includes(id));
  return (
    <div className="ip-lines">
      {/* It is there from the start, so that what comes in it is read out. */}
      <div role="status">
        {missed.length > 0 && (
          <p>
            Hub can't read the messages in{" "}
            <bdi>
              {nameList(
                missed.map(({ title }) => quoted(title)),
                3,
              )}
            </bdi>
            , so some questions may be missing here.{" "}
            <button type="button" className="text-link" onClick={() => void topics.refresh()}>
              Try again
            </button>
          </p>
        )}
      </div>
      {wrote.map(({ project, item }) => (
        <p key={item.id}>
          Your draft on{" "}
          <Issue
            {...{ project, item }}
            open={() => answers.open(project.id, { item: item.id, label: "Open" })}
          />{" "}
          hasn't been sent yet.
        </p>
      ))}
      {edits.map(({ project, item }) => (
        <p key={editIn(item.id)}>
          Your changes to <Issue {...{ project, item }} open={() => edit(project, item.id)} />{" "}
          aren't saved yet. <Discard form={editIn(item.id)} />
        </p>
      ))}
      {reasons.map(({ id, d, project, on }) => (
        <p key={shutIn(id)}>
          Your reason to close <bdi>{quoted(d.subject, 80)}</bdi>
          {on && (
            <>
              {" on "}
              <Issue
                {...{ project, item: on.spot.item }}
                open={() => answers.open(project.id, placeOf(d, on.spot.item))}
              />
            </>
          )}{" "}
          hasn't been sent: <bdi>{quoted(textIn(shutIn(id)), 120)}</bdi>.{" "}
          <Discard form={shutIn(id)} />
        </p>
      ))}
      {left.map(({ id, d, project, on }) => (
        <WentTo key={id} {...{ project, d, on: on?.spot.item }} unsent waited />
      ))}
    </div>
  );
}

/** The way to an issue that a line is about. */
function Issue({ project, item, open }: { project: Project; item: Item; open: () => void }) {
  return (
    <button type="button" className="text-link" onClick={open}>
      {itemKeys(project).get(item.id)} <bdi>{item.title}</bdi>
    </button>
  );
}
/** Takes away what they typed there. */
const Discard = ({ form }: { form: string }) => (
  <button type="button" className="text-link" onClick={() => forget(form)}>
    Discard
  </button>
);
