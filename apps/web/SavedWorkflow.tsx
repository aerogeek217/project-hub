import { useId, useState } from "react";
import type { Action, Instructions } from "../../packages/contracts/planning";
import type { RuleDocument } from "../../packages/contracts/rules";
import { moment } from "../../packages/core/dates";
import type { Planned } from "../../packages/core/ideaPage";
import type { Definition } from "../../packages/core/planning";
import {
  asDocument,
  type SavedWorkflow,
  shortVersion,
  versionBy,
  versionLabel,
  workflowRow,
} from "../../packages/core/savedWorkflows";
import { InBar } from "./AnswerForm";
import { StopLine } from "./asRead";
import { keep, keptAs, useKept } from "./DiscussionForm";
import { useIsHere } from "./InboxPanes";
import { Steps } from "./Library";
import { firstClick } from "./press";
import { Named } from "./Said";

/**
 * A workflow or a skill that was saved, on the page "How agents work" (B156, P01): one version of
 * it, who wrote that, and a new version. It is no document of the owner's until they make one.
 */

/** Saves one of the owner's writes to the journal, and shows what it left. */
export type SavePlan = (action: Action) => Promise<Planned>;
/** What the owner writes of a new version, by the first one of it. It stays until they save or cancel. */
type Draft = { previous: string; content: Instructions };
const key = "rules:workflows";
const none: Record<string, Draft> = {};
export const useWorkflowDrafts = () => useKept(key, none)[0];
function keepVersion(series: string, draft: Draft | undefined) {
  const { [series]: _had, ...others } = keptAs(key, none);
  keep(key, draft ? { ...others, [series]: draft } : others);
}

export function SavedWorkflowOpen({
  saved,
  all,
  id,
  show,
  plan,
  toDocument,
  say,
}: {
  saved: SavedWorkflow;
  /** Every version of every one, for the skills that steps name. */
  all: Definition[];
  /** The version that shows. */
  id: string;
  /** Opens another version, or another one with this row. */
  show: (row: string) => void;
  plan: SavePlan;
  /** Opens the form for a new document that begins as this. It saves nothing. */
  toDocument: (id: string, text: RuleDocument, began: string | undefined) => void;
  say: (text: string) => void;
}) {
  const draft = useWorkflowDrafts()[saved.series];
  const one = saved.versions.find((version) => version.id === id) ?? saved.latest;
  const { kind, content } = one;
  if (draft)
    return (
      <NewVersion
        {...{ saved, all, draft, plan }}
        done={(id, n) => {
          keepVersion(saved.series, undefined);
          show(workflowRow(id));
          say(`Saved as version ${n}.`);
        }}
      />
    );
  const wrote = versionBy(one);
  return (
    <>
      <div className="rule-top">
        <h2 tabIndex={-1}>
          <bdi>{content.title}</bdi>
        </h2>
        <div className="actions">
          {one.id === saved.latest.id && (
            <button
              type="button"
              className="soft"
              onClick={firstClick(() => keepVersion(saved.series, { previous: one.id, content }))}
            >
              New version
            </button>
          )}
          <button
            type="button"
            className="soft"
            onClick={firstClick(() =>
              toDocument(
                one.id,
                asDocument(one, all),
                one.by?.actor === "Owner" ? undefined : wrote.says,
              ),
            )}
          >
            Make a document from this
          </button>
        </div>
      </div>
      <p className="ip-dim rule-under">
        {kind}, {moment(one.at)}. <Named text={`${wrote.says}.`} name={wrote.name ?? ""} />
      </p>
      <p className="rule-tells">
        This isn't one of your rules or documents, so agents don't get it with them. Hub keeps every
        version and never runs it.
      </p>
      {saved.versions.length > 1 && (
        <label className="saved-version">
          Version
          <select value={one.id} onChange={(e) => show(workflowRow(e.target.value))}>
            {[...saved.versions].reverse().map((version) => (
              <option key={version.id} value={version.id}>
                {versionLabel(version)}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="saved-text">{content.purpose}</p>
      <ol className="saved-steps">
        {content.steps.map((step, i) => {
          const skill = all.find((each) => each.id === step.skillId);
          return (
            <li key={i}>
              <h3>Step {i + 1}</h3>
              <p className="saved-text">{step.instruction}</p>
              <p className="saved-text">
                <b>What shows that it's done:</b> {step.evidence}
              </p>
              {step.gate && <p className="saved-gate">You have to approve this step.</p>}
              {skill && (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => show(workflowRow(skill.id))}
                >
                  Open {skill.content.title}, version {shortVersion(skill)}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

function NewVersion({
  saved,
  all,
  draft,
  plan,
  done,
}: {
  saved: SavedWorkflow;
  all: Definition[];
  draft: Draft;
  plan: SavePlan;
  done: (id: string, version: string) => void;
}) {
  const form = useId();
  const here = useIsHere();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { latest, series } = saved;
  const { kind } = latest;
  const newer = latest.id !== draft.previous;
  const change = (more: Partial<Draft>) => {
    setError("");
    keepVersion(series, { ...draft, ...more });
  };
  async function save() {
    if (busy) return;
    setBusy(true);
    const reply = await plan({
      ...{ type: "publish", kind },
      ...{ previous: draft.previous, content: draft.content },
    });
    setBusy(false);
    if (!reply.ok) return here.current && setError(reply.text);
    const { requestId, publication } = reply.entry;
    done(requestId, publication ? shortVersion(publication) : "");
  }
  return (
    <>
      <h2 tabIndex={-1}>
        New version of <bdi>{latest.content.title}</bdi>
      </h2>
      <form
        id={form}
        className="saved-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Steps
          all={all}
          kind={kind}
          value={draft.content}
          change={(content) => change({ content })}
        />
      </form>
      <InBar>
        <StopLine
          stop={
            newer
              ? {
                  text: `Version ${shortVersion(latest)} was saved while you were writing. What you typed is still here.`,
                  label: "Put mine after it",
                  show: () => change({ previous: latest.id }),
                }
              : undefined
          }
        />
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button type="submit" form={form} className="primary" aria-disabled={busy}>
            Save version
          </button>
          <button
            type="button"
            className="soft"
            data-free
            onClick={firstClick(() => keepVersion(series, undefined))}
          >
            Cancel
          </button>
        </div>
      </InBar>
    </>
  );
}
