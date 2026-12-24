import { type HTMLAttributes, useContext, useState } from "react";
import type { Project } from "../../packages/contracts";
import { afterThat, backlogIds } from "../../packages/core/backlog";
import type { EpicRow } from "../../packages/core/epicPage";
import type { IssueMoves } from "./IssueMoves";
import { Config } from "./Settings";

type Dragged = HTMLAttributes<HTMLLIElement> & {
  "data-held"?: true | undefined;
  "data-over"?: "before" | "after" | undefined;
};
/**
 * The order of an epic's issues in Up next, by dragging a row or by its keys (B152). It is the one
 * order of the project's backlog: next to another issue means next to it there, whatever stands
 * between them and is of no matter here.
 */
export function useOrder(
  project: Project,
  rows: readonly EpicRow[],
  moves: IssueMoves,
  /** What is dragged. The page keeps it, since nothing else may move under it. */
  [held, hold]: readonly [string | undefined, (id: string | undefined) => void],
) {
  const { priorities } = useContext(Config);
  /** Where what is dragged would land: before this one, or after the last of them. */
  const [over, setOver] = useState<{ before: string | undefined }>();
  const ids = rows.filter(({ placed, moved }) => placed && !moved).map(({ item }) => item.id);
  const before = (id: string, one: string) => moves.place(project, id, one);
  const after = (id: string, one: string) => {
    const all = backlogIds(project, priorities, moves.placing.get(project.id));
    return moves.place(project, id, afterThat(all, id, one));
  };
  const end = () => {
    hold(undefined);
    setOver(undefined);
  };
  return {
    ways({ item: { id } }: EpicRow) {
      const at = ids.indexOf(id);
      const [above, below] = at < 0 ? [] : [ids[at - 1], ids[at + 1]];
      return {
        up: above === undefined ? undefined : () => before(id, above),
        down: below === undefined ? undefined : () => after(id, below),
      };
    },
    list: {
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(undefined);
      },
      onDrop: (e) => {
        e.preventDefault();
        const last = ids.filter((id) => id !== held).at(-1);
        if (held && over && over.before !== held) {
          if (over.before) void before(held, over.before);
          else if (last) void after(held, last);
        }
        end();
      },
    } satisfies HTMLAttributes<HTMLUListElement>,
    drag({ item: { id, title } }: EpicRow): Dragged | undefined {
      const at = ids.indexOf(id);
      if (at < 0) return undefined;
      const last = at === ids.length - 1;
      const lands = held !== undefined && over;
      return {
        draggable: ids.length > 1,
        "data-held": held === id || undefined,
        "data-over": !lands
          ? undefined
          : over.before === id
            ? "before"
            : last && over.before === undefined
              ? "after"
              : undefined,
        onDragStart: (e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", title);
          hold(id);
        },
        onDragEnd: end,
        onDragOver: (e) => {
          if (held === undefined) return;
          e.preventDefault();
          const { top, height } = e.currentTarget.getBoundingClientRect();
          const to = e.clientY > top + height / 2 ? ids[at + 1] : id;
          if (!over || over.before !== to) setOver({ before: to });
        },
      };
    },
  };
}
