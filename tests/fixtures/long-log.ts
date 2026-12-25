import type { Project } from "../../packages/contracts";
import type { DiscussionEntry } from "../../packages/contracts/discussions";
import type { DiscussionShelf } from "../../packages/core/discussionReading";

/** A random number that is the same each time, so that a slow search can be looked at again. */
export function dice(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/**
 * A made-up project after years of work (B162): so many issues, with a description each, and so many
 * entries of its log, of which the others are notes. `accents` is how many of the texts aren't plain
 * ASCII, and `write` puts each in another script. Made without the rules of a write, which would take minutes.
 */
export function longLog({
  issues = 2_000,
  entries = 50_000,
  topics = 300,
  accents = 0.2,
  write = (text: string) => text,
} = {}) {
  const roll = dice(7);
  const some = (n: number) => Math.floor(roll() * n);
  const parts = "ka lo mi ter sun vra pel dox ni ga ru sto fen bil qua zor ay em un del".split(" ");
  const vocabulary = Array.from({ length: 4_000 }, () =>
    Array.from({ length: 1 + some(3) }, () => parts[some(parts.length)]).join(""),
  );
  /** Few words are used often, and most are rare, as in any writing. */
  const word = () => vocabulary[Math.floor(vocabulary.length * roll() ** 3)] ?? "ka";
  /** In one piece, as a text is that was read from the disk. */
  const text = (length: number) => {
    const out: string[] = [];
    for (let n = 0; n < length; n += out.at(-1)?.length ?? 0)
      out.push(`${word()}${roll() < 0.08 ? ".\n" : " "}`);
    return write(`${out.join("")}${roll() < accents ? "é …" : ""}`);
  };
  const at = (n: number) => new Date(Date.UTC(2024, 0, 1) + n * 900_000).toISOString();
  const fields = { title: "Long log", key: "LL" };
  const history: object[] = [
    { before: null, after: fields, revision: 1, actor: "Owner", at: at(1) },
  ];
  const items: { id: string; title: string }[] = [];
  const add = (work: object) => {
    const revision = history.length + 1;
    const by = roll() < 0.8 ? { actor: "Agent", agent: "Builder" } : { actor: "Owner" };
    history.push({ before: fields, after: fields, revision, ...by, at: at(revision), work });
  };
  const written = (type: string, item: object, more: object = {}) =>
    add({ type, item: { ...item, revision: history.length + 1 }, ...more });
  const make = () => {
    const item = {
      ...{ id: crypto.randomUUID(), kind: "Issue", title: text(60).replaceAll("\n", "") },
      ...{ description: text(900), stage: roll() < 0.7 ? "Done" : "To do", dependencies: [] },
      ...{ retests: [], lane: "Now", parent: null, lease: null },
    };
    items.push(item);
    written("create", item);
  };
  const each = Math.floor(entries / issues);
  while (history.length < entries)
    if (items.length < issues && history.length >= items.length * each) make();
    else written("progress", items[some(items.length)] as object, { note: text(80 + some(800)) });
  const p = { ...fields, id: crypto.randomUUID(), revision: history.length, history };
  const agent = { kind: "Agent", name: "Builder", grant: "g" };
  const talk = Array.from({ length: topics }, (_, i): DiscussionEntry[] => {
    const id = crypto.randomUUID();
    const mark = (n: number) => ({ revision: n, at: at(i * 100 + n), by: agent });
    return [
      {
        ...{ ...mark(1), id, type: "start", kind: "question", body: text(600), to: null },
        ...{ audience: "project", item: items[some(items.length)]?.id },
      },
      ...Array.from({ length: 9 }, (_, n) => ({
        ...{ ...mark(n + 2), id: crypto.randomUUID(), type: "reply", body: text(500), to: id },
      })),
    ] as DiscussionEntry[];
  });
  const shelf: DiscussionShelf = { discussions: () => talk };
  /** The same project after one more write, as Hub reads it again: another object, nothing kept. */
  const after = (project: Project, note: string): Project => {
    const { work } = project.history.at(-1) as { work: { item: object } };
    const revision = project.history.length + 1;
    const last = { before: fields, after: fields, revision, actor: "Owner", at: at(revision) };
    const entry = { ...last, work: { type: "comment", item: { ...work.item, revision }, note } };
    return { ...project, revision, history: [...project.history, entry] } as Project;
  };
  return { p: p as unknown as Project, shelf, vocabulary, after, items };
}
