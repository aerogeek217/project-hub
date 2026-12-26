import { useRef } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import type { Becomes } from "../../packages/core/becomes";
import { isOld, untouchedWords } from "../../packages/core/oldIdeas";
import { drawnAsIdea, pictureId } from "../../packages/core/picture";
import { facts } from "../../packages/core/rollup";
import { lastTouched } from "../../packages/core/tiers";
import { originOf, trailOf } from "../../packages/core/trail";
import {
  advised,
  backLeaves,
  backWords,
  canGoBack,
  decidedWords,
  type EntryRow,
  ownWords,
  readOfEntry,
  stuckWords,
  waitsForOwner,
  waitsWords,
  whoseWords,
} from "../../packages/core/triagePage";
import { useInSheet } from "./AnswerForm";
import { useAnswerDesk } from "./Answers";
import { staysIn } from "./answerFocus";
import { StopLine, useSeen } from "./asRead";
import { useBecomingDesk } from "./Becoming";
import { OwnText, PlainText } from "./Requests";
import { Named, Said, Wrote } from "./Said";
import { agoFrom } from "./time";
import { useLastAnswer } from "./Undo";
import type { Send } from "./WorkForm";
import { type MoreItem, WorkOnThis } from "./WorkOnThis";

/** The line that says whose it is, which the title above it is described by. */
export const whoseId = "whose-idea";
/** How the owner came to an idea (B153). */
export type CameBy = {
  /** The epic they dropped it on. */
  epic?: string | undefined;
  /**
   * How many more ideas they go through after this one, and what comes once it is answered. `at` is
   * where one that had no project is by then.
   */
  left?: number;
  done?: ((at?: { project: string; item: string }) => void) | undefined;
};
type Props = {
  project: Project;
  item: Item;
  /** There while it waits. Without one it is parked, and so an idea. */
  row: EntryRow | undefined;
  work?: CameBy | undefined;
  now: number;
  send: Send;
};
/**
 * An idea or a report nobody has planned, in the panel (B127): who had it and when, what an agent
 * says of it, and the step that settles it, which is the same in the Inbox (B153).
 */
export function IdeaView(props: Props) {
  const { now, send, work } = props;
  const latest = props.project;
  const answered = readOfEntry(latest, props.item.id, true);
  const seen = useSeen(props, latest, props.item.id, answered);
  const { project, item, row } = seen.value;
  const answers = useAnswerDesk();
  const { become, doing } = useBecomingDesk();
  const box = useRef<HTMLDivElement>(null);
  const trail = trailOf(project, item.id);
  const from = {
    mine: !trail?.by,
    origin: originOf(item),
    ...(trail?.by?.agent ? { who: trail.by.agent } : {}),
  };
  const since = facts(project).created.get(item.id)?.at ?? trail?.at;
  const passed = row?.passed;
  const waits = row && !passed && waitsWords(project, row);
  const advice = row && advised(project, item);
  const decided = row ? undefined : decidedWords(project, item.id);
  // That the owner kept an idea of their own is what being here says.
  const own =
    drawnAsIdea(item) && from.mine && !decided?.by && decided?.outcome === "park" && !decided.note;
  const said = own ? undefined : decided;
  const inSheet = useInSheet();
  // The line above it says the same, with Undo (B166).
  const undoes = !!useLastAnswer(latest, item.id)?.way.undo;
  const back = !row && canGoBack(project, item, new Date(now));
  function look() {
    seen.see();
    box.current?.focus();
  }
  async function go(to: Becomes) {
    const panel = box.current?.closest("aside");
    if (await become(project, item.id, to)) work?.done?.();
    staysIn(panel);
  }
  const touched = drawnAsIdea(item) && !row ? lastTouched(project, item) : undefined;
  const lines = [
    touched && isOld(touched, now) ? untouchedWords(touched, now, work?.left) : undefined,
    ownWords(project, item),
    ...stuckWords(project, item),
    back ? backLeaves(project, item) : undefined,
  ].filter((line) => line !== undefined);
  // What it was passed on with says already that it was, and why.
  const told = passed && advice?.by === passed.by && advice.note === passed.why;
  // The button that stands first says what is suggested, and who does.
  const words = advice && !advice.call ? (told ? advice.would : advice.words) : undefined;
  const more: MoreItem[] = [
    ...(back && !undoes
      ? [
          {
            label: backWords(project, item),
            run: () => void send({ type: "triage", id: item.id, outcome: "back" }),
          },
        ]
      : []),
    ...(row
      ? [
          {
            label: "Open in the Inbox",
            run: () => answers.open(project.id, { entry: item.id, label: "Open" }),
          },
        ]
      : []),
  ];
  return (
    <div className="idea-view" ref={box} tabIndex={-1} data-stops>
      <p className="dim" id={whoseId}>
        <Named
          text={`${whoseWords(from)}${since ? `, ${agoFrom(Date.parse(since), now)}` : ""}.`}
          name={from.who}
        />{" "}
        {passed && <Named text={`${passed.by} left it to you.`} name={passed.by} />}
        {waits && !(inSheet && row?.waits !== "owner") && (
          <Named text={waits.words} name={waits.by} />
        )}
        {said && !undoes && !inSheet && <Named text={said.words} name={said.by} />}
      </p>
      {passed && <PlainText text={passed.why} />}
      {inSheet && said?.note && said.by && <Wrote by={said.by} />}
      {said?.note && (said.by ? <PlainText text={said.note} /> : <OwnText text={said.note} />)}
      {advice && words && (
        <p>
          <Named text={words} name={advice.by} />
        </p>
      )}
      {advice?.gone && <p className="hint">{advice.gone}</p>}
      {advice?.note && !told && (
        <div>
          {!words && (
            <p className="dim">
              <Named text={`${advice.by} says:`} name={advice.by} />
            </p>
          )}
          <PlainText text={advice.note} />
        </div>
      )}
      <StopLine
        stop={
          seen.changed && {
            text: <Named text={seen.changed.text} name={seen.changed.by} />,
            show: look,
          }
        }
      />
      <WorkOnThis
        key={work?.epic ?? ""}
        into={work?.epic}
        project={project}
        item={item}
        now={now}
        advice={advice}
        theirs={!row || waitsForOwner(row)}
        busy={doing.has(pictureId(project, item.id))}
        give={(to) => void go(to)}
        more={more}
        notes={lines.map((line) => (
          <p className="hint" key={line}>
            <Said text={line} />
          </p>
        ))}
      />
    </div>
  );
}
