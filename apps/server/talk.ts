import { randomUUID } from "node:crypto";
import { type DiscussionEntry, discussionEntry } from "../../packages/contracts/discussions";
import { Conflict } from "../../packages/core";
import type { AlertAcknowledgement, Owner } from "../../packages/core/clients";
import type { DiscussionShelf } from "../../packages/core/discussionReading";
import type { HeardBack, SaidBack } from "../../packages/core/hearsBack";
import { Damaged, jsonOf, sealOf } from "./log";
import type { Storage } from "./storage";

/*
 * What is said in one project on the server (B105, ADR 0096): its topics, what each reader was given
 * of them, who follows or mutes which, what an agent has dealt with, and what each key was told of
 * answers the owner took back. It stands beside the history and doesn't count in the project's
 * revision, as on a computer (ADR 0052). What core asks of it is in `DiscussionShelf`. A topic is
 * never shared with another project here.
 */
const tables = [
  `CREATE TABLE IF NOT EXISTS said(place INTEGER PRIMARY KEY,request TEXT NOT NULL UNIQUE,topic TEXT NOT NULL,
   revision INTEGER NOT NULL,record TEXT NOT NULL,command TEXT NOT NULL,seal TEXT NOT NULL,UNIQUE(topic,revision)) STRICT`,
  `CREATE TABLE IF NOT EXISTS given(entry TEXT NOT NULL,reader TEXT NOT NULL,topic TEXT NOT NULL,
   revision INTEGER NOT NULL,at TEXT NOT NULL,PRIMARY KEY(entry,reader)) STRICT,WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS watched(topic TEXT NOT NULL,reader TEXT NOT NULL,
   how TEXT NOT NULL CHECK(how IN ('follow','mute')),revision INTEGER NOT NULL,PRIMARY KEY(topic,reader)) STRICT,WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS dealt(request TEXT PRIMARY KEY,event INTEGER NOT NULL,agent TEXT NOT NULL,
   client TEXT NOT NULL,at TEXT NOT NULL,UNIQUE(event,agent)) STRICT`,
  `CREATE TABLE IF NOT EXISTS dealt_alert(request TEXT PRIMARY KEY,item TEXT NOT NULL,event TEXT NOT NULL,
   agent TEXT NOT NULL,client TEXT NOT NULL,at TEXT NOT NULL,UNIQUE(item,event,agent)) STRICT`,
  "CREATE TABLE IF NOT EXISTS taken_back(access TEXT PRIMARY KEY,told TEXT NOT NULL) STRICT",
];
/** So many messages are read at once, so that they are never in memory twice as a whole. */
const page = 500;
/** What a session was given matters while it runs, and a computer keeps it as long. */
const sessionsKept = 30 * 24 * 60 * 60 * 1000;
type Said = { request: string; topic: string; entry: DiscussionEntry };
export type Write = { request: string; topic: string; entry: DiscussionEntry; command: string };
const sealed = ({ request, topic, revision, record, command }: Record<string, unknown>) =>
  sealOf(String(request), JSON.stringify([topic, revision, record, command]));

export class Talk {
  readonly #at: Storage;
  readonly #id: string;
  /** Every message in the order in which it came, once somebody asked. */
  #said: Said[] | undefined;
  #topics: Map<string, DiscussionEntry[]> | undefined;
  #open = false;
  #tidied = false;
  constructor(at: Storage, id: string) {
    this.#at = at;
    this.#id = id;
  }
  /** Its tables. Only a project whose copy is complete gets them. */
  open() {
    if (this.#open) return;
    const [there] = this.#at.run("SELECT 1 FROM sqlite_master WHERE name='taken_back'");
    if (!there)
      this.#at.once(() => {
        for (const table of tables) this.#at.run(table);
      });
    this.#open = true;
  }
  /** Lets go of what sessions were given that are long over, once while this is in memory. */
  #tidy() {
    if (this.#tidied) return;
    this.#tidied = true;
    this.#at.run(
      "DELETE FROM given WHERE reader IN (SELECT reader FROM given WHERE reader LIKE 'session:%' GROUP BY reader HAVING MAX(at)<?)",
      new Date(Date.now() - sessionsKept).toISOString(),
    );
  }
  /** After a write that failed, what is in memory may not be what is stored. */
  forget() {
    this.#said = undefined;
    this.#topics = undefined;
  }

  #all(): Said[] {
    this.open();
    if (this.#said) return this.#said;
    const said: Said[] = [];
    const topics = new Map<string, DiscussionEntry[]>();
    for (let place = 0; ; ) {
      const rows = this.#at.run(
        "SELECT place,request,topic,revision,record,command,seal FROM said WHERE place>? ORDER BY place LIMIT ?",
        place,
        page,
      );
      for (const row of rows) {
        const { data: entry } = discussionEntry.safeParse(jsonOf(String(row.record)));
        const topic = String(row.topic);
        const before = topics.get(topic) ?? [];
        const next = entry?.revision === before.length + 1 && row.revision === entry.revision;
        if (!entry || !next || row.place !== place + 1 || sealed(row) !== row.seal)
          throw new Damaged("A message isn't what was written");
        place = Number(row.place);
        before.push(entry);
        topics.set(topic, before);
        said.push({ request: String(row.request), topic, entry });
      }
      if (rows.length < page) break;
    }
    this.#topics = topics;
    this.#said = said;
    return said;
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
    const [row] = found ? this.#at.run("SELECT command FROM said WHERE request=?", request) : [];
    return found && row && { entry: found.entry, command: String(row.command) };
  }
  /** Whether a request ID has named one of these writes. One ID is one write (PH-12). */
  used(request: string): boolean {
    this.open();
    return ["said", "dealt", "dealt_alert"].some(
      (table) => this.#at.run(`SELECT 1 FROM ${table} WHERE request=?`, request).length,
    );
  }
  /** Writes one message. Whoever calls does it in one with what else belongs to it, then says `kept`. */
  put({ request, topic, entry, command }: Write) {
    const place = this.#all().length + 1;
    const row = {
      request,
      topic,
      revision: entry.revision,
      record: JSON.stringify(entry),
      command,
    };
    this.#at.run(
      "INSERT INTO said VALUES(?,?,?,?,?,?,?)",
      ...[place, request, topic, row.revision, row.record, command, sealed(row)],
    );
  }
  /** The write above is stored. */
  kept({ request, topic, entry }: Write) {
    this.#all().push({ request, topic, entry });
    const topics = this.#topics as Map<string, DiscussionEntry[]>;
    topics.set(topic, [...(topics.get(topic) ?? []), entry]);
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
        this.#at.run(
          "INSERT INTO taken_back VALUES(?,?) ON CONFLICT DO UPDATE SET told=excluded.told",
          access,
          JSON.stringify(all),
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
    const run = (sql: string, ...values: (string | number | null)[]) => {
      this.open();
      return this.#at.run(sql, ...values);
    };
    const only = (projectId: string) => {
      if (!mine(projectId)) throw new Conflict("unknown");
    };
    const row = ({ topic, entry }: Said) => ({ discussion: topic, entry });
    const dealtWith = (all: ReturnType<Storage["run"]>): AlertAcknowledgement[] =>
      all.map((one) => ({
        id: String(one.item),
        event: String(one.event),
        agent: String(one.agent),
        at: String(one.at),
      }));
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
      receipts: (projectId, topic) =>
        mine(projectId)
          ? run(
              "SELECT entry,reader,revision,at FROM given WHERE (? IS NULL OR topic=?) AND reader NOT LIKE 'session:%' ORDER BY at,entry,reader",
              ...[topic ?? null, topic ?? null],
            ).map((one) => ({
              entry: String(one.entry),
              reader: String(one.reader),
              revision: Number(one.revision),
              at: String(one.at),
            }))
          : [],
      heard: (projectId, session) =>
        mine(projectId)
          ? run(
              "SELECT entry,MAX(CASE WHEN reader=? THEN revision END) revision,MAX(CASE WHEN reader=? THEN at END) at FROM given WHERE reader LIKE 'session:%' GROUP BY entry",
              ...[session, session],
            ).map((one) => ({
              entry: String(one.entry),
              revision: one.revision === null ? null : Number(one.revision),
              at: one.at === null ? null : String(one.at),
            }))
          : [],
      // The first time stands, so giving one again writes nothing (PH-15).
      receive: (projectId, reader, given) => {
        if (!mine(projectId)) return;
        const fresh = given.filter(
          ({ entry }) =>
            !run("SELECT 1 FROM given WHERE entry=? AND reader=?", entry, reader).length,
        );
        if (!fresh.length) return;
        const at = new Date().toISOString();
        this.#at.once(() => {
          this.#tidy();
          for (const { entry, discussion, revision } of fresh)
            run(
              "INSERT OR IGNORE INTO given VALUES(?,?,?,?,?)",
              entry,
              reader,
              discussion,
              revision,
              at,
            );
        });
      },
      watches: (projectId, reader) =>
        mine(projectId)
          ? run("SELECT topic,how,revision FROM watched WHERE reader=? ORDER BY topic", reader).map(
              (one) => ({
                discussion: String(one.topic),
                how: one.how === "mute" ? ("mute" as const) : ("follow" as const),
                from: Number(one.revision),
              }),
            )
          : [],
      watch: (projectId, reader, topic, how) => {
        only(projectId);
        const last = this.topics(topic)[0]?.length;
        if (!last) throw new Conflict("unknown");
        if (how)
          // Following again keeps where it started, so nothing between is lost.
          run(
            "INSERT INTO watched VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET how=excluded.how,revision=excluded.revision WHERE how<>excluded.how",
            ...[topic, reader, how, last],
          );
        else run("DELETE FROM watched WHERE topic=? AND reader=?", topic, reader);
      },
      acknowledgements: (projectId) =>
        mine(projectId)
          ? run("SELECT event,agent,at FROM dealt ORDER BY event,at,agent").map((one) => ({
              event: Number(one.event),
              agent: String(one.agent),
              at: String(one.at),
            }))
          : [],
      // An agent's first word on an event stands, unless the event has waited again since (B166).
      acknowledge: ({ requestId, projectId, event }, client, agent, anew = false) => {
        only(projectId);
        const [sent] = run("SELECT event,agent FROM dealt WHERE request=?", requestId);
        if (sent && (sent.event !== event || sent.agent !== agent)) throw new Conflict("replayed");
        const [had] = run("SELECT at FROM dealt WHERE event=? AND agent=?", event, agent);
        if (had && (!anew || sent)) return { event, agent, at: String(had.at) };
        free(requestId);
        const at = new Date().toISOString();
        this.#at.once(() => {
          run("DELETE FROM dealt WHERE event=? AND agent=?", event, agent);
          run("INSERT INTO dealt VALUES(?,?,?,?,?)", requestId, event, agent, client, at);
        });
        return { event, agent, at };
      },
      alertAcknowledgements: (projectId) =>
        mine(projectId)
          ? dealtWith(
              run(
                "SELECT item,event,agent,at FROM dealt_alert WHERE event NOT LIKE 'mentions@%' ORDER BY at,item,event,agent",
              ),
            )
          : [],
      dealtIn: (topic) =>
        dealtWith(
          run(
            "SELECT item,event,agent,at FROM dealt_alert WHERE item=? ORDER BY at,event,agent",
            topic,
          ),
        ).map((one) => ({ projectId: this.#id, ...one })),
      acknowledgeAlert: ({ requestId, projectId, id, event }, client, agent) => {
        only(projectId);
        const [sent] = run("SELECT item,event,agent FROM dealt_alert WHERE request=?", requestId);
        if (sent && (sent.item !== id || sent.event !== event || sent.agent !== agent))
          throw new Conflict("replayed");
        const [had] = run(
          "SELECT at FROM dealt_alert WHERE item=? AND event=? AND agent=?",
          ...[id, event, agent],
        );
        if (had) return { id, event, agent, at: String(had.at) };
        free(requestId);
        const at = new Date().toISOString();
        run("INSERT INTO dealt_alert VALUES(?,?,?,?,?,?)", requestId, id, event, agent, client, at);
        return { id, event, agent, at };
      },
      // The request has a row too, which says what came of it, so that a retry gets that (B188).
      acknowledgeMentions: ({ requestId, projectId, until, all, left }, client, agent) => {
        only(projectId);
        const asked = `mentions@${new Date(until).toISOString()}@`;
        const [sent] = run("SELECT event,agent FROM dealt_alert WHERE request=?", requestId);
        if (sent) {
          const event = String(sent.event);
          if (sent.agent !== agent || !event.startsWith(asked)) throw new Conflict("replayed");
          const [marked = 0, rest = 0] = event.slice(asked.length).split("/").map(Number);
          return { marked, left: rest };
        }
        free(requestId);
        const at = new Date().toISOString();
        const put = (request: string, id: string, event: string) =>
          run("INSERT INTO dealt_alert VALUES(?,?,?,?,?,?)", request, id, event, agent, client, at);
        this.#at.once(() => {
          for (const { id, event } of all) put(randomUUID(), id, event);
          put(requestId, requestId, `${asked}${all.length}/${left}`);
        });
        return { marked: all.length, left };
      },
    };
  }
}
