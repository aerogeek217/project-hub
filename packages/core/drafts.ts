import type { Project } from "../contracts";
import { carriedFrom, type Draft } from "./answers";
import { type Check, checksOf } from "./checks";
import { type Request, requests } from "./requests";
import { requirements } from "./requirements";
import { workspace } from "./work";

/**
 * What the owner has typed or ticked and not sent yet (ADR 0044, B60, B62), in the window's
 * memory only. A draft goes where its work is asked: when requirements join or split, or a
 * piece becomes part of a whole, it moves there and leaves nothing behind that could turn up
 * later. A tick stays only while it says what it said when the owner made it.
 */

/** Whether a draft holds nothing the owner would miss. */
const blank = (d: Draft) =>
  d.choice === undefined &&
  !d.leave?.length &&
  !d.unmet?.length &&
  !Object.keys(d.back ?? {}).length &&
  ![d.why, d.dismissal, d.followUps, d.wrong, d.bug].some((text) => text?.trim());
/** What a check goes by here and in the queue: its first requirement, or its one request. */
export const draftKey = (check: Check) =>
  check.requirements[0]?.record.id ?? check.requests[0]?.id ?? "";
/** The requirement a tick is about. */
const needOf = (tick: string) => tick.split(":", 1)[0] ?? "";

const joined = (texts: (string | undefined)[], between: string) => {
  const said = [...new Set(texts.filter((text) => text?.trim()))];
  return said.length ? said.join(between) : undefined;
};
/** Several drafts as one: every tick and everything they say, the first one's title for the bug. */
function together(all: readonly Draft[]): Draft {
  const [first = {}, ...more] = all;
  if (!more.length) return first;
  const list = (of: (d: Draft) => readonly string[] | undefined) => [
    ...new Set(all.flatMap((d) => of(d) ?? [])),
  ];
  const [unmet, leave] = [list((d) => d.unmet), list((d) => d.leave)];
  const wrong = joined(
    all.map((d) => d.wrong),
    "\n\n",
  );
  const followUps = joined(
    all.map((d) => d.followUps),
    "\n",
  );
  const form = all.find((d) => d.form === "fail")?.form ?? all.find((d) => d.form)?.form;
  const bug = all.find((d) => d.bug?.trim())?.bug;
  const read = all.flatMap((d) => d.about ?? []);
  return {
    ...(form ? { form } : {}),
    ...(unmet.length ? { unmet } : {}),
    ...(leave.length ? { leave } : {}),
    ...(wrong ? { wrong } : {}),
    ...(bug ? { bug } : {}),
    ...(followUps ? { followUps } : {}),
    back: Object.assign({}, ...all.map((d) => d.back)),
    ...(read.length
      ? {
          about: {
            requests: [...new Set(read.flatMap((one) => one.requests))],
            requirements: [
              ...new Map(read.flatMap((one) => one.requirements.map((r) => [r.id, r]))).values(),
            ],
            closes: [...new Set(read.flatMap((one) => one.closes ?? []))],
          },
        }
      : {}),
  };
}

/**
 * A draft with only those ticks that still say what the owner said: about a requirement that is
 * asked here, a text that hasn't changed, and the same round of its work. `cleared` says that
 * some of them went, or all. What the owner wrote is never touched.
 */
function fitted(p: Project, check: Check, draft: Draft): Draft {
  const { about, unmet = [], back = {}, cleared: _before, ...rest } = draft;
  const known = requests(p);
  const { items } = workspace(p);
  const here = new Set(check.requests.map((r) => r.id));
  /** Work the owner had read and that was sent again, or taken back, since. */
  const anew = new Set(
    (about?.requests ?? []).flatMap((id) => {
      const on = here.has(id) ? undefined : known.get(id)?.on;
      return on && items.get(on)?.stage !== "Done" ? [on] : [];
    }),
  );
  const fits = (tick: string) => {
    const view = check.requirements.find((one) => one.record.id === needOf(tick));
    const was = about?.requirements.find(({ id }) => id === view?.record.id)?.record;
    if (!view || !was || view.work.some((id) => anew.has(id))) return false;
    const { criteria, title, statement } = view.record;
    const n = Number(tick.slice(needOf(tick).length + 1));
    const text = (list: typeof criteria) => list.find((c) => c.n === n)?.text;
    return n
      ? text(criteria) !== undefined && text(criteria) === text(was.criteria)
      : !criteria.length && title === was.title && statement === was.statement;
  };
  const kept = unmet.filter(fits);
  const lost = unmet.length - kept.length;
  const asked = check.requirements.map((view) => view.record.id);
  const other =
    !!about &&
    (about.requirements.length !== asked.length ||
      about.requirements.some(({ id }) => !asked.includes(id)));
  const [only, ...others] = check.requirements;
  const boxless = !others.length && !only?.record.criteria.length;
  // A form that nothing is left to say in closes, or it would be about whatever is asked now.
  const shut = rest.form === "fail" && !kept.length && (lost > 0 || other || boxless);
  const goes = kept.length ? Object.entries(back).filter(([id]) => here.has(id)) : [];
  if (shut) delete rest.form;
  return {
    ...rest,
    ...(about ? { about } : {}),
    ...(kept.length ? { unmet: kept } : {}),
    ...(goes.length ? { back: Object.fromEntries(goes) } : {}),
    ...(lost ? { cleared: kept.length ? ("some" as const) : ("all" as const) } : {}),
  };
}

/** The words of a draft that go along from a piece to a whole, or back, by what they are for. */
const spoken = [["wrong", "bug"], ["followUps"]] as const;
const says = (d: Draft, fields: readonly (typeof spoken)[number][number][]) =>
  fields.some((field) => d[field]?.trim());

export class Drafts {
  private kept = new Map<string, Draft>();

  /** What is kept under an ID, without taking anything over. */
  peek(id: string) {
    return this.kept.get(id);
  }
  keep(id: string, draft: Draft) {
    const { cleared: _said, ...rest } = draft;
    if (blank(rest)) this.kept.delete(id);
    else this.kept.set(id, rest);
  }
  /** What is saved is no draft any more. */
  drop(ids: readonly string[]) {
    for (const id of ids) this.kept.delete(id);
  }

  /**
   * What the owner had typed for a question or a check, wherever it was kept: under any of its
   * requirements, for the same work asked whole or piece by piece, or for an earlier round of
   * a piece. It is kept for this check from then on, and nowhere else. `now` is what a pane has
   * that goes on with this check, also when that is no more than an open form.
   */
  of(p: Project, check: Check, now?: { request: string; draft: Draft }): Draft {
    if (now) this.kept.set(now.request, now.draft);
    const [r] = check.requests;
    if (check.requirements.length) return this.ofWhole(p, check);
    if (!r) return {};
    const before = carriedFrom(p, r, (id) => this.kept.has(id));
    if (before && !this.kept.has(r.id)) this.move(before, r.id);
    // While its requirement is asked whole, what was written for that stays there.
    const alone = checksOf(p).some(
      (one) => !one.requirements.length && one.requests.some(({ id }) => id === r.id),
    );
    if (r.kind === "verify" && alone) this.borrow(r.id, this.wholesOf(p, r));
    return this.kept.get(r.id) ?? {};
  }

  private ofWhole(p: Project, check: Check): Draft {
    const key = draftKey(check);
    const asked = new Set(check.requirements.map((view) => view.record.id));
    const others = new Set(
      checksOf(p).flatMap((one) =>
        one.requirements.flatMap(({ record: { id } }) => (asked.has(id) ? [] : [id])),
      ),
    );
    /** What a draft that split belongs to: what is ticked in it, not whichever half is opened first. */
    const elsewhere = ({ unmet = [] }: Draft) => {
      const ticked = unmet.map(needOf);
      return ticked.some((one) => asked.has(one))
        ? undefined
        : ticked.find((one) => others.has(one));
    };
    const mine = this.kept.get(key);
    const to = mine && elsewhere(mine);
    if (to) {
      const there = this.kept.get(to);
      this.kept.delete(key);
      this.kept.set(to, together(there ? [there, mine] : [mine]));
    }
    const found = [...this.kept].filter(
      ([id, draft]) =>
        (asked.has(id) || draft.about?.requirements.some((one) => asked.has(one.id))) &&
        !elsewhere(draft),
    );
    if (found.some(([id]) => id !== key)) {
      this.drop(found.map(([id]) => id));
      this.kept.set(key, together(found.map(([, draft]) => draft)));
    }
    this.borrow(
      key,
      check.requests.flatMap((r) => {
        const before = carriedFrom(p, r, (id) => this.kept.has(id));
        return [...(before ? [before] : []), r.id];
      }),
    );
    const draft = fitted(p, check, this.kept.get(key) ?? {});
    // From now on it is about this check, so another half of what it was about can't take it away.
    const { about } = draft;
    const here = about?.requirements.filter((one) => asked.has(one.id)) ?? [];
    this.keep(key, about ? { ...draft, about: { ...about, requirements: here } } : draft);
    return draft;
  }

  /** Where the words about a piece may be when it was asked in a check of whole requirements. */
  private wholesOf(p: Project, r: Request): string[] {
    const serves = [...requirements(p).values()].flatMap((view) =>
      view.work.includes(r.on) ? [view.record.id] : [],
    );
    return [...this.kept].flatMap(([id, { about }]) =>
      serves.includes(id) || about?.requests.includes(r.id) ? [id] : [],
    );
  }
  private move(from: string, to: string) {
    const draft = this.kept.get(from);
    this.kept.delete(from);
    if (draft) this.kept.set(to, draft);
  }
  /**
   * Moves the owner's words from other drafts to this one, where it has none of its own of that
   * kind. What they ticked stays, since that was about something else.
   */
  private borrow(to: string, from: readonly string[]) {
    for (const fields of spoken) {
      if (says(this.kept.get(to) ?? {}, fields)) continue;
      const having = from.filter((id) => id !== to && says(this.kept.get(id) ?? {}, fields));
      const taken = together(having.map((id) => this.kept.get(id) ?? {}));
      const words = Object.fromEntries(
        fields.flatMap((field) => (taken[field] ? [[field, taken[field]]] : [])),
      );
      if (!having.length) continue;
      this.keep(to, { ...this.kept.get(to), ...words });
      for (const id of having) {
        const left = { ...this.kept.get(id) };
        for (const field of fields) delete left[field];
        this.keep(id, left);
      }
    }
  }
}
