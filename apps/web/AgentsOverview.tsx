import { type ReactNode, useMemo, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import {
  type LandedRow,
  landed,
  landedShown,
  type MovingRow,
  stateWords,
} from "../../packages/core/now";
import { servedBy } from "../../packages/core/project";
import { checkedWords, uncheckedWords } from "../../packages/core/requests";
import { requirementKey } from "../../packages/core/requirements";
import { rollupWords } from "../../packages/core/rollup";
import { type DecidedRow, triageId } from "../../packages/core/triagePage";
import { useAnswerDesk } from "./Answers";
import { useHere, useSendAny } from "./Requirements";
import { Parts } from "./Said";
import { touchedLabel } from "./Table";
import { AfterLine, DecidedFold, takeBack, unsaved } from "./Triage";
import { agoFrom } from "./time";

/**
 * The first view of Agents: what is moving, what landed and what agents decided, across the
 * chosen projects (B58, B64). It moved here from the first screen and waits for B131.
 */
export type OverviewProps = {
  projects: Project[];
  moves: MovingRow[];
  /** The clock the pages share. */
  now: number;
  update: (p: Project) => void;
  open: (p: Project, item: string) => void;
  openRequirement: (p: Project, requirement: string) => void;
  openRequest: (p: Project, request: string) => void;
};
export function AgentsOverview({
  projects,
  moves,
  now,
  update,
  open,
  openRequirement,
  openRequest,
}: OverviewProps) {
  // All of it: the panel shows the first few, and the rest on request.
  const done = useMemo(() => landed(projects, now, Number.POSITIVE_INFINITY), [projects, now]);
  return (
    <>
      <Moving rows={moves} now={now} open={open} />
      <Landed
        rows={done.rows}
        now={now}
        open={open}
        openRequirement={openRequirement}
        openRequest={openRequest}
      />
      <Decided projects={projects} now={now} update={update} open={open} />
    </>
  );
}

/** Agents in the demo, which has none of its own: the work its sample agent holds. */
export function AgentsDemo({ crumbs, ...rest }: OverviewProps & { crumbs: ReactNode }) {
  return (
    <section className="page overview" aria-label="Agents">
      <div className="overview-head">
        {crumbs}
        <p>The agent here is a sample. Your own agents connect to the desktop app.</p>
      </div>
      <AgentsOverview {...rest} />
    </section>
  );
}

/** What agents decided on reports and ideas this week, with the way to take each back (B64). */
function Decided({
  projects,
  now,
  update,
  open,
}: Pick<OverviewProps, "projects" | "now" | "update" | "open">) {
  const answers = useAnswerDesk();
  const { triage: desk } = answers;
  const [under, setUnder] = useState<ReadonlySet<string>>(new Set());
  const [said, say] = useState("");
  const onPage = useHere();
  const sends = useSendAny(projects, update);
  const shown = useState(false);
  async function undo(row: DecidedRow) {
    const { project, item } = row;
    const entry = triageId(project, item.id);
    if (desk.state().under.has(entry)) return;
    // The Inbox shows it as on its way too, should the owner go there meanwhile.
    desk.onWay([entry], true);
    setUnder((had) => new Set(had).add(entry));
    const { sent, after } = await takeBack(sends(project), row);
    if (sent.ok) desk.settled.delete(entry);
    desk.onWay([entry], false);
    setUnder((had) => new Set([...had].filter((one) => one !== entry)));
    say(after.text);
    if (!sent.ok && !onPage.current) answers.tell(unsaved(sent.project, item.id, sent.text));
  }
  return (
    <div className="overview-decided">
      <AfterLine after={said ? { text: said } : undefined} undo={undefined} link={() => {}} />
      <DecidedFold
        projects={projects}
        now={now}
        shown={shown}
        under={(row) => under.has(triageId(row.project, row.item.id))}
        undo={(row) => void undo(row)}
        open={(row) => open(row.project, row.item.id)}
      />
    </div>
  );
}

/**
 * What was finished this week. Work an agent closed before the owner checked it
 * comes first and says so, once; its item keeps the record (B60). A requirement
 * the owner checked has one row, for the work that answer closed as well (B62). A
 * close Hub picked for the owner to look at says that too, and opens its check (B63).
 */
function Landed({
  rows,
  now,
  open,
  openRequirement,
  openRequest,
}: {
  rows: LandedRow[];
  now: number;
  open: (p: Project, item: string) => void;
  openRequirement: (p: Project, requirement: string) => void;
  openRequest: (p: Project, request: string) => void;
}) {
  const [all, setAll] = useState(false);
  const picked = rows.filter((r) => r.spot).length;
  const closed = (r: LandedRow) =>
    r.unchecked
      ? uncheckedWords(r.unchecked, r.doneBy)
      : r.checked
        ? checkedWords(r.checked, r.doneBy)
        : `${r.requirement ? "Verified" : "Closed"} by ${r.by}`;
  return (
    <section className="landed" aria-labelledby="landed">
      <h2 id="landed">Landed this week</h2>
      {picked > 0 && <p className="landed-picked">{picked} picked for you to look at.</p>}
      {rows.length ? (
        <ul>
          {(all ? rows : rows.slice(0, landedShown)).map((r) => {
            const { requirement, item, pieces = 0 } = r;
            const id = requirement?.record.id ?? item?.id ?? "";
            const when = touchedLabel(r.at, new Date(now));
            return (
              <li key={`${r.project.id}:${id}`}>
                <button
                  type="button"
                  className="text-link"
                  data-nav={`landed:${id}`}
                  onClick={() => {
                    if (r.spot) openRequest(r.project, r.spot);
                    else if (item) open(r.project, id);
                    else openRequirement(r.project, id);
                  }}
                >
                  {r.key && <span className="key">{r.key}</span>} <bdi>{r.title}</bdi>
                </button>
                <small>
                  <Parts
                    parts={
                      r.spot
                        ? [r.project.title, when, `${closed(r)}. Picked for you to look at.`]
                        : r.since
                          ? [r.project.title, when, r.since]
                          : [
                              r.project.title,
                              closed(r),
                              pieces > 0 &&
                                `${pieces} ${pieces === 1 ? "piece" : "pieces"} of work`,
                              when,
                            ]
                    }
                  />
                </small>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="quiet">Nothing was finished in the last seven days.</p>
      )}
      {rows.length > landedShown && (
        <button type="button" className="text-link" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </section>
  );
}

/** The requirements work is for, by their keys (B62). */
function Serves({ project, item }: { project: Project; item: Item }) {
  const keys = servedBy(project, item).map((view) => requirementKey(project, view));
  return keys.length ? <small>For {keys.join(", ")}</small> : null;
}

function Moving({
  rows,
  now,
  open,
}: {
  rows: MovingRow[];
  now: number;
  open: (p: Project, item: string) => void;
}) {
  return (
    <section className="moving" aria-labelledby="moving">
      <h2 id="moving">Moving</h2>
      {rows.length ? (
        <div className="moving-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Work</th>
                <th scope="col">Project</th>
                <th scope="col">Agent</th>
                <th scope="col">Tasks</th>
                <th scope="col">Last heard</th>
                <th scope="col">State</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.project.id}:${r.item.id}`}>
                  <td data-label="Work">
                    <button
                      type="button"
                      className="text-link"
                      data-nav={`moving:${r.item.id}`}
                      onClick={() => open(r.project, r.item.id)}
                    >
                      {r.key && <span className="key">{r.key}</span>} {r.item.title}
                    </button>
                    <Serves project={r.project} item={r.item} />
                  </td>
                  <td data-label="Project">{r.project.title}</td>
                  <td data-label="Agent">
                    {r.agent ?? "Unknown"}
                    {r.session && <small> · session {r.session.slice(0, 8)}</small>}
                  </td>
                  <td data-label="Tasks">{rollupWords(r.tasks) ?? "No agent tasks"}</td>
                  <td data-label="Last heard">
                    {r.heard ? agoFrom(Date.parse(r.heard), now) : "—"}
                  </td>
                  <td data-label="State">
                    <span
                      className="moving-state"
                      data-state={r.state}
                      data-tone={r.state === "waiting" ? "wait" : undefined}
                    >
                      {r.text ?? stateWords[r.state]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="quiet">No agent is holding any work right now.</p>
      )}
    </section>
  );
}
