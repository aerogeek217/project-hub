import { useId, useRef, useState } from "react";
import {
  type RuleAbout,
  type RuleRole,
  type RuleShown,
  type RuleSuggested,
  type RulesResult,
  type RulesState,
  type RuleText,
  ruleLimits,
} from "../../packages/contracts/rules";
import { roleIn } from "../../packages/core/roleMessages";
import { fieldsOf, ruleChanges } from "../../packages/core/ruleChanges";
import { cleaned, isSet, noRules, onNow } from "../../packages/core/rules";
import { yesWaits } from "../../packages/core/rulesDesk";
import {
  hiddenIn,
  lengthSaid,
  shownAs,
  titleOf,
  wentWrong,
  wrongWith,
} from "../../packages/core/rulesPage";
import { InBar } from "./AnswerForm";
import { StopLine } from "./asRead";
import { keep, keptAs, useKept } from "./DiscussionForm";
import { useIsHere } from "./InboxPanes";
import { firstClick } from "./press";
import { RoleChoice } from "./RoleMessage";
import { RuleBeside, RuleShownText } from "./RuleSaid";
import type { Rules } from "./rulesData";
import { Named } from "./Said";
import { panelOf, Tabs, tabOf } from "./Tabs";

/** Where the owner writes their rules and documents (B156). What they typed stays until they save or cancel. */

export type Draft = {
  about: RuleAbout;
  text: RuleText;
  /** The version they had in front of them, 0 for none, and what that says. */
  read: number;
  base: RuleText;
  /** They have seen that another window saved a newer one, and are writing over it. */
  over?: true;
  /** The suggestion it began as, and whose that is. */
  from?: { id: string; by: string };
  note?: string;
  /** Whom the document is the message for once it is saved, where the owner has chosen that. */
  role?: RuleRole | null;
  /** The row Cancel goes back to, for a document that began somewhere else on the page. */
  back?: string;
  /** Whose words besides the owner's it began with, and where. */
  others?: { says: string; name?: string }[];
};
/** By the row of the page it was opened from, so the owner's own text and a suggested one don't meet. */
type Drafts = Record<string, Draft>;
const key = "rules:drafts";
const none: Drafts = {};
export const useDrafts = () => useKept<Drafts>(key, none)[0];
export function keepDraft(row: string, draft: Draft | undefined) {
  const { [row]: _had, ...others } = keptAs(key, none);
  keep(key, draft ? { ...others, [row]: draft } : others);
}
export const emptyText = (about: RuleAbout): RuleText =>
  about.kind === "document" ? { title: "", when: "", body: "" } : noRules();

export const suggestionRow = (id: string) => `suggestion:${id}`;
/** The owner writes on what an agent suggests, without what is hidden in it. `read` is what they saw. */
export function editSuggestion(one: RuleSuggested, state: RulesState, read: number) {
  const { id, by, about, text } = one;
  const base = shownAs(state, about)?.text ?? emptyText(about);
  keepDraft(suggestionRow(id), {
    ...{ about, text: cleaned(text).text, read, base },
    from: { id, by },
  });
}

const hints: Record<string, string> = {
  never: "What agents must never do, whatever a project or an issue says.",
  ask: "",
  may: "",
  also: "Anything else that's short, such as the language to write in.",
  title: "",
  when: "One line that tells agents when to open this document.",
  body: "",
};
const ownHints: Record<string, string> = {
  never: "You can add to your shared rules here, but not remove any.",
  ask: "This overrides any shared rule it conflicts with.",
  may: "This overrides any shared rule it conflicts with.",
};

export function RuleEditor({
  draft,
  change,
  state,
  now,
  shared,
  project,
  marks,
  more,
  send,
  close,
  confirm,
  saved,
}: {
  draft: Draft;
  state: RulesState;
  /** Whether a document can be marked as a message, which the browser demo has no use for. */
  marks: boolean;
  /** Whether the owner can go on with another new document from here. */
  more: boolean;
  change: (next: Draft) => void;
  /** What counts by now. */
  now: RuleShown | undefined;
  /** The rules for every project, for those of one project. */
  shared: RuleText | undefined;
  project: string | undefined;
  send: Rules["send"];
  close: () => void;
  /** To the list of what the owner has yet to confirm. */
  confirm: () => void;
  /** `another` is that the owner goes on with the next document. */
  saved: (reply: Extract<RulesResult, { ok: true }>, draft: Draft, another: boolean) => void;
}) {
  const id = useId();
  const { about, text, read, over, from } = draft;
  const [preview, setPreview] = useState(false);
  const tabs = useId();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const here = useIsHere();
  const compared = useRef<HTMLDivElement>(null);
  const n = now?.n ?? 0;
  const newer = n !== read;
  const isNew = about.kind === "document" && !now;
  const had = about.kind === "document" ? (roleIn(state, about.document) ?? null) : null;
  const role = draft.role === undefined ? had : draft.role;
  const length = lengthSaid(about, text);
  const hidden = hiddenIn(text);
  const type = (name: string, value: string) => {
    setError("");
    change({ ...draft, text: { ...text, [name]: value } as RuleText });
  };
  async function save(another = false) {
    if (busy) return;
    const wrong = wrongWith(about, text);
    if (wrong) return setError(wrong);
    setBusy(true);
    const reply = await send({
      ...{ type: "save", requestId: crypto.randomUUID(), about, text, read },
      ...(from ? { from: from.id } : {}),
      ...(from && draft.note?.trim() ? { note: draft.note } : {}),
      ...(role === had ? {} : { role }),
    });
    setBusy(false);
    if (reply.ok) return saved(reply, draft, another);
    // What was suggested is answered by now. The text is the owner's own from here on.
    if (reply.reason === "answered") {
      const { from: _from, ...mine } = draft;
      change(mine);
    }
    if (here.current) setError(wentWrong(reply));
  }
  const field = (name: string, label: string, value: string) => {
    const own = about.kind === "project";
    const above = own && shared && isSet(shared) ? shared[name as keyof typeof shared] : "";
    const hint = (own && ownHints[name]) || hints[name];
    const common = {
      ...{ id: `${id}-${name}`, name, value },
      ...(hint ? { "aria-describedby": `${id}-${name}-hint` } : {}),
    };
    return (
      <div className="rule-field" key={name}>
        <label htmlFor={`${id}-${name}`}>{label}</label>
        {hint && (
          <p className="hint" id={`${id}-${name}-hint`}>
            {hint}
          </p>
        )}
        {above && (
          <div className="rule-shared">
            <small>For every project</small>
            <p>{above}</p>
          </div>
        )}
        {name === "title" || name === "when" ? (
          <input
            {...common}
            maxLength={name === "title" ? ruleLimits.title : ruleLimits.when}
            onChange={(e) => type(name, e.target.value)}
          />
        ) : (
          <textarea
            {...common}
            rows={name === "body" ? 14 : 3}
            onChange={(e) => type(name, e.target.value)}
          />
        )}
      </div>
    );
  };
  const title = isNew && !from ? "New document" : titleOf(about, now?.text ?? text, project);
  return (
    <>
      <div className="rule-top">
        <h2 tabIndex={-1}>
          <bdi>{title}</bdi>
        </h2>
      </div>
      <Tabs
        id={tabs}
        label="Document"
        all={[
          ["write", "Write"],
          ["preview", "Preview"],
        ]}
        at={preview ? "preview" : "write"}
        choose={(tab) => setPreview(tab === "preview")}
      />
      {preview ? (
        <div role="tabpanel" id={panelOf(tabs, "preview")} aria-labelledby={tabOf(tabs, "preview")}>
          <RuleShownText text={text} />
        </div>
      ) : (
        <div
          className="rule-fields"
          role="tabpanel"
          id={panelOf(tabs, "write")}
          aria-labelledby={tabOf(tabs, "write")}
        >
          {!!draft.others?.length && (
            <div className="rule-warns">
              {draft.others.map(({ says, name }) => (
                <p key={says}>
                  <Named text={says} name={name} />
                </p>
              ))}
              <p>Read it before you save, because agents are told to follow your documents.</p>
            </div>
          )}
          {fieldsOf(text).map(({ name, label, text }) => field(name, label, text))}
          <p className="hint">Headings (#), lists (-) and tables (|) work here.</p>
          {marks && about.kind === "document" && !from && (
            <RoleChoice
              state={state}
              document={about.document}
              value={role}
              choose={(role) => change({ ...draft, role })}
            />
          )}
        </div>
      )}
      {/* Below what they type in, so that nothing of it moves. */}
      {over && now && (
        <div className="rule-over" ref={compared} tabIndex={-1}>
          <p>
            Here's the latest version next to yours. The parts you hadn't changed are already up to
            date.
          </p>
          <RuleBeside
            fields={ruleChanges(now.text, text).fields}
            sides={["Now", "What you typed"]}
          />
          <button
            type="button"
            className="soft"
            onClick={() => {
              const { over: _over, ...mine } = draft;
              change({ ...mine, text: now.text });
            }}
          >
            Use latest version
          </button>
        </div>
      )}
      <InBar>
        <StopLine
          stop={
            newer
              ? {
                  text: "This was changed while you were writing. What you typed is still here.",
                  label: "Compare",
                  show: () => {
                    if (!now) return;
                    const mine = onNow(draft.base, text, now.text);
                    change({ ...draft, text: mine, read: n, base: now.text, over: true });
                    setError("");
                    setTimeout(() => {
                      compared.current?.focus({ preventScroll: true });
                      compared.current?.scrollIntoView({ block: "start" });
                    });
                  },
                }
              : from && yesWaits(state, about)
                ? {
                    text: "Confirm your rules first. What you typed will still be here.",
                    label: "Show changes",
                    show: confirm,
                  }
                : undefined
          }
        />
        <div className="req-form">
          {error && <p role="alert">{error}</p>}
          {hidden > 0 && <p className="ip-dim">{leftOutSoon(hidden)}</p>}
          {from && (
            <label className="req-field">
              <span>
                <Named text={`Note for ${from.by} (optional)`} name={from.by} />
              </span>
              <textarea
                rows={1}
                maxLength={ruleLimits.note}
                value={draft.note ?? ""}
                onChange={(e) => change({ ...draft, note: e.target.value })}
              />
            </label>
          )}
          <div className="actions">
            <button
              type="button"
              className="primary"
              data-answer
              aria-disabled={busy}
              onClick={firstClick(() => void save())}
            >
              {over ? "Keep my version" : "Save"}
            </button>
            {isNew && more && (
              <button
                type="button"
                className="soft"
                aria-disabled={busy}
                onClick={firstClick(() => void save(true))}
              >
                Save and add another
              </button>
            )}
            <button type="button" className="soft" data-free onClick={firstClick(close)}>
              Cancel
            </button>
            <span className="rule-length" data-over={length.over || undefined}>
              {length.says}
            </span>
          </div>
        </div>
      </InBar>
    </>
  );
}
const leftOutSoon = (hidden: number) =>
  hidden === 1
    ? "This text has one hidden character. Hub will remove it when you save."
    : `This text has ${hidden} hidden characters. Hub will remove them when you save.`;
