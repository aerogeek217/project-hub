import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { constants, type DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Project } from "../contracts";
import type { DiscussionEntry } from "../contracts/discussions";
import { type Location, location } from "../contracts/locations";
import {
  type Adding,
  type CopyOf,
  copied,
  copyOf,
  home,
  type Newer,
  numbered,
  type Reached,
  reached,
  signature,
  type Written,
  written,
} from "../contracts/sync";
import { applyChange, Conflict, details } from "../core";
import { type Arrived, after, type Doubt, Doubtful, jsonIn } from "../core/arriving";
import { apart } from "../core/computer";
import { readDiscussion } from "../core/discussions";
import { openedWith } from "../core/fromCloud";
import { PrefixTaken } from "../core/keys";
import type { Entry } from "../core/light";
import { askedIn, didNotGo, typedIn } from "../core/notSaved";
import {
  inside,
  type Keeps,
  type Known,
  learnsFrom,
  partOutside,
  type StandIns,
  talkInside,
} from "../core/outside";
import { nothing } from "../core/synced";
import { Apart, type Mode, modes, others, SyncClosed, Waiting } from "../core/syncing";
import { workspace } from "../core/work";
import {
  fitsHistory,
  goingMessages,
  sentEntry,
  sentMessage,
  staysHere,
  type Theirs,
  wouldSend,
} from "./send";
import { atOnce, bytesOf, chained, sentTexts, textTable } from "./sentTexts";
import { tells, tries } from "./transaction";

/*
 * What a computer keeps of the projects that sync (B106, PH-23, ADR 0098), beside the projects
 * themselves, which stay as they are:
 *
 * - `synced_project`: how each stands, and how far the list of what was sent and came goes.
 * - `synced_text`: that list (sentTexts.ts).
 * - `synced_range`: which computer signed what of it, with the signatures.
 * - `sync_alias` and `sync_path`: what stands for an access or a path of this computer (outside.ts).
 * - `sync_pending`: a change that the server hasn't answered yet, with all it takes to finish it.
 * - `sync_unsaved`: what a change was that never got there, once nobody waited for it any more.
 * - `cloud_work`: which work from the cloud the owner opened to the agents here.
 * - `sync_own`: a secret for `sync_path`, and which of the owner's lists on the server these are.
 *
 * A project that syncs only changes in two ways. A change of this computer is tried first, and taken
 * back at once (`attempt`). It's kept as `sync_pending`, sent, and written once the server has it
 * (`settle`). And what others changed comes in as a whole, once all of it was checked (`arrive`).
 *
 * These rows stay when a project is on this computer alone again. What others wrote of it is still
 * theirs, so if it's sent once more it goes with the signatures it came with.
 */
export const syncTables = `CREATE TABLE IF NOT EXISTS synced_project(
 projectId TEXT PRIMARY KEY NOT NULL REFERENCES project(id),
 mode TEXT NOT NULL CHECK(mode IN ('on','first','here','away','stopped')),
 revision INTEGER NOT NULL,chain TEXT NOT NULL,said INTEGER NOT NULL,saidChain TEXT NOT NULL,record TEXT NOT NULL
) STRICT;
${textTable}
CREATE TABLE IF NOT EXISTS synced_range(
 projectId TEXT NOT NULL REFERENCES project(id),revision INTEGER NOT NULL,said INTEGER NOT NULL,
 record TEXT NOT NULL,PRIMARY KEY(projectId,revision,said)
) STRICT;
CREATE TABLE IF NOT EXISTS sync_alias(access TEXT PRIMARY KEY NOT NULL,alias TEXT NOT NULL UNIQUE) STRICT;
CREATE TABLE IF NOT EXISTS sync_path(token TEXT PRIMARY KEY NOT NULL,text TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS sync_pending(
 projectId TEXT PRIMARY KEY NOT NULL REFERENCES project(id),record TEXT NOT NULL,changes BLOB
) STRICT;
CREATE TABLE IF NOT EXISTS sync_unsaved(
 id INTEGER PRIMARY KEY,projectId TEXT NOT NULL REFERENCES project(id),record TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS cloud_work(
 projectId TEXT PRIMARY KEY NOT NULL REFERENCES project(id),record TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS sync_own(id INTEGER PRIMARY KEY CHECK(id=1),record TEXT NOT NULL) STRICT;`;
/** What a backup has to have of each. */
export const syncColumns = [
  "SELECT projectId,mode,revision,chain,said,saidChain,record FROM synced_project",
  "SELECT projectId,kind,first,last,chain,texts FROM synced_text",
  "SELECT projectId,revision,said,record FROM synced_range",
  "SELECT access,alias FROM sync_alias",
  "SELECT token,text FROM sync_path",
  "SELECT projectId,record,changes FROM sync_pending",
  "SELECT id,projectId,record FROM sync_unsaved",
  "SELECT projectId,record FROM cloud_work",
  "SELECT id,record FROM sync_own",
];

type Row = Record<string, unknown>;
const doubts = [
  ...(["unsound", "changed", "unknown", "removed", "behind", "newer", "strange"] as const),
] satisfies Doubt[];
const stopped = z.strictObject({
  ...{ doubt: z.enum([...doubts, ...others]), at: z.string() },
  ...{ revision: z.int().optional(), said: z.int().optional() },
  ...{ key: z.string().optional(), why: z.string().optional(), prefix: z.string().optional() },
});
const standing = z.strictObject({
  /** The server and the copy there that this goes with. A first copy has it before it is sent. */
  of: copyOf,
  /** What the computer signed that sent that copy. Nothing while the first one is on its way. */
  copied: copied.optional(),
  /**
   * The computer that has the project to itself, for `here` and `away`. A project that is `here`
   * without it goes its own way, and the server wasn't told.
   */
  home: home.optional(),
  /**
   * Nothing changes in it for now: the server was asked to take it as it is here, and may have done
   * that. Whoever finds it like that asks once more.
   */
  ending: z.literal(true).optional(),
  /** The owner said that it goes back to the server, and that isn't done yet. */
  back: z.literal(true).optional(),
  /** The owner said that the server keeps nothing of it, and that isn't done yet. */
  emptying: z.literal(true).optional(),
  /**
   * The server was asked to give it to this computer alone, and may have done that. Without this,
   * nothing here knows of it, and the owner is asked.
   */
  moving: z.literal(true).optional(),
  /** What the first copy takes the place of, where the owner said so. */
  instead: z
    .strictObject({
      ...{ id: z.uuid(), revision: z.int(), said: z.int() },
      /** The computer that had it to itself then, by its key. */
      home: z.string().optional(),
    })
    .optional(),
  /** Why it stopped, and how it was before. */
  why: stopped.optional(),
  was: z.enum(modes).optional(),
  /** When the owner took what the server has, whatever another computer had said before that. */
  decided: z.int().positive().optional(),
  /** When it was last the same as on the server. */
  seen: z.string().optional(),
});
type Standing = z.infer<typeof standing>;
/** The copy on the server that a new one takes the place of, and how far the owner saw it. */
export type Instead = NonNullable<Standing["instead"]>;
export type Synced = Standing & { id: string; mode: Mode; at: Reached };

/** One write of an attempt, as it was made: the entries it added, and the request that asked for it. */
type Wrote = {
  kind: "wrote";
  id: string;
  previous: number;
  requestId: string | null;
  command: string | null;
  entries: Entry[];
};
type Placed = { kind: "placed"; id: string; locations: Location[] };
type Spoke = {
  kind: "said";
  home: string;
  request: string;
  topic: string;
  revision: number;
  record: string;
  command: string;
};
/** Another list that a write goes on with, and that nobody else may go on with meanwhile. */
type Uses = { kind: "uses"; list: "planning" | "definitions" };
type Told = Wrote | Placed | Spoke | Uses;

const texts = z.string().array();
const pending = z.strictObject({
  from: reached,
  to: reached,
  copy: z.uuid(),
  key: z.string(),
  signature,
  format: z.int(),
  entries: texts,
  messages: texts,
  /** The writes, with the entries as they are here. */
  wrote: z
    .strictObject({
      previous: z.int(),
      requestId: z.string().nullable(),
      command: z.string().nullable(),
      entries: z.custom<Entry>((one) => !!one && typeof one === "object").array(),
    })
    .array(),
  locations: location.array().optional(),
  said: z
    .strictObject({
      ...{ home: z.string(), request: z.string(), topic: z.string(), revision: z.int() },
      ...{ record: z.string(), command: z.string() },
    })
    .array(),
  uses: z.enum(["planning", "definitions"]).array(),
  /** All request IDs in it, since one that is sent again has to wait for this one. */
  requests: z.string().array(),
  at: z.string(),
});
type Pending = z.infer<typeof pending>;
/** A change that isn't there, with what it takes to know it again. */
const unsaved = z.strictObject({
  at: z.string(),
  /** Who did what, and all that they typed. */
  ...{ says: z.string(), text: z.string() },
  /** Nobody can say whether it got there, since the server has nothing of the project any more. */
  unsure: z.literal(true).optional(),
  signature,
  /** The requests in it, and what they asked for, so that it's over once one of them is saved. */
  ...{ requests: z.string().array(), asked: z.string().array() },
});
export type Unsaved = Pick<z.infer<typeof unsaved>, "at" | "says" | "text" | "unsure"> & {
  id: number;
  projectId: string;
};
/** A change that was tried, for the server to take or not. */
export type Draft = Omit<Pending, "key" | "signature"> & {
  id: string;
  of: CopyOf;
  /** Whether it is all that was tried. If not, the rest is tried again once this is saved. */
  whole: boolean;
  changes: Uint8Array | undefined;
  /** What stands for something of this computer, and wasn't known before. */
  made: StandIns;
};
const own = z.strictObject({
  secret: z.string(),
  /** Which of the owner's lists on the server these are, and whether they were changed here since. */
  lists: numbered.optional(),
  changed: z.literal(true).optional(),
});
export type OwnLists = Omit<z.infer<typeof own>, "secret">;

/** The tables that `settle` writes itself, so that what it does fits what is there by then. */
const settles = new Set([
  ...["project", "project_key", "label", "membership", "history", "computer_entry", "discussion"],
  ...["state", "state_block", "project_location", "synced_project", "synced_text", "synced_range"],
  ...["sync_alias", "sync_path", "sync_pending", "sync_unsaved", "cloud_work"],
]);

export type Persists = (
  p: Project,
  requestId: string | null,
  command: string | null,
  previous: number,
  /** The entries came from the server, so one of another computer's has only its marker. */
  foreign?: boolean,
) => void;
export type Shelf = {
  transaction: <T>(db: DatabaseSync, run: () => T) => T;
  get(id: string): Project | undefined;
  persist: Persists;
  /** Writes a project's row as it is, with no new entry. */
  stand(p: Project): void;
  placeAt(p: Project): void;
  /** Works the saved state of a project out anew. */
  rebuild(id: string): void;
  /** Something changed in the topics of a project. */
  talked(id: string): void;
  /** The owner's lists changed. */
  relisted(): void;
  /** What only lives in the program, before an attempt and after it was taken back. */
  remembers(): () => void;
  folders(): readonly string[];
  now(): string;
};

/** What the server gave of a project, which `arriving` checked. */
export type Came = Pick<Newer, "copy" | "at" | "entries" | "messages" | "written" | "home"> & {
  mode: "on" | "away" | "here";
};
/** Signs that this computer wrote what lies between two points. */
export type Signs = (
  of: CopyOf,
  from: Reached,
  to: Reached,
  format: number,
) => { key: string; signature: string };

const placeOf = ({ revision, said }: Reached): [number, number] => [revision, said];

export function syncShelf(db: DatabaseSync, shelf: Shelf, format: number) {
  const { transaction, get } = shelf;
  const list = sentTexts(db);
  const row = db.prepare("SELECT * FROM synced_project WHERE projectId=?");
  const rows = db.prepare("SELECT * FROM synced_project ORDER BY projectId");
  const any = db.prepare("SELECT 1 FROM synced_project LIMIT 1");
  const put = db.prepare(`INSERT INTO synced_project VALUES(?,?,?,?,?,?,?)
 ON CONFLICT(projectId) DO UPDATE SET mode=excluded.mode,revision=excluded.revision,chain=excluded.chain,
 said=excluded.said,saidChain=excluded.saidChain,record=excluded.record`);
  const heldRow = db.prepare("SELECT record,changes FROM sync_pending WHERE projectId=?");
  const heldIds = db.prepare("SELECT projectId FROM sync_pending ORDER BY projectId");
  const unhold = db.prepare("DELETE FROM sync_pending WHERE projectId=?");
  const unsavedOf = db.prepare("SELECT id,record FROM sync_unsaved WHERE projectId=? ORDER BY id");
  const forget = db.prepare("DELETE FROM sync_unsaved WHERE id=?");
  const aliasOf = db.prepare("SELECT alias FROM sync_alias WHERE access=?");
  const accessOf = db.prepare("SELECT access FROM sync_alias WHERE alias=?");
  const pathOf = db.prepare("SELECT text FROM sync_path WHERE token=?");
  const tokenOf = db.prepare("SELECT token FROM sync_path WHERE text=? LIMIT 1");
  const prefixOf = db.prepare("SELECT projectId,current FROM project_key WHERE key=?");
  const ownRow = db.prepare("SELECT record FROM sync_own WHERE id=1");
  const cloudRow = db.prepare("SELECT record FROM cloud_work WHERE projectId=?");
  const inHub = db.prepare(
    "SELECT id FROM project WHERE id NOT IN (SELECT projectId FROM removed_project)",
  );
  /** How often something of a project changed that has no entry, since Hub started. */
  const marks = new Map<string, number>();
  const marked = (id: string) => void marks.set(id, (marks.get(id) ?? 0) + 1);
  const isHere = db.prepare("SELECT 1 FROM project WHERE id=?");
  const sizes = db.prepare(
    "SELECT revision,(SELECT COUNT(*) FROM discussion WHERE projectId=id) AS said FROM project WHERE id=?",
  );
  const laterEntries = db.prepare(
    "SELECT record,requestId FROM history WHERE projectId=? AND revision>? ORDER BY revision",
  );
  const going = db.prepare(goingMessages);
  const bytesLeft = db.prepare(`SELECT
    (SELECT TOTAL(OCTET_LENGTH(record)) FROM history WHERE projectId=?1 AND revision>?4)
    +(SELECT TOTAL(OCTET_LENGTH(record)) FROM (${goingMessages})) AS bytes`);
  const topicOf = db.prepare(
    "SELECT record FROM discussion WHERE projectId=? AND discussionId=? ORDER BY revision",
  );
  const insertMessage = db.prepare(
    "INSERT INTO discussion VALUES(?,?,?,?,?,?,(SELECT COALESCE(MAX(place),0)+1 FROM discussion))",
  );
  /** The project that is being written here, for which nothing that a write asks counts. */
  let writing: string | undefined;
  function writes<T>(id: string, run: () => T): T {
    return transaction(db, () => {
      writing = id;
      try {
        return run();
      } finally {
        writing = undefined;
      }
    });
  }

  const read = (one: Row): Synced => ({
    ...standing.parse(JSON.parse(String(one.record))),
    ...{ id: String(one.projectId), mode: z.enum(modes).parse(one.mode) },
    at: {
      ...{ revision: Number(one.revision), chain: String(one.chain) },
      ...{ said: Number(one.said), saidChain: String(one.saidChain) },
    },
  });
  const synced = (id: string): Synced | undefined => {
    const one = row.get(id);
    return one && read(one);
  };
  const having = (id: string): Synced => {
    const one = synced(id);
    if (!one) throw Error("This project doesn't sync");
    return one;
  };
  function save({ id, mode, at, ...rest }: Synced) {
    const { revision, chain, said, saidChain } = at;
    put.run(id, mode, revision, chain, said, saidChain, JSON.stringify(standing.parse(rest)));
  }
  const held = (id: string): Pending | undefined => {
    const one = heldRow.get(id);
    return one && pending.parse(JSON.parse(String(one.record)));
  };
  const waits = (id: string) => heldRow.get(id) !== undefined;

  const asks = (command: string) => createHash("sha256").update(askedIn(command)).digest("hex");
  /**
   * The change that waits is given up. Unless whoever made it hears of that (`isTold`), what they
   * wrote is kept for the owner, since it's nowhere else.
   */
  function givesUp(id: string, how: { isTold?: boolean; isUnsure?: boolean } = {}) {
    const one = held(id);
    unhold.run(id);
    if (!one || how.isTold) return;
    const p = isHere.get(id) ? get(id) : undefined;
    const commands = [
      ...one.wrote.flatMap(({ command }) => (command ? [command] : [])),
      ...one.said.map(({ command }) => command),
    ].filter((command, i, all) => all.indexOf(command) === i);
    const messages = one.said.map(({ home, topic, record }) => {
      const entry: DiscussionEntry = JSON.parse(record);
      const first = entry.type === "start" ? entry : said(home, topic)[0];
      return { entry, subject: first?.type === "start" ? first.subject : undefined };
    });
    const entries = one.wrote.flatMap(({ entries }) => entries);
    const record = unsaved.parse({
      ...{ at: one.at, signature: one.signature, requests: one.requests },
      says: didNotGo(entries, p ? workspace(p).items : new Map(), messages),
      ...{ text: typedIn(commands), asked: commands.map(asks) },
      ...(how.isUnsure ? { unsure: true } : {}),
    });
    // Whoever sent the same request once more and heard as little has this in one line.
    found(id, ({ requests }) => requests.some((one) => record.requests.includes(one)));
    // An ID is never used again, since the owner can be looking at the one that had it.
    db.prepare(
      "INSERT INTO sync_unsaved(id,projectId,record) SELECT max(?,ifnull(max(id),0)+1),?,? FROM sync_unsaved",
    ).run(Date.parse(shelf.now()), id, JSON.stringify(record));
  }
  /** Something of a project was saved: whatever was the same isn't missing any more. */
  function found(id: string, is: (one: z.infer<typeof unsaved>) => boolean) {
    for (const one of unsavedOf.all(id))
      if (is(unsaved.parse(JSON.parse(String(one.record))))) forget.run(Number(one.id));
  }
  /** What a project got since the owner's lists were changed. Nobody asked for it in that project. */
  const isList = ({ requests, asked }: { requests: string[]; asked: string[] }) =>
    !requests.length && !asked.length;
  const done = (id: string, requestId: string | null, command: string | null) =>
    found(
      id,
      ({ requests, asked }) =>
        (requestId !== null && requests.includes(requestId)) ||
        (command ? asked.includes(asks(command)) : isList({ requests, asked })),
    );

  /** The issue prefixes that these entries gave their project. */
  const prefixesIn = (entries: readonly Entry[]) =>
    entries.flatMap(({ before, after }) =>
      after.key !== undefined && after.key !== before?.key ? [after.key] : [],
    );
  /** The project that has an issue prefix now, or gets it once a change that waits counts. */
  function hasPrefix(prefix: string, but: string): string | undefined {
    const one = prefixOf.get(prefix);
    if (one?.current === 1 && one.projectId !== but) return String(one.projectId);
    const all = heldIds.all().map(({ projectId }) => String(projectId));
    return all.find(
      (id) => id !== but && held(id)?.wrote.some((one) => prefixesIn(one.entries).includes(prefix)),
    );
  }
  /**
   * Makes room for the issue prefix that a project got on the server. One in use goes before one that
   * another project only had, and two can't use the same one.
   */
  function frees(id: string, prefix: string | undefined) {
    if (prefix === undefined) return;
    const by = hasPrefix(prefix, id);
    if (by !== undefined) throw new PrefixTaken(prefix, by);
    db.prepare("DELETE FROM project_key WHERE key=? AND projectId<>?").run(prefix, id);
  }

  const mine = () => {
    const one = ownRow.get();
    return one && own.parse(JSON.parse(String(one.record)));
  };
  function keepOwn(change: OwnLists) {
    const secret = mine()?.secret ?? randomBytes(32).toString("base64url");
    const record = JSON.stringify(own.parse({ secret, ...change }));
    db.prepare("INSERT OR REPLACE INTO sync_own VALUES(1,?)").run(record);
  }
  /** What this computer needs once, before anything can stand for something of it. */
  const begins = () => mine() ?? keepOwn({});

  const newMade = (): StandIns => ({ aliases: new Map(), paths: new Map() });
  /** What stands for something of this computer: what is known, or what is made for it. */
  function keeps(made: StandIns): Keeps {
    const secret = mine()?.secret ?? "";
    return {
      folders: shelf.folders(),
      alias(access) {
        const known = aliasOf.get(access)?.alias ?? made.aliases.get(access);
        if (known) return String(known);
        // One that stands for an access already, here or on another computer, goes as it came.
        if (accessOf.get(access)) return access;
        const alias = randomUUID();
        made.aliases.set(access, alias);
        return alias;
      },
      token(text) {
        const token = createHmac("sha256", secret).update(text).digest("hex").slice(0, 16);
        // It went under another one before a backup was put back, and others know it by that.
        const known = made.paths.has(token) || pathOf.get(token) ? undefined : tokenOf.get(text);
        if (known) return String(known.token);
        made.paths.set(token, text);
        return token;
      },
    };
  }
  function remember({ aliases, paths }: StandIns) {
    const alias = db.prepare("INSERT OR IGNORE INTO sync_alias VALUES(?,?)");
    const path = db.prepare("INSERT OR IGNORE INTO sync_path VALUES(?,?)");
    for (const one of aliases) alias.run(...one);
    for (const one of paths) path.run(...one);
  }
  const known: Known = {
    // Whatever isn't known came from another computer, and has to go back to it like that.
    access(alias) {
      const access = accessOf.get(alias)?.access as string | undefined;
      if (access === undefined && !aliasOf.get(alias))
        remember({ aliases: new Map([[alias, alias]]), paths: new Map() });
      return access;
    },
    text: (token) => pathOf.get(token)?.text as string | undefined,
    get keeps() {
      return keeps(newMade());
    },
  };

  /**
   * Each keeps the copy it was signed for, since the project can be sent anew as another one. One
   * takes the place of those that are inside of it, as after a backup that was made in between.
   */
  function signs(id: string, all: readonly Written[], of: CopyOf) {
    const within = db.prepare(
      "SELECT revision,said,record FROM synced_range WHERE projectId=? AND revision>=? AND said>=? AND revision<=? AND said<=?",
    );
    const drop = db.prepare("DELETE FROM synced_range WHERE projectId=? AND revision=? AND said=?");
    const add = db.prepare("INSERT OR REPLACE INTO synced_range VALUES(?,?,?,?)");
    for (const one of all) {
      for (const { revision, said, record } of within.all(id, ...one.from, ...one.to)) {
        const { from } = written.parse(JSON.parse(String(record)));
        if (from[0] >= one.from[0] && from[1] >= one.from[1])
          drop.run(id, Number(revision), Number(said));
      }
      add.run(id, ...one.to, JSON.stringify({ ...one, of: one.of ?? of } satisfies Written));
    }
  }

  /** Why nothing in one project can be changed now, which only whoever sent the change knows. */
  let refusing: SyncClosed | undefined;
  /** What a write of an attempt found, also where whoever wrote it made an answer of that. */
  let waited: Waiting | undefined;
  function waitFor(id: string): Error {
    if (refusing?.projectId === id) return refusing;
    waited = new Waiting(id);
    return waited;
  }
  /** What a write has to know before it changes a project. */
  function allows(id: string) {
    if (writing === id) return;
    const one = row.get(id);
    if (!one) return;
    if (refusing?.projectId === id) throw refusing;
    if (waits(id) || (one.mode !== "on" && read(one).ending)) throw waitFor(id);
    if (one.mode === "away" || one.mode === "stopped") throw new SyncClosed(id, one.mode);
  }
  /** Whether a change of this project has to go to the server before it counts. */
  const goesFirst = (id: string) => writing !== id && row.get(id)?.mode === "on";
  function tell(what: Told, id: string) {
    if (!tells(db, what) && goesFirst(id))
      throw Error("A project that syncs was changed without the server");
  }

  /** The change of the first project in it that syncs, or nothing where none does. */
  function draftOf(told: readonly Told[], changes: () => Uint8Array): Draft | undefined {
    const wrote = told.flatMap((one) => (one.kind === "wrote" ? [one] : []));
    const spoke = told.flatMap((one) => (one.kind === "said" ? [one] : []));
    const said = spoke.filter((one) => goesFirst(one.home) && goes(one.home, one.topic));
    const id = wrote.find((one) => goesFirst(one.id))?.id ?? said[0]?.home;
    if (id === undefined) return undefined;
    const { at: from, of } = having(id);
    const whole = wrote.every((one) => one.id === id) && said.every(({ home }) => home === id);
    const its = wrote.filter((one) => one.id === id);
    if (its.length && its[0]?.previous !== from.revision)
      throw Error("The project isn't as far as what was sent of it");
    const made = newMade();
    const stand = keeps(made);
    const entries = its.flatMap((one) =>
      one.entries.map((entry) => sentEntry(JSON.stringify(apart(entry).entry), stand)),
    );
    const messages = said
      .filter(({ home }) => home === id)
      .map(({ topic, record }) => sentMessage(topic, record, stand));
    const requests = [
      ...its.flatMap(({ requestId }) => requestId ?? []),
      ...(whole ? spoke.map(({ request }) => request) : []),
    ];
    const [placed] = told
      .flatMap((one) => (one.kind === "placed" && one.id === id ? [one] : []))
      .slice(-1);
    return {
      ...{ id, of, whole, from, copy: of.id, format, entries, messages, made },
      to: {
        ...{ revision: from.revision + entries.length, said: from.said + messages.length },
        chain: entries.reduce(chained, from.chain),
        saidChain: messages.reduce(chained, from.saidChain),
      },
      wrote: its.map(({ kind: _, id: __, ...one }) => one),
      ...(placed ? { locations: placed.locations } : {}),
      said: whole ? spoke.map(({ kind: _, ...one }) => one) : [],
      uses: whole ? told.flatMap((one) => (one.kind === "uses" ? one.list : [])) : [],
      requests: [...new Set(requests)],
      at: shelf.now(),
      changes: whole ? changes() : undefined,
    };
  }
  /** Whether a topic goes to the server: nothing in it is from or for another project. */
  const goes = (home: string, topic: string) =>
    topicOf.all(home, topic).every(({ record }) => !staysHere(JSON.parse(String(record))));

  /** Writes what the rest of a change did, in tables that nothing here knows. */
  function apply(changes: Uint8Array) {
    const filter = (table: string) => !settles.has(table) && !table.startsWith("project_search");
    // Somebody can have been given the same message meanwhile, or have dealt with it.
    const onConflict = () => constants.SQLITE_CHANGESET_OMIT;
    if (!db.applyChangeset(changes, { filter, onConflict })) throw Error("The change doesn't fit");
  }
  /**
   * A message that came. Whether each can be there by itself was checked, but not what it does to
   * its topic, and one that doesn't fit would keep the whole topic from being read.
   */
  const opens = (id: string, what: NonNullable<Project["cloudWork"]>) =>
    void db.prepare("INSERT OR REPLACE INTO cloud_work VALUES(?,?)").run(id, JSON.stringify(what));
  const said = (id: string, topic: string): DiscussionEntry[] =>
    topicOf.all(id, topic).map(({ record }) => JSON.parse(String(record)));
  function hears(id: string, messages: Arrived["messages"], from: number) {
    const no = (said: number, cause?: unknown) => new Doubtful("unsound", { said }, cause);
    const isThere = db.prepare("SELECT 1 FROM discussion WHERE projectId=? AND requestId=?");
    const isGuest = db.prepare(
      "SELECT 1 FROM discussion WHERE discussionId=? AND json_extract(record,'$.type')='share' AND json_extract(record,'$.guest.project')=?",
    );
    const topics = new Map<string, number>();
    for (const [i, { topic, entry }] of messages.entries()) {
      const n = from + i + 1;
      const last = topicOf.all(id, topic).at(-1);
      // Another project can have the same ID, but not a topic that is read in this one too.
      if (!last && (topic !== entry.id || isGuest.get(topic, id))) throw no(n);
      if (isThere.get(id, entry.id)) throw no(n);
      if (entry.revision <= Number(last ? JSON.parse(String(last.record)).revision : 0))
        throw no(n);
      const record = JSON.stringify(talkInside(entry, known));
      insertMessage.run(entry.id, topic, id, entry.revision, record, "");
      topics.set(topic, n);
    }
    for (const [topic, n] of topics)
      try {
        readDiscussion(said(id, topic));
      } catch (cause) {
        throw no(n, cause);
      }
    if (messages.length) shelf.talked(id);
  }
  /** What is here of a project and not on its list yet, each at its place in there. */
  function* unlisted(id: string, kind: "entry" | "message") {
    const { revision, said } = synced(id)?.at ?? nothing;
    let n = kind === "entry" ? revision : said;
    if (kind === "entry")
      for (const { record } of laterEntries.iterate(id, revision))
        yield { n: n++, topic: "", record: String(record) };
    else
      for (const one of going.iterate(id, said, -1))
        yield { n: n++, topic: String(one.discussionId), record: String(one.record) };
  }
  /**
   * What is here of a project as it went, or as it would go. What didn't go yet is in the words of
   * `theirs` where that says the same, since another version of Hub can have left out other texts.
   */
  function* texted(id: string, kind: "entry" | "message", theirs: readonly string[]) {
    for (const some of list.after(id, kind)) yield* some;
    const stand = keeps(newMade());
    const { access, text } = known;
    for (const { n, topic, record } of unlisted(id, kind)) {
      const goes = (its?: Theirs) =>
        kind === "entry" ? sentEntry(record, stand, its) : sentMessage(topic, record, stand, its);
      const [mine, its] = [goes(), theirs[n]];
      const like = { access, text, keeps: stand };
      yield its === undefined || its === mine ? mine : goes({ text: its, known: like });
    }
  }
  /**
   * A project that is here as it was before it first synced, as after a backup was put back, has
   * nothing that stands for its accesses and paths. In what came, which was checked, that is at the
   * same spots of a text that is the same otherwise. So it's taken from there.
   */
  function learns(id: string, came: Pick<Came, "entries" | "messages">) {
    const signs = newMade();
    const entryIn = (text = "null") => jsonIn(text) as Partial<Entry> | null | undefined;
    for (const { n, record } of unlisted(id, "entry"))
      learnsFrom(entryIn(record)?.work, entryIn(came.entries[n])?.work, signs);
    for (const { n, record } of unlisted(id, "message")) {
      const its = jsonIn(came.messages[n] ?? "null");
      learnsFrom(JSON.parse(record), Array.isArray(its) ? its[1] : undefined, signs);
    }
    remember(signs);
  }
  /** How many of these texts, from the first on, are what this computer has, and if that is all here. */
  function alike(id: string, entries: readonly string[], messages: readonly string[]) {
    let isAll = true;
    const same = (all: Iterable<string>, theirs: readonly string[]) => {
      let n = 0;
      for (const text of all) {
        if (text !== theirs[n]) {
          isAll = false;
          return n;
        }
        n++;
      }
      return n;
    };
    const revision = same(texted(id, "entry", entries), entries);
    const said = same(texted(id, "message", messages), messages);
    return { revision, said, isAll };
  }

  function unlists(id: string, now: Synced, to: Pick<Reached, "revision" | "said">) {
    list.cut(id, "entry", to.revision);
    list.cut(id, "message", to.said);
    db.prepare("DELETE FROM synced_range WHERE projectId=? AND (revision>? OR said>?)").run(
      ...[id, to.revision, to.said],
    );
    const { revision, said } = to;
    const chains = list.chainsAt(id)(to);
    if (!chains) throw Error("A part of the list is missing");
    save({ ...now, at: { revision, said, ...chains } });
  }

  return {
    /** What the writers of the catalog ask and say. */
    writer: {
      allows,
      /** Whether it can only be read here for now. */
      isClosed: (id: string) => ["away", "stopped"].includes(String(row.get(id)?.mode)),
      wrote(what: Omit<Wrote, "kind">) {
        // A prefix that is on its way to the server for another project isn't free.
        for (const prefix of writing === what.id ? [] : prefixesIn(what.entries)) {
          const by = hasPrefix(prefix, what.id);
          if (by !== undefined) throw waitFor(by);
        }
        done(what.id, what.requestId, what.command);
        tell({ kind: "wrote", ...what }, what.id);
      },
      placed: (id: string, locations: Location[]) => tell({ kind: "placed", id, locations }, id),
      said(what: Omit<Spoke, "kind">) {
        allows(what.home);
        const entry: DiscussionEntry = JSON.parse(what.record);
        if (entry.type === "share" && row.get(what.home)) throw new SyncClosed(what.home, "shared");
        done(what.home, what.request, what.command);
        tell({ kind: "said", ...what }, what.home);
      },
      /** One that goes on with a list, which a change that waits may go on with too. */
      uses(list: Uses["list"]) {
        for (const { projectId } of heldIds.all())
          if (held(String(projectId))?.uses.includes(list)) throw waitFor(String(projectId));
        tells(db, { kind: "uses", list });
      },
      /** Which lists on the server those are that were taken over. */
      took: keepOwn,
      /** The owner's lists are no longer what the server has. */
      listed() {
        const { lists } = mine() ?? {};
        if (lists) keepOwn({ lists, changed: true });
      },
      /** A request that is on its way to the server isn't done and isn't new. */
      isHeld(requestId: string) {
        for (const { projectId } of heldIds.all()) {
          const id = String(projectId);
          if (!held(id)?.requests.includes(requestId)) continue;
          // Whoever asks for that very one hears that it may be there already.
          throw refusing?.projectId === id ? new SyncClosed(id, "unsure") : waitFor(id);
        }
      },
      cloudWork(id: string): Project["cloudWork"] {
        const one = cloudRow.get(id);
        return one && JSON.parse(String(one.record));
      },
    },
    /** How each project stands that syncs or did, or one of them. */
    synced: () => rows.all().map(read),
    syncedAt: synced,
    /**
     * Every project in Hub, whether agents here do all work from the cloud in it, and its `mark`:
     * one that is another than before was changed without an entry, so its revision says nothing.
     */
    standing: () =>
      inHub.all().map((row) => {
        const id = String(row.id);
        const one = cloudRow.get(id);
        const cloudWork = !!one && JSON.parse(String(one.record)).all === true;
        return { id, cloudWork, mark: marks.get(id) ?? 0 };
      }),
    /** Whether nobody but this computer has a project that can still be changed, and it stays so. */
    isHereAlone(id: string) {
      const { mode = "here", back, ending } = synced(id) ?? {};
      return mode === "here" && !back && !ending;
    },
    /**
     * Runs something that may write. If all of that stays on this computer, it's saved. If it changes
     * a project that syncs, nothing is, and `draft` is what has to go to the server first. What
     * `run` gave counts once that is settled, unless it says that there is more to try. It throws
     * `Waiting` where something in it has to wait, whatever `run` made of that. With `closed`, every
     * change of that project is refused with it, so that whoever asks gets the answer in their words.
     */
    attempt<T>(run: () => T, closed?: SyncClosed): { result: T; draft?: Draft } {
      if (!any.get()) return { result: run() };
      let draft: Draft | undefined;
      const back = shelf.remembers();
      [refusing, waited] = [closed, undefined];
      try {
        const result = tries(db, run, (told, changes) => {
          if (waited) return false;
          draft = draftOf(told as Told[], changes);
          return !draft;
        });
        if (waited) throw waited;
        if (draft) back();
        return draft ? { result, draft } : { result };
      } catch (error) {
        back();
        throw waited ?? error;
      } finally {
        [refusing, waited] = [undefined, undefined];
      }
    },
    /** Several writes of these as one. If one of them fails, nothing of the others is there either. */
    together<T>(run: () => T): T {
      const back = shelf.remembers();
      try {
        return tries(db, run, () => true);
      } catch (error) {
        back();
        throw error;
      }
    },
    /** Keeps a change with its signature before it's sent, so that no crash can lose or double it. */
    hold(
      { id, whole: _, of: __, changes, made, ...rest }: Draft,
      by: { key: string; signature: string },
    ) {
      transaction(db, () => {
        remember(made);
        const record = JSON.stringify(pending.parse({ ...rest, ...by }));
        db.prepare("INSERT INTO sync_pending VALUES(?,?,?)").run(id, record, changes ?? null);
      });
    },
    /** What stands for an access of this computer in everything that leaves it. */
    aliasFor(access: string): string {
      const known = aliasOf.get(access)?.alias;
      if (known) return String(known);
      const alias = randomUUID();
      remember({ aliases: new Map([[access, alias]]), paths: new Map() });
      return alias;
    },
    /** The projects with a change that has no answer yet. */
    waiting: () => heldIds.all().map(({ projectId }) => String(projectId)),
    /** That change, as it was signed and has to be sent, and which computer signed it. */
    held(id: string): { adding: Adding; key: string } | undefined {
      const one = held(id);
      if (!one) return undefined;
      const { copy, from, to, signature, format, entries, messages, key } = one;
      return { adding: { copy, from, to, signature, format, entries, messages }, key };
    },
    /**
     * The server didn't take it, so it never was. `isTold`: whoever made it hears that. `isUnsure`:
     * it can have got there, and nothing says so.
     */
    drop: (id: string, how?: { isTold?: boolean; isUnsure?: boolean }) =>
      transaction(db, () => givesUp(id, how)),
    /** What changes were that never got there, latest first, and at most so many. */
    unsaved: (most: number): Unsaved[] =>
      db
        .prepare("SELECT id,projectId,record FROM sync_unsaved ORDER BY id DESC LIMIT ?")
        .all(most)
        .map(({ id, projectId, record }) => {
          const { at, says, text, unsure } = unsaved.parse(JSON.parse(String(record)));
          const one = { id: Number(id), projectId: String(projectId), at, says, text };
          return unsure ? { ...one, unsure } : one;
        }),
    /** The owner has seen one of them and doesn't need it any more. */
    forgets: (id: number) => transaction(db, () => void forget.run(id)),
    /** The server has it, so it's written here too, with everything that was written with it. */
    settle: (id: string) =>
      writes(id, () => {
        const one = held(id);
        const now = having(id);
        if (!one) throw Error("There is no change that waits");
        const { wrote, locations, said, key, signature, from, to, format, uses } = one;
        for (const { previous, requestId, command, entries } of wrote) {
          const had = get(id);
          const p = after(id, had, entries);
          if (!p || had?.revision !== previous) throw Error("Missing history");
          frees(id, p.key);
          shelf.persist(p, requestId, command, previous);
        }
        const p = locations && get(id);
        if (p) shelf.placeAt({ ...p, locations });
        for (const { request, topic, home, revision, record, command } of said) {
          insertMessage.run(request, topic, home, revision, record, command);
          done(home, request, command);
          shelf.talked(home);
        }
        const changes = heldRow.get(id)?.changes;
        if (changes) apply(changes as Uint8Array);
        if (uses.includes("definitions")) shelf.relisted();
        const at = list.add(id, now.at, one.entries, one.messages);
        if (at.chain !== to.chain || at.saidChain !== to.saidChain)
          throw Error("The list isn't what was signed");
        signs(id, [{ from: placeOf(from), to: placeOf(to), key, format, signature }], now.of);
        save({ ...now, at, seen: shelf.now() });
        unhold.run(id);
      }),
    /** What `arriving` needs to know of what is here. A project that doesn't sync yet comes whole. */
    here(id: string) {
      const now = synced(id);
      return {
        ...{ id, had: now && get(id), from: now?.at ?? nothing, copied: now?.copied },
        chainsAt: list.chainsAt(id),
        topic: (topic: string) => said(id, topic),
        asSent: <T extends object>(part: T, its?: unknown) =>
          partOutside(part, keeps(newMade()), { its, known }),
      };
    },
    /**
     * Writes what came from the server, once `arriving` has checked it against what is `here`. A
     * project that is in Hub and has nothing on the list has to be the beginning of it. Gives the
     * project.
     */
    arrive: (id: string, came: Came, { entries, messages }: Arrived) =>
      writes(id, () => {
        if (waits(id)) throw new Waiting(id);
        begins();
        const now = synced(id);
        const had = isHere.get(id) ? get(id) : undefined;
        // One that the owner took out of Hub is still there, and has to be put back first.
        if (!had && isHere.get(id)) throw new Conflict("unknown");
        let from: { revision: number; said: number } = now?.at ?? nothing;
        const isNew = !now?.at.revision;
        if (isNew && had) {
          learns(id, came);
          const same = alike(id, came.entries, came.messages);
          if (!same.isAll) throw new Apart(id, same);
          from = { revision: same.revision, said: same.said };
        }
        if ((had?.revision ?? 0) !== from.revision) throw new Conflict("stale");
        const skip = isNew ? from : { revision: 0, said: 0 };
        const fresh = entries.slice(skip.revision).map((entry) => inside(entry, known));
        const next = after(id, had, fresh);
        if (!next) throw new Doubtful("unsound", { revision: 1 });
        if (fresh.length) {
          try {
            workspace(next);
          } catch (cause) {
            throw new Doubtful("unsound", { revision: from.revision + 1 }, cause);
          }
          frees(id, next.key);
          shelf.persist(next, null, null, from.revision, true);
          // Work is found by the prefixes that it had before as well, as far as nobody else has them.
          for (const prefix of prefixesIn(fresh))
            db.prepare("INSERT OR IGNORE INTO project_key VALUES(?,?,0)").run(prefix, id);
        }
        hears(id, messages.slice(skip.said), from.said);
        const at = list.add(id, now?.at ?? nothing, came.entries, came.messages);
        signs(id, came.written, came.copy.of);
        const signed = new Set(came.written.map(({ signature }) => signature));
        found(id, ({ signature }) => signed.has(signature));
        const { mode, copy, home } = came;
        const { emptying, decided, back, moving } = now ?? {};
        const goes = { ...(mode === "here" ? { back } : {}), ...(mode === "on" ? { moving } : {}) };
        const more = { home, emptying, decided, ...goes, seen: shelf.now() };
        save({ id, mode, at, of: copy.of, copied: copy, ...more });
        return get(id) ?? next;
      }),
    /** Another state of a project that syncs, which changes nothing in it. */
    stands: (id: string, change: Partial<Omit<Synced, "id" | "at">>) =>
      transaction(db, () => {
        const next = { ...having(id), ...change };
        save(next);
        return next;
      }),
    chainsAt: list.chainsAt,
    /** The texts of a project that went or came, after the first `from` and up to `to`. */
    textsOf: list.some,
    /** What computers signed of it. One that was signed for another copy than this says so. */
    ranges(id: string, { id: copy }: Pick<CopyOf, "id">): Written[] {
      const all = db
        .prepare("SELECT record FROM synced_range WHERE projectId=? ORDER BY revision,said")
        .all(id)
        .map(({ record }) => written.parse(JSON.parse(String(record))));
      return all.map(({ of, ...one }) => (!of || of.id === copy ? one : { ...one, of }));
    },
    /** The key of the computer that signed an entry on the list, or nothing where none did. */
    signedBy(id: string, revision: number): string | undefined {
      const all = db
        .prepare(
          "SELECT record FROM synced_range WHERE projectId=? AND revision>=? ORDER BY revision,said",
        )
        .iterate(id, revision);
      for (const { record } of all) {
        const { key, from } = written.parse(JSON.parse(String(record)));
        if (from[0] < revision) return key;
      }
      return undefined;
    },
    /**
     * The first copy begins, or a new one in place of what the server has or lost. What is written
     * here from now on goes into the list, and then out.
     */
    begin: (id: string, of: CopyOf, instead?: Instead) =>
      writes(id, () => {
        const p = get(id);
        if (!p) throw new Conflict("unknown");
        if (waits(id)) throw new Waiting(id);
        fitsHistory(db, id);
        begins();
        // One that was made without a short name got one from Hub, and no entry says which.
        if (p.history.at(-1)?.after.key === undefined) {
          const command = { version: 2, id, expectedRevision: p.revision, fields: details(p) };
          const next = applyChange(
            p,
            { ...command, version: 2, requestId: randomUUID() },
            id,
            shelf.now(),
          );
          shelf.persist(next, null, null, p.revision);
        }
        const at = synced(id)?.at ?? nothing;
        save({ id, mode: "first", at, of, ...(instead ? { instead } : {}) });
      }),
    /**
     * Adds to the list what is here and not in it yet, at most a part of it, and signs that this
     * computer wrote it. Only while nobody else can change the project. Gives nothing once the list
     * has all of it.
     */
    extend: (id: string, sign: Signs) =>
      transaction(db, () => {
        const now = having(id);
        if (now.mode !== "first" && now.mode !== "here") throw Error("It's not here alone");
        const made = newMade();
        const stand = keeps(made);
        const { at: from } = now;
        const [entries, messages]: [string[], string[]] = [[], []];
        let bytes = 0;
        let full = false;
        // A write can have several entries, of which only the last one has the request.
        for (const one of laterEntries.iterate(id, from.revision)) {
          const text = sentEntry(String(one.record), stand);
          entries.push(text);
          bytes += bytesOf(text);
          full = entries.length >= atOnce.texts || bytes >= atOnce.bytes;
          if (full && (one.requestId !== null || entries.length >= 2 * atOnce.texts)) break;
        }
        if (!full)
          for (const one of going.iterate(id, from.said, atOnce.texts)) {
            const text = sentMessage(String(one.discussionId), String(one.record), stand);
            messages.push(text);
            bytes += bytesOf(text);
            if (bytes >= atOnce.bytes) break;
          }
        if (!entries.length && !messages.length) return undefined;
        remember(made);
        const to = list.add(id, from, entries, messages);
        const range = { from: placeOf(from), to: placeOf(to), format };
        signs(id, [{ ...range, ...sign(now.of, from, to, format) }], now.of);
        save({ ...now, at: to });
        return { from, to, bytes };
      }),
    /** About how many bytes of a project aren't in its list yet. */
    unlisted(id: string) {
      const { revision, said } = synced(id)?.at ?? nothing;
      return Number(bytesLeft.get(id, said, -1, revision)?.bytes);
    },
    /** What share of its list the first so many entries and messages are, by their bytes. */
    shareOf(id: string, { revision, said }: { revision: number; said: number }) {
      const { at } = having(id);
      const bytes = (to: { revision: number; said: number }) =>
        list.bytesTo(id, "entry", to.revision) + list.bytesTo(id, "message", to.said);
      const all = bytes(at);
      return all ? bytes({ revision, said }) / all : 0;
    },
    alike,
    /** How much there is of a project here: its entries, and all messages, also those that stay here. */
    sizeOf(id: string) {
      const { revision = 0, said = 0 } = sizes.get(id) ?? {};
      return { revision: Number(revision), said: Number(said) };
    },
    /**
     * Takes everything after a point off the list again, so that it's signed anew. What this computer
     * signed with a key that it doesn't have any more counts for nothing.
     */
    unlist: (id: string, to: Pick<Reached, "revision" | "said">) =>
      transaction(db, () => unlists(id, having(id), to)),
    /** The other project here that has this issue prefix, and whether the owner took it out of Hub. */
    inTheWay(prefix: string, id: string): { title: string; removed: boolean } | undefined {
      const by = hasPrefix(prefix, id);
      const one = by && db.prepare("SELECT title FROM project WHERE id=?").get(by);
      if (!one) return undefined;
      return { title: String(one.title), removed: !inHub.all().some((all) => all.id === by) };
    },
    /** The short names that a project had before, by which its work is still found. */
    former: (id: string) =>
      db
        .prepare("SELECT key FROM project_key WHERE projectId=? AND current=0 ORDER BY key")
        .all(id)
        .map(({ key }) => String(key)),
    /**
     * Takes a project back to where it still was the same as on the server, so that what is there can
     * take the place of the rest. The owner decided that, and Hub has made a backup before.
     */
    cut: (id: string, to: { revision: number; said: number }) =>
      writes(id, () => {
        const now = synced(id);
        const p = get(id);
        const last = p?.history[to.revision - 1];
        marked(id);
        if (!p || !last) throw new Conflict("unknown");
        // What the owner opened as it was at an entry that is gone, they never saw as it comes now.
        const { items } = p.cloudWork ?? {};
        if (items) {
          const upTo = Object.entries(items).map(([one, at]) => [one, Math.min(at, to.revision)]);
          opens(id, { ...p.cloudWork, items: Object.fromEntries(upTo) });
        }
        givesUp(id);
        const gone = JSON.stringify(
          going.all(id, to.said, -1).map(({ requestId }) => String(requestId)),
        );
        const ofGone = "IN (SELECT value FROM json_each(?1))";
        for (const [table, column] of [
          ["discussion_receipt", "entry"],
          ["discussion", "requestId"],
        ])
          db.prepare(`DELETE FROM ${table} WHERE projectId=?2 AND ${column} ${ofGone}`).run(
            gone,
            id,
          );
        db.prepare(
          "DELETE FROM discussion_watch WHERE projectId=?1 AND discussionId NOT IN (SELECT discussionId FROM discussion WHERE projectId=?1)",
        ).run(id);
        for (const [table, column] of [
          ["acknowledgement", "event"],
          ["computer_entry", "revision"],
          ["history", "revision"],
        ])
          db.prepare(`DELETE FROM ${table} WHERE projectId=? AND ${column}>?`).run(id, to.revision);
        const { locations } = p;
        const history = p.history.slice(0, to.revision);
        shelf.stand({ ...last.after, id, revision: to.revision, locations, history });
        shelf.rebuild(id);
        shelf.talked(id);
        if (!now) return;
        if (to.revision > now.at.revision || to.said > now.at.said) return;
        unlists(id, now, to);
      }),
    /** Opens work from the cloud to the agents here, all of a project's or one item as it is now. */
    allowCloud: (id: string, what: { all: boolean } | { item: string; seen?: number }) =>
      transaction(db, () => {
        const p = get(id);
        if (!p) throw new Conflict("unknown");
        const { all, ...rest } = p.cloudWork ?? {};
        const next =
          "all" in what
            ? { ...rest, ...(what.all ? { all: true as const } : {}) }
            : openedWith(p, what.item, what.seen);
        opens(id, next);
        marked(id);
        return next;
      }),
    /** Which of the owner's lists on the server the ones here are. Nothing before any were there. */
    ownLists: (): OwnLists | undefined => {
      const { lists, changed } = mine() ?? {};
      return lists && { lists, ...(changed ? { changed } : {}) };
    },
    listsAre: (lists: OwnLists) => transaction(db, () => keepOwn(lists)),
    /** All that would go of a project, before any of it does (send.ts). It writes nothing. */
    would: (id: string) => wouldSend(db, id, keeps(newMade())),
  };
}
export type SyncShelf = ReturnType<typeof syncShelf>;
