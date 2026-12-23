import { useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { discussionLimits } from "../../packages/contracts/discussions";
import { readDiscussion } from "../../packages/core/discussions";
import type { InboxRow } from "../../packages/core/inboxPage";
import { clip } from "../../packages/core/index";
import type { Request } from "../../packages/core/requests";
import { discuss, discussed } from "./catalog";
import { forget, type Refused, refusals, text, useKept, WriteForm } from "./DiscussionForm";
import { onePress } from "./Requests";
import { agoFrom } from "./time";

/**
 * Asking an agent something before answering its question or its plan (B126, W22). It starts a
 * discussion about the same work, put to whoever asked, by the write that Discussions has. The
 * question itself stays open, and nothing here answers it.
 */

/** Only the desktop has agents that could read it, and only a named one can be asked. */
export const canAsk = (r: Request) => !!window.portfolio?.discuss && !!r.by.agent;

/** A question the owner put to an agent about some work. */
export type Asked = {
  project: string;
  discussion: string;
  item: string;
  to: string;
  at: number;
  answered: boolean;
};
const asks = ({ opens }: InboxRow) =>
  opens.pane === "decide" || opens.pane === "plan" ? opens.row : undefined;

/**
 * What the owner asked about the questions and plans that wait, read again when they ask
 * something and when `changes`, such as an answer that waits for them, says that agents wrote.
 */
export function useAsked(rows: readonly InboxRow[], changes: unknown) {
  const [asked, setAsked] = useState<Asked[]>([]);
  const ready = !!window.portfolio?.discuss;
  const ids = [...new Set(rows.flatMap((r) => asks(r)?.project.id ?? []))].sort().join("\n");
  useEffect(() => {
    if (!ready || !ids) return;
    let live = true;
    const read = async () => {
      const all = await Promise.all(
        ids.split("\n").map(async (project) => {
          const result = await discuss({ type: "read", projectId: project });
          return result.ok
            ? result.discussions.map((entries) => ({ project, d: readDiscussion(entries) }))
            : [];
        }),
      );
      if (!live) return;
      setAsked(
        all.flat().flatMap(({ project, d }) => {
          const { to } = d;
          if (d.by.kind !== "Owner" || d.kind !== "question" || to?.kind !== "Agent") return [];
          const about = { project, discussion: d.id, to: to.name, answered: d.answered };
          return d.items.map(({ id }) => ({ ...about, item: id, at: Date.parse(d.at) }));
        }),
      );
    };
    // Without it the rows only don't say that something was asked.
    const again = () => void read().catch(() => {});
    again();
    window.addEventListener(discussed, again);
    return () => {
      live = false;
      window.removeEventListener(discussed, again);
    };
  }, [ready, ids, changes]);
  /** The last thing they asked about a row since it came. */
  return (row: InboxRow): Asked | undefined => {
    const r = asks(row);
    const { request } = r ?? {};
    if (!r || !request) return undefined;
    return asked
      .filter(
        (one) =>
          one.project === r.project.id &&
          one.item === request.on &&
          one.to === request.by.agent &&
          one.at >= Date.parse(request.at),
      )
      .sort((a, b) => a.at - b.at)
      .at(-1);
  };
}
/** "You asked, 5 min ago", until the agent has answered that. */
export const askedWords = ({ at, answered, to }: Asked, now: number) =>
  answered ? `${to} answered you` : `You asked, ${agoFrom(at, now)}`;

/** The field and Send, in the bar in place of the answer. */
export function AskFirst({
  project,
  request: r,
  about,
  close,
}: {
  project: Project;
  request: Request;
  /** What the discussion is called: the work and what the agent asked. */
  about: string;
  close: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const draft = `ask:${r.id}`;
  /** The write that links it to the work, one for each time it is sent. */
  const [linking, setLinking] = useKept<string | undefined>(`${draft}:link`, undefined);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  const { agent } = r.by;
  if (!agent) return null;
  async function save(data: FormData, requestId: string): Promise<Refused | undefined> {
    const link = linking ?? crypto.randomUUID();
    setLinking(link);
    const write = async (
      requestId: string,
      rest: { discussion: string | null; action: Action },
    ) => {
      const result = await discuss({
        type: "write",
        command: { requestId, projectId: project.id, ...rest },
      });
      if (result.ok) return undefined;
      const { reason, why = refusals[reason] ?? refusals.storage } = result;
      return { reason, why };
    };
    const start: Action = {
      type: "start",
      kind: "question",
      subject: clip(about.replace(/\s+/g, " ").trim(), discussionLimits.subject),
      body: text(data, "body"),
      to: { kind: "Agent", name: agent ?? "" },
      audience: "project",
    };
    // Sent again after a failure, each keeps its ID, so neither is saved twice.
    const refused =
      (await write(requestId, { discussion: null, action: start })) ??
      (await write(link, { discussion: requestId, action: { type: "link", item: r.on } }));
    if (refused) return refused;
    forget(draft);
    setLinking(undefined);
    close();
    return undefined;
  }
  return (
    <>
      <WriteForm label={`Ask ${agent} something first`} button="Send" draft={draft} save={save}>
        <label className="req-field">
          <span>
            What do you want to ask <bdi>{agent}</bdi>?
          </span>
          <textarea
            ref={field}
            name="body"
            rows={2}
            required
            maxLength={discussionLimits.body}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.preventDefault();
              close();
            }}
          />
        </label>
        <p className="hint">
          This stays open until you answer it. Any agent with access to this project can read what
          you ask.
        </p>
      </WriteForm>
      <div className="actions ip-beside">
        <button type="button" onClick={onePress(close)}>
          Cancel
        </button>
      </div>
    </>
  );
}
type Action = Extract<Parameters<typeof discuss>[0], { type: "write" }>["command"]["action"];
