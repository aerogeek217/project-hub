import { Ellipsis } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import type { Item } from "../../packages/contracts/work";
import { type Becomes, becomesWrong, callOf, linkWords } from "../../packages/core/becomes";
import { epicsFor } from "../../packages/core/issuePanel";
import { itemKeys } from "../../packages/core/keys";
import { inactiveStatuses, rankBy } from "../../packages/core/next";
import { type LaneHere, lanesHere } from "../../packages/core/picture";
import { stageText } from "../../packages/core/project";
import { originOf, trailOf } from "../../packages/core/trail";
import type { TriageCall } from "../../packages/core/triage";
import {
  type Advised,
  awayWords,
  callWords,
  mergeFinds,
  nameOf,
} from "../../packages/core/triagePage";
import { entryNext, noIssuesYet, otherAnswer } from "../../packages/core/whatNext";
import { workspace } from "../../packages/core/work";
import { useInSheet } from "./AnswerForm";
import { useAnswerDesk } from "./Answers";
import { demo } from "./catalog";
import { isKept, useKept } from "./DiscussionForm";
import { firstClick } from "./press";
import { Said } from "./Said";
import { Config, Options, useNames } from "./Settings";
import { usePopup } from "./usePopup";
import { Line, NextStep } from "./WhatNext";

/** What the step asks. */
export const askWords = "Work on this?";
/** What an agent suggests, as the answer the owner would give. A yes is the one they have ready. */
const becomesOf = ({ outcome, into }: TriageCall, yes: Becomes): Becomes | undefined =>
  outcome === "accept"
    ? yes
    : outcome === "merge" && into
      ? { to: "merge", into }
      : outcome === "park"
        ? { to: "idea" }
        : outcome === "drop"
          ? { to: "drop" }
          : undefined;

/** Something else to do with it, under its “…”. */
export type MoreItem = { label: string; run: () => void };
type Props = {
  project: Project;
  item: Item;
  now: number;
  /** What an agent suggests. That answer stands first, and an epic it names is chosen already. */
  advice: Advised | undefined;
  /** The epic the owner dropped it on, which is chosen then. */
  into?: string | undefined;
  /** Whether it is the owner's to decide by now, so that a yes stands out. */
  theirs: boolean;
  /** An answer is on its way. */
  busy?: boolean;
  /** Saves an answer. `advised` is whether it is the one an agent suggests. */
  give: (to: Becomes, advised: boolean) => void;
  /** What else can be done with it here, at the end of the menu. */
  more?: MoreItem[];
  /** What the owner has to know first, such as work that waits for it. */
  notes?: ReactNode;
  /**
   * The step that has this in it, for an idea in no project yet (B153): it asks the question, and
   * `says` is the ID of what a yes does besides.
   */
  within?: { says: string };
  /** The field for a reason, above the buttons, and the way to it, below them. */
  reason?: { field: ReactNode; open: ReactNode };
};
/** Where what they chose for a new one is kept until they answer. */
const chosenIn = (project: string, item: string) => `chosen:${project}:${item}`;
/** Whether they chose something else for it than what stands there by itself (B211). */
export const hasChosen = (project: string, item: string) =>
  ["priority", "epic"].some((what) => isKept(`${chosenIn(project, item)}:${what}`));
/** What they chose is there when they come back to the page of the issue, as what they typed is. */
function useChosen(name: string, keeps: boolean) {
  const kept = useKept<string | undefined>(name, undefined);
  const here = useState<string>();
  return keeps ? kept : here;
}
/**
 * The one step for a new bug or an idea (B153): the priority, an epic if it needs one, and yes,
 * later or no. It is the same in the panel, in the Inbox and after a drop on the board.
 */
export function WorkOnThis(props: Props) {
  const { project, item, now, advice, theirs, busy, give, more = [], notes, reason } = props;
  const { within } = props;
  const id = useId();
  const answers = useAnswerDesk();
  const inSheet = useInSheet();
  const { priorities, review, statuses } = useContext(Config);
  const names = useNames();
  const { items } = workspace(project);
  const call = advice?.call;
  const own = item.priority ?? project.priority;
  const chosen = chosenIn(project.id, item.id);
  const [priority, setPriority] = useChosen(`${chosen}:priority`, inSheet);
  const [epic, setEpic] = useChosen(`${chosen}:epic`, inSheet);
  const [box, setBox] = useState<"merge" | "epic">();
  const { open, setOpen, box: menu, toggle, pick } = usePopup();
  /** Where it would go when the owner chooses nothing: what is suggested, else where it is. */
  const start = props.into ?? (call?.outcome === "accept" ? call.under : undefined) ?? item.parent;
  const places = useMemo(() => {
    const open = epicsFor(project, item).filter((one) => one.stage !== "Done" || one.id === start);
    const at = start ? items.get(start) : undefined;
    return at && !open.includes(at) ? [at, ...open] : open;
  }, [project, item, items, start]);
  // One that has gone since is chosen no more.
  const known = epic === "" || places.some((one) => one.id === epic);
  const under = (known ? epic : undefined) ?? start ?? "";
  const yes: Becomes = {
    to: "issue",
    epic: under || null,
    ...(priority === undefined || priority === own ? {} : { priority }),
  };
  const suggested = call && becomesOf(call, yes);
  /** Whether what stands there is still what the agent suggests. */
  const same = suggested?.to !== "issue" || (call?.under ?? item.parent ?? "") === under;
  const rank = rankBy(priorities);
  const inactive = inactiveStatuses(statuses);
  const says = (one: TriageCall) =>
    entryNext(project, item, one, review, rank, new Date(now), { inactive, names });
  const counts = under && linkWords(project, under);
  const from = trailOf(project, item.id)?.by?.agent;
  const no = suggested && advice && otherAnswer(advice.by, from, !!reason);
  const idea = originOf(item) === "idea";
  const close = () => {
    setBox(undefined);
    toggle.current?.focus();
  };
  const about = (label: string, target: "requirementFrom" | "askAbout") => ({
    label,
    run: () =>
      answers.open(
        project.id,
        target === "askAbout"
          ? { askAbout: item.id, label: "Open" }
          : { requirementFrom: item.id, label: "Open" },
      ),
  });
  const menuItems: MoreItem[] = [
    ...(idea ? [{ label: "Convert to epic…", run: () => setBox("epic") }] : []),
    { label: "Merge into…", run: () => setBox("merge") },
    // These two are written from what is stored, which one with no project isn't yet.
    ...(within ? [] : [about("Convert to requirement…", "requirementFrom")]),
    ...(!within && (demo || window.portfolio?.discuss)
      ? [about("Ask a question…", "askAbout")]
      : []),
    ...more,
  ];
  /** What stands ready, which is first: what is suggested, else a yes. */
  const ready = suggested ?? yes;
  /** What the line above the buttons is about: a yes, or the other answer that is ready or being chosen. */
  const other =
    box === "merge"
      ? { outcome: "merge" as const }
      : ready.to === "issue" || priority !== undefined || epic !== undefined
        ? undefined
        : call;
  const rest = [yes, { to: "idea" }, { to: "drop" }] as const;
  const button = (to: Becomes) => {
    const first = to.to === ready.to;
    const by = first && same && suggested && advice ? advice.by : undefined;
    const refuses = to.to === (ready.to === "drop" ? "issue" : "drop");
    const yes = to.to === "issue";
    const told = [by && `${id}-by`, yes && within?.says, (other ? first : yes) && `${id}-next`];
    const press = (
      <button
        key={to.to}
        type="button"
        className={first && (suggested || theirs) ? "primary" : "soft"}
        data-answer={first || undefined}
        data-gives
        data-refuse={refuses ? "focus" : undefined}
        aria-describedby={told.filter(Boolean).join(" ") || undefined}
        onClick={firstClick(() => {
          if (!busy) give(to, by !== undefined);
        })}
      >
        <Said text={callWords(project, item, callOf(project, item.id, to), now)} />
      </button>
    );
    if (by === undefined) return press;
    return (
      <span className="entry-suggested" key={to.to}>
        {press}
        <em id={`${id}-by`}>
          <bdi>{by}</bdi> suggests this
        </em>
      </span>
    );
  };
  const step = (
    <>
      <div className="work-rows">
        <label>
          <span>Priority</span>
          <select
            value={priority ?? own}
            onChange={({ target: { value } }) => setPriority(value === own ? undefined : value)}
          >
            {!priorities.some((one) => one.id === own) && (
              <option value={own}>{display(priorities, own)}</option>
            )}
            <Options rows={priorities} />
          </select>
        </label>
        {places.length > 0 && (
          <label>
            <span>
              Epic <small>optional</small>
            </span>
            <select
              value={under}
              onChange={({ target: { value } }) =>
                setEpic(value === (start ?? "") ? undefined : value)
              }
            >
              <option value="">None</option>
              {places.map((one) => (
                <option key={one.id} value={one.id}>
                  {`${nameOf(project, one.id)}: ${one.title}`}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="work-says" role="status">
        <NextStep next={says(other ?? callOf(project, item.id, yes))} id={`${id}-next`} />
        {!other && counts && <p className="hint">{counts}</p>}
      </div>
      {reason?.field}
      <div className="actions work-answers">
        {[ready, ...rest.filter((to) => to.to !== ready.to)].map(button)}
        <div className="more-menu work-menu" ref={menu}>
          <button
            type="button"
            className="soft"
            ref={toggle}
            aria-label="More to do with this"
            title="More"
            aria-expanded={open}
            aria-controls={`${id}-more`}
            onClick={() => setOpen(!open)}
          >
            <Ellipsis size={18} aria-hidden="true" />
          </button>
          <ul id={`${id}-more`} className="popup" hidden={!open}>
            {menuItems.map(({ label, run }) => (
              <li key={label}>
                <button type="button" onClick={() => pick(run)}>
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {box === "merge" && (
        <MergeBox
          project={project}
          item={item}
          now={now}
          merge={(one) => give({ to: "merge", into: one }, false)}
          close={close}
        />
      )}
      {box === "epic" && (
        <EpicBox
          project={project}
          item={item}
          make={(lane) => give({ to: "epic", lane }, false)}
          close={close}
        />
      )}
      {(no || reason?.open) && (
        <p className="entry-why">
          {no && <Line is={no} />} {reason?.open}
        </p>
      )}
    </>
  );
  if (within) return step;
  return (
    <section className="work-on" aria-labelledby={`${id}-ask`} aria-busy={busy}>
      <h3 id={`${id}-ask`} className={inSheet ? "sr-only" : undefined} tabIndex={-1}>
        {askWords}
      </h3>
      {notes}
      {step}
    </section>
  );
}

/** Which lane an idea goes to as an epic. One press saves it, and Undo follows. */
function EpicBox({
  project,
  item,
  make,
  close,
}: {
  project: Project;
  item: Item;
  make: (lane: LaneHere) => void;
  close: () => void;
}) {
  const id = useId();
  const { lanes } = useContext(Config);
  const box = useRef<HTMLDivElement>(null);
  const wrong = becomesWrong(project, item.id, { to: "epic", lane: "Next" }, new Date());
  useEffect(() => box.current?.querySelector("button")?.focus(), []);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would be off while the panel saves
    <div
      className="work-epic"
      ref={box}
      role="group"
      aria-labelledby={id}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        close();
      }}
    >
      <p id={id}>
        <b>Roadmap column.</b> {wrong ?? noIssuesYet}
      </p>
      <div className="actions">
        {!wrong &&
          lanesHere.map((lane) => (
            <button
              key={lane}
              type="button"
              className="soft"
              data-gives
              aria-label={`Convert to epic under ${display(lanes, lane)}`}
              onClick={firstClick(() => make(lane))}
            >
              {display(lanes, lane)}
            </button>
          ))}
        <button type="button" className="text-link" data-free onClick={close}>
          Cancel
        </button>
      </div>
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
  const names = useNames();
  const keys = itemKeys(project);
  const finds = mergeFinds(project, item, query, new Date(now));
  useEffect(() => input.current?.focus(), []);
  /** Escape closes the box and leaves the page where it is. */
  const leave = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    close();
  };
  return (
    <div className="req-linker">
      <label htmlFor={id}>What is this a duplicate of?</label>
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
                data-gives
                className="item-row"
                onKeyDown={leave}
                onClick={firstClick(() => merge(one.id))}
              >
                <small className="key">{keys.get(one.id)}</small>
                <span>{one.title}</span>
                <small className="tile-status">
                  {awayWords(one) ?? stageText(one, items, undefined, false, names)}
                </small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint" role="status">
          {query.trim() ? "No open issues match." : "There's no other open issue here."}
        </p>
      )}
      <button type="button" className="text-link work-cancel" onClick={close}>
        Cancel
      </button>
    </div>
  );
}
