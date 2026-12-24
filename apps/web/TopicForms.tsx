import { useContext } from "react";
import type { Project } from "../../packages/contracts";
import {
  type DiscussionInput,
  type DiscussionRequest,
  discussionLimits,
} from "../../packages/contracts/discussions";
import type { Item } from "../../packages/contracts/work";
import { clip } from "../../packages/core";
import { type Discussion, type Share, seenFrom, sharedWith } from "../../packages/core/discussions";
import { agentName, quoted } from "../../packages/core/requests";
import { issuesIn, nameIn } from "../../packages/core/topics";
import { type Refused, text, useKept, WriteForm } from "./DiscussionForm";
import { Config, Options } from "./Settings";

/* What the owner can do with a topic besides answering in it, each a form in the bar (B135). */

export type Title = (project: string) => string;
export type Command = Extract<DiscussionRequest, { type: "write" }>["command"];
/** `from` is the project it is written from, which is the topic's own unless it says another. */
export type Write = (
  command: Omit<Command, "projectId"> & { from?: string | undefined },
) => Promise<Refused | undefined>;
/**
 * What the owner had read when they opened a form, or was shown beside a refusal. The page reads on
 * by itself, so a form that went by what is there when it is sent would close a topic over a message
 * the owner has not seen (ADR 0052).
 */
export type HasRead = {
  revision: number;
  outcome: string | null;
  /** Who could read what is written, by project and name (PH-14). */
  readers: string[];
};
export type Panel = "close" | "reopen" | "link" | "make" | "share";
export type Send = (
  make: DiscussionInput | ((read: HasRead) => DiscussionInput),
  requestId: string,
  more?: { item: Command["item"]; from?: string | undefined } | { from: string },
) => Promise<Refused | undefined>;

type FormProps = {
  d: Discussion;
  /** The name what is typed is kept under. */
  draft: string;
  cancel: () => void;
  send: Send;
};

/** What closes a topic is called by what it asked for. */
export const outcomeName = (d: Discussion) => (d.kind === "decision" ? "Decision" : "Answer");
export function CloseForm({ d, draft, cancel, send }: FormProps) {
  const standing = d.resolution;
  const name = outcomeName(d);
  return (
    <WriteForm
      label={standing ? `Change the ${name.toLowerCase()}` : "Close this topic"}
      button={standing ? `Change the ${name.toLowerCase()}` : "Close topic"}
      draft={draft}
      cancel={cancel}
      save={(data, requestId) =>
        send(
          (read) => ({
            type: "resolve",
            text: text(data, "text"),
            rationale: text(data, "rationale"),
            ...(data.get("answer") ? { answer: text(data, "answer") } : {}),
            ...(read.outcome ? { replaces: read.outcome } : {}),
            seen: read.revision,
          }),
          requestId,
        )
      }
    >
      <label>
        {name}
        <textarea name="text" rows={2} required maxLength={discussionLimits.outcome} />
      </label>
      <label>
        Why
        <textarea name="rationale" rows={2} required maxLength={discussionLimits.outcome} />
      </label>
      {d.messages.length > 1 && (
        <label>
          Which message is it from? (optional)
          <select name="answer" defaultValue={d.messages.filter((m) => m.answer).at(-1)?.id ?? ""}>
            <option value="">None of them</option>
            {d.messages
              .filter((m) => m.id !== d.id)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {nameIn(m.by)}: {quoted(m.body, 60)}
                </option>
              ))}
          </select>
        </label>
      )}
      <p className="hint">
        {standing
          ? "The one you have now stays in the topic, so everyone can see what changed."
          : "Everyone in the topic is told. This doesn't approve anything or change any issue."}
      </p>
    </WriteForm>
  );
}

export function ReopenForm({
  draft,
  cancel,
  send,
  audience,
  readers,
}: FormProps & {
  audience: object;
  /** Who can read the reason. */
  readers: string;
}) {
  return (
    <WriteForm
      label="Reopen this topic"
      button="Reopen"
      draft={draft}
      cancel={cancel}
      save={(data, requestId) =>
        send(
          (read) => ({
            type: "reopen",
            resolution: read.outcome ?? "",
            reason: text(data, "reason"),
            ...audience,
          }),
          requestId,
        )
      }
    >
      <label>
        What's still open?
        <textarea name="reason" rows={2} required maxLength={discussionLimits.outcome} />
      </label>
      <p className="hint">{readers}</p>
    </WriteForm>
  );
}

/** The projects an issue can be from: the topic's own, and those that take part in it. */
function useFrom(d: Discussion, home: Project, projects: readonly Project[], draft: string) {
  const [from, setFrom] = useKept(`${draft}:from`, home.id);
  const there = projects.filter(
    (p) => p.id === home.id || sharedWith(d).some((s) => s.project === p.id),
  );
  const project = there.find((p) => p.id === from) ?? home;
  const choice = there.length > 1 && (
    <label>
      Project
      <select value={project.id} onChange={(e) => setFrom(e.target.value)}>
        {there.map((p) => (
          <option key={p.id} value={p.id}>
            {p.title}
          </option>
        ))}
      </select>
    </label>
  );
  return { project, choice, more: project.id === home.id ? {} : { from: project.id } };
}
type InProjects = { home: Project; projects: readonly Project[] };

export function LinkForm({ d, draft, cancel, send, home, projects }: FormProps & InProjects) {
  const { project, choice, more } = useFrom(d, home, projects, draft);
  const { items, keys } = issuesIn(project);
  const others = [...items.values()].filter((i) => !d.items.some((x) => x.id === i.id));
  return (
    <WriteForm
      label="Link an issue"
      button="Link"
      draft={draft}
      cancel={cancel}
      save={(data, requestId) =>
        send({ type: "link", item: text(data, "item") }, requestId, { item: undefined, ...more })
      }
    >
      {choice}
      <label>
        Issue
        <select name="item" required defaultValue="" key={project.id}>
          <option value="" disabled>
            {others.length ? "Choose an issue" : "Every issue is linked already"}
          </option>
          {others.map((i) => (
            <option key={i.id} value={i.id}>
              {keys.get(i.id)} · {i.title}
            </option>
          ))}
        </select>
      </label>
    </WriteForm>
  );
}

export function MakeForm({ d, draft, cancel, send, home, projects }: FormProps & InProjects) {
  const prefs = useContext(Config);
  const { project, choice, more } = useFrom(d, home, projects, draft);
  const standing = d.resolution;
  return (
    <WriteForm
      label="Make an issue from this"
      button="Make issue"
      draft={draft}
      cancel={cancel}
      save={(data, requestId) => {
        const kind = prefs.kinds.find((k) => k.id === data.get("kind"));
        const item = {
          expectedRevision: project.revision,
          fields: {
            title: text(data, "title"),
            description: text(data, "description"),
            kind: (kind?.semantic ?? "Issue") as Item["kind"],
            kindId: kind && kind.id !== kind.semantic ? kind.id : undefined,
            lane: text(data, "lane"),
          },
        };
        return send({ type: "followUp" }, requestId, { item, ...more });
      }}
    >
      {choice}
      <label>
        Title
        <input name="title" required maxLength={160} defaultValue={d.subject} />
      </label>
      <div className="pair">
        <label>
          Type
          <select name="kind" defaultValue="Issue">
            <Options rows={prefs.kinds.filter((k) => k.semantic !== "Subtask")} />
          </select>
        </label>
        <label>
          When
          <select name="lane" defaultValue="Next">
            <Options rows={prefs.lanes} />
          </select>
        </label>
      </div>
      <label>
        Description
        <textarea
          name="description"
          rows={3}
          maxLength={8000}
          defaultValue={
            standing ? clip(`${standing.text}\n\nWhy: ${standing.rationale}`, 8000) : ""
          }
        />
      </label>
      <p className="hint">It's linked to this topic. Nobody is asked to start on it yet.</p>
    </WriteForm>
  );
}

const everyone = "Every agent there";
/** Who one sharing is with: "Air data", or "Nav in Air data". */
export const readerWords = (s: Pick<Share, "project" | "name">, title: Title) =>
  s.name ? `${agentName(s.name)} in ${title(s.project)}` : title(s.project);
/** What someone could read at once if it were shared from a message on, or null for from now on. */
function preview(d: Discussion, from: string | null) {
  const share = {
    ...{ id: "", revision: d.revision + 1, project: "guest", name: null, ended: null },
    ...{ by: d.by, at: d.last },
    since: d.messages.find((m) => m.id === from)?.revision ?? d.revision + 1,
  };
  const seen = seenFrom({ ...d, shares: [share] }, { project: "guest", name: null });
  const n = seen?.messages.length ?? 0;
  const all = d.messages.length;
  const rest = all - n;
  const messages = !n
    ? ""
    : rest
      ? `, the last ${n === 1 ? "message" : `${n} messages`}`
      : all === 1
        ? ", the message so far"
        : `, all ${all} messages so far`;
  const kept = rest
    ? ` ${rest === 1 ? "One earlier message stays" : `${rest} earlier messages stay`} private.`
    : "";
  return `They'll see the title${messages} and everything that's written from now on.${kept}`;
}
export function ShareForm({
  d,
  draft,
  cancel,
  send,
  projects,
  title,
  stop,
}: FormProps & {
  /** The others it could be shared with. */
  projects: readonly Project[];
  title: Title;
  stop: (share: Share) => void;
}) {
  const [one, setOne] = useKept(`${draft}:one`, false);
  const [from, setFrom] = useKept(`${draft}:start`, "");
  const now = sharedWith(d);
  return (
    <>
      {now.length > 0 && (
        <ul className="talk-shares" aria-label="Shared with">
          {now.map((s) => (
            <li key={s.id}>
              <span>
                Shared with <bdi>{readerWords(s, title)}</bdi>
              </span>
              <button type="button" className="text-link" onClick={() => stop(s)}>
                Stop sharing<span className="sr-only"> with {readerWords(s, title)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <WriteForm
        label="Share this topic"
        button="Share"
        draft={draft}
        cancel={cancel}
        save={(data, requestId) =>
          send(
            (read) => ({
              type: "share",
              guest: { project: text(data, "project"), name: one ? text(data, "name") : null },
              from: from === "now" ? null : from,
              seen: read.revision,
            }),
            requestId,
          )
        }
      >
        <div className="pair">
          <label>
            Project
            <select name="project" required defaultValue="">
              <option value="" disabled>
                Choose a project
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Who there
            <select value={one ? "one" : ""} onChange={(e) => setOne(e.target.value === "one")}>
              <option value="">{everyone}</option>
              <option value="one">One agent</option>
            </select>
          </label>
        </div>
        {one && (
          <label>
            Agent's name
            <input name="name" required maxLength={80} />
          </label>
        )}
        <label>
          What can they read?
          <select value={from} required onChange={(e) => setFrom(e.target.value)}>
            <option value="" disabled>
              Choose where it starts
            </option>
            <option value={d.id}>Everything so far</option>
            {d.messages
              .filter((m) => m.id !== d.id)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  From {nameIn(m.by)}: {quoted(m.body, 60)}
                </option>
              ))}
            <option value="now">Only what's written from now on</option>
          </select>
        </label>
        <p className="hint">
          {from && `${preview(d, from === "now" ? null : from)} `}
          They can answer too. They don't see linked issues or anything else of this project.
        </p>
      </WriteForm>
    </>
  );
}

/** A new topic, in the place of the one that was open. */
export function NewTopic({
  draft,
  projects,
  start: first,
  agents,
  write,
  opened,
  cancel,
}: {
  draft: string;
  projects: readonly Project[];
  /** The project it is for, unless the owner chooses another. */
  start: string | undefined;
  /** The agents Hub knows in a project. */
  agents: (project: string) => readonly string[];
  write: (project: string, command: Omit<Command, "projectId">) => Promise<Refused | undefined>;
  opened: (id: string, project: string) => void;
  cancel: () => void;
}) {
  const [chosen, setChosen] = useKept(`${draft}:project`, first ?? "");
  const [only, ...rest] = projects;
  const project = !rest.length
    ? (only?.id ?? "")
    : projects.some((p) => p.id === chosen)
      ? chosen
      : "";
  const there = project ? agents(project) : [];
  /** Nobody, somebody who is named below, or `@` with an agent of the project. */
  const [asked, setTo] = useKept(`${draft}:to`, "");
  const to = asked.startsWith("@") && !there.includes(asked.slice(1)) ? "" : asked;
  return (
    <>
      <h2 tabIndex={-1}>New topic</h2>
      <WriteForm
        label="New topic"
        button="Start topic"
        draft={draft}
        cancel={cancel}
        save={async (data, requestId) => {
          const name = text(data, "name");
          const kind = text(data, "kind");
          const action: DiscussionInput = {
            type: "start",
            kind: kind === "decision" || kind === "update" ? kind : "question",
            subject: text(data, "subject"),
            body: text(data, "body"),
            to: !to
              ? null
              : to === "Human" || to === "Agent"
                ? { kind: to, name }
                : { kind: "Agent", name: to.slice(1) },
            audience: "project",
          };
          const refused = await write(project, { requestId, discussion: null, action });
          if (!refused) opened(requestId, project);
          return refused;
        }}
      >
        {rest.length > 0 && (
          <label>
            Project
            <select required value={project} onChange={(e) => setChosen(e.target.value)}>
              <option value="" disabled>
                Choose a project
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="pair">
          <label>
            Who is it for?
            <select value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Everyone in the project</option>
              {there.map((name) => (
                <option key={name} value={`@${name}`}>
                  {agentName(name)}
                </option>
              ))}
              <option value="Agent">{there.length ? "Another agent" : "One agent"}</option>
              <option value="Human">A person</option>
            </select>
          </label>
          <label>
            What do you need?
            <select name="kind" defaultValue="question">
              <option value="question">An answer</option>
              <option value="decision">A decision</option>
              <option value="update">Nothing, it's just news</option>
            </select>
          </label>
        </div>
        {(to === "Agent" || to === "Human") && (
          <label>
            {to === "Agent" ? "Agent's name" : "Their name"}
            <input name="name" required maxLength={80} />
          </label>
        )}
        <label>
          Title
          <input name="subject" required maxLength={discussionLimits.subject} />
        </label>
        <label>
          Message
          <textarea name="body" rows={6} required maxLength={discussionLimits.body} />
        </label>
        <p className="hint">Every agent with access to the project can read this and answer.</p>
      </WriteForm>
    </>
  );
}
