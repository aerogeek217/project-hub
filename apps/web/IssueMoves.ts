import { createContext, useContext, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { DiscussionsWaiting } from "../../packages/contracts/discussions";
import type { Definition, Preferences } from "../../packages/contracts/preferences";
import { type Item, orderMost } from "../../packages/contracts/work";
import { anywayWords } from "../../packages/core/answerNames";
import { backlogIds, placed, placeIssue } from "../../packages/core/backlog";
import { moveIssue, reopenAsks, startIssue, undoStart } from "../../packages/core/issuesBoard";
import { pictureId } from "../../packages/core/picture";
import type { Sends } from "../../packages/core/sends";
import { asksFirst, unsettledSteps } from "../../packages/core/settle";
import { doneAsks, type StatusMove } from "../../packages/core/statusMoves";
import type { TalkAsk } from "../../packages/core/topics";
import { workspace } from "../../packages/core/work";
import { lineOf, onward, type SavingDesk, useSaving } from "./useSaving";

/** What the owner has to say yes to before a move, and what the two buttons for that say. */
export type MoveAsks = {
  text: string;
  /** Why, a paragraph each, such as what a reviewer said against it (PH-80). */
  more?: readonly string[];
  yes: string;
  no: string;
  answer: (sure: boolean) => void;
};
/** What the owner moves on the page of an issue, on the board and in the backlog (B133, PH-96). */
export type IssueMoves = {
  /** The status a card was put under, by the ID of its row, while Hub saves it. */
  doing: ReadonlyMap<string, string>;
  /** The order of a project's backlog, while Hub saves it. */
  placing: ReadonlyMap<string, readonly string[]>;
  /** What a move in the backlog did, for who can't see it. */
  said: string;
  /** To another status. What waits for a check or for the owner opens that. */
  move: (p: Project, id: string, to: Definition, from: string) => Promise<void>;
  /** One of what `statusMoves` offers for an issue. */
  make: (p: Project, id: string, move: StatusMove) => Promise<void>;
  /** Before something that is done goes back to work, or is done and nobody has reviewed it. */
  asks: MoveAsks | undefined;
  /** Before another one in the backlog, or to its end. */
  place: (p: Project, id: string, before: string | undefined) => Promise<void>;
};
const Moves = createContext<IssueMoves | undefined>(undefined);
export const MovesOf = Moves.Provider;
export function useMoves(): IssueMoves {
  const moves = useContext(Moves);
  if (!moves) throw Error("No moves");
  return moves;
}
/** The words of the buttons for work that would be done without a review. */
export const doneButtons = { yes: "Mark as done", no: "Keep open" };
export const openButtons = { yes: "Reopen", no: "Keep closed" };
/** For what an agent waits for, which would be lost (B182). */
export const waitButtons = (n = 1) =>
  n > 1 ? { yes: "Move all", no: "Move none" } : { yes: "Move it", no: "Leave it there" };

/** The frame holds them, since the owner can leave the page before all is saved. */
export function useIssueMoves({
  sendsFor,
  prefs,
  talk,
  openAsk,
  ...desk
}: SavingDesk & {
  sendsFor: (p: Project) => Sends;
  prefs: Pick<Preferences, "stages" | "priorities" | "review">;
  /** What waits for the owner in messages. */
  talk: DiscussionsWaiting;
  /** Opens the check, the question or the plan that some work waits with. */
  openAsk: (p: Project, id: string, talk?: TalkAsk) => void;
}): IssueMoves {
  const { say, waitFor } = desk;
  const { doing, run, undoing } = useSaving<string>(desk);
  const [placing, setPlacing] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  /** The same at once, for a second press before the page is drawn again, and how many are on their way. */
  const orders = useRef(new Map<string, { ids: readonly string[]; left: number }>());
  const [said, tell] = useState("");
  const [asks, ask] = useState<IssueMoves["asks"]>();
  const sureOf = (
    asks: string | Pick<MoveAsks, "text" | "more">,
    buttons: Pick<MoveAsks, "yes" | "no">,
  ) =>
    new Promise<boolean>((resolve) => {
      ask({
        ...(typeof asks === "string" ? { text: asks } : asks),
        ...buttons,
        answer(sure) {
          ask(undefined);
          resolve(sure);
        },
      });
    });
  const showOrders = () =>
    setPlacing(new Map([...orders.current].map(([id, { ids }]) => [id, ids])));
  /** `again` is a second try, where the owner has said yes already. */
  async function move(
    p: Project,
    id: string,
    to: Definition,
    from: string,
    { anyway = false, again = false } = {},
  ) {
    const item = workspace(p).items.get(id);
    const waits = item && asksFirst(p, item, to.semantic as Item["stage"], talk);
    if (waits) return openAsk(p, id, waits.talk);
    const go = (sure: string | undefined) => {
      const now = desk.project(p.id) ?? p;
      return run(pictureId(p, id), to.id, () =>
        moveIssue(sendsFor(now), now, id, to, prefs, { from, sure, talk, anyway }),
      );
    };
    const done = to.semantic === "Done";
    // What in it comes first is said without a question, since it stays open then.
    const unchecked =
      done && !again && item?.stage !== "Done" && item
        ? !unsettledSteps(p, item, Date.now(), talk).length
        : false;
    if (unchecked && !(await sureOf(doneAsks(p, [id]), doneButtons))) return;
    const first = done ? undefined : reopenAsks(p, id);
    if (first && !(await sureOf(first, openButtons))) return;
    let sent = await go(first);
    // Something else would be lost by now.
    while (sent?.asks) {
      const is = workspace(sent.project).items.get(id)?.stage;
      if (!(await sureOf(sent.asks, is === "Done" ? openButtons : waitButtons()))) return;
      sent = await go(sent.asks);
    }
    if (!sent) return;
    // It was sent off while the owner moved it.
    if (sent.check) return openAsk(sent.project, id, sent.talk);
    const { project, held } = sent;
    const back = prefs.stages.find((one) => one.id === sent.undo);
    const undo =
      back &&
      undoing(project, id, back, (now, was) =>
        moveIssue(sendsFor(now), now, id, was, prefs, { from: to.id, back: true, talk }),
      );
    say({
      ...lineOf(project, id, sent.at),
      text: sent.text,
      ...(undo ? { undo } : {}),
      ...(sent.ok && sent.event !== undefined
        ? { given: [{ projectId: project.id, event: sent.event }] }
        : {}),
      // Nobody could say whether a question waits on it (B150).
      ...onward(held, anywayWords.status(to.name), (anyway) =>
        move(desk.project(p.id) ?? project, id, to, from, { anyway, again: true }),
      ),
    });
  }
  async function start(p: Project, id: string, to: Definition) {
    const made = await run(pictureId(p, id), to.id, () => {
      const now = desk.project(p.id) ?? p;
      return startIssue(sendsFor(now), id, prefs);
    });
    if (!made) return;
    const { project, text, was } = made;
    const undo =
      was && undoing(project, id, was, (now, was) => undoStart(sendsFor(now), id, was, prefs));
    say({ ...lineOf(project, id), text, ...(undo ? { undo } : {}) });
  }
  return {
    doing,
    placing,
    said,
    asks,
    move: (p, id, to, from) => move(p, id, to, from),
    make(p, id, { to, starts }) {
      const item = workspace(p).items.get(id);
      return starts ? start(p, id, to) : move(p, id, to, item?.stageId ?? item?.stage ?? "");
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
  };
}
