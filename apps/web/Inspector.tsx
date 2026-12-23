import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { author } from "../../packages/core";
import { entryWords } from "../../packages/core/checks";
import { fieldsOf } from "../../packages/core/control";
import { awaitingDecision } from "../../packages/core/focus";
import type { SessionView } from "../../packages/core/harness";
import { branchName, itemKeys } from "../../packages/core/keys";
import { itemLine } from "../../packages/core/levelPage";
import { stageFields } from "../../packages/core/preferences";
import { agentMark, servedBy } from "../../packages/core/project";
import { doneByWords } from "../../packages/core/requests";
import { requirementKey } from "../../packages/core/requirements";
import { takenIn, waitsInTriage } from "../../packages/core/tiers";
import { ownerTriage, reportedByWords } from "../../packages/core/triage";
import { alsoReported, nameOf, triageEntryWords, triageRows } from "../../packages/core/triagePage";
import {
  blockedBy,
  recheck,
  reserved,
  reservedBy,
  returned,
  sharing,
} from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { copyText } from "./copy";
import { useKept } from "./DiscussionForm";
import { ItemDiscussions } from "./Discussions";
import { SessionDetails } from "./Harness";
import { Markdown } from "./Markdown";
import { BugPictures } from "./Pictures";
import { StartLine } from "./Plans";
import { Pulls } from "./Pulls";
import { Also, DecisionHold, ItemRequests, openCheck, PlainText } from "./Requests";
import { useRefreshHold } from "./refreshHold";
import { Said } from "./Said";
import { ItemSession } from "./SessionBoard";
import { Config, Mark, Options } from "./Settings";
import { EntryStanding } from "./Triage";
import { Connected } from "./Waiting";
import { Role, roleValue, type Send } from "./WorkForm";

export function Inspector({
  item,
  items,
  project,
  select,
  send,
  edit,
  sessions = [],
  openDiscussion,
}: {
  item: Item;
  items: Map<string, Item>;
  project: Project;
  select: (id: string) => void;
  send: Send;
  edit: () => void;
  /** Harness sessions linked to this item, read-only (ADR 0030). */
  sessions?: SessionView[];
  /** Open a discussion the item is linked to or came from (PH-12). */
  openDiscussion?: (id: string) => void;
}) {
  const prefs = useContext(Config);
  const answers = useAnswerDesk();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const [now, setNow] = useState(Date.now);
  // Kept while the owner looks elsewhere, or reloads after a conflict.
  const [note, setNote] = useKept(`${item.id}:note`, "");
  const [error, setError] = useState("");
  const [transfer, setTransfer] = useState(false);
  const [candidate, setCandidate] = useKept(`${item.id}:candidate`, "");
  /** A reason for a hold is typed. */
  const [reasoned, setReasoned] = useState(false);
  const [copied, setCopied] = useState("");
  const key = useMemo(
    () => itemKeys(project).get(item.id) ?? item.id.slice(0, 8),
    [project, item.id],
  );
  useEffect(() => setCopied(""), [item.id]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  const { id, lease } = item;
  // Whom it waits for in triage, as the Triage tab has it (B64).
  const coordinator = useContext(Connected);
  const waits = useMemo(
    () =>
      waitsInTriage(item)
        ? triageRows([project], { standard: prefs.review, coordinator })
            .flatMap((row) => (row.kind === "entry" ? [row] : []))
            .find((row) => row.item.id === item.id)
        : undefined,
    [project, item, prefs.review, coordinator],
  );
  const named = (other: string) => nameOf(project, other);
  // An edit replaces every field. Stored-only values such as the hold stay out of it.
  const fields = fieldsOf(item);
  const keys = useMemo(() => itemKeys(project), [project]);
  const live = lease && Date.parse(lease.until) > now;
  useRefreshHold(!!note || !!candidate || reasoned || (transfer && !!live));
  const blocked = blockedBy(item, items);
  // An agent's task says so, wherever it opens (B59).
  const mark = agentMark(project, item);
  // Who may close it as things stand, by how much the owner checks here (B63).
  const checks = itemLine(project, item, items, prefs.review);
  // Other items in Doing or Review that write the same files (B72).
  const taken =
    item.stage === "Done" ? [] : reservedBy(item, items, sharing(project, Date.now(), true));
  // Sent back from review, and nobody has claimed it since (B73).
  const back = useMemo(() => returned(project).get(item.id), [project, item.id]);
  // Retests that name another candidate than their prerequisite delivered (B74).
  const again = recheck(item, items);
  function link(id: string) {
    return (
      <button key={id} type="button" className="text-link" onClick={() => select(id)}>
        {items.get(id)?.title}
      </button>
    );
  }
  async function record(type: "comment" | "progress" | "review" | "return") {
    // A review says what it delivers, so retests can be tied to it (B74).
    const delivered = type === "review" && candidate.trim() ? { candidate: candidate.trim() } : {};
    if (await send({ type, id, note, ...delivered })) {
      setNote("");
      setCandidate("");
    }
  }
  return (
    <aside className="inspector">
      <div className="row">
        <small>
          <Mark rows={prefs.kinds} id={item.kindId ?? item.kind} /> · v{item.revision}
        </small>
        <button className="soft" type="button" onClick={edit}>
          Edit item
        </button>
      </div>
      <div className="key-row">
        <span className="key">{key}</span>
        <button
          type="button"
          className="text-link"
          onClick={() => {
            const name = branchName(key, item.title);
            setCopied(copyText(name) ? `Copied ${name}` : `Couldn't copy. The name is ${name}`);
          }}
        >
          Copy branch name
        </button>
        <span role="status" className="quiet">
          {copied}
        </span>
      </div>
      <h2 ref={heading} data-initial-focus tabIndex={-1}>
        {item.title}
      </h2>
      {takenIn(item) && (mark || item.creator) && (
        <small className="quiet">
          {mark ?? `Created by ${item.creator?.name} · ${item.creator?.kind.toLowerCase()}`}
        </small>
      )}
      <EntryStanding project={project} item={item} row={waits} send={send} select={select} />
      {sessions.length > 0 && (
        <section className="inspector-sessions" aria-label="Linked sessions">
          <h3>{sessions.length === 1 ? "Session" : `Sessions · ${sessions.length}`}</h3>
          {sessions.map((v) => (
            <SessionDetails key={v.session.id} view={v} now={now} />
          ))}
        </section>
      )}
      {awaitingDecision(item) && (
        <DecisionHold
          project={project}
          item={item}
          lift={() => void send({ type: "unhold", id })}
        />
      )}
      <ItemSession project={project} item={item} now={now} keys={keys} />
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
      <ItemRequests project={project} item={item} now={now} />
      <Pulls project={project} items={[id]} now={now} />
      {item.description && <Markdown text={item.description} />}
      <BugPictures project={project} item={id} />
      <Also project={project} rows={alsoReported(project, [id])} />
      {openDiscussion && <ItemDiscussions project={project} item={id} open={openDiscussion} />}
      <div className="pair">
        <label>
          Move to stage
          <select
            value={item.stageId ?? item.stage}
            onChange={(e) =>
              send({
                type: "edit",
                id,
                fields: { ...fields, ...stageFields(prefs, e.target.value) },
              })
            }
          >
            <Options rows={prefs.stages} />
          </select>
        </label>
        <label>
          Move to lane
          <select
            value={item.lane}
            onChange={(e) =>
              send({ type: "edit", id, fields: { ...fields, lane: e.target.value } })
            }
          >
            <Options rows={prefs.lanes} />
          </select>
        </label>
      </div>
      {takenIn(item) && !ownerTriage(project, item, { outcome: "park" }, items, new Date(now)) && (
        <p className="make-idea">
          <button
            type="button"
            className="text-link"
            onClick={async () => {
              if (await send({ type: "triage", id, outcome: "park" })) heading.current?.focus();
            }}
          >
            Make it an idea
          </button>{" "}
          <small>Nobody works on it then until you accept it.</small>
        </p>
      )}
      <dl>
        <dt>Priority</dt>
        <dd>
          <Mark rows={prefs.priorities} id={item.priority ?? project.priority} />
        </dd>
        {item.parent && (
          <>
            <dt>Parent</dt>
            <dd>{link(item.parent)}</dd>
          </>
        )}
        {item.milestone && (
          <>
            <dt>Milestone</dt>
            <dd>{link(item.milestone)}</dd>
          </>
        )}
        {item.dependencies.length > 0 && (
          <>
            <dt>Depends on</dt>
            <dd>{item.dependencies.map(link)}</dd>
          </>
        )}
        {item.start && (
          <>
            <dt>Start</dt>
            <dd>{item.start}</dd>
          </>
        )}
        {item.due && (
          <>
            <dt>Due</dt>
            <dd>{item.due}</dd>
          </>
        )}
        {(["assignee", "worker", "reviewer"] as const).map((key) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{item[key] ? `${item[key].name} · ${item[key].kind}` : "Unassigned"}</dd>
          </div>
        ))}
      </dl>
      {!mark && item.stage !== "Done" && item.suggestion !== "dismissed" && (
        <div className="owner-check">
          <label>
            <input
              type="checkbox"
              checked={!!item.ownerCheck}
              aria-describedby={`${id}-owner-check`}
              onChange={(e) => void send({ type: "ownerCheck", id, on: e.target.checked })}
            />
            I'll check this myself
          </label>
          <small id={`${id}-owner-check`}>
            {item.ownerCheck ? "Agents can't close it." : "Then agents can't close it."}
          </small>
          {checks && <p>{checks}</p>}
          <StartLine project={project} item={item} />
        </div>
      )}
      {awaitingDecision(item) ? null : item.hold ? (
        <p className="warning">
          On hold · {item.hold}{" "}
          <button type="button" className="text-link" onClick={() => send({ type: "unhold", id })}>
            Lift hold
          </button>
        </p>
      ) : (
        item.stage !== "Done" && (
          <form
            className="actions"
            onReset={() => setReasoned(false)}
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const reason = String(new FormData(form).get("reason")).trim();
              if (reason && (await send({ type: "hold", id, reason }))) form.reset();
            }}
          >
            <input
              name="reason"
              onChange={(e) => setReasoned(!!e.target.value)}
              required
              maxLength={500}
              aria-label="Reason for a hold"
              placeholder="Reason for a hold"
            />
            <button type="submit">Hold</button>
          </form>
        )
      )}
      {blocked.length > 0 && <p className="warning">Blocked by {blocked.map(link)}</p>}
      {again.map((r) => (
        <p className="warning" key={r.dependency}>
          Retest of {link(r.dependency)} names {r.candidate}, but{" "}
          {r.delivered ? `${r.delivered} was delivered` : "its review named no candidate"}. Check
          again on what was delivered.
        </p>
      ))}
      {item.candidate && <p>Delivered · {item.candidate}</p>}
      {back && (
        <p className="warning">
          Returned for corrections · waiting for {back.to.worker ?? "a worker"} to claim it
        </p>
      )}
      {item.resources && (
        <p>
          Writes · {item.resources.length ? item.resources.join(", ") : "nothing"}
          {reserved(item).length > 0 && " · reserved "}
          {/* A live claim keeps what it protects: release the claim first (B75). */}
          {reserved(item).length > 0 && !live && (
            <button
              type="button"
              className="text-link"
              onClick={() => send({ type: "unreserve", id })}
            >
              Release reservation
            </button>
          )}
        </p>
      )}
      {taken.length > 0 && (
        <p className="warning">
          Reserved by{" "}
          {taken.map((c) => (
            <span key={`${c.id} ${c.resource}`}>
              {link(c.id)} · {c.resource}{" "}
            </span>
          ))}
        </p>
      )}
      {live ? (
        <>
          <p>
            Claimed by {item.worker?.name} until {new Date(lease.until).toLocaleString()}
          </p>
          <div className="actions">
            <button type="button" onClick={() => setTransfer(!transfer)}>
              {transfer ? "Cancel handoff" : "Hand off"}
            </button>
            <button type="button" onClick={() => send({ type: "release", id })}>
              Release
            </button>
          </div>
        </>
      ) : (
        item.stage !== "Done" &&
        !item.hold &&
        blocked.length === 0 &&
        taken.length === 0 && (
          <div className="actions">
            <button
              type="button"
              onClick={() =>
                send({ type: "claim", id, worker: item.worker ?? { kind: "Human", name: "Owner" } })
              }
            >
              Claim
            </button>
            <small>{item.worker?.name ?? "Owner"} · 30 min</small>
          </div>
        )
      )}
      {transfer && live && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const worker = roleValue(data, "Recipient");
            if (!worker) {
              setError("Enter a recipient.");
              return;
            }
            if (await send({ type: "handoff", id, worker, note: String(data.get("note")) })) {
              setTransfer(false);
              setError("");
            }
          }}
        >
          <Role name="Recipient" />
          <label>
            Handoff note
            <textarea required name="note" maxLength={16000} />
          </label>
          <button className="soft" type="submit">
            Confirm handoff
          </button>
        </form>
      )}
      <h3>Activity</h3>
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
        <button type="button" disabled={!note.trim()} onClick={() => record("comment")}>
          Comment
        </button>
        {live && (
          <>
            <button type="button" disabled={!note.trim()} onClick={() => record("progress")}>
              Progress
            </button>
            <button type="button" disabled={!note.trim()} onClick={() => record("review")}>
              Review
            </button>
          </>
        )}
        {/* An open check is settled above. Neither of these gives it a verdict (B60, B63). */}
        {item.stage === "Review" && !openCheck(project, item) && (
          <>
            <button type="button" disabled={!note.trim()} onClick={() => record("return")}>
              Return for corrections
            </button>
            <button
              type="button"
              onClick={async () => {
                const reason = note.trim();
                if (await send({ type: "close", id, ...(reason ? { note: reason } : {}) }))
                  setNote("");
              }}
            >
              Accept as Done
            </button>
          </>
        )}
      </div>
      <label>
        Attach text file · 32 KiB max
        <input
          type="file"
          accept="text/plain,.txt,.md,.csv,.json"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setError("");
            try {
              if (!file.size || file.size > 32768) throw Error();
              const content = new TextDecoder("utf-8", { fatal: true }).decode(
                await file.arrayBuffer(),
              );
              await send({ type: "attach", id, attachment: { name: file.name, content } });
            } catch {
              setError("Select a nonempty UTF-8 text file up to 32 KiB.");
            }
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {project.history
        .slice()
        .reverse()
        .map(
          ({ at, work, revision, actor, agent, session }) =>
            work &&
            "item" in work &&
            work.item.id === id && (
              <article key={revision}>
                <small>
                  v{revision} ·{" "}
                  <Said text={triageEntryWords({ actor, work }, named) ?? entryWords(work)} />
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
    </aside>
  );
}
