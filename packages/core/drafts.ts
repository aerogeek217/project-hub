import type { Project } from "../contracts";
import { carriedFrom, cleaned, type Draft, type Went } from "./answers";
import { type Check, checksOf, needName } from "./checks";
import { isPlan } from "./plans";
import { listed, type Request, requests } from "./requests";
import { requirements } from "./requirements";
import { doneAnew } from "./wholeCheck";
import { workspace } from "./work";

/**
 * What the owner has typed or ticked and not sent yet (ADR 0044, B60, B62), in the window's
 * memory only. A draft goes where its work is asked: when requirements join or split, or a
 * piece becomes part of a whole, it moves there and leaves nothing behind that could turn up
 * later. A tick stays only while it says what it said when the owner made it. What an answer
 * on its way says stays where it is: it is sent, unless the owner takes that back.
 */

/** Whether a draft holds nothing the owner would miss. */
export const blank = (d: Draft) =>
  d.choice === undefined &&
  !d.other &&
  !d.noReply &&
  !d.leave?.length &&
  !d.unmet?.length &&
  !Object.keys(d.back ?? {}).length &&
  ![d.why, d.followUps, d.wrong, d.bug, d.reply].some((text) => text?.trim());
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
  const reply = joined(
    all.map((d) => d.reply),
    "\n\n",
  );
  const form = all.find((d) => d.form === "fail")?.form ?? all.find((d) => d.form)?.form;
  const bug = all.find((d) => d.bug?.trim())?.bug;
  const went = all.find((d) => d.went)?.went;
  const read = all.flatMap((d) => d.about ?? []);
  return {
    ...(form ? { form } : {}),
    ...(unmet.length ? { unmet } : {}),
    ...(leave.length ? { leave } : {}),
    ...(went && !wrong && !bug && !followUps && !reply ? { went } : {}),
    ...(wrong ? { wrong } : {}),
    ...(bug ? { bug } : {}),
    ...(followUps ? { followUps } : {}),
    ...(reply ? { reply, replyTo: list((d) => (d.reply?.trim() ? d.replyTo : [])) } : {}),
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
  const anew = new Set([
    ...(about?.requests ?? []).flatMap((id) => {
      const on = here.has(id) ? undefined : known.get(id)?.on;
      return on && items.get(on)?.stage !== "Done" ? [on] : [];
    }),
    ...(about?.requirements ?? []).flatMap((one) => doneAnew(p, one)),
  ]);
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
const spoken = [["wrong", "bug"], ["followUps"], ["reply"]] as const;
/** What says which questions an answer was for goes along with it. */
const besides = ["replyTo", "noReply"] as const;
const says = (d: Draft, fields: readonly (typeof spoken)[number][number][]) =>
  fields.some((field) => d[field]?.trim());
const worded = (d: Draft) => says(d, spoken.flat());

/** Where what the owner ticked and wrote went when their check split: "What you wrote is with PS-R1 now." */
export function splitWords(p: Project, { ticks, words }: Went): string {
  const known = requirements(p);
  const name = (ids: readonly string[]) =>
    listed(
      ids.flatMap((id) => {
        const view = known.get(id);
        return view ? [needName(p, view)] : [];
      }),
    );
  if (ticks?.all && words && ticks.to.join() === words)
    return `What you selected and wrote has moved to ${name([words])}.`;
  return [
    ...(ticks
      ? [`${ticks.all ? "What" : "Some of what"} you selected has moved to ${name(ticks.to)}.`]
      : []),
    ...(words ? [`What you wrote has moved to ${name([words])}.`] : []),
  ].join(" ");
}

/**
 * What became of ticks and words that are no longer in a check, a line each: what is cleared
 * and what went to another check. `wrote` says that the owner's words are here still. When some
 * ticks went and others are cleared, one line says both, or each would seem to tell of them all.
 */
export function goneWords(
  p: Project,
  { cleared, went }: Pick<Draft, "cleared" | "went">,
  wrote = false,
): string[] {
  const why = "because it was about something that has changed.";
  const kept = wrote ? " What you wrote is still here." : "";
  const { ticks, words } = went ?? {};
  if (!cleared) return went ? [splitWords(p, went)] : [];
  if (!ticks)
    return [
      `${cleared === "all" ? "What" : "Some of what"} you selected was cleared ${why}${kept}`,
      ...(words ? [splitWords(p, { words })] : []),
    ];
  const some = splitWords(p, { ticks: { ...ticks, all: false } }).replace(/\.$/, "");
  return [
    `${some}${cleared === "all" ? ". The rest was cleared" : ", and some was cleared"} ${why}${kept}`,
    ...(words ? [splitWords(p, { words })] : []),
  ];
}

/** All the owner wrote for a request that is gone, to read and copy: the title they gave a bug as well. */
export function keptWords(draft: Draft) {
  const [why, wrong, bug, followUps, reply] = [
    draft.why,
    draft.wrong,
    draft.bug,
    draft.followUps,
    draft.reply,
  ].map((one) => cleaned(one ?? ""));
  return [why, wrong, bug && `Bug title: ${bug}`, followUps, reply].filter(Boolean).join("\n\n");
}

export class Drafts {
  private kept = new Map<string, Draft>();
  private readonly panes = new Map<string, Set<(draft: Draft) => void>>();
  /**
   * `sent` says whether an answer about a request or a requirement is on its way. `taken` hears of
   * each one whose words went elsewhere, so that a refused answer isn't sent again besides.
   */
  constructor(
    private sent: (id: string) => boolean = () => false,
    private taken: (id: string) => void = () => {},
  ) {}

  /** What is kept under an ID, without taking anything over. */
  peek(id: string) {
    return this.kept.get(id);
  }
  /** Tells a pane what is typed for the same in another one, such as the Inbox and an issue's panel. */
  follow(id: string, hear: (draft: Draft) => void) {
    const all = this.panes.get(id) ?? new Set();
    this.panes.set(id, all.add(hear));
    return () => {
      all.delete(hear);
      if (!all.size && this.panes.get(id) === all) this.panes.delete(id);
    };
  }
  /** `from` is the pane it was typed in, which has it already. */
  keep(id: string, draft: Draft, from?: (draft: Draft) => void) {
    for (const hear of this.panes.get(id) ?? []) if (hear !== from) hear(draft);
    const { cleared: _said, went, ...rest } = draft;
    if (blank(rest)) this.kept.delete(id);
    // Where the words went is told for as long as there are no others here.
    else if (went?.words && !worded(rest))
      this.kept.set(id, { ...rest, went: { words: went.words } });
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
    if (this.sent(r.id)) return this.kept.get(r.id) ?? {};
    const before = carriedFrom(p, r, (id) => this.kept.has(id));
    if (before && !this.kept.has(r.id)) {
      this.move(before, r.id);
      const moved = this.kept.get(r.id);
      // It is about a plan they haven't read yet, so the pane says that it isn't about this one.
      if (moved?.why?.trim() && isPlan(r)) this.kept.set(r.id, { ...moved, earlier: true });
    }
    // While its requirement is asked whole, what was written for that stays there.
    const alone = checksOf(p).some(
      (one) => !one.requirements.length && one.requests.some(({ id }) => id === r.id),
    );
    if (r.kind === "verify" && alone) this.borrow(r.id, this.wholesOf(p, r));
    return this.kept.get(r.id) ?? {};
  }

  private ofWhole(p: Project, check: Check): Draft {
    const key = draftKey(check);
    // While it is being answered nothing goes in or out, so Undo gives back what was there. All
    // of it was sent, so nothing is said to be cleared.
    if (this.sent(key)) {
      const { cleared: _sent, ...draft } = fitted(p, check, this.kept.get(key) ?? {});
      return draft;
    }
    const asked = new Set(check.requirements.map((view) => view.record.id));
    /** The other requirements the owner can answer now, each with what its check goes by. */
    const elsewhere = new Map(
      checksOf(p).flatMap((one) =>
        one.requirements.flatMap(({ record: { id } }) =>
          asked.has(id) || this.sent(draftKey(one)) ? [] : [[id, draftKey(one)] as const],
        ),
      ),
    );
    const mine = (id: string, { about }: Draft) =>
      !this.sent(id) && (asked.has(id) || !!about?.requirements.some((one) => asked.has(one.id)));
    const gone = this.part(check, elsewhere, mine);
    // One that is ticked only for what is asked elsewhere belongs there.
    const found = [...this.kept].filter(
      ([id, draft]) => mine(id, draft) && !draft.unmet?.some((tick) => elsewhere.has(needOf(tick))),
    );
    if (found.some(([id]) => id !== key)) {
      this.drop(found.map(([id]) => id));
      this.kept.set(key, together(found.map(([, draft]) => draft)));
      for (const [id] of found) if (id !== key) this.taken(id);
    }
    this.borrow(
      key,
      check.requests.flatMap((r) => {
        const before = carriedFrom(p, r, (id) => this.kept.has(id));
        return [...(before ? [before] : []), ...(this.sent(r.id) ? [] : [r.id])];
      }),
    );
    const { went: told, ...draft } = fitted(p, check, this.kept.get(key) ?? {});
    // From now on it is about this check, so another half of what it was about can't take it away.
    const { about } = draft;
    const here = about?.requirements.filter((one) => asked.has(one.id)) ?? [];
    const at = worded(draft) ? undefined : told?.words;
    const words: Went = at && !asked.has(at) ? { words: at } : {};
    this.keep(key, {
      ...draft,
      ...(about ? { about: { ...about, requirements: here } } : {}),
      went: words,
    });
    const went = { ...words, ...gone };
    return Object.keys(went).length ? { ...draft, went } : draft;
  }

  /**
   * Parts each draft about these requirements that has ticks on ones another check asks about
   * now, by `elsewhere`. A tick goes where its requirement is asked. What the owner wrote stays
   * whole and in one place, or it would come back once it was sent: here when something they
   * ticked is asked here, and else with the first that is asked. Says what this check lost.
   */
  private part(
    check: Check,
    elsewhere: ReadonlyMap<string, string>,
    mine: (id: string, draft: Draft) => boolean,
  ): Went {
    const key = draftKey(check);
    const asked = (id: string) => check.requirements.some((view) => view.record.id === id);
    const to = new Set<string>();
    let all = true;
    let words: string | undefined;
    for (const [id, draft] of [...this.kept]) {
      const { unmet = [], about } = draft;
      const away = unmet.filter((tick) => elsewhere.has(needOf(tick)));
      const [first] = away;
      const here = unmet.some((tick) => asked(needOf(tick)));
      if (!first || !mine(id, draft) || (!here && !asked(id))) continue;
      const home = here ? key : (elsewhere.get(needOf(first)) ?? key);
      const parts = new Map([[home, unmet.filter((tick) => !away.includes(tick))]]);
      for (const tick of away) {
        const at = elsewhere.get(needOf(tick)) ?? key;
        parts.set(at, [...(parts.get(at) ?? []), tick]);
      }
      this.kept.delete(id);
      this.taken(id);
      for (const [at, ticks] of parts) {
        const wordless = { ...draft };
        for (const field of [...spoken.flat(), ...besides]) delete wordless[field];
        const one: Draft = {
          ...(at === home ? draft : wordless),
          ...(at !== home && worded(draft) ? { went: { words: home } } : {}),
          unmet: ticks,
          ...(about && at !== key
            ? {
                about: {
                  ...about,
                  requirements: about.requirements.filter((r) => elsewhere.get(r.id) === at),
                },
              }
            : {}),
        };
        const there = this.kept.get(at);
        this.kept.set(at, there ? together([there, one]) : one);
      }
      if (!asked(id)) continue;
      for (const tick of away) to.add(needOf(tick));
      if (here) all = false;
      else if (worded(draft)) words = home;
    }
    return { ...(to.size ? { ticks: { all, to: [...to] } } : {}), ...(words ? { words } : {}) };
  }

  /**
   * Where the words about a piece may be when it was asked in a check of whole requirements. One
   * that is still asked whole keeps its own, also when this piece is no longer part of it.
   */
  private wholesOf(p: Project, r: Request): string[] {
    const serves = [...requirements(p).values()].flatMap((view) =>
      view.work.includes(r.on) ? [view.record.id] : [],
    );
    const asked = new Set(
      checksOf(p).flatMap((one) => one.requirements.map((view) => view.record.id)),
    );
    return [...this.kept].flatMap(([id, { about }]) => {
      const whole = [id, ...(about?.requirements.map((one) => one.id) ?? [])];
      if (this.sent(id) || whole.some((one) => asked.has(one))) return [];
      return serves.includes(id) || about?.requests.includes(r.id) ? [id] : [];
    });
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
      const moved: readonly (keyof Draft)[] = says(taken, ["reply"])
        ? [...fields, ...besides]
        : fields;
      const words = Object.fromEntries(
        moved.flatMap((field) => (taken[field] ? [[field, taken[field]]] : [])),
      );
      if (!having.length) continue;
      this.keep(to, { ...this.kept.get(to), ...words });
      for (const id of having) {
        const left = { ...this.kept.get(id) };
        for (const field of moved) delete left[field];
        this.keep(id, left);
        this.taken(id);
      }
    }
  }
}
