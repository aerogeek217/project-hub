import { type DiscussionEntry, discussionEntry } from "../../packages/contracts/discussions";
import { Conflict } from "../../packages/core";
import { messageFrom, textOf } from "../../packages/core/arriving";
import type { AlertAcknowledgement, Owner } from "../../packages/core/clients";
import type { DiscussionShelf } from "../../packages/core/discussionReading";
import type { HeardBack, SaidBack } from "../../packages/core/hearsBack";
import { chained } from "../../packages/platform/signing";
import { limits } from "./limits";
import { Damaged, jsonOf, Refused, sealOf } from "./log";
import { Full, type Meter } from "./meter";
import { Pack } from "./pack";
import { weigh } from "./weigh";

/*
 * What is said in one project on the server (B105, ADR 0096): its topics, what each reader was given
 * of them, who follows or mutes which, what an agent has dealt with, and what each key was told of
 * answers the owner took back. It stands beside the history and doesn't count in the project's
 * revision, as on a computer (ADR 0052). What core asks of it is in `DiscussionShelf`. A topic is
 * never shared with another project here.
 *
 * The rules ask for nearly all of it with each claim and each report, so it's in memory once
 * somebody asked, and packed on the disk (pack.ts): messages in one table, and in another what
 * readers were given and did. There each line says what happened, and a later one counts.
 */
/** What a session was given matters while it runs, and a computer keeps it as long. */
const sessionsKept = 30 * 24 * 60 * 60 * 1000;
/** So many lines are about sessions that are long over before the others are written anew. */
const overMost = 256;
/** A message, and the row it's in, where the command is that it came with. */
type Said = { request: string; topic: string; entry: DiscussionEntry; row: number };
export type Write = { request: string; topic: string; entry: DiscussionEntry; command: string };
/** How many messages there are, and the chain of them, as the project's head has it. */
export type SaidTo = { said: number; saidChain: string };
type Given = { entry: string; reader: string; topic: string; revision: number; at: string };
type Watched = { topic: string; how: "follow" | "mute"; revision: number };
/** Which agent dealt with something and when, and with which key and in which session. */
type By = { agent: string; client: string; at: string };
type Dealt = By & { request: string; event: number };
type DealtAlert = By & { request: string; item: string; event: string };
/** What happened with a reader, as a line. */
type Line =
  | ["given", reader: string, at: string, all: [entry: string, topic: string, revision: number][]]
  | ["watch", topic: string, reader: string, how: Watched["how"] | null, revision: number]
  | ["dealt", request: string, event: number, by: By]
  | ["alert", request: string, by: By, all: [item: string, event: string][]];
type Readers = {
  /** By reader and then by message. */
  given: Map<string, Map<string, Given>>;
  watched: Map<string, Map<string, Watched>>;
  /** By event and agent, whose newest word counts. */
  dealt: Map<string, Dealt>;
  alerts: Map<string, DealtAlert>;
  /** Every request that wrote one of these and still counts. */
  requests: Set<string>;
};
const bytes = (text: string) => Buffer.byteLength(text);
const isSession = (reader: string) => reader.startsWith("session:");
/** The key of a session, from how `sessionKey` in core names one. */
const keyOf = (reader: string) => reader.slice("session:".length).split("/")[0] ?? "";
const later = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const mentions = "mentions@";
/** What a line about readers takes of the memory. Each message somebody was given is one there. */
function weightOf(line: Line): number {
  const all = line[0] === "given" ? line[3] : line[0] === "alert" ? line[3] : [];
  return 150 + weigh(line) + 100 * all.length;
}
/** Puts one line on top of what the ones before it say. */
function reads(to: Readers, line: Line) {
  const [kind] = line;
  if (kind === "given") {
    const [, reader, at, all] = line;
    const had = to.given.get(reader) ?? new Map<string, Given>();
    for (const [entry, topic, revision] of all)
      if (!had.has(entry)) had.set(entry, { entry, reader, topic, revision, at });
    to.given.set(reader, had);
  } else if (kind === "watch") {
    const [, topic, reader, how, revision] = line;
    const had = to.watched.get(reader) ?? new Map<string, Watched>();
    if (how) had.set(topic, { topic, how, revision });
    else had.delete(topic);
    to.watched.set(reader, had);
  } else if (kind === "dealt") {
    const [, request, event, by] = line;
    const key = `${event} ${by.agent}`;
    const had = to.dealt.get(key);
    if (had) to.requests.delete(had.request);
    to.dealt.set(key, { request, event, ...by });
    to.requests.add(request);
  } else if (kind === "alert") {
    const [, request, by, all] = line;
    for (const [item, event] of all)
      to.alerts.set(JSON.stringify([item, event, by.agent]), { request, item, event, ...by });
    to.requests.add(request);
  } else throw new Damaged("What a reader did is of a kind that nobody knows");
}

/**
 * A message that a computer sent, or why it can't be one of a project here. The command it came with
 * stays on that computer, so none counts as the same one here.
 */
function messageIn(text: string, n: number): Write & { text: string } {
  const { topic, entry } = messageFrom(text, n);
  return { request: entry.id, topic, entry, command: "", text };
}

export class Talk {
  readonly #at: Meter;
  readonly #id: string;
  readonly #messages: Pack;
  readonly #lines: Pack;
  /** Every message in the order in which it came, once somebody asked. */
  #said: Said[] | undefined;
  #topics: Map<string, DiscussionEntry[]> | undefined;
  #readers: Readers | undefined;
  /** What happened in this call and isn't written yet. */
  #waits: Line[] = [];
  /** What each of the two takes of the memory. */
  #weight = { said: 0, readers: 0 };
  /** How many lines are about sessions that are over, and how many there are. */
  #over = { over: 0, all: 0 };
  /** Of each session, when it was last given something, in how many lines, and what they take. */
  #sessions = new Map<string, { last: string; lines: number; weight: number }>();
  /** Whether this call paid for writing all of them anew. */
  #renews = false;
  /** What `receipts` gives and what any session was given, until somebody was given more. */
  #receipts: Given[] | undefined;
  #heard: Set<string> | undefined;
  #open = false;
  /** What its tables begin with, while it's in a copy that takes the place of another one. */
  readonly #in: string;
  constructor(at: Meter, id: string, beside = "") {
    this.#at = at;
    this.#id = id;
    this.#in = beside;
    this.#messages = new Pack(at, "messages", beside);
    this.#lines = new Pack(at, "readers", beside);
  }
  /** Its tables. Only a project whose copy is complete gets them. */
  open() {
    if (this.#open) return;
    const there = this.#at.run("SELECT name FROM sqlite_master WHERE type='table'");
    const has = new Set(there.map(({ name }) => String(name)));
    if (!has.has(`${this.#in}readers`))
      this.#at.once(() => {
        this.#messages.make();
        this.#lines.make();
        this.#at.run(
          `CREATE TABLE IF NOT EXISTS ${this.#in}taken_back(access TEXT PRIMARY KEY,told TEXT NOT NULL) STRICT`,
        );
        if (!this.#in && has.has("said")) this.#packs();
      });
    this.#open = true;
  }
  /** Its tables are gone, with the project's. */
  shuts() {
    this.forget();
    this.#open = false;
  }
  /** What was a row for each message and each reader before is packed, once for a project. */
  #packs() {
    const all = (sql: string) => this.#at.run(sql);
    const said = all("SELECT * FROM said ORDER BY place");
    for (const row of said) {
      const { request, topic, revision, record, command } = row;
      if (row.seal !== sealOf(String(request), JSON.stringify([topic, revision, record, command])))
        throw new Damaged("A message isn't what was written");
    }
    this.#messages.add(
      said.map((row) => [row.request, row.topic, jsonOf(String(row.record)), row.command]),
    );
    this.#lines.add([
      ...all("SELECT * FROM given ORDER BY at,entry,reader").map((row) => [
        ...["given", row.reader, row.at],
        [[row.entry, row.topic, row.revision]],
      ]),
      ...all("SELECT * FROM watched").map((row) => [
        ...["watch", row.topic, row.reader, row.how, row.revision],
      ]),
      ...all("SELECT * FROM dealt").map((row) => [
        ...["dealt", row.request, row.event],
        { agent: row.agent, client: row.client, at: row.at },
      ]),
      ...all("SELECT * FROM dealt_alert").map((row) => [
        ...["alert", row.request],
        { agent: row.agent, client: row.client, at: row.at },
        [[row.item, row.event]],
      ]),
    ]);
    // What was in the last one matters for three minutes (again.ts).
    for (const table of ["said", "given", "watched", "dealt", "dealt_alert", "lately"])
      this.#at.run(`DROP TABLE IF EXISTS ${table}`);
  }
  /** What it takes of the memory while it's there. */
  get weight(): number {
    return this.#weight.said + this.#weight.readers;
  }
  /** How many rows are read when somebody asks for what isn't in memory yet. */
  costs(): number {
    this.open();
    return (this.#said ? 0 : this.#messages.size()) + (this.#readers ? 0 : this.#lines.size()) + 4;
  }
  /** After a write that failed, what is in memory may not be what is stored. */
  forget() {
    this.#said = undefined;
    this.#topics = undefined;
    this.#readers = undefined;
    this.#receipts = undefined;
    this.#heard = undefined;
    this.#waits = [];
    this.#sessions = new Map();
    this.#renews = false;
    this.#weight = { said: 0, readers: 0 };
    this.#messages.forget();
    this.#lines.forget();
  }

  #all(): Said[] {
    this.open();
    if (this.#said) return this.#said;
    this.#at.expects(this.costs());
    const said: Said[] = [];
    const topics = new Map<string, DiscussionEntry[]>();
    let weight = 0;
    for (const { line, n: row } of this.#messages.all()) {
      const [request, topic, record] = Array.isArray(line) ? line : [];
      const { data: entry } = discussionEntry.safeParse(record);
      const before = topics.get(topic) ?? [];
      if (typeof request !== "string" || entry?.revision !== before.length + 1)
        throw new Damaged("A message isn't what was written");
      before.push(entry);
      topics.set(topic, before);
      said.push({ request, topic, entry, row });
      weight += weigh([request, topic, record]);
    }
    this.#weight.said = weight;
    this.#topics = topics;
    this.#said = said;
    return said;
  }
  /** What readers were given and did. What sessions were given that are long over isn't in it. */
  #read(): Readers {
    this.open();
    if (this.#readers) return this.#readers;
    this.#at.expects(this.costs());
    const to: Readers = {
      ...{ given: new Map(), watched: new Map(), dealt: new Map(), alerts: new Map() },
      requests: new Set(),
    };
    this.#weight.readers = 0;
    this.#over = { over: 0, all: 0 };
    this.#sessions = new Map();
    for (const { line } of this.#lines.all()) {
      this.#takes(to, line as Line);
      this.#over.all++;
    }
    const since = new Date(Date.now() - sessionsKept).toISOString();
    for (const [reader, { last }] of this.#sessions) if (last < since) this.#leaves(to, reader);
    for (const key of new Set([...this.#sessions.keys()].map(keyOf))) this.#fits(to, key);
    this.#readers = to;
    return to;
  }
  /** Puts one more line on top, with what it takes. */
  #takes(to: Readers, line: Line) {
    reads(to, line);
    const weight = weightOf(line);
    this.#weight.readers += weight;
    const [kind, reader, at] = line;
    if (kind !== "given" || !isSession(reader)) return;
    const had = this.#sessions.get(reader) ?? { last: "", lines: 0, weight: 0 };
    const last = later(at, had.last) > 0 ? at : had.last;
    this.#sessions.set(reader, { last, lines: had.lines + 1, weight: had.weight + weight });
  }
  /** Forgets what a session was given. Its lines stay on the disk until all are written anew. */
  #leaves(to: Readers, reader: string) {
    const { lines = 0, weight = 0 } = this.#sessions.get(reader) ?? {};
    this.#sessions.delete(reader);
    to.given.delete(reader);
    this.#over.over += lines;
    this.#weight.readers -= weight;
  }
  /** Leaves out the oldest sessions of a key that has more of them than it can have. */
  #fits(to: Readers, key: string) {
    const all = [...this.#sessions].filter(([reader]) => keyOf(reader) === key);
    let weight = all.reduce((sum, [, one]) => sum + one.weight, 0);
    if (weight <= limits.given) return;
    all.sort(([, a], [, b]) => later(a.last, b.last));
    // The last one stays, however much it was given.
    for (const [reader, one] of all.slice(0, -1)) {
      if (weight <= limits.given) return;
      weight -= one.weight;
      this.#leaves(to, reader);
    }
  }
  /** What happened with readers. It counts from now on, and is written when the call ends. */
  #happened(...lines: Line[]) {
    const to = this.#read();
    const anew = this.#anew();
    this.#at.writes(anew ? 2 * this.#lines.size() : 0, bytes(JSON.stringify(lines)));
    this.#renews ||= anew;
    for (const line of lines) this.#takes(to, line);
    for (const key of new Set(
      lines.flatMap(([kind, reader]) =>
        kind === "given" && isSession(reader) ? [keyOf(reader)] : [],
      ),
    ))
      this.#fits(to, key);
    this.#waits.push(...lines);
    this.#receipts = undefined;
    this.#heard = undefined;
  }
  /** Whether most of what is there is about sessions that are over, which would be read each time. */
  #anew = () => this.#over.over >= overMost && this.#over.over * 2 > this.#over.all;
  /**
   * Writes what happened with readers in this call, all in one. A reply gives a reader ten messages
   * at a time, each to its session and to its name, and each of these would be a write.
   */
  settle() {
    const [lines, to] = [this.#waits, this.#readers];
    if (!lines.length || !to) return;
    this.#waits = [];
    const anew = this.#renews;
    this.#renews = false;
    if (anew) this.#at.once(() => this.#lines.again(this.#still(to)));
    else this.#lines.add(lines);
    const { over, all } = this.#over;
    this.#over = anew ? { over: 0, all: 0 } : { over, all: all + lines.length };
  }
  /** All that counts still, as lines. */
  #still({ given, watched, dealt, alerts }: Readers): Line[] {
    const by = ({ agent, client, at }: By): By => ({ agent, client, at });
    return [
      ...[...given].flatMap(([reader, all]) => {
        const at = new Map<string, [string, string, number][]>();
        for (const one of all.values())
          at.set(one.at, [...(at.get(one.at) ?? []), [one.entry, one.topic, one.revision]]);
        return [...at].map(([when, some]): Line => ["given", reader, when, some]);
      }),
      ...[...watched].flatMap(([reader, all]) =>
        [...all.values()].map((w): Line => ["watch", w.topic, reader, w.how, w.revision]),
      ),
      ...[...dealt.values()].map((d): Line => ["dealt", d.request, d.event, by(d)]),
      ...[...alerts.values()].map((a): Line => ["alert", a.request, by(a), [[a.item, a.event]]]),
    ];
  }
  /** The topics, or one of them, each as its messages in order. */
  topics(only?: string): DiscussionEntry[][] {
    this.#all();
    const all = this.#topics ?? new Map<string, DiscussionEntry[]>();
    if (only !== undefined) return [all.get(only) ?? []].filter((one) => one.length);
    return [...all].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, entries]) => entries);
  }
  /** The message that came with a request, and the command as it was sent. */
  sent(request: string): { entry: DiscussionEntry; command: string } | undefined {
    const found = this.#all().find((one) => one.request === request);
    if (!found) return undefined;
    const lines = this.#messages.row(found.row) as unknown[][];
    const line = lines.find(([one]) => one === request);
    if (!line) throw new Damaged("A message isn't where it was written");
    return { entry: found.entry, command: String(line[3]) };
  }
  /** Whether a request ID has named one of these writes. One ID is one write (PH-12). */
  used(request: string): boolean {
    return this.#read().requests.has(request) || this.#all().some((one) => one.request === request);
  }
  /**
   * Writes one message, and gives what to do once it's stored. Whoever calls does it in one with
   * what else belongs to it.
   */
  put({ request, topic, entry, command }: Write): () => void {
    this.#all();
    const [row = 1] = this.#messages.add([[request, topic, entry, command]]);
    return () => this.#keeps({ request, topic, entry, row });
  }
  #keeps(said: Said) {
    const { request, topic, entry } = said;
    this.#all().push(said);
    this.#weight.said += weigh([request, topic, entry]);
    const topics = this.#topics as Map<string, DiscussionEntry[]>;
    topics.set(topic, [...(topics.get(topic) ?? []), entry]);
  }
  /** Where the project's messages are once that one is there too. */
  static after({ said, saidChain }: SaidTo, { topic, entry }: Pick<Write, "topic" | "entry">) {
    return { said: said + 1, saidChain: chained(saidChain, textOf(topic, entry)) };
  }
  /**
   * The messages that a computer sent, each of which has to be the next one of its topic, and where
   * the project's messages are once they're stored. That is what `store` does, and it gives what to
   * do afterwards.
   */
  reads(
    texts: readonly string[],
    to: SaidTo,
  ): { to: SaidTo; times: string[]; store(): () => void } {
    const had = this.#all();
    const used = new Set(had.map(({ request }) => request));
    const counts = new Map<string, number>();
    let { said, saidChain } = to;
    const all = texts.map((text) => {
      said++;
      const one = messageIn(text, said);
      const { request, topic, entry } = one;
      const before = counts.get(topic) ?? this.#topics?.get(topic)?.length ?? 0;
      const begins = entry.type === "start";
      if (used.has(request) || entry.revision !== before + 1 || begins !== (before === 0))
        throw new Refused(`Message ${said} isn't the next one of its topic.`);
      if (begins && topic !== request) throw new Refused(`Message ${said} has another topic's ID.`);
      used.add(request);
      counts.set(topic, before + 1);
      saidChain = chained(saidChain, text);
      return one;
    });
    // The text is what is signed, so it's stored as it came and not as the contract read it.
    const lines = all.map(({ request, text, topic }) => {
      const [, record] = JSON.parse(text) as [string, unknown];
      return [request, topic, record, ""];
    });
    const store = () => {
      const rows = lines.length ? this.#messages.add(lines) : [];
      return () => {
        for (const [i, { request, topic, entry }] of all.entries())
          this.#keeps({ request, topic, entry, row: rows[i] ?? 1 });
      };
    };
    return { to: { said, saidChain }, times: all.map(({ entry }) => entry.at), store };
  }
  /** The texts of the messages after that one, as they came. */
  *texts(after: number): Generator<string> {
    const next = this.#all()[after];
    if (!next) return;
    let skip = this.#all().filter(({ row }, i) => i < after && row === next.row).length;
    for (const { line } of this.#messages.all(next.row)) {
      const [, topic, record] = line as [string, string, unknown];
      if (skip-- <= 0) yield textOf(topic, record);
    }
  }

  /** The chain up to a message. */
  chainAt(said: number): string {
    let [chain, n] = ["", 0];
    for (const text of said ? this.texts(0) : []) {
      chain = chained(chain, text);
      if (++n === said) break;
    }
    return chain;
  }

  /** What each key was told of answers that the owner took back (B166). */
  heardBack(access: string, since: number): HeardBack {
    return {
      since,
      said: () => {
        this.open();
        const [row] = this.#at.run("SELECT told FROM taken_back WHERE access=?", access);
        const told = jsonOf(row ? String(row.told) : undefined);
        return Array.isArray(told) ? (told as SaidBack[]) : [];
      },
      keep: (all) => {
        this.open();
        const told = JSON.stringify(all);
        try {
          this.#at.writes(0, told.length);
        } catch (error) {
          // It hears of it once more, which is less than not to hear anything.
          if (error instanceof Full) return;
          throw error;
        }
        this.#at.run(
          "INSERT INTO taken_back VALUES(?,?) ON CONFLICT DO UPDATE SET told=excluded.told",
          access,
          told,
        );
      },
    };
  }

  /** What core asks of a catalog's topics, for this project alone. `free` throws for a used ID. */
  shelf(
    free: (request: string) => void,
  ): DiscussionShelf &
    Pick<Owner, "acknowledgements" | "acknowledge" | "acknowledgeAlert" | "acknowledgeMentions"> {
    const mine = (projectId: string) => projectId === this.#id;
    const only = (projectId: string) => {
      if (!mine(projectId)) throw new Conflict("unknown");
    };
    const row = ({ topic, entry }: Said) => ({ discussion: topic, entry });
    /** Those that somebody dealt with, in the order of `by`. */
    const alerts = (which: (one: DealtAlert) => boolean, by: (one: DealtAlert) => string[]) =>
      [...this.#read().alerts.values()]
        .filter(which)
        .sort((a, b) => {
          const [first, second] = [by(a), by(b)];
          return first.reduce((sum, part, i) => sum || later(part, second[i] ?? ""), 0);
        })
        .map(({ item: id, event, agent, at }): AlertAcknowledgement => ({ id, event, agent, at }));
    return {
      discussions: (projectId, one) => (mine(projectId) ? this.topics(one) : []),
      lastDiscussed: (projectId, others = []) =>
        mine(projectId)
          ? (this.#all()
              .filter(
                ({ request, entry }) =>
                  !("project" in entry && entry.project) || others.includes(request),
              )
              .at(-1)?.request ?? null)
          : null,
      discussionWith: (entry) =>
        this.#all().find(({ request }) => request === entry)?.topic ?? null,
      stored: (entries) => {
        const wanted = new Set(entries);
        return this.#all().flatMap(({ request }) => (wanted.has(request) ? [request] : []));
      },
      discussedSince: (projectId, after, limit, one) => {
        const all = mine(projectId) ? this.#all() : [];
        const from = after === null ? 0 : all.findIndex(({ request }) => request === after) + 1;
        if (after !== null && !from) return undefined;
        const later = all.slice(from).filter(({ topic }) => one === undefined || topic === one);
        return later.slice(0, limit).map(row);
      },
      discussedBefore: (projectId, before, limit) => {
        const all = mine(projectId) ? this.#all() : [];
        const to = before === null ? all.length : all.findIndex((one) => one.request === before);
        return all
          .slice(Math.max(0, to - limit), Math.max(0, to))
          .reverse()
          .map(row);
      },
      receipts: (projectId, topic) => {
        if (!mine(projectId)) return [];
        this.#receipts ??= [...this.#read().given]
          .flatMap(([reader, all]) => (isSession(reader) ? [] : [...all.values()]))
          .sort(
            (a, b) => later(a.at, b.at) || later(a.entry, b.entry) || later(a.reader, b.reader),
          );
        return this.#receipts
          .filter((one) => topic === undefined || one.topic === topic)
          .map(({ entry, reader, revision, at }) => ({ entry, reader, revision, at }));
      },
      heard: (projectId, session) => {
        if (!mine(projectId)) return [];
        const { given } = this.#read();
        const own = given.get(session);
        this.#heard ??= new Set(
          [...given].flatMap(([reader, all]) => (isSession(reader) ? [...all.keys()] : [])),
        );
        return [...this.#heard].map((entry) => {
          const { revision = null, at = null } = own?.get(entry) ?? {};
          return { entry, revision, at };
        });
      },
      // The first time stands, so giving one again writes nothing (PH-15).
      receive: (projectId, reader, given) => {
        if (!mine(projectId)) return;
        const had = this.#read().given.get(reader);
        const fresh = new Map(given.map((one) => [one.entry, one]));
        for (const entry of fresh.keys()) if (had?.has(entry)) fresh.delete(entry);
        if (!fresh.size) return;
        this.#happened([
          ...(["given", reader, new Date().toISOString()] as const),
          [...fresh.values()].map((one) => [one.entry, one.discussion, one.revision]),
        ]);
      },
      watches: (projectId, reader) =>
        mine(projectId)
          ? [...(this.#read().watched.get(reader)?.values() ?? [])]
              .sort((a, b) => later(a.topic, b.topic))
              .map(({ topic, how, revision }) => ({ discussion: topic, how, from: revision }))
          : [],
      watch: (projectId, reader, topic, how) => {
        only(projectId);
        const last = this.topics(topic)[0]?.length;
        if (!last) throw new Conflict("unknown");
        // Following again keeps where it started, so nothing between is lost.
        if (this.#read().watched.get(reader)?.get(topic)?.how === (how ?? undefined)) return;
        this.#happened(["watch", topic, reader, how, last]);
      },
      acknowledgements: (projectId) =>
        mine(projectId)
          ? [...this.#read().dealt.values()]
              .sort((a, b) => a.event - b.event || later(a.at, b.at) || later(a.agent, b.agent))
              .map(({ event, agent, at }) => ({ event, agent, at }))
          : [],
      // An agent's first word on an event stands, unless the event has waited again since (B166).
      acknowledge: ({ requestId, projectId, event }, client, agent, anew = false) => {
        only(projectId);
        const { dealt } = this.#read();
        const sent = [...dealt.values()].find(({ request }) => request === requestId);
        if (sent && (sent.event !== event || sent.agent !== agent)) throw new Conflict("replayed");
        const had = dealt.get(`${event} ${agent}`);
        if (had && (!anew || sent)) return { event, agent, at: had.at };
        free(requestId);
        const at = new Date().toISOString();
        this.#happened(["dealt", requestId, event, { agent, client, at }]);
        return { event, agent, at };
      },
      alertAcknowledgements: (projectId) =>
        mine(projectId)
          ? alerts(
              ({ event }) => !event.startsWith(mentions),
              ({ at, item, event, agent }) => [at, item, event, agent],
            )
          : [],
      dealtIn: (topic) =>
        alerts(
          ({ item }) => item === topic,
          ({ at, event, agent }) => [at, event, agent],
        ).map((one) => ({ projectId: this.#id, ...one })),
      acknowledgeAlert: ({ requestId, projectId, id, event }, client, agent) => {
        only(projectId);
        const all = this.#read().alerts;
        // Of mentions the last one is the request itself.
        const sent = [...all.values()].filter(({ request }) => request === requestId).at(-1);
        if (sent && (sent.item !== id || sent.event !== event || sent.agent !== agent))
          throw new Conflict("replayed");
        const had = all.get(JSON.stringify([id, event, agent]));
        if (had) return { id, event, agent, at: had.at };
        free(requestId);
        const at = new Date().toISOString();
        this.#happened(["alert", requestId, { agent, client, at }, [[id, event]]]);
        return { id, event, agent, at };
      },
      // The request is among them too, and says what came of it, so that a retry gets that (B188).
      acknowledgeMentions: ({ requestId, projectId, until, all, left }, client, agent) => {
        only(projectId);
        const asked = `${mentions}${new Date(until).toISOString()}@`;
        const sent = [...this.#read().alerts.values()].find(({ item }) => item === requestId);
        if (sent) {
          if (sent.agent !== agent || !sent.event.startsWith(asked)) throw new Conflict("replayed");
          const [marked = 0, rest = 0] = sent.event.slice(asked.length).split("/").map(Number);
          return { marked, left: rest };
        }
        free(requestId);
        const at = new Date().toISOString();
        const what = `${asked}${all.length}/${left}`;
        this.#happened([
          ...(["alert", requestId, { agent, client, at }] as const),
          [...all.map((one): [string, string] => [one.id, one.event]), [requestId, what]],
        ]);
        return { marked: all.length, left };
      },
    };
  }
}
