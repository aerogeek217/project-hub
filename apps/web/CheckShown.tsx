import { type ReactNode, useId, useState } from "react";
import type { Project } from "../../packages/contracts";
import { besideAdvice } from "../../packages/core/advice";
import type { CheckText } from "../../packages/core/checks";
import { handedWords } from "../../packages/core/coordinatorPage";
import { stepsOf, testsToTell } from "../../packages/core/inboxPane";
import { plainWords } from "../../packages/core/plainWords";
import type { Request } from "../../packages/core/requests";
import { type AlsoRow, alsoReported } from "../../packages/core/triagePage";
import { More, useInSheet, useSlots } from "./AnswerForm";
import { keptAs, useKept } from "./DiscussionForm";
import { KeyText } from "./KeyText";
import { Pictures } from "./Pictures";
import { Pulls } from "./Pulls";
import { Also, PlainText, Section } from "./Requests";
import { Named } from "./Said";
import { WhereToGet } from "./WhereToGet";

/**
 * Work to check as the Inbox shows it (B126, W22): what changed in a sentence or two, what can
 * change the answer in a line each, the pictures, and what to try. The rest an agent wrote about
 * it is in the fold. All of it is an agent's plain text, as on any other page.
 */

/** An agent's sentence or two under the title, with the rest of it behind Show all. */
export const Lead = ({ text }: { text: string }) => (
  <div className="ip-lead">
    <PlainText text={text} max={[280, 4]} />
  </div>
);

/** How much of what agents reported has a line in view. */
const linesShown = 3;
/**
 * What else an answer covers (B64). What the owner reported stands in full, so they have seen it
 * before they answer. What agents reported has a line each, and its text is in the fold. What was
 * merged into the issue `on` itself has a part of its own in its Details (B181).
 */
export function AlsoShown({
  project,
  rows,
  on,
}: {
  project: Project;
  rows: AlsoRow[];
  on?: string;
}) {
  const sheet = useInSheet();
  if (!useSlots()) return <Also project={project} rows={rows} />;
  const listed = new Set(sheet && on ? alsoReported(project, [on]).map(({ item }) => item.id) : []);
  const others = rows.filter(({ mine }) => !mine);
  const more = others.length - linesShown;
  return (
    <>
      <Also project={project} rows={rows.filter(({ mine }) => mine)} />
      {others.length > 0 && (
        <ul className="ip-lines" aria-label="Also covered">
          {others.slice(0, linesShown).map(({ item, words, names }) => (
            <li key={item.id}>
              <Named text={words} name={names} />
            </li>
          ))}
          {more > 0 && <li>{more} more that agents reported</li>}
        </ul>
      )}
      <More>
        <Also project={project} rows={others.filter(({ item }) => !listed.has(item.id))} />
      </More>
    </>
  );
}

/** How many steps stand before Show all. */
const stepsShown = 12;
const tried = (request: string) => `try:${request}`;
/** The steps of a review that the owner has ticked, by their place. */
export const ticksOf = (request: string) => keptAs<readonly number[]>(tried(request), []);
/** What to do, to tick as the owner goes. The window keeps the ticks, and they answer nothing. */
function ToTry({ id, text }: { id: string; text: string }) {
  const [ticked, tick] = useKept<readonly number[]>(tried(id), []);
  const [all, setAll] = useState(false);
  const { intro, steps } = stepsOf(plainWords(text));
  const more = steps.length - stepsShown;
  return (
    <>
      {intro && <PlainText text={intro} />}
      <ol>
        {(all ? steps : steps.slice(0, stepsShown)).map((step, i) => (
          <li key={i}>
            <label>
              <input
                type="checkbox"
                checked={ticked.includes(i)}
                onChange={(e) =>
                  tick(e.target.checked ? [...ticked, i] : ticked.filter((one) => one !== i))
                }
              />
              <span>
                <KeyText text={step} />
              </span>
            </label>
          </li>
        ))}
      </ol>
      {!all && more > 0 && (
        <button type="button" className="text-link" onClick={() => setAll(true)}>
          Show {more} more
        </button>
      )}
    </>
  );
}

export function CheckShown({
  project,
  request: r,
  text,
  who,
  now,
  said = false,
  alerts,
}: {
  project: Project;
  request: Request;
  text: CheckText;
  who: string;
  now: number;
  /** It isn't right under the title, so what changed has a heading. */
  said?: boolean;
  /** What agents reported about it, and what else the answer covers. */
  alerts?: ReactNode;
}) {
  const id = useId();
  const told = testsToTell(text.checks, text.remaining, text.evidence);
  const bare = !text.changed && !text.test && !text.expected && !text.build;
  const handed = handedWords(project, r);
  const by = r.by.agent ?? "";
  const rest = (
    [
      ["Evidence", text.evidence],
      ["What was tested", text.checks],
      ["Remaining work", text.remaining],
      ["Version", text.candidate],
    ] as const
  ).filter(([, words]) => words);
  const { reviewed } = text;
  return (
    <>
      {bare && <p className="ip-dim">There's no note on what changed or how to test it.</p>}
      {text.changed &&
        (said ? (
          <Section title="What changed">
            <PlainText text={text.changed} />
          </Section>
        ) : (
          <Lead text={text.changed} />
        ))}
      {alerts}
      {(told.length > 0 || handed) && (
        <ul className="ip-lines" aria-label="Before you answer">
          {handed && (
            <li>
              <bdi>{by}</bdi>
              {handed.slice(by.length)}
            </li>
          )}
          {told.map((line) => (
            <li key={line} data-told>
              <bdi>{who}</bdi> wrote: “<bdi>{line}</bdi>”
            </li>
          ))}
        </ul>
      )}
      <Pictures project={project} request={r} />
      {(text.test || text.expected || text.build) && (
        <section className="ip-try" aria-labelledby={id}>
          <h3 id={id}>How to test</h3>
          {text.build && (
            <div className="ip-get">
              <span>Where to get it</span>
              <WhereToGet project={project} request={r} text={text.build} />
            </div>
          )}
          {text.test && <ToTry id={r.id} text={text.test} />}
          {text.expected && (
            <div className="ip-see">
              <b>Expected result</b>
              <PlainText text={text.expected} />
            </div>
          )}
        </section>
      )}
      <Pulls project={project} items={[r.on]} check now={now} />
      <More>
        {handed && besideAdvice(r.note) && (
          <Section title={`${by}'s note`}>
            <PlainText text={besideAdvice(r.note) ?? ""} />
          </Section>
        )}
        {rest.map(([title, words]) => (
          <Section key={title} title={title}>
            <PlainText text={words ?? ""} />
          </Section>
        ))}
        {reviewed && besideAdvice(reviewed.note) && (
          <Section title={`${reviewed.by === "you" ? "Your" : `${reviewed.by}'s`} note`}>
            <PlainText text={besideAdvice(reviewed.note) ?? ""} />
          </Section>
        )}
      </More>
    </>
  );
}
