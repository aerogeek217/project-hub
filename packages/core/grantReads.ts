import type { Project } from "../contracts";
import type { Grant } from "../contracts/clients";
import type { Item } from "../contracts/work";
import { type DiscussionShelf, ownOnly, readable } from "./discussionReading";
import { messageLink } from "./discussions";
import type { Place, Thread } from "./discussionTools";
import { brief } from "./index";
import { standsOn } from "./issueTalk";
import { formatKey, itemKeys, itemNumbers, prefixesOf } from "./keys";
import { type Notes, wholeNotes } from "./notes";
import { isPlan } from "./plans";
import { type Request, requests } from "./requests";
import { type RequirementView, requirementKey, requirements, withChange } from "./requirements";
import { type Findable, type Passage, shortened } from "./searching";
import { agentTasks, takenIn } from "./tiers";
import type { Standing } from "./triageSays";
import { putAway } from "./undo";
import { workspace } from "./work";

/*
 * What a grant may read in a project it is for (B162, ADR 0084). `texts` is what is written in and
 * on work, requirements and requests: `inspect`, `requests`, `requirements` with an ID and `feed`
 * ask for it too. Without it a grant reads titles, holds and discussions, and only of the last does
 * it hear when they were written: the time of the others would say when something changed that it
 * doesn't read. A key that reads in the cloud has the texts of items and requirements, and not what
 * waits for an answer or what is new (B105). `documents` are what the owner keeps beside the work, which only `project` gives.
 * No other list says what an agent may find, and which discussions it reads is for `readable` to
 * say, as for every other tool.
 */
export const mayRead = ({ write, full, reads }: Pick<Grant, "write" | "full" | "reads">) => ({
  texts: write || !!reads,
  documents: write && !!full,
});
type Reads = ReturnType<typeof mayRead>;
const add = <K, V>(all: Map<K, V[]>, key: K, one: V) => {
  const some = all.get(key);
  if (some) some.push(one);
  else all.set(key, [one]);
};

/** What is written in a discussion: its messages, how it ended and why it was opened again. */
function said({ d }: Thread): Passage[] {
  return [
    ...d.messages.map(({ id, body: text, at }) => ({
      ...{ text, at },
      ref: { in: "message", link: messageLink(d.id, id) },
    })),
    ...d.resolutions.flatMap(({ id, text, rationale, at, ended }) => {
      const link = messageLink(d.id, id);
      return [
        { text, at, ref: { in: "outcome", link } },
        { text: rationale, at, ref: { in: "outcome", link } },
        ...(ended?.reason
          ? [{ text: ended.reason, at: ended.at, ref: { in: "reopened", link } }]
          : []),
      ];
    }),
  ];
}

type Dated = { item: Item; title: string; description: string; hold: string };
/** Each item with when its texts were written, if the reader may know, and the notes on it. */
function written(
  p: Project,
  reads: Reads,
  asked: ReadonlyMap<string, Request>,
  { notes: read }: { notes: Notes },
) {
  const items = new Map<string, Dated>();
  const notes = new Map<string, Passage[]>();
  // Every word of every note is looked at, so those that are cut are read for each search (B160).
  const noteOf = wholeNotes(p, reads.texts ? p.history : [], read);
  for (const entry of p.history) {
    const { work, at: when, revision } = entry;
    if (!work || !("item" in work)) continue;
    const { item, type } = work;
    const at = reads.texts ? when : "";
    const was = items.get(item.id);
    items.set(item.id, {
      item,
      title: was && was.item.title === item.title ? was.title : at,
      description: was && was.item.description === item.description ? was.description : at,
      hold: was && was.item.hold === item.hold ? was.hold : at,
    });
    const note = reads.texts && noteOf(entry);
    if (!note) continue;
    // What is asked of the owner, and their answer, are found as a question of its own.
    const on = type === "ask" ? work.raise : type === "answer" ? work.resolve?.[0] : undefined;
    if (on && asked.get(on.id)?.kind === "decide") continue;
    add(notes, item.id, { text: note, at, ref: { in: type, revision } });
  }
  return { items, notes };
}
/** What a review or a check says beside its note, which only `requests` gives. */
function delivered({ id, at, raise }: Request): Passage[] {
  const { criteria = [], candidate: _, ...texts } = raise.verify ?? {};
  return [
    ...Object.values(texts),
    ...criteria.map(({ evidence }) => evidence),
    raise.review?.what,
  ].flatMap((text) => (text ? [{ text, at, ref: { in: "review", request: id } }] : []));
}
/** A question for the owner, or what they decided. */
function question(p: Project, r: Request, key: (id: string) => string): Findable[] {
  const { decide } = r.raise;
  if (!decide) return [];
  const { question, why, options, fallback } = decide;
  const s = r.resolution;
  const text = (text: string | undefined, where: string, at = r.at): Passage[] =>
    text ? [{ text, at, ref: { in: where } }] : [];
  const doc = s?.decision ? workspace(p).documents.get(s.decision) : undefined;
  const choice = s?.choice === undefined ? undefined : options[s.choice]?.title;
  const answer = choice ?? s?.note;
  return [
    {
      ...{ of: { item: r.on }, asks: true },
      names: [r.id],
      title: { text: question, at: r.at },
      passages: [
        ...text(why, "question"),
        ...text(r.note, "question"),
        ...options.flatMap((o) =>
          [o.title, o.for, o.against, o.effort].flatMap((one) => text(one, "option")),
        ),
        ...text(fallback, "default"),
        ...text(s?.note, "answer", s?.at),
        ...text(doc?.title, "decision", p.history[(doc?.revision ?? 0) - 1]?.at),
        ...text(doc?.body, "decision", p.history[(doc?.revision ?? 0) - 1]?.at),
      ],
      row: () => ({
        request: r.id,
        on: key(r.on),
        title: shortened(question),
        kind: s?.outcome === "answered" ? "Decision" : isPlan(r) ? "Plan" : "Question",
        status: s?.outcome ?? "open",
        ...(answer ? { answer: shortened(answer) } : {}),
      }),
    },
  ];
}
function requirement(
  p: Project,
  view: RequirementView,
  reads: Reads,
  prefixes: readonly string[],
): Findable {
  const { record, proposal } = view;
  const since = reads.texts ? (p.history[view.wording - 1]?.at ?? "") : "";
  const text = (text: string | undefined, where: string, at = since): Passage[] =>
    text ? [{ text, at, ref: { in: where } }] : [];
  const next = record.pending ? withChange(view) : record;
  const has = new Set([record.title, record.statement, ...record.criteria.map((c) => c.text)]);
  const proposed = [next.title, next.statement, ...next.criteria.map((c) => c.text)];
  return {
    of: { requirement: record.id },
    names: [
      ...(record.ref ? [record.ref] : []),
      ...prefixes.map((prefix) => `${prefix}-R${view.number}`),
      record.id,
      requirementKey(p, view),
    ],
    title: { text: record.title, at: since },
    passages: reads.texts
      ? [
          ...text(record.statement, "statement"),
          ...record.criteria.flatMap((c) => text(c.text, "criteria")),
          ...text(proposal?.why, "proposal", proposal?.at),
          ...proposed.flatMap((one) => (has.has(one) ? [] : text(one, "proposal", proposal?.at))),
        ]
      : [],
    row: () => ({
      key: requirementKey(p, view),
      ...(p.key || record.ref ? {} : { id: record.id }),
      title: shortened(record.title),
      kind: "Requirement",
      status: view.status,
    }),
  };
}

/**
 * Everything in a project that a grant may read, each thing with its texts, as a search looks
 * through them. What was written on an issue is with the issue it shows on now, as in `inspect`.
 * An answer that the owner took back isn't here, and nor is what it had made, until someone brings
 * that back (B166). Without a `name` it is the owner who searches (PH-107). `talkFailed` says that Hub couldn't read some of the discussions, so none of
 * those is here.
 */
export function findable(
  db: DiscussionShelf & { notes: Notes },
  p: Project,
  grant: Pick<Grant, "write" | "full" | "reads"> & { name: string | null },
  o: { place: Place; standing: (item: Item) => Standing | undefined },
): { things: Findable[]; talkFailed: boolean } {
  const reads = mayRead(grant);
  const asked = requests(p);
  const { items, notes } = written(p, reads, asked, db);
  const keys = itemKeys(p);
  const numbers = itemNumbers(p);
  const prefixes = prefixesOf(p);
  const tasks = agentTasks(p);
  const key = (id: string) => keys.get(id) ?? id.slice(0, 8);
  const away = putAway(p);

  let threads: Thread[] = [];
  let talkFailed = false;
  try {
    threads = readable(db, p.id, grant.name);
  } catch {
    // Something of another project may be in the way, which is no reason to leave out its own.
    talkFailed = true;
    try {
      threads = readable(ownOnly(db), p.id, grant.name);
    } catch {}
  }
  const elsewhere: Findable[] = [];
  for (const t of threads) {
    const { d } = t;
    const about = t.project || !d.about ? undefined : standsOn(p, d.about)?.id;
    const on = about && !away.has(about) ? about : undefined;
    const link = messageLink(d.id, d.messages[0]?.id ?? d.id);
    const subject = { text: d.subject, at: d.at };
    if (on) {
      if (d.named) add(notes, on, { ...subject, ref: { in: "message", link } });
      for (const one of said(t)) add(notes, on, one);
    } else
      elsewhere.push({
        of: { topic: d.id },
        names: [d.id],
        title: subject,
        passages: said(t),
        row: () => ({
          title: shortened(d.subject),
          kind: "Discussion",
          ...(t.project ? { from: shortened(o.place(t.home).title, 60) } : {}),
          link,
        }),
      });
  }
  if (reads.texts)
    for (const r of asked.values()) for (const one of delivered(r)) add(notes, r.on, one);

  const kept = [...items.values()].filter(({ item }) => !away.has(item.id));
  const work = kept.map(({ item, ...at }): Findable => {
    const { id, title, description, hold, assignment } = item;
    const texts: Passage[] = notes.get(id) ?? [];
    if (reads.texts) {
      if (description)
        texts.push({ text: description, at: at.description, ref: { in: "description" } });
      if (assignment)
        for (const text of [assignment.objective, assignment.verification])
          texts.push({ text, at: assignment.assigned, ref: { in: "assignment" } });
    }
    if (hold) texts.push({ text: hold, at: at.hold, ref: { in: "hold" } });
    return {
      of: { item: id },
      names: [...prefixes.map((one) => formatKey(one, numbers.get(id), id)), id, key(id)],
      title: { text: title, at: at.title },
      passages: texts,
      row: () => {
        const aside = takenIn(item) ? undefined : o.standing(item);
        const task = tasks.has(id) && item.parent;
        return {
          key: key(id),
          ...(p.key ? {} : { id }),
          title: shortened(title),
          kind: item.kind,
          stage: item.stage,
          ...(takenIn(item) ? {} : { triage: aside?.state ?? "dropped" }),
          ...(aside?.into ? { into: aside.into } : {}),
          ...(task ? { taskOf: key(task) } : {}),
        };
      },
    };
  });

  const views = [...requirements(p).values()].filter(({ record }) => !away.has(record.id));
  const serves = views.map((view) => requirement(p, view, reads, prefixes));
  if (reads.texts && views.length) {
    const place = new Map(views.map((view, i) => [view.record.id, { view, texts: serves[i] }]));
    for (const { work, at, revision } of p.history) {
      if (work?.type !== "requirement" || !work.note) continue;
      const { view, texts } = place.get(work.requirement.id) ?? {};
      // `requirements` has the last check whole, and `feed` the start of any other note.
      const last = revision === (view?.checked ?? view?.failed)?.revision;
      const text = last ? work.note : brief(work.note).note;
      if (texts)
        texts.passages = [...texts.passages, { text, at, ref: { in: last ? "check" : "note" } }];
    }
  }

  const known = new Set([...asked.values()].map((r) => r.resolution?.decision));
  const documents = reads.documents ? [...workspace(p).documents.values()] : [];
  return {
    talkFailed,
    things: [
      ...work,
      ...serves,
      ...(reads.texts ? [...asked.values()].flatMap((r) => question(p, r, key)) : []),
      ...elsewhere,
      ...documents
        .filter((doc) => !known.has(doc.id))
        .map((doc): Findable => {
          const at = p.history[doc.revision - 1]?.at ?? "";
          return {
            of: { document: doc.id },
            names: [doc.id],
            title: { text: doc.title, at },
            passages: [{ text: doc.body, at, ref: { in: "document" } }],
            row: () => ({
              document: doc.id,
              title: shortened(doc.title),
              kind: doc.kind === "Decision" ? "Decision" : `${doc.kind} document`,
            }),
          };
        }),
    ],
  };
}
