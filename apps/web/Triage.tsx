import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { decidedNow } from "../../packages/core/agentsStill";
import { callOf, countToward } from "../../packages/core/becomes";
import { landed } from "../../packages/core/blockers";
import { itemKeys } from "../../packages/core/keys";
import { changedBy, lastByAgent } from "../../packages/core/newer";
import { servedBy } from "../../packages/core/project";
import { requirementKey } from "../../packages/core/requirements";
import type { Sends } from "../../packages/core/sends";
import { takenIn } from "../../packages/core/tiers";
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
  backEntry,
  backLeaves,
  backWords,
  canGoBack,
  changedWords,
  type DecidedRow,
  decidedRows,
  decidedWords,
  type EntryAnswered,
  type EntryRow,
  heldWords,
  type LinkLeft,
  type Many,
  manyCalls,
  manyWords,
  type Note,
  nameOf,
  ownByMany,
  ownWords,
  passedOn,
  putAwayHolds,
  type Running,
  readOfEntry,
  restoreEntry,
  stuckByMany,
  stuckWords,
  waitsForOwner,
  waitsForWords,
  waitsWords,
} from "../../packages/core/triagePage";
import { awayWhy, putAway } from "../../packages/core/undo";
import { givenBy } from "../../packages/core/undoDesk";
import { workspace } from "../../packages/core/work";
import { InBar, More, useInSheet } from "./AnswerForm";
import { type Told, useAnswerDesk } from "./Answers";
import { NewMark, StopLine } from "./asRead";
import { AlsoShown } from "./CheckShown";
import { IssueText } from "./IssueText";
import { BugPictures } from "./Pictures";
import { firstClick } from "./press";
import { OwnText, onePress, PlainText, Section, saving, useOpened } from "./Requests";
import { Named, Parts, Said, Wrote } from "./Said";
import { useNames } from "./Settings";
import { age, ago } from "./time";
import { LastAnswer, useLastAnswer } from "./Undo";
import { whatId } from "./WhatNext";
import type { Send } from "./WorkForm";
import { WorkOnThis } from "./WorkOnThis";

/**
 * Where the owner says what becomes of what is reported (H37, B64): the pane of an entry in the
 * Inbox and its line in the item's panel. What can be answered and how it is said is in core.
 * What an agent wrote is plain text in a marked block.
 */

/** What a page says at its end: what came of something the owner did there. */
export type After = { text: string };
/** Who it's from, after other words on the same line. */
const inLine = (from: string) => from.charAt(0).toLowerCase() + from.slice(1);

/** The line that says so. It stays until the next one. */
export const AfterLine = ({ after }: { after: After | undefined }) => (
  <div className="triage-after">
    <small role="status" className="inbox-message">
      {after && <Said text={after.text} />}
    </small>
  </div>
);
/** What came of something the owner did with an entry, and what the bar says of it. */
type Settled = { sent: EntryAnswered; after: Pick<Told, "text" | "given" | "more"> };
/** Sends an answer. All it takes goes back as one. */
export async function settle(
  sends: Sends,
  project: Project,
  item: string,
  call: TriageCall,
  still: (p: Project) => boolean,
): Promise<Settled> {
  const part = crypto.randomUUID();
  const one = sends.asOne(part);
  const sent = await answerEntry(one, project, item, call, still);
  if (!sent.ok) return { sent, after: { text: sent.text } };
  // An epic with one requirement is chosen with the same words here as in the panel (B153).
  const counts =
    call.outcome === "accept"
      ? await countToward(one, sent.project, item)
      : { project: sent.project, text: "" };
  const { link } = sent;
  return {
    sent: { ...sent, project: counts.project },
    after: {
      text: [sent.text, counts.text, link?.words].filter(Boolean).join(" "),
      ...givenBy(counts.project, part),
      ...(link ? { more: { label: link.label, go: () => linkOn(one, link, part) } } : {}),
    },
  };
}
/** Takes back one answer, and no later one, where that can no longer be undone. */
export async function putBack(
  sends: Sends,
  project: Project,
  { item, answer }: { item: string; answer: number | undefined },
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
async function linkOn(sends: Sends, link: LinkLeft, part: string): Promise<Settled["after"]> {
  const { to, add, done } = link;
  const sent = await sends.send(() => ({ action: { type: "cite", id: to, add } }));
  return { text: sent.ok ? done : sent.text, ...givenBy(sent.project, part) };
}

/** What the owner has read of an entry. It stays in the pane until they ask for what is there now. */
type ReadEntry = {
  item: Item;
  also: AlsoRow[];
  advice: Advised | undefined;
  passed: ReturnType<typeof passedOn>;
  text: string;
  withAdvice: string;
  /** The project's revision then. */
  at: number;
};
const readNow = (p: Project, item: Item): ReadEntry => ({
  item,
  also: alsoReported(p, [item.id]),
  advice: advised(p, item),
  passed: passedOn(p, item),
  text: readOfEntry(p, item.id),
  withAdvice: readOfEntry(p, item.id, true),
  at: p.revision,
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
  into,
  ended = false,
}: {
  project: Project;
  row: EntryRow;
  /** Someone else has answered it, and the line beside the buttons says so already. */
  ended?: boolean;
  /** The epic the owner dropped it on, which is chosen then (B153). */
  into?: string | undefined;
  now: number;
  /** What the owner typed so far, kept while they look at another. */
  note: Note | undefined;
  keep: (note: Note | undefined) => void;
  /** An answer to it is on its way. */
  under: boolean;
  answer: (call: TriageCall, still: (p: Project) => boolean) => Promise<EntryAnswered | undefined>;
}) {
  const names = useNames();
  const answers = useAnswerDesk();
  const id = useId();
  const [read, setRead] = useState(() => readNow(project, row.item));
  /** They asked for what changed since they opened it. */
  const [again, showNew] = useState(false);
  const [typed, type] = useState(note);
  const [before] = useState(note?.text ?? "");
  const write = (text: string, on: ReadEntry) => {
    const next = text ? { text, read: on.withAdvice } : undefined;
    type(next);
    keep(next);
  };
  /** A reason is rarely wanted, so its field opens on demand, or with what they typed before. */
  const [saying, say] = useState(!!note);
  const { field, opener } = useOpened(saying);
  /** Why the last answer wasn't saved. It stays beside the buttons until the owner does something. */
  const [refused, refuse] = useState<Extract<EntryAnswered, { ok: false }>>();
  const heading = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const inSheet = useInSheet();
  const { item, also, advice, passed } = read;
  const { mine, who } = row;
  const changed = readOfEntry(project, item.id, true) !== read.withAdvice;
  const news = changedBy(project, item.id, read.at);
  const by = lastByAgent(project, item.id);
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
    showNew(true);
    if (typed) write(typed.text, next);
    refuse(undefined);
    (heading.current ?? box.current?.closest(".sheet")?.querySelector<HTMLElement>("h2"))?.focus();
  }
  const { call } = advice ?? {};
  /** What the owner may have to know before they answer, and why their last answer wasn't saved. */
  const notes = (
    <>
      {[...(own ? [own] : []), ...stuck].map((words) => (
        <p className="hint" key={words}>
          <Said text={words} />
        </p>
      ))}
      {refused && !refused.changed && (
        <p className="req-spot entry-refused">
          <Said text={refused.text} />
        </p>
      )}
    </>
  );
  const why = saying && (
    <>
      <label className="req-field">
        Why? (optional)
        <textarea
          ref={field}
          rows={2}
          value={typed?.text ?? ""}
          // What was there before isn't typed here, so Escape can close the panel again (B181).
          data-saved={before}
          maxLength={4000}
          aria-describedby={!call && !mine ? `${id}-why` : undefined}
          onChange={(e) => write(e.target.value, read)}
        />
      </label>
      {!call && !mine && (
        <p className="hint" id={`${id}-why`}>
          <Named text={`${who ?? "Whoever reported it"} will read this.`} name={who} />
        </p>
      )}
    </>
  );
  return (
    <div className="req entry" ref={box}>
      {!inSheet && (
        <h2 tabIndex={-1} ref={heading} aria-describedby={whatId}>
          <bdi>{item.title}</bdi>
        </h2>
      )}
      {again && !changed && by && <NewMark by={by.agent} at={by.at} now={now} />}
      {typed && !changed && !refused?.changed && typed.read !== read.withAdvice && (
        <p className="req-spot">
          This has changed since you wrote your reason. Check that it still fits.
        </p>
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
        waits &&
        waits.words !== advice?.words &&
        // Whose turn it is, the sheet says at its top. Why it is the owner's, it doesn't.
        !(inSheet && row.waits !== "owner") && (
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
      {item.description && (
        <IssueText
          item={item}
          show={(text) => (mine ? <OwnText text={text} /> : <PlainText text={text} />)}
        />
      )}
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
      <AlsoShown project={project} rows={also} on={item.id} />
      {near.length > 0 && (
        <Section title="Possible duplicates">
          <ul className="entry-near" aria-label="Possible duplicates">
            {near.map((one) => (
              <li key={one.id}>
                <span>
                  {one.key && <span className="key">{one.key}</span>} <bdi>{one.title}</bdi>
                  <small>{alikeWords(names)[one.state]}</small>
                </span>
                {/* The one an agent suggests stands with the answers. */}
                {one.merges && !under && one.id !== call?.into && (
                  <button
                    type="button"
                    data-gives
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
      <InBar>
        <StopLine
          stop={
            under || ended
              ? undefined
              : refused?.changed
                ? { text: changedWords, show: look }
                : changed
                  ? { text: <Named text={news.text} name={news.by} />, show: look }
                  : undefined
          }
        />
        {under ? (
          saving
        ) : (
          <div className="req-form">
            <WorkOnThis
              key={into ?? ""}
              into={into}
              project={project}
              item={item}
              now={now}
              advice={advice}
              theirs={waitsForOwner(row)}
              give={(to, advised) => void give(callOf(project, item.id, to), advised)}
              notes={notes}
              reason={{
                field: why,
                open: !saying && (
                  <button
                    type="button"
                    className="text-link entry-reason"
                    ref={opener}
                    onClick={onePress(() => say(true))}
                  >
                    Add a reason
                  </button>
                ),
              }}
            />
          </div>
        )}
      </InBar>
    </div>
  );
}

/** An entry that someone else answered while the owner had it open, rather than another in its place. */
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
  const undoes = !!useLastAnswer(project, item.id)?.way.undo;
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
          <LastAnswer project={project} id={item.id} />
          <Decision project={project} item={item} told={undoes} />
          {canGoBack(project, item, new Date()) && (
            <>
              {leaves && (
                <p className="hint">
                  <Said text={leaves} />
                </p>
              )}
              {!undoes && (
                <div className="actions">
                  <button
                    type="button"
                    className="soft"
                    onClick={firstClick(() => back(trailOf(project, item.id)?.answer?.revision))}
                  >
                    {backWords(project, item)}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
/** Who decided on something from triage, and why. `told` is there where the line with Undo says who. */
function Decision({ project, item, told }: { project: Project; item: Item; told: boolean }) {
  const said = decidedWords(project, item.id);
  if (!said) return null;
  return (
    <>
      {!told && (
        <p className="req-stopped">
          <Named text={said.words} name={said.by} />
        </p>
      )}
      {told && said.note && said.by && <Wrote by={said.by} />}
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
  from = { chosen: projects, now },
  shown: [shown, show],
  under,
  undo,
  open,
}: {
  projects: readonly Project[];
  now: number;
  /** What the rows have their place by, while the owner reads (B141). */
  from?: { chosen: readonly Project[]; now: number };
  /** Whether it is open. The page keeps that, so it stays open while the list around it changes. */
  shown: readonly [boolean, (on: boolean) => void];
  /** Whether taking this one back is on its way. */
  under: (row: DecidedRow) => boolean;
  undo: (row: DecidedRow) => void;
  open: (row: DecidedRow) => void;
}) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const { chosen: had, now: then } = from;
  const rows = useMemo(() => {
    const is = decidedRows(projects, new Date(now));
    if (had === projects && then === now) return is;
    return decidedNow(decidedRows(had, new Date(then)), is, projects);
  }, [projects, now, had, then]);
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
          const back = takenIn(row.item) ? "Move to New" : "Restore";
          return (
            <li key={row.id} data-keeps>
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
    <fieldset className="many" aria-label="Bulk actions">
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
 * What was decided about an item in triage, in its panel, or that it was planned work and was put
 * away. Nothing for any other item, and what waits or is an idea has IdeaView. While the owner's own
 * answer can be undone, the line about that is above it.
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
  const last = useLastAnswer(project, item.id);
  // On the page of an issue the line at the top has what they did last, also when Undo is over, and
  // who decided on it, unless it went into something else, which is what the top says then.
  const undoes = !!last?.way.undo;
  const told = undoes || (useInSheet() && (!!last || !item.into));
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
  const back = canGoBack(project, item, new Date());
  const putsBack = back && !undoes && press(backWords(project, item), triage({ outcome: "back" }));
  if (outOfPlan(project, item)) {
    const { items } = workspace(project);
    const into = landed(item.id, items);
    const became = item.into?.type === "requirement" ? item.into.id : undefined;
    return (
      <div className="suggestion-row">
        <Decision project={project} item={item} told={told} />
        {back && line(backLeaves(project, item))}
        <div className="actions">
          {putsBack}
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
        {!told && (
          <p>
            {!undoes &&
              (putAway(project).has(item.id)
                ? awayWhy
                : ownersAway(project, item.id)
                  ? "You decided not to do this."
                  : "This won't be done.")}{" "}
            Agents won't work on it.
          </p>
        )}
        {putAwayHolds(project, item).map(line)}
        {!undoes && (
          <div className="actions">
            {press("Restore", () => void send({ type: "accept", id: item.id }))}
          </div>
        )}
      </div>
    );
  const accepted = back && trailOf(project, item.id)?.answer?.outcome === "accept";
  const held = [heldWords(project, item), ...waitsForWords(project, item)].filter(Boolean);
  if (!accepted && !held.length) return null;
  return (
    <div className="suggestion-row">
      {accepted && <Decision project={project} item={item} told={told} />}
      {held.map(line)}
      {accepted && line(backLeaves(project, item))}
      {accepted && putsBack && <div className="actions">{putsBack}</div>}
    </div>
  );
}
