import { useContext, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type DiscussionInput,
  type DiscussionRequest,
  discussionLimits,
} from "../../packages/contracts/discussions";
import type { Item } from "../../packages/contracts/work";
import { clip } from "../../packages/core";
import { type Discussion, type Share, seenFrom, sharedWith } from "../../packages/core/discussions";
import { standsOn } from "../../packages/core/issueTalk";
import { agentName, quoted } from "../../packages/core/requests";
import { issuesIn, nameIn } from "../../packages/core/topics";
import { type Refused, text, useKept, WriteForm } from "./DiscussionForm";
import { useHere } from "./Requirements";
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
export type Panel = "close" | "reopen" | "link" | "make" | "share" | "move";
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
  /** Told of a refusal when the owner has gone on from the form. */
  missed: (refused: Refused) => void;
};

type Option = { id: string; name: string };
/**
 * What the owner chose from a list whose rows can go, such as a project. It never becomes another
 * one: when it is gone it stays chosen, `gone` says so, and nothing may be sent for it.
 */
function useChoice(key: string, options: readonly Option[], first = "") {
  const [kept, keep] = useKept<Option | undefined>(key, undefined);
  const id = kept?.id ?? (options.some((one) => one.id === first) ? first : "");
  const gone = kept && !options.some((one) => one.id === kept.id) ? kept : undefined;
  return {
    id,
    gone,
    options: gone ? [...options, gone] : options,
    choose: (next: string) => keep(options.find((one) => one.id === next)),
    /** Holds what shows now, since what is typed is meant for it. */
    pin: () => {
      const now = options.find((one) => one.id === id);
      if (!kept && now) keep(now);
    },
  };
}
/** Such a list, with a line for a choice that is gone. */
function ChoiceField({
  label,
  placeholder,
  of: { id, options, choose },
  gone,
}: {
  label: string;
  placeholder?: string;
  of: ReturnType<typeof useChoice>;
  gone: string;
}) {
  const at = useId();
  return (
    <div className="talk-choice">
      <label>
        {label}
        <select
          // It can't be sent, and pressing the button leads here.
          ref={(select) => select?.setCustomValidity(gone)}
          required
          value={id}
          onChange={(e) => choose(e.target.value)}
          aria-describedby={gone ? at : undefined}
        >
          {placeholder && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((one) => (
            <option key={one.id} value={one.id}>
              {one.name}
            </option>
          ))}
        </select>
      </label>
      {gone && (
        <p role="alert" id={at}>
          {gone}
        </p>
      )}
    </div>
  );
}
const projectOptions = (projects: readonly Project[]) =>
  projects.map(({ id, title }) => ({ id, name: title }));
const goneProject = (gone: Option | undefined) =>
  gone ? `${gone.name} can't be chosen any more. Choose another project, so this can be sent.` : "";

/** What closes a topic is called by what it asked for. */
export const outcomeName = (d: Discussion) => (d.kind === "decision" ? "Decision" : "Answer");
export function CloseForm({ d, draft, cancel, send, missed }: FormProps) {
  const standing = d.resolution;
  const name = outcomeName(d);
  return (
    <WriteForm
      label={standing ? `Change the ${name.toLowerCase()}` : "Close this topic"}
      button={standing ? `Change the ${name.toLowerCase()}` : "Close topic"}
      {...{ draft, cancel, missed }}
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
  missed,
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
      {...{ draft, cancel, missed }}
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
  const there = projects.filter(
    (p) => p.id === home.id || sharedWith(d).some((s) => s.project === p.id),
  );
  const of = useChoice(`${draft}:from`, projectOptions(there), home.id);
  const gone = of.gone
    ? `${of.gone.name} doesn't take part in this topic any more. Choose another project.`
    : "";
  return {
    project: there.find((p) => p.id === of.id),
    /** Why nothing can be sent for the project that is chosen. */
    gone,
    choice: of.options.length > 1 && <ChoiceField label="Project" of={of} gone={gone} />,
    more: of.id === home.id ? {} : { from: of.id },
  };
}
type InProjects = { home: Project; projects: readonly Project[] };

export function LinkForm({
  d,
  draft,
  cancel,
  send,
  missed,
  home,
  projects,
}: FormProps & InProjects) {
  const { project, gone, choice, more } = useFrom(d, home, projects, draft);
  const { items, keys } = project ? issuesIn(project) : noIssues;
  const linked = (id: string) => d.items.some((one) => one.id === id);
  const others = [...items.values()].filter((i) => !linked(i.id));
  const of = useChoice(
    `${draft}:item:${project?.id}`,
    others.map((i) => ({ id: i.id, name: `${keys.get(i.id)} ${i.title}` })),
  );
  const [key = ""] = of.gone?.name.split(" ") ?? [];
  const mine = d.items.some((one) => one.id === of.id && one.by.kind === "Owner");
  const why = !of.gone || mine ? "" : `${key} is linked already. Choose another issue.`;
  return (
    <WriteForm
      label="Link an issue"
      button="Link"
      {...{ draft, cancel, missed }}
      save={async (_, requestId) =>
        gone || why || send({ type: "link", item: of.id }, requestId, { item: undefined, ...more })
      }
    >
      {choice}
      <ChoiceField
        label="Issue"
        placeholder={
          others.length
            ? "Choose an issue"
            : items.size
              ? "Every issue is linked already"
              : "This project has no issues yet."
        }
        of={of}
        gone={why}
      />
    </WriteForm>
  );
}
/**
 * Puts a topic on an issue (B150). `suggested` is the one it names or is linked to, which is chosen
 * from the start. An agent's own step isn't there, since what is written about that is on the issue
 * above it, nor is one that was merged into another.
 */
export function MoveForm({
  d,
  draft,
  cancel,
  send,
  missed,
  home,
  suggested,
}: FormProps & { home: Project; suggested: string | undefined }) {
  const { items, keys } = issuesIn(home);
  const now = d.about && standsOn(home, d.about)?.id;
  const others = [...items.values()].filter(
    ({ id }) => id !== now && standsOn(home, id)?.id === id,
  );
  const of = useChoice(
    `${draft}:item`,
    others.map((i) => ({ id: i.id, name: `${keys.get(i.id)} ${i.title}` })),
    suggested,
  );
  const why = of.gone
    ? `${of.gone.name.split(" ")[0]} can't be chosen any more. Choose another issue.`
    : "";
  return (
    <WriteForm
      label={`Move to ${now ? "another" : "an"} issue`}
      button="Move"
      {...{ draft, cancel, missed }}
      save={async (_, requestId) => why || send({ type: "move", item: of.id }, requestId)}
    >
      <ChoiceField
        label="Issue"
        placeholder={others.length ? "Choose an issue" : "This project has no other issues."}
        of={of}
        gone={why}
      />
      <p className="hint">
        Everyone's messages and their links stay as they are, and you can move it back.
      </p>
    </WriteForm>
  );
}
const noIssues: Pick<ReturnType<typeof issuesIn>, "items" | "keys"> = {
  items: new Map(),
  keys: new Map(),
};

export function MakeForm({
  d,
  draft,
  cancel,
  send,
  missed,
  home,
  projects,
}: FormProps & InProjects) {
  const prefs = useContext(Config);
  const { project, gone, choice, more } = useFrom(d, home, projects, draft);
  const [kind, setKind] = useKept(`${draft}:kind`, "Issue");
  /** The answer it began with, so that an agent who changes that changes nothing here. */
  const [standing] = useState(d.resolution);
  // Another project gets only what it may read, whatever was filled in for the topic's own (PH-14).
  const reads =
    project?.id === home.id ? d : project && seenFrom(d, { project: project.id, name: null });
  const answers = !standing || !!reads?.resolutions.some((r) => r.id === standing.id);
  /** What the owner wrote over it. Written over what a project can't read, it isn't taken there. */
  const [typed, setTyped] = useKept<Readonly<Record<string, string>>>(
    `${draft}:text`,
    nothingTyped,
  );
  const field = (name: string, whole: boolean, filled: string) => {
    const key = whole ? name : `${name}:${project?.id}`;
    return {
      value: typed[key] ?? (whole ? filled : ""),
      onChange: (e: { target: { value: string } }) => setTyped({ ...typed, [key]: e.target.value }),
    };
  };
  const title = field("title", !!reads, d.subject);
  const description = field(
    "description",
    answers,
    standing ? clip(`${standing.text}\n\nWhy: ${standing.rationale}`, 8000) : "",
  );
  return (
    <WriteForm
      label="Make an issue from this"
      button="Make issue"
      {...{ draft, cancel, missed }}
      save={async (data, requestId) => {
        if (gone || !project) return gone;
        const kind = prefs.kinds.find((k) => k.id === data.get("kind"));
        const item = {
          expectedRevision: project.revision,
          fields: {
            title: title.value,
            description: description.value,
            kind: (kind?.semantic ?? "Issue") as Item["kind"],
            kindId: kind && kind.id !== kind.semantic ? kind.id : undefined,
            ...(data.has("lane") ? { lane: text(data, "lane") } : {}),
          },
        };
        return send({ type: "followUp" }, requestId, { item, ...more });
      }}
    >
      {choice}
      <label>
        Title
        <input required maxLength={160} {...title} />
      </label>
      <div className="pair">
        <label>
          Type
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <Options rows={prefs.kinds.filter((k) => k.semantic !== "Subtask")} />
          </select>
        </label>
        {prefs.kinds.find((k) => k.id === kind)?.semantic === "Epic" && (
          <label>
            When
            <select name="lane" defaultValue="Next">
              <Options rows={prefs.lanes} />
            </select>
          </label>
        )}
      </div>
      <label>
        Description
        <textarea rows={3} maxLength={8000} {...description} />
      </label>
      {project && !(reads && answers) && (
        <p className="hint">
          What agents in <bdi>{project.title}</bdi> can't read of this topic isn't filled in.
        </p>
      )}
      <p className="hint">It's linked to this topic. Nobody is asked to start on it yet.</p>
    </WriteForm>
  );
}

const nothingTyped = {};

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
  missed,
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
  const of = useChoice(`${draft}:project`, projectOptions(projects));
  const gone = goneProject(of.gone);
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
        {...{ draft, cancel, missed }}
        save={async (data, requestId) =>
          gone ||
          send(
            (read) => ({
              type: "share",
              guest: { project: of.id, name: one ? text(data, "name") : null },
              from: from === "now" ? null : from,
              seen: read.revision,
            }),
            requestId,
          )
        }
      >
        <div className="pair">
          <ChoiceField label="Project" placeholder="Choose a project" of={of} gone={gone} />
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

type Made = { id: string; subject: string; project: string };
/** A new topic, in the place of the one that was open. */
export function NewTopic({
  draft,
  projects,
  start,
  agents,
  reaches,
  write,
  opened,
  started,
  cancel,
  missed,
}: {
  draft: string;
  projects: readonly Project[];
  /** The project it is for, until the owner chooses another or begins to write. */
  start: string | undefined;
  /** The agents Hub knows in a project. */
  agents: (project: string) => readonly string[];
  /** Whether an agent has access to a project now. */
  reaches: (agent: string, project: string) => boolean;
  write: (project: string, command: Omit<Command, "projectId">) => Promise<Refused | undefined>;
  opened: (topic: Made) => void;
  /** The same when the owner has gone on by then. */
  started: (topic: Made) => void;
  cancel: () => void;
  /** Told of a refusal when the owner has gone on, with the title they gave it. */
  missed: (refused: Refused, subject: string, project: string) => void;
}) {
  const [only, ...rest] = projects;
  const of = useChoice(
    `${draft}:project`,
    projectOptions(projects),
    rest.length ? start : only?.id,
  );
  const gone = goneProject(of.gone);
  const project = of.id;
  /** Nobody, somebody who is named below, or `@` with an agent of the project. */
  const [to, setTo] = useKept(`${draft}:to`, "");
  const known = project ? agents(project) : [];
  // Who was chosen stays, whoever has access by now.
  const chosen = to.startsWith("@") ? to.slice(1) : undefined;
  const there = chosen === undefined || known.includes(chosen) ? known : [...known, chosen];
  const apart = chosen !== undefined && project && !gone && !reaches(chosen, project);
  const subject = useRef("");
  const here = useHere();
  return (
    <>
      <h2 tabIndex={-1}>New topic</h2>
      <WriteForm
        label="New topic"
        button="Start topic"
        draft={draft}
        cancel={cancel}
        // It is meant for the project it was written for, whatever is chosen above later.
        typed={of.pin}
        missed={(refused) => missed(refused, subject.current, project)}
        save={async (data, requestId) => {
          if (gone) return gone;
          subject.current = text(data, "subject");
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
          if (refused) return refused;
          const made = { id: requestId, subject: subject.current, project };
          (here.current ? opened : started)(made);
          return undefined;
        }}
      >
        {of.options.length > 1 && (
          <ChoiceField label="Project" placeholder="Choose a project" of={of} gone={gone} />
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
        {apart && (
          <p className="hint" role="status">
            <bdi>{agentName(chosen)}</bdi> has no access to{" "}
            <bdi>{projects.find((p) => p.id === project)?.title}</bdi> now. You can still send this,
            and it'll be there to read once that agent has access.
          </p>
        )}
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
