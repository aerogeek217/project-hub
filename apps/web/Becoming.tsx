import { createContext, useContext } from "react";
import type { Project } from "../../packages/contracts";
import { type Definition, display } from "../../packages/contracts/preferences";
import {
  type Becomes,
  type Before,
  become,
  becomesWrong,
  fromIdea,
  moveTo,
  toIdea,
  unbecome,
} from "../../packages/core/becomes";
import { type Doing, pictureId } from "../../packages/core/picture";
import type { Sends } from "../../packages/core/sends";
import { lineOf, type SavingDesk, useSaving } from "./useSaving";

/** What the owner makes of an idea and where they put an epic, from the page and from the panel (B132). */
export type Becoming = {
  /** What is on its way, by `pictureId`, so that the page shows it at once. */
  doing: ReadonlyMap<string, Doing>;
  /**
   * Saves what becomes of an idea and says so in the bar, with Undo. `seen` is the project as the
   * owner had it before them, where that is from before an agent's last write.
   */
  become: (p: Project, id: string, to: Becomes, seen?: Project) => Promise<boolean>;
  /** The same for an epic that goes to another lane. */
  move: (p: Project, id: string, lane: string, seen?: Project) => Promise<boolean>;
  /** Planned work nobody has started goes back to the ideas (B153). */
  toIdea: (p: Project, id: string, seen?: Project) => Promise<boolean>;
  /** Says why something can't be, where nothing was saved. */
  refuse: (p: Project, id: string, text: string) => void;
};
const BecomingDesk = createContext<Becoming | undefined>(undefined);
export const BecomingOf = BecomingDesk.Provider;
export function useBecomingDesk(): Becoming {
  const desk = useContext(BecomingDesk);
  if (!desk) throw Error("No desk for ideas");
  return desk;
}

const doingOf = (to: Becomes): Doing | undefined =>
  to.to === "epic" || to.to === "issue" ? to : to.to === "drop" ? { to: "away" } : undefined;

/** The one desk, which the frame holds, since the owner can leave the page before all is saved. */
export function useBecoming({
  project,
  sendsFor,
  say,
  waitFor,
  lanes,
}: SavingDesk & {
  sendsFor: (p: Project) => Sends;
  lanes: Definition[];
}): Becoming {
  const { doing, run, undoing } = useSaving<Doing>({ project, say, waitFor });
  const laneName = (id: string) => display(lanes, id);
  const takeBack = (p: Project, before: Before) =>
    undoing(p, before.id, before, (now, from) => unbecome(sendsFor(now), now, from));
  return {
    doing,
    refuse: (p, id, text) => say({ ...lineOf(p, id), text }),
    async become(p, id, to, seen = p) {
      const wrong = becomesWrong(p, id, to, new Date());
      if (wrong) {
        say({ ...lineOf(p, id), text: wrong });
        return false;
      }
      const made = await run(pictureId(p, id), doingOf(to), () =>
        become(sendsFor(p), p, id, to, laneName, seen),
      );
      if (!made) return false;
      const undo = made.ok && made.before ? takeBack(made.project, made.before) : undefined;
      say({
        ...lineOf(made.project, id),
        text: made.text,
        ...(undo ? { undo: () => void undo() } : {}),
      });
      return made.ok;
    },
    async toIdea(p, id, seen = p) {
      const sent = await run(pictureId(p, id), undefined, () => toIdea(sendsFor(p), p, id, seen));
      if (!sent) return false;
      const undo =
        sent.ok && sent.was
          ? undoing(sent.project, id, sent.was, (now, was) => fromIdea(sendsFor(now), now, was))
          : undefined;
      say({
        ...lineOf(sent.project, id),
        text: sent.text,
        ...(undo ? { undo: () => void undo() } : {}),
      });
      return sent.ok;
    },
    async move(p, id, lane, seen = p) {
      const sent = await run(pictureId(p, id), { to: "epic", lane }, () =>
        moveTo(sendsFor(p), p, id, lane, laneName, { seen }),
      );
      if (!sent) return false;
      const { was } = sent;
      const undo =
        sent.ok && was !== undefined && was !== lane
          ? undoing(sent.project, id, was, (now, to) =>
              moveTo(sendsFor(now), now, id, to, laneName, { from: lane }),
            )
          : undefined;
      say({
        ...lineOf(sent.project, id),
        text: sent.text,
        ...(undo ? { undo: () => void undo() } : {}),
      });
      return sent.ok;
    },
  };
}
