import { type DragEvent, type ReactNode, type RefObject, useContext, useState } from "react";
import type { Definition } from "../../packages/contracts/preferences";
import type { Item } from "../../packages/contracts/work";
import { toIdeaWrong } from "../../packages/core/becomes";
import { type IdeaNow, type IdeasIn, ideasId } from "../../packages/core/ideasColumn";
import {
  type Board,
  type BoardColumn,
  freshWords,
  olderWords,
  opensOn,
} from "../../packages/core/issuesBoard";
import { type Listed, stageOf, whoWords } from "../../packages/core/issuesPage";
import { asksFirst } from "../../packages/core/settle";
import { type StatusMove, statusMoves } from "../../packages/core/statusMoves";
import { focusRow } from "./focusRow";
import { EpicName, IssueNotes, type Opens, PickIssue } from "./IssueList";
import { IssueSign } from "./IssueSign";
import { type MenuChoice, MoreMenu } from "./MoreMenu";
import { Config } from "./Settings";
import { ProjectDot } from "./TopBar";
import { useFollow } from "./useFollow";
import { Connected, InMessages } from "./Waiting";

/** How many cards a column shows at first, and how many more each time. */
export const boardStep = 50;

/** Whether nobody has started it, so that it can go back to the ideas. */
export const isNew = (row: Listed) =>
  !row.gone &&
  !row.away &&
  row.item.stage === "To do" &&
  !toIdeaWrong(row.project, row.item.id, new Date());
/** The issues by status (W21, B133). A card goes to another one by dragging it, or by its menu. */
export function IssueBoard({
  board,
  box,
  several,
  most,
  more,
  column,
  setColumn,
  looksAt,
  held,
  hold,
  move,
  make,
  toOlder,
  toFresh,
  today,
  now,
  asks,
  ideas,
  idea,
  work,
  toIdea,
  epic,
  ...opens
}: {
  board: Board;
  /** The page, where the focus follows a card that was moved. */
  box: RefObject<HTMLElement | null>;
  /** Of more than one project, so a card says which it is in. */
  several: boolean;
  /** How many cards a column shows, by its status. */
  most: (column: string) => number;
  more: (column: string) => void;
  /** The one the owner chose, where there is only room for one. */
  column: string | undefined;
  setColumn: (column: string) => void;
  /** The projects and the filters. With others the board opens anew, unless the owner chose. */
  looksAt: string;
  /** The card the owner drags. */
  held: Listed | undefined;
  hold: (row: Listed | undefined) => void;
  move: (row: Listed, to: Definition) => Promise<void>;
  /** What its menu offers. */
  make: (row: Listed, move: StatusMove) => Promise<void>;
  /** The list of all that is done, and of the bugs nobody has sorted yet. */
  toOlder: (column: string) => void;
  toFresh: () => void;
  today: string;
  now: number;
  /** What agents' sessions ask of the owner, by row. */
  asks: ReadonlyMap<string, string>;
  /** The ideas, which stand first (B153), and how many there are now. */
  ideas: IdeasIn & { count: number; draw: (alone: boolean) => ReactNode };
  /** The idea the owner drags. */
  idea: IdeaNow | undefined;
  /** Opens "Work on this?" for it. A drop saves nothing. */
  work: (idea: IdeaNow) => void;
  /** Makes an idea of an issue nobody has started. */
  toIdea: (row: Listed) => Promise<unknown>;
  /** The epic that everything here is in, as the filters have it. */
  epic: string;
} & Opens) {
  const { stages, review } = useContext(Config);
  const there = useContext(Connected);
  const talk = useContext(InMessages);
  const [over, setOver] = useState<string>();
  const follow = useFollow(box);
  const [first] = board.columns;
  const { fresh } = board;
  // It stays on the one it opened on, also when the owner moves the last card out of it.
  const [opened, open] = useState<{ looksAt: string; id: string }>();
  let start = opened?.looksAt === looksAt ? opened.id : undefined;
  if (!start) {
    start = opensOn(board, asks, { standard: { review, now }, there }, ideas);
    if (start) open({ looksAt, id: start });
  }
  const alone = [column, start, first?.id].find(
    (one) => one === ideasId || board.columns.some(({ id }) => id === one),
  );
  /** What waits in a card comes before any other status, so its menu leads there and has nothing else. */
  function choicesOf(row: Listed): MenuChoice[] {
    if (row.gone) return [];
    const on = [".more-menu>button", ".pick"];
    const { project: p, item } = row;
    const first = asksFirst(p, item, undefined);
    const toDo = stages.find(({ semantic }) => semantic === "To do");
    if (first && toDo) {
      const name = `Open its ${first.is === "check" ? "review" : first.is}`;
      return [{ id: "waits", name, run: () => void move(row, toDo) }];
    }
    return [
      ...statusMoves(p, item, { now, talk, prefs: { stages } }).map((to) => ({
        ...{ id: to.to.id, name: to.name, not: to.not },
        run: () => void follow(row.id, on, () => make(row, to)),
      })),
      ...(isNew(row)
        ? [
            {
              id: ideasId,
              name: "Move to Ideas",
              run: () => void follow(row.id, on, () => toIdea(row)),
            },
          ]
        : []),
    ];
  }
  function onColumn({ id }: BoardColumn) {
    const semantic = stages.find((stage) => stage.id === id)?.semantic as Item["stage"] | undefined;
    /** Wherever a card would go that waits for a check or for the owner, that opens instead. */
    const first = held && asksFirst(held.project, held.item, semantic, talk);
    const takes = idea
      ? semantic === "To do" && !idea.gone
      : !!held && !held.gone && (!!held.away || stageOf(held, stages) !== id);
    return {
      "data-over": (over === id && takes) || undefined,
      "data-drop": !takes
        ? undefined
        : idea
          ? "Opens “Work on this?”"
          : first
            ? `Opens its ${first.is}`
            : undefined,
      onDragOver: (e: DragEvent) => {
        if (!takes) return;
        e.preventDefault();
        if (over !== id) setOver(id);
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(undefined);
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        const to = stages.find((stage) => stage.id === id);
        if (idea && takes) work(idea);
        else if (held && to && takes) void move(held, to);
        hold(undefined);
        setOver(undefined);
      },
    };
  }
  return (
    <>
      <nav className="issue-one" aria-label="Status to show">
        <button
          type="button"
          data-keeps="size"
          aria-pressed={alone === ideasId}
          onClick={() => setColumn(ideasId)}
        >
          Ideas <span>{ideas.count}</span>
        </button>
        {board.columns.map(({ id, name, count }) => (
          <button
            key={id}
            type="button"
            data-keeps="size"
            aria-pressed={id === alone}
            onClick={() => setColumn(id)}
          >
            {name} <span>{count}</span>
          </button>
        ))}
      </nav>
      <div className="issue-board">
        {ideas.draw(alone === ideasId)}
        {board.columns.map((one) => {
          const { id, name, cards, count, done, older } = one;
          const shown = cards.slice(0, most(id));
          return (
            <section
              key={id}
              className="issue-column"
              aria-label={name}
              data-alone={id === alone || undefined}
              {...onColumn(one)}
            >
              <h2>
                {name} <span>{count}</span>
              </h2>
              {one === first && fresh !== undefined && (
                <p className="dim">
                  {freshWords(fresh)}.{" "}
                  {fresh > 0 && (
                    <button type="button" className="text-link" onClick={toFresh}>
                      Show in list
                    </button>
                  )}
                </p>
              )}
              <ul>
                {shown.map((row) => (
                  <li
                    key={row.id}
                    className="issue-card"
                    data-row={row.id}
                    data-keeps
                    data-current={opens.isOpen(row) || undefined}
                    data-held={held?.id === row.id || undefined}
                    draggable={!row.gone}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      // Without any text some systems don't start a drag at all.
                      e.dataTransfer.setData("text/plain", row.item.title);
                      hold(row);
                    }}
                    onDragEnd={() => {
                      hold(undefined);
                      setOver(undefined);
                    }}
                  >
                    <div className="issue-card-top">
                      <h3>
                        <PickIssue row={row} {...opens} />
                      </h3>
                      <CardMenu title={row.item.title} choices={choicesOf(row)} />
                    </div>
                    <div className="issue-card-says">
                      <IssueNotes row={row} today={today} now={now} asks={asks} />
                    </div>
                    <p className="dim">
                      <IssueSign row={row} />
                      <span className="key">{row.key}</span>
                      {several && (
                        <span className="issue-of">
                          <ProjectDot id={row.project.id} /> <bdi>{row.project.title}</bdi>
                        </span>
                      )}
                      <EpicName row={row} of={epic} />
                      {row.who && <bdi className="issue-who">{whoWords(row.who)}</bdi>}
                    </p>
                  </li>
                ))}
              </ul>
              {cards.length > shown.length && (
                <button
                  type="button"
                  className="soft issue-more"
                  onClick={() => focusRow(box, () => more(id), cards[shown.length]?.id)}
                >
                  Show {Math.min(cards.length - shown.length, boardStep)} more
                </button>
              )}
              {!cards.length && <p className="dim">Nothing here.</p>}
              {done && older > 0 && (
                <p className="dim">
                  {olderWords(older)}.{" "}
                  <button type="button" className="text-link" onClick={() => toOlder(id)}>
                    Show all done
                  </button>
                </p>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
/** None where nothing can be done with the card, as while an agent works on it. */
const CardMenu = ({ title, choices }: { title: string; choices: MenuChoice[] }) =>
  choices.length > 0 && <MoreMenu label={`Move ${title}`} title="Move" choices={choices} />;
