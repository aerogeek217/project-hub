import { type ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import type { Item, ReviewSetting } from "../../packages/contracts/work";
import { author } from "../../packages/core";
import { ranOut } from "../../packages/core/assignments";
import { entryWords } from "../../packages/core/checks";
import { fieldsOf } from "../../packages/core/control";
import { awaitingDecision } from "../../packages/core/focus";
import {
  claimed,
  epicsFor,
  givenTo,
  holderOf,
  owner,
  partsOf,
  people,
  personId,
} from "../../packages/core/issuePanel";
import { waitsForCheck } from "../../packages/core/issuesBoard";
import { branchName, itemKeys } from "../../packages/core/keys";
import { heldLine, itemLine } from "../../packages/core/levelPage";
import { planOn } from "../../packages/core/levels";
import { startLine } from "../../packages/core/planPage";
import { stageFields } from "../../packages/core/preferences";
import { agentMark, servedBy, stageText } from "../../packages/core/project";
import { doneByWords, requests } from "../../packages/core/requests";
import { requirementKey } from "../../packages/core/requirements";
import { sessionRow } from "../../packages/core/sessionBoard";
import { takenIn } from "../../packages/core/tiers";
import { trailOf } from "../../packages/core/trail";
import { backAsIdea, ownerTriage, reportedByWords } from "../../packages/core/triage";
import {
  alsoReported,
  awayWords,
  canGoBack,
  type EntryRow,
  heldWords,
  nameOf,
  triageEntryWords,
  waitsForWords,
} from "../../packages/core/triagePage";
import {
  blockedBy,
  recheck,
  reserved,
  reservedBy,
  returned,
  sharing,
  workspace,
} from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { copyText } from "./copy";
import { forget, useKept, useKeptForm } from "./DiscussionForm";
import { ItemDiscussions } from "./Discussions";
import { checksFold, Fold } from "./Fold";
import { SessionDetails, useSessionViews } from "./Harness";
import { IdeaView } from "./IdeaView";
import { Markdown } from "./Markdown";
import { BugPictures } from "./Pictures";
import { StartLine } from "./Plans";
import { Pulls } from "./Pulls";
import { Also, DecisionHold, ItemRequests, openCheck, PlainText } from "./Requests";
import { useRefreshHold } from "./refreshHold";
import { Named, Said } from "./Said";
import { ItemSession } from "./SessionBoard";
import { Config, Mark, Options } from "./Settings";
import { EntryStanding } from "./Triage";
import { agoFrom } from "./time";
import { Role, roleValue, type Send } from "./WorkForm";

type Props = {
  project: Project;
  item: Item;
  now: number;
  send: Send;
  /** Opens other work in the panel. */
  select: (id: string) => void;
};
const time = (at: string) =>
  new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

/** Other work by its key and title, which opens it here. */
function ItemLink({ project, id, select }: Pick<Props, "project" | "select"> & { id: string }) {
  const key = itemKeys(project).get(id);
  return (
    <button
      type="button"
      className="text-link item-link"
      data-nav={`item:${id}`}
      onClick={() => select(id)}
    >
      {key && <span className="key">{key}</span>}{" "}
      <bdi>{workspace(project).items.get(id)?.title}</bdi>
    </button>
  );
}
/** Work as rows: what it is, and how it stands. */
function Rows({ project, rows, select }: Pick<Props, "project" | "select"> & { rows: Item[] }) {
  const { items } = workspace(project);
  return (
    <ul className="panel-rows">
      {rows.map((one) => (
        <li key={one.id}>
          <ItemLink project={project} id={one.id} select={select} />
          <small>
            {awayWords(one) ?? stageText(one, items, undefined, agentMark(project, one) !== null)}
          </small>
        </li>
      ))}
    </ul>
  );
}
function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="panel-part" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  );
}

/**
 * An issue in the panel (B127): what it is, what it needs, and its fields to change in place. All
 * else is in folds, and what can go wrong is one line each above the description.
 */
export function IssueView({
  entry,
  asks,
  openDiscussion,
  ...props
}: Props & {
  /** Its row in triage, while it waits there. */
  entry: EntryRow | undefined;
  /** Goes to what it asks the owner in the Inbox. Undefined when it asks nothing. */
  asks: (() => void) | undefined;
  openDiscussion: (id: string) => void;
}) {
  const { project, item, now, send, select } = props;
  const { id } = item;
  const prefs = useContext(Config);
  const { items } = workspace(project);
  const { bugs, issues, steps, done } = useMemo(() => partsOf(project, item), [project, item]);
  const sessions = useSessionViews(project.id).filter((view) => view.link.itemId === id);
  const inSession = !!sessionRow(project, id, new Date(now), prefs.review);
  const also = alsoReported(project, [id]);
  const claim = useRef<HTMLDetailsElement>(null);
  const answers = useAnswerDesk();
  // Nobody has planned it: what becomes of it comes before its fields.
  const idea = !!entry || item.suggestion === "parked";
  const asked =
    awaitingDecision(item) ||
    [...requests(project).values()].some((r) => r.on === id) ||
    !!startLine(project, item, items, prefs.review);
  function openClaim() {
    if (!claim.current) return;
    claim.current.open = true;
    claim.current.querySelector("summary")?.focus();
  }
  const toCheck = () => answers.open(project.id, { check: id, label: "Open" });
  const facts = <Facts {...props} openClaim={openClaim} toCheck={toCheck} />;
  const files = item.resources || item.candidate;
  return (
    <>
      {asks && (
        <p className="panel-asks" data-tone="wait">
          <b>It waits for your answer</b>
          <button type="button" className="text-link" data-nav={`asks:${id}`} onClick={asks}>
            Open it
          </button>
        </p>
      )}
      <Troubles {...props} />
      {item.suggestion === "dismissed" && (
        <EntryStanding project={project} item={item} send={send} select={select} />
      )}
      {item.description && <Markdown className="panel-text" text={item.description} />}
      <BugPictures project={project} item={id} />
      {idea ? <IdeaView project={project} item={item} row={entry} now={now} send={send} /> : facts}
      {bugs.length > 0 && (
        <Part title={`Bugs · ${bugs.length}`}>
          <Rows project={project} rows={bugs} select={select} />
        </Part>
      )}
      {issues.length > 0 && (
        <Part title={`${item.kind === "Epic" ? "Issues" : "Parts of it"} · ${issues.length}`}>
          <Rows project={project} rows={issues} select={select} />
        </Part>
      )}
      <div className="folds">
        {steps.length > 0 && (
          <Fold name="Agents' own steps" note={`${done} of ${steps.length} done`}>
            <Rows project={project} rows={steps} select={select} />
          </Fold>
        )}
        {asked && (
          <Fold name={checksFold}>
            {awaitingDecision(item) && (
              <DecisionHold
                project={project}
                item={item}
                lift={() => void send({ type: "unhold", id })}
              />
            )}
            {!planWaits(project, item, prefs.review) && <StartLine project={project} item={item} />}
            <ItemRequests project={project} item={item} now={now} />
          </Fold>
        )}
        {also.length > 0 && (
          <Fold name="Merged into it" note={`${also.length}`}>
            <Also project={project} rows={also} />
          </Fold>
        )}
        {item.dependencies.length > 0 && (
          <Fold name="What it waits for" note={`${item.dependencies.length}`}>
            <Rows
              project={project}
              rows={item.dependencies.flatMap((one) => items.get(one) ?? [])}
              select={select}
            />
          </Fold>
        )}
        {(sessions.length > 0 || inSession) && (
          <Fold name="Sessions">
            <ItemSession project={project} item={item} now={now} keys={itemKeys(project)} />
            {sessions.map((view) => (
              <SessionDetails key={view.session.id} view={view} now={now} />
            ))}
          </Fold>
        )}
        {files && (
          <Fold name="Files and reservations">
            <Files {...props} />
          </Fold>
        )}
        <Pulls project={project} items={[id]} now={now} fold />
        <ItemDiscussions project={project} item={id} open={openDiscussion} />
        {(item.stage !== "Done" || claimed(item, now)) && (
          <Fold name="Claim and hold" at={claim}>
            <ClaimAndHold {...props} />
          </Fold>
        )}
        <Activity {...props} />
        <Fold name="Details">
          {idea && facts}
          <Details {...props} />
        </Fold>
      </div>
    </>
  );
}

/** Nobody starts on it until the owner has answered a plan, its own or one above it. */
const planWaits = (p: Project, item: Item, review: ReviewSetting | undefined) =>
  !item.hold && planOn(p, item, workspace(p).items, review)?.state === "waiting";
/** What can go wrong with it, one line each. Nothing when all is well. */
function Troubles({ project, item, now, send, select }: Props) {
  const prefs = useContext(Config);
  const { id } = item;
  const { items } = workspace(project);
  const blocked = blockedBy(item, items);
  // Sent back from review, and nobody has claimed it since (B73).
  const back = useMemo(() => returned(project).get(id), [project, id]);
  // Other items in Doing or Review that write the same files (B72).
  const taken =
    item.stage === "Done" ? [] : reservedBy(item, items, sharing(project, Date.now(), true));
  // Retests that name another candidate than their prerequisite delivered (B74).
  const again = recheck(item, items);
  const link = (one: string) => <ItemLink key={one} project={project} id={one} select={select} />;
  const stopped = item.hold ? undefined : ranOut(project, item, now);
  const lines: [string, ReactNode][] = [];
  if (item.hold && awaitingDecision(item))
    lines.push(["hold", <Said key="hold" text={heldLine(project, item) ?? ""} />]);
  else if (item.hold)
    lines.push([
      "hold",
      <>
        On hold · <bdi>{item.hold}</bdi>{" "}
        <button
          type="button"
          className="text-link"
          onClick={() => void send({ type: "unhold", id })}
        >
          Lift hold
        </button>
      </>,
    ]);
  if (blocked.length) lines.push(["blocked", <>Blocked by {blocked.map(link)}</>]);
  if (stopped) {
    const who = item.worker?.name ?? "Somebody";
    const words = `${who}'s claim ran out ${agoFrom(stopped.at, now)}, and nobody works on it.`;
    lines.push([
      "claim",
      <>
        <Named text={words} name={who} />{" "}
        <button
          type="button"
          className="text-link"
          onClick={() => void send({ type: "claim", id, worker: owner })}
        >
          Take over
        </button>
      </>,
    ]);
  }
  if (back)
    lines.push([
      "back",
      <>
        Returned for corrections · waiting for <bdi>{back.to.worker ?? "a worker"}</bdi> to claim it
      </>,
    ]);
  for (const r of again)
    lines.push([
      `retest:${r.dependency}`,
      <>
        Retest of {link(r.dependency)} names {r.candidate}, but{" "}
        {r.delivered ? `${r.delivered} was delivered` : "its review named no candidate"}. Check
        again on what was delivered.
      </>,
    ]);
  if (taken.length)
    lines.push([
      "taken",
      <>
        Reserved by{" "}
        {taken.map((c) => (
          <span key={`${c.id} ${c.resource}`}>
            {link(c.id)} · {c.resource}{" "}
          </span>
        ))}
      </>,
    ]);
  for (const words of [heldWords(project, item), ...waitsForWords(project, item)])
    if (words) lines.push([words, <Said key={words} text={words} />]);
  const plan = planWaits(project, item, prefs.review);
  if (!lines.length && !plan) return null;
  return (
    <div className="panel-troubles">
      {lines.map(([key, line]) => (
        <p className="warning" key={key}>
          {line}
        </p>
      ))}
      {plan && <StartLine project={project} item={item} />}
    </div>
  );
}

const other = "other";
/** The fields the owner changes in place, each by today's edit of the whole item. */
function Facts({
  project,
  item,
  now,
  send,
  select,
  openClaim,
  toCheck,
}: Props & { openClaim: () => void; toCheck: () => void }) {
  const prefs = useContext(Config);
  const { id } = item;
  const { items } = workspace(project);
  const change = (fields: Partial<ReturnType<typeof fieldsOf>>) =>
    send({ type: "edit", id, fields: { ...fieldsOf(item), ...fields } });
  const parent = item.parent ? items.get(item.parent) : undefined;
  const epics = epicsFor(project, item);
  // Work can be part of other work, which only the form for all of its fields changes.
  const inEpic = item.kind === "Issue" && (!parent || epics.includes(parent));
  const mark = agentMark(project, item);
  const line = item.ownerCheck
    ? "No agent can close it without you."
    : (itemLine(project, item, items, prefs.review) ?? "Then no agent can close it without you.");
  return (
    <>
      <div className="panel-facts">
        <label htmlFor={`${id}-status`}>Status</label>
        <select
          id={`${id}-status`}
          value={item.stageId ?? item.stage}
          onChange={(e) => {
            const fields = stageFields(prefs, e.target.value);
            // No status answers a check, and none ends it (B133).
            if (fields.stage !== "Review" && waitsForCheck(project, item)) toCheck();
            else void change(fields);
          }}
        >
          <Options rows={prefs.stages} />
        </select>
        <label htmlFor={`${id}-priority`}>Priority</label>
        <select
          id={`${id}-priority`}
          value={item.priority ?? ""}
          onChange={(e) => void change({ priority: e.target.value || undefined })}
        >
          <option value="">{`${display(prefs.priorities, project.priority)}, as the project`}</option>
          <Options rows={prefs.priorities} />
        </select>
        <Who
          project={project}
          item={item}
          now={now}
          give={(fields) => change(fields)}
          openClaim={openClaim}
        />
        {inEpic && (epics.length > 0 || parent) && (
          <>
            <label htmlFor={`${id}-epic`}>Epic</label>
            <div className="fact-pair">
              <select
                id={`${id}-epic`}
                value={item.parent ?? ""}
                onChange={(e) => void change({ parent: e.target.value || null })}
              >
                <option value="">None</option>
                {epics.map((epic) => (
                  <option key={epic.id} value={epic.id}>
                    {epic.title}
                  </option>
                ))}
              </select>
              {parent && (
                <button
                  type="button"
                  className="text-link"
                  data-nav={`item:${parent.id}`}
                  aria-label={`Open ${nameOf(project, parent.id)}`}
                  title={parent.title}
                  onClick={() => select(parent.id)}
                >
                  Open
                </button>
              )}
            </div>
          </>
        )}
        {!inEpic && parent && (
          <>
            <span>Part of</span>
            <ItemLink project={project} id={parent.id} select={select} />
          </>
        )}
        {item.due && <Due id={id} due={item.due} change={(due) => change({ due })} />}
      </div>
      {!mark && item.stage !== "Done" && item.suggestion !== "dismissed" && (
        <div className="owner-check panel-card">
          <label>
            <input
              type="checkbox"
              checked={!!item.ownerCheck}
              aria-describedby={`${id}-owner-check`}
              onChange={(e) => void send({ type: "ownerCheck", id, on: e.target.checked })}
            />
            I check this myself
          </label>
          <small id={`${id}-owner-check`}>{line}</small>
        </div>
      )}
    </>
  );
}

function Who({
  project,
  item,
  now,
  give,
  openClaim,
}: Pick<Props, "project" | "item" | "now"> & {
  give: (fields: ReturnType<typeof givenTo>) => Promise<boolean>;
  openClaim: () => void;
}) {
  const { id, lease } = item;
  const [asking, ask] = useKept(`${id}:who`, false);
  const typed = useKeptForm(`${id}:who:typed`);
  const who = holderOf(item);
  if (lease && claimed(item, now))
    return (
      <>
        <span>Who</span>
        <p className="fact-pair">
          <span>
            <bdi>{who?.name}</bdi> has it until {time(lease.until)}
          </span>
          <button type="button" className="text-link" onClick={openClaim}>
            Hand off or release
          </button>
        </p>
      </>
    );
  const named = people(project);
  const close = () => {
    forget(`${id}:who`);
    ask(false);
  };
  const set = async (next: Parameters<typeof givenTo>[1]) => {
    if (await give(givenTo(item, next, now))) close();
  };
  return (
    <>
      <label htmlFor={`${id}-who`}>Who</label>
      <select
        id={`${id}-who`}
        value={asking ? other : who ? personId(who) : ""}
        onChange={({ target: { value } }) => {
          if (value === other) return ask(true);
          void set(
            value === personId(owner)
              ? owner
              : (named.find((one) => personId(one) === value) ?? null),
          );
        }}
      >
        <option value="">Nobody</option>
        <option value={personId(owner)}>You</option>
        {named.map((one) => (
          <option key={personId(one)} value={personId(one)}>
            {one.kind === "Agent" ? `${one.name} (agent)` : one.name}
          </option>
        ))}
        <option value={other}>Someone else…</option>
      </select>
      {asking && (
        <form
          {...typed}
          className="who-else"
          onSubmit={(e) => {
            e.preventDefault();
            const next = roleValue(new FormData(e.currentTarget), "Their");
            if (next) void set(next);
          }}
        >
          <Role name="Their" />
          <div className="actions">
            <button type="submit">Give it to them</button>
            <button type="button" onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </>
  );
}

/** Saved on leaving it or with Enter, since a date is typed in parts. */
function Due({
  id,
  due,
  change,
}: {
  id: string;
  due: string;
  change: (due: string | null) => Promise<boolean>;
}) {
  const [typed, type] = useState(due);
  useEffect(() => type(due), [due]);
  useRefreshHold(typed !== due);
  const save = () => {
    if (typed !== due) void change(typed || null);
  };
  return (
    <>
      <label htmlFor={`${id}-due`}>Due</label>
      <input
        id={`${id}-due`}
        type="date"
        value={typed}
        data-saved={due}
        onChange={(e) => type(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
        }}
      />
    </>
  );
}

function Files({ item, now, send }: Props) {
  const { id, resources } = item;
  const held = reserved(item).length > 0;
  return (
    <>
      {resources && (
        <p>
          Writes · {resources.length ? resources.join(", ") : "nothing"}
          {held && " · reserved "}
          {/* A live claim keeps what it protects: release the claim first (B75). */}
          {held && !claimed(item, now) && (
            <button
              type="button"
              className="text-link"
              onClick={() => void send({ type: "unreserve", id })}
            >
              Release reservation
            </button>
          )}
        </p>
      )}
      {item.candidate && <p>Delivered · {item.candidate}</p>}
    </>
  );
}

function ClaimAndHold({ project, item, now, send }: Props) {
  const { id, lease } = item;
  const { items } = workspace(project);
  const [transfer, setTransfer] = useKept(`${id}:handoff`, false);
  const typed = useKeptForm(`${id}:handoff:typed`);
  const closeTransfer = () => {
    forget(`${id}:handoff`);
    setTransfer(false);
  };
  const [error, setError] = useState("");
  /** A reason for a hold is typed. */
  const [reason, setReason] = useKept(`${id}:hold`, "");
  const live = claimed(item, now);
  useRefreshHold(!!reason || (transfer && live));
  const free =
    item.stage !== "Done" &&
    !item.hold &&
    !blockedBy(item, items).length &&
    !reservedBy(item, items, sharing(project, Date.now(), true)).length;
  return (
    <>
      {live && lease ? (
        <>
          <p>
            Claimed by {item.worker?.name} until {new Date(lease.until).toLocaleString()}
          </p>
          <div className="actions">
            <button type="button" onClick={() => (transfer ? closeTransfer() : setTransfer(true))}>
              {transfer ? "Cancel handoff" : "Hand off"}
            </button>
            <button type="button" onClick={() => void send({ type: "release", id })}>
              Release
            </button>
          </div>
        </>
      ) : free ? (
        <div className="actions">
          <button
            type="button"
            onClick={() => void send({ type: "claim", id, worker: item.worker ?? owner })}
          >
            Claim
          </button>
          <small>{item.worker?.name ?? owner.name} · 30 min</small>
        </div>
      ) : (
        <p className="quiet">Nobody can claim it now.</p>
      )}
      {transfer && live && (
        <form
          {...typed}
          onSubmit={async (e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const worker = roleValue(data, "Recipient");
            if (!worker) return setError("Enter a recipient.");
            if (await send({ type: "handoff", id, worker, note: String(data.get("note")) })) {
              closeTransfer();
              setError("");
            }
          }}
        >
          <Role name="Recipient" />
          <label>
            Handoff note
            <textarea required name="note" maxLength={16000} />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="soft" type="submit">
            Confirm handoff
          </button>
        </form>
      )}
      {!item.hold && item.stage !== "Done" && (
        <form
          className="actions"
          onSubmit={async (e) => {
            e.preventDefault();
            if (reason.trim() && (await send({ type: "hold", id, reason: reason.trim() })))
              setReason("");
          }}
        >
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            maxLength={500}
            aria-label="Reason for a hold"
            placeholder="Reason for a hold"
          />
          <button type="submit">Hold</button>
        </form>
      )}
    </>
  );
}

function Activity({ project, item, now, send }: Props) {
  const prefs = useContext(Config);
  const { id } = item;
  // Kept while the owner looks elsewhere, or reloads after a conflict.
  const [note, setNote] = useKept(`${id}:note`, "");
  const [candidate, setCandidate] = useKept(`${id}:candidate`, "");
  const [error, setError] = useState("");
  const live = claimed(item, now);
  useRefreshHold(!!note || !!candidate);
  async function record(type: "comment" | "progress" | "review" | "return") {
    // A review says what it delivers, so retests can be tied to it (B74).
    const delivered = type === "review" && candidate.trim() ? { candidate: candidate.trim() } : {};
    if (await send({ type, id, note, ...delivered })) {
      setNote("");
      setCandidate("");
    }
  }
  async function accept() {
    const reason = note.trim();
    if (await send({ type: "close", id, ...(reason ? { note: reason } : {}) })) setNote("");
  }
  async function attach(file: File) {
    setError("");
    try {
      if (!file.size || file.size > 32768) throw Error();
      const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      await send({ type: "attach", id, attachment: { name: file.name, content } });
    } catch {
      setError("Select a nonempty UTF-8 text file up to 32 KiB.");
    }
  }
  const button = (label: string, act: () => void, needsNote = true) => (
    <button type="button" disabled={needsNote && !note.trim()} onClick={act}>
      {label}
    </button>
  );
  return (
    <Fold name="Activity" start={!!note || !!candidate}>
      <label>
        Activity note
        <textarea
          maxLength={16000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Add context or record progress…"
        />
      </label>
      {live && (
        <label>
          Candidate for review (optional)
          <input
            maxLength={200}
            value={candidate}
            onChange={(e) => setCandidate(e.target.value)}
            placeholder="Commit or digest delivered"
          />
        </label>
      )}
      <div className="actions">
        {button("Comment", () => void record("comment"))}
        {live && button("Progress", () => void record("progress"))}
        {live && button("Review", () => void record("review"))}
        {/* An open check is settled with the requests. Neither of these gives it a verdict (B60, B63). */}
        {item.stage === "Review" && !openCheck(project, item) && (
          <>
            {button("Return for corrections", () => void record("return"))}
            {button("Accept as Done", () => void accept(), false)}
          </>
        )}
      </div>
      <label>
        Attach text file · 32 KiB max
        <input
          type="file"
          accept="text/plain,.txt,.md,.csv,.json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void attach(file);
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {project.history
        .filter(({ work }) => work && "item" in work && work.item.id === id)
        .reverse()
        .map(
          ({ at, work, revision, actor, agent, session }) =>
            work &&
            "item" in work && (
              <article key={revision}>
                <small>
                  v{revision} ·{" "}
                  <Said
                    text={
                      triageEntryWords({ actor, work }, (one) => nameOf(project, one)) ??
                      entryWords(work)
                    }
                  />
                  {work.unchecked && ", not checked by you"} · {author({ actor, agent, session })}
                  {work.doneBy && (
                    <Said
                      text={
                        work.type === "triage"
                          ? `. ${reportedByWords(work.doneBy)}`
                          : doneByWords(work.doneBy)
                      }
                    />
                  )}{" "}
                  · {new Date(at).toLocaleString()}
                </small>
                {work.raise?.decide && <PlainText text={work.raise.decide.question} />}
                <p>
                  <Mark rows={prefs.stages} id={work.item.stageId ?? work.item.stage} /> ·{" "}
                  <Mark rows={prefs.lanes} id={work.item.lane} />
                  {work.item.worker && ` · ${work.item.worker.name}`}
                </p>
                {work.note && <Markdown text={work.note} />}
                {work.attachment && (
                  <details>
                    <summary>{work.attachment.name}</summary>
                    <p>{work.attachment.content}</p>
                  </details>
                )}
              </article>
            ),
        )}
    </Fold>
  );
}

function Details({ project, item, now, send, select }: Props) {
  const prefs = useContext(Config);
  const answers = useAnswerDesk();
  const [copied, setCopied] = useState("");
  const { id } = item;
  const { items } = workspace(project);
  const mark = agentMark(project, item);
  const time = new Date(now);
  const accepted =
    takenIn(item) &&
    trailOf(project, id)?.answer?.outcome === "accept" &&
    canGoBack(project, item, time);
  // One that was an idea before goes back to being that, in its place, by the button above.
  const makes =
    takenIn(item) &&
    !(accepted && backAsIdea(project, item)) &&
    !ownerTriage(project, item, { outcome: "park" }, items, time);
  function copy() {
    const name = branchName(itemKeys(project).get(id) ?? id.slice(0, 8), item.title);
    setCopied(copyText(name) ? `Copied ${name}` : `Couldn't copy. The name is ${name}`);
  }
  return (
    <>
      {servedBy(project, item).map((view) => (
        <p className="work-serves" key={view.record.id}>
          For{" "}
          <button
            type="button"
            className="text-link"
            data-nav={`serves:${view.record.id}`}
            onClick={() => answers.open(project.id, { requirement: view.record.id, label: "Open" })}
          >
            <span className="key">{requirementKey(project, view)}</span>{" "}
            <bdi>{view.record.title}</bdi>
          </button>
        </p>
      ))}
      {accepted && <EntryStanding project={project} item={item} send={send} select={select} />}
      <label className="panel-lane">
        Move to lane
        <select
          value={item.lane}
          onChange={(e) =>
            void send({ type: "edit", id, fields: { ...fieldsOf(item), lane: e.target.value } })
          }
        >
          <Options rows={prefs.lanes} />
        </select>
      </label>
      <dl>
        {item.milestone && (
          <>
            <dt>Milestone</dt>
            <dd>
              <ItemLink project={project} id={item.milestone} select={select} />
            </dd>
          </>
        )}
        {item.start && (
          <>
            <dt>Start</dt>
            <dd>{item.start}</dd>
          </>
        )}
        {(["assignee", "worker", "reviewer"] as const).map((role) => (
          <div key={role}>
            <dt>{role}</dt>
            <dd>{item[role] ? `${item[role].name} · ${item[role].kind}` : "Unassigned"}</dd>
          </div>
        ))}
        {(mark || item.creator) && (
          <>
            <dt>Made by</dt>
            <dd>{mark ?? `${item.creator?.name} · ${item.creator?.kind}`}</dd>
          </>
        )}
        <dt>Version</dt>
        <dd>v{item.revision}</dd>
      </dl>
      {makes && (
        <p className="make-idea">
          <button
            type="button"
            className="text-link"
            onClick={() => void send({ type: "triage", id, outcome: "park" })}
          >
            Make it an idea
          </button>{" "}
          <small>Nobody works on it then until you plan it.</small>
        </p>
      )}
      <p>
        <button type="button" className="text-link" onClick={copy}>
          Copy branch name
        </button>{" "}
        <span role="status" className="quiet">
          {copied}
        </span>
      </p>
    </>
  );
}
