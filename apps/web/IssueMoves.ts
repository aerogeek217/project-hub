import { useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Definition, Preferences } from "../../packages/contracts/preferences";
import { orderMost } from "../../packages/contracts/work";
import { backlogIds, placed, placeIssue, planFor } from "../../packages/core/backlog";
import { moveIssue, reopenAsks, waitsForCheck } from "../../packages/core/issuesBoard";
import { pictureId } from "../../packages/core/picture";
import type { Sends } from "../../packages/core/sends";
import { workspace } from "../../packages/core/work";
import { lineOf, type SavingDesk, useSaving } from "./useSaving";

/** What the owner moves on the board and in the backlog (B133). */
export type IssueMoves = {
  /** The status a card was put under, by the ID of its row, while Hub saves it. */
  doing: ReadonlyMap<string, string>;
  /** The order of a project's backlog, while Hub saves it. */
  placing: ReadonlyMap<string, readonly string[]>;
  /** What a move in the backlog did, for who can't see it. */
  said: string;
  /** To another status, as the panel does it. What waits for a check opens that. */
  move: (p: Project, id: string, to: Definition, from: string) => Promise<void>;
  /** What the owner has to say yes to before something that is done goes back to work. */
  asks: { text: string; answer: (sure: boolean) => void } | undefined;
  /** Before another one in the backlog, or to its end. */
  place: (p: Project, id: string, before: string | undefined) => Promise<void>;
  /** Into the backlog, for one that is planned for later. Gives the place it has there. */
  plan: (p: Project, id: string) => Promise<number | undefined>;
};
/** The frame holds them, since the owner can leave the page before all is saved. */
export function useIssueMoves({
  sendsFor,
  prefs,
  openCheck,
  ...desk
}: SavingDesk & {
  sendsFor: (p: Project) => Sends;
  prefs: Pick<Preferences, "stages" | "priorities">;
  /** Opens the check that some work waits for. */
  openCheck: (p: Project, id: string) => void;
}): IssueMoves {
  const { say, waitFor } = desk;
  const { doing, run, undoing } = useSaving<string>(desk);
  const [placing, setPlacing] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  /** The same at once, for a second press before the page is drawn again, and how many are on their way. */
  const orders = useRef(new Map<string, { ids: readonly string[]; left: number }>());
  const [said, tell] = useState("");
  const [asks, ask] = useState<IssueMoves["asks"]>();
  const sureOf = (text: string) =>
    new Promise<boolean>((resolve) => {
      ask({
        text,
        answer(sure) {
          ask(undefined);
          resolve(sure);
        },
      });
    });
  const showOrders = () =>
    setPlacing(new Map([...orders.current].map(([id, { ids }]) => [id, ids])));
  return {
    doing,
    placing,
    said,
    asks,
    async move(p, id, to, from) {
      const item = workspace(p).items.get(id);
      if (item && to.semantic !== "Review" && waitsForCheck(p, item)) return openCheck(p, id);
      const go = (sure: string | undefined) => {
        const now = desk.project(p.id) ?? p;
        return run(pictureId(p, id), to.id, () =>
          moveIssue(sendsFor(now), now, id, to, prefs, { from, sure }),
        );
      };
      const first = to.semantic === "Done" ? undefined : reopenAsks(p, id);
      if (first && !(await sureOf(first))) return;
      let sent = await go(first);
      // Something else would be lost by now.
      while (sent?.asks) {
        if (!(await sureOf(sent.asks))) return;
        sent = await go(sent.asks);
      }
      if (!sent) return;
      // It was sent off while the owner moved it.
      if (sent.check) return openCheck(sent.project, id);
      const back = prefs.stages.find((one) => one.id === sent.undo);
      const undo =
        back &&
        undoing(sent.project, id, back, (now, was) =>
          moveIssue(sendsFor(now), now, id, was, prefs, { from: to.id, back: true }),
        );
      say({
        ...lineOf(sent.project, id),
        text: sent.text,
        ...(undo ? { undo: () => void undo() } : {}),
      });
    },
    async place(p, id, before) {
      const had = orders.current.get(p.id);
      const ids = placed(backlogIds(p, prefs.priorities, had?.ids), id, before);
      const far = ids.indexOf(id) >= orderMost;
      if (!far) orders.current.set(p.id, { ids, left: (had?.left ?? 0) + 1 });
      showOrders();
      const going = placeIssue(sendsFor(p), p, id, prefs.priorities, before);
      waitFor(going.then(({ ok }) => ok));
      const sent = await going;
      const now = orders.current.get(p.id);
      if (!far && now) {
        // The one that is saved last leaves the order to what is stored.
        if (now.left > 1) orders.current.set(p.id, { ...now, left: now.left - 1 });
        else orders.current.delete(p.id);
      }
      showOrders();
      tell(sent.ok ? sent.text : "");
      if (!sent.ok) say({ ...lineOf(sent.project, id), text: sent.text });
    },
    async plan(p, id) {
      const lane = workspace(p).items.get(id)?.lane ?? "Later";
      const sent = await run(pictureId(p, id), undefined, () =>
        planFor(sendsFor(p), p, id, "Next", lane),
      );
      if (!sent) return undefined;
      const undo =
        sent.ok &&
        undoing(sent.project, id, lane, (now, was) => planFor(sendsFor(now), now, id, was, "Next"));
      say({
        ...lineOf(sent.project, id),
        text: sent.text,
        ...(undo ? { undo: () => void undo() } : {}),
      });
      const at = sent.ok ? backlogIds(sent.project, prefs.priorities).indexOf(id) : -1;
      return at < 0 ? undefined : at;
    },
  };
}
