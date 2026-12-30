import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import type { DiscussionsWaiting } from "../../packages/contracts/discussions";
import { display, type Preferences } from "../../packages/contracts/preferences";
import type { Item } from "../../packages/contracts/work";
import { anywayWords } from "../../packages/core/answerNames";
import {
  cantLeave,
  closeEpic,
  closingOf,
  type LeftTo,
  reopenEpic,
  undoReopen,
} from "../../packages/core/epicClose";
import {
  type Change,
  type Changed,
  changeMany,
  fitsOf,
  itWords,
  kindsOf,
  leftWords,
  type Many,
  openIn,
  semanticOf,
  undoMany,
} from "../../packages/core/issueChanges";
import { reopenAsks, waitAsks, waitsLost } from "../../packages/core/issuesBoard";
import {
  type Doing,
  doneWords,
  epicsOf,
  type Going,
  isInEpic,
  pictureId,
  waitsForYou,
  worksWords,
} from "../../packages/core/picture";
import { quoted } from "../../packages/core/requests";
import { facts } from "../../packages/core/rollup";
import type { Sends } from "../../packages/core/sends";
import { doneAsks } from "../../packages/core/statusMoves";
import { answerEntry, nameOf, readOfEntry, titleShown } from "../../packages/core/triagePage";
import { givenBy } from "../../packages/core/undoDesk";
import type { WentBack } from "./Answers";
import { askedNow } from "./catalog";
import { doneButtons, type MoveAsks, openButtons, waitButtons } from "./IssueMoves";
import { Named } from "./Said";
import { SureDialog } from "./SureDialog";
import { showDialog } from "./showDialog";
import { lineOf, onward, type SavingDesk, useSaving } from "./useSaving";
import { InMessages } from "./Waiting";

/** What the owner does with an epic, and with the issues in it from its page (W21, B152). */
export type EpicsDesk = {
  /** What is on its way, by `pictureId`, so that the page shows it at once. */
  doing: ReadonlyMap<string, Doing>;
  /** Closes it, or asks first what becomes of the issues that are still open. */
  close: (p: Project, id: string) => void;
  /** Opens a closed one again, under a lane or else where it was. */
  reopen: (p: Project, id: string, lane?: string) => Promise<boolean>;
  /** What issues are being changed to, by `pictureId`. */
  changing: ReadonlyMap<string, Change>;
  /** Adds one that nobody has planned yet to the backlog, as its answer in the Inbox does. */
  plan: (p: Project, id: string) => Promise<void>;
  /** One change to one issue or to several, with one Undo for all of it. */
  change: (p: Project, ids: readonly string[], change: Change) => Promise<Many | undefined>;
};
const Desk = createContext<EpicsDesk | undefined>(undefined);
export const EpicsOf = Desk.Provider;
export function useEpicsDesk(): EpicsDesk {
  const desk = useContext(Desk);
  if (!desk) throw Error("No desk for epics");
  return desk;
}

type Prefs = Pick<Preferences, "stages" | "priorities" | "lanes" | "review">;
/** The one desk, which the frame holds, since the owner can leave the page before all is saved. */
export function useEpics({
  sendsFor,
  prefs,
  talk,
  openItem,
  ...desk
}: SavingDesk & {
  sendsFor: (p: Project) => Sends;
  prefs: Prefs;
  /** What waits for the owner in messages. */
  talk: DiscussionsWaiting;
  openItem: (p: Project, item: string) => void;
}): EpicsDesk & { dialog: ReactNode } {
  const { project, say, waitFor, goBack } = desk;
  const { doing, run, undoing } = useSaving<Doing>(desk);
  const [closing, ask] = useState<{ project: string; id: string }>();
  const [sure, sureOf] = useState<MoveAsks>();
  const yes = (
    asks: string | Pick<MoveAsks, "text" | "more">,
    buttons: Pick<MoveAsks, "yes" | "no">,
  ) =>
    new Promise<boolean>((resolve) => {
      sureOf({
        ...(typeof asks === "string" ? { text: asks } : asks),
        ...buttons,
        answer(sure) {
          sureOf(undefined);
          resolve(sure);
        },
      });
    });
  const [changing, setChanging] = useState<EpicsDesk["changing"]>(new Map());
  /** The same at once, for a second press before the page is drawn again. */
  const under = useRef(new Set<string>());
  const today = (p: Project) => project(p.id) ?? p;
  const context = (p: Project, anyway = false) => ({
    ...{ now: Date.now(), prefs, talk, anyway },
    look: () => askedNow(p.id),
  });

  async function send(
    was: Project,
    id: string,
    to: LeftTo | undefined,
    seen: readonly string[],
    anyway = false,
    /** What all steps of it share, also when it is tried again, so that they go back as one (B166). */
    part: string = crypto.randomUUID(),
  ) {
    const p = today(was);
    const line = lineOf(p, id);
    const title = facts(p).items.get(id)?.title ?? "";
    const step = (n: number) => {
      if (seen.length > 1)
        say({
          ...line,
          text: `Closing ${quoted(title, titleShown)}, ${n} of ${seen.length}…`,
          busy: true,
        });
    };
    const made = await run(pictureId(p, id), { to: "done" }, () =>
      closeEpic(sendsFor(p).asOne(part), p, id, to, seen, context(p, anyway), step),
    );
    if (!made) return;
    say({
      ...lineOf(made.project, id, made.at),
      text: made.text,
      ...givenBy(made.project, part),
      // Nobody could say whether a question waits in it (B150).
      ...onward(made.held, anywayWords.epic, (anyway) =>
        send(made.project, id, to, seen, anyway, part),
      ),
    });
  }
  async function reopen(was: Project, id: string, lane?: string): Promise<boolean> {
    const first = reopenAsks(today(was), id);
    if (first && !(await yes(first, openButtons))) return false;
    const go = (sure: string | undefined) => {
      const p = today(was);
      const to = lane ?? facts(p).items.get(id)?.lane ?? "Later";
      return run(pictureId(p, id), { to: "epic", lane: to }, () =>
        reopenEpic(sendsFor(p), p, id, lane, { prefs }, sure),
      );
    };
    let made = await go(first);
    // Something else would be lost by now.
    while (made && !made.ok && made.asks) {
      if (!(await yes(made.asks, openButtons))) return false;
      made = await go(made.asks);
    }
    if (!made) return false;
    const undo =
      made.was &&
      undoing(made.project, id, made.was, (now, from) =>
        undoReopen(sendsFor(now), now, id, lane, from, { prefs }),
      );
    say({
      ...lineOf(made.project, id),
      text: made.text,
      ...(undo ? { undo } : {}),
    });
    return made.ok;
  }

  async function plan(was: Project, id: string) {
    const p = today(was);
    // What the owner hasn't read is never answered.
    const read = readOfEntry(p, id);
    const still = (now: Project) => readOfEntry(now, id) === read;
    const part = crypto.randomUUID();
    const made = await run(pictureId(p, id), undefined, () =>
      answerEntry(sendsFor(p).asOne(part), p, id, { outcome: "accept" }, still),
    );
    if (!made) return;
    say({ ...lineOf(made.project, id), text: made.text, ...givenBy(made.project, part) });
  }

  /** `again` is a second try, where the owner has said yes already, also to losing what is in it. */
  async function change(
    was: Project,
    ids: readonly string[],
    to: Change,
    { anyway = false, again }: { anyway?: boolean; again?: ReadonlyMap<string, string> } = {},
  ) {
    const keys = ids.map((id) => pictureId(was, id));
    const busy = () => keys.some((key) => under.current.has(key));
    if (!ids.length || busy()) return undefined;
    // Nobody has checked what is done like this, and what doesn't fit stays open anyway.
    if (!again && to.to === "status" && semanticOf(to.id, { prefs }) === "Done") {
      const now = today(was);
      const { fits } = fitsOf(now, ids, to, context(now));
      if (fits.length && !(await yes(doneAsks(now, fits), doneButtons))) return undefined;
      if (busy()) return undefined;
    }
    let lost = again;
    if (!again && to.to === "status") {
      const now = today(was);
      const { fits } = fitsOf(now, ids, to, context(now));
      const about = [now, fits, semanticOf(to.id, { prefs }), Date.now()] as const;
      const asks = waitAsks(...about);
      lost = waitsLost(...about);
      if (asks && !(await yes(asks, waitButtons(fits.length)))) return undefined;
      if (busy()) return undefined;
    }
    const p = today(was);
    const [only = ""] = ids;
    const line = ids.length === 1 ? lineOf(p, only) : { id: `several:${p.id}`, projectId: p.id };
    const marked = (on: boolean) => {
      for (const key of keys) on ? under.current.add(key) : under.current.delete(key);
      setChanging((had) => {
        const next = new Map(had);
        for (const key of keys) on ? next.set(key, to) : next.delete(key);
        return next;
      });
    };
    marked(true);
    const step = (n: number) => {
      if (ids.length > 1) say({ ...line, text: `${n} of ${ids.length} saved…`, busy: true });
    };
    const going = changeMany(sendsFor(p), p, ids, to, { ...context(p, anyway), lost }, step);
    waitFor(going.then(({ ok }) => ok));
    let made: Many;
    try {
      made = await going;
    } finally {
      marked(false);
    }
    const back = (from: Project, changed: Changed[]) => async (): Promise<WentBack> => {
      const now = today(from);
      const {
        ok,
        project: then,
        text,
        rest,
      } = await undoMany(...([sendsFor(now), now, changed, context(now)] as const));
      return { ok, text, ...(rest ? { again: back(then, rest) } : {}) };
    };
    const undo = made.changed.length
      ? () => goBack(line, back(made.project, made.changed), ids)
      : undefined;
    // The way to what has to be settled first, which can be a step in one of them.
    const [stop] = made.left;
    const first = stop && lineOf(made.project, only, stop.at ?? stop.id).open;
    const status = to.to === "status" ? display(prefs.stages, to.id) : "";
    say({
      ...line,
      ...(first ? { open: first } : {}),
      text: made.text,
      ...(undo ? { undo } : {}),
      ...(made.events.length
        ? { given: made.events.map((event) => ({ projectId: p.id, event })) }
        : {}),
      ...onward(made.held, anywayWords.status(status), (anyway) =>
        change(made.project, made.rest, to, { anyway, again: lost ?? new Map() }),
      ),
    });
    return made;
  }

  const p = closing && project(closing.project);
  return {
    ...{ doing, changing, reopen, plan },
    change: (p, ids, to) => change(p, ids, to),
    close(was, id) {
      const p = today(was);
      const { open, first } = closingOf(p, id, Date.now(), talk);
      if (open.length || first.length) ask({ project: p.id, id });
      else void send(p, id, undefined, []);
    },
    dialog: (
      <>
        {sure && <SureDialog {...sure} key={sure.text} />}
        {closing && p && (
          <CloseEpic
            key={closing.id}
            project={p}
            id={closing.id}
            dismiss={() => ask(undefined)}
            close={(to, seen) => void send(p, closing.id, to, seen)}
            open={(item) => openItem(p, item)}
          />
        )}
      </>
    ),
  };
}

/**
 * What becomes of all that is still open in an epic, before it is closed (B152). Another epic or a
 * milestone in it is asked about like an issue, and none of them closes with it.
 */
function CloseEpic({
  project,
  id,
  dismiss,
  close,
  open: openIssue,
}: {
  project: Project;
  id: string;
  dismiss: () => void;
  close: (to: LeftTo | undefined, seen: readonly string[]) => void;
  open: (item: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const over = useRef(false);
  const title = useId();
  const [to, choose] = useState<LeftTo["to"]>();
  const [epic, setEpic] = useState("");
  const now = Date.now();
  const talk = useContext(InMessages);
  const { items, keys } = facts(project);
  const { open, first, stay, unplanned, unmet } = closingOf(project, id, now, talk);
  const inside = open.filter(({ kind }) => kind === "Epic" || kind === "Milestone");
  // What is in it can't go into itself, so an epic in this one is no place for the rest either.
  const others = epicsOf(project).filter(
    (one) =>
      one.id !== id && one.stage !== "Done" && !(inside.length && isInEpic(project, one.id, id)),
  );
  const choice: LeftTo | undefined =
    to === "epic" ? (epic ? { to, epic } : undefined) : to && { to };
  const cant = choice
    ? cantLeave(project, { open, first, stay, unplanned, unmet }, choice, now, talk)
    : [];
  // An epic can go to Done elsewhere meanwhile, and then there is nothing to ask.
  const ready = !first.length && (!open.length || (!!choice && !cant.length));
  useEffect(() => {
    if (ref.current?.open) return;
    showDialog(ref.current);
    // The issues listed above it only lead away, and the choice is what this is for.
    ref.current?.querySelector("input")?.focus();
  }, []);
  const [asks, ask] = useState(false);
  /** By Escape or a click outside, which ask before a choice is lost (B168). */
  function away() {
    if (to && !first.length) ask(true);
    else leave();
  }
  /** Closed by hand, so that the browser puts the focus back before it is gone. */
  function leave(then?: () => void) {
    if (over.current) return;
    over.current = true;
    ref.current?.close();
    dismiss();
    then?.();
  }
  const name = items.get(id)?.title ?? "";
  /** Why it comes first, and of a step also what it is in, since the epic's page may not show it. */
  function firstWords(one: { id: string; why: string }) {
    const above = items.get(items.get(one.id)?.parent ?? "");
    return above?.kind === "Issue" || above?.kind === "Subtask"
      ? `It's part of ${nameOf(project, above.id)}, and ${one.why}.`
      : itWords(one.why);
  }
  const way = (one: LeftTo["to"], label: ReactNode, more?: ReactNode) => (
    <div className="close-way">
      <label>
        <input type="radio" name={title} checked={to === one} onChange={() => choose(one)} />
        {label}
      </label>
      {more}
    </div>
  );
  const row = (item: string, why?: string) => (
    <li key={item}>
      <button type="button" className="text-link" onClick={() => leave(() => openIssue(item))}>
        <span className="key">{keys.get(item)}</span> <bdi>{items.get(item)?.title}</bdi>
      </button>
      {why && <small>{why}</small>}
    </li>
  );
  return (
    <dialog
      ref={ref}
      className="close-epic"
      aria-labelledby={title}
      onClose={(e) => e.target === e.currentTarget && leave()}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        away();
      }}
      onKeyDown={(e) => {
        // Said at once, so that the next Escape doesn't go to the page as if this was still open.
        if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing || asks) return;
        e.preventDefault();
        away();
      }}
    >
      <h2 id={title}>
        Close <bdi>{quoted(name, titleShown)}</bdi>
      </h2>
      {first.length > 0 ? (
        <>
          <p>
            {first.length === 1
              ? "This has to be settled first."
              : "These have to be settled first."}
          </p>
          <ul>
            {first.map((one) =>
              row(one.id, one.id === id ? `The epic itself ${one.why}.` : firstWords(one)),
            )}
          </ul>
        </>
      ) : (
        open.length > 0 && (
          <>
            <p>{stillOpen(project, open)}</p>
            <ul>{open.map((item) => row(item.id, insideWords(project, item)))}</ul>
            <fieldset>
              <legend>What should happen to {open.length === 1 ? "it" : "them"}?</legend>
              {others.length > 0 &&
                way(
                  "epic",
                  "Move to another epic",
                  to === "epic" && (
                    <select
                      aria-label="The other epic"
                      value={epic}
                      onChange={(e) => setEpic(e.target.value)}
                    >
                      <option value="">Choose one</option>
                      {others.map((one) => (
                        <option key={one.id} value={one.id}>
                          {one.title}
                        </option>
                      ))}
                    </select>
                  ),
                )}
              {way("none", "Remove from epic")}
              {way("drop", "Won't do")}
            </fieldset>
          </>
        )
      )}
      <div role="status" className="close-says">
        {cant.length > 0 && <p className="close-cant">{leftWords(project, cant)}</p>}
        {to === "none" && stay.length > 0 && <p>{staysWords(project, stay)}</p>}
        {!first.length && unplanned > 0 && (
          <p>
            {unplanned === 1
              ? "One issue in this epic isn't planned yet, and will stay that way."
              : `${unplanned} issues in this epic aren't planned yet, and will stay that way.`}
          </p>
        )}
        {!first.length && unmet.length > 0 && (
          <p>
            {unmet.length === 1 ? `${unmet[0]} isn't` : `${unmet.length} requirements aren't`} met
            yet. Closing the epic doesn't change that.
          </p>
        )}
      </div>
      <footer>
        <button type="button" className="soft" onClick={() => leave()}>
          {first.length ? "OK" : "Leave it open"}
        </button>
        {!first.length && (
          <button
            type="button"
            className="primary"
            aria-disabled={!ready || undefined}
            onClick={() => {
              if (ready)
                leave(() =>
                  close(
                    open.length ? choice : undefined,
                    open.map((item) => item.id),
                  ),
                );
            }}
          >
            Close epic
          </button>
        )}
      </footer>
      {asks && (
        <SureDialog
          text="Leave the epic open and discard your choice?"
          yes="Leave it open"
          no="Go back"
          answer={(sure) => {
            ask(false);
            if (sure) leave();
          }}
        />
      )}
    </dialog>
  );
}
/** "2 issues are still open." */
function stillOpen(p: Project, open: readonly Item[]) {
  const [one] = open;
  if (one && open.length === 1) {
    const what = { Epic: "epic", Milestone: "milestone" }[one.kind as string] ?? "issue";
    return `One ${what} is still open.`;
  }
  const ids = open.map(({ id }) => id);
  return `${open.length} ${kindsOf(p, ids)} are still open.`;
}
/** What another epic or a milestone takes along. Undefined for an issue. */
function insideWords(p: Project, item: Item) {
  if (item.kind !== "Epic" && item.kind !== "Milestone") return undefined;
  const n = openIn(p, item);
  const what = item.kind === "Epic" ? "A separate epic" : "A milestone";
  return `${what}, ${n ? `with ${n} open ${n === 1 ? "issue" : "issues"}` : "with nothing open in it"}.`;
}
const staysWords = (p: Project, stay: readonly { id: string }[]) =>
  `${stay
    .slice(0, 3)
    .map(({ id }) => nameOf(p, id))
    .join(", ")}${stay.length > 3 ? ` and ${stay.length - 3} more` : ""} ${
    stay.length === 1 ? "counts" : "count"
  } toward a requirement in this epic, so ${stay.length === 1 ? "it stays" : "they stay"} here.`;

/** How an epic is going, in the one line its card and its page share. */
export function EpicGoing({
  going,
  works = true,
  over,
}: {
  going: Going;
  works?: boolean;
  /** It is closed. */
  over?: boolean;
}) {
  const { waits, agents } = going;
  const busy = works && worksWords(agents);
  return (
    <span className="epic-going">
      {doneWords(going, over)}
      {waits > 0 && (
        <>
          {", "}
          <b className="waits">{waitsForYou(waits)}</b>
        </>
      )}
      {busy && (
        <>
          {", "}
          <Named text={busy} name={agents} />
        </>
      )}
    </span>
  );
}
