import { useMemo, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { epicsFor } from "../../packages/core/issuePanel";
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
import { firstClick } from "./press";
import { OwnText, PlainText } from "./Requests";
import { Named, Said } from "./Said";
import { agoFrom } from "./time";
import type { Send } from "./WorkForm";

/**
 * An idea or a report nobody has planned, in the panel (B127): who had it and when, what an agent
 * says of it, and what the owner can do with it. `row` is there while it waits, and without one it
 * is parked.
 */
export function IdeaView({
  project,
  item,
  row,
  now,
  send,
}: {
  project: Project;
  item: Item;
  row: EntryRow | undefined;
  now: number;
  send: Send;
}) {
  const answers = useAnswerDesk();
  const [epic, setEpic] = useState("");
  const trail = trailOf(project, item.id);
  const from = {
    mine: !trail?.by,
    origin: originOf(item),
    ...(trail?.by?.agent ? { who: trail.by.agent } : {}),
  };
  const since = facts(project).created.get(item.id)?.at ?? trail?.at;
  const waits = row && waitsWords(project, row);
  const advice = row && advised(project, item);
  const said = row ? undefined : decidedWords(project, item.id);
  const epics = useMemo(() => epicsFor(project, item), [project, item]);
  const back = !row && canGoBack(project, item, new Date(now));
  const triage = (call: TriageCall) =>
    firstClick(() => void send({ type: "triage", id: item.id, ...call }));
  const lines = [
    ownWords(project, item),
    ...stuckWords(project, item),
    back ? backLeaves(project, item) : undefined,
  ].filter((line) => line !== undefined);
  return (
    <section className="idea-view" aria-label="What should become of it">
      <p>
        <Named
          text={`${fromWords(from)}${since ? `, ${agoFrom(Date.parse(since), now)}` : ""}.`}
          name={from.who}
        />{" "}
        {waits && <Named text={waits.words} name={waits.by} />}
        {said && <Named text={said.words} name={said.by} />}
      </p>
      {said?.note && (said.by ? <PlainText text={said.note} /> : <OwnText text={said.note} />)}
      {advice && (
        <div className="idea-advice">
          <p>
            <Named text={advice.words} name={advice.by} />
          </p>
          {advice.note && <PlainText text={advice.note} />}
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
      {epics.length > 0 && (
        <form
          className="idea-epic"
          onSubmit={(e) => {
            e.preventDefault();
            void send({ type: "triage", id: item.id, outcome: "accept", under: epic });
          }}
        >
          <label>
            <b>An issue in an epic</b>
            <select required value={epic} onChange={(e) => setEpic(e.target.value)}>
              <option value="">Choose an epic</option>
              {epics.map(({ id, title }) => (
                <option key={id} value={id}>
                  {`${nameOf(project, id)} · ${title}`}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="soft">
            Add it
          </button>
        </form>
      )}
      <div className="actions">
        <button type="button" onClick={triage({ outcome: "accept" })}>
          Plan it
        </button>
        {row && (
          <button type="button" onClick={triage({ outcome: "park" })}>
            {from.origin === "idea" ? "Keep it as an idea" : "Park it"}
          </button>
        )}
        {back && (
          <button type="button" onClick={triage({ outcome: "back" })}>
            {backWords(project, item)}
          </button>
        )}
        <button type="button" onClick={triage({ outcome: "drop" })}>
          Drop it
        </button>
      </div>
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
