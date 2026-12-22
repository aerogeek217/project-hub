import type { Project } from "../contracts";
import { requestLimits } from "../contracts/requests";
import { type Requirement, requirementLimits } from "../contracts/requirements";
import type { Item } from "../contracts/work";
import {
  type Check,
  checksOf,
  checkText,
  deliveryOf,
  type FoundBugs,
  foundBugs,
  nameOf,
  needName,
  sentBy,
  tooLarge,
  wentWords,
} from "./checks";
import { listed, openOn, type Request, requests } from "./requests";
import { type RequirementView, requirements, sameText } from "./requirements";
import { perProject } from "./tiers";
import { workspace } from "./work";

/**
 * What the owner reads when one check covers whole requirements (ADR 0044,
 * B62): each criterion with what the agents say of it, what the check leaves
 * out, and what moved while they read. An agent's "met" is its own report, told
 * as such and never as a result. Pure reads; the answers are in wholeAnswer.ts.
 */

/** What an answer is about, as the owner read it. The write of one has the same shape. */
export type Read = {
  requests: readonly string[];
  requirements: readonly { id: string; wording: number }[];
  closes?: readonly string[] | undefined;
};
export const readOf = (check: Check): Read => ({
  requests: check.requests.map((r) => r.id),
  requirements: check.requirements.map((view) => ({ id: view.record.id, wording: view.wording })),
  closes: check.closes,
});
const stamp = ({ requests: pieces, requirements: wanted }: Read) =>
  JSON.stringify([pieces, wanted.map(({ id, wording }) => [id, wording])]);
/** Whether both are about the same pieces and the same text. */
export const sameRead = (a: Read, b: Read) => stamp(a) === stamp(b);

type Written = { revision: number; wording: number; record: Requirement };
/** Every entry of each requirement with the revision its text dated from then, oldest first. */
const written = perProject((p) => {
  const out = new Map<string, Written[]>();
  for (const { work: w, revision } of p.history) {
    if (w?.type !== "requirement") continue;
    const { requirement: record, same } = w;
    const list = out.get(record.id) ?? [];
    const before = list.at(-1);
    const moved = !before || (!sameText(before.record, record) && !same);
    list.push({ revision, wording: moved ? revision : before.wording, record });
    out.set(record.id, list);
  }
  return out;
});
/** The latest of its entries that fits. */
const textBy = (p: Project, id: string, fits: (one: Written) => boolean) =>
  written(p).get(id)?.filter(fits).at(-1)?.record;
/** A requirement as it was at a revision. Undefined before there was one. */
const textAt = (p: Project, id: string, revision: number) =>
  textBy(p, id, (one) => one.revision <= revision);

/** A part of a requirement that reads differently now. One without `before` is new, one without `after` is gone. */
export type TextChange = { part: string; before?: string; after?: string };
function textChanges(before: Requirement, after: Requirement): TextChange[] {
  const part = (name: string, was: string | undefined, is: string | undefined): TextChange[] =>
    was === is
      ? []
      : [{ part: name, ...(was ? { before: was } : {}), ...(is ? { after: is } : {}) }];
  const text = ({ criteria }: Requirement, n: number) => criteria.find((c) => c.n === n)?.text;
  const numbers = new Set([...before.criteria, ...after.criteria].map((c) => c.n));
  return [
    ...part("Title", before.title, after.title),
    ...part("What it has to do", before.statement, after.statement),
    ...[...numbers]
      .sort((a, b) => a - b)
      .flatMap((n) => part(`Criterion ${n}`, text(before, n), text(after, n))),
  ];
}

/** Something that moved since the owner read a check, in one sentence. */
export type Change = {
  text: string;
  /** The requirement whose text it is, with what that said and what it says now. */
  of?: string;
  parts?: TextChange[];
  /** The answer can't be given on what they read: none at all, or only no Pass. */
  stops?: "pass" | "any";
};
const accepted = ({ record }: RequirementView) => record.state === "accepted";
/** The open check of a piece of work that nothing holds. */
const askedOn = (p: Project, id: string) =>
  workspace(p).items.get(id)?.hold
    ? undefined
    : openOn(p, id).find((r) => r.kind === "verify" && !r.resolution);

/**
 * What moved since the owner read a check: text they changed, a piece that was
 * settled or held, and work that is open and wasn't in it. The last is said for as
 * long as it is so, since it keeps the whole from being met.
 */
export function changesSince(p: Project, read: Read): Change[] {
  const { items } = workspace(p);
  const views = requirements(p);
  const known = requests(p);
  const out: Change[] = [];
  const say = (text: string, stops?: Change["stops"], of?: string, parts?: TextChange[]) => {
    if (out.some((one) => one.text === text)) return;
    out.push({ text, ...(stops ? { stops } : {}), ...(of && parts?.length ? { of, parts } : {}) });
  };
  const going: RequirementView[] = [];
  const checked = new Set<string>();
  for (const { id, wording } of read.requirements) {
    const view = views.get(id);
    if (!view) {
      say("This requirement is no longer in the catalog.", "any");
      continue;
    }
    const key = needName(p, view);
    if (!accepted(view)) {
      say(
        view.record.state === "deferred" ? `You set ${key} aside.` : `You dropped ${key}.`,
        "any",
      );
      continue;
    }
    if (view.wording !== wording) {
      const was = textBy(p, id, (one) => one.wording === wording);
      say(`You changed ${key}.`, "any", id, was && textChanges(was, view.record));
    }
    if (view.status === "verified") {
      say(`You already checked ${key}.`, "any");
      for (const one of view.work) checked.add(one);
    } else going.push(view);
  }
  const mine = new Set(read.closes ?? []);
  for (const id of read.requests) {
    const r = known.get(id);
    if (!r) {
      say("A piece of it is no longer in the catalog.", "any");
      continue;
    }
    mine.add(r.on);
    const item = items.get(r.on);
    const key = nameOf(p, r.on);
    const s = r.resolution;
    if (s) {
      // The check of the whole says it already.
      if (s.outcome === "passed" && checked.has(r.on)) continue;
      say(
        s.unchecked
          ? `${s.by.agent ?? "An agent"} closed ${key} before you checked it.`
          : wentWords(p, r).text,
        "any",
      );
    } else if (item?.hold)
      say(item.heldFor ? `${key} waits for your decision first.` : `${key} is on hold.`, "any");
  }
  for (const view of going) {
    const need = needName(p, view);
    for (const id of view.work) {
      const item = items.get(id);
      if (!item || item.stage === "Done" || mine.has(id)) continue;
      const key = nameOf(p, id);
      const asked = askedOn(p, id);
      const by = view.playedBy?.get(id);
      const did = {
        linked: `linked ${key} to ${need}`,
        reopened: `reopened ${key}`,
        restored: `brought ${key} back`,
      };
      const how = item.hold ? "is on hold" : "isn't done yet";
      if (asked) say(`${sentBy(p, asked) ?? "An agent"} sent ${key} for ${need} as well.`, "pass");
      else
        say(
          by
            ? `${by.agent} ${did[by.how]}, and it ${how}.`
            : `${need} also needs ${key}, which ${how}.`,
          "pass",
        );
    }
  }
  for (const view of liveCheck(p, read)?.requirements ?? [])
    if (!read.requirements.some(({ id }) => id === view.record.id))
      say(`${needName(p, view)} is ready to check as well.`);
  return out;
}

/** The check that asks about any of these requirements now, while one is ready. */
const liveCheck = (p: Project, { requirements: wanted }: Read) =>
  checksOf(p).find((one) =>
    one.requirements.some((view) => wanted.some(({ id }) => id === view.record.id)),
  );
/**
 * The check to go on with after something moved: the one Requests has for these
 * requirements, or else what is left of what the owner read. That can still be
 * failed while other work keeps it from being met. With no requirement left in
 * it, each piece is answered on its own.
 */
export function checkNow(p: Project, read: Read): Check {
  const live = liveCheck(p, read);
  if (live) return live;
  const wanted = read.requirements.flatMap(({ id }) => requirements(p).get(id) ?? []);
  const views = wanted.filter((view) => accepted(view) && view.status !== "verified");
  const known = requests(p);
  const work = views.length
    ? views.flatMap((view) => view.work)
    : read.requests.flatMap((id) => known.get(id)?.on ?? []);
  const asked = new Set([...new Set(work)].map((id) => askedOn(p, id)));
  return {
    requests: [...known.values()].filter((r) => asked.has(r)).slice(0, requirementLimits.pieces),
    requirements: views,
    closes: [],
  };
}

/** What an agent says of one criterion, from its review of one piece. */
export type Report = {
  /** The piece it sent. */
  key: string;
  who: string;
  /** Its report in Hub's words, which never read as a result. */
  text: string;
  /** How it knows, in its own words. */
  evidence?: string;
  /** The criterion read differently when it said so. */
  earlier?: true;
};
export type Criterion = {
  n: number;
  text: string;
  reports: Report[];
  /** Said when nobody says whether it is met: "Builder didn't test this". */
  untested?: string;
};
/** Each piece of a requirement's work with the request that says the most of it, those of the check first. */
function sources(p: Project, check: Check, view: RequirementView) {
  const mine = new Map(check.requests.map((r) => [r.on, r]));
  const others = [...requests(p).values()].filter((r) => r.kind !== "decide" && !mine.has(r.on));
  return view.work.flatMap((id): Request[] => {
    const last = others.filter((r) => r.on === id);
    const found =
      mine.get(id) ?? last.filter((r) => r.raise.verify?.criteria?.length).at(-1) ?? last.at(-1);
    return found ? [found] : [];
  });
}
/** The revision at which the work a request is about was sent. */
const sentAt = (p: Project, r: Request) => deliveryOf(p, r)?.revision ?? r.revision;
const names = (list: string[]) => listed([...new Set(list)]);

/**
 * The criteria of a requirement with what the agents say of each: those who sent
 * the pieces of this check, and those whose pieces are done already. What was said
 * of an earlier text is told as that.
 */
export function criteriaOf(p: Project, check: Check, view: RequirementView): Criterion[] {
  const { id, criteria } = view.record;
  const sent = sources(p, check, view).map((r) => ({
    r,
    who: sentBy(p, r) ?? "The agent",
    said: (checkText(p, r).criteria ?? []).filter((one) => one.requirement === id),
  }));
  return criteria.map(({ n, text }) => {
    const on = sent.flatMap(({ r, who, said }) => {
      const report = said.find((one) => one.criterion === n);
      return report ? [{ r, who, ...report }] : [];
    });
    const reports = on.flatMap(({ r, who, met, evidence }): Report[] => {
      if (met === "untested" && !evidence) return [];
      const then = textAt(p, id, sentAt(p, r))?.criteria.find((c) => c.n === n)?.text;
      const earlier = then !== undefined && then !== text;
      const it = earlier ? "the earlier text is" : "it's";
      const not = earlier ? "the earlier text isn't" : "it isn't";
      const words = {
        yes: `says ${it} met`,
        no: `says ${not} met`,
        untested: "didn't test this",
      }[met];
      return [
        {
          key: nameOf(p, r.on),
          who,
          text: `${who} ${words}`,
          ...(evidence ? { evidence } : {}),
          ...(earlier ? { earlier: true as const } : {}),
        },
      ];
    });
    // Those who said that they didn't, or everyone when nobody said a word.
    const nobody = (on.length ? on : sent).map((one) => one.who);
    return {
      n,
      text,
      reports,
      ...(!reports.length && nobody.length
        ? { untested: `${names(nobody)} didn't test this` }
        : {}),
    };
  });
}

/**
 * Said when the owner changed the text after a piece of this check was sent, or
 * wrote it only then, with what reads differently since the first of those. When
 * `above` on the page lists differences in this text already, they aren't listed twice.
 */
export function sentEarlier(
  p: Project,
  check: Check,
  view: RequirementView,
  above: Change[] = [],
): { text: string; parts: TextChange[] } | undefined {
  const { id } = view.record;
  const sent = check.requests
    .filter((r) => view.work.includes(r.on))
    .map((r) => ({ key: nameOf(p, r.on), at: sentAt(p, r) }))
    .filter(({ at }) => at < view.wording);
  if (!sent.length) return undefined;
  const were = `${listed(sent.map((one) => one.key))} ${sent.length === 1 ? "was" : "were"} sent`;
  const read = sent.map(({ at }) => textAt(p, id, at));
  const first = read.find((record) => record !== undefined);
  if (!first) return { text: `${were} before this was written.`, parts: [] };
  return {
    text: `You changed this after ${were}, so ${sent.length === 1 ? "it" : "they"} may follow the earlier text.`,
    parts: above.some((one) => one.of === id) ? [] : textChanges(first, view.record),
  };
}

/** How many pieces of a requirement's work are done: closed, or sent and waiting for the owner's check. */
export function piecesDone(p: Project, view: RequirementView) {
  const { items } = workspace(p);
  return view.work.filter(
    (id) => items.get(id)?.stage === "Done" || openOn(p, id).some((r) => r.kind === "verify"),
  ).length;
}

/** A requirement that a piece of a check serves and that the check doesn't ask about. */
export type PartOf = {
  id: string;
  key: string;
  title: string;
  text: string;
  /** The same for a row in a list, where every piece would give the same reason. */
  brief: string;
};
/**
 * What a check leaves out: requirements its pieces serve that have work to come,
 * that make it too large for one answer, or that the owner has checked already.
 */
export function partsOf(p: Project, check: Check): PartOf[] {
  const pieces = new Set(check.requests.map((r) => r.on));
  const asked = new Set(check.requirements.map((view) => view.record.id));
  const over = tooLarge(p);
  return [...requirements(p).values()].flatMap((view): PartOf[] => {
    const { id, title } = view.record;
    if (!accepted(view) || asked.has(id) || !view.work.some((one) => pieces.has(one))) return [];
    const key = needName(p, view);
    const count = `${view.work.length} ${view.work.length === 1 ? "piece" : "pieces"}`;
    const part = `Part of ${key}, ${piecesDone(p, view)} of ${count} done`;
    const brief =
      view.status === "verified" ? `Part of ${key}, which you've already checked` : part;
    const text =
      view.status === "verified" || !over.has(id)
        ? brief
        : !check.requirements.length
          ? `${part}. It doesn't fit in one check, so each piece has its own`
          : check.requirements.length < requirementLimits.together
            ? `Also part of ${key}. That's too much for one check, so ${key} comes after this one`
            : `Also part of ${key}. One check covers up to ${requirementLimits.together} requirements, so check ${key} on its page after this`;
    return [{ id, key, title, text, brief }];
  });
}

/** Work for the requirements of a check that is done already, so it isn't in it. */
export function doneBefore(p: Project, check: Check): Item[] {
  const { items } = workspace(p);
  const ids = new Set(check.requirements.flatMap((view) => view.work));
  return [...ids].flatMap((id) => {
    const item = items.get(id);
    return item?.stage === "Done" ? [item] : [];
  });
}

/** Bugs from earlier checks of all the pieces, and those the requirements wait for, which a Pass closes. */
export type WholeBugs = FoundBugs & { needed: Item[] };
export function wholeBugs(p: Project, check: Check): WholeBugs {
  const { items } = workspace(p);
  const found = check.requests.map((r) => foundBugs(p, r));
  // One with a check of its own here is a piece, and one the check closes is needed.
  const own = new Set([...check.requests.map((r) => r.on), ...check.closes]);
  const free = (item: Item) => !own.has(item.id);
  const open = found.flatMap((one) => one.open).filter(free);
  const room = requestLimits.closes - check.closes.length;
  return {
    needed: check.closes.flatMap((id) => items.get(id) ?? []),
    fixed: found.flatMap((one) => one.fixed).filter(free),
    open: open.slice(0, room),
    stays: found.flatMap((one) => one.stays).filter(({ item }) => free(item)),
    more: Math.max(0, open.length - room) + found.reduce((sum, one) => sum + one.more, 0),
  };
}

/**
 * What became of a check of whole requirements that no longer waits, when the owner
 * was on it: what moved, and where the same requirements or their work are asked now.
 */
export function endedCheck(p: Project, check: Check): { text: string; next?: string } {
  const [first] = check.requests;
  const text = changesSince(p, readOf(check))
    .map((one) => one.text)
    .join(" ");
  const [next] = checkNow(p, readOf(check)).requests;
  return {
    text: text || (first ? wentWords(p, first).text : ""),
    ...(next ? { next: next.id } : {}),
  };
}

/** Whether two checks ask about any of the same work, so one is the other after something moved. */
export const shares = (a: Check, b: Check) =>
  a.requests.some((r) => b.requests.some(({ id }) => id === r.id));
/**
 * The pieces of a check that Requests asks about one by one now, since their
 * requirement isn't ready any more: the way on when the whole can't be answered.
 */
export function onTheirOwn(p: Project, check: Check): Request[] {
  const single = checksOf(p).filter((one) => !one.requirements.length);
  const asked = new Set(single.flatMap((one) => one.requests.map((r) => r.id)));
  return check.requests.filter((r) => asked.has(r.id));
}
