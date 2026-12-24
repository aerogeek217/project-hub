import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { landed } from "../../packages/core/blockers";
import { itemKeys } from "../../packages/core/keys";
import { gist } from "../../packages/core/now";
import { servedBy, stageText } from "../../packages/core/project";
import { requirementKey } from "../../packages/core/requirements";
import type { Sends } from "../../packages/core/sends";
import { outOfPlan, ownersAway, trailOf } from "../../packages/core/trail";
import type { TriageCall } from "../../packages/core/triage";
import {
  type Advised,
  type AlsoRow,
  advised,
  alikeRows,
  alikeWords,
  alsoReported,
  answerEntry,
  awayWords,
  backEntry,
  backLeaves,
  backWords,
  callWords,
  canGoBack,
  changedWords,
  type DecidedRow,
  decidedRows,
  decidedWords,
  type EntryAnswered,
  type EntryRow,
  entriesShown,
  fromWords,
  heldWords,
  type LinkLeft,
  type Many,
  manyCalls,
  manyWords,
  mergeFinds,
  type Note,
  nameOf,
  ownByMany,
  ownWords,
  passedOn,
  putAwayHolds,
  type Running,
  readAgainWords,
  readOfEntry,
  restoreEntry,
  stuckByMany,
  stuckWords,
  type TriageDrafts,
  unsortedWords,
  waitsForOwner,
  waitsForWords,
  waitsWords,
} from "../../packages/core/triagePage";
import { entryNext, otherAnswer } from "../../packages/core/whatNext";
import { workspace } from "../../packages/core/work";
import { InBar, More } from "./AnswerForm";
import { useAnswerDesk } from "./Answers";
import { AlsoShown } from "./CheckShown";
import { BugPictures } from "./Pictures";
import { firstClick } from "./press";
import { OwnText, onePress, PlainText, Section, saving, useOpened } from "./Requests";
import { spot, useFocusKept, useHere } from "./Requirements";
import { Named, Parts, Said } from "./Said";
import { Config } from "./Settings";
import { age, ago } from "./time";
import { LateLine } from "./Waiting";
import { Line, NextStep, whatId } from "./WhatNext";
import type { Send } from "./WorkForm";

/**
 * Where the owner says what becomes of what is reported (H37, B64): the pane of an entry on the
 * the Inbox, its short list on the project's page and its line in the item's panel. What can
 * be answered and how it is said is in core. What an agent wrote is plain text in a marked block.
 */

/** An answer to take back: which entry it was on, and which of its answers it is. */
export type Undo = { project: string; item: string; answer: number | undefined };
/** What an answer led to, with the ways on from there. */
export type After = {
  text: string;
  /** The answers it was, while they can be undone. */
  undo?: Undo[];
  link?: LinkLeft & { project: string };
  /** The requirement it is about, to open from here. */
  requirement?: { id: string; key: string };
  /** Whether what came of it waits for the owner. */
  wait?: boolean;
};
/** Who it's from, after other words on the same line. */
const inLine = (from: string) => from.charAt(0).toLowerCase() + from.slice(1);

/**
 * Says at its end what an answer did. When another was told since it began, as while several are
 * being saved, that stays in front, so neither loses its words or its Undo.
 */
export function telling(desk: TriageDrafts<After>) {
  const had = desk.state().line;
  return (next: After) => {
    const since = desk.state().line;
    if (!since || since === had) return desk.say(next);
    const undo = [...(since.undo ?? []), ...(next.undo ?? [])];
    desk.say({
      ...since,
      ...next,
      text: `${since.text} ${next.text}`,
      ...(undo.length ? { undo } : {}),
    });
  };
}
/** The line that says what an answer did. It stays until the next one. */
export function AfterLine({
  after,
  undo,
  link,
  open,
}: {
  after: After | undefined;
  /** Not there while it can't be taken back. */
  undo: (() => void) | undefined;
  link: () => void;
  /** Opens the requirement it is about, where one can be. */
  open?: (id: string) => void;
}) {
  const { requirement } = after ?? {};
  return (
    <div className="triage-after">
      <small role="status" className="inbox-message" data-tone={after?.wait ? "wait" : undefined}>
        {after && <Said text={after.text} />}
      </small>
      {requirement && open && (
        <button type="button" className="text-link" onClick={() => open(requirement.id)}>
          Open {requirement.key}
        </button>
      )}
      {after?.undo && undo && (
        <button type="button" className="text-link" onClick={firstClick(undo)}>
          {after.undo.length > 1 ? `Undo all ${after.undo.length}` : "Undo"}
        </button>
      )}
      {after?.link && (
        <p>
          {after.link.words}{" "}
          <button type="button" className="text-link" onClick={firstClick(link)}>
            {after.link.label}
          </button>
        </p>
      )}
    </div>
  );
}
/** What came of something the owner did with an entry, and what the line after it says. */
type Settled = { sent: EntryAnswered; after: After };
/** Sends an answer. */
export async function settle(
  sends: Sends,
  project: Project,
  item: string,
  call: TriageCall,
  still: (p: Project) => boolean,
): Promise<Settled> {
  const sent = await answerEntry(sends, project, item, call, still);
  const link = sent.ok && sent.link;
  return {
    sent,
    after: {
      text: sent.text,
      ...(sent.ok ? { undo: [{ project: project.id, item, answer: sent.answer }] } : {}),
      ...(link ? { link: { ...link, project: project.id } } : {}),
    },
  };
}
/** Takes back one answer, and no later one. */
export async function putBack(
  sends: Sends,
  project: Project,
  { item, answer }: Omit<Undo, "project">,
): Promise<Settled> {
  const sent = await backEntry(sends, project, item, answer);
  return { sent, after: { text: sent.text } };
}
/** Takes back what an agent decided. */
export async function takeBack(
  sends: Sends,
  { project, item: { id }, undo, answer }: DecidedRow,
): Promise<Settled> {
  if (undo !== "restore") return putBack(sends, project, { item: id, answer });
  const sent = await restoreEntry(sends, id, answer);
  return { sent, after: { text: sent.text } };
}
/** What the bar says of an answer that failed once the owner was somewhere else. */
export const unsaved = (p: Project, item: string, text: string) => ({
  about: [itemKeys(p).get(item), workspace(p).items.get(item)?.title].filter(Boolean).join(": "),
  text,
  projectId: p.id,
  item,
  entry: true as const,
});
/** Links the work an entry was merged into to the requirements the entry was for. */
export async function linkOn(sends: Sends, link: LinkLeft): Promise<After> {
  const { to, add, done } = link;
  const sent = await sends.send(() => ({ action: { type: "cite", id: to, add } }));
  return { text: sent.ok ? done : sent.text };
}

/** What the owner has read of an entry. It stays in the pane until they ask for what is there now. */
type ReadEntry = {
  item: Item;
  also: AlsoRow[];
  advice: Advised | undefined;
  passed: ReturnType<typeof passedOn>;
  text: string;
  withAdvice: string;
};
const readNow = (p: Project, item: Item): ReadEntry => ({
  item,
  also: alsoReported(p, [item.id]),
  advice: advised(p, item),
  passed: passedOn(p, item),
  text: readOfEntry(p, item.id),
  withAdvice: readOfEntry(p, item.id, true),
});

/** One entry: what it says, what an agent suggests, and the owner's answer. */
export function EntryPane({
  project,
  row,
  now,
  note,
  keep,
  under,
  answer,
}: {
  project: Project;
  row: EntryRow;
  now: number;
  /** What the owner typed so far, kept while they look at another. */
  note: Note | undefined;
  keep: (note: Note | undefined) => void;
  /** An answer to it is on its way. */
  under: boolean;
  answer: (call: TriageCall, still: (p: Project) => boolean) => Promise<EntryAnswered | undefined>;
}) {
  const answers = useAnswerDesk();
  const id = useId();
  const [read, setRead] = useState(() => readNow(project, row.item));
  const [typed, type] = useState(note);
  const write = (text: string, on: ReadEntry) => {
    const next = text ? { text, read: on.withAdvice } : undefined;
    type(next);
    keep(next);
  };
  const [merging, setMerging] = useState(false);
  /** A reason is rarely wanted, so its field opens on demand, or with what they typed before. */
  const [saying, say] = useState(!!note);
  const { field, opener } = useOpened(saying);
  /** Why the last answer wasn't saved. It stays beside the buttons until the owner does something. */
  const [refused, refuse] = useState<Extract<EntryAnswered, { ok: false }>>();
  const heading = useRef<HTMLHeadingElement>(null);
  const { item, also, advice, passed } = read;
  const { mine, who } = row;
  const { review } = useContext(Config);
  const changed = readOfEntry(project, item.id, true) !== read.withAdvice;
  const near = alikeRows(project, item, new Date(now));
  const stuck = stuckWords(project, item);
  const own = ownWords(project, item);
  const waits = waitsWords(project, row);
  async function give(call: TriageCall, onAdvice = false) {
    const still = (p: Project) =>
      readOfEntry(p, item.id, onAdvice) === (onAdvice ? read.withAdvice : read.text);
    const said = typed?.text.trim();
    const sent = await answer({ ...call, ...(said ? { note: said } : {}) }, still);
    // What the owner had read stays, so the same button pressed again answers nothing new either.
    refuse(sent?.ok ? undefined : sent);
  }
  /** Shows what is there now, from its heading on. */
  function look() {
    const next = readNow(project, row.item);
    setRead(next);
    if (typed) write(typed.text, next);
    refuse(undefined);
    heading.current?.focus();
  }
  const { call } = advice ?? {};
  const ready: TriageCall = call ?? { outcome: "accept" };
  const next = entryNext(
    project,
    item,
    merging ? { outcome: "merge" } : ready,
    review,
    new Date(now),
  );
  const requirement = (
    <button
      type="button"
      className="text-link entry-becomes"
      onClick={firstClick(() =>
        answers.open(project.id, { requirementFrom: item.id, label: "Open" }),
      )}
    >
      Make it a requirement…
    </button>
  );
  const no = call && advice && otherAnswer(advice.by, mine ? undefined : who);
  const plain = (outcome: "accept" | "park" | "drop", refuses = false) =>
    // What an agent suggests stands first. With an epic to go under, a plain Accept is another answer.
    (call?.outcome !== outcome || call.under) && (
      <button
        type="button"
        // What isn't theirs yet asks nothing of them, so nothing there stands out.
        className={call || outcome !== "accept" || !waitsForOwner(row) ? "soft" : "primary"}
        data-answer={(!call && outcome === "accept") || undefined}
        data-refuse={refuses ? "focus" : undefined}
        aria-describedby={!call && outcome === "accept" ? `${id}-next` : undefined}
        onClick={firstClick(() => void give({ outcome }))}
      >
        {callWords(project, { outcome })}
      </button>
    );
  /** The answers, with what the one that stands ready does and why one would be stopped. */
  const rest = (
    <>
      {[...(own ? [own] : []), ...stuck].map((words) => (
        <p className="hint" key={words}>
          <Said text={words} />
        </p>
      ))}
      {refused && (
        <p className="req-spot entry-refused">
          <Said text={refused.changed ? changedWords : refused.text} />
          {refused.changed && (
            <>
              {" "}
              <button type="button" className="text-link" onClick={look}>
                Read it again
              </button>
            </>
          )}
        </p>
      )}
      {saying && (
        <label className="req-field">
          Why? (optional)
          <textarea
            ref={field}
            rows={2}
            value={typed?.text ?? ""}
            maxLength={4000}
            aria-describedby={`${id}-why`}
            onChange={(e) => write(e.target.value, read)}
          />
        </label>
      )}
      {saying && !no && !mine && (
        <p className="hint" id={`${id}-why`}>
          <Named text={`${who ?? "Whoever reported it"} will read this.`} name={who} />
        </p>
      )}
      <NextStep next={next} id={`${id}-next`} />
      <div className="actions entry-answers">
        {call && advice && (
          <span className="entry-suggested">
            <button
              type="button"
              className="primary"
              data-answer
              aria-describedby={`${id}-by ${id}-next`}
              onClick={firstClick(() => void give(call, true))}
            >
              <Said text={callWords(project, call)} />
            </button>
            <em id={`${id}-by`}>
              <bdi>{advice.by}</bdi> suggests this
            </em>
          </span>
        )}
        {/* No is another answer than the one suggested, and else it is Drop. */}
        {plain("accept", call?.outcome === "drop")}
        <button
          type="button"
          className="soft"
          aria-expanded={merging}
          onClick={onePress(() => setMerging(!merging))}
        >
          Merge…
        </button>
        {plain("park")}
        {plain("drop", true)}
      </div>
      {merging && (
        <MergeBox
          project={project}
          item={item}
          now={now}
          merge={(into) => void give({ outcome: "merge", into })}
          close={() => setMerging(false)}
        />
      )}
      {(no || !saying) && (
        <p className="entry-why" id={`${id}-why`}>
          {no && <Line is={no} />}{" "}
          {!saying && (
            <button
              type="button"
              className="text-link entry-reason"
              ref={opener}
              onClick={onePress(() => say(true))}
            >
              Add a reason
            </button>
          )}
        </p>
      )}
      <More>{requirement}</More>
    </>
  );
  return (
    <div className="req entry">
      <h2 tabIndex={-1} ref={heading} aria-describedby={whatId}>
        <bdi>{item.title}</bdi>
      </h2>
      {/* Once an answer was refused for it, that is said beside the buttons instead. */}
      {refused?.changed ? null : changed ? (
        <p className="req-spot">
          This has changed since you opened it.{" "}
          <button type="button" className="text-link" onClick={look}>
            Show it as it is now
          </button>
        </p>
      ) : (
        typed &&
        typed.read !== read.withAdvice && (
          <p className="req-spot">
            This has changed since you wrote your reason. Check that it still fits.
          </p>
        )
      )}
      {/* Who put it to them and why stays in view, whatever anyone has said since (B129). */}
      {passed ? (
        <div className="entry-advice">
          <p className="req-spot">
            <Named text={passed.words} name={passed.by} />
          </p>
          {passed.note && <PlainText text={passed.note} />}
        </div>
      ) : (
        waits && (
          <p className="req-spot">
            <Named text={waits.words} name={waits.by} />
          </p>
        )
      )}
      {advice && (
        <div className="entry-advice">
          <p className="req-spot">
            <Named text={advice.words} name={advice.by} />
          </p>
          {advice.note && <PlainText text={advice.note} />}
          {advice.gone && <p className="hint">{advice.gone}</p>}
        </div>
      )}
      {item.description &&
        (mine ? <OwnText text={item.description} /> : <PlainText text={item.description} />)}
      <BugPictures project={project} item={item.id} />
      <More>
        {servedBy(project, item).map((view) => (
          <p className="work-serves" key={view.record.id}>
            For{" "}
            <button
              type="button"
              className="text-link"
              onClick={() =>
                answers.open(project.id, { requirement: view.record.id, label: "Open" })
              }
            >
              <span className="key">{requirementKey(project, view)}</span>{" "}
              <bdi>{view.record.title}</bdi>
            </button>
          </p>
        ))}
      </More>
      <AlsoShown project={project} rows={also} />
      {near.length > 0 && (
        <Section title="This looks like">
          <ul className="entry-near" aria-label="This looks like">
            {near.map((one) => (
              <li key={one.id}>
                <span>
                  {one.key && <span className="key">{one.key}</span>} <bdi>{one.title}</bdi>
                  <small>{alikeWords[one.state]}</small>
                </span>
                {/* The one an agent suggests stands with the answers. */}
                {one.merges && !under && one.id !== call?.into && (
                  <button
                    type="button"
                    className="text-link"
                    onClick={firstClick(() => void give({ outcome: "merge", into: one.id }))}
                  >
                    <Said text={`Merge into ${nameOf(project, one.id)}`} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <More>
        {near.map(
          (one) =>
            one.why && (
              <Section key={one.id} title={<Said text={`About ${nameOf(project, one.id)}`} />}>
                <PlainText text={one.why} />
              </Section>
            ),
        )}
      </More>
      <InBar>{under ? saving : <div className="req-form">{rest}</div>}</InBar>
    </div>
  );
}

/** Finds what an entry is the same as. Choosing one merges it, and that can be undone. */
function MergeBox({
  project,
  item,
  now,
  merge,
  close,
}: {
  project: Project;
  item: Item;
  now: number;
  merge: (into: string) => void;
  close: () => void;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const { items } = workspace(project);
  const keys = itemKeys(project);
  const finds = mergeFinds(project, item, query, new Date(now));
  useEffect(() => input.current?.focus(), []);
  /** Escape closes the box and leaves the page where it is. */
  const leave = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    const opener = e.currentTarget
      .closest(".req-form")
      ?.querySelector<HTMLElement>("[aria-expanded]");
    close();
    opener?.focus();
  };
  return (
    <div className="req-linker">
      <label htmlFor={id}>What is it the same as?</label>
      <input
        id={id}
        ref={input}
        value={query}
        maxLength={160}
        autoComplete="off"
        placeholder="Number or title"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" || e.key === "ArrowDown") {
            e.preventDefault();
            list.current?.querySelector("button")?.focus();
          } else leave(e);
        }}
      />
      {finds.length ? (
        <ul className="req-finds" ref={list} aria-label="Merge into">
          {finds.map((one) => (
            <li key={one.id}>
              <button
                type="button"
                className="item-row"
                onKeyDown={leave}
                onClick={firstClick(() => merge(one.id))}
              >
                <small className="key">{keys.get(one.id)}</small>
                <span>{one.title}</span>
                <small className="tile-status">{awayWords(one) ?? stageText(one, items)}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint" role="status">
          {query.trim() ? "No open issue has these words." : "There's no other open issue here."}
        </p>
      )}
    </div>
  );
}

/** An entry that somebody else answered while the owner had it open, rather than another in its place. */
export function SettledPane({
  project,
  item,
  under,
  back,
}: {
  project: Project;
  item: Item;
  /** The owner's own answer, saved or on its way. */
  under: boolean;
  /** Takes back the answer that shows. */
  back: (answer: number | undefined) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const leaves = under ? undefined : backLeaves(project, item);
  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body)
      heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="req">
      <h2 tabIndex={-1} ref={heading}>
        <bdi>{item.title}</bdi>
      </h2>
      {under ? (
        saving
      ) : (
        <>
          <Decision project={project} item={item} />
          {canGoBack(project, item, new Date()) && (
            <>
              {leaves && (
                <p className="hint">
                  <Said text={leaves} />
                </p>
              )}
              <div className="actions">
                <button
                  type="button"
                  className="soft"
                  onClick={firstClick(() => back(trailOf(project, item.id)?.answer?.revision))}
                >
                  {backWords(project, item)}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
/** Who decided on something from triage, and why. */
function Decision({ project, item }: { project: Project; item: Item }) {
  const said = decidedWords(project, item.id);
  if (!said) return null;
  return (
    <>
      <p className="req-stopped">
        <Named text={said.words} name={said.by} />
      </p>
      {said.note && (said.by ? <PlainText text={said.note} /> : <OwnText text={said.note} />)}
    </>
  );
}

/** How many of those stand in the fold before the owner asks for the rest. */
const decidedShown = 10;
/**
 * What agents decided this week, behind a line to open (B64): the only place where the owner
 * would notice that a problem was wrongly dropped. It counts nowhere and is never amber.
 */
export function DecidedFold({
  projects,
  now,
  shown: [shown, show],
  under,
  undo,
  open,
}: {
  projects: readonly Project[];
  now: number;
  /** Whether it is open. The page keeps that, so it stays open while the list around it changes. */
  shown: readonly [boolean, (on: boolean) => void];
  /** Whether taking this one back is on its way. */
  under: (row: DecidedRow) => boolean;
  undo: (row: DecidedRow) => void;
  open: (row: DecidedRow) => void;
}) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const rows = useMemo(() => decidedRows(projects, new Date(now)), [projects, now]);
  // The button that showed the rest is gone, so the focus goes on to the first of them.
  useEffect(() => {
    if (all) list.current?.querySelectorAll<HTMLElement>(".entry-title")[decidedShown]?.focus();
  }, [all]);
  if (!rows.length) return null;
  return (
    <details className="decided" open={shown} onToggle={(e) => show(e.currentTarget.open)}>
      <summary>
        Decided by agents this week <span className="dim">({rows.length})</span>
      </summary>
      <ul ref={list} aria-label="Decided by agents this week">
        {(all ? rows : rows.slice(0, decidedShown)).map((row) => {
          const { said, project, title } = row;
          const back = row.undo === "restore" ? "Bring back" : "Put back";
          return (
            <li key={row.id}>
              <button type="button" className="text-link entry-title" onClick={() => open(row)}>
                <bdi>{title}</bdi>
              </button>
              <small>
                <Parts
                  parts={[
                    projects.length > 1 && project.title,
                    row.key && <span className="key">{row.key}</span>,
                    <Named key="from" text={inLine(row.from)} name={row.who} />,
                    ago(age(Date.parse(row.at), now)),
                  ]}
                />
              </small>
              <p>
                <Named text={said.words} name={said.by} />
              </p>
              {said.note && <PlainText text={said.note} max={[220, 4]} />}
              {(row.why ?? row.leaves) && (
                <small>
                  <Said text={row.why ?? row.leaves ?? ""} />
                </small>
              )}
              {row.undo &&
                (under(row) ? (
                  <small>Saving…</small>
                ) : (
                  <button
                    type="button"
                    className="text-link"
                    aria-label={`${back}: ${title}`}
                    onClick={firstClick(() => undo(row))}
                  >
                    {back}
                  </button>
                ))}
            </li>
          );
        })}
      </ul>
      {!all && rows.length > decidedShown && (
        <button type="button" className="text-link" onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      )}
    </details>
  );
}

/**
 * Answers for all the owner ticked, one after another. There is no Accept for many, since each
 * has to be read for that. The bar stands above the list while there is something to tick.
 */
export function ManyBar({
  rows,
  ticked,
  tickAll,
  running,
  answer,
}: {
  /** The reports and ideas of one project. */
  rows: EntryRow[];
  ticked: EntryRow[];
  tickAll: (on: boolean) => void;
  /** How far it is with those it is answering. */
  running: Running | undefined;
  answer: (what: Many) => void;
}) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const some = ticked.length > 0 && ticked.length < rows.length;
  useEffect(() => {
    if (box.current) box.current.indeterminate = some;
  }, [some]);
  // Said before the owner presses, since the list shows no more than the first line of each.
  const told = [...ownByMany(ticked), ...stuckByMany(ticked)];
  return (
    <fieldset className="many" aria-label="Several at once">
      <label>
        <input
          type="checkbox"
          ref={box}
          checked={rows.length > 0 && ticked.length === rows.length}
          disabled={!!running}
          onChange={() => tickAll(ticked.length < rows.length)}
        />
        Select all
      </label>
      {ticked.length > 0 && (
        <div className="actions">
          {(["advised", "park", "drop"] as const).map((what) => {
            const n = manyCalls(ticked, what).length;
            return (
              n > 0 && (
                <button
                  key={what}
                  type="button"
                  className="soft"
                  aria-disabled={!!running}
                  aria-describedby={told.length ? `${id}-told` : undefined}
                  onClick={firstClick(() => !running && answer(what))}
                >
                  {manyWords[what].button} ({n})
                </button>
              )
            );
          })}
        </div>
      )}
      {running ? (
        <small>
          Saving {Math.min(running.done + 1, running.of)} of {running.of}…
        </small>
      ) : (
        told.length > 0 && (
          <div className="hint" id={`${id}-told`}>
            {told.map((words) => (
              <p key={words}>
                <Said text={words} />
              </p>
            ))}
          </div>
        )
      )}
    </fieldset>
  );
}

/**
 * Triage on the project's page: the requirements agents propose, which are read whole here
 * (B62), and the first few reports and ideas. All of those are in the Inbox.
 */
export function TriageSection({
  project,
  rows,
  late,
  now,
  sends,
  heading,
  proposals,
  proposed,
  open,
  openAll,
  openItem,
  openNeed,
}: {
  project: Project;
  /** The reports and ideas of this project, in the order of the tab. */
  rows: EntryRow[];
  /** Those no coordinator has come for in more than a day. */
  late: EntryRow[];
  now: number;
  sends: Sends;
  /** Takes focus when the last row goes. */
  heading: RefObject<HTMLHeadingElement | null>;
  /** What agents propose. What came of an answer there is said here, as for the rest. */
  proposals: (say: (after: After) => void) => ReactNode;
  proposed: number;
  open: (row: EntryRow) => void;
  openAll: () => void;
  /** Opens some work on this page. */
  openItem: (item: string) => void;
  openNeed: (requirement: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [after, setAfter] = useState<After>();
  const [under, setUnder] = useState<ReadonlySet<string>>(new Set());
  /** Those that had changed when the owner answered them. They are read again before that counts. */
  const [stale, setStale] = useState<ReadonlySet<string>>(new Set());
  const answers = useAnswerDesk();
  const onPage = useHere();
  useFocusKept(box, () => heading.current);
  const mine = useMemo(() => [project], [project]);
  const decided = useState(false);
  const waiting = rows.filter(waitsForOwner);
  const others = rows.length - waiting.length;
  const count = waiting.length + proposed;
  async function save(item: string, answer: () => Promise<Settled>) {
    setUnder((had) => new Set(had).add(item));
    const { sent, after } = await answer();
    setUnder((had) => new Set([...had].filter((one) => one !== item)));
    setAfter(after);
    if (!sent.ok && !onPage.current) answers.tell(unsaved(sent.project, item, sent.text));
    return sent;
  }
  async function give(item: string, call: TriageCall, onAdvice = false) {
    if (stale.has(item)) return setAfter({ text: changedWords });
    const read = readOfEntry(project, item, onAdvice);
    const still = (p: Project) => readOfEntry(p, item, onAdvice) === read;
    const sent = await save(item, () => settle(sends, project, item, call, still));
    if (!sent.ok && sent.changed) setStale((had) => new Set(had).add(item));
  }
  return (
    <section
      className="project-triage"
      aria-labelledby="project-triage"
      data-wide={proposed > 0 || undefined}
    >
      <h2 id="project-triage" tabIndex={-1} ref={heading}>
        New bugs and ideas
        {count > 0 && (
          <span className="review-count" data-tone="wait">
            {count} to decide
          </span>
        )}
      </h2>
      <div ref={box}>
        <AfterLine
          after={after}
          undo={() => {
            for (const one of after?.undo ?? [])
              void save(one.item, () => putBack(sends, project, one));
          }}
          link={() => after?.link && void linkOn(sends, after.link).then(setAfter)}
          open={openNeed}
        />
        {proposals(setAfter)}
        {waiting.length > 0 && (
          <ul className="suggestions" aria-label="New bugs and ideas">
            {waiting.slice(0, entriesShown).map((row) => (
              <Entry
                key={row.id}
                row={row}
                now={now}
                under={under.has(row.item.id)}
                stale={stale.has(row.item.id)}
                give={(call, onAdvice) => void give(row.item.id, call, onAdvice)}
                open={() => open(row)}
              />
            ))}
          </ul>
        )}
        {waiting.length > entriesShown && (
          <button type="button" className="text-link" data-nav="triage-all" onClick={openAll}>
            See all {waiting.length}
          </button>
        )}
        {late.length > 0 ? (
          <LateLine rows={late} open={open} />
        ) : (
          others > 0 && (
            <p className="left-waiting">
              {unsortedWords(rows.filter((r) => !waitsForOwner(r)))}.{" "}
              <button type="button" className="text-link" data-nav="triage-rest" onClick={openAll}>
                See it
              </button>
            </p>
          )
        )}
        {!rows.length && !proposed && <p className="quiet">Nothing new.</p>}
        <DecidedFold
          projects={mine}
          now={now}
          shown={decided}
          under={(row) => under.has(row.item.id)}
          undo={(row) => void save(row.item.id, () => takeBack(sends, row))}
          open={(row) => openItem(row.item.id)}
        />
      </div>
    </section>
  );
}
/** One of the few on the project's page: what it is, and two answers, or the one an agent suggests with the way to the others. */
function Entry({
  row,
  now,
  under,
  stale,
  give,
  open,
}: {
  row: EntryRow;
  now: number;
  under: boolean;
  /** It had changed when the owner answered it. */
  stale: boolean;
  give: (call: TriageCall, onAdvice?: boolean) => void;
  open: () => void;
}) {
  const { project, item, title } = row;
  const advice = advised(project, item);
  const { call } = advice ?? {};
  const serves = servedBy(project, item).map((view) => requirementKey(project, view));
  const line = gist(item.description);
  const own = ownWords(project, item);
  return (
    <li data-row data-nav={spot.proposal(item.id)}>
      {/* Focus comes here and never to an answer, or a second Enter would give one unread. */}
      <button type="button" className="text-link entry-title" data-triage onClick={open}>
        <bdi>{title}</bdi>
      </button>
      <small>
        <Parts
          parts={[
            row.key && <span className="key">{row.key}</span>,
            <Named
              key="from"
              text={inLine(fromWords(row))}
              name={row.mine ? undefined : row.who}
            />,
            ago(age(Date.parse(row.since), now)),
            serves.length > 0 && `for ${serves.join(", ")}`,
          ]}
        />
      </small>
      {line && (
        <span className="entry-line">
          <bdi>{line}</bdi>
        </span>
      )}
      {advice && (
        <span className="entry-said">
          <Named text={advice.words} name={advice.by} />
        </span>
      )}
      {[...(own ? [own] : []), ...stuckWords(project, item)].map((words) => (
        <span className="entry-said" key={words}>
          <Said text={words} />
        </span>
      ))}
      {stale && <span className="entry-said">{readAgainWords}</span>}
      {under ? (
        <small>Saving…</small>
      ) : (
        <span className="decide">
          {call ? (
            <>
              {/* Another one when any of what was read changes, so no press goes from one to the next. */}
              <button
                key={readOfEntry(project, item.id, true)}
                type="button"
                className="soft"
                aria-label={`${callWords(project, call)}: ${title}`}
                onClick={firstClick(() => give(call, true))}
              >
                <Said text={callWords(project, call)} />
              </button>
              <button
                type="button"
                className="text-link"
                aria-label={`Answer ${title} differently`}
                onClick={open}
              >
                Answer differently
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="soft"
                aria-label={`Accept ${title}`}
                onClick={firstClick(() => give({ outcome: "accept" }))}
              >
                Accept
              </button>
              <button
                type="button"
                className="text-link"
                aria-label={`Drop ${title}`}
                onClick={firstClick(() => give({ outcome: "drop" }))}
              >
                Drop
              </button>
            </>
          )}
        </span>
      )}
    </li>
  );
}

/**
 * What was decided about an item in triage, in its panel, or that it was planned work and was put
 * away. Nothing for any other item, and what waits or is an idea has IdeaView.
 */
export function EntryStanding({
  project,
  item,
  send,
  select,
}: {
  project: Project;
  item: Item;
  send: Send;
  select: (id: string) => void;
}) {
  const answers = useAnswerDesk();
  const triage = (call: TriageCall) => () => void send({ type: "triage", id: item.id, ...call });
  const press = (label: string, act: () => void, soft = true) => (
    <button
      key={label}
      type="button"
      className={soft ? "soft" : "text-link"}
      onClick={firstClick(act)}
    >
      {label}
    </button>
  );
  const line = (words: string | undefined) =>
    words && (
      <p className="hint" key={words}>
        <Said text={words} />
      </p>
    );
  const back = canGoBack(project, item, new Date()) && [
    press(backWords(project, item), triage({ outcome: "back" })),
  ];
  if (outOfPlan(project, item)) {
    const { items } = workspace(project);
    const into = landed(item.id, items);
    const became = item.into?.type === "requirement" ? item.into.id : undefined;
    return (
      <div className="suggestion-row">
        <Decision project={project} item={item} />
        {back && line(backLeaves(project, item))}
        <div className="actions">
          {back}
          {into !== item.id && (
            <button type="button" className="text-link" onClick={firstClick(() => select(into))}>
              <Said text={`Open ${nameOf(project, into)}`} />
            </button>
          )}
          {became &&
            press(
              "Open the requirement",
              () => answers.open(project.id, { requirement: became, label: "Open" }),
              false,
            )}
        </div>
      </div>
    );
  }
  if (item.suggestion === "dismissed")
    return (
      <div className="suggestion-row">
        <p>
          {ownersAway(project, item.id) ? "You dropped this." : "This was dropped."} No agent works
          on it any more.
        </p>
        {putAwayHolds(project, item).map(line)}
        <div className="actions">
          {press("Bring back", () => void send({ type: "accept", id: item.id }))}
        </div>
      </div>
    );
  const accepted = back && trailOf(project, item.id)?.answer?.outcome === "accept";
  const held = [heldWords(project, item), ...waitsForWords(project, item)].filter(Boolean);
  if (!accepted && !held.length) return null;
  return (
    <div className="suggestion-row">
      {accepted && <Decision project={project} item={item} />}
      {held.map(line)}
      {accepted && line(backLeaves(project, item))}
      {accepted && <div className="actions">{back}</div>}
    </div>
  );
}
