import { type FormEvent, useContext, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import type { Item } from "../../packages/contracts/work";
import { wontDo } from "../../packages/core/answerNames";
import { type Becomes, becomesWrong, linkWords, planned } from "../../packages/core/becomes";
import { epicsFor } from "../../packages/core/issuePanel";
import { drawnAsIdea, lanesHere, pictureId } from "../../packages/core/picture";
import { facts } from "../../packages/core/rollup";
import { originOf, trailOf } from "../../packages/core/trail";
import type { TriageCall } from "../../packages/core/triage";
import {
  advised,
  backLeaves,
  backWords,
  callWords,
  canGoBack,
  decidedWords,
  type EntryRow,
  fromWords,
  nameOf,
  ownWords,
  readOfEntry,
  stuckWords,
  waitsWords,
} from "../../packages/core/triagePage";
import { entryNext, entryStarts, otherAnswer } from "../../packages/core/whatNext";
import { useAnswerDesk } from "./Answers";
import { StopLine, useSeen } from "./asRead";
import { useBecomingDesk } from "./Becoming";
import { firstClick } from "./press";
import { OwnText, PlainText } from "./Requests";
import { Named, Said } from "./Said";
import { Config } from "./Settings";
import { agoFrom } from "./time";
import { Line, NextStep } from "./WhatNext";
import type { Send } from "./WorkForm";

type Props = {
  project: Project;
  item: Item;
  /** There while it waits. Without one it is parked, and so an idea. */
  row: EntryRow | undefined;
  now: number;
  send: Send;
};
/**
 * An idea or a report nobody has planned, in the panel (B127): who had it and when, what an agent
 * says of it, and what the owner can do with it.
 */
export function IdeaView(props: Props) {
  const { now, send } = props;
  const latest = props.project;
  const answered = readOfEntry(latest, props.item.id, true);
  const seen = useSeen(props, latest, props.item.id, answered);
  const { project, item, row } = seen.value;
  const id = useId();
  const answers = useAnswerDesk();
  const { become } = useBecomingDesk();
  const box = useRef<HTMLElement>(null);
  const { review } = useContext(Config);
  const trail = trailOf(project, item.id);
  const from = {
    mine: !trail?.by,
    origin: originOf(item),
    ...(trail?.by?.agent ? { who: trail.by.agent } : {}),
  };
  const idea = drawnAsIdea(item);
  const since = facts(project).created.get(item.id)?.at ?? trail?.at;
  const passed = row?.passed;
  const waits = row && !passed && waitsWords(project, row);
  const advice = row && advised(project, item);
  const decided = row ? undefined : decidedWords(project, item.id);
  // That the owner kept an idea of their own is what being here says.
  const own = idea && from.mine && !decided?.by && decided?.outcome === "park" && !decided.note;
  const said = own ? undefined : decided;
  const back = !row && canGoBack(project, item, new Date(now));
  function look() {
    seen.see();
    box.current?.focus();
  }
  const triage = (call: TriageCall) =>
    firstClick(() => void send({ type: "triage", id: item.id, ...call }));
  async function go(to: Becomes) {
    const panel = box.current?.closest("aside");
    await become(project, item.id, to);
    // The button that was pressed is gone, and the focus stays in the panel.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        panel?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    });
  }
  /** What an agent suggests, given as the same answer below would be, with its Undo in the bar. */
  const follow = (call: TriageCall) =>
    idea && call.outcome === "park"
      ? firstClick(() => void go({ to: "idea" }))
      : idea && call.outcome === "drop"
        ? firstClick(() => void go({ to: "drop" }))
        : triage(call);
  const lines = [
    ownWords(project, item),
    ...stuckWords(project, item),
    back ? backLeaves(project, item) : undefined,
  ].filter((line) => line !== undefined);
  // While it waits, the line above the title says who it is from (B139).
  const added = from.origin === "idea" ? "Added" : "Reported";
  const had = row
    ? added
    : from.origin === "idea" && from.who
      ? `From ${from.who}`
      : fromWords(from);
  // What it was passed on with says already that it was, and why.
  const told = passed && advice?.by === passed.by && advice.note === passed.why;
  const words = told ? advice.would : advice?.words;
  const call = advice?.call;
  const no = otherAnswer(advice?.by ?? "", from.who, false);
  /** The answer that is suggested stands above, so it isn't there again. */
  const less = call?.under ? undefined : call?.outcome;
  return (
    <section
      className="idea-view"
      ref={box}
      tabIndex={-1}
      aria-label="What would you like to do with this?"
      data-stops
    >
      <p className="dim">
        <Named
          text={`${had}${since ? `${row ? " " : ", "}${agoFrom(Date.parse(since), now)}` : ""}.`}
          name={row ? undefined : from.who}
        />{" "}
        {waits && <Named text={waits.words} name={waits.by} />}
        {said && <Named text={said.words} name={said.by} />}
      </p>
      {passed && (
        <div>
          <bdi>{passed.by}</bdi> left this to you: <PlainText text={passed.why} />
        </div>
      )}
      {said?.note && (said.by ? <PlainText text={said.note} /> : <OwnText text={said.note} />)}
      {advice && words && (
        <div className="idea-advice">
          {/* The button says so too, so where who left it is told already, that's enough. */}
          {!(told && call) && (
            <p>
              <Named text={words} name={advice.by} />
            </p>
          )}
          {advice.note && !told && <PlainText text={advice.note} />}
          {call && (
            <>
              <NextStep next={entryNext(project, item, call, review, new Date(now))} id={id} />
              <span className="entry-suggested">
                {/* Another one when any of what was read changes, so no press goes from one to the next. */}
                <button
                  key={readOfEntry(project, item.id, true)}
                  type="button"
                  className="primary"
                  data-gives
                  aria-describedby={`${id}-by ${id}`}
                  onClick={follow(call)}
                >
                  <Said text={callWords(project, item, call)} />
                </button>
                <em id={`${id}-by`}>
                  <bdi>{advice.by}</bdi> suggests this
                </em>
              </span>
              <p className="hint">
                <Line is={no} />
              </p>
            </>
          )}
        </div>
      )}
      <h3>What would you like to do with this?</h3>
      <StopLine
        stop={
          seen.changed && {
            text: <Named text={seen.changed.text} name={seen.changed.by} />,
            show: look,
          }
        }
      />
      {lines.map((line) => (
        <p className="hint" key={line}>
          <Said text={line} />
        </p>
      ))}
      {idea ? (
        <IdeaChoices {...seen.value} go={go} less={less}>
          {back && (
            <button
              type="button"
              className="text-link"
              data-gives
              onClick={triage({ outcome: "back" })}
            >
              {backWords(project, item)}
            </button>
          )}
        </IdeaChoices>
      ) : (
        <ReportChoices {...seen.value} triage={triage} less={less} next={!call} />
      )}
      <div className="idea-more">
        <button
          type="button"
          className="text-link"
          onClick={() => answers.open(project.id, { requirementFrom: item.id, label: "Open" })}
        >
          Make it a requirement…
        </button>
        {row && (
          <button
            type="button"
            className="text-link"
            onClick={() => answers.open(project.id, { entry: item.id, label: "Open" })}
          >
            Open in the Inbox
          </button>
        )}
      </div>
    </section>
  );
}

const alone = "none";
/** An epic, an issue in one, or still an idea (B132). Each says what happens then, and Undo follows. */
function IdeaChoices({
  project,
  item,
  row,
  now,
  go,
  less,
  children,
}: Props & {
  go: (to: Becomes) => Promise<void>;
  less: TriageCall["outcome"];
  children: React.ReactNode;
}) {
  const { lanes, review } = useContext(Config);
  const { doing } = useBecomingDesk();
  const epics = useMemo(() => epicsFor(project, item), [project, item]);
  // Where it is already is the likeliest place, and of one epic there is nothing to choose.
  const at = epics.find(({ id }) => id === item.parent)?.id;
  const [chosen, choose] = useState<string>();
  const start = at ?? (epics.length === 1 ? epics[0]?.id : undefined) ?? "";
  const known = chosen === alone || epics.some(({ id }) => id === chosen);
  const epic = epics.length ? (known && chosen !== undefined ? chosen : start) : alone;
  const busy = doing.has(pictureId(project, item.id));
  const lane = planned(project, item);
  const noEpic = becomesWrong(project, item.id, { to: "epic", lane: "Next" }, new Date());
  const under = epic && epic !== alone ? epic : undefined;
  const counts = under && linkWords(project, under);
  const starts = entryStarts(project, item, under, review, new Date(now));
  function add(e: FormEvent) {
    e.preventDefault();
    if (epic) void go({ to: "issue", epic: epic === alone ? null : epic });
  }
  return (
    <div className="idea-choices" aria-busy={busy}>
      <div className="idea-choice">
        <b>An epic</b>
        {noEpic ? (
          <p>{noEpic}</p>
        ) : (
          <>
            <p>A bigger goal with its own issues.</p>
            <div className="idea-lanes">
              {lanesHere.map((id) => (
                <button
                  key={id}
                  type="button"
                  className="soft"
                  data-gives
                  aria-label={`An epic under ${display(lanes, id)}`}
                  onClick={firstClick(() => void go({ to: "epic", lane: id }))}
                >
                  Under {display(lanes, id)}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <form className="idea-choice" onSubmit={add}>
        <b>{epics.length ? "An issue in an epic" : "An issue"}</b>
        <p>
          One piece of work, planned under {display(lanes, lane)}.{" "}
          {starts && <Said text={starts} />}
        </p>
        <div className="idea-into">
          {epics.length > 0 && (
            <select
              aria-label="Epic"
              required
              value={epic}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">Choose an epic</option>
              {epics.map(({ id, title }) => (
                <option key={id} value={id}>
                  {`${nameOf(project, id)}: ${title}`}
                </option>
              ))}
              <option value={alone}>No epic</option>
            </select>
          )}
          <button type="submit" className="soft">
            Add it
          </button>
        </div>
        {counts && <p>{counts}</p>}
      </form>
      <div className="idea-more">
        {row && less !== "park" && (
          <button
            type="button"
            className="text-link"
            data-gives
            onClick={firstClick(() => void go({ to: "idea" }))}
          >
            Keep it as an idea
          </button>
        )}
        {children}
        {less !== "drop" && (
          <button
            type="button"
            className="text-link"
            data-gives
            onClick={firstClick(() => void go({ to: "drop" }))}
          >
            {wontDo}
          </button>
        )}
      </div>
    </div>
  );
}

/** What can become of a report: work, by itself or in an epic, or an idea for later. */
function ReportChoices({
  project,
  item,
  send,
  now,
  triage,
  less,
  next,
}: Props & {
  triage: (call: TriageCall) => ReturnType<typeof firstClick>;
  less: TriageCall["outcome"];
  /** Whether what accepting does has to be said here, since no answer is suggested above. */
  next: boolean;
}) {
  const id = useId();
  const { review } = useContext(Config);
  const [epic, setEpic] = useState("");
  const epics = useMemo(() => epicsFor(project, item), [project, item]);
  return (
    <>
      {epics.length > 0 && (
        <form
          className="idea-choice"
          onSubmit={(e) => {
            e.preventDefault();
            void send({ type: "triage", id: item.id, outcome: "accept", under: epic });
          }}
        >
          <b>An issue in an epic</b>
          <div className="idea-into">
            <select
              aria-label="An issue in an epic"
              required
              value={epic}
              onChange={(e) => setEpic(e.target.value)}
            >
              <option value="">Choose an epic</option>
              {epics.map(({ id, title }) => (
                <option key={id} value={id}>
                  {`${nameOf(project, id)}: ${title}`}
                </option>
              ))}
            </select>
            <button type="submit" className="soft">
              Add it
            </button>
          </div>
        </form>
      )}
      {next && (
        <NextStep
          next={entryNext(project, item, { outcome: "accept" }, review, new Date(now))}
          id={id}
        />
      )}
      <div className="actions">
        {less !== "accept" && (
          <button
            type="button"
            aria-describedby={next ? id : undefined}
            onClick={triage({ outcome: "accept" })}
          >
            {callWords(project, item, { outcome: "accept" })}
          </button>
        )}
        {less !== "park" && (
          <button type="button" onClick={triage({ outcome: "park" })}>
            Keep for later
          </button>
        )}
        {less !== "drop" && (
          <button type="button" onClick={triage({ outcome: "drop" })}>
            {wontDo}
          </button>
        )}
      </div>
    </>
  );
}
