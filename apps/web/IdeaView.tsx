import { type FormEvent, useContext, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import type { Item } from "../../packages/contracts/work";
import {
  type Becomes,
  becomesWrong,
  drawnAsIdea,
  linkWords,
  planned,
} from "../../packages/core/becomes";
import { epicsFor } from "../../packages/core/issuePanel";
import { lanesHere, pictureId } from "../../packages/core/picture";
import { facts } from "../../packages/core/rollup";
import { originOf, trailOf } from "../../packages/core/trail";
import type { TriageCall } from "../../packages/core/triage";
import {
  advised,
  backLeaves,
  backWords,
  canGoBack,
  decidedWords,
  type EntryRow,
  fromWords,
  nameOf,
  ownWords,
  stuckWords,
  waitsWords,
} from "../../packages/core/triagePage";
import { useAnswerDesk } from "./Answers";
import { useBecomingDesk } from "./Becoming";
import { firstClick } from "./press";
import { OwnText, PlainText } from "./Requests";
import { Named, Said } from "./Said";
import { Config } from "./Settings";
import { agoFrom } from "./time";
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
  const { project, item, row, now, send } = props;
  const answers = useAnswerDesk();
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
  const triage = (call: TriageCall) =>
    firstClick(() => void send({ type: "triage", id: item.id, ...call }));
  const lines = [
    ownWords(project, item),
    ...stuckWords(project, item),
    back ? backLeaves(project, item) : undefined,
  ].filter((line) => line !== undefined);
  const had = from.origin === "idea" && from.who ? `From ${from.who}` : fromWords(from);
  // What it was passed on with says already that it was, and why.
  const told = passed && advice?.by === passed.by && advice.note === passed.why;
  const words = told ? advice.would : advice?.words;
  return (
    <section className="idea-view" aria-label="What should become of it">
      <p className="dim">
        <Named
          text={`${had}${since ? `, ${agoFrom(Date.parse(since), now)}` : ""}.`}
          name={from.who}
        />{" "}
        {waits && <Named text={waits.words} name={waits.by} />}
        {said && <Named text={said.words} name={said.by} />}
      </p>
      {passed && (
        <div>
          <bdi>{passed.by}</bdi> passed it on: <PlainText text={passed.why} />
        </div>
      )}
      {said?.note && (said.by ? <PlainText text={said.note} /> : <OwnText text={said.note} />)}
      {advice && words && (
        <div className="idea-advice">
          <p>
            <Named text={words} name={advice.by} />
          </p>
          {advice.note && !told && <PlainText text={advice.note} />}
          {advice.call && (
            <button type="button" className="soft" onClick={triage(advice.call)}>
              Do that
            </button>
          )}
        </div>
      )}
      <h3>What should become of it?</h3>
      {lines.map((line) => (
        <p className="hint" key={line}>
          <Said text={line} />
        </p>
      ))}
      {idea ? (
        <IdeaChoices {...props}>
          {back && (
            <button type="button" className="text-link" onClick={triage({ outcome: "back" })}>
              {backWords(project, item)}
            </button>
          )}
        </IdeaChoices>
      ) : (
        <ReportChoices {...props} triage={triage} />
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
  children,
}: Props & {
  children: React.ReactNode;
}) {
  const { lanes } = useContext(Config);
  const { doing, become } = useBecomingDesk();
  const box = useRef<HTMLDivElement>(null);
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
  const counts = epic && epic !== alone ? linkWords(project, epic) : undefined;
  async function go(to: Becomes) {
    const panel = box.current?.closest("aside");
    await become(project, item.id, to);
    // The button that was pressed is gone, and the focus stays in the panel.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        panel?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    });
  }
  function add(e: FormEvent) {
    e.preventDefault();
    if (epic) void go({ to: "issue", epic: epic === alone ? null : epic });
  }
  return (
    <div className="idea-choices" ref={box} aria-busy={busy}>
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
          One piece of work.{" "}
          {lane === "Next"
            ? "It goes to the end of Up next."
            : `It's planned under ${display(lanes, lane)} then.`}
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
                  {`${nameOf(project, id)} · ${title}`}
                </option>
              ))}
              {!at && <option value={alone}>No epic</option>}
            </select>
          )}
          <button type="submit" className="soft">
            Add it
          </button>
        </div>
        {counts && <p>{counts}</p>}
      </form>
      <div className="idea-more">
        {row && (
          <button
            type="button"
            className="text-link"
            onClick={firstClick(() => void go({ to: "idea" }))}
          >
            Keep it as an idea
          </button>
        )}
        {children}
        <button
          type="button"
          className="text-link"
          onClick={firstClick(() => void go({ to: "drop" }))}
        >
          Drop it
        </button>
      </div>
    </div>
  );
}

/** What can become of a report: work, by itself or in an epic, or an idea for later. */
function ReportChoices({
  project,
  item,
  send,
  triage,
}: Props & { triage: (call: TriageCall) => ReturnType<typeof firstClick> }) {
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
                  {`${nameOf(project, id)} · ${title}`}
                </option>
              ))}
            </select>
            <button type="submit" className="soft">
              Add it
            </button>
          </div>
        </form>
      )}
      <div className="actions">
        <button type="button" onClick={triage({ outcome: "accept" })}>
          Plan it
        </button>
        <button type="button" onClick={triage({ outcome: "park" })}>
          Keep it for later
        </button>
        <button type="button" onClick={triage({ outcome: "drop" })}>
          Drop it
        </button>
      </div>
    </>
  );
}
