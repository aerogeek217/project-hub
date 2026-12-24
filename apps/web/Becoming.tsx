import { createContext, useContext, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { type Definition, display } from "../../packages/contracts/preferences";
import {
  type Becomes,
  type Before,
  become,
  becomesWrong,
  type Made,
  moveTo,
  unbecome,
} from "../../packages/core/becomes";
import { type Doing, pictureId } from "../../packages/core/picture";
import type { Sends } from "../../packages/core/sends";
import { nameOf } from "../../packages/core/triagePage";
import type { Told } from "./Answers";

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
}: {
  project: (id: string) => Project | undefined;
  sendsFor: (p: Project) => Sends;
  say: (told: Told) => void;
  waitFor: (save: Promise<boolean>) => void;
  lanes: Definition[];
}): Becoming {
  const [doing, setDoing] = useState<ReadonlyMap<string, Doing>>(new Map());
  const under = useRef(new Set<string>());
  const laneName = (id: string) => display(lanes, id);
  /** One at a time for each, so that a second press doesn't answer what the first one changes. */
  async function run<T extends Made>(
    p: Project,
    id: string,
    what: Doing | undefined,
    go: () => Promise<T>,
  ) {
    const key = pictureId(p, id);
    if (under.current.has(key)) return undefined;
    under.current.add(key);
    if (what) setDoing((had) => new Map(had).set(key, what));
    const going = go();
    waitFor(going.then(({ ok }) => ok));
    try {
      return await going;
    } finally {
      under.current.delete(key);
      setDoing((had) => new Map([...had].filter(([one]) => one !== key)));
    }
  }
  const line = (p: Project, id: string) => ({
    id,
    projectId: p.id,
    open: { item: id, label: `Open ${nameOf(p, id)}` },
  });
  /** Undo in the bar. What didn't get through can be taken back again, from where it stopped. */
  function undoing<T>(
    p: Project,
    id: string,
    from: T,
    back: (now: Project, from: T) => Promise<Made & { rest?: T }>,
  ) {
    return async () => {
      const now = project(p.id) ?? p;
      say({ ...line(now, id), text: `Taking back ${nameOf(now, id)}…`, busy: true });
      const going = back(now, from);
      waitFor(going.then(({ ok }) => ok));
      const { project: then, text, rest } = await going;
      const again = rest === undefined ? undefined : undoing(then, id, rest, back);
      say({ ...line(then, id), text, ...(again ? { undo: () => void again() } : {}) });
    };
  }
  const takeBack = (p: Project, before: Before) =>
    undoing(p, before.id, before, (now, from) => unbecome(sendsFor(now), now, from));
  return {
    doing,
    refuse: (p, id, text) => say({ ...line(p, id), text }),
    async become(p, id, to, seen = p) {
      const wrong = becomesWrong(p, id, to, new Date());
      if (wrong) {
        say({ ...line(p, id), text: wrong });
        return false;
      }
      const made = await run(p, id, doingOf(to), () =>
        become(sendsFor(p), p, id, to, laneName, seen),
      );
      if (!made) return false;
      const undo = made.ok && made.before ? takeBack(made.project, made.before) : undefined;
      say({
        ...line(made.project, id),
        text: made.text,
        ...(undo ? { undo: () => void undo() } : {}),
      });
      return made.ok;
    },
    async move(p, id, lane, seen = p) {
      const sent = await run(p, id, { to: "epic", lane }, () =>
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
        ...line(sent.project, id),
        text: sent.text,
        ...(undo ? { undo: () => void undo() } : {}),
      });
      return sent.ok;
    },
  };
}
