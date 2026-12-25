import { useContext } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { startLine } from "../../packages/core/planPage";
import { workspace } from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { Said } from "./Said";
import { Config, useNames } from "./Settings";

/** On an item's panel, who may start it where the owner approves plans first, and the way to that plan. */
export function StartLine({ project, item, now }: { project: Project; item: Item; now: number }) {
  const { review } = useContext(Config);
  const names = useNames();
  const answers = useAnswerDesk();
  const line = startLine(project, item, workspace(project).items, { review, now, names });
  if (!line) return null;
  const { text, to } = line;
  return (
    <p>
      <Said text={text} />
      {to && (
        <>
          {" "}
          <button
            type="button"
            className="text-link"
            data-nav={`plan-of:${item.id}`}
            onClick={() => answers.open(project.id, to)}
          >
            {to.label}
          </button>
        </>
      )}
    </p>
  );
}
