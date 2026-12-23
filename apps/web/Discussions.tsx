import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import type { AccessState } from "../../packages/contracts/clients";
import {
  type DiscussionInput,
  type DiscussionKind,
  type DiscussionRequest,
  type DiscussionResult,
  discussionKinds,
  discussionLimits,
} from "../../packages/contracts/discussions";
import type { Item } from "../../packages/contracts/work";
import { clip } from "../../packages/core";
import {
  deliveries,
  type MessageDelivery,
  namesIn,
  notices,
  unread,
  type Watch,
} from "../../packages/core/discussionInbox";
import {
  type Discussion,
  findDiscussions,
  fold,
  linkedTo,
  type Message,
  messageLink,
  messageLinks,
  type Resolution,
  readDiscussion,
  seenFrom,
  sharedWith,
  whoFrom,
} from "../../packages/core/discussions";
import { itemKeys } from "../../packages/core/keys";
import { workspace } from "../../packages/core/work";
import { demo, discuss, load } from "./catalog";
import { copyText } from "./copy";
import { isKept, type Refused, refusals, text, useKept, WriteForm } from "./DiscussionForm";
import { ShareForm, Sharing } from "./DiscussionSharing";
import { Fold } from "./Fold";
import { KeyText } from "./KeyText";
import { Config, Mark, Options } from "./Settings";
import type { Navigation } from "./Shell";

/* Discussions in a project (PH-12, ADR 0052). Agents' text is shown as it was written, never run. */

const kindWords: Record<DiscussionKind, string> = {
  update: "Update",
  question: "Question",
  decision: "Decision",
};
const audience = "Who can read it: you, and any agent with access to this project.";
/** Who reads what is written next, by the projects' titles (PH-14). */
function audienceWords(d: Discussion, home: string, title: Title) {
  const with_ = sharedWith(d);
  if (!with_.length) return audience;
  const who = with_.map((s) => (s.name ? `${s.name} in ${title(s.project)}` : title(s.project)));
  const other = d.guest ? ` You are writing from ${title(d.guest.project)}.` : "";
  return `Who can read it: you, any agent with access to ${title(home)}, and those of ${who.join(", ")}.${other}`;
}
const when = (at: string) => new Date(at).toLocaleString();
function stateWords(d: Discussion) {
  if (d.state === "none") return "For information";
  if (d.state === "resolved") return "Resolved";
  return d.answered ? "Answered, not resolved" : "Open";
}
const outcomeName = (d: Discussion) => (d.kind === "decision" ? "Decision" : "Answer");
function addressee(to: Discussion["to"]) {
  if (!to) return "";
  if (to.kind === "Owner") return " · to you";
  return ` · to ${to.name}${to.kind === "Agent" ? " (agent)" : ""}`;
}

type Title = (project: string) => string;
type Command = Extract<DiscussionRequest, { type: "write" }>["command"];
type Kept = Extract<DiscussionResult, { ok: true }>["kept"];
type Tell =
  | { type: "seen"; discussion: string; revision: number }
  | { type: "watch"; discussion: string; how: Watch["how"] | null };
const owner = { kind: "Owner" } as const;
/** How far a message got. Given out does not mean that anyone is there (PH-15). */
function deliveryWords({ to, state, at }: MessageDelivery, title: Title) {
  if (to.kind === "Owner") return "";
  const who = `${to.name}${to.project ? ` in ${title(to.project)}` : ""}`;
  if (state === "acknowledged") return `Acknowledged by ${who}`;
  if (state === "delivered") return `Given to ${who}${at ? `, ${when(at)}` : ""}`;
  return state === "queued" ? `Waits in Hub for ${who}` : `${who} has no open access`;
}
type Write = (command: Omit<Command, "projectId">) => Promise<Refused | undefined>;
/**
 * What a project's page shows of a reply: its own discussions whole, and of those
 * shared with it only what its agents can be given (PH-14). `homes` are theirs.
 */
function shownOf(result: Extract<DiscussionResult, { ok: true }>, project: string) {
  const { discussions, shared = [] } = result;
  const from = (entries: (typeof discussions)[number], project: string | null) =>
    seenFrom(readDiscussion(entries), { project, name: null }) ?? [];
  return {
    all: [
      ...discussions.flatMap((entries) => from(entries, null)),
      ...shared.flatMap(({ entries }) => from(entries, project)),
    ],
    homes: new Map(shared.map(({ projectId, entries }) => [entries[0]?.id, projectId])),
  };
}
type Shown = ReturnType<typeof shownOf>;
/** A project's discussions: undefined while they are read, null when they can't be. */
function useDiscussions(project: Project, update?: (p: Project) => void, changes = 0) {
  const { id, revision } = project;
  const [shownNow, setAll] = useState<Shown | null>();
  const [kept, setKept] = useState<Kept>();
  /** The last read failed, so what is shown may be old. */
  const [old, setOld] = useState(false);
  /** Numbers what is asked for, so a slow read never puts back what is older than what is shown. */
  const turn = useRef({ asked: 0, shown: 0 });
  /** Shows a reply, unless that of something asked later is there already. */
  const show = useCallback(
    (result: Extract<DiscussionResult, { ok: true }>, asked: number) => {
      if (asked < turn.current.shown) return;
      turn.current.shown = asked;
      setAll(shownOf(result, id));
      setKept(result.kept);
      setOld(false);
    },
    [id],
  );
  const read = useCallback(async () => {
    const asked = ++turn.current.asked;
    const result = await discuss({ type: "read", projectId: id });
    if (result.ok) show(result, asked);
    else if (asked > turn.current.shown) {
      // What was read stays, with the forms in it.
      setAll((was) => was ?? null);
      setOld(true);
    }
  }, [id, show]);
  /** Says that the owner has one open, or follows or mutes it. Nothing is lost if it fails. */
  const tell = useCallback(
    async (what: Tell) => {
      const asked = ++turn.current.asked;
      const result = await discuss({ projectId: id, ...what });
      if (!result.ok) throw Error(result.reason);
      show(result, asked);
    },
    [id, show],
  );
  // Read again when the project changed or an agent has written (PH-13). What is
  // being typed stays: the forms keep their own text.
  useEffect(() => void read(), [read, revision, changes]);
  /** Writes, and says why when it was refused. */
  const write: Write = async (command) => {
    const asked = ++turn.current.asked;
    const result = await discuss({ type: "write", command: { projectId: id, ...command } });
    if (result.ok) {
      show(result, asked);
      if (result.project) update?.(result.project);
      return;
    }
    if (result.reason !== "invalid" && result.reason !== "storage") {
      await read();
      const latest =
        result.reason === "conflict" && (await load().catch(() => [])).find((p) => p.id === id);
      if (latest) update?.(latest);
    }
    const { reason, why = refusals[reason] ?? refusals.storage } = result;
    return { reason, why };
  };
  const all = shownNow === null ? null : shownNow?.all;
  return { all, homes: shownNow?.homes, kept, old, read, write, tell };
}

function NewDiscussion({
  draft,
  write,
  opened,
  cancel,
}: {
  draft: string;
  write: Write;
  opened: (id: string) => void;
  cancel: () => void;
}) {
  const [to, setTo] = useKept(`${draft}:to`, "");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <WriteForm
      label="New discussion"
      button="Start discussion"
      draft={draft}
      cancel={cancel}
      save={async (data, requestId) => {
        const name = text(data, "name");
        const action: DiscussionInput = {
          type: "start",
          kind: discussionKinds.find((k) => k === data.get("kind")) ?? "question",
          subject: text(data, "subject"),
          body: text(data, "body"),
          to: to === "Human" || to === "Agent" ? { kind: to, name } : null,
          audience: "project",
        };
        const refused = await write({ requestId, discussion: null, action });
        if (!refused) opened(requestId);
        return refused;
      }}
    >
      <h2 ref={heading} tabIndex={-1}>
        New discussion
      </h2>
      <div className="pair">
        <label>
          Type
          <select name="kind" defaultValue="question">
            <option value="question">Question</option>
            <option value="decision">Decision to make</option>
            <option value="update">Update, no answer needed</option>
          </select>
        </label>
        <label>
          Addressed to
          <select value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">Nobody in particular</option>
            <option value="Human">A person</option>
            <option value="Agent">An agent</option>
          </select>
        </label>
      </div>
      {to && (
        <label>
          {to === "Agent" ? "Agent's name" : "Person's name"}
          <input name="name" required maxLength={80} />
        </label>
      )}
      <label>
        Subject
        <input name="subject" required maxLength={discussionLimits.subject} />
      </label>
      <label>
        Message
        <textarea name="body" rows={6} required maxLength={discussionLimits.body} />
      </label>
      <p className="discussion-audience">{audience}</p>
    </WriteForm>
  );
}

type Open = (discussion: string, message?: string) => void;
type Who = (v: Discussion["by"]) => string;
/**
 * A message as written. A link to another message in this project opens it, and so does the key of
 * an issue (B127). Nothing else is live.
 */
function Body({ text, all, open }: { text: string; all: Discussion[]; open: Open }) {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const link of messageLinks(text)) {
    const d = all.find((x) => x.id === link.discussion);
    const m = d?.messages.find((x) => x.id === link.message);
    if (!d || !m) continue;
    parts.push(
      <KeyText key={`before:${link.at}`} text={text.slice(from, link.at)} />,
      <button key={link.at} type="button" className="text-link" onClick={() => open(d.id, m.id)}>
        #{m.number} in {d.subject}
      </button>,
    );
    from = link.at + link.text.length;
  }
  return (
    <p className="discussion-text">
      {parts}
      <KeyText text={text.slice(from)} />
    </p>
  );
}

function Outcome({
  d,
  outcome,
  all,
  open,
  who,
  children,
}: {
  d: Discussion;
  outcome: Resolution;
  all: Discussion[];
  open: Open;
  who: Who;
  children?: ReactNode;
}) {
  const adopted = d.messages.find((m) => m.id === outcome.answer);
  const { ended } = outcome;
  return (
    <article className="discussion-outcome" data-ended={ended ? true : undefined}>
      <small>
        {outcomeName(d)} by {who(outcome.by)} · {when(outcome.at)}
        {adopted && ` · adopts #${adopted.number}`}
      </small>
      <Body text={outcome.text} all={all} open={open} />
      <h4>Why</h4>
      <Body text={outcome.rationale} all={all} open={open} />
      {ended && (
        <>
          <small>
            {ended.how === "reopened" ? "Reopened" : "Replaced"} by {who(ended.by)} ·{" "}
            {when(ended.at)}
          </small>
          {ended.reason && <Body text={ended.reason} all={all} open={open} />}
        </>
      )}
      {children}
    </article>
  );
}

type Panel = "resolve" | "reopen" | "link" | "followUp" | "share";
/**
 * What the owner had read when they opened a form, or was shown beside a refusal.
 * The page reads on by itself, so a form that went by what is there when it is sent
 * would settle over a message the owner has not seen (ADR 0052).
 */
export type HasRead = {
  revision: number;
  outcome: string | null;
  /** Who could read what is written, by project and name (PH-14). */
  readers: string[];
};
const readNow = (d: Discussion): HasRead => ({
  revision: d.revision,
  outcome: d.resolution?.id ?? null,
  readers: sharedWith(d).map((s) => `${s.project}/${fold(s.name ?? "")}`),
});
/** What others have written since, that is there to be read. */
function since(d: Discussion, revision: number) {
  const theirs = (x: { revision: number; by: Discussion["by"] }) =>
    x.revision > revision && x.by.kind !== "Owner";
  return {
    messages: d.messages.filter(theirs),
    outcome: d.resolutions.some((r) => theirs(r) || (r.ended && theirs(r.ended))),
  };
}
/** What a write goes by: all of it when nothing new is there to read, else what was read. */
function goesBy(d: Discussion, read: HasRead): HasRead {
  const { messages, outcome } = since(d, read.revision);
  return messages.length || outcome ? read : readNow(d);
}
const wider: Refused = {
  reason: "audience",
  why: "This was shared with others while you wrote, and they will read it. See who can read it below, then send it.",
};
const watchWords = {
  follow: "Following: every new message counts as news for you.",
  mute: "Muted: only what is put to you or names you still counts.",
  usual: "Back to the usual: replies to you and outcomes count.",
};
type ThreadReader = {
  given: ReadonlySet<string>;
  watch: Watch["how"] | null;
  delivery: (m: Message) => MessageDelivery[];
  tell: (what: Tell) => Promise<void>;
};
function Thread({
  d,
  all,
  home,
  projects,
  openHome,
  project,
  target,
  picked,
  write,
  reader,
  open,
  openItem,
}: {
  d: Discussion;
  all: Discussion[];
  /** Its own project, which is another one when it is shared with this one. */
  home: string;
  projects: readonly Project[];
  openHome: () => void;
  project: Project;
  /** A message to show first. */
  target?: string;
  /** Counts the choices made in the list. */
  picked: number;
  write: Write;
  /** What is kept for the owner about it. The browser demo keeps nothing (PH-15). */
  reader?: ThreadReader;
  open: Open;
  openItem: (id: string) => void;
}) {
  const prefs = useContext(Config);
  const [opened, setOpened] = useKept<{ panel: Panel; at: number; read: HasRead } | undefined>(
    `${d.id}:panel`,
    undefined,
  );
  // One that was left without a word in it is closed when the owner comes back.
  const [returned] = useState(() => !!opened && isKept(`${d.id}:${opened.panel}`));
  const [touched, setTouched] = useState(false);
  const form = returned || touched ? opened : undefined;
  const panel = form?.panel;
  const setPanel = (next: Panel | undefined) => {
    setTouched(true);
    setOpened(next && { panel: next, at: d.revision, read: readNow(d) });
  };
  /** What was new when it came on screen. It stays marked while this is open. */
  const fresh = useRef(new Set<string>());
  const unseen = reader
    ? [...d.messages, ...d.resolutions].filter(
        (m) => m.by.kind !== "Owner" && !reader.given.has(m.id),
      )
    : [];
  for (const m of unseen) fresh.current.add(m.id);
  const pending = unseen.length > 0;
  const tell = reader?.tell;
  // The owner has seen it once it is on a screen they are at.
  useEffect(() => {
    if (!pending || !tell) return;
    const seen = () => {
      if (document.visibilityState === "visible" && document.hasFocus())
        tell({ type: "seen", discussion: d.id, revision: d.revision }).catch(() => {});
    };
    seen();
    window.addEventListener("focus", seen);
    return () => window.removeEventListener("focus", seen);
  }, [pending, tell, d.id, d.revision]);
  /** The message a reply answers. Null is the opening one. */
  const [toId, setToId] = useKept<string | null>(`${d.id}:reply:to`, null);
  const to = d.messages.find((m) => m.id === toId) ?? null;
  const setTo = (m: Message | null) => setToId(m?.id ?? null);
  /** Who could read the reply when it was begun. */
  const [begun, setBegun] = useKept<HasRead | undefined>(`${d.id}:reply:read`, undefined);
  /** What each request was first sent with, so sending it again is the same write. */
  const sent = useRef<{ requestId: string; read: HasRead } | null>(null);
  /** Rises when a refusal showed the owner what is new. */
  const [caughtUp, setCaughtUp] = useState(0);
  useEffect(() => {
    if (!caughtUp) return;
    if (form) setOpened({ ...form, read: readNow(d) });
    if (begun) setBegun(readNow(d));
  }, [caughtUp]);
  const busy = useRef(false);
  const [said, setSaid] = useState<{ text: string; alert?: boolean }>({ text: "" });
  const root = useRef<HTMLElement>(null);
  const base = useId();
  const { items } = workspace(project);
  const keys = itemKeys(project);
  const asks = d.kind !== "update";
  const title: Title = (id) => projects.find((p) => p.id === id)?.title ?? "another project";
  const who: Who = (v) => whoHere(v, d, home, title);
  // Said with each write, so what was meant for one project is not read in another.
  const known = sharedWith(d).length ? { audience: "shared" as const } : {};
  const standing = d.resolution;
  const earlier = d.resolutions.filter((r) => r.ended).reverse();
  const at = (message: string) => `${base}-${message}`;
  const show = (message: string) => document.getElementById(at(message))?.focus();
  // The message named, else the subject. Choosing the same one again returns to it.
  useEffect(() => {
    root.current?.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
  }, [target, picked]);
  /** Sends what a form says, going by what the owner had read. */
  const submit = async (
    make: (read: HasRead) => DiscussionInput,
    had: HasRead,
    requestId: string,
    item?: Command["item"],
  ) => {
    const again = sent.current?.requestId === requestId ? sent.current : null;
    const now = again ?? { requestId, read: goesBy(d, had) };
    const action = make(now.read);
    const said = action.type === "reply" || action.type === "reopen";
    if (said && readNow(d).readers.some((who) => !had.readers.includes(who))) {
      setCaughtUp((n) => n + 1);
      return wider;
    }
    sent.current = now;
    const refused = await write({ requestId, discussion: d.id, action, ...(item ? { item } : {}) });
    // Without an answer it may have been saved, so it stays as it was sent.
    if (refused?.reason === "storage") return refused;
    sent.current = null;
    if (refused) setCaughtUp((n) => n + 1);
    return refused;
  };
  /** The same from a panel, which closes once it is saved. */
  const send = async (
    make: DiscussionInput | ((read: HasRead) => DiscussionInput),
    requestId: string,
    item?: Command["item"],
  ) => {
    const refused = await submit(
      typeof make === "function" ? make : () => make,
      form?.read ?? readNow(d),
      requestId,
      item,
    );
    if (!refused) {
      setPanel(undefined);
      document.getElementById(`${base}-subject`)?.focus();
    }
    return refused;
  };
  /** One click that writes, beside whatever form is open. */
  const act = async (action: DiscussionInput, done: string) => {
    if (busy.current) return;
    busy.current = true;
    const refused = await write({ requestId: crypto.randomUUID(), discussion: d.id, action });
    busy.current = false;
    setSaid(refused ? { text: refused.why, alert: true } : { text: done });
  };
  const toggle = (next: Panel, label: string) => (
    <button
      type="button"
      className="soft"
      id={`${base}-${next}`}
      aria-expanded={panel === next}
      onClick={() => setPanel(panel === next ? undefined : next)}
    >
      {label}
    </button>
  );
  const others = [...items.values()].filter((i) => !d.items.some((x) => x.id === i.id));
  const cancel = () => {
    if (panel) document.getElementById(`${base}-${panel}`)?.focus();
    setPanel(undefined);
  };
  const fresher = form && since(d, form.at);
  const [first] = fresher?.messages ?? [];
  return (
    <section className="discussion-thread" aria-labelledby={`${base}-subject`} ref={root}>
      <small>
        {kindWords[d.kind]} · {stateWords(d)}
        {addressee(d.to)}
      </small>
      <h2
        id={`${base}-subject`}
        tabIndex={-1}
        data-initial-focus={target && d.messages.some((m) => m.id === target) ? undefined : true}
      >
        {d.subject}
      </h2>
      {standing && <Outcome d={d} outcome={standing} all={all} open={open} who={who} />}
      {earlier.length > 0 && (
        <details>
          <summary>Earlier outcomes ({earlier.length})</summary>
          {earlier.map((r) => (
            <Outcome key={r.id} d={d} outcome={r} all={all} open={open} who={who} />
          ))}
        </details>
      )}
      <div className="actions">
        {asks &&
          toggle(
            "resolve",
            standing
              ? "Replace it"
              : d.kind === "decision"
                ? "Record the decision"
                : "Resolve with an answer",
          )}
        {standing && toggle("reopen", "Reopen")}
        {others.length > 0 && toggle("link", "Link an item")}
        {toggle("followUp", "Create a follow-up")}
        {!d.guest && projects.length > 1 && toggle("share", "Share")}
        {reader && (
          <label className="discussion-watch">
            For you
            <select
              value={reader.watch ?? ""}
              onChange={(e) => {
                const how = (e.target.value || null) as Watch["how"] | null;
                reader.tell({ type: "watch", discussion: d.id, how }).then(
                  () => setSaid({ text: how ? watchWords[how] : watchWords.usual }),
                  () => setSaid({ text: "Could not save that. Try again.", alert: true }),
                );
              }}
            >
              <option value="">Replies to you</option>
              <option value="follow">Every new message</option>
              <option value="mute">Only what names you</option>
            </select>
          </label>
        )}
      </div>
      {fresher && (first || fresher.outcome) && (
        <p role="status" className="discussion-since">
          Written since you opened this:{" "}
          {first ? (
            <button type="button" className="text-link" onClick={() => show(first.id)}>
              #{first.number} by {who(first.by)}
            </button>
          ) : (
            "the outcome changed"
          )}
          {fresher.messages.length > 1 && ` and ${fresher.messages.length - 1} more`}
          {first && fresher.outcome && ", and the outcome changed"}.
        </p>
      )}
      {panel === "share" && (
        <ShareForm
          draft={`${d.id}:share`}
          d={d}
          projects={projects.filter((p) => p.id !== project.id)}
          cancel={cancel}
          save={send}
        />
      )}
      {panel === "resolve" && (
        <WriteForm
          key="resolve"
          draft={`${d.id}:resolve`}
          label={standing ? "Replace the outcome" : "Resolve"}
          button={standing ? "Replace" : "Resolve"}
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
            {outcomeName(d)}
            <textarea name="text" rows={4} required maxLength={discussionLimits.outcome} />
          </label>
          <label>
            Why
            <textarea name="rationale" rows={3} required maxLength={discussionLimits.outcome} />
          </label>
          {d.messages.length > 1 && (
            <label>
              Based on a reply (optional)
              <select
                name="answer"
                defaultValue={d.messages.filter((m) => m.answer).at(-1)?.id ?? ""}
              >
                <option value="">None</option>
                {d.messages
                  .filter((m) => m.id !== d.id)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      #{m.number} · {who(m.by)} · {clip(m.body.replace(/\s+/g, " "), 60)}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <p className="discussion-audience">
            {standing && "The outcome it replaces stays on record. "}
            This records an outcome. It approves no request and moves no work.
          </p>
        </WriteForm>
      )}
      {panel === "reopen" && (standing || form?.read.outcome) && (
        <WriteForm
          key="reopen"
          draft={`${d.id}:reopen`}
          label="Reopen"
          button="Reopen"
          cancel={cancel}
          save={(data, requestId) =>
            send(
              (read) => ({
                type: "reopen",
                resolution: read.outcome ?? "",
                reason: text(data, "reason"),
                ...known,
              }),
              requestId,
            )
          }
        >
          <label>
            Reason
            <textarea name="reason" rows={3} required maxLength={discussionLimits.outcome} />
          </label>
          <p className="discussion-audience">
            The outcome above stays on record, with this reason.
          </p>
        </WriteForm>
      )}
      {panel === "link" && (
        <WriteForm
          key="link"
          draft={`${d.id}:link`}
          label="Link an item"
          button="Link"
          cancel={cancel}
          save={(data, requestId) => send({ type: "link", item: text(data, "item") }, requestId)}
        >
          <label>
            Item
            <select name="item" required defaultValue="">
              <option value="" disabled>
                Choose an item
              </option>
              {others.map((i) => (
                <option key={i.id} value={i.id}>
                  {keys.get(i.id)} · {i.title}
                </option>
              ))}
            </select>
          </label>
          <p className="discussion-audience">Linking changes nothing about the item.</p>
        </WriteForm>
      )}
      {panel === "followUp" && (
        <WriteForm
          key="followUp"
          draft={`${d.id}:followUp`}
          label="Create a follow-up"
          button="Create item"
          cancel={cancel}
          save={(data, requestId) => {
            const kind = prefs.kinds.find((k) => k.id === data.get("kind"));
            return send({ type: "followUp" }, requestId, {
              expectedRevision: project.revision,
              fields: {
                title: text(data, "title"),
                description: text(data, "description"),
                kind: (kind?.semantic ?? "Issue") as Item["kind"],
                kindId: kind && kind.id !== kind.semantic ? kind.id : undefined,
                lane: text(data, "lane"),
              },
            });
          }}
        >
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
              Roadmap lane
              <select name="lane" defaultValue="Next">
                <Options rows={prefs.lanes} />
              </select>
            </label>
          </div>
          <label>
            Description
            <textarea
              name="description"
              rows={5}
              maxLength={8000}
              defaultValue={
                standing ? clip(`${standing.text}\n\nWhy: ${standing.rationale}`, 8000) : ""
              }
            />
          </label>
          <p className="discussion-audience">
            Creates one item, linked to this discussion. Nobody is assigned and nothing starts.
          </p>
        </WriteForm>
      )}
      {d.items.length > 0 && (
        <section aria-label="Linked work">
          <h3>Linked work</h3>
          <ul className="discussion-items">
            {d.items.map((link) => {
              const item = items.get(link.id);
              return (
                <li key={link.id}>
                  <button
                    type="button"
                    className="text-link"
                    data-nav={`discussion-item:${link.id}`}
                    onClick={() => openItem(link.id)}
                  >
                    {item
                      ? `${keys.get(link.id)} · ${item.title}`
                      : "An item this window has not read yet"}
                  </button>
                  <small>
                    {item && <Mark rows={prefs.stages} id={item.stageId ?? item.stage} />} ·{" "}
                    {link.created ? "follow-up created" : "linked"} by {who(link.by)}
                  </small>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <Sharing
        d={d}
        home={home}
        title={title}
        openHome={openHome}
        stop={(share) =>
          act({ type: "unshare", share: share.id }, `No longer shared with ${title(share.project)}`)
        }
      />
      <h3>{d.messages.length === 1 ? "1 message" : `${d.messages.length} messages`}</h3>
      <span role={said.alert ? "alert" : "status"} className="discussion-said">
        {said.text}
      </span>
      <ol className="discussion-messages">
        {d.messages.map((m) => {
          const answered = d.messages.find((x) => x.id === m.to);
          const seen = m.acknowledged;
          // The owner writes here, so these are the owner's own to skip.
          const mine = [m.by, ...seen].some((v) => v.kind === "Owner");
          const far = (reader?.delivery(m) ?? [])
            // Once it is settled, who it did not reach no longer matters.
            .filter(({ state }) => !standing || state === "acknowledged" || state === "delivered")
            .map((to) => deliveryWords(to, title))
            .filter(Boolean);
          return (
            <li key={m.id}>
              <article
                id={at(m.id)}
                tabIndex={-1}
                aria-label={`Message ${m.number}`}
                data-initial-focus={m.id === target ? true : undefined}
                data-target={m.id === target ? true : undefined}
              >
                <small>
                  <b>#{m.number}</b> · {who(m.by)} · <time dateTime={m.at}>{when(m.at)}</time>
                  {answered && (
                    <>
                      {" · "}
                      <button type="button" className="text-link" onClick={() => show(answered.id)}>
                        replying to #{answered.number}, {who(answered.by)}
                      </button>
                    </>
                  )}
                </small>
                {m.answer && <span className="discussion-answer">Answer</span>}
                {fresh.current.has(m.id) && <span className="discussion-new">New</span>}
                <Body text={m.body} all={all} open={open} />
                {seen.length > 0 && <small>Seen by {seen.map(who).join(", ")}</small>}
                {far.length > 0 && <small className="discussion-far">{far.join(" · ")}</small>}
                <div className="actions">
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => {
                      setTo(m.number === 1 ? null : m);
                      document.getElementById(`${base}-reply`)?.focus();
                    }}
                  >
                    Reply
                  </button>
                  {!mine && (
                    <button
                      type="button"
                      className="text-link"
                      onClick={() =>
                        void act(
                          { type: "acknowledge", message: m.id },
                          `Marked #${m.number} as seen`,
                        )
                      }
                    >
                      Mark as seen
                    </button>
                  )}
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => {
                      const link = messageLink(d.id, m.id);
                      setSaid({
                        text: copyText(link)
                          ? `Copied the link to #${m.number}`
                          : `Couldn't copy. The link is ${link}`,
                      });
                    }}
                  >
                    Copy link
                  </button>
                </div>
              </article>
            </li>
          );
        })}
      </ol>
      <WriteForm
        label="Reply"
        button="Post reply"
        draft={`${d.id}:reply`}
        typed={() => {
          if (!begun) setBegun(readNow(d));
        }}
        save={async (data, requestId) => {
          const refused = await submit(
            () => ({
              type: "reply",
              body: text(data, "body"),
              to: to?.id ?? null,
              ...(data.get("answer") ? { answer: true } : {}),
              ...known,
            }),
            begun ?? readNow(d),
            requestId,
          );
          if (!refused) {
            setTo(null);
            setBegun(undefined);
          }
          return refused;
        }}
      >
        <label>
          {to ? `Reply to #${to.number}, ${who(to.by)}` : "Reply"}
          <textarea
            id={`${base}-reply`}
            name="body"
            rows={4}
            required
            maxLength={discussionLimits.body}
          />
        </label>
        {to && (
          <button type="button" className="text-link" onClick={() => setTo(null)}>
            Reply to the whole discussion instead
          </button>
        )}
        {asks && (
          <label className="discussion-check">
            <input type="checkbox" name="answer" />
            This answers it
          </label>
        )}
        <p className="discussion-audience">{audienceWords(d, home, title)}</p>
      </WriteForm>
    </section>
  );
}
/** Who wrote something, with the project when it is not the one on the page. */
function whoHere(v: Discussion["by"], d: Discussion, home: string, title: Title) {
  const project = v.kind === "Agent" ? (v.project ?? home) : undefined;
  const here = d.guest?.project ?? home;
  return whoFrom(
    v.kind === "Agent" ? { ...v, project: project === here ? undefined : project } : v,
    title,
  );
}

export function DiscussionsPage({
  project,
  projects,
  discussion,
  message,
  nav,
  openItem,
  update,
  access,
}: {
  project: Project;
  /** All of them, to share with and to name those that take part. */
  projects: readonly Project[];
  /** The one that is open. */
  discussion?: string;
  message?: string;
  nav: Navigation;
  openItem: (item: string) => void;
  update: (p: Project) => void;
  /** Open grants, and a count that rises with each write by an agent. */
  access?: AccessState;
}) {
  const shown = useDiscussions(project, update, access?.changes);
  const { all, homes, kept, old, read, write, tell } = shown;
  const titles = useMemo(() => new Map(projects.map((p) => [p.id, p.title])), [projects]);
  const title: Title = (id) => titles.get(id) ?? "another project";
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<"" | "open" | "resolved" | "mine">("");
  const [kind, setKind] = useState<"" | DiscussionKind>("");
  const [creating, setCreating] = useState(false);
  const [picked, setPicked] = useState(0);
  const page = { kind: "project", id: project.id, view: "discussions" } as const;
  // The first one is a step from the list, which Back returns to. The next replaces it.
  const pick: Open = (id, message) => {
    setCreating(false);
    setPicked((n) => n + 1);
    const next = { ...page, discussion: id, ...(message ? { message } : {}) };
    if (discussion) nav.replace(next);
    else nav.go(next);
  };
  const homeOf = (id: string) => homes?.get(id) ?? project.id;
  const current = all?.find((d) => d.id === discussion);
  // Worked out again only when something was written, not with each key typed in the search.
  const names = useMemo(
    () => namesIn(all ?? [], workspace(project).items.values()),
    [all, project],
  );
  const mine = useMemo(() => {
    const out = new Map<string, "waiting" | "info">();
    for (const n of kept ? notices(all ?? [], owner, names, kept) : [])
      if (out.get(n.discussion.id) !== "waiting") out.set(n.discussion.id, n.state);
    return out;
  }, [all, names, kept]);
  const grants = access?.grants;
  const delivered = useMemo(() => {
    if (!kept || !current) return undefined;
    const beside = { ...kept, dealt: kept.dealt.filter((k) => k.id === current.id) };
    const reach = (name: string, projectId: string) =>
      !!grants?.some(
        (g) =>
          fold(g.name) === fold(name) &&
          (!g.scope || (g.scope.projectId === projectId && g.scope.expires > Date.now())),
      );
    const home = homes?.get(current.id) ?? project.id;
    return new Map(
      current.messages.map((m) => [
        m.id,
        deliveries(current, m, names, beside, (name, id) => reach(name, id ?? home)),
      ]),
    );
  }, [current, kept, names, grants, homes, project.id]);
  if (all === undefined)
    return (
      <section className="work">
        <p role="status">Reading discussions…</p>
      </section>
    );
  if (all === null)
    return (
      <section className="work">
        <p role="alert">
          Could not read this project's discussions.{" "}
          <button type="button" className="text-link" onClick={() => void read()}>
            Try again
          </button>
        </p>
      </section>
    );
  const given = new Set(kept?.receipts.filter((r) => r.reader === "owner").map((r) => r.entry));
  const news = (d: Discussion) => (kept ? unread(d, owner, given) : 0);
  const found = findDiscussions(all, {
    text: query,
    ...(show && show !== "mine" ? { show } : {}),
    ...(kind ? { kind } : {}),
  }).filter(({ discussion: d }) => show !== "mine" || mine.has(d.id));
  return (
    <section className="work discussions">
      {old && (
        <p role="alert">
          Could not read the latest. What you see may be old.{" "}
          <button type="button" className="text-link" onClick={() => void read()}>
            Try again
          </button>
        </p>
      )}
      <div className="row">
        <div className="discussion-filters">
          <label>
            Search discussions
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Words, a name or a message link"
            />
          </label>
          <label>
            Show
            <select value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
              <option value="">All</option>
              <option value="open">Open</option>
              <option value="resolved">Resolved</option>
              {kept && <option value="mine">For you</option>}
            </select>
          </label>
          <label>
            Type
            <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="">All types</option>
              {discussionKinds.map((k) => (
                <option key={k} value={k}>
                  {kindWords[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button type="button" className="primary" onClick={() => setCreating(true)}>
          New discussion
        </button>
      </div>
      <div className="discussion-layout" data-open={creating || discussion ? true : undefined}>
        <div>
          {found.length > 0 ? (
            <ul className="doc-list" aria-label="Discussions">
              {found.map(({ discussion: d, message }) => {
                const hit = d.messages.find((m) => m.id === message);
                return (
                  <li key={d.id}>
                    <button
                      type="button"
                      className="doc-row"
                      data-nav={`discussion:${d.id}`}
                      aria-current={!creating && d.id === discussion ? "true" : undefined}
                      onClick={() => pick(d.id, message ?? undefined)}
                    >
                      <b>{d.subject}</b>
                      <small>
                        {kindWords[d.kind]} · {stateWords(d)} · {d.messages.length}{" "}
                        {d.messages.length === 1 ? "message" : "messages"} · {when(d.last)}
                      </small>
                      {sharedWith(d).length > 0 && (
                        <small>
                          {d.guest
                            ? `Shared by ${title(homeOf(d.id))}`
                            : `Shared with ${[...new Set(sharedWith(d).map((s) => title(s.project)))].join(", ")}`}
                        </small>
                      )}
                      {(mine.has(d.id) || news(d) > 0) && (
                        <small className="discussion-mine">
                          {mine.get(d.id) === "waiting" && <b data-tone="wait">Waits on you</b>}
                          {mine.get(d.id) === "info" && <b>News for you</b>}
                          {news(d) > 0 && <span>{news(d)} new</span>}
                        </small>
                      )}
                      {hit && (
                        <small>
                          #{hit.number} {whoHere(hit.by, d, homeOf(d.id), title)}:{" "}
                          {clip(hit.body.replace(/\s+/g, " "), 120)}
                        </small>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="blank">
              {all.length
                ? "No discussions match."
                : "No discussions yet. Ask a question, record a decision or post an update. It needs no item."}
            </p>
          )}
        </div>
        {creating ? (
          <NewDiscussion
            draft={`${project.id}:new-discussion`}
            write={write}
            opened={(id) => pick(id)}
            cancel={() => setCreating(false)}
          />
        ) : current ? (
          <Thread
            key={current.id}
            d={current}
            all={all}
            home={homeOf(current.id)}
            projects={projects}
            openHome={() =>
              nav.go({ ...page, id: homeOf(current.id), discussion: current.id, message })
            }
            project={project}
            target={message}
            picked={picked}
            write={write}
            reader={
              kept && {
                given,
                watch: kept.watches.find((w) => w.discussion === current.id)?.how ?? null,
                delivery: (m) => delivered?.get(m.id) ?? [],
                tell,
              }
            }
            // A link inside a message is a step forward, so Back returns to it.
            open={(id, message) => {
              // The same one again: it only takes the focus back.
              setPicked((n) => n + 1);
              nav.go({ ...page, discussion: id, message });
            }}
            openItem={openItem}
          />
        ) : (
          discussion && <p className="blank">This discussion is not in the project.</p>
        )}
      </div>
    </section>
  );
}

/** On an item: the discussions that link it or that it was created from. The item itself holds no link. */
export function ItemDiscussions({
  project,
  item,
  open,
}: {
  project: Project;
  item: string;
  open: (discussion: string) => void;
}) {
  const { all } = useDiscussions(project);
  if (!demo && !window.portfolio?.discuss) return null;
  if (all === null) return <p className="quiet">Could not check for discussions of this item.</p>;
  const about = linkedTo(all ?? [], item);
  if (!about.length) return null;
  return (
    <Fold name="Discussions" note={`${about.length}`}>
      <ul className="discussion-items" aria-label="Discussions of this item">
        {about.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              className="text-link"
              data-nav={`item-discussion:${d.id}`}
              onClick={() => open(d.id)}
            >
              {d.subject}
            </button>
            <small>
              {d.items.some((i) => i.id === item && i.created)
                ? "This item was created from it"
                : "Linked"}{" "}
              · {stateWords(d)}
            </small>
          </li>
        ))}
      </ul>
    </Fold>
  );
}
