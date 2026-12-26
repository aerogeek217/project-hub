import { ChevronDown } from "lucide-react";
import { type HTMLAttributes, type ReactNode, useContext } from "react";
import { display } from "../../packages/contracts/preferences";
import type { Participant } from "../../packages/contracts/work";
import { addWords } from "../../packages/core/answerNames";
import { hasNow } from "../../packages/core/assignments";
import type { EpicRow } from "../../packages/core/epicPage";
import { type Change, itWords, whyNot } from "../../packages/core/issueChanges";
import { owner, people, personId } from "../../packages/core/issuePanel";
import { goneWords, placeName, whoWords } from "../../packages/core/issuesPage";
import type { NeedKind } from "../../packages/core/now";
import { statusMoves } from "../../packages/core/statusMoves";
import { goesInto } from "../../packages/core/triagePage";
import { goWords } from "./Asks";
import { keep } from "./DiscussionForm";
import { useEpicsDesk } from "./Epics";
import { Note, type Opens, PickIssue } from "./IssueList";
import type { IssueMoves } from "./IssueMoves";
import { IssueSign } from "./IssueSign";
import { People } from "./IssueView";
import { type MenuChoice, MoreMenu } from "./MoreMenu";
import { Named } from "./Said";
import { Config, Options } from "./Settings";
import { InMessages } from "./Waiting";

/** The one way to where the owner answers what waits for them (B152). It never answers anything itself. */
export const WaitsButton = ({
  kind,
  open,
  of,
}: {
  kind: NeedKind;
  open: () => void;
  /** What it is about, for who can't see the row. */
  of: string;
}) => (
  <button
    type="button"
    className="soft epic-go"
    data-nav={`waits:${of}`}
    aria-label={`${goWords[kind] ?? "Open"}: ${of}`}
    onClick={open}
  >
    {goWords[kind] ?? "Open"}
  </button>
);

/** Something in a row that a choice changes. It looks like text until the owner points at it. */
const Pick = ({
  name,
  says,
  value,
  choose,
  children,
}: {
  /** What it changes, and of which issue. */
  name: string;
  /** What stands in the row. */
  says: ReactNode;
  value: string;
  choose: (value: string) => void;
  children: ReactNode;
}) => (
  <span className="epic-pick">
    <span>{says}</span>
    <ChevronDown size={14} aria-hidden="true" />
    <select aria-label={name} title={name} value={value} onChange={(e) => choose(e.target.value)}>
      {children}
    </select>
  </span>
);

const Who = ({ who }: { who: Participant | undefined }) => (
  <Named text={whoWords(who)} name={who?.name} />
);
const other = "other";
/** Any that it doesn't have, to ask whether it can have another at all. */
const another = "";

/** What the page does for a row. */
export type RowDoes = {
  /** Who works on what goes by it. */
  now: number;
  moves: IssueMoves;
  /** Does something, and keeps the focus in the row wherever it is drawn then. */
  act: (row: EpicRow, to: string[], go: () => Promise<unknown>) => void;
  /** Asks for the other epic, or why it is on hold. */
  ask: (what: "epic" | "hold", row: EpicRow) => void;
  /** Whether there is another epic it could go to. */
  others: boolean;
  /** One place up or down in the backlog, where that leads anywhere. */
  up?: (() => Promise<unknown>) | undefined;
  down?: (() => Promise<unknown>) | undefined;
};

/** One issue on the page of its epic: what it is, how it stands, and what the owner does with it. */
export function EpicLine({
  row,
  waits,
  does,
  drag,
  tick,
  ...opens
}: {
  row: EpicRow;
  /** What waits for the owner in it, and the way there. */
  waits?: { kind: NeedKind; open: () => void };
  does: RowDoes;
  /** Whether it is ticked, where it can be, and what a press does. */
  tick?: { on: boolean; press: (range: boolean) => void } | undefined;
  /** What dragging it takes, in the backlog. */
  drag?: HTMLAttributes<HTMLLIElement> | undefined;
} & Opens) {
  const prefs = useContext(Config);
  const { stages, lanes, priorities } = prefs;
  const { changing, change, plan } = useEpicsDesk();
  const talk = useContext(InMessages);
  const { now, moves, act, ask, others, up, down } = does;
  const { project: p, key, item, steps } = row;
  const going = changing.get(row.id);
  const says = row.gone ? goneWords : (row.moved ?? row.says);
  const out = row.gone || row.away !== undefined;
  /** Why something can't be changed here, as a sentence. */
  const not = (to: Change) => {
    const why = whyNot(p, item, to, { now, prefs, talk });
    return why && itWords(why);
  };
  /** Makes a change, and the focus stays on what it was made with. */
  const make = (to: Change, on: "priority" | "who" | "more") =>
    act(row, [`[data-does=${on}] :is(select,button)`, ".pick"], () => change(p, [item.id], to));
  const add = () => act(row, ["[data-does=status] select", ".pick"], () => plan(p, item.id));

  /** Where that puts it. */
  const into = row.unplanned ? goesInto(p, item, {}, now) : "backlog";
  const stage = moves.doing.get(row.id) ?? item.stageId ?? item.stage;
  const noStatus = item.stage === "Done" ? undefined : not({ to: "status", id: another });
  const goes = statusMoves(p, item, { now, talk, prefs });
  const status: ReactNode =
    waits && !row.moved ? (
      <WaitsButton {...waits} of={`${key} ${item.title}`} />
    ) : row.unplanned && !row.gone ? (
      <button
        type="button"
        className="soft epic-go"
        aria-label={`Add ${key} to the ${into}`}
        onClick={add}
      >
        {addWords[into]}
      </button>
    ) : out || noStatus || !goes.length ? (
      <span title={out ? undefined : noStatus}>
        {row.gone ? "" : placeName(row, { stages, lanes })}
      </span>
    ) : (
      <Pick
        name={`Status of ${key}`}
        says={display(stages, stage)}
        value={stage}
        choose={(id) => {
          const move = goes.find((one) => one.to.id === id);
          if (move)
            act(row, ["[data-does=status] select", ".epic-go", ".pick"], () =>
              moves.make(p, item.id, move),
            );
        }}
      >
        <option value={stage}>{display(stages, stage)}</option>
        {goes
          .filter(({ to }) => to.id !== stage)
          .map(({ to, name, not }) => (
            <option key={to.id} value={to.id} disabled={!!not}>
              {not ? `${name}: ${not}` : name}
            </option>
          ))}
      </Pick>
    );

  const own = going?.to === "priority" ? going.id : item.priority;
  const priority = own ?? p.priority;
  const noPriority = not({ to: "priority", id: another });
  const has = going?.to === "who" ? (going.who ?? undefined) : row.who;
  const holder = going?.to === "who" ? (going.who ?? undefined) : hasNow(p, item);
  const noWho = not({ to: "who", who: { kind: "Human", name: another } });

  const epic: Change = { to: "epic", epic: another };
  const none: Change = { to: "epic", epic: null };
  const choices: MenuChoice[] = [
    ...(up
      ? [{ id: "up", name: "Move up", run: () => act(row, ["[data-does=more] button"], up) }]
      : []),
    ...(down
      ? [{ id: "down", name: "Move down", run: () => act(row, ["[data-does=more] button"], down) }]
      : []),
    {
      id: "epic",
      name: "Move to another epic…",
      run: () => ask("epic", row),
      not: not(epic) ?? (others ? undefined : "There's no other open epic."),
    },
    { id: "none", name: "Take out of this epic", run: () => make(none, "more"), not: not(none) },
    item.hold && !item.heldFor
      ? { id: "unhold", name: "Take off hold", run: () => make({ to: "unhold" }, "more") }
      : {
          id: "hold",
          name: "Put on hold…",
          run: () => ask("hold", row),
          not: not({ to: "hold", reason: another }),
        },
    ...(row.unplanned === "kept"
      ? []
      : [
          {
            id: "park",
            name: "Keep for later",
            run: () => make({ to: "park" }, "more"),
            not: not({ to: "park" }),
          },
        ]),
    {
      id: "drop",
      name: "Won't do",
      run: () => make({ to: "drop" }, "more"),
      not: not({ to: "drop" }),
    },
  ];
  return (
    <>
      <li
        className="epic-row"
        {...drag}
        data-row={row.id}
        data-keeps
        data-current={opens.isOpen(row) || undefined}
        data-part={row.part}
        data-tick={tick && item.id}
        onKeyDown={(e) => {
          if (!e.altKey || e.ctrlKey || e.metaKey) return;
          const go = e.key === "ArrowUp" ? up : e.key === "ArrowDown" ? down : undefined;
          // On a choice the same keys open it.
          if (!go || (e.target as HTMLElement).closest("select")) return;
          e.preventDefault();
          act(row, [".pick"], go);
        }}
      >
        {tick && (
          <label className="epic-tick" title="Tick this (X)">
            <input
              type="checkbox"
              aria-label={`Tick ${key} ${item.title}`}
              checked={tick.on}
              onChange={(e) => tick.press((e.nativeEvent as MouseEvent).shiftKey === true)}
            />
          </label>
        )}
        <span className="key">{key}</span>
        <div className="epic-title">
          <span className="epic-name">
            <PickIssue row={row} {...opens} />
            {row.sign !== "task" && <IssueSign row={row} />}
          </span>
          {says && <Note text={says} />}
        </div>
        <span className="epic-status" data-does="status" data-wide={!!row.unplanned || undefined}>
          {status}
        </span>
        {!row.unplanned && (
          <span
            className="epic-priority"
            data-does="priority"
            data-top={priority === priorities[0]?.id || undefined}
          >
            {out || noPriority ? (
              <span title={out ? undefined : noPriority}>{display(priorities, priority)}</span>
            ) : (
              <Pick
                name={`Priority of ${key}`}
                says={display(priorities, priority)}
                value={own ?? ""}
                choose={(id) => make({ to: "priority", id: id || undefined }, "priority")}
              >
                <option value="">{`${display(priorities, p.priority)}, like the project`}</option>
                <Options rows={priorities} />
              </Pick>
            )}
          </span>
        )}
        <span className="epic-who" data-does="who" data-none={!has || undefined}>
          {out || noWho ? (
            <span title={out ? undefined : noWho}>
              <Who who={has} />
            </span>
          ) : (
            <Pick
              name={`Who has ${key}`}
              says={<Who who={has} />}
              value={holder ? personId(holder) : ""}
              choose={(id) => {
                if (id === other) {
                  // The panel has the form for somebody Hub doesn't know yet.
                  keep(`${item.id}:who`, true);
                  return opens.open(row);
                }
                const who =
                  id === personId(owner) ? owner : people(p).find((o) => personId(o) === id);
                make({ to: "who", who: who ?? null }, "who");
              }}
            >
              <People project={p} />
              <option value={other}>Someone else…</option>
            </Pick>
          )}
        </span>
        {!row.gone && item.stage !== "Done" && (
          <span className="epic-more" data-does="more">
            <MoreMenu label={`More for ${key} ${item.title}`} choices={choices} />
          </span>
        )}
      </li>
      {steps.map((step) => (
        <li key={step.id} className="epic-row epic-step" data-row={step.id} data-keeps>
          <span className="key">{step.key}</span>
          <div className="epic-title">
            <span className="epic-name">
              <PickIssue row={step} {...opens} />
            </span>
          </div>
          <span className="epic-status">{placeName(step, { stages, lanes })}</span>
          <span className="epic-priority" />
          <span className="epic-who" data-none={!step.who || undefined}>
            <Who who={step.who} />
          </span>
        </li>
      ))}
    </>
  );
}
