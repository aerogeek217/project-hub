import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import type { Discussion } from "../../packages/core/discussions";
import { quoted } from "../../packages/core/requests";
import { nameOf } from "../../packages/core/triagePage";
import { useAnswerDesk } from "./Answers";

/**
 * Where a topic is that the owner was writing in, once it isn't in the place they wrote in any more
 * (B150). `unsent` is whether they have a reply in it that was never sent, which is there as well.
 */
export function WentTo({
  project,
  d,
  on,
  unsent,
}: {
  project: Project;
  d: Discussion;
  /** The issue it is on, or nothing for one about the whole project. */
  on: Item | undefined;
  unsent: boolean;
}) {
  const answers = useAnswerDesk();
  const open = () =>
    answers.open(
      project.id,
      on
        ? { talk: { topic: d.id, reply: true }, on: on.id, label: "Open" }
        : { topic: d.id, label: "Open" },
    );
  return (
    <p>
      <bdi>{quoted(d.subject, 80)}</bdi> is {on ? "on" : "among"}{" "}
      <button type="button" className="text-link" data-went onClick={open}>
        {on ? (
          <>
            {nameOf(project, on.id)} <bdi>{on.title}</bdi>
          </>
        ) : (
          "the topics about the whole project"
        )}
      </button>{" "}
      now.{unsent && " What you haven't sent yet is there too."}
    </p>
  );
}
