import { type HTMLAttributes, useState } from "react";

/** Where what is dragged would land: before or after one of the cards. */
type Spot = { id: string; before: boolean; stacked: boolean };
export type DragCard = HTMLAttributes<HTMLLIElement> & {
  draggable?: boolean;
  "data-held"?: true | undefined;
  "data-over"?: "left" | "right" | "top" | "bottom" | undefined;
};

/**
 * Puts the cards on Projects in the owner's own order by dragging them (B235). The half of a card
 * that the pointer is over says on which side of it the dragged one lands, and a line shows it.
 */
export function useCardDrag(
  place: (id: string, to: { before: string } | { after: string }) => void,
  /** What is dragged. The page keeps it, since nothing else may move under it. */
  [held, hold]: readonly [string | undefined, (id: string | undefined) => void],
) {
  const [over, setOver] = useState<Spot>();
  const end = () => {
    hold(undefined);
    setOver(undefined);
  };
  return {
    /** For the list of cards, which has gaps between them where it can be dropped too. */
    list: {
      onDragOver: (e) => {
        if (held !== undefined) e.preventDefault();
      },
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(undefined);
      },
      onDrop: (e) => {
        if (held === undefined) return;
        e.preventDefault();
        if (over && over.id !== held)
          place(held, over.before ? { before: over.id } : { after: over.id });
        end();
      },
    } satisfies HTMLAttributes<HTMLUListElement>,
    card(id: string, title: string): DragCard {
      const lands = held !== undefined && held !== id && over?.id === id ? over : undefined;
      const side = lands?.stacked ? (["top", "bottom"] as const) : (["left", "right"] as const);
      return {
        draggable: true,
        "data-held": held === id || undefined,
        "data-over": lands && side[lands.before ? 0 : 1],
        onDragStart: (e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", title);
          hold(id);
        },
        onDragEnd: end,
        onDragOver: (e) => {
          if (held === undefined) return;
          const box = e.currentTarget.getBoundingClientRect();
          // In a narrow window they stand below each other, and else side by side.
          const stacked = (e.currentTarget.parentElement?.clientWidth ?? 0) < 2 * box.width;
          const before = stacked
            ? e.clientY < box.top + box.height / 2
            : e.clientX < box.left + box.width / 2;
          if (over?.id !== id || over.before !== before) setOver({ id, before, stacked });
        },
      };
    },
  };
}
