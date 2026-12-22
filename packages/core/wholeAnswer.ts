import type { Project } from "../contracts";
import { textLimits } from "../contracts/requests";
import { type AnswerInput, bugTitle, cleaned, type Draft, followUpLines } from "./answers";
import { type Check, checkText, nameOf, needName } from "./checks";
import { clip } from "./index";
import { listed } from "./requests";
import { type RequirementView, requirements } from "./requirements";
import { wholeBugs } from "./wholeCheck";
import { workspace } from "./work";

/**
 * The owner's answer to a check of whole requirements (ADR 0044, B62), made
 * from what they ticked and typed: one write that accepts or sends back every
 * piece and says of each requirement whether it is met. Pure: it goes out by
 * the same queue as every answer, with the same time to undo it (answers.ts).
 */

type Whole = Extract<AnswerInput, { type: "verify" }>;
/** How a draft names a criterion that isn't met. A requirement without criteria goes by its ID. */
export const criterionId = (requirement: string, n: number) => `${requirement}:${n}`;

/** Whether the owner is saying that something isn't met: a box is ticked, or the form is open. */
export const failing = (check: Check, draft: Draft) =>
  draft.form === "fail" || unmetIn(check, draft).size > 0;
/**
 * The requirements that aren't met by what is ticked, each with its criteria. One
 * the owner took out since is ticked no more. A check of a single requirement
 * without criteria fails by a note alone, so there it is that one.
 */
function unmetIn(check: Check, { unmet = [], form }: Draft) {
  const out = new Map<RequirementView, number[]>();
  for (const view of check.requirements) {
    const { id, criteria } = view.record;
    const numbers = criteria.map((c) => c.n).filter((n) => unmet.includes(criterionId(id, n)));
    const alone = form === "fail" && check.requirements.length === 1;
    if (criteria.length ? numbers.length : alone || unmet.includes(id)) out.set(view, numbers);
  }
  return out;
}
/** The pieces of a check that serve a requirement that isn't met: the ones that may go back. */
export function mayGoBack(check: Check, draft: Draft) {
  const views = [...unmetIn(check, draft).keys()];
  return check.requests.filter((r) => views.some((view) => view.work.includes(r.on)));
}
/**
 * The pieces that go back, by request: those whose agent reported on what isn't
 * met, or said that they didn't test it, or the only one there is. The owner's
 * own choice wins over each of these.
 */
export function goingBack(p: Project, check: Check, draft: Draft): Set<string> {
  const unmet = [...unmetIn(check, draft)].flatMap(([view, numbers]) =>
    numbers.map((n) => criterionId(view.record.id, n)),
  );
  const pieces = mayGoBack(check, draft);
  const reports = pieces.map((r) => ({
    id: r.id,
    on: (checkText(p, r).criteria ?? []).filter((one) =>
      unmet.includes(criterionId(one.requirement, one.criterion)),
    ),
  }));
  // One that has evidence covers it better than one that says it wasn't tested, for each criterion.
  const covers = (id: string, tested: boolean) =>
    reports.filter(({ on }) =>
      on.some(
        (one) =>
          criterionId(one.requirement, one.criterion) === id && (one.met !== "untested") === tested,
      ),
    );
  const [only, ...rest] = check.requests;
  const found =
    only && !rest.length
      ? [only]
      : unmet.flatMap((id) => {
          const tested = covers(id, true);
          return tested.length ? tested : covers(id, false);
        });
  const ticked = new Set(found.map(({ id }) => id));
  return new Set(pieces.map(({ id }) => id).filter((id) => draft.back?.[id] ?? ticked.has(id)));
}

/** What a Fail will do with each piece, in a sentence under the form. */
export function failWords(p: Project, check: Check, draft: Draft): string {
  const goes = goingBack(p, check, draft);
  const name = (list: typeof check.requests) => listed(list.map((r) => nameOf(p, r.on)));
  const back = check.requests.filter((r) => goes.has(r.id));
  const stay = check.requests.filter((r) => !goes.has(r.id));
  const [first] = back;
  const { items } = workspace(p);
  const to = first && back.length === 1 ? items.get(first.on)?.worker?.name : undefined;
  return [
    first
      ? `Sends ${name(back)} back${to ? ` to ${to}` : ""} and files a bug.`
      : "Files a bug as an issue of its own.",
    ...(stay.length ? [`${name(stay)} ${stay.length === 1 ? "is" : "are"} accepted.`] : []),
  ].join(" ");
}

/** Whether a Fail has to say what went wrong: something that isn't met has no criteria to say it. */
export const needsNote = (check: Check, draft: Draft) =>
  [...unmetIn(check, draft).keys()].some((view) => !view.record.criteria.length);
/** What a Fail still waits for: a box to tick, or a note. */
export function unsaid(check: Check, draft: Draft): "box" | "note" | undefined {
  if (!unmetIn(check, draft).size) return "box";
  return needsNote(check, draft) && !cleaned(draft.wrong ?? "") ? "note" : undefined;
}

/**
 * How far to scroll down so that a control isn't behind the answer, which stays at the
 * bottom of the window. `room` is what the window shows above it. A control that is
 * clear of it moves nothing, and one taller than the room keeps its top in sight.
 */
export function uncover(
  control: { top: number; bottom: number },
  room: { top: number; bottom: number },
): number {
  return Math.max(0, Math.ceil(Math.min(control.bottom - room.bottom, control.top - room.top)));
}

/** What the owner says went wrong, or else which criteria aren't met, in the requirement's words. */
function failNote(p: Project, check: Check, draft: Draft) {
  const own = cleaned(draft.wrong ?? "");
  if (own) return own;
  const unmet = [...unmetIn(check, draft)];
  if (unsaid(check, draft)) return undefined;
  const lines = unmet.flatMap(([view, numbers]) =>
    view.record.criteria
      .filter((c) => numbers.includes(c.n))
      .map((c) => (unmet.length > 1 ? `${needName(p, view)}, ${c.text}` : c.text)),
  );
  const [one, ...more] = lines;
  return clip(
    more.length ? `Not met:\n${lines.map((line) => `- ${line}`).join("\n")}` : `Not met: ${one}`,
    textLimits.note,
  ).trim();
}
/** The bug's title before the owner edits it: from what they wrote, or from the first thing not met. */
export function failTitle(p: Project, check: Check, draft: Draft) {
  const own = bugTitle(draft.wrong ?? "");
  if (own) return own;
  const note = failNote(p, check, draft) ?? "";
  return bugTitle(note.replace(/^Not met:\n- /, "Not met: "));
}

const answersOf = (check: Check, unmet: ReturnType<typeof unmetIn>) =>
  check.requirements.map((view) => {
    const numbers = unmet.get(view);
    return {
      id: view.record.id,
      wording: view.wording,
      met: !numbers,
      ...(numbers?.length ? { unmet: numbers } : {}),
    };
  });
type NewId = () => string;
const uuid: NewId = () => crypto.randomUUID();

/** All of it is met: every piece is accepted, with the bugs it waits for and those left ticked. */
export function wholePass(p: Project, check: Check, draft: Draft, id = uuid): Whole {
  const titles = draft.form === "followUps" ? followUpLines(draft.followUps ?? "") : [];
  const cites = check.requirements.map((view) => view.record.id);
  const left = new Set(draft.leave);
  const { needed, open } = wholeBugs(p, check);
  const closes = [...needed, ...open.filter((bug) => !left.has(bug.id))].map((bug) => bug.id);
  return {
    type: "verify",
    requests: check.requests.map((r) => r.id),
    requirements: answersOf(check, new Map()),
    ...(titles.length ? { followUps: titles.map((title) => ({ id: id(), title, cites })) } : {}),
    ...(closes.length ? { closes } : {}),
  };
}
/** Something isn't met. Undefined until the owner has said what: a criterion, or a note where there are none. */
export function wholeFail(p: Project, check: Check, draft: Draft, id = uuid): Whole | undefined {
  const unmet = unmetIn(check, draft);
  const note = failNote(p, check, draft);
  if (!unmet.size || !note) return undefined;
  const goes = goingBack(p, check, draft);
  const back = check.requests.filter((r) => goes.has(r.id));
  const title = bugTitle(draft.bug ?? "") || failTitle(p, check, draft);
  // A requirement that is met still waits for its bugs, unless what they are under goes back.
  const { items } = workspace(p);
  const kept = new Set(check.requests.filter((r) => !goes.has(r.id)).map((r) => r.on));
  const met = check.requirements.filter(
    (view) => !unmet.has(view) && !back.some((r) => view.work.includes(r.on)),
  );
  const closes = check.closes.filter(
    (bug) => kept.has(items.get(bug)?.parent ?? "") && met.some((view) => view.work.includes(bug)),
  );
  return {
    type: "verify",
    requests: check.requests.map((r) => r.id),
    requirements: answersOf(check, unmet),
    note,
    ...(back.length ? { back: back.map((r) => r.id) } : {}),
    ...(closes.length ? { closes } : {}),
    bug: { id: id(), title },
  };
}

/** What the queue and the drafts call a check of whole requirements: its first requirement, with all else in it. */
export function aboutWhole(check: Check): { request: string; with: string[] } {
  const [first = "", ...others] = check.requirements.map((view) => view.record.id);
  return { request: first, with: [...others, ...check.requests.map((r) => r.id)] };
}
/**
 * What the owner had typed about the same work before it was asked in another way: for a
 * piece, when the last ones came and it became part of a whole, and for a whole, when
 * other work split it into its pieces. Only their words go over, since what they ticked
 * was about something else. Undefined when the check has a draft of its own.
 */
export function borrowed(
  p: Project,
  check: Check,
  drafted: (id: string) => Draft | undefined,
): Draft | undefined {
  const pieces = check.requests.map((r) => r.id);
  const own = check.requirements.length ? check.requirements.map((v) => v.record.id) : pieces;
  if (check.requests[0]?.kind === "decide" || own.some((id) => drafted(id))) return undefined;
  const from = check.requirements.length
    ? pieces
    : [...requirements(p).values()]
        .filter((view) => check.requests.some((r) => view.work.includes(r.on)))
        .map((view) => view.record.id);
  const said = from.flatMap((id) => drafted(id) ?? []).find((d) => d.wrong || d.followUps);
  if (!said) return undefined;
  return {
    ...(said.wrong ? { wrong: said.wrong } : {}),
    ...(said.followUps ? { followUps: said.followUps } : {}),
  };
}
