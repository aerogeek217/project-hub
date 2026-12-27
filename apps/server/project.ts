import { createHash, randomInt } from "node:crypto";
import type { z } from "zod";
import { type Project, project } from "../../packages/contracts";
import { toolsLevel } from "../../packages/contracts/clients";
import type { Told } from "../../packages/contracts/crew";
import { discussionCommand } from "../../packages/contracts/discussions";
import { format } from "../../packages/contracts/format";
import {
  type agentCall,
  copied,
  type Level,
  looking,
  type Settings,
  type Standing,
  settings,
} from "../../packages/contracts/server";
import { Conflict } from "../../packages/core";
import type { Owner } from "../../packages/core/clients";
import { cloudRefuses, cloudWords } from "../../packages/core/cloud";
import { keptTold } from "../../packages/core/crew";
import { namesIn as namesInTalk } from "../../packages/core/discussionInbox";
import { applyDiscussion, DiscussionError, readDiscussion } from "../../packages/core/discussions";
import { HowOften } from "../../packages/core/howOften";
import { agentsWrote, waitsForOwner } from "../../packages/core/issueTalk";
import { prefixesOf } from "../../packages/core/keys";
import { spotEvery } from "../../packages/core/levels";
import { checkItem } from "../../packages/core/preferences";
import { searchWords } from "../../packages/core/searchReply";
import { forgetProject } from "../../packages/core/tiers";
import { asksOwner } from "../../packages/core/toOwner";
import type { There } from "../../packages/core/trail";
import { endClaimWaits, WorkError, workspace } from "../../packages/core/work";
import { asWritten, sameDiscussion, sameWork, workOf, writeWork } from "../../packages/core/writes";
import { wrongInput } from "../../packages/core/wrongInput";
import { Again, type Written } from "./again";
import {
  type Asked,
  answer,
  asked,
  asRequest,
  type Colleague,
  digestOf,
  kindOf,
  requestOf,
  thereOf,
  toldList,
} from "./calls";
import { changes, limits, recent, rows, stored } from "./limits";
import { Damaged, type Head, Log, Refused, sealOf } from "./log";
import { Dearer, Full, Meter, type Paid } from "./meter";
import type { Storage } from "./storage";
import { Talk } from "./talk";
import { looks } from "./tools";
import { breath, Turns } from "./turns";

/*
 * One project on the server (B102, ADR 0094). It keeps the project's history, lets the rules of
 * packages/core decide about each change, and passes the history on. Whoever calls it has been
 * checked before (access.ts). It answers with data and throws nothing on purpose, since what it
 * throws loses its kind on the way to another process.
 */

/** Who an agent is, by the key it came with, and who else has one for its projects. */
export type Agent = {
  key: string;
  name: string;
  level: Level;
  /** When the key was made and when it ends, in milliseconds. */
  made?: number;
  ends?: number;
  crew?: readonly Colleague[];
};
type Reply = ReturnType<typeof answer>;
type No = { ok: false; reason: string; why?: string };
const no = (reason: string, why?: string): No => ({ ok: false, reason, ...(why ? { why } : {}) });
/** A part of a copy, or a change, that didn't fit says how far the project is. */
export type Moved = { ok: true; at: Standing } | (No & { at?: Standing });
export const words = {
  noSession:
    "Every write says which session it comes from. Pass your own session ID as session, the same one each time.",
  elsewhere: "There's no such project for this key.",
  newer:
    "Hub on this computer is newer than the server, which doesn't know all of its kinds of entries. Nothing was sent. Update the server first.",
  older:
    "This project has entries that Hub on this computer is too old to read. Update Hub on this computer.",
  serverOlder: "A newer server wrote to this project. This one is too old to read it.",
  there: "This project is on the server already.",
  gone: "This project isn't on the server.",
  damaged:
    "What the server has of this project isn't what was written, so it reads and changes nothing of it. The copies on your computers aren't affected.",
  notSame: "The copy isn't the same as the original. Send it again from the start.",
  large:
    "This project has more in it than the server can take. It stays on this computer, and nothing of it is on the server.",
  full: "This project has as much in it as the server can take, so nothing more can be written to it. It can still be read.",
  keysFull:
    "This project has nearly as much in it as the server can take, so nothing more can be written to it with a key. You can still read it. Tell the owner, who can still write to it from their computers.",
} as const;
const owner = "desktop-owner";
const bare = project.omit({ history: true });
const standingOf = ({ revision, chain, format, whole }: Head): Standing => ({
  ...{ revision, chain, format, whole },
});
/**
 * So many rows more than a single entry, and so many bytes at the most, are written for these texts
 * and what is `beside` them.
 */
function sizeOf(texts: readonly string[], beside = ""): [rows: number, bytes: number] {
  const bytes = [...texts, beside].reduce((sum, text) => sum + 2 * Buffer.byteLength(text), 0);
  return [texts.length > 1 ? 2 + Math.ceil(texts.length / 32 + bytes / 200_000) : 0, bytes];
}
/** What is wrong with what was asked, and not with the server. */
const refusal = (error: unknown) =>
  error instanceof Conflict ||
  error instanceof WorkError ||
  error instanceof DiscussionError ||
  error instanceof Refused ||
  (error instanceof Error && error.name === "ZodError");

/** Each project in this program's memory, the one that was asked for last at the end. */
const held = new Set<WeakRef<ProjectStore>>();
export class ProjectStore {
  readonly #me = new WeakRef(this);
  readonly #at: Meter;
  readonly #id: string;
  readonly #log: Log;
  readonly #talk: Talk;
  readonly #again: Again;
  readonly #turns = new Turns();
  readonly #searches = new HowOften({ session: limits.searches.key, access: limits.searches.all });
  /** The sessions that were asked who they are. */
  readonly #introduced = new Set<string>();
  /** The searches that have to be paid for first, each of which counts once when it comes again. */
  readonly #searching = new Set<string>();
  /** The project as it was up to that chain, once somebody needed the rules. */
  #project: { is: Project; chain: string } | undefined;
  /** How many entries came since their notes were last cut. Until then they're in memory whole. */
  #since = 0;
  readonly #recent: number;
  /** Of so many entries, the newest, the notes stay in memory. */
  constructor(at: Storage, id: string, keep = recent) {
    this.#at = new Meter(at, () => this.weight);
    this.#id = id;
    this.#recent = keep;
    this.#log = new Log(this.#at, keep, (rows) => this.#at.expects(rows));
    this.#talk = new Talk(this.#at, id);
    this.#again = new Again(this.#log);
  }

  /** How far it is, or why nobody can say. */
  stands(): Moved {
    return this.#safely((): Moved => {
      const head = this.#log.head();
      return head ? { ok: true, at: standingOf(head) } : no("gone", words.gone);
    });
  }
  /** The same, or nothing where no copy ever began, or where it doesn't say. */
  look(): Standing | undefined {
    const now = this.stands();
    return now.ok ? now.at : undefined;
  }
  /** Its head, once the first copy is complete and this server can read it. */
  #head(): Head {
    const head = this.#log.head();
    if (!head?.whole) throw new Conflict("unknown");
    if (head.format > format) throw new Refused(words.serverOlder);
    return head;
  }
  #get(): Project {
    const head = this.#head();
    if (this.#project?.chain === head.chain) {
      this.#room(this.weight);
      return this.#project.is;
    }
    // Most calls ask for what is said there as well, so both are paid for at once.
    this.#at.expects(this.#log.rowsOf(head).state + this.#talk.costs());
    const talk = this.#talk.weight || this.#talk.costs() * rows.talk.bytes;
    this.#room((head.weight ?? 0) + talk);
    // The host can have let go of the one that read it before, in this same program.
    forgetProject(this.#id);
    const history = this.#log.read(head);
    const last = history.at(-1);
    if (!last) throw new Damaged("A project has an entry");
    const { id, revision } = { id: this.#id, revision: head.revision };
    const is = { ...bare.parse({ ...last.after, id, revision }), history };
    this.#project = { is, chain: head.chain };
    this.#since = 0;
    return is;
  }
  /** What it takes of the memory now. */
  get weight(): number {
    return this.#log.weight + this.#talk.weight;
  }
  /**
   * Makes room for this project, which takes that much. A host can have several in one program, and
   * that has the memory for all of them. Those that nobody asked for the longest go first, and are
   * read again when somebody does.
   */
  #room(weight: number) {
    let room = stored.memory.all - weight;
    held.delete(this.#me);
    for (const one of [...held].reverse()) {
      const other = one.deref();
      room -= other?.weight ?? 0;
      if (other && room >= 0) continue;
      other?.rests();
      held.delete(one);
    }
    held.add(this.#me);
  }
  /** Lets go of all that it has in memory. */
  rests() {
    this.#project = undefined;
    forgetProject(this.#id);
    this.#log.forget();
    this.#talk.forget();
  }
  /**
   * Saves what a write added, with the request that it came with and the entry which that one gets
   * as its answer, and what else is `beside`. When that fails, the project is read again before
   * anything else.
   */
  #save(
    next: Project,
    had: number,
    sent: { request: string; digest: string; revision: number },
    beside: { text: string; put(): void } = { text: "", put() {} },
  ) {
    const head = this.#head();
    const added = next.history.slice(had).map((entry) => ({ entry, text: JSON.stringify(entry) }));
    this.#at.writes(
      ...sizeOf(
        added.map(({ text }) => text),
        beside.text,
      ),
    );
    const from = this.#project?.chain;
    this.#project = undefined;
    // Another process can have written since this one read the project that it decided by.
    if (head.chain !== from) throw Error("Somebody else wrote to this project");
    // The server's kinds of entries are in it from now on.
    const { chain } = this.#log.add({ ...head, format }, added, () => {
      const { request, revision, digest } = sent;
      const seal = sealOf(request, `${revision} ${digest}`);
      this.#at.run("INSERT INTO sent VALUES(?,?,?,?)", request, revision, digest, seal);
      beside.put();
    });
    this.#since += added.length;
    this.#project = { is: next, chain };
    if (this.#since < this.#recent) return next;
    this.#project = { is: { ...next, history: this.#log.slims(next.history) }, chain };
    this.#since = 0;
    return next;
  }
  /** The owner's lists and defaults, as a computer sent them last. */
  settings(): Settings {
    const { data } = settings.safeParse(this.#log.meta("settings"));
    if (!data) throw new Damaged("Another version wrote the owner's settings");
    return data;
  }
  #digest = (text: string) => createHash("sha256").update(text).digest("base64url");
  /** What agents wrote on the project's issues, which decides what the owner can take back (B166). */
  #wrote = (p: Project) =>
    agentsWrote(
      p,
      this.#talk.topics().map((entries) => readDiscussion(entries)),
    );
  /** Writes by the same rules as the catalog on a computer does, and a request sent again counts once. */
  #work(
    input: unknown,
    client: string,
    agent?: string,
    check?: (p: Project) => void,
    full = false,
    there: There = [],
  ): Project {
    const cmd = workOf(input, agent);
    const digest = this.#digest(sameWork(JSON.stringify([client, cmd])));
    const p = this.#get();
    if (cmd.projectId !== p.id) throw new Conflict("unknown");
    const [had] = this.#at.run("SELECT * FROM sent WHERE request=?", cmd.requestId);
    if (had) {
      if (had.seal !== sealOf(cmd.requestId, `${had.revision} ${had.digest}`))
        throw new Damaged("What became of this request is gone");
      if (had.digest !== digest) throw new Conflict("replayed");
      return asWritten(p, Number(had.revision));
    }
    if (this.#talk.used(cmd.requestId)) throw new Conflict("replayed");
    check?.(p);
    const { lists, returns } = this.settings();
    const now = new Date();
    const next = writeWork(p, cmd, {
      ...{ client, agent, full, now, lists, returns, there, wrote: this.#wrote },
      pick: agent !== undefined && randomInt(spotEvery) === 0,
      // Agents on the owner's computers aren't known here before B106.
      coordinator: there.some((one) => !("limited" in one)),
    });
    // What an undo brings back can be the wait of an agent that may not go on with its work (B182).
    const cut = cmd.action.type === "undo" ? endClaimWaits(next, now, () => false) : undefined;
    const { requestId: request } = cmd;
    return this.#save(cut ?? next, p.history.length, { request, digest, revision: next.revision });
  }
  /** One ID is one write, whatever it wrote (PH-12). */
  #free(request: string) {
    const [had] = this.#at.run("SELECT 1 FROM sent WHERE request=?", request);
    if (had || this.#talk.used(request)) throw new Conflict("replayed");
  }
  /** Writes one message, with the item of a follow-up in the same write, as a computer does. */
  #discuss(...[input, client, by, full = false]: Parameters<NonNullable<Owner["discuss"]>>) {
    const cmd = discussionCommand.parse(input);
    const command = JSON.stringify([client, cmd]);
    const p = this.#get();
    if (cmd.projectId !== p.id) throw new Conflict("unknown");
    const { requestId: request, item } = cmd;
    const sent = this.#talk.sent(request);
    if (sent) {
      if (sameDiscussion(sent.command) !== sameDiscussion(command)) throw new Conflict("replayed");
      return { entry: sent.entry, ...(item ? { project: p } : {}) };
    }
    this.#free(request);
    const [entries = []] = !cmd.discussion ? [] : this.#talk.topics(cmd.discussion);
    const { lists } = this.settings();
    if (item) checkItem(lists, item.fields);
    const names = () => [
      ...namesInTalk([], workspace(p).items.values()),
      ...this.#talk
        .topics()
        .flatMap((all) => all.flatMap((one) => (one.by.kind === "Agent" ? [one.by.name] : []))),
      ...(by.kind === "Agent" ? [by.name] : []),
    ];
    const done = applyDiscussion(p, entries, cmd, {
      ...{ client, by, now: new Date(), guest: false, full, known: (id) => id === p.id },
      waits: (d, about) => waitsForOwner(p, d, about),
      asksOwner: (text) => asksOwner(text, names()),
      judged: { standard: lists.review, pick: false },
    });
    const { entry, project: next } = done;
    const write = { request, topic: cmd.discussion ?? request, entry, command };
    let kept = () => {};
    const put = () => {
      kept = this.#talk.put(write);
    };
    const text = JSON.stringify(entry) + command;
    if (next) {
      const digest = this.#digest(command);
      this.#save(
        next,
        p.history.length,
        { request, digest, revision: next.revision },
        { text, put },
      );
    } else {
      this.#at.writes(...sizeOf([text]));
      this.#at.once(put);
    }
    kept();
    return done;
  }
  /**
   * What the rules for agents ask of a catalog. They turn every error into a refusal, so one that
   * isn't a refusal is told to `broke` first: it has to be known, and the call is worth another try.
   */
  #owner({ key, made = 0 }: Agent, there: There, broke: (error: unknown) => void): Owner {
    const heard = <T>(run: () => T): T => {
      try {
        return run();
      } catch (error) {
        if (!refusal(error)) broke(error);
        throw error;
      }
    };
    const shelf = this.#talk.shelf((request) => this.#free(request));
    // Each of them says when the storage failed, which core only gives a reply for.
    const told = Object.fromEntries(
      Object.entries(shelf).map(([name, run]) => [
        name,
        (...of: unknown[]) => heard(() => (run as (...of: unknown[]) => unknown)(...of)),
      ]),
    ) as typeof shelf;
    const { since, said, keep } = this.#talk.heardBack(key, made);
    return {
      ...told,
      there: () => there,
      heardBack: { since, said: () => heard(said), keep: (all) => heard(() => keep(all)) },
      discuss: (...of) => heard(() => this.#discuss(...of)),
      get: (id) => (id === this.#id ? heard(() => this.#there()) : undefined),
      notes: (id, revisions) =>
        id === this.#id ? heard(() => this.#log.notes(revisions)) : new Map(),
      preferences: () => heard(() => this.settings().lists),
      keyOwner: (prefix) => (heard(() => this.keyed(prefix)) ? this.#id : undefined),
      work: (input, client, agent, check, _images, full) =>
        heard(() => this.#work(input, client, agent, check, full, there)),
    };
  }
  /**
   * Whether the project has that short name, or had it. A project that nobody has read yet is asked
   * for its last entry only.
   */
  keyed(prefix: string): boolean {
    const head = this.#log.head();
    if (!head?.whole) return false;
    if (this.#project) return [...prefixesOf(this.#project.is), ...this.#former()].includes(prefix);
    return this.#log.keyAt(head) === prefix || this.#former().includes(prefix);
  }
  /** The short names it had before it came here. */
  #former(): readonly string[] {
    return copied.shape.former.parse(this.#log.meta("former")) ?? [];
  }
  #there() {
    try {
      return this.#get();
    } catch (error) {
      if (error instanceof Conflict) return undefined;
      throw error;
    }
  }

  /** What the agents said of themselves, which counts for nothing, so what can't be read is gone. */
  #told(): Told[] {
    try {
      return keptTold(toldList.parse(this.#log.meta("told")), Date.now());
    } catch {
      return [];
    }
  }
  /**
   * One call of an agent, by the rules for agents on a computer, as the text of its reply. When it
   * takes more from the host than was paid for it, it says what it needs, and has done nothing yet.
   * Without a price there is no limit.
   */
  ask(agent: Agent, said: z.infer<typeof agentCall>): string;
  ask(
    agent: Agent,
    said: z.infer<typeof agentCall>,
    paid: Paid | undefined,
  ): string | { needs: Paid };
  ask(agent: Agent, said: z.infer<typeof agentCall>, paid?: Paid) {
    const { operation } = Object(said.call) as { operation?: unknown };
    const most = { bytes: stored.bytes.keys, memory: stored.memory.keys, why: words.keysFull };
    const can = looks(operation) ? changes.look : changes.write;
    return this.#at.call({ paid, most, changes: can }, () => this.#ask(agent, said));
  }
  /** The same once the calls of agents before it are done, so that a computer gets in between. */
  asks(agent: Agent, said: z.infer<typeof agentCall>, paid?: Paid) {
    const { operation } = Object(said.call) as { operation?: unknown };
    const rest = operation === "search" ? breath : 0;
    return this.#turns.next(() => this.ask(agent, said, paid), rest);
  }
  #ask(agent: Agent, { session, call }: z.infer<typeof agentCall>): string {
    const { key, name, level, ends, crew = [] } = agent;
    const { data, error } = asked.safeParse(call);
    // What isn't a call at all is told what is wrong with it, as on a computer.
    if (!data) return JSON.stringify(no("invalid", wrongInput(error, call)));
    const { projectId, ...payload } = data.payload;
    const said: Asked = { ...data, payload };
    const refuse = ({ reason, why }: No) =>
      JSON.stringify({ ...no(reason, why), requestId: data.requestId });
    if (projectId !== undefined && projectId !== this.#id)
      return refuse(no("unavailable", words.elsewhere));
    const closed = cloudRefuses(level, said.operation, payload);
    if (closed) return refuse({ ok: false, ...closed });
    if (!session && !looking.has(said.operation)) return refuse(no("invalid", words.noSession));
    const now = Date.now();
    const failed = this.#safely(() => {
      if (this.#there()) this.settings();
      return undefined;
    });
    if (failed) return refuse(failed);
    const search = said.operation === "search" ? `${key} ${said.requestId}` : undefined;
    if (search && !this.#searching.delete(search)) {
      const wait = this.#searches.wait(this, key, now);
      if (wait) return refuse(no("limited", searchWords.often(wait)));
    }

    const broke: unknown[] = [];
    const asks: string[] = [];
    const client = session ? `${key}/${session}` : key;
    const grant = {
      ...{ projectId: this.#id, client, name, tools: toolsLevel },
      ...{ write: level !== "read", full: level === "coordinate", reads: true as const },
      ...(ends === undefined ? {} : { ends }),
    };
    const place = {
      ...{ project: this.#id, grant, crew, session, now },
      owner: this.#owner(agent, thereOf(crew, this.#id, now), (error) => broke.push(error)),
      told: {
        all: () => this.#told(),
        keep: (all: Told[]) => this.#at.once(() => this.#log.setMeta("told", all)),
      },
      introduced: (one: string) => {
        if (this.#introduced.has(one)) return false;
        asks.push(one);
        return true;
      },
    };
    const run = (request: string) => answer(asRequest(said, request), place);
    const writes = !looking.has(said.operation) && said.operation !== "me";
    let reply: Reply;
    try {
      reply = writes ? this.#counted(client, said, now, run) : answer(said, place);
    } catch (error) {
      const full = error instanceof Full;
      if (!full) broke.push(error);
      reply = full ? { ...no("limited", error.why), requestId: data.requestId } : no("internal");
    }
    this.#log.rest();
    if (!broke.length)
      try {
        this.#talk.settle();
      } catch (error) {
        broke.push(error);
      }
    const dearer = broke.find((error) => error instanceof Dearer);
    if (dearer) {
      if (this.#searching.size > 1000) this.#searching.clear();
      if (search) this.#searching.add(search);
      throw dearer;
    }
    if (this.#introduced.size > 1000) this.#introduced.clear();
    for (const one of asks) this.#introduced.add(one);
    const [first] = broke;
    if (!first) return JSON.stringify(reply);
    this.#project = undefined;
    this.#talk.forget();
    const why = this.#safely((): undefined => {
      throw first;
    });
    return why ? refuse(why) : JSON.stringify(reply);
  }
  /**
   * A write that a session sends again at once, because it never heard of the first, counts once,
   * though it comes as another request (B105). An app gives up on a call after a while, and the agent
   * then sends it anew.
   */
  #counted(client: string, call: Asked, now: number, run: (request: string) => Reply): Reply {
    const { requestId } = call;
    const request = requestOf(call);
    const before = this.#there()?.revision;
    if (before === undefined) return { ...run(request), requestId };
    const already = { requestId, already: cloudWords.already };
    // This very request was answered from another one, so that is all it is ever good for.
    const stands = this.#again.stands(client, request);
    if (stands !== undefined) {
      const reply = run(stands);
      return reply.ok ? { ...reply, ...already } : { ...reply, requestId };
    }
    const kind = kindOf(call);
    if (!kind) return { ...run(request), requestId };
    const digest = digestOf(call);
    const had = this.#again.same(client, digest, request, now);
    if (had && (kind === "adds" || !this.#changed(had))) {
      const reply = run(had.first);
      if (reply.ok) {
        this.#again.keep(client, digest, request, had, now);
        return { ...reply, ...already };
      }
    }
    const reply = run(request);
    const after = this.#there()?.revision ?? before;
    // Only a message leaves the project's history as it is. Anything else that does wrote nothing.
    if (reply.ok && (after > before || call.operation === "discuss"))
      this.#again.keep(client, digest, request, { first: request, at: now, before, after }, now);
    return { ...reply, requestId };
  }
  /**
   * Whether what a write set has changed since, by whomever, so that the same one is meant anew. The
   * revision it comes with then decides whether that agent knows, as for any other write. A note
   * alone changes nothing, but one can end what an issue waits for.
   */
  #changed({ before, after }: Written): boolean {
    const { history } = this.#there() ?? { history: [] };
    type Work = NonNullable<Project["history"][number]["work"]>;
    const about = (work: Work) => ("item" in work ? work.item.id : work.type);
    const waits = (work: Work) => ("item" in work ? JSON.stringify(work.item.wait) : undefined);
    const works = (from: number, to?: number) =>
      history.slice(from, to).flatMap(({ work }) => work ?? []);
    const set = new Map(works(before, after).map((work) => [about(work), waits(work)]));
    return works(after).some((work) => {
      if (!set.has(about(work))) return false;
      const says = work.type === "comment" || work.type === "progress";
      return !says || waits(work) !== set.get(about(work));
    });
  }
  /** A change by the owner, on one of their computers. It gets the entry like everyone else. */
  change(input: unknown): Moved {
    const most = { bytes: stored.bytes.all, memory: stored.memory.all, why: words.full };
    const done = this.#at.call({ most }, () =>
      this.#safely((): Moved => {
        this.#work(input, owner);
        return { ok: true, at: this.look() as Standing };
      }),
    ) as Moved;
    this.#log.rest();
    return done.ok ? done : { ...done, ...(this.look() ? { at: this.look() } : {}) };
  }
  configure(input: unknown): Moved {
    return this.#safely((): Moved => {
      const head = this.#head();
      const next = settings.parse(input);
      this.#at.once(() => this.#log.setMeta("settings", next));
      return { ok: true, at: standingOf(head) };
    });
  }
  /** The history after an entry, packed, for a computer that knows the kinds of entries in it. */
  after(revision: number, knows: number) {
    return this.#safely(() => {
      const head = this.#head();
      if (knows < head.format) return no("older", words.older);
      return { ok: true as const, revision: head.revision, page: this.#log.after(head, revision) };
    });
  }
  /**
   * The next part of a first copy, from entry `from` on. A part that is there already, since only
   * the answer was lost, isn't taken again: the answer says how far it is, and the computer goes on
   * from there. The first part begins anew in place of a copy that was never finished.
   */
  copy(from: number, packed: Uint8Array, knows: number): Moved {
    const done = this.#safely((): Moved => {
      if (knows > format) return no("newer", words.newer);
      const had = this.#log.head();
      if (had?.whole) return no("there", words.there);
      if (from !== 1 && (!had || from !== had.revision + 1)) return no("order");
      this.#project = undefined;
      // What can't be taken is refused before anything of an unfinished copy goes.
      const added = this.#log.entriesIn(packed, from);
      // A computer that was updated in the middle can have sent newer kinds of entries since.
      const head =
        from === 1 || !had
          ? this.#log.begin(knows)
          : { ...had, format: Math.max(had.format, knows) };
      const fits = ({ weight = 0 }: Head) => {
        const { bytes, memory } = stored;
        if (this.#at.size > bytes.copy || weight > memory.copy) throw new Full(words.large);
      };
      try {
        return { ok: true, at: standingOf(this.#log.add(head, added, fits)) };
      } catch (error) {
        // It can't ever be finished, so what was there of it goes and takes no room.
        if (error instanceof Full) this.#log.drop();
        throw error;
      }
    });
    const at = done.ok ? undefined : this.look();
    return at ? { ...done, at } : done;
  }
  /**
   * The copy is complete, if it is the same as the original. From now on the server has the last word.
   * When only the answer to that was lost, it is said again, whatever came since, and changes nothing.
   */
  finish(input: unknown): Moved {
    return this.#safely((): Moved => {
      const { revision, chain, settings: sent, former = [] } = copied.parse(input);
      const head = this.#log.head();
      if (!head) return no("gone", words.gone);
      if (head.whole)
        return this.#log.chainAt(revision) === chain
          ? { ok: true, at: standingOf(head) }
          : no("there", words.there);
      if (head.revision !== revision || head.chain !== chain || !this.#log.sound(head))
        return no("differs", words.notSame);
      const whole = { ...head, whole: true };
      this.#at.once(() => {
        this.#log.setMeta("settings", sent);
        this.#log.setMeta("former", former);
        this.#log.setMeta("head", whole);
      });
      this.#talk.open();
      return { ok: true, at: standingOf(whole) };
    });
  }

  /** Says why something can't be done. What nobody expects goes on to whoever logs it. */
  #safely<T>(run: () => T): T | No {
    try {
      return run();
    } catch (error) {
      if (error instanceof Damaged) return no("damaged", words.damaged);
      if (error instanceof Refused) return no("invalid", error.message);
      if (error instanceof Conflict)
        return error.why === "unknown" ? no("gone", words.gone) : no("conflict", error.why);
      if (error instanceof Full) return no("full", error.why);
      if (error instanceof WorkError) return no(error.reason, error.why);
      if (error instanceof Error && error.name === "ZodError") return no("invalid");
      throw error;
    }
  }
}
