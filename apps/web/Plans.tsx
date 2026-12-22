import { type ReactNode, useContext, useId, useRef } from "react";
import type { Project } from "../../packages/contracts";
import { textLimits } from "../../packages/contracts/requests";
import type { Item } from "../../packages/contracts/work";
import { cleaned, goAction, noAction } from "../../packages/core/answers";
import { itemKeys } from "../../packages/core/keys";
import { planPane, startLine } from "../../packages/core/planPage";
import { servedBy } from "../../packages/core/project";
import { drawsNothing, quoted } from "../../packages/core/requests";
import { requirementKey } from "../../packages/core/requirements";
import { workspace } from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { Pictures } from "./Pictures";
import {
  alone,
  Meta,
  Open,
  OwnText,
  once,
  onePress,
  type PaneProps,
  PlainText,
  PlanText,
  Section,
  saving,
  useDraft,
  useGive,
  useOpened,
} from "./Requests";
import { Said } from "./Said";
import { Config } from "./Settings";
import { ago } from "./time";
import { useClearOfAnswer } from "./WholeCheck";

/**
 * A plan on the owner's pages (B63, ADR 0044): how an agent means to do some work, to answer
 * before anyone starts, and where that stands on the work itself. The words are core's, in
 * planPage.ts.
 */

/**
 * A plan to answer. It reads from who asks to how they would do it, then the work it is for. The
 * answer stays in sight at the bottom however long that is, and so does the note to a no, for the
 * owner to write with the plan beside it.
 */
export function PlanPane({ project, request: r, item, when, open }: PaneProps) {
  const id = useId();
  const { review } = useContext(Config);
  const answers = useAnswerDesk();
  const form = useRef<HTMLFormElement>(null);
  const row = useClearOfAnswer(form);
  const [draft, update] = useDraft(project, alone(r));
  const { under, give, alert } = useGive(project, alone(r));
  const refusing = draft.form === "no";
  const { field, opener } = useOpened(refusing);
  const plan = planPane(project, r, review);
  if (!plan) return null;
  const key = project.key ? itemKeys(project).get(item.id) : undefined;
  const above = item.parent ? workspace(project).items.get(item.parent) : undefined;
  const serves = servedBy(project, item);
  const note = cleaned(draft.why ?? "");
  const said = !drawsNothing(note);
  const to = (label: ReactNode, target: { item: string } | { requirement: string }) => (
    <button
      type="button"
      className="text-link"
      data-nav={`plan:${Object.values(target)[0]}`}
      onClick={() => answers.open(project.id, { ...target, label: "Open" })}
    >
      {label}
    </button>
  );
  return (
    <form
      className="req req-form req-plan"
      ref={form}
      onSubmit={(e) => {
        e.preventDefault();
        if (under) return;
        if (!refusing) give(goAction(r));
        else if (said) give(noAction(r, note));
      }}
    >
      <p className="req-kind">Plan</p>
      <h2 tabIndex={-1}>
        <bdi>{plan.who}</bdi> wants to start on <Said text={plan.work} />
      </h2>
      {key && (
        <p className="req-plan-work">
          <bdi>{item.title}</bdi>
        </p>
      )}
      <Meta parts={[project.title, ago(when)]} />
      {plan.before.map((one) => (
        <div className="req-plan-before" key={one.said}>
          <p>
            <Said text={one.said} />
          </p>
          {one.note && <OwnText text={one.note} />}
        </div>
      ))}
      <p className="req-text req-plan-brief">{plan.brief}</p>
      <Section title="The plan">
        <PlanText text={plan.plan} />
      </Section>
      <Pictures project={project} request={r} />
      {(plan.wrote || plan.under || above || serves.length > 0) && (
        <Section title={<Said text={plan.wrote?.said ?? `About ${plan.work}`} />}>
          {plan.wrote &&
            (drawsNothing(item.description) ? (
              <p className="req-part-of">
                <Said
                  text={`It has no description, only the title ${quoted(item.title, item.title.length)}.`}
                />
              </p>
            ) : plan.wrote.own ? (
              <OwnText text={item.description} />
            ) : (
              <PlainText text={item.description} />
            ))}
          {above && (
            <p className="req-part-of">
              Part of{" "}
              {to(
                <>
                  {project.key && <span className="key">{itemKeys(project).get(above.id)}</span>}{" "}
                  <bdi>{above.title}</bdi>
                </>,
                { item: above.id },
              )}
            </p>
          )}
          {serves.map((view) => (
            <p className="req-part-of" key={view.record.id}>
              For{" "}
              {to(
                <>
                  <span className="key">{requirementKey(project, view)}</span>{" "}
                  <bdi>{view.record.title}</bdi>
                </>,
                { requirement: view.record.id },
              )}
            </p>
          ))}
          {plan.under && (
            <p className="req-part-of">
              <Said text={plan.under} />
            </p>
          )}
        </Section>
      )}
      <div className="whole-answer" ref={row}>
        {under ? (
          saving
        ) : (
          <>
            {refusing && (
              <>
                <label className="req-field">
                  What should be different?
                  <textarea
                    ref={field}
                    required
                    maxLength={textLimits.note}
                    aria-describedby={draft.earlier && `${id}-earlier`}
                    value={draft.why ?? ""}
                    onChange={(e) => update({ why: e.target.value, earlier: undefined })}
                  />
                </label>
                {draft.earlier && (
                  <p className="hint" id={`${id}-earlier`}>
                    You wrote this about the last plan.
                  </p>
                )}
              </>
            )}
            <div className="actions" key={refusing ? "no" : "answer"}>
              {refusing ? (
                <>
                  <button
                    type="submit"
                    className="primary"
                    disabled={!said}
                    aria-describedby={`${id}-until`}
                    onClick={once}
                  >
                    <span>
                      Send to <bdi>{plan.who}</bdi>
                    </span>
                  </button>
                  <button type="button" onClick={onePress(() => update({ form: undefined }))}>
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="submit"
                    className="primary"
                    data-answer
                    aria-describedby={`${id}-until`}
                    onClick={once}
                  >
                    Go ahead
                  </button>
                  <button
                    type="button"
                    className="soft"
                    data-refuse
                    ref={opener}
                    onClick={onePress(() => update({ form: "no" }))}
                  >
                    Not like this…
                  </button>
                </>
              )}
            </div>
            <p className="hint" id={`${id}-until`}>
              <Said text={refusing ? plan.afterNo : plan.until} />
            </p>
          </>
        )}
        {alert}
      </div>
      <Open label={key ?? item.title} open={open} />
    </form>
  );
}

/** On an item's panel, who may start it where the owner approves plans first, and the way to that plan. */
export function StartLine({ project, item }: { project: Project; item: Item }) {
  const { review } = useContext(Config);
  const answers = useAnswerDesk();
  const line = startLine(project, item, workspace(project).items, review);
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
