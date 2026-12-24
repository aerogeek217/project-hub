import { useContext, useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { type Outcome, type Patch, summarize } from "../../packages/core/bulk";
import { Config, Options } from "./Settings";

const choices = [
  ["status", "Set the status to"],
  ["priority", "Set the priority to"],
  ["category:add", "Add the category"],
  ["category:remove", "Take out the category"],
  ["tag:add", "Add the tag"],
  ["tag:remove", "Take out the tag"],
] as const;
/** What is to change, and to what. */
export type Change = { what: (typeof choices)[number][0]; value: string };
export const noChange: Change = { what: "status", value: "" };
const why: Record<Outcome["result"], string> = {
  saved: "saved",
  unchanged: "nothing to change",
  limit: "it has 32 of them already, and that's the most it can have",
  conflict: "somebody else changed it. Try again",
  failed: "Hub couldn't save it. Try again",
};

/**
 * One change to several projects (B33). Each is saved on its own, and those that weren't are named
 * with the reason. It never offers to move a folder.
 */
export function ChangeSeveral({
  projects,
  away,
  change: { what, value },
  set,
  apply,
  close,
}: {
  projects: Project[];
  /** How many of them have no card on the page, because of a filter. */
  away: number;
  /** What the owner chose so far. The page keeps it with the ticks. */
  change: Change;
  set: (change: Change) => void;
  apply: (patch: Patch) => Promise<Outcome[]>;
  close: () => void;
}) {
  const prefs = useContext(Config);
  const [busy, setBusy] = useState(false);
  const [outcomes, setOutcomes] = useState<Outcome[]>();
  const [field, op] = what.split(":") as ["status" | "priority" | "category" | "tag", string?];
  const group = (
    { status: "statuses", priority: "priorities", category: "categories", tag: "tags" } as const
  )[field];
  const missed = outcomes?.filter((o) => o.result !== "saved" && o.result !== "unchanged") ?? [];
  const n = projects.length;
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => first.current?.focus(), []);
  async function save() {
    setBusy(true);
    setOutcomes(undefined);
    try {
      setOutcomes(
        await apply(
          field === "status" || field === "priority"
            ? { field, value }
            : { field, op: op === "remove" ? "remove" : "add", value },
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="several" aria-label="Change several projects">
      <strong>
        {n ? `${n} ${n === 1 ? "project" : "projects"} ticked` : "Tick some projects"}
        {away > 0 && `, ${away} of them not shown here`}
      </strong>
      <select
        ref={first}
        aria-label="What to change"
        value={what}
        onChange={(e) => set({ what: e.target.value as Change["what"], value: "" })}
      >
        {choices.map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
      <select
        aria-label="New value"
        value={value}
        onChange={(e) => set({ what, value: e.target.value })}
      >
        <option value="">Choose…</option>
        <Options rows={prefs[group]} />
      </select>
      <button
        type="button"
        className="primary"
        disabled={!value || busy || !n}
        onClick={() => void save()}
      >
        {busy ? "Saving…" : n === 1 ? "Change 1 project" : `Change ${n} projects`}
      </button>
      <button type="button" className="soft" onClick={close}>
        Done
      </button>
      <p role="status">{outcomes ? summarize(outcomes) : ""}</p>
      {missed.length > 0 && (
        <ul aria-label="Not saved">
          {missed.map((o) => (
            <li key={o.id}>
              {o.title}: {why[o.result]}.
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
