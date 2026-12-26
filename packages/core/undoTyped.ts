import type { Project } from "../contracts";
import type { WorkEvent } from "../contracts/work";
import { bugTitle, type Draft } from "./answers";
import { checksOf } from "./checks";
import { changesRequested } from "./control";
import { draftKey } from "./drafts";
import { uncut } from "./notes";
import { answerLine } from "./ownerAsks";
import { isPlan, planChoice } from "./plans";
import { type Request, requests } from "./requests";
import { readOf } from "./wholeCheck";

/*
 * What the owner had written in an answer they took back, for its form (B166). It comes from the
 * log, so it is there as well after a restart, or for an answer from another window. Pure.
 */

/** Forms by what they go by: a request, or the first requirement of a check of whole ones. */
export type Typed = {
  drafts: { key: string; draft: Draft }[];
  /** What was written beside an answer that has no request, by the item. */
  notes: { item: string; text: string }[];
};
/** The words of a no, and what they answer to a question, as `withReply` put them together. */
function parted(note: string | undefined): Pick<Draft, "wrong" | "reply"> {
  const [wrong = "", reply] = (note ?? "").split(`\n\n${answerLine}`);
  return { ...(wrong ? { wrong } : {}), ...(reply ? { reply } : {}) };
}
function draftOf(
  r: Request,
  work: Extract<WorkEvent, { note?: unknown; item: unknown }>,
  titles: { bug: string | undefined; ups: string[] },
): Draft {
  const { type } = work;
  const note = uncut(work.note);
  const said = work.resolve?.find(({ id }) => id === r.id);
  if (r.kind === "decide") {
    if (isPlan(r)) return said?.choice === planChoice.no ? { form: "no", why: note ?? "" } : {};
    const own = said?.choice === undefined && !!note && !!r.raise.decide?.options.length;
    return {
      ...(said?.choice === undefined ? {} : { choice: said.choice }),
      ...(own ? { other: true as const } : {}),
      ...(note ? { why: note } : {}),
    };
  }
  if (type === "return") {
    const { wrong = "", reply } = parted(note);
    const { bug } = titles;
    return {
      ...{ form: "fail", wrong },
      ...(bug && bug !== bugTitle(wrong) ? { bug } : {}),
      ...(reply ? { reply } : {}),
    };
  }
  return titles.ups.length ? { form: "followUps", followUps: titles.ups.join("\n") } : {};
}
/** `p` is the project after that, in which the requests wait again. `event` is any entry of the answer. */
export function typedIn(p: Project, event: number): Typed {
  const by = p.history.find(({ revision }) => revision === event)?.undone?.by;
  const undo = p.history.find(({ revision }) => revision === by)?.work;
  const out: Typed = { drafts: [], notes: [] };
  if (undo?.type !== "undo") return out;
  const parts = new Set([...undo.takes, undo.answer]);
  const given = p.history.filter(({ revision }) => parts.has(revision));
  /** What it made is still there, put away. */
  const part = given.find((e) => e.part)?.part;
  const made = p.history.flatMap(({ part: of, work }) =>
    part && of === part && work?.type === "create" ? [work.item] : [],
  );
  const titles = {
    bug: made.find(({ found }) => found)?.title,
    ups: made.filter(({ found }) => !found).map(({ title }) => title),
  };
  const known = requests(p);
  const unmet: string[] = [];
  let whole: { requirement: string; note: string | undefined } | undefined;
  for (const { undone } of given) {
    const work = undone?.work;
    if (work?.type === "requirement" && work.check) {
      const { id } = work.requirement;
      whole = { requirement: id, note: whole?.note ?? work.note };
      if (work.act === "fail") unmet.push(...(work.check.unmet?.map((n) => `${id}:${n}`) ?? [id]));
    } else if (work && "item" in work) {
      const { resolve = [], item } = work;
      const asked = resolve.flatMap(({ id }) => known.get(id) ?? []);
      for (const r of asked) {
        const draft = draftOf(r, work, titles);
        if (!r.resolution && Object.keys(draft).length) out.drafts.push({ key: r.id, draft });
      }
      const text = uncut(work.note)?.replace(changesRequested, "").trim();
      if (!resolve.length && text) out.notes.push({ item: item.id, text });
    }
  }
  const check =
    whole &&
    checksOf(p).find((c) => c.requirements.some((v) => v.record.id === whole?.requirement));
  if (!whole || !check) return out;
  const { wrong, reply } = parted(whole.note);
  const own = wrong?.startsWith("Not met:") ? undefined : wrong;
  const { bug, ups } = titles;
  const draft: Draft = unmet.length
    ? {
        ...{ form: "fail", unmet, about: readOf(p, check) },
        ...(own ? { wrong: own } : {}),
        ...(bug && bug !== bugTitle(own ?? "") && !bug.startsWith("Not met:") ? { bug } : {}),
        ...(reply ? { reply } : {}),
      }
    : ups.length
      ? { form: "followUps", followUps: ups.join("\n") }
      : {};
  return {
    notes: out.notes,
    drafts: Object.keys(draft).length ? [{ key: draftKey(check), draft }] : [],
  };
}
