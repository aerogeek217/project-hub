import { useId, useMemo } from "react";
import type { Project } from "../../packages/contracts";
import { atTime } from "../../packages/core/dates";
import { lineFor, useAnswerDesk } from "./Answers";
import { firstClick } from "./press";
import { Named, Said } from "./Said";
import { useNow } from "./useNow";

/** The owner's last answer on something, for the page of that (B166). Undefined for none to tell of. */
export function useLastAnswer(project: Project, id: string) {
  const answers = useAnswerDesk();
  const now = useNow();
  // The desk is made anew with each thing it says, and what agents wrote comes with the project's page.
  return useMemo(() => answers.line(project, id), [project, id, now, answers]);
}
/**
 * "You approved this at 11:20", with Undo for as long as that works. After that it says who did what
 * since, with a button for each thing that still works. The bar says the same of the last answer.
 */
export function LastAnswer({ project, id }: { project: Project; id: string }) {
  const answers = useAnswerDesk();
  const line = useLastAnswer(project, id);
  const says = useId();
  if (!line) return null;
  const { event, words, at, way } = line;
  const said = `You ${words} ${atTime(at)}.`;
  return (
    <div className="last-answer">
      <p>
        <span id={says}>
          <Said text={said} />
        </span>
        {way.undo ? (
          <button
            type="button"
            className="text-link"
            aria-describedby={says}
            onClick={firstClick(() =>
              answers.takeBack([{ projectId: project.id, event }], lineFor(project, id)),
            )}
          >
            Undo
          </button>
        ) : (
          <Named text={` ${way.ended.text}`} name={way.ended.by} />
        )}
      </p>
      {!way.undo && way.offers.length > 0 && (
        <div className="actions">
          {way.offers.map((offer) => (
            <button
              type="button"
              className="soft"
              key={offer.does}
              onClick={firstClick(() => answers.offer(project.id, offer))}
            >
              <Said text={offer.label} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
