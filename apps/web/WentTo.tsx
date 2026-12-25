import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import type { Target } from "../../packages/core/answers";
import type { Discussion } from "../../packages/core/discussions";
import { quoted } from "../../packages/core/requests";
import { nameOf } from "../../packages/core/triagePage";
import { useAnswerDesk } from "./Answers";

/** Opens a topic where it is, at the box to reply. */
export const placeOf = (d: Discussion, on: Item | undefined): Target =>
  on
    ? { talk: { topic: d.id, reply: true }, on: on.id, label: "Open" }
    : { topic: d.id, label: "Open" };
/**
 * Where a topic is that the owner was writing in, once it isn't in the place they wrote in any more
 * (B150). `unsent` is whether they have a reply in it that was never sent, which is there as well.
 * In the Inbox, where it only `waited`, the line is about that reply.
 */
export function WentTo({
  project,
  d,
  on,
  unsent,
  waited = false,
}: {
  project: Project;
  d: Discussion;
  /** The issue it is on, or nothing for one about the whole project. */
  on: Item | undefined;
  unsent: boolean;
  waited?: boolean;
}) {
  const answers = useAnswerDesk();
  return (
    <p>
      <bdi>{quoted(d.subject, 80)}</bdi>{" "}
      {waited
        ? `doesn't wait for you any more. What you haven't sent yet is still there, ${on ? "on" : "among"}`
        : `is ${on ? "on" : "among"}`}{" "}
      <button
        type="button"
        className="text-link"
        data-went
        onClick={() => answers.open(project.id, placeOf(d, on))}
      >
        {on ? (
          <>
            {nameOf(project, on.id)} <bdi>{on.title}</bdi>
          </>
        ) : (
          "the topics about the whole project"
        )}
      </button>
      {waited ? "." : ` now.${unsent ? " What you haven't sent yet is there too." : ""}`}
    </p>
  );
}
