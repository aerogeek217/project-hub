import type { Project } from "../../packages/contracts";
import type { DiscussionInput } from "../../packages/contracts/discussions";
import { type Discussion, type Share, seenFrom, sharedWith } from "../../packages/core/discussions";
import { type Refused, text, useKept, WriteForm } from "./DiscussionForm";
import type { HasRead } from "./Discussions";

/* Sharing one discussion with another project (PH-14, ADR 0060). */

const everyone = "Everyone with access to it";
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
/** What someone could read at once if it were shared from a message on, or null for from now on. */
function preview(d: Discussion, from: string | null) {
  const share = {
    id: "",
    revision: d.revision + 1,
    project: "guest",
    name: null,
    since: d.messages.find((m) => m.id === from)?.revision ?? d.revision + 1,
    ended: null,
    by: d.by,
    at: d.last,
  };
  const seen = seenFrom({ ...d, shares: [share] }, { project: "guest", name: null });
  const [first] = seen?.messages ?? [];
  const last = seen?.messages.at(-1);
  const messages =
    !first || !last
      ? "no message yet"
      : first === last
        ? `message #${first.number}`
        : `messages #${first.number} to #${last.number}`;
  const outcomes = seen?.resolutions.length ?? 0;
  const kept = d.messages.length - (seen?.messages.length ?? 0);
  return `They can read the subject, who it is from and to, ${messages}${
    outcomes ? `, ${count(outcomes, "outcome")}` : ""
  } and everything written from now on.${
    kept ? ` ${count(kept, "earlier message")} ${kept === 1 ? "stays" : "stay"} private.` : ""
  }`;
}

export function ShareForm({
  draft,
  d,
  projects,
  save,
  cancel,
}: {
  draft: string;
  d: Discussion;
  projects: readonly Project[];
  save: (
    make: (read: HasRead) => DiscussionInput,
    requestId: string,
  ) => Promise<Refused | undefined>;
  cancel: () => void;
}) {
  const [one, setOne] = useKept(`${draft}:one`, false);
  const [from, setFrom] = useKept(`${draft}:from`, "");
  return (
    <WriteForm
      label="Share"
      button="Share"
      draft={draft}
      cancel={cancel}
      save={(data, requestId) =>
        save(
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
        What they can read
        <select value={from} required onChange={(e) => setFrom(e.target.value)}>
          <option value="" disabled>
            Choose where it starts
          </option>
          <option value={d.id}>Everything so far</option>
          {d.messages
            .filter((m) => m.id !== d.id)
            .map((m) => (
              <option key={m.id} value={m.id}>
                From message #{m.number}
              </option>
            ))}
          <option value="now">Only what is written from now on</option>
        </select>
      </label>
      <p className="discussion-audience">
        {from && `${preview(d, from === "now" ? null : from)} `}
        They can reply. They get nothing else of this project, and linked items are left out.
      </p>
    </WriteForm>
  );
}

/** With whom it is shared, on its own project's page, or by whom, on another's. */
export function Sharing({
  d,
  home,
  title,
  stop,
  openHome,
}: {
  d: Discussion;
  home: string;
  title: (project: string) => string;
  stop: (share: Share) => void;
  openHome: () => void;
}) {
  const first = (s: Share) => d.messages.find((m) => m.revision >= s.since)?.number;
  const who = (s: Share) => `${title(s.project)} · ${s.name ? `only ${s.name}` : "everyone"}`;
  const open = sharedWith(d);
  const ended = d.shares.filter((s) => s.ended);
  if (d.guest)
    return (
      <p className="discussion-shared">
        Shared by {title(home)}.
        {d.guest.hidden > 0 &&
          ` ${count(d.guest.hidden, "earlier message")} ${d.guest.hidden === 1 ? "is" : "are"} not shared.`}{" "}
        <button type="button" className="text-link" onClick={openHome}>
          Open it in {title(home)}
        </button>
      </p>
    );
  if (!d.shares.length) return null;
  return (
    <section aria-label="Shared with">
      <h3>Shared with</h3>
      {open.length === 0 && <p className="quiet">Nobody now.</p>}
      <ul className="discussion-items">
        {open.map((s) => (
          <li key={s.id}>
            <b>{who(s)}</b>
            <small>{first(s) ? `from message #${first(s)}` : "from what is written next"}</small>
            <button type="button" className="text-link" onClick={() => stop(s)}>
              Stop sharing<span className="sr-only"> with {who(s)}</span>
            </button>
          </li>
        ))}
      </ul>
      {ended.length > 0 && (
        <details>
          <summary>Earlier sharing ({ended.length})</summary>
          <ul className="discussion-items">
            {ended.map((s) => (
              <li key={s.id}>
                <span>{who(s)}</span>
                <small>
                  {new Date(s.at).toLocaleString()} to{" "}
                  {s.ended && new Date(s.ended.at).toLocaleString()}
                </small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
