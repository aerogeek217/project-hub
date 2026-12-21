import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { requestLimits, textLimits } from "../../packages/contracts/requests";
import type { Item } from "../../packages/contracts/work";
import {
  answerAction,
  bugTitle,
  cleaned,
  type Draft,
  dismissAction,
  failAction,
  followUpLines,
  passAction,
  wentWords,
} from "../../packages/core/answers";
import {
  type AgentReviewRow,
  type CheckText,
  checkText,
  concernSentence,
  foundBugs,
  sentBy,
  settledWords,
} from "../../packages/core/checks";
import { decisionWords } from "../../packages/core/focus";
import { clip } from "../../packages/core/index";
import { itemKeys } from "../../packages/core/keys";
import { heldQuestion, openOn, type Request, requests } from "../../packages/core/requests";
import { workspace } from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { copyText } from "./copy";
import { age, ago } from "./time";

/**
 * The owner's request pages (ADR 0044, B60): a question to answer, delivered
 * work to check, an agent's review to look in on, and a request that ended.
 * Everything an agent wrote is plain text in a marked block or in quotation
 * marks, never Markdown, a link or a button, so it can't pass for Hub's own
 * words. What the owner needs to decide stands out; the rest is folded.
 */

/** How much of an agent's text shows before Show all. */
const shown = 600;
/** The same for an option's case, which has to be read beside the others. */
const caseShown = 220;

/** An agent's text as it was written: no Markdown, links or images. */
export function PlainText({ text, max = shown }: { text: string; max?: number }) {
  const [all, setAll] = useState(false);
  const long = text.length > max * 1.2;
  return (
    <span className="req-said">
      <span className="req-text">{long && !all ? `${clip(text, max).trimEnd()}…` : text}</span>
      {long && (
        <button
          type="button"
          className="text-link"
          aria-expanded={all}
          onClick={(e) => {
            // Inside an option's label, showing more must not choose it.
            e.preventDefault();
            setAll(!all);
          }}
        >
          {all ? "Show less" : "Show all"}
        </button>
      )}
    </span>
  );
}

/** Where to get a build, as text to copy. Hub never opens or runs it, and never links it. */
export function CopyText({ text, label }: { text: string; label: string }) {
  const [said, say] = useState("");
  return (
    <div className="req-copy">
      <code>{text}</code>
      <button
        type="button"
        className="soft"
        aria-label={`Copy ${label}`}
        onClick={() => say(copyText(text) ? "Copied" : "Couldn't copy. Select the text instead.")}
      >
        Copy
      </button>
      <small role="status">{said}</small>
    </div>
  );
}

/** The draft for a request: this pane's copy, kept by the window as it changes. */
function useDraft(p: Project, r: Request) {
  const answers = useAnswerDesk();
  const [draft, set] = useState<Draft>(() => answers.draft(p, r));
  return [
    draft,
    (patch: Partial<Draft>) => {
      const next = { ...draft, ...patch };
      set(next);
      answers.keep(r.id, next);
    },
  ] as const;
}
/** Send an answer, or say why it can't go. */
function useGive(p: Project, r: Request) {
  const answers = useAnswerDesk();
  const [error, setError] = useState("");
  const state = answers.of(r.id)?.state;
  return {
    under: state === "waiting" || state === "sending" || answers.savedHere(r.id),
    give(action: Parameters<typeof answers.give>[2]) {
      setError(
        answers.give(p, r, action) === "invalid"
          ? "This answer is too long to save. Shorten it and try again."
          : "",
      );
    },
    alert: error ? <p role="alert">{error}</p> : null,
  };
}
const saving = <p className="req-saving">Your answer is being saved.</p>;
/** Focus follows a form: its first field as it opens, and the button that opened it on Cancel. */
function useOpened(open: boolean) {
  const field = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const before = useRef(open);
  useEffect(() => {
    if (open !== before.current) (open ? field : opener).current?.focus();
    before.current = open;
  }, [open]);
  return { field, opener };
}

function Meta({ parts }: { parts: (string | null | undefined)[] }) {
  return <p className="req-meta">{parts.filter(Boolean).join(" · ")}</p>;
}
type PaneProps = {
  project: Project;
  request: Request;
  item: Item;
  /** How long it has waited, such as "10 min". */
  when: string;
  open: () => void;
};

/** A question: what is asked, the choices, what happens otherwise, and the answer. */
export function DecidePane({ project, request: r, item, when, open }: PaneProps) {
  const id = useId();
  const [draft, update] = useDraft(project, r);
  const { under, give, alert } = useGive(project, r);
  const dismissing = draft.form === "dismiss";
  const dismissal = useOpened(dismissing);
  const d = r.raise.decide;
  if (!d) return null;
  const who = r.by.agent ?? "An agent";
  const key = itemKeys(project).get(item.id) ?? "";
  const why = cleaned(draft.why ?? "");
  const ready = d.options.length ? draft.choice !== undefined : !!why;
  return (
    <div className="req">
      <p className="req-kind">{who} asks</p>
      <h2 tabIndex={-1}>{d.question}</h2>
      <Meta parts={[`${key} ${item.title}`.trim(), project.title, ago(when)]} />
      {item.heldFor === r.id && (
        <p className="req-stopped">{key || "This work"} is stopped until you answer.</p>
      )}
      {d.why && (
        <Section title={`${who}'s reason`}>
          <PlainText text={d.why} />
        </Section>
      )}
      {under ? (
        saving
      ) : (
        <form
          className="req-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (dismissing) give(dismissAction(r, draft.dismissal));
            else if (ready) give(answerAction(r, draft, crypto.randomUUID()));
          }}
        >
          {d.options.length > 0 && (
            <fieldset className="req-options">
              <legend>Your choice</legend>
              {d.options.map((o, i) => (
                <label key={o.title + String(i)} className="req-option">
                  <input
                    type="radio"
                    name={`${id}-choice`}
                    data-answer={i === (draft.choice ?? 0) || undefined}
                    checked={draft.choice === i}
                    onChange={() => update({ choice: i })}
                    aria-labelledby={`${id}-${i}`}
                    aria-describedby={`${id}-${i}-pick ${id}-${i}-case`}
                  />
                  <span className="req-option-head">
                    <span className="req-option-title" id={`${id}-${i}`}>
                      {o.title}
                    </span>
                    {d.recommend === i && (
                      <em className="req-pick" id={`${id}-${i}-pick`}>
                        {who} suggests this
                      </em>
                    )}
                  </span>
                  <span className="req-case" id={`${id}-${i}-case`}>
                    {(["for", "against", "effort"] as const).map(
                      (side) =>
                        o[side] && (
                          <span key={side} className="req-side">
                            <b>{{ for: "For", against: "Against", effort: "Effort" }[side]}</b>
                            <PlainText text={o[side]} max={caseShown} />
                          </span>
                        ),
                    )}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="req-default">
            <b>If you don't answer</b>
            <PlainText text={d.fallback} />
          </div>
          {dismissing ? (
            <>
              <label className="req-field">
                Note for {who} (optional)
                <textarea
                  ref={dismissal.field}
                  maxLength={textLimits.note}
                  value={draft.dismissal ?? ""}
                  onChange={(e) => update({ dismissal: e.target.value })}
                />
              </label>
              <div className="actions">
                <button type="submit" className="primary">
                  Dismiss question
                </button>
                <button type="button" onClick={() => update({ form: undefined })}>
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <>
              <label className="req-field">
                {d.options.length ? "Why (optional)" : "Your answer"}
                <textarea
                  data-answer={!d.options.length || undefined}
                  maxLength={textLimits.note}
                  value={draft.why ?? ""}
                  onChange={(e) => update({ why: e.target.value })}
                />
              </label>
              <div className="actions">
                <button type="submit" className="primary" disabled={!ready}>
                  Answer
                </button>
                <button
                  type="button"
                  className="soft"
                  data-refuse
                  ref={dismissal.opener}
                  onClick={() => update({ form: "dismiss" })}
                >
                  Dismiss…
                </button>
              </div>
              {d.options.length > 0 && (
                <p className="hint">None of these? Dismiss it with a note.</p>
              )}
            </>
          )}
          {alert}
        </form>
      )}
      <Open label={key || item.title} open={open} />
    </div>
  );
}

function Open({ label, open }: { label: string; open: () => void }) {
  return (
    <button type="button" className="text-link req-open" onClick={open}>
      Open {label}
    </button>
  );
}
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="req-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** What a check says: what changed, how to try it and what to expect, then the rest, folded. */
function CheckBody({ text, who }: { text: CheckText; who: string }) {
  const more = (
    [
      ["Evidence", text.evidence],
      ["Checks run", text.checks],
      ["What's left", text.remaining],
      ["Version", text.candidate],
    ] as const
  ).filter(([, said]) => said);
  const note = text.reviewed?.note;
  const bare = !text.changed && !text.test && !text.expected && !text.build;
  return (
    <>
      {bare && <p className="req-meta">Nobody said what changed or how to test it.</p>}
      {text.changed && (
        <Section title="What changed">
          <PlainText text={text.changed} />
        </Section>
      )}
      {text.test && (
        <Section title="How to test">
          <PlainText text={text.test} />
        </Section>
      )}
      {text.expected && (
        <Section title="What you should see">
          <PlainText text={text.expected} />
        </Section>
      )}
      {text.build && (
        <Section title="Where to get it">
          <CopyText text={text.build} label="where to get it" />
        </Section>
      )}
      {/* Before and after images (B61) and the pull request's checks (B67) go here. */}
      {(more.length > 0 || note) && (
        <details className="req-more">
          <summary>More from {more.length ? who : text.reviewed?.by}</summary>
          {more.map(([title, said]) => (
            <Section key={title} title={title}>
              <PlainText text={said ?? ""} />
            </Section>
          ))}
          {note && (
            <Section
              title={`${text.reviewed?.by === "you" ? "Your" : `${text.reviewed?.by}'s`} note`}
            >
              <PlainText text={note} />
            </Section>
          )}
        </details>
      )}
    </>
  );
}

/** Work to check: what an agent delivered, how to try it, and Pass or Fail. */
export function VerifyPane({ project, request: r, item, when, open }: PaneProps) {
  const who = sentBy(project, r) ?? "An agent";
  const key = itemKeys(project).get(item.id);
  const concerns = concernSentence(project, r);
  return (
    <div className="req">
      <p className="req-kind">Check this work</p>
      <h2 tabIndex={-1}>
        {key && <span className="key">{key}</span>} {item.title}
      </h2>
      <Meta parts={[who, project.title, ago(when)]} />
      {concerns && <p className="req-concerns">{concerns}</p>}
      <CheckBody text={checkText(project, r)} who={who} />
      <VerifyAnswer project={project} request={r} item={item} />
      <Open label={key ?? item.title} open={open} />
    </div>
  );
}

/** Pass, Pass with follow-ups or Fail, with the bugs earlier checks found. */
export function VerifyAnswer({
  project,
  request: r,
  item,
}: Pick<PaneProps, "project" | "request" | "item">) {
  const [draft, update] = useDraft(project, r);
  const { under, give, alert } = useGive(project, r);
  const failing = draft.form === "fail";
  const adding = draft.form === "followUps";
  const wrong = useOpened(failing);
  const ups = useOpened(adding);
  const keys = itemKeys(project);
  const key = keys.get(item.id) ?? "this work";
  const bugs = foundBugs(project, r);
  const left = new Set(draft.leave);
  const titles = followUpLines(draft.followUps ?? "");
  const many = titles.length > requestLimits.followUps;
  const bug = cleaned(draft.bug ?? "") || bugTitle(draft.wrong ?? "");
  const worker = item.worker?.name;
  const cancel = (
    <button type="button" onClick={() => update({ form: undefined })}>
      Cancel
    </button>
  );
  if (under) return saving;
  const pass = (followUps: string[]) =>
    give(
      passAction(
        r,
        followUps.map((title) => ({ id: crypto.randomUUID(), title })),
        bugs.open.filter((b) => !left.has(b.id)).map((b) => b.id),
      ),
    );
  return (
    <form
      className="req-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (failing) {
          const note = cleaned(draft.wrong ?? "");
          if (note) give(failAction(r, note, { id: crypto.randomUUID(), title: bugTitle(bug) }));
        } else if (!item.hold && !many) pass(adding ? titles : []);
      }}
    >
      {(bugs.fixed.length > 0 || (!failing && bugs.open.length > 0)) && (
        <fieldset className="req-bugs">
          <legend>Bugs from your last check</legend>
          {bugs.fixed.map((b) => (
            <p key={b.id}>
              <span className="key">{keys.get(b.id)}</span> {b.title} · Fixed
            </p>
          ))}
          {!failing &&
            bugs.open.map((b) => (
              <label key={b.id}>
                <input
                  type="checkbox"
                  checked={!left.has(b.id)}
                  onChange={(e) =>
                    update({
                      leave: e.target.checked
                        ? [...left].filter((one) => one !== b.id)
                        : [...left, b.id],
                    })
                  }
                />
                <span>
                  Close {keys.get(b.id)} too · {b.title}
                </span>
              </label>
            ))}
        </fieldset>
      )}
      {item.hold && (
        <p className="req-stopped">
          {item.heldFor
            ? `${key} waits for your decision, so it can't be passed yet. Answer the question first.`
            : `${key} is on hold, so it can't be passed. Lift the hold first.`}
        </p>
      )}
      {failing ? (
        <>
          <label className="req-field">
            What went wrong
            <textarea
              ref={wrong.field}
              required
              maxLength={textLimits.note}
              value={draft.wrong ?? ""}
              onChange={(e) => update({ wrong: e.target.value })}
            />
          </label>
          <label className="req-field">
            Bug title
            <input
              maxLength={160}
              value={draft.bug ?? bugTitle(draft.wrong ?? "")}
              onChange={(e) => update({ bug: e.target.value })}
            />
          </label>
          <p className="hint">
            Sends {key} back{worker ? ` to ${worker}` : ""} and files a bug.
          </p>
          <div className="actions">
            <button type="submit" className="danger" disabled={!cleaned(draft.wrong ?? "")}>
              Fail and send back
            </button>
            {cancel}
          </div>
        </>
      ) : adding ? (
        <>
          <label className="req-field">
            Follow-ups, one per line
            <textarea
              ref={ups.field}
              value={draft.followUps ?? ""}
              onChange={(e) => update({ followUps: e.target.value })}
            />
          </label>
          <p className="hint">
            {many
              ? `Up to ${requestLimits.followUps} at a time. You have ${titles.length}.`
              : "Each becomes a new item beside this one."}
          </p>
          <div className="actions">
            <button
              type="submit"
              className="primary"
              disabled={!titles.length || many || !!item.hold}
            >
              Pass and add {titles.length > 1 ? `${titles.length} follow-ups` : "follow-up"}
            </button>
            {cancel}
          </div>
        </>
      ) : (
        <div className="actions">
          <button type="submit" className="primary" data-answer disabled={!!item.hold}>
            Pass
          </button>
          <button
            type="button"
            className="soft"
            disabled={!!item.hold}
            ref={ups.opener}
            onClick={() => update({ form: "followUps" })}
          >
            Pass with follow-ups…
          </button>
          <button
            type="button"
            className="soft"
            data-refuse
            ref={wrong.opener}
            onClick={() => update({ form: "fail" })}
          >
            Fail…
          </button>
        </div>
      )}
      {alert}
    </form>
  );
}

/** Work an agent is reviewing: the same text, with nothing to answer. */
export function AgentReviewPane({
  row,
  when,
  open,
}: {
  row: AgentReviewRow;
  when: string;
  open: () => void;
}) {
  const { project, item, key, request, reviewer, requester } = row;
  return (
    <div className="req">
      <p className="req-kind">In review by {reviewer}</p>
      <h2 tabIndex={-1}>
        {key && <span className="key">{key}</span>} {item.title}
      </h2>
      <Meta
        parts={[
          requester,
          project.title,
          when && `Waiting ${when === "just now" ? "since just now" : when}`,
        ]}
      />
      <p className="req-stopped">{reviewer} is reviewing this. Nothing for you to do.</p>
      {request && <CheckBody text={checkText(project, request)} who={requester ?? "the agent"} />}
      <p className="hint">
        If {reviewer} never gets to it, open it and accept or return it yourself.
      </p>
      <Open label={key ?? item.title} open={open} />
    </div>
  );
}

/**
 * The request the owner had open, when it ended or left the list while they
 * were on it. Saying so beats putting another request under their hands.
 */
export function EndedPane({
  project,
  request: r,
  open,
}: {
  project: Project;
  request: Request;
  open: () => void;
}) {
  const answers = useAnswerDesk();
  const item = workspace(project).items.get(r.on);
  const key = itemKeys(project).get(r.on);
  const { text, next } = wentWords(project, r);
  const draft = answers.peek(r.id);
  const kept = [draft?.why, draft?.dismissal, draft?.wrong, draft?.followUps]
    .map((one) => cleaned(one ?? ""))
    .filter(Boolean)
    .join("\n\n");
  const state = answers.of(r.id)?.state;
  // Settled by the owner's own answer, perhaps: the window finds out in a moment.
  const under = state === "waiting" || state === "sending";
  const heading = useRef<HTMLHeadingElement>(null);
  // The field that had focus is gone with its request.
  useEffect(() => {
    if (under) return;
    if (!document.activeElement || document.activeElement === document.body)
      heading.current?.focus({ preventScroll: true });
  }, [under]);
  return (
    <div className="req">
      <p className="req-kind">{r.kind === "decide" ? "Question" : "Check"}</p>
      <h2 tabIndex={-1} ref={heading}>
        {r.raise.decide?.question ?? (
          <>
            {key && <span className="key">{key}</span>} {item?.title}
          </>
        )}
      </h2>
      {under ? (
        saving
      ) : (
        <p className="req-stopped">
          {text}
          {kept && next ? " Your note is kept." : ""}
        </p>
      )}
      {under ? null : next ? (
        <div className="actions">
          <button
            type="button"
            className="primary"
            onClick={() => answers.open(project.id, { request: next, label: "Open the new check" })}
          >
            Open the new check
          </button>
        </div>
      ) : (
        kept && (
          <Section title="Your note">
            <CopyText text={kept} label="your note" />
          </Section>
        )
      )}
      <Open label={key ?? item?.title ?? "the work"} open={open} />
    </div>
  );
}

/** Settled requests shown in an item's panel before Show all. */
const settledShown = 5;
const kindWords = { decide: "Question", verify: "Check", review: "Agent review" } as const;

/** A question that holds work: said in amber, asked in the agent's words, with a way to answer. */
export function DecisionHold({
  project,
  item,
  lift,
  busy,
}: {
  project: Project;
  item: Item;
  lift: () => void;
  busy?: boolean;
}) {
  const answers = useAnswerDesk();
  const question = heldQuestion(project, item);
  if (!question || !item.heldFor) return null;
  const request = item.heldFor;
  return (
    <div className="decision-hold">
      <p data-tone="wait">{decisionWords}</p>
      <PlainText text={question} />
      <div className="actions">
        <button
          type="button"
          className="primary"
          data-nav={`answer:${item.id}`}
          onClick={() => answers.open(project.id, { request, label: "Answer" })}
        >
          Answer
        </button>
        <button type="button" disabled={busy} onClick={lift}>
          Lift hold
        </button>
      </div>
    </div>
  );
}

/**
 * The requests on an item, in its panel: the open ones, with a way to answer
 * each, then how the last ones went. An open check is passed or failed right
 * here, by the same buttons and with the same Undo as on its own page. The
 * question that holds the work has its place above, in `DecisionHold`.
 */
export function ItemRequests({
  project,
  item,
  now,
}: {
  project: Project;
  item: Item;
  now: number;
}) {
  const answers = useAnswerDesk();
  const [all, setAll] = useState(false);
  const here = [...requests(project).values()].filter((r) => r.on === item.id);
  const open = here.filter((r) => !r.resolution && r.id !== item.heldFor);
  const settled = here
    .filter((r) => r.resolution)
    .sort((a, b) => (b.resolution?.revision ?? 0) - (a.resolution?.revision ?? 0));
  if (!open.length && !settled.length) return null;
  const row = (r: Request) => {
    const who = r.kind === "decide" ? r.by.agent : sentBy(project, r);
    const when = ago(age(Date.parse(r.resolution?.at ?? r.at), now));
    return (
      <li key={r.id}>
        <div className="item-request">
          <div>
            <span className="req-kind">{kindWords[r.kind]}</span>
            {r.raise.decide && <PlainText text={r.raise.decide.question} />}
            <small>
              {[who, when].filter(Boolean).join(" · ")} ·{" "}
              <span data-tone={!r.resolution && !r.for ? "wait" : undefined}>
                {settledWords(r)}
              </span>
            </small>
          </div>
          {!r.resolution && (
            <button
              type="button"
              className="soft"
              data-nav={`request:${r.id}`}
              aria-label={`Open the ${kindWords[r.kind].toLowerCase()}`}
              onClick={() => answers.open(project.id, { request: r.id, label: "Open" })}
            >
              Open
            </button>
          )}
        </div>
        {!r.resolution && r.kind === "verify" && (
          <VerifyAnswer project={project} request={r} item={item} />
        )}
      </li>
    );
  };
  return (
    <section className="item-requests" aria-label="Requests on this item">
      <h3>Requests</h3>
      <ul>
        {open.map(row)}
        {(all ? settled : settled.slice(0, settledShown)).map(row)}
      </ul>
      {settled.length > settledShown && (
        <button type="button" className="text-link" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${settled.length} settled`}
        </button>
      )}
    </section>
  );
}

/** The owner's open check on an item, which only Pass and Fail settle. */
export const openCheck = (project: Project, item: Item) =>
  openOn(project, item).find((r) => r.kind === "verify");
