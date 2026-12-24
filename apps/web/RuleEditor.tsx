import { useId, useRef, useState } from "react";
import {
  type RuleAbout,
  type RuleShown,
  type RuleSuggested,
  type RulesResult,
  type RulesState,
  type RuleText,
  ruleLimits,
} from "../../packages/contracts/rules";
import { fieldsOf, ruleChanges } from "../../packages/core/ruleChanges";
import { cleaned, isSet, noRules, onNow } from "../../packages/core/rules";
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
import { RuleBeside, RuleShownText } from "./RuleSaid";
import type { Rules } from "./rulesData";
import { Named } from "./Said";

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
  never: "What no agent may do, whatever a project or an issue says.",
  ask: "What an agent asks you about before it does it.",
  may: "What an agent can do by itself.",
  also: "Anything else that's short, such as the language to write in.",
  title: "",
  when: "One line. Agents see it in their list and go by it.",
  body: "",
};
const ownHints: Record<string, string> = {
  never: "You can add to what is never allowed, not take away from it.",
  ask: "This counts over the rules for every project.",
  may: "This counts over the rules for every project.",
};

export function RuleEditor({
  draft,
  change,
  now,
  shared,
  project,
  send,
  close,
  saved,
}: {
  draft: Draft;
  change: (next: Draft) => void;
  /** What counts by now. */
  now: RuleShown | undefined;
  /** The rules for every project, for those of one project. */
  shared: RuleText | undefined;
  project: string | undefined;
  send: Rules["send"];
  close: () => void;
  /** `another` is that the owner goes on with the next document. */
  saved: (reply: Extract<RulesResult, { ok: true }>, draft: Draft, another: boolean) => void;
}) {
  const id = useId();
  const { about, text, read, over, from } = draft;
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const here = useIsHere();
  const compared = useRef<HTMLDivElement>(null);
  const n = now?.n ?? 0;
  const newer = n !== read;
  const isNew = about.kind === "document" && !now;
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
        <button
          type="button"
          className="soft"
          aria-pressed={preview}
          onClick={() => setPreview(!preview)}
        >
          Preview
        </button>
      </div>
      {preview ? (
        <RuleShownText text={text} />
      ) : (
        <div className="rule-fields">
          {fieldsOf(text).map(({ name, label, text }) => field(name, label, text))}
          <p className="hint">Headings (#), lists (-) and tables (|) work here.</p>
        </div>
      )}
      {/* Below what they type in, so that nothing of it moves. */}
      {over && now && (
        <div className="rule-over" ref={compared} tabIndex={-1}>
          <p>
            This is what was saved in the meantime, beside what you typed. The parts you hadn't
            changed have the new text already.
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
            Take what's there now
          </button>
        </div>
      )}
      <InBar>
        <StopLine
          stop={
            newer
              ? {
                  text: "This was changed while you were writing. What you typed is still here.",
                  label: "Compare the two",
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
              {over ? "Save mine" : "Save"}
            </button>
            {isNew && !from && (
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
    ? "There's one hidden character in this text. It's left out when you save."
    : `There are ${hidden} hidden characters in this text. They're left out when you save.`;
