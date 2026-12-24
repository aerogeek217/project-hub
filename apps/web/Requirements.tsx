import {
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import type { Requirement } from "../../packages/contracts/requirements";
import type { DocumentEntry, Item, WorkInput } from "../../packages/contracts/work";
import { type Held, stageText } from "../../packages/core/project";
import {
  answering,
  entryMoved,
  type FormFor,
  type Kept,
  RequirementForms,
  stillMeant,
} from "../../packages/core/requirementForms";
import {
  acceptedWords,
  asksSame,
  type CriterionDraft,
  checkWords,
  compared,
  criterionMet,
  type Difference,
  drafted,
  draftFields,
  draftFromNote,
  draftOf,
  draftProblem,
  formWrite,
  kindWords,
  lastChecked,
  linkedRows,
  linkFinds,
  panelActions,
  type RequirementChip,
  type RequirementCounts,
  type RequirementDraft,
  type RequirementRow,
  reading,
  rebased,
  refusedWords,
  savedAfterAll,
  standing,
  stateMoved,
  tookOut,
  touched,
  unsavedWords,
  type WaitingProposal,
} from "../../packages/core/requirementPage";
import {
  type RequirementView,
  requirementKey,
  requirements,
  withChange,
} from "../../packages/core/requirements";
import { facts } from "../../packages/core/rollup";
import { type SendDesk, Sends, type Sent } from "../../packages/core/sends";
import { takenIn } from "../../packages/core/tiers";
import { trailOf } from "../../packages/core/trail";
import { alsoReported, entryBecomes, nameOf, readOfEntry } from "../../packages/core/triagePage";
import { type AnswersApi, useAnswerDesk } from "./Answers";
import { Avatar } from "./Avatar";
import { load, submitWork } from "./catalog";
import { firstClick } from "./press";
import { Also, OwnText, onlySpace, PlainText, saving } from "./Requests";
import { messages } from "./refusals";
import { Parts, Said } from "./Said";
import { startOf } from "./Shell";
import type { After } from "./Triage";
import { agoFrom } from "./time";
import { WholeCheck } from "./WholeCheck";

/**
 * Requirements on the project page (B62, ADR 0044): the map, the panel of the
 * chosen one, the form, and what agents propose in Triage. What an agent wrote
 * is plain text in a marked block, never where it could pass for Hub's words.
 */

/** Chips shown for a capability before "3 more". */
const chipsShown = 12;
/** Proposals shown before "Show 4 more": each is read whole before it is answered. */
const proposalsShown = 3;
/** The place a write or a choice puts focus back to, by its `data-nav`. */
export const spot = {
  chip: (id: string) => `req:${id}`,
  fold: (row: string) => `req-fold:${row}`,
  work: (item: string) => `req-work:${item}`,
  edit: (id: string) => `req-edit:${id}`,
  change: (id: string) => `req-change:${id}`,
  add: "req-add",
  notes: "req-notes",
  proposal: (id: string) => `triage:${id}`,
};
const day = (at: string) =>
  new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

const unheard = "Hub couldn't confirm that this was saved. Try again.";
/** Why a write was refused, in the page's words. */
function refusal({ reason, why }: { reason: keyof typeof messages; why?: string }) {
  if (reason === "storage") return unheard;
  const conflict = "The project changed just now, so nothing was saved. Try again.";
  return refusedWords(why ?? "") || (reason === "conflict" ? conflict : messages[reason]);
}
/**
 * One way to write from a project's page: each write after the one before it. `words` says
 * why one was refused, which is about requirements when it isn't given.
 */
export function useSend(
  project: Project,
  update: (p: Project) => void,
  words: SendDesk["words"] = refusal,
): Sends {
  const show = useRef(update);
  show.current = update;
  const { id } = project;
  const opened = useRef(project);
  opened.current = project;
  const sends = useMemo(() => sendsFor(opened.current, (p) => show.current(p), words), [id, words]);
  sends.see(project);
  return sends;
}
const sendsFor = (
  project: Project,
  show: (p: Project) => void,
  words: SendDesk["words"] = refusal,
) =>
  new Sends(project, {
    submit: submitWork,
    read: async () => (await load()).find((p) => p.id === project.id),
    show,
    words,
  });
/** The same for a page with work of every project on it, one for each it writes to (B64). */
export function useSendAny(
  projects: readonly Project[],
  update: (p: Project) => void,
  words?: SendDesk["words"],
) {
  const show = useRef(update);
  show.current = update;
  const made = useRef(new Map<string, Sends>());
  for (const p of projects) made.current.get(p.id)?.see(p);
  return (p: Project) => {
    const sends = made.current.get(p.id) ?? sendsFor(p, (saved) => show.current(saved), words);
    made.current.set(p.id, sends);
    return sends;
  };
}

/** Whether what asks is still on the page. What fails after that is said in the bar. */
export function useHere() {
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  return here;
}
type Failed = Extract<Sent, { ok: false }>;
/** Says in the bar that an answer about a requirement failed, once the owner is somewhere else. */
function tellFailed(answers: AnswersApi, p: Project, view: RequirementView, sent: Failed) {
  const { id } = view.record;
  forms.missed.set(id, sent.text);
  const words = unsavedWords(p, { view, title: "", typed: false, unsure: !!sent.unsure });
  answers.tell({ ...words, projectId: p.id, item: id });
}

const rowsIn = (box: RefObject<HTMLElement | null>) => [
  ...(box.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []),
];
/**
 * Keeps focus on the page. When what had it goes, such as a row that was
 * answered, focus goes to the same row if that is still there, else to the one
 * that took its place, else to `to`.
 */
export function useFocusKept(box: RefObject<HTMLElement | null>, to: () => HTMLElement | null) {
  const had = useRef<{ at: HTMLElement; row: HTMLElement | null; place: number }>(undefined);
  useEffect(() => {
    const seen = (e: FocusEvent) => {
      const at = e.target as HTMLElement;
      const row = at.closest<HTMLElement>("[data-row]");
      const place = row ? rowsIn(box).indexOf(row) : -1;
      had.current = box.current?.contains(at) ? { at, row, place } : undefined;
    };
    document.addEventListener("focusin", seen);
    return () => document.removeEventListener("focusin", seen);
  }, [box]);
  useEffect(() => {
    const last = had.current;
    if (!last || last.at.isConnected) return;
    had.current = undefined;
    if (document.activeElement && document.activeElement !== document.body) return;
    const rows = rowsIn(box);
    const next = last.row?.isConnected ? last.row : (rows[last.place] ?? rows.at(-1));
    // A row that is read before it is answered has a heading to start from.
    const place = last.row && next && startOf(next);
    (place ?? to())?.focus();
  });
}

/** Moves focus to a place in `box` once it is on the page, by the name `attribute` gives it. */
function useGoTo(box: RefObject<HTMLElement | null>, attribute: string) {
  const [to, goTo] = useState<string>();
  useEffect(() => {
    if (!to) return;
    box.current?.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(to)}"]`)?.focus();
    goTo(undefined);
  }, [to, box, attribute]);
  return goTo;
}

/** "12 of 30 met, 1 waiting for you, 2 not checked yet, 5 being worked on". */
export function MapCounts({ counts }: { counts: RequirementCounts }) {
  const { verified, total, waiting, unchecked, inWork } = counts;
  const parts = [
    total > 0 && `${verified} of ${total} met`,
    waiting > 0 && (
      <span key="wait" data-tone="wait">
        {waiting} waiting for you
      </span>
    ),
    unchecked > 0 && `${unchecked} not checked yet`,
    inWork > 0 && `${inWork} being worked on`,
  ];
  return (
    <small>
      <Parts parts={parts} />
    </small>
  );
}

function Chips({
  chips,
  label,
  chosen,
  choose,
  more,
}: {
  chips: RequirementChip[];
  label: string;
  chosen?: string;
  /** Chooses a requirement, or clears the choice when it was the chosen one. */
  choose: (id: string) => void;
  more?: ReactNode;
}) {
  return (
    <ul className="chips" aria-label={label}>
      {chips.map(({ view: { record }, key, standing: s }) => (
        <li key={record.id}>
          <button
            type="button"
            className="chip req-chip"
            data-state={s.state}
            data-said={record.state}
            aria-pressed={chosen === record.id}
            data-nav={spot.chip(record.id)}
            onClick={() => choose(record.id)}
          >
            <span className="key">{key}</span> <bdi className="chip-title">{record.title}</bdi>{" "}
            <small data-tone={s.wait ? "wait" : undefined}>{s.text}</small>
          </button>
        </li>
      ))}
      {more && <li>{more}</li>}
    </ul>
  );
}

/**
 * A capability: its requirements with something left to do, waiting ones first.
 * The rest are folded away behind their number, and open work that serves none
 * is counted.
 */
export function RequirementLine({
  row,
  checks,
  chosen,
  area,
  choose,
}: {
  row: RequirementRow;
  /** What the owner checks here, when the area has its own setting (B63). */
  checks?: string;
  chosen?: string;
  /** The area that is open beside the map. */
  area?: string;
  choose: (pick: { requirement?: string; area?: string }) => void;
}) {
  const box = useRef<HTMLLIElement>(null);
  const goTo = useGoTo(box, "data-nav");
  const [all, setAll] = useState(false);
  const [folded, setFolded] = useState(false);
  const pressed = area === row.id;
  const list = all ? row.open : row.open.slice(0, chipsShown);
  const more = row.open.slice(list.length);
  const pick = (id: string) => choose(chosen === id ? {} : { requirement: id });
  const { counts } = row;
  const openArea = () => choose({ area: row.id });
  return (
    <li className="map-row" data-open={pressed || undefined} ref={box}>
      <div className="map-area">
        {row.area ? (
          <button
            type="button"
            className="map-name"
            aria-pressed={pressed}
            data-nav={`area:${row.id}`}
            onClick={() => (pressed ? choose({}) : openArea())}
          >
            {row.title}
          </button>
        ) : (
          <span className="map-name">{row.title}</span>
        )}
        {counts.total > 0 && (
          <small>
            {counts.verified} of {counts.total} met
          </small>
        )}
        {checks && <small>{checks}</small>}
      </div>
      <div className="map-reqs">
        {row.open.length > 0 && (
          <Chips
            chips={list}
            label={`${row.title}: requirements`}
            chosen={chosen}
            choose={pick}
            more={
              more[0] && (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => {
                    setAll(true);
                    goTo(more[0] && spot.chip(more[0].view.record.id));
                  }}
                >
                  {more.length} more
                </button>
              )
            }
          />
        )}
        {(row.folded.length > 0 || row.loose > 0) && (
          <p className="map-more">
            {row.folded.length > 0 && (
              <button
                type="button"
                className="text-link"
                aria-expanded={folded}
                data-nav={spot.fold(row.id)}
                onClick={() => setFolded(!folded)}
              >
                {folded ? "Hide" : "Show"} {row.folded.length} finished, dropped or kept for later
              </button>
            )}
            {row.loose > 0 && (
              <button type="button" className="text-link" onClick={openArea}>
                {row.loose} open {row.loose === 1 ? "issue" : "issues"} without a requirement
              </button>
            )}
          </p>
        )}
        {folded && row.folded.length > 0 && (
          <Chips
            chips={row.folded}
            label={`${row.title}: finished, dropped or kept for later`}
            chosen={chosen}
            choose={pick}
          />
        )}
      </div>
    </li>
  );
}

const kindLine = (kind: Requirement["for"]) => `${kindWords[kind].name} requirement`;

/** The chosen requirement: what it asks, how far it is, its work, and what the owner can do now. */
export function RequirementPanel({
  project,
  view,
  held,
  now,
  send,
  close,
  openWork,
  edit,
  toProposal,
}: {
  project: Project;
  view: RequirementView;
  held: ReadonlyMap<string, Held>;
  now: number;
  send: Sends;
  close: () => void;
  openWork: (item: string) => void;
  edit: () => void;
  /** Goes to the change proposed to it, in Triage. */
  toProposal: () => void;
}) {
  const { record, proposal } = view;
  const { id } = record;
  const answers = useAnswerDesk();
  const box = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  /** The latest check there was when the owner opened theirs, while that is open. */
  const [checking, setChecking] = useState<number>();
  const [error, setError] = useState(() => forms.missed.get(id) ?? "");
  const here = useHere();
  useFocusKept(box, () => heading.current);
  useEffect(() => heading.current?.focus(), []);
  // The bar has nothing left to say of what this panel says or shows.
  const told = answers.notices.filter((n) => {
    const to = n.item && n.projectId === project.id ? forms.place(project, n.item) : undefined;
    return to?.requirement === id && !to.write;
  });
  useEffect(() => {
    forms.missed.delete(id);
    for (const one of told) answers.hush(one.id);
  });
  const s = standing(project, view);
  const said = checkWords(project, view, day);
  const rows = useMemo(() => linkedRows(project, view, held), [project, view, held]);
  const epic = record.capability ? facts(project).items.get(record.capability) : undefined;
  const actions = panelActions(project, view);
  const proposed = record.state === "proposed";
  const request = s.check?.requests[0]?.id;
  const given = (answers.of(id) ?? (request ? answers.of(request) : undefined))?.state;
  const under = given === "waiting" || given === "sending";
  // The check stays while the answer waits, so Undo gives it back, and whatever agents do to the
  // work meanwhile: it says that itself. It goes once an answer is saved, or the owner puts the
  // requirement away.
  const checks =
    checking === lastChecked(project, id) &&
    record.state === "accepted" &&
    view.status !== "verified";
  useEffect(() => {
    if (!checks) setChecking(undefined);
  }, [checks]);
  const waiting = given === "waiting";
  const waited = useRef(waiting);
  useEffect(() => {
    // Undo had the focus and is gone, so what it was about has it again.
    if (waited.current && !waiting && document.activeElement === document.body)
      heading.current?.focus({ preventScroll: true });
    waited.current = waiting;
  }, [waiting]);
  const check = useMemo(() => ({ requests: [], requirements: [view], closes: [] }), [view]);
  async function act(action: WorkInput) {
    const sent = await send.send(() => ({ action }));
    if (!sent.ok && !here.current) tellFailed(answers, project, view, sent);
    setError(sent.ok ? "" : sent.text);
    return sent.ok;
  }
  const state = (to: "accepted" | "deferred" | "dropped") =>
    void act({ type: "requirement", id, state: to });
  const settle = (outcome: "accept" | "drop") => {
    if (!proposal) return;
    const read = outcome === "accept" ? { read: record.revision } : {};
    void act({ type: "settle", id, proposal: proposal.revision, outcome, ...read });
  };
  function leaveCheck() {
    setChecking(undefined);
    heading.current?.focus();
  }
  const checked = (main: boolean) => (
    <button
      type="button"
      className={main ? "primary" : "soft"}
      onClick={firstClick(() => {
        setChecking(lastChecked(project, id));
        heading.current?.focus();
      })}
    >
      I've checked it
    </button>
  );
  const button = (label: string, press: () => void, more: object = {}) => (
    <button type="button" className="soft" onClick={firstClick(press)} {...more}>
      {label}
    </button>
  );
  const buttons = {
    accept: () => (
      <button type="button" className="primary" onClick={firstClick(() => settle("accept"))}>
        Accept
      </button>
    ),
    checked: () => checked(false),
    edit: () => button("Edit", edit, { "data-nav": spot.edit(id) }),
    defer: () => button("Keep for later", () => state("deferred")),
    drop: () => button("Drop", () => (proposed ? settle("drop") : state("dropped"))),
    restore: () => button("Bring back", () => state("accepted")),
  };
  return (
    <section
      className="work-detail req-panel"
      aria-labelledby="requirement"
      data-by={proposed ? "agent" : undefined}
      ref={box}
      onKeyDown={(e) => {
        // Escape leaves the check before it closes the panel.
        if (e.key !== "Escape" || !checks || e.defaultPrevented || e.nativeEvent.isComposing)
          return;
        if ((e.target as HTMLElement).closest("input:not([type=checkbox]), textarea")) return;
        e.preventDefault();
        leaveCheck();
      }}
    >
      <header>
        <h3 id="requirement" tabIndex={-1} ref={heading} data-initial-focus>
          <span className="key">{requirementKey(project, view)}</span> <bdi>{record.title}</bdi>
        </h3>
        <button type="button" className="soft" onClick={checks ? leaveCheck : close}>
          {checks ? "Back" : "Close"}
        </button>
      </header>
      <p className="work-stage">
        <span data-tone={s.wait ? "wait" : undefined}>{s.text}</span>. {kindLine(record.for)}
        {epic && (
          <>
            {" "}
            in <bdi>{epic.title}</bdi>
          </>
        )}
        .
      </p>
      {proposal && (
        <p className="req-line">
          <bdi>{proposal.by}</bdi> {proposed ? "suggested this" : "suggested a change to this"}{" "}
          {agoFrom(Date.parse(proposal.at), now)}.{" "}
          {!proposed && (
            <button type="button" className="text-link" onClick={toProposal}>
              Read the change
            </button>
          )}
        </p>
      )}
      {said.map((line) => (
        <p className="req-line" key={line}>
          {line}
        </p>
      ))}
      {checks ? (
        <div className="req-checking">
          {record.statement && <PlainText text={record.statement} />}
          <WholeCheck project={project} check={check} done={() => {}} />
        </div>
      ) : (
        <>
          {under ? (
            saving
          ) : request ? (
            <div className="actions">
              <button
                type="button"
                className="primary"
                data-nav={`request:${request}`}
                onClick={() => answers.open(project.id, { request, label: "Check it" })}
              >
                Check it
              </button>
            </div>
          ) : (
            s.mayCheck &&
            view.work.length > 0 && <div className="actions">{checked(!!view.unchecked)}</div>
          )}
          {proposal && proposed && <Reason by={proposal.by} why={proposal.why} />}
          <Asked record={record} met={(n) => criterionMet(view, n)} />
          {proposed && <p className="req-facts">{kindWords[record.for].means}</p>}
          <div className="actions">
            {actions.map((action) => (
              <Fragment key={action}>{buttons[action]()}</Fragment>
            ))}
          </div>
          {error && <p role="alert">{error}</p>}
          {(record.state === "accepted" || rows.length > 0) && (
            <>
              <h4>Issues</h4>
              {rows.length ? (
                <ul className="item-rows req-work" aria-label="Linked issues">
                  {rows.map((row) => (
                    <li key={row.item.id} data-row>
                      <button
                        type="button"
                        className="item-row"
                        data-nav={spot.work(row.item.id)}
                        onClick={() => openWork(row.item.id)}
                      >
                        <small className="key">{row.key}</small>
                        <span>{row.item.title}</span>
                        <small className="tile-status" data-tone={row.wait ? "wait" : undefined}>
                          {row.text}
                        </small>
                      </button>
                      {row.by && (
                        <small className="req-by">
                          <span>
                            {row.by.did} by <bdi>{row.by.agent}</bdi>
                          </span>
                          <button
                            type="button"
                            className="text-link"
                            aria-label={`Keep ${row.key} linked`}
                            onClick={firstClick(
                              () => void act({ type: "cite", id: row.item.id, add: [id] }),
                            )}
                          >
                            Keep
                          </button>
                          <button
                            type="button"
                            className="text-link"
                            aria-label={`Remove the link to ${row.key}`}
                            onClick={firstClick(
                              () => void act({ type: "cite", id: row.item.id, remove: [id] }),
                            )}
                          >
                            Remove
                          </button>
                        </small>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="quiet">No issues are linked to this yet.</p>
              )}
            </>
          )}
          {record.state === "accepted" && (
            <LinkWork project={project} view={view} epic={epic} act={act} />
          )}
        </>
      )}
    </section>
  );
}

/** Why an agent proposes something, in its own words. */
const Reason = ({ by, why }: { by: string; why: string }) => (
  <div className="req-part">
    <h4>
      <bdi>{by}</bdi>'s reason
    </h4>
    <PlainText text={why} />
  </div>
);
/** What a requirement asks for: its text and its criteria, with what the owner's check said of each. */
function Asked({
  record,
  met = () => undefined,
}: {
  record: Requirement;
  met?: (n: number) => boolean | undefined;
}) {
  return (
    <>
      {record.statement && (
        <div className="req-part">
          <h4>What it has to do</h4>
          <PlainText text={record.statement} />
        </div>
      )}
      {record.criteria.length > 0 && (
        <div className="req-part">
          <h4>How you can tell it's met</h4>
          <ol className="req-criteria">
            {record.criteria.map(({ n, text }) => {
              const said = met(n);
              return (
                <li key={n} value={n}>
                  <PlainText text={text} />
                  {said !== undefined && <small data-met={said}>{said ? "Met" : "Not met"}</small>}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </>
  );
}

/** One box to link an issue to a requirement: it finds the owner's, or adds what isn't there yet. */
function LinkWork({
  project,
  view,
  epic,
  act,
}: {
  project: Project;
  view: RequirementView;
  epic: Item | undefined;
  /** Sends a link, and says whether it was saved. */
  act: (action: WorkInput) => Promise<boolean>;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [said, say] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const { items, keys } = facts(project);
  const finds = linkFinds(project, view, query);
  const text = query.trim();
  const requirement = view.record.id;
  async function link(action: WorkInput, name: string) {
    // The choice pressed goes with the write, so focus is back in the box before it does.
    input.current?.focus();
    if (!(await act(action))) return;
    setQuery("");
    say(`Linked ${name}.`);
  }
  /** Closes the list, in the box or on a choice, and not the panel around it. */
  const closeList = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    setQuery("");
    input.current?.focus();
  };
  return (
    <div className="req-linker">
      <label htmlFor={id}>Link an issue</label>
      <input
        id={id}
        ref={input}
        value={query}
        maxLength={160}
        autoComplete="off"
        placeholder="Its number or title, or a new one"
        onChange={(e) => {
          setQuery(e.target.value);
          say("");
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !text) return;
          if (e.key === "Enter" || e.key === "ArrowDown") {
            e.preventDefault();
            list.current?.querySelector("button")?.focus();
          } else closeList(e);
        }}
      />
      {text && (
        <ul className="req-finds" aria-label="Issues to link" ref={list}>
          {finds.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="item-row"
                onKeyDown={closeList}
                onClick={firstClick(
                  () =>
                    void link(
                      { type: "cite", id: item.id, add: [requirement] },
                      keys.get(item.id) ?? "it",
                    ),
                )}
              >
                <small className="key">{keys.get(item.id)}</small>
                <span>{item.title}</span>
                <small className="tile-status">{stageText(item, items)}</small>
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              className="item-row"
              onKeyDown={closeList}
              onClick={firstClick(() => {
                const parent = epic && takenIn(epic) ? epic.id : null;
                const fields = { kind: "Issue" as const, title: text, parent, lane: "Next" };
                void link({ type: "create", fields, cites: [requirement] }, "the new issue");
              })}
            >
              <span>
                Add “<bdi>{text}</bdi>” as a new issue
              </span>
            </button>
          </li>
        </ul>
      )}
      <p className="sr-only" role="status">
        {said}
      </p>
    </div>
  );
}

/** Text as someone wrote it, all of it: a cut could take away the only thing that differs. */
const Whole = ({ text }: { text: string }) => (
  <span className="req-said">
    <span className="req-text">{text}</span>
  </span>
);
/** Every difference between two readings, each part side by side. */
export function Differences({ list, sides }: { list: Difference[]; sides: [string, string] }) {
  return (
    <div className="req-changes">
      {list.map((one, i) => (
        <div className="req-change" key={`${one.label}:${i}`}>
          <h4>
            {one.label}
            {one.yours && <small> (you changed this since)</small>}
          </h4>
          <div className="req-sides">
            {(one.now !== undefined || one.part !== "criterion") && (
              <div>
                <small>{sides[0]}</small>
                {one.now === undefined ? <p>Nothing</p> : <Whole text={one.now} />}
              </div>
            )}
            <div>
              <small>{sides[1]}</small>
              {one.next === undefined ? <p>Taken out</p> : <Whole text={one.next} />}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** "Only the wording changed", asked when the answer keeps or ends the owner's check. */
function OnlyWording({ on, set }: { on: boolean; set: (on: boolean) => void }) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={on}
        onKeyDown={onlySpace}
        onChange={(e) => set(e.target.checked)}
      />
      Only the wording changed, so my check still counts
    </label>
  );
}

/** What agents propose, in Triage: each whole, with the answers that fit it. */
export function Proposals({
  project,
  list,
  chosen,
  now,
  send,
  edit,
  say,
  heading,
}: {
  project: Project;
  list: WaitingProposal[];
  /** The requirement open in the panel: its proposal always shows. */
  chosen?: string;
  now: number;
  send: Sends;
  edit: (view: RequirementView) => void;
  /** Says what came of an answer, above the list. */
  say: (after: After) => void;
  /** Triage's heading, which takes focus when the last row goes. */
  heading: RefObject<HTMLElement | null>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const answers = useAnswerDesk();
  const here = useHere();
  useFocusKept(box, () => heading.current);
  const goTo = useGoTo(box, "data-triage");
  const shown = all
    ? list
    : list.filter(({ view }, i) => i < proposalsShown || view.record.id === chosen);
  const more = list.filter((one) => !shown.includes(one));
  return (
    <div ref={box}>
      {shown.length > 0 && (
        <ul className="proposals" aria-label="Suggested requirements">
          {shown.map((one) => (
            <Proposal
              key={one.view.record.id}
              project={project}
              proposal={one}
              now={now}
              send={send}
              edit={() => edit(one.view)}
              said={(text, wait = false) =>
                say({ requirement: { id: one.view.record.id, key: one.key }, text, wait })
              }
              failed={(sent) => {
                const { id } = one.view.record;
                if (!here.current) return tellFailed(answers, project, one.view, sent);
                const now = requirements(sent.project).get(id)?.proposal;
                if (now?.revision === one.view.proposal?.revision) return;
                // Its row, which says why, goes with the proposal.
                const text = sent.unsure
                  ? `Hub couldn't confirm that your answer to ${one.key} was saved.`
                  : `Your answer to ${one.key} wasn't saved. ${sent.text}`;
                say({ requirement: { id, key: one.key }, text });
              }}
            />
          ))}
        </ul>
      )}
      {more[0] && (
        <button
          type="button"
          className="text-link"
          onClick={() => {
            setAll(true);
            goTo(more[0]?.view.record.id);
          }}
        >
          Show {more.length} more
        </button>
      )}
    </div>
  );
}

function Proposal({
  project,
  proposal: { view, key, changes },
  now,
  send,
  edit,
  said,
  failed,
}: {
  project: Project;
  proposal: WaitingProposal;
  now: number;
  send: Sends;
  edit: () => void;
  said: (text: string, wait?: boolean) => void;
  failed: (sent: Failed) => void;
}) {
  const [error, setError] = useState("");
  /** The proposal the owner ticked "only the wording" for. */
  const [same, setSame] = useState<number>();
  const { record, proposal } = view;
  if (!proposal) return null;
  const { id } = record;
  const isNew = changes === null;
  const asks = !isNew && asksSame(view, withChange(view));
  const epic = record.capability ? facts(project).items.get(record.capability) : undefined;
  async function settle(outcome: "accept" | "drop" | "keep") {
    const more =
      outcome === "accept"
        ? {
            read: record.revision,
            ...(asks && same === view.proposal?.revision ? { same: true as const } : {}),
          }
        : {};
    const base = { type: "settle" as const, id, proposal: view.proposal?.revision ?? 1 };
    const sent = await send.send(() => ({ action: { ...base, outcome, ...more } }));
    if (!sent.ok) {
      setError(sent.text);
      return failed(sent);
    }
    setError("");
    if (outcome === "drop") return said(`You dropped ${key}.`);
    if (outcome === "keep") return said(`${key} stays as it is.`);
    const { text, wait } = acceptedWords(sent.project, id, isNew ? "accepted" : "changed");
    said(text, wait);
  }
  const keep = (main: boolean) => (
    <button
      type="button"
      className={main ? "primary" : "soft"}
      aria-label={`Keep as it is: ${key}`}
      onClick={firstClick(() => void settle("keep"))}
    >
      Keep as it is
    </button>
  );
  return (
    <li data-row data-nav={spot.proposal(id)}>
      <div className="proposal-head">
        <Avatar who={{ kind: "Agent", name: proposal.by }} />
        <div>
          <h3 tabIndex={-1} data-triage={id}>
            <span className="key">{key}</span> <bdi>{record.title}</bdi>
          </h3>
          <small>
            {isNew ? "New requirement" : "Change"} from <bdi>{proposal.by}</bdi>,{" "}
            {agoFrom(Date.parse(proposal.at), now)}
          </small>
        </div>
      </div>
      <Reason by={proposal.by} why={proposal.why} />
      {isNew ? (
        <>
          <Asked record={record} />
          <p className="req-facts">
            {kindLine(record.for)}. {kindWords[record.for].means}
            {epic && (
              <>
                {" "}
                Epic: <bdi>{epic.title}</bdi>.
              </>
            )}
          </p>
        </>
      ) : changes.length ? (
        <Differences list={changes} sides={["Now", "Suggested"]} />
      ) : (
        <p className="req-facts">{key} already reads this way, so there's nothing to accept.</p>
      )}
      {asks && (
        <OnlyWording
          on={same === proposal.revision}
          set={(on) => setSame(on ? proposal.revision : undefined)}
        />
      )}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        {isNew || changes.length ? (
          <>
            <button
              type="button"
              className="primary"
              aria-label={isNew ? `Accept ${key}` : `Accept change to ${key}`}
              onClick={firstClick(() => void settle("accept"))}
            >
              {isNew ? "Accept" : "Accept change"}
            </button>
            <button
              type="button"
              className="soft"
              aria-label={isNew ? `Edit ${key}` : `Edit the change to ${key}`}
              data-nav={spot.change(id)}
              onClick={firstClick(edit)}
            >
              Edit
            </button>
            {isNew ? (
              <button
                type="button"
                className="soft"
                aria-label={`Drop ${key}`}
                onClick={firstClick(() => void settle("drop"))}
              >
                Drop
              </button>
            ) : (
              keep(false)
            )}
          </>
        ) : (
          keep(true)
        )}
      </div>
    </li>
  );
}

/** What the owner has typed and not saved, on every project's page. */
const forms = new RequirementForms();
/** The forms on the page now. One that is there says itself what became of its save. */
const onPage = new Set<string>();
/** Where a line in the bar leads, for a write about a requirement that failed after the owner had left. */
export const formPlace = (p: Project, about: string) => forms.place(p, about);
/** Puts what the owner had typed for a new requirement in the area they now add one in. */
export function addIn(p: Project, capability: string) {
  const at = forms.key(p, {});
  const kept = forms.open(p, {});
  // One that is being saved goes as it was sent.
  if (kept && !forms.saves.has(at))
    forms.drafts.set(at, { ...kept, draft: { ...kept.draft, capability } });
}
/** A held Enter saves once: it never answers the form or the button that comes next. */
export function notHeld(e: {
  key: string;
  repeat: boolean;
  target: EventTarget;
  preventDefault: () => void;
}) {
  const typing = (e.target as HTMLElement).tagName === "TEXTAREA";
  if (e.key === "Enter" && e.repeat && !typing) e.preventDefault();
}

/** How the form for a new requirement opens, with what it is made from filled in. */
function freshOf(p: Project, form: Exclude<FormFor, { view: RequirementView }>): Kept {
  const { entry } = form;
  const note = form.note ?? (entry && { ...entry, body: entry.description });
  const open = note ? draftFromNote(note) : draftOf(undefined, form.capability);
  // An empty box shows what belongs there.
  const criteria = open.criteria.length ? open.criteria : [{ id: "first", text: "" }];
  const fresh = { ...open, criteria };
  return { draft: fresh, fresh, ...(entry ? { read: readOfEntry(p, entry.id) } : {}) };
}
/** The form for a requirement: new, from a note, or with the owner's changes, those to a proposal included. */
export function RequirementForm({
  project,
  form,
  epics,
  send,
  saved,
  cancel,
  skip,
  readNote,
  before,
}: {
  project: Project;
  form: FormFor;
  /** Top-level epics, which are the capabilities. */
  epics: Item[];
  send: Sends;
  /** What was saved, and that in words. */
  saved: (id: string, text: string) => void;
  cancel: () => void;
  /** Goes on to the next note, while there is one. */
  skip?: () => void;
  readNote?: (id: string) => void;
  /** What was just saved, when one note's form follows another's. */
  before?: string;
}) {
  const id = useId();
  const answers = useAnswerDesk();
  const { view } = form;
  // What it was opened for. That can be answered in Triage while the form is open.
  const [at] = useState(() => forms.key(project, form));
  const [asked] = useState(() => answering(form));
  /** The text the form is about, as it reads now. */
  const base = view && reading(view, asked);
  const accepts = base?.answers !== undefined;
  const [kept, setKept] = useState<Kept>(() => {
    const old = forms.open(project, form);
    if (old) return old;
    if (base) return { draft: draftOf(base), fresh: draftOf(base), base };
    return form.view ? { draft: draftOf(), fresh: draftOf() } : freshOf(project, form);
  });
  const { draft } = kept;
  // One nobody could say was saved warns for as long as nobody can: what is typed next goes to it.
  const [error, setError] = useState(() => forms.missed.get(at) ?? (kept.tried ? unheard : ""));
  const [problem, setProblem] = useState<ReturnType<typeof draftProblem>>();
  const [saving, setSaving] = useState(() => forms.saves.get(at));
  const box = useRef<HTMLFormElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const setToFocus = useGoTo(box, "data-field");
  const [more, setMore] = useState(!!draft.ref);
  useEffect(() => {
    // One whose save is still out opens closed, but for that button.
    const first = box.current?.querySelector<HTMLElement>("[data-initial-focus]");
    (forms.saves.has(at) ? main.current : first)?.focus();
    onPage.add(at);
    return () => void onPage.delete(at);
  }, [at]);
  /** What the bar says of this form, which says it itself now. */
  const told = answers.notices.filter((n) => n.item === at || n.item === kept.was);
  useEffect(() => {
    forms.missed.delete(at);
    for (const one of told) answers.hush(one.id);
  });
  function keep(next: Kept) {
    setKept(next);
    if (next.tried || touched(next.draft, next.fresh)) forms.drafts.set(at, next);
    else forms.drafts.delete(at);
  }
  const set = (patch: Partial<RequirementDraft>) => {
    setProblem(undefined);
    keep({ ...kept, draft: { ...draft, ...patch } });
  };
  const key = view ? requirementKey(project, view) : "";
  /** What has changed about the text since the form opened on it, but for what it saves itself. */
  const moved = kept.base && base && !saving ? compared(project, kept.base, base) : [];
  /** What became of the requirement, or of the change the form was to accept. */
  const went = kept.base && base && !saving ? stateMoved(key, kept.base, base) : undefined;
  const typed = touched(draft, kept.fresh);
  /** What a new one is made from. */
  const { note, entry } = form.view ? {} : form;
  const otherEntry = !saving && entryMoved(project, form, kept);
  const EntryText = entry && trailOf(project, entry.id)?.by ? PlainText : OwnText;
  const took = went && kept.base && base && tookOut(key, draft, kept.base, base);
  // With nothing typed there is nothing to keep apart: the form reads as the text does now.
  if (base && moved.length > 0 && !typed && !went) {
    const fresh = draftOf(base);
    setKept({ draft: fresh, fresh, base });
  }
  // Nor is there when the form says the same as the new text.
  const isMoved = !!went || otherEntry || (typed && moved.length > 0 && !!draftFields(draft, base));
  useEffect(() => {
    // Save had the focus and is gone. In a field, the owner goes on typing.
    if (isMoved && document.activeElement === document.body) setToFocus("moved");
  }, [isMoved]);
  // The project has it now, though nobody heard so when it was saved. The form is done, unless it
  // says something else by now: that is another requirement, and never changes this one unread.
  const after =
    !view && kept.tried && !saving ? savedAfterAll(project, kept.tried, draft) : undefined;
  useEffect(() => {
    if (!after) return;
    if (after.same) {
      forms.drafts.delete(at);
      saved(after.view.record.id, `${requirementKey(project, after.view)} is saved.`);
      return;
    }
    const { tried: _tried, ...had } = kept;
    // That save has answered the report it was made from, which is no news to the owner.
    const rest = { ...had, ...(entry ? { read: readOfEntry(project, entry.id) } : {}) };
    forms.drafts.set(at, rest);
    setKept(rest);
    setError(after.text);
  });
  const capability = draft.capability;
  const others = capability && !epics.some((e) => e.id === capability) ? [capability] : [];
  const asks = view && base && asksSame(view, drafted(draft, base));
  const criteria = draft.criteria.filter((c) => !c.out);
  const setCriterion = ({ id: which, ...rest }: CriterionDraft) =>
    set({ criteria: draft.criteria.map((c) => (c.id === which ? { id: c.id, ...rest } : c)) });
  function save() {
    if (isMoved || saving) return;
    const wrong = draftProblem(draft);
    setProblem(wrong);
    if (wrong) {
      if (wrong.part === "ref") setMore(true);
      setToFocus(wrong.id ?? wrong.part);
      return;
    }
    // Another window may have changed the text meanwhile: the owner reads that first.
    const from = note
      ? { type: "document" as const, id: note.id }
      : entry && { type: "item" as const, id: entry.id };
    const what = { draft, of: view?.record.id, asked, from, tried: kept.tried };
    const write = (p: Project) => formWrite(p, what);
    const sent = send.send(write, (p) => stillMeant(p, form, kept, asked));
    forms.saves.set(at, sent);
    // The rest of the form is closed until the answer is there, so focus waits on the button.
    main.current?.focus({ preventScroll: true });
    setSaving(sent);
    void sent.then((done) => {
      if (forms.saves.get(at) === sent) forms.saves.delete(at);
      if (done.ok) {
        if (forms.drafts.get(at) === kept) forms.drafts.delete(at);
        return;
      }
      // Kept even with nothing typed, so it is never made twice.
      if (done.unsure && !view) forms.drafts.set(at, { ...kept, tried: done.unsure });
      if (onPage.has(at)) return;
      forms.missed.set(at, done.text);
      const unsure = !!done.unsure;
      const words = unsavedWords(project, { view, title: draft.title, typed, unsure });
      answers.tell({ ...words, projectId: project.id, item: at });
    });
  }
  // Only the form that is open hears of its save: an owner who has gone elsewhere stays there.
  const heard = useRef<(sent: Sent) => void>(undefined);
  heard.current = (sent) => {
    setSaving(undefined);
    if (!sent.ok) {
      setError(sent.text);
      setKept(forms.drafts.get(at) ?? kept);
      main.current?.scrollIntoView({ block: "nearest" });
      return;
    }
    const made = view?.record.id ?? sent.requestId;
    const now = requirements(sent.project).get(made);
    saved(made, now ? `${requirementKey(sent.project, now)} is saved.` : "");
  };
  useEffect(() => {
    if (!saving) return;
    let open = true;
    void saving.then((sent) => open && heard.current?.(sent));
    return () => {
      open = false;
    };
  }, [saving]);
  const problemOn = (part: string, one?: string) =>
    problem?.part === part && problem.id === one ? (
      <span className="req-problem" id={`${id}-problem`} role="alert">
        {problem.text}
      </span>
    ) : null;
  const wrong = (part: string, one?: string) =>
    problem?.part === part && problem.id === one
      ? { "aria-invalid": true as const, "aria-describedby": `${id}-problem` }
      : {};
  return (
    <form
      className="req-edit"
      aria-labelledby={`${id}-title`}
      aria-busy={!!saving}
      noValidate
      ref={box}
      onKeyDown={notHeld}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <h3 id={`${id}-title`}>
        {!view
          ? "New requirement"
          : accepts
            ? view.record.state === "proposed"
              ? `Edit and accept ${key}`
              : `Edit and accept the change to ${key}`
            : `Edit ${key}`}
      </h3>
      {before && (
        <p className="req-line" role="status">
          {before}
        </p>
      )}
      {note && (
        <p className="req-line">
          From your note{" "}
          <button type="button" className="text-link" onClick={() => readNote?.(note.id)}>
            <bdi>{note.title}</bdi>
          </button>
        </p>
      )}
      {entry && (
        <p className="req-line">
          <Said text={entryBecomes(project, entry.id)} />
        </p>
      )}
      {entry && otherEntry && (
        <div className="req-moved">
          <p role="alert">
            {nameOf(project, entry.id)} changed while you had this open.
            {typed && " What you typed is kept."} It reads like this now.
          </p>
          <EntryText text={[entry.title, entry.description].filter(Boolean).join("\n\n")} />
          <Also project={project} rows={alsoReported(project, [entry.id])} />
          <button
            type="button"
            data-field="moved"
            onClick={() => {
              if (form.view) return;
              const { read = "", ...next } = freshOf(project, form);
              keep({ ...kept, ...(typed ? { fresh: next.fresh } : next), read });
              setError("");
              setToFocus("title");
            }}
          >
            {typed ? "Continue with what I typed" : "Continue with the new text"}
          </button>
        </div>
      )}
      {isMoved && !otherEntry && (
        <div className="req-moved">
          <p role="alert">
            {went ?? `${key} changed while you had it open.`}
            {typed && " What you typed is kept."}
            {took && ` ${took}`}
          </p>
          {moved.length > 0 && <Differences list={moved} sides={["Before", "Now"]} />}
          <button
            type="button"
            data-field="moved"
            onClick={() => {
              if (!kept.base || !base) return;
              keep({
                draft: rebased(draft, kept.base, base),
                fresh: draftOf(base),
                base,
              });
              setError("");
              setToFocus("title");
            }}
          >
            {moved.length > 0 ? "Continue with the new text" : "Continue editing"}
          </button>
        </div>
      )}
      <div className="req-fields" inert={!!saving}>
        <label>
          Title
          <input
            value={draft.title}
            data-initial-focus
            data-field="title"
            autoComplete="off"
            onChange={(e) => set({ title: e.target.value })}
            {...wrong("title")}
          />
        </label>
        {problemOn("title")}
        <label>
          What it has to do
          <textarea
            rows={4}
            value={draft.statement}
            data-field="statement"
            onChange={(e) => set({ statement: e.target.value })}
            {...wrong("statement")}
          />
        </label>
        {problemOn("statement")}
        <fieldset data-field="criteria" tabIndex={-1}>
          <legend>How you can tell it's met</legend>
          {draft.criteria.map((c) => {
            const place = criteria.indexOf(c);
            const number = base ? c.n : place + 1;
            const name = number ? `Criterion ${number}` : base ? "New criterion" : "Criterion";
            const { out, ...kept } = c;
            // It keeps its place, which says why its number is missing and brings it back.
            if (out)
              return (
                <p className="req-out" key={c.id}>
                  {name} taken out.
                  <button
                    type="button"
                    className="text-link"
                    data-field={`undo:${c.id}`}
                    aria-label={`Undo: ${name} taken out`}
                    onKeyDown={(e) => {
                      // The key that took it out may still be down.
                      if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
                    }}
                    onClick={() => {
                      setCriterion(kept);
                      setToFocus(c.id);
                    }}
                  >
                    Undo
                  </button>
                </p>
              );
            return (
              <div className="req-box" key={c.id}>
                <label>
                  {name}
                  <textarea
                    rows={2}
                    value={c.text}
                    data-field={c.id}
                    onChange={(e) => setCriterion({ ...c, text: e.target.value })}
                    {...wrong("criteria", c.id)}
                  />
                </label>
                {problemOn("criteria", c.id)}
                {(c.text || c.n || criteria.length > 1) && (
                  <button
                    type="button"
                    className="text-link"
                    aria-label={`Take out ${name.toLowerCase()}`}
                    onClick={() => {
                      if (c.text.trim() || c.n) {
                        setCriterion({ ...c, out: true });
                        setToFocus(`undo:${c.id}`);
                        return;
                      }
                      // An empty new box has nothing to bring back.
                      set({ criteria: draft.criteria.filter((one) => one.id !== c.id) });
                      setToFocus((criteria[place + 1] ?? criteria[place - 1])?.id ?? "add");
                    }}
                  >
                    Take out
                  </button>
                )}
              </div>
            );
          })}
          {problemOn("criteria")}
          <button
            type="button"
            className="soft"
            data-field="add"
            onClick={() => {
              const next = crypto.randomUUID();
              set({ criteria: [...draft.criteria, { id: next, text: "" }] });
              setToFocus(next);
            }}
          >
            Add a criterion
          </button>
        </fieldset>
        <fieldset>
          <legend>Kind</legend>
          {(["user", "technical"] as const).map((kind) => (
            <label className="req-kind-choice" key={kind}>
              <input
                type="radio"
                name={`${id}-kind`}
                checked={draft.for === kind}
                onChange={() => set({ for: kind })}
              />
              <span>
                <b>{kindWords[kind].name}</b> {kindWords[kind].means}
              </span>
            </label>
          ))}
        </fieldset>
        {(epics.length > 0 || others.length > 0) && (
          <label>
            Epic
            <select
              value={capability ?? ""}
              onChange={(e) => set({ capability: e.target.value || null })}
            >
              <option value="">None</option>
              {epics.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
              {others.map((one) => (
                <option key={one} value={one}>
                  {facts(project).items.get(one)?.title ?? "Unknown"}
                </option>
              ))}
            </select>
          </label>
        )}
        <details open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
          <summary>More</summary>
          <label>
            Your own ID for it
            <input
              value={draft.ref}
              data-field="ref"
              autoComplete="off"
              placeholder="H33"
              onChange={(e) => set({ ref: e.target.value })}
              {...wrong("ref")}
            />
          </label>
          {problemOn("ref")}
        </details>
        {asks && <OnlyWording on={draft.same} set={(same) => set({ same })} />}
      </div>
      {error && !isMoved && !saving && <p role="alert">{error}</p>}
      <div className="actions">
        {!isMoved && (
          <button
            type="submit"
            className="primary"
            ref={main}
            aria-disabled={saving ? true : undefined}
            onClick={(e) => {
              // The next note's form comes in the same place, unread.
              if (e.detail > 1) e.preventDefault();
            }}
          >
            {saving ? "Saving…" : accepts ? "Accept" : "Save"}
          </button>
        )}
        {skip && (
          <button type="button" className="soft" inert={!!saving} onClick={firstClick(skip)}>
            Skip
          </button>
        )}
        <button
          type="button"
          className="soft"
          inert={!!saving}
          onClick={() => {
            forms.drafts.delete(at);
            cancel();
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Notes marked Requirement that nothing was made from yet, in one quiet line. */
export function NotesLine({ notes, open }: { notes: DocumentEntry[]; open: () => void }) {
  if (!notes.length) return null;
  const one = notes.length === 1;
  return (
    <p className="quiet req-notes">
      {notes.length}{" "}
      {one ? "note in Docs is marked as a requirement" : "notes in Docs are marked as requirements"}
      .{" "}
      <button type="button" className="text-link" data-nav={spot.notes} onClick={open}>
        {one ? "Make a requirement of it" : "Make requirements of them"}
      </button>
    </p>
  );
}
