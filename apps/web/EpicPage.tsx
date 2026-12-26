import { type CSSProperties, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import {
  canTick,
  countOf,
  type EpicRow,
  type EpicView,
  epicNow,
  epicView,
  hasPage,
  partNames,
  placesOfEpic,
  type Waits,
} from "../../packages/core/epicPage";
import type { Change } from "../../packages/core/issueChanges";
import type { IssueRow } from "../../packages/core/issuesPage";
import { alongWords } from "../../packages/core/later";
import type { MovingRow, NeedRow } from "../../packages/core/now";
import {
  askedOf,
  goingOf,
  metWords,
  pictureId,
  waiting,
  whenName,
  whenOf,
  working,
} from "../../packages/core/picture";
import { ownerWrote } from "../../packages/core/pictureView";
import { stageText } from "../../packages/core/project";
import { criterionMet } from "../../packages/core/requirementPage";
import { requirementKey } from "../../packages/core/requirements";
import type { Sends } from "../../packages/core/sends";
import { nameOf, type TriageRow } from "../../packages/core/triagePage";
import type { Told } from "../../packages/core/whatNext";
import { workspace } from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { AsksLine, useAsks } from "./Asks";
import { useKept } from "./DiscussionForm";
import { EpicAdd } from "./EpicAdd";
import { AskEpic, AskHold, otherEpics } from "./EpicAsk";
import { EpicBar } from "./EpicBar";
import { EpicLine, WaitsButton } from "./EpicRow";
import { EpicGoing, useEpicsDesk } from "./Epics";
import { FoldsOf, useFold } from "./Fold";
import type { IssueMoves } from "./IssueMoves";
import { useHeadHeight } from "./IssuesHead";
import type { TalkAim } from "./IssueTalk";
import { type Asks, IssueView, Troubles, When } from "./IssueView";
import { KeepsSize } from "./KeepsSize";
import { MoreMenu } from "./MoreMenu";
import { Asked } from "./Requirements";
import { Changes } from "./SessionBoard";
import { Config } from "./Settings";
import { type Beside, Crumbs } from "./Shell";
import { useFollow } from "./useFollow";
import { useHeldBack } from "./useHeldBack";
import { useOrder } from "./useOrder";
import { useRows } from "./useRows";
import { useStill } from "./useStill";
import { useTicks } from "./useTicks";
import type { OpenTopic, Topics } from "./useTopics";
import { useWrite } from "./useWrite";
import { WhatItIs } from "./WhatNext";
import type { Send } from "./WorkForm";
import "./issues.css";
import "./picture.css";
import "./epic.css";
import { useNames } from "./Settings";
import { Connected } from "./Waiting";

type Props = {
  project: Project;
  id: string;
  /** What needs the owner in every project, what is to be sorted, and who works on what. */
  needs: readonly NeedRow[];
  triage: readonly TriageRow[];
  working: readonly MovingRow[];
  /** How often agents have written. */
  changes: number;
  topics: Topics;
  now: number;
  /** What the panel shows, which is marked here. */
  beside: Beside | undefined;
  /** Where the epics are, and back to where something else led here. */
  path: { label: string; onClick: () => void };
  back: (() => void) | undefined;
  /** Opens other work: an issue beside the page, and another epic as a page. */
  openItem: (p: Project, item: string) => void;
  openNeed: (row: string) => void;
  openTopic: OpenTopic;
  /** What of its messages it opens at, and that this has been shown (B150). */
  talk: TalkAim | undefined;
  shown: () => void;
  openRequirement: (p: Project, requirement: string) => void;
  /** The form for all of its fields, beside the page. */
  edit: () => void;
  /** Agents' own issues show only with their switch on (B59). */
  agentWork: boolean;
  showAgentWork: (shown: boolean) => void;
  moves: IssueMoves;
  sendsFor: (p: Project) => Sends;
  update: (p: Project) => void;
};
/**
 * One epic (W21, B152): how it is going, its issues by what the owner has to do for them, and all
 * else about it below. Its issues open beside it.
 */
export function EpicPage(props: Props) {
  const { project, id, path, back, openItem } = props;
  const item = workspace(project).items.get(id);
  if (item && hasPage(item)) return <Epic {...props} item={item} />;
  return (
    <section className="page" aria-label="Epic not found">
      <Crumbs path={[path]} current={item?.title ?? "Epic not found"} {...(back ? { back } : {})} />
      {item ? (
        <p>
          {item.kind === "Epic"
            ? "This epic is no longer planned. "
            : "This is no longer an epic. "}
          <button type="button" className="text-link" onClick={() => openItem(project, id)}>
            Open it
          </button>
        </p>
      ) : (
        <p>This epic is no longer in Hub.</p>
      )}
    </section>
  );
}

function Epic({
  project: p,
  id,
  item,
  needs,
  triage,
  working: busy,
  changes,
  topics,
  now,
  beside,
  path,
  back,
  openItem,
  openNeed,
  openTopic,
  talk,
  shown,
  openRequirement,
  edit,
  agentWork,
  showAgentWork,
  moves,
  sendsFor,
  update,
}: Props & { item: Item }) {
  const { lanes, stages, priorities, review } = useContext(Config);
  const there = useContext(Connected);
  const names = useNames();
  const desk = useEpicsDesk();
  const asksId = useId();
  const { close, reopen, change } = desk;
  const placing = moves.placing.get(p.id);
  const latest = useMemo(
    () => ({
      ...{ p, placing, agentWork, doing: moves.doing },
      view: epicView({
        ...{ project: p, epic: id, needs, triage, priorities, placing, now },
        ...{ standard: review, there },
        steps: agentWork,
      }),
    }),
    [p, id, needs, triage, priorities, placing, review, there, now, agentWork, moves.doing],
  );
  const going = useMemo(
    () =>
      goingOf(
        p,
        id,
        waiting({ projects: [p], needs, triage }),
        working({ projects: [p], moves: busy }),
      ),
    [p, id, needs, triage, busy],
  );
  const folds = `epic:${p.id}:${id}`;
  const [done, showDone] = useKept(`fold:${folds}:Done`, false);
  const dragged = useState<string>();
  const { value, newer, reads, turn, show, within } = useStill(latest, {
    busy: dragged[0] !== undefined,
    own: (had, next) =>
      had.placing !== next.placing ||
      had.doing !== next.doing ||
      had.agentWork !== next.agentWork ||
      ownerWrote([had.p], [next.p]),
    same: (had, next) => placesOfEpic(had.view, done) === placesOfEpic(next.view, done),
    also: ".issue-panel",
  });
  const view = useMemo(
    () => epicNow(value.view, latest.view, p, names),
    [value.view, latest.view, p, names],
  );
  const box = within.ref;
  const follow = useFollow(box);
  const [holding, hold] = useState(false);
  const [asking, ask] = useState<{
    what: "epic" | "hold";
    key: string;
    id: string;
    row: EpicRow;
  }>();
  const order = useOrder(
    p,
    view.parts.find((one) => one.id === "next")?.rows ?? [],
    moves,
    dragged,
  );
  const head = useHeadHeight();
  useRows(box);
  const [adding, add] = useKept(`${folds}:adding`, false);
  const field = useRef<HTMLInputElement>(null);
  const { is, asks } = useAsks({
    project: p,
    item,
    needs,
    openNeed: (row) => openNeed(row.id),
    ...{ now, topics },
    marked: () => box.current?.querySelector<HTMLElement>("[data-page-focus]")?.focus(),
  });
  const over = item.stage === "Done";
  /** The longest key, so that every title starts below the one above. */
  const wide = Math.max(
    0,
    ...view.parts.flatMap(({ rows }) =>
      rows.flatMap(({ key, steps }) => [key.length, ...steps.map((step) => step.key.length)]),
    ),
    ...view.others.map(({ key = "" }) => key.length),
  );
  const when = whenOf(item, lanes);
  const select = (one: string) => openItem(p, one);
  const opens = {
    isOpen: (row: IssueRow) => beside?.project === p.id && beside.item === row.item.id,
    open: (row: IssueRow) => openItem(p, row.item.id),
  };
  const waitsRow = ({ id: need, kind }: Waits) => ({ kind, open: () => openNeed(need) });
  const { others, inside, parts } = view;
  const all = parts.flatMap(({ id: name, rows }) => (name === "done" ? [] : rows));
  const tickable = all.filter((row) => canTick(row, now)).map(({ item }) => item.id);
  const { ticked, tick, set } = useTicks(
    box,
    `${folds}:ticked`,
    tickable,
    new Set(all.map(({ item }) => item.id)),
  );
  const elsewhere = otherEpics(p, id, lanes).length > 0;
  /**
   * Does something with a row. The focus stays in it, wherever it is drawn then, and goes to the
   * next one when it is on this page no more.
   */
  function act(row: EpicRow, to: string[], go: () => Promise<unknown>) {
    const all = [...(box.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
    const at = all.findIndex((one) => one.dataset.row === row.id);
    const near = [...all.slice(at + 1), ...all.slice(0, Math.max(at, 0)).reverse()];
    const ids = near.map((one) => one.dataset.row ?? "");
    const next = () => {
      if (document.activeElement !== document.body) return;
      const picks = ids.map((one) =>
        box.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(one)}"] .pick`),
      );
      const heading = box.current?.querySelector<HTMLElement>("[data-page-focus]");
      (picks.find((one) => one) ?? heading)?.focus({ preventScroll: true });
    };
    void follow(row.id, to, go).then(() => requestAnimationFrame(next));
  }
  const makes = (row: EpicRow, to: Change) =>
    act(row, ["[data-does=more] button", ".pick"], () => change(p, [row.item.id], to));
  // What was changed together was ticked, and is again once the owner took that back.
  const { back: undone } = useAnswerDesk();
  const changed = useRef<readonly string[]>([]);
  const cameBack = useRef(undone);
  useEffect(() => {
    if (!undone || cameBack.current === undone) return;
    cameBack.current = undone;
    const again = changed.current.filter((one) => undone.ticks?.includes(one));
    if (again.length) set([...new Set([...ticked, ...again])]);
  }, [undone, set, ticked]);
  /** One change to all that is ticked. What it doesn't fit stays ticked. */
  async function changeAll(to: Change) {
    const made = await change(p, ticked, to);
    if (!made) return;
    changed.current = ticked;
    set([...made.left.map((one) => one.id), ...made.rest]);
    requestAnimationFrame(() => {
      // The bar can be gone with its last tick.
      if (document.activeElement !== document.body) return;
      const rows = [...(box.current?.querySelectorAll<HTMLElement>("[data-pick]") ?? [])];
      const [first] = ticked.map((one) =>
        rows.find((row) => row.closest(`[data-row="${CSS.escape(pictureId(p, one))}"]`)),
      );
      const heading = box.current?.querySelector<HTMLElement>("[data-page-focus]");
      (first ?? heading)?.focus({ preventScroll: true });
    });
  }
  const what = ticked.length === 1 ? nameOf(p, ticked[0] ?? "") : `${ticked.length} issues`;
  const rowOf = (row: EpicRow) => (
    <EpicLine
      key={row.id}
      row={row}
      {...opens}
      {...(row.waits ? { waits: waitsRow(row.waits) } : {})}
      does={{
        ...{ now, moves, act, others: elsewhere, ...order.ways(row) },
        ask: (what, { key, item }) => ask({ what, key, id: item.id, row }),
      }}
      drag={order.drag(row)}
      tick={
        tickable.includes(row.item.id) || ticked.includes(row.item.id)
          ? {
              on: ticked.includes(row.item.id),
              press: (range) => tick(row.item.id, range),
            }
          : undefined
      }
    />
  );
  const part = (one: EpicView["parts"][number]) => {
    const { id: name, rows } = one;
    const more = name === "needs" ? others : [];
    const line = name === "next" && !over && (
      <EpicAdd {...{ project: p, epic: id, now, sendsFor, field }} open={adding} setOpen={add} />
    );
    const there = rows.length + more.length;
    if (name === "done") {
      if (!there) return null;
      return (
        <details
          key={name}
          className="epic-part epic-fold"
          data-part={name}
          open={done}
          onToggle={(e) => showDone(e.currentTarget.open)}
        >
          <summary>
            <Head id={name} n={countOf(latest.view, name)} />
          </summary>
          {done && <ul>{rows.map(rowOf)}</ul>}
        </details>
      );
    }
    if (!there && !line) return null;
    return (
      <section
        key={name}
        className="epic-part"
        data-part={name}
        aria-label={partNames(names)[name]}
      >
        {there > 0 && (
          <h2>
            <Head id={name} n={countOf(latest.view, name)} />
          </h2>
        )}
        {there > 0 && (
          <ul {...(name === "next" ? order.list : {})}>
            {rows.map(rowOf)}
            {more.map(({ key, title, ...one }) => (
              <li key={one.id} className="epic-row epic-other" data-keeps>
                <span className="key">{key}</span>
                <span className="epic-title">
                  <bdi>{title}</bdi>
                </span>
                <WaitsButton {...waitsRow(one)} of={`${key ?? ""} ${title}`} />
              </li>
            ))}
          </ul>
        )}
        {line}
      </section>
    );
  };
  return (
    <section className="issues-page epic-page" aria-label={item.title} {...within}>
      <header className="issues-head" ref={head}>
        <div className="issues-top">
          <Crumbs path={[path]} current={item.title} {...(back ? { back } : {})} />
          <div className="epic-do">
            {!over && (
              <button
                type="button"
                className="soft"
                onClick={() => {
                  if (!adding) return add(true);
                  field.current?.scrollIntoView({ block: "center" });
                  field.current?.focus();
                }}
              >
                Add an issue
              </button>
            )}
            {/* One button for both, so that the focus stays on it. A double click does only the first. */}
            <button
              type="button"
              className="soft"
              onClick={({ detail }) => {
                if (detail > 1) return;
                if (over) void reopen(p, id);
                else close(p, id);
              }}
            >
              {over ? "Reopen" : "Close epic"}
            </button>
            <MoreMenu
              label="More for this epic"
              choices={[
                { id: "edit", name: "Edit", run: edit },
                {
                  id: "steps",
                  name: agentWork ? "Hide agent subtasks" : "Show agent subtasks",
                  run: () => showAgentWork(!agentWork),
                },
              ]}
            />
          </div>
        </div>
        <div className="epic-line">
          <span className="epic-when">
            <When project={p} item={item} />
          </span>
          <p role="status">
            <EpicGoing going={going} over={over} />
          </p>
          <span role="status">
            {/* It has its place also while there is nothing new, so nothing moves when it comes. */}
            <button
              type="button"
              className="newer"
              data-on={newer}
              onClick={() => {
                show();
                box.current?.querySelector<HTMLElement>("[data-page-focus]")?.focus();
              }}
            >
              Show new changes
            </button>
          </span>
        </div>
        {when === "Later" && (
          <p className="dim">{alongWords(p, item, workspace(p).items, { now, names })}</p>
        )}
      </header>
      <div className="epic-body" style={{ "--long": wide } as CSSProperties}>
        <Top
          project={p}
          item={item}
          update={update}
          select={select}
          now={now}
          asks={asks}
          is={is}
          id={asksId}
        />
        {parts.slice(0, -1).map(part)}
        {inside.length > 0 && (
          <section className="epic-part" data-part="inside" aria-label="Also in this epic">
            <h2>
              Also in this epic <span>{inside.length}</span>
            </h2>
            <ul>
              {inside.map((one) => (
                <Inside key={one.id} project={p} item={one} open={() => select(one.id)} />
              ))}
            </ul>
          </section>
        )}
        {parts.slice(-1).map(part)}
        <FoldsOf.Provider value={folds}>
          <Changes.Provider value={changes}>
            <About
              {...{ project: p, item, now, update, select, topics, talk, shown, asks }}
              openTopic={(topic, message) => openTopic(p.id, topic, message)}
              openRequirement={(one) => openRequirement(p, one)}
            />
          </Changes.Provider>
        </FoldsOf.Provider>
      </div>
      {ticked.length > 0 && (
        <EpicBar
          {...{ project: p, epic: id, ids: ticked, now }}
          busy={ticked.some((one) => desk.changing.has(pictureId(p, one)))}
          change={(to) => void changeAll(to)}
          hold={() => hold(true)}
          clear={() => {
            set([]);
            box.current?.querySelector<HTMLElement>("[data-page-focus]")?.focus({
              preventScroll: true,
            });
          }}
        />
      )}
      {holding && (
        <AskHold
          what={what}
          choose={(reason) => void changeAll({ to: "hold", reason })}
          leave={() => hold(false)}
        />
      )}
      {asking?.what === "epic" && (
        <AskEpic
          {...{ project: p, epic: id, what: asking.key, names: { lanes, stages } }}
          choose={(epic) => makes(asking.row, { to: "epic", epic })}
          leave={() => ask(undefined)}
        />
      )}
      {asking?.what === "hold" && (
        <AskHold
          what={asking.key}
          choose={(reason) => makes(asking.row, { to: "hold", reason })}
          leave={() => ask(undefined)}
        />
      )}
      <span role="status" className="sr-only">
        {moves.said}
      </span>
      <KeepsSize box={box} on={reads} turn={turn} />
    </section>
  );
}
function Head({ id, n }: { id: EpicView["parts"][number]["id"]; n: number }) {
  const names = useNames();
  return (
    <>
      {partNames(names)[id]} <span>{n}</span>
    </>
  );
}

/**
 * What goes wrong with the epic itself, and what it asks the owner or waits for else. Nothing when
 * all is well.
 */
function Top({
  id,
  asks,
  is,
  ...props
}: Omit<Parameters<typeof Troubles>[0], "send" | "asks" | "but"> & {
  asks: Asks | undefined;
  update: (p: Project) => void;
  /** What it is, in the words of the Inbox, also while it is nobody's turn or someone else's. */
  is: Told | undefined;
  /** For what is described by it. */
  id: string;
}) {
  const { project, item, update } = props;
  const { send, error, busy } = useSend(project, update);
  return (
    <fieldset className="epic-top-says" disabled={busy}>
      {error && <p role="alert">{error}</p>}
      {asks ? <AsksLine asks={asks} item={item.id} id={id} /> : is && <WhatItIs is={is} id={id} />}
      <Troubles {...props} asks={asks} send={send} />
    </fieldset>
  );
}
/** Saves what the owner changes about the epic itself, by the rules of the panel. */
function useSend(project: Project, update: (p: Project) => void) {
  const write = useWrite([project], update);
  const heldBack = useHeldBack();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async (
    action: Parameters<Send>[0],
    opened?: Parameters<Send>[1],
  ): Promise<boolean> => {
    const from = document.activeElement;
    const once = async (anyway: boolean) => {
      setBusy(true);
      const sent = await write(project, action, opened, anyway);
      setBusy(false);
      setError(sent.ok || sent.held ? "" : sent.text);
      return sent;
    };
    const sent = await once(false);
    if (!sent.ok && sent.held) return heldBack(project, action, sent.held, once);
    // A field that saves is off for a moment, and the focus stays on it.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body && from instanceof HTMLElement)
        from.focus({ preventScroll: true });
    });
    return sent.ok;
  };
  return { send, error, busy };
}

/** All else there is about the epic, which stays folded until the owner wants it. */
function About({
  project,
  item,
  now,
  update,
  select,
  topics,
  talk,
  shown,
  asks,
  openTopic,
  openRequirement,
}: Pick<Props, "project" | "now" | "update" | "topics" | "talk" | "shown"> & {
  item: Item;
  asks: Asks | undefined;
  select: (id: string) => void;
  openTopic: (topic: string, message?: string) => void;
  openRequirement: (requirement: string) => void;
}) {
  const [fold, setOpen] = useFold("About this epic");
  const turn = talk?.turn;
  useEffect(() => {
    if (turn === undefined) return;
    setOpen(true);
    // Back brings them to the page as they left it, and not to this once more.
    shown();
  }, [turn]);
  const { send, error, busy } = useSend(project, update);
  const asked = askedOf(project, item.id);
  const met = metWords(asked);
  return (
    <details className="epic-part epic-fold" data-part="about" {...fold}>
      <summary>About this epic {met && <span>{met}</span>}</summary>
      {fold.open && (
        <fieldset className="panel-body work epic-about" disabled={busy}>
          {error && <p role="alert">{error}</p>}
          <IssueView
            {...{ project, item, now, send, select, openTopic, topics, talk, asks }}
            entry={undefined}
            page={
              asked.length > 0 && (
                <section className="panel-part epic-asked" aria-label="Requirements">
                  <h3>Requirements</h3>
                  {asked.map((view) => (
                    <div key={view.record.id}>
                      <button
                        type="button"
                        className="text-link item-link"
                        data-nav={`requirement:${view.record.id}`}
                        onClick={() => openRequirement(view.record.id)}
                      >
                        <span className="key">{requirementKey(project, view)}</span>{" "}
                        <bdi>{view.record.title}</bdi>
                      </button>
                      <Asked record={view.record} met={(n) => criterionMet(view, n)} />
                    </div>
                  ))}
                </section>
              )
            }
          />
        </fieldset>
      )}
    </details>
  );
}

/** Another epic or a milestone that is in this one, and how it stands. */
function Inside({ project, item, open }: { project: Project; item: Item; open: () => void }) {
  const prefs = useContext(Config);
  const names = useNames();
  const says =
    item.kind === "Epic"
      ? whenName(whenOf(item, prefs.lanes), prefs)
      : stageText(item, workspace(project).items, undefined, false, names);
  return (
    <li className="epic-row" data-row={pictureId(project, item.id)} data-keeps>
      <span className="epic-title">
        <button
          type="button"
          className="pick"
          data-pick
          data-nav={`item:${item.id}`}
          onClick={open}
        >
          <bdi>{item.title}</bdi>
        </button>
      </span>
      <span className="epic-inside">{says}</span>
    </li>
  );
}
