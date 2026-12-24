import { type DragEvent, type RefObject, useContext, useState } from "react";
import type { Definition } from "../../packages/contracts/preferences";
import {
  type Board,
  type BoardColumn,
  freshWords,
  olderWords,
  opensOn,
  waitsForCheck,
} from "../../packages/core/issuesBoard";
import { type Listed, stageOf, whoWords } from "../../packages/core/issuesPage";
import { focusRow } from "./focusRow";
import { EpicName, IssueNotes, type Opens, PickIssue } from "./IssueList";
import { IssueSign } from "./IssueSign";
import { MoreMenu } from "./MoreMenu";
import { Config } from "./Settings";
import { ProjectDot } from "./TopBar";
import { useFollow } from "./useFollow";

/** How many cards a column shows at first, and how many more each time. */
export const boardStep = 50;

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
  toOlder,
  toFresh,
  today,
  asks,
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
  /** The list of all that is done, and of the bugs nobody has sorted yet. */
  toOlder: (column: string) => void;
  toFresh: () => void;
  today: string;
  /** What agents' sessions ask of the owner, by row. */
  asks: ReadonlyMap<string, string>;
  /** The epic that everything here is in, as the filters have it. */
  epic: string;
} & Opens) {
  const { stages } = useContext(Config);
  const [over, setOver] = useState<string>();
  const follow = useFollow(box);
  const [first] = board.columns;
  const { fresh } = board;
  // It stays on the one it opened on, also when the owner moves the last card out of it.
  const [opened, open] = useState<{ looksAt: string; id: string }>();
  let start = opened?.looksAt === looksAt ? opened.id : undefined;
  if (!start) {
    start = opensOn(board, asks);
    if (start) open({ looksAt, id: start });
  }
  const alone = [column, start, first?.id].find((one) =>
    board.columns.some(({ id }) => id === one),
  );
  /** Wherever a card would go that waits for a check, that opens instead. */
  const checked = !!held && waitsForCheck(held.project, held.item);
  function onColumn({ id }: BoardColumn) {
    const takes = !!held && !held.gone && (!!held.away || stageOf(held, stages) !== id);
    const review = stages.find((stage) => stage.id === id)?.semantic === "Review";
    return {
      "data-over": (over === id && takes) || undefined,
      "data-drop": takes && checked && !review ? "Opens its check" : undefined,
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
        if (held && to && takes) void move(held, to);
        hold(undefined);
        setOver(undefined);
      },
    };
  }
  return (
    <>
      <nav className="issue-one" aria-label="Status to show">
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
                      Show in the list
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
                      <MoreMenu
                        label={`Move ${row.item.title}`}
                        title="Move"
                        choices={(row.gone ? [] : stages)
                          .filter(({ id }) => row.away || id !== stageOf(row, stages))
                          .map((stage) => ({
                            id: stage.id,
                            name: `Move to ${stage.name}`,
                            run: () =>
                              void follow(row.id, [".more-menu>button"], () => move(row, stage)),
                          }))}
                      />
                    </div>
                    <div className="issue-card-says">
                      <IssueNotes row={row} today={today} asks={asks} />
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
                    Show everything that's done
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
