import type { Project } from "../contracts";
import { listed, type Request, requestsOn } from "./requests";

/**
 * What a reviewer says who hands work on and advises against approving it (PH-80). It's a warning,
 * and stops nobody. The reason stands first in their note, after these words. So no entry has a
 * field that an older Hub or the server would refuse, and an older one shows it with the note.
 */
export const adviceMark = "Advises against approving:";
/** The note of an answer with that in it. */
export const withAdvice = (reason: string, note?: string) =>
  `${adviceMark} ${reason}${note ? `\n\n${note}` : ""}`;
/** The reason in a note, and what else it says. Undefined where nobody advised against it. */
export function adviceIn(note: string | undefined) {
  if (!note?.startsWith(adviceMark)) return undefined;
  const text = note.slice(adviceMark.length).trimStart();
  const end = text.indexOf("\n");
  const reason = (end < 0 ? text : text.slice(0, end)).trim();
  const rest = end < 0 ? "" : text.slice(end).trim();
  return reason ? { reason, ...(rest ? { rest } : {}) } : undefined;
}
/** What a note says besides that, where the advice stands above it already. */
export const besideAdvice = (note: string | undefined) => {
  const advice = adviceIn(note);
  return advice ? advice.rest : note;
};

export type Advice = { by: string; reason: string };
/**
 * Who advises against approving some work, each with their last word on it, in the order they gave
 * it. Handing in something newer ends it, and it stays in the history. With `until`, as it was at
 * that revision.
 */
export function advices(p: Project, id: string, until = Number.POSITIVE_INFINITY): Advice[] {
  const all = requestsOn(p, id).filter((r) => r.revision <= until);
  const handedIn = all.filter((r) => r.via === "review").at(-1)?.revision ?? 0;
  const said = new Map<string, Advice>();
  const answered = all
    .flatMap(({ kind, resolution: s }: Request) => (kind === "review" && s ? [s] : []))
    .filter((s) => s.revision > handedIn && s.revision <= until && s.outcome === "approved")
    .sort((a, b) => a.revision - b.revision);
  for (const { by, note } of answered) {
    if (!by.agent) continue;
    said.delete(by.agent);
    const advice = adviceIn(note);
    if (advice) said.set(by.agent, { by: by.agent, reason: advice.reason });
  }
  return [...said.values()];
}

/** Whose advice it is, in a sentence. */
const who = (all: readonly Advice[]) => listed(all.map(({ by }) => by));
/**
 * That someone advises against it, above what the worker wrote. `closed` is work that is done, and
 * `name` says which work it is where a page has several.
 */
export const adviceTitle = (all: readonly Advice[], closed = false, name = "this") =>
  `${who(all)} ${closed ? "advised" : all.length === 1 ? "advises" : "advise"} against approving ${name}`;
/** Each reason, with who gave it where there are several. */
export const adviceReasons = (all: readonly Advice[]) =>
  all.map(({ by, reason }) => (all.length === 1 ? reason : `${by}: ${reason}`));
/** All of it about one of several pieces of work, in a line. */
export const adviceLine = (all: readonly Advice[], name: string) =>
  `${name}: ${all.map(({ by, reason }) => `${by} says “${reason}”`).join(", ")}`;
/** What the owner is asked once more before they approve it all the same, with every reason. */
export function adviceAsks(
  works: readonly { all: readonly Advice[]; name?: string | undefined }[],
) {
  const [only] = works;
  if (works.length === 1 && only)
    return {
      text: `${adviceTitle(only.all, false, only.name)}. Approve it anyway?`,
      more: adviceReasons(only.all),
    };
  return {
    text: `Reviewers advise against approving ${works.length} of these issues. Approve them anyway?`,
    more: works.map(({ all, name = "One of them" }) => adviceLine(all, name)),
  };
}
/** For the history, once it was approved all the same. */
export const adviceGiven = (all: readonly Advice[]) =>
  all.length ? `, though ${who(all)} advised against it` : "";
