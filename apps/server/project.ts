import { createHash, randomInt } from "node:crypto";
import type { z } from "zod";
import { extended, type Project, project } from "../../packages/contracts";
import { toolsLevel } from "../../packages/contracts/clients";
import type { Told } from "../../packages/contracts/crew";
import { discussionCommand } from "../../packages/contracts/discussions";
import { format } from "../../packages/contracts/format";
import {
  type agentCall,
  type Level,
  looking,
  type Standing,
} from "../../packages/contracts/server";
import {
  type Adding,
  adding,
  type Copied,
  type CopyOf,
  copying,
  type Home,
  type Listed,
  moving,
  type Newer,
  type Reached,
  type Shared,
  type Written,
  written,
} from "../../packages/contracts/sync";
import { Conflict } from "../../packages/core";
import { entryFrom, follows } from "../../packages/core/arriving";
import { strangeIn } from "../../packages/core/byKey";
import { type Owner, refusalWords } from "../../packages/core/clients";
import { cloudRefuses, cloudWords } from "../../packages/core/cloud";
import { clockOff } from "../../packages/core/computers";
import { keptTold } from "../../packages/core/crew";
import { namesIn as namesInTalk } from "../../packages/core/discussionInbox";
import { applyDiscussion, DiscussionError, readDiscussion } from "../../packages/core/discussions";
import { type Colleague, thereOf } from "../../packages/core/elsewhere";
import { HowOften } from "../../packages/core/howOften";
import { agentsWrote, waitsForOwner } from "../../packages/core/issueTalk";
import { prefixesOf } from "../../packages/core/keys";
import { limitIn } from "../../packages/core/latest";
import { spotEvery } from "../../packages/core/levels";
import { isPaused } from "../../packages/core/pauses";
import { checkItem } from "../../packages/core/preferences";
import { versionsAlone } from "../../packages/core/rulesText";
import { searchWords } from "../../packages/core/searchReply";
import { haveText, isAt, writtenText } from "../../packages/core/synced";
import { forgetProject } from "../../packages/core/tiers";
import { asksOwner } from "../../packages/core/toOwner";
import type { There } from "../../packages/core/trail";
import { endClaimWaits, refused, WorkError, workspace } from "../../packages/core/work";
import { asWritten, sameDiscussion, sameWork, workOf, writeWork } from "../../packages/core/writes";
import { wrongInput } from "../../packages/core/wrongInput";
import { chained, signedIt } from "../../packages/platform/signing";
import { Again, type Written as Lately } from "./again";
import {
  type Asked,
  answer,
  asked,
  asRequest,
  digestOf,
  kindOf,
  requestOf,
  toldList,
} from "./calls";
import type { RulesHere } from "./desk";
import { type Good, type Turned, tooMany } from "./keys";
import { changes, limits, recent, rows, stored } from "./limits";
import { Damaged, type Head, jsonOf, Log, Refused, sealOf, textsIn } from "./log";
import { Dearer, Full, Meter, type Paid } from "./meter";
import type { Storage } from "./storage";
import { Talk, type Write } from "./talk";
import { looks } from "./tools";
import { breath, Turns, UnderWay } from "./turns";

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
  /** The owner's lists and defaults, without which no rule applies. */
  shared?: Pick<Shared, "lists" | "returns" | "pause"> | undefined;
  /** Whether all agents are paused, where that was asked after those lists. */
  paused?: boolean;
  /** Which of the owner's rules for agents count, once a computer has sent them. */
  rules?: RulesHere | undefined;
};
/** The calls that a session starts with. Each says which of the owner's rules count here. */
const early = new Set(["standard", "queue", "next", "list", "inspect", "claim"]);
function rulesSaid({ rules }: Agent, project: string) {
  if (!rules) return {};
  const own = rules.projects[project] ?? 0;
  const said = versionsAlone({
    state: rules.shared || own || rules.documents ? "there" : "none",
    ...{ shared: rules.shared, project: own, documents: [] },
    has: { shared: rules.shared > 0, project: own > 0 },
  });
  return said ? { rules: said } : {};
}
type Reply = ReturnType<typeof answer>;
type No = { ok: false; reason: string; why?: string };
const no = (reason: string, why?: string): No => ({ ok: false, reason, ...(why ? { why } : {}) });
/**
 * A part of a copy, or a change, that didn't fit says how far the project is. `now` is for the store
 * that lists the projects, and not for whoever asked.
 */
export type Moved = { ok: true; at: Standing; now?: Listed } | (No & { at?: Standing });
/** The answer to an agent, and how the project is listed once that changed something in it. */
export type Said = string | { reply: string; now: Listed };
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
  anew: "This project was sent to the server anew since. Look at what it says now.",
  follows: "This change doesn't begin with the project as it was.",
  signedOrder: "What computers signed doesn't fit this copy, or isn't in order.",
  moved: "Somebody else changed this project first.",
  behind:
    "The server has less of this project than this computer, so it isn't the state that it gave before.",
  unsigned: "What came isn't signed by the computer that sent it.",
  clock: "This is from later than the server's clock. Set the clock of this computer.",
  nothing: "There is nothing in this change.",
  away: (name: string) =>
    `This project is only on the computer "${name}" for now, so nobody else can change it.`,
  notAway: "This project isn't only on one computer, so it can't be taken off the server.",
  noLists:
    "The server doesn't have the owner's lists and defaults, which it needs for every rule. Hub on one of their computers sends them.",
  gone: "This project isn't on the server.",
  damaged:
    "What the server has of this project isn't what was written, so it reads and changes nothing of it. The copies on your computers aren't affected.",
  notSame: "The copy isn't the same as the original. Send it again from the start.",
  times: "The number of this copy doesn't follow the one before it.",
  /** To an agent that sends a request again which it sent before the project was sent anew. */
  sentBefore:
    "One of the owner's computers sent this project to the server anew after you sent this. Read the item again. If your change isn't there, send it once more with a new request ID.",
  large:
    "This project has more in it than the server can take. It stays on this computer, and nothing of it is on the server.",
  full: "This project has as much in it as the server can take, so nothing more can be written to it. It can still be read.",
  keysFull:
    "This project has nearly as much in it as the server can take, so nothing more can be written to it with a key. You can still read it. Tell the owner, who can still write to it from their computers.",
} as const;
const bare = project.omit({ history: true });
const reachedOf = ({ revision, chain, said, saidChain }: Reached): Reached => ({
  ...{ revision, chain, said, saidChain },
});
const standingOf = ({ format, whole, home, copied, ...at }: Head): Standing => ({
  ...{ ...reachedOf(at), format, whole },
  ...(copied ? { copy: copied.of.id } : {}),
  ...(home ? { home } : {}),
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

/**
 * So much higher than the number of the copy before it can that of a new one be, or than nothing on
 * a server that has none, as after it was lost. It's higher by more than one where the server was put
 * back to an earlier state.
 */
const mostTimes = 10_000;
/** So long after its last part a copy that was to take the place of another one is given up. */
const givenUp = 24 * 60 * 60_000;
/** A complete copy that another one takes the place of, and how far the computer has seen it. */
export type Instead = { id: string; home?: string | undefined } & Pick<
  Reached,
  "revision" | "said"
>;

/** When a key was last looked at, and how to do that again. */
export type Looked = {
  seen: number;
  again(): Promise<Good | Turned> | Good | Turned;
};

/** What the tables of a copy begin with while the complete one is still there. */
const beside = "next_";
/** Each project in this program's memory, the one that was asked for last at the end. */
const held = new Set<WeakRef<ProjectStore>>();
/** The two parts that a copy is stored by. */
type Side = { log: Log; talk: Talk };
export class ProjectStore {
  readonly #me = new WeakRef(this);
  readonly #at: Meter;
  readonly #id: string;
  get id() {
    return this.#id;
  }
  readonly #log: Log;
  readonly #talk: Talk;
  /**
   * A copy that takes the place of the complete one, in tables beside that. The project goes on as it
   * is until all of the new one is here, and stays like that when the rest of it never comes.
   */
  readonly #aside: Side;
  readonly #again: Again;
  readonly #turns = new Turns();
  /** The calls of agents that are here, whether they run or wait. */
  readonly #underWay = new UnderWay(limits.atOnce, 2 * limits.arrives);
  /** When each key was last looked at from here. */
  readonly #good = new Map<string, { at: number; paused: boolean }>();
  readonly #searches = new HowOften({ session: limits.searches.key, access: limits.searches.all });
  /** The sessions that were asked who they are. */
  readonly #introduced = new Set<string>();
  /** The owner's lists and defaults, for the call that runs. */
  #shared: Agent["shared"];
  #paused = false;
  /** Something was written that the list of projects may not know of yet. */
  #news = false;
  /** The searches that have to be paid for first, each of which counts once when it comes again. */
  readonly #searching = new Set<string>();
  /** The project as it was up to that chain, once somebody needed the rules. */
  #project: { is: Project; chain: string } | undefined;
  /** How many entries came since their notes were last cut. Until then they're in memory whole. */
  #since = 0;
  readonly #recent: number;
  /** Of so many entries, the newest, the notes stay in memory. */
  constructor(at: Storage, id: string, keep = recent) {
    const besides = () => this.#asideHead()?.bytes ?? 0;
    this.#at = new Meter(at, () => this.#has, besides);
    this.#id = id;
    this.#recent = keep;
    this.#log = new Log(this.#at, keep, (rows) => this.#at.expects(rows));
    this.#talk = new Talk(this.#at, id);
    this.#aside = {
      log: new Log(this.#at, keep, () => {}, beside),
      talk: new Talk(this.#at, id, beside),
    };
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
  #head(): Head & { copied: Copied } {
    const head = this.#log.head();
    if (!head?.whole) throw new Conflict("unknown");
    const { copied } = head;
    if (!copied) throw new Damaged("Nobody signed this copy");
    if (head.format > format) throw new Refused(words.serverOlder);
    return { ...head, copied };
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
    this.#room((head.weight ?? 0) + talk + this.#underWay.bytes);
    // The host can have let go of the one that read it before, in this same program.
    forgetProject(this.#id);
    this.#asideRests();
    const history = this.#log.read(head);
    const last = history.at(-1);
    if (!last) throw new Damaged("A project has an entry");
    const { id, revision } = { id: this.#id, revision: head.revision };
    const is = { ...bare.parse({ ...last.after, id, revision }), history };
    this.#project = { is, chain: head.chain };
    this.#since = 0;
    return is;
  }
  /** What it takes of the memory now, with the calls that wait in front of it. */
  get weight(): number {
    const { log, talk } = this.#aside;
    return this.#has + log.weight + talk.weight + this.#underWay.bytes;
  }
  /** The same without those, which is what decides how much can still be written to it. */
  get #has(): number {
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
    for (const { log, talk } of [this.#main, this.#aside]) {
      log.forget();
      talk.forget();
    }
  }
  get #main(): Side {
    return { log: this.#log, talk: this.#talk };
  }
  /** The memory is large enough for one of the two copies, so the other one is read anew later. */
  #asideRests() {
    this.#aside.log.forget();
    this.#aside.talk.forget();
  }
  /** How far a copy is that takes the place of the complete one. One that can't be read is none. */
  #asideHead(): Head | undefined {
    try {
      return this.#aside.log.head();
    } catch (error) {
      if (error instanceof Damaged) return undefined;
      throw error;
    }
  }
  /**
   * Saves what a write added, with the request that it came with and the entry which that one gets
   * as its answer, and the message that belongs to it. When that fails, the project is read again
   * before anything else.
   */
  #save(
    next: Project,
    had: number,
    sent: { request: string; digest: string; revision: number },
    message?: Write,
  ) {
    const head = this.#head();
    const added = next.history.slice(had).map((entry) => ({ entry, text: JSON.stringify(entry) }));
    this.#at.writes(
      ...sizeOf(
        added.map(({ text }) => text),
        message ? JSON.stringify(message.entry) + message.command : "",
      ),
    );
    const from = this.#project?.chain;
    // No computer would take one of these, and the project would stop on all of them.
    if (strangeIn(this.#project?.is, next.history.slice(had)))
      throw refused("forbidden", cloudWords.owner);
    this.#project = undefined;
    // Another process can have written since this one read the project that it decided by.
    if (head.chain !== from) throw Error("Somebody else wrote to this project");
    let kept = () => {};
    // The server's kinds of entries are in it from now on.
    const { chain } = this.#log.add({ ...head, format }, added, () => {
      const { request, revision, digest } = sent;
      const seal = sealOf(request, `${revision} ${digest}`);
      this.#at.run("INSERT INTO sent VALUES(?,?,?,?)", request, revision, digest, seal);
      if (!message) return undefined;
      kept = this.#talk.put(message);
      return Talk.after(head, message);
    });
    kept();
    this.#news = true;
    return this.#holds(next, added.length, chain);
  }
  /** Keeps the project in memory as it is after so many new entries. */
  #holds(next: Project, added: number, chain: string): Project {
    this.#since += added;
    this.#project = { is: next, chain };
    if (this.#since < this.#recent) return next;
    this.#project = { is: { ...next, history: this.#log.slims(next.history) }, chain };
    this.#since = 0;
    return next;
  }
  /** The owner's lists and defaults, which the store for access has and gives with each call. */
  #settings(): NonNullable<Agent["shared"]> {
    if (!this.#shared) throw new Refused(words.noLists);
    return this.#shared;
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
      // Whoever lost the answer to the first one didn't pass on what is new either.
      this.#news = true;
      return asWritten(p, Number(had.revision));
    }
    this.#isNew(cmd.requestId);
    if (this.#talk.used(cmd.requestId)) throw new Conflict("replayed");
    check?.(p);
    const { lists, returns } = this.#settings();
    const now = new Date();
    const next = writeWork(p, cmd, {
      ...{ client, agent, full, now, lists, there, wrote: this.#wrote },
      returns: limitIn(returns?.[this.#id]) ?? undefined,
      pick: agent !== undefined && randomInt(spotEvery) === 0,
      coordinator: there.some((one) => !("limited" in one)),
    });
    // What an undo brings back can be the wait of an agent that may not go on with its work (B182).
    const cut = cmd.action.type === "undo" ? endClaimWaits(next, now, () => false) : undefined;
    const { requestId: request } = cmd;
    return this.#save(cut ?? next, p.history.length, { request, digest, revision: next.revision });
  }
  /** What was sent to an earlier copy can be in this one, and nobody can tell from here. */
  #isNew(request: string) {
    if (this.#log.sentBefore(request)) throw refused("invalid", words.sentBefore);
  }
  /** One ID is one write, whatever it wrote (PH-12). */
  #free(request: string) {
    this.#isNew(request);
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
      // One that came from a computer has none, and no request of an agent's is the same as that.
      if (!sent.command || sameDiscussion(sent.command) !== sameDiscussion(command))
        throw new Conflict("replayed");
      this.#news = true;
      return { entry: sent.entry, ...(item ? { project: p } : {}) };
    }
    this.#free(request);
    const [entries = []] = !cmd.discussion ? [] : this.#talk.topics(cmd.discussion);
    const { lists } = this.#settings();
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
    const message = { request, topic: cmd.discussion ?? request, entry, command };
    if (next) {
      const { revision } = next;
      const digest = this.#digest(command);
      this.#save(next, p.history.length, { request, digest, revision }, message);
      return done;
    }
    this.#at.writes(...sizeOf([JSON.stringify(entry) + command]));
    const head = this.#head();
    let kept = () => {};
    this.#log.add({ ...head, format }, [], () => {
      kept = this.#talk.put(message);
      return Talk.after(head, message);
    });
    kept();
    this.#news = true;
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
      preferences: () => heard(() => this.#settings().lists),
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
    return this.#log.fieldsAt(head)?.key === prefix || this.#former().includes(prefix);
  }
  /** The short names it had before it came here. */
  #former(): readonly string[] {
    return copying.shape.former.parse(this.#log.meta("former"));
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
  /**
   * The same once the calls of agents before it are done, so that a computer gets in between. A key
   * that the owner revoked while its calls waited here, or that lost this project, does nothing with
   * them. One look counts for all of its calls that come within a moment.
   */
  async asks(
    agent: Agent,
    said: z.infer<typeof agentCall>,
    paid?: Paid,
    looked?: Looked,
  ): Promise<Said | { needs: Paid } | { stopped: Turned }> {
    // A letter can take two bytes.
    const done = this.#underWay.enters(agent.key, 2 * JSON.stringify(said).length);
    if (!done) return { stopped: tooMany };
    try {
      return await this.#inTurn(agent, said, paid, looked);
    } finally {
      done();
    }
  }
  #inTurn(
    agent: Agent,
    said: z.infer<typeof agentCall>,
    paid: Paid | undefined,
    looked: Looked | undefined,
  ) {
    const { operation } = Object(said.call) as { operation?: unknown };
    const { key } = agent;
    const rest = operation === "search" ? breath : 0;
    return this.#turns.next(async (): Promise<Said | { needs: Paid } | { stopped: Turned }> => {
      const { seen = 0 } = looked ?? {};
      let last = this.#good.get(key);
      if (looked && Date.now() - Math.max(seen, last?.at ?? 0) > limits.seen) {
        const now = Date.now();
        const good = await looked.again();
        this.#good.delete(key);
        if (!good.ok) return { stopped: good };
        last = { at: now, paused: !!good.paused };
        this.#good.set(key, last);
      }
      // The owner can have paused all agents since this call came in.
      const now = last && last.at >= seen ? { ...agent, paused: last.paused } : agent;
      const reply = this.ask(now, said, paid);
      if (!this.#news || typeof reply !== "string") return reply;
      const listed = this.#listed();
      this.#news = false;
      return { reply, now: listed };
    }, rest);
  }
  /** How it should be in the list of projects. While a first copy is on its way, that isn't known. */
  listed(): Listed | "copying" | undefined {
    const came = this.#asideHead()?.came;
    if (came !== undefined && Date.now() - came > givenUp) this.#dropsAside();
    const head = this.#log.head();
    return head && (head.whole ? this.#listed() : "copying");
  }
  /** How the store for access lists it, so that a computer finds what is new at one look. */
  #listed(): Listed {
    const head = this.#head();
    const { title = "", key } = this.#project?.is ?? this.#log.fieldsAt(head) ?? {};
    const { format, home, moves = 0, copied } = head;
    return {
      ...{ id: this.#id, title, ...(key ? { prefix: key } : {}), at: reachedOf(head), format },
      copy: copied.of.id,
      ...{ ...(home ? { home } : {}), n: head.revision + head.said + moves },
    };
  }
  #ask(agent: Agent, { session, call }: z.infer<typeof agentCall>): string {
    const { key, name, level, ends, crew = [], shared } = agent;
    this.#shared = shared;
    this.#paused = agent.paused ?? isPaused(shared?.pause);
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
      if (!this.#there()) return undefined;
      this.#settings();
      if (looks(said.operation)) return undefined;
      if (this.#paused) return no("paused", refusalWords.paused);
      const { home } = this.#head();
      return home ? no("paused", cloudWords.away(home.name)) : undefined;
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
    if (reply.ok && early.has(said.operation)) reply = { ...reply, ...rulesSaid(agent, this.#id) };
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
  #changed({ before, after }: Lately): boolean {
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
  /**
   * A change from a computer, finished and signed (ADR 0098). The rules ran there on the state that
   * it follows, so it counts only where the project is still in that state. Sent again, since the
   * answer was lost, it counts once.
   */
  add(input: unknown, key: string): Moved {
    const most = { bytes: stored.bytes.all, memory: stored.memory.all, why: words.full };
    const run = () => this.#safely(() => this.#adds(adding.parse(input), key));
    this.#asideRests();
    const done = this.#at.call({ most }, run) as Moved;
    this.#log.rest();
    return done.ok ? done : this.#where(done);
  }
  /** What was refused, with how far the project is. */
  #where(done: No): Moved {
    const at = this.look();
    return at ? { ...done, at } : done;
  }
  /** Whether that signature is there already, over what ends at that point. */
  #signed({ revision, said }: Reached, signature: string) {
    const [had] = this.#log.signed(revision + said - 1, 1);
    return had?.signature === signature;
  }
  #adds({ from, to, signature, copy, ...sent }: Adding, key: string): Moved {
    const head = this.#head();
    const { of } = head.copied;
    if (of.id !== copy) return no("anew", words.anew);
    if (!isAt(from, head)) {
      if (this.#signed(to, signature)) return this.#stands();
      return head.home && head.home.key !== key
        ? no("away", words.away(head.home.name))
        : no("moved", words.moved);
    }
    if (head.home && head.home.key !== key) return no("away", words.away(head.home.name));
    if (sent.format > format) return no("newer", words.newer);
    if (!signedIt(key, writtenText(of, this.#id, from, to, sent.format), signature))
      return no("unsigned", words.unsigned);
    if (!sent.entries.length && !sent.messages.length) return no("invalid", words.nothing);
    const added = sent.entries.map((text, i) => ({
      ...{ text, entry: entryFrom(text, from.revision + 1 + i) },
    }));
    const said = this.#talk.reads(sent.messages, head);
    const chain = sent.entries.reduce(chained, from.chain);
    if (!isAt(to, { revision: from.revision + added.length, chain, ...said.to }))
      return no("differs", words.notSame);
    const all = added.map(({ entry }) => entry);
    if (all.length && !follows(this.#log.fieldsAt(head), all)) return no("invalid", words.follows);
    const latest = Date.now() + clockOff;
    const times = [...added.map(({ entry }) => entry.at), ...said.times];
    if (times.some((at) => Date.parse(at) > latest)) return no("clock", words.clock);
    this.#at.writes(...sizeOf(sent.entries, sent.messages.join("")));
    const had = this.#project?.chain === head.chain ? this.#project.is : undefined;
    this.#project = undefined;
    let kept = () => {};
    this.#log.add({ ...head, format: Math.max(head.format, sent.format) }, added, () => {
      kept = said.store();
      this.#log.signs({
        ...{ from: [from.revision, from.said], to: [to.revision, to.said] },
        ...{ key, format: sent.format, signature },
      });
      return said.to;
    });
    kept();
    const last = added.at(-1)?.entry;
    if (had && last) {
      const next = { ...last.after, id: this.#id, revision: to.revision };
      this.#holds(extended(had.history, next, all), added.length, chain);
    } else if (had) this.#project = { is: had, chain };
    return this.#stands();
  }
  /** How far it is after a change, also for the store that lists the projects. */
  #stands(): Moved {
    return { ok: true, at: standingOf(this.#head()), now: this.#listed() };
  }
  /**
   * What is new after so many entries and messages, for a computer that knows the kinds of entries in
   * it. What a computer signed comes as a whole, unless that alone is more than one part. As text,
   * which is quicker to pass on.
   */
  page(revision: number, said: number, knows: number): { ok: true; text: string } | Moved {
    const done = this.newer(revision, said, knows);
    return done.ok ? { ok: true, text: JSON.stringify(done) } : done;
  }
  newer(revision: number, said: number, knows: number): Newer | (No & { at?: Standing }) {
    const done = this.#safely((): Newer | No => {
      const head = this.#head();
      if (knows < head.format) return no("older", words.older);
      if (revision > head.revision || said > head.said) return no("behind", words.behind);
      const [entries, messages]: [string[], string[]] = [[], []];
      const from = [this.#log.texts(head, revision), this.#talk.texts(said)] as const;
      let size = 0;
      /** Takes what comes up to there, and says whether all of that fits. */
      const upTo = (to: Written["to"]) => {
        const needs = [to[0] - revision, to[1] - said] as const;
        for (const [i, list] of [entries, messages].entries())
          while (list.length < (needs[i] ?? 0)) {
            if (size >= limits.page) return false;
            const next = from[i]?.next();
            if (!next || next.done) throw new Damaged("A part of the project is missing");
            list.push(next.value);
            size += next.value.length;
          }
        return true;
      };
      const signed = this.#log.signed(revision + said, limits.signed);
      const written: Written[] = [];
      let fits = true;
      for (const one of signed) {
        fits = upTo(one.from);
        if (!fits) break;
        const [had, heard] = [entries.length, messages.length];
        fits = upTo(one.to);
        if (fits || !(had || heard)) written.push(one);
        else {
          entries.length = had;
          messages.length = heard;
        }
        if (!fits) break;
      }
      // After the last one of these comes what agents with a key wrote, unless there are more.
      if (fits && signed.length < limits.signed) upTo([head.revision, head.said]);
      const { home } = head;
      return {
        ...{ ok: true, copy: head.copied, at: reachedOf(head), entries, messages, written },
        ...(home ? { home } : {}),
      };
    });
    return done.ok ? done : (this.#where(done) as No & { at?: Standing });
  }
  /**
   * The next part of a first copy, from entry `from` on, or from that message on once all entries are
   * there, or from that change on that a computer signed before, in this copy or an earlier one. A
   * part that is there already, since only the answer was lost, isn't taken again: the answer says
   * how far it is, and the computer goes on from there. The first part begins anew in place of a
   * copy that was never finished.
   *
   * A finished one is replaced only where the owner's computer names it and says how far it saw it,
   * so nothing goes that it doesn't know of. One that nobody can read any more can always be. It
   * stays as it is until the new one is complete (`#aside`).
   */
  copy(
    from: number,
    packed: Uint8Array,
    knows: number,
    what: "entries" | "messages" | "written" = "entries",
    by: { key: string; instead?: Instead } = { key: "" },
  ): Moved {
    const done = this.#safely((): Moved => {
      if (knows > format) return no("newer", words.newer);
      const to = this.#goesTo(what === "entries" && from === 1, by);
      if ("ok" in to) return to;
      const { side, had } = to;
      const { log, talk } = side;
      const besides = log === this.#log ? 0 : this.#at.size - (had?.bytes ?? 0);
      const now = () => ({ bytes: this.#at.size - besides, came: Date.now() });
      if (what === "written") return this.#takes(log, from, packed, had, now);
      const messages = what === "messages";
      const next = messages ? had && had.said + 1 : (had?.revision ?? 0) + 1;
      if (from !== next && (messages || from !== 1)) return no("order");
      this.#project = undefined;
      if (log !== this.#log) {
        // The one that others go on with is read again when somebody asks for it.
        forgetProject(this.#id);
        this.#log.forget();
        this.#talk.forget();
      }
      const fits = ({ weight = 0 }: Head) => {
        const { bytes, memory } = stored;
        const has = now();
        if (has.bytes > bytes.copy || weight + talk.weight > memory.copy)
          throw new Full(words.large);
        return has;
      };
      try {
        if (messages && had) {
          talk.open();
          const said = talk.reads(textsIn(packed), had);
          let kept = () => {};
          const head = log.add(had, [], () => {
            kept = said.store();
            return { ...said.to, ...now() };
          });
          kept();
          fits(head);
          return { ok: true, at: standingOf(head) };
        }
        // What can't be taken is refused before anything of an earlier copy goes.
        const added = log.entriesIn(packed, from);
        // A computer that was updated in the middle can have sent newer kinds of entries since.
        const head =
          from === 1 || !had
            ? this.#begins(side, knows, to.instead)
            : { ...had, format: Math.max(had.format, knows) };
        return { ok: true, at: standingOf(log.add(head, added, fits)) };
      } catch (error) {
        // It can't ever be finished, so what was there of it goes and takes no room.
        if (error instanceof Full) this.#stopsAt(side);
        throw error;
      }
    });
    if (done.ok) return done;
    const aside = this.#asideHead();
    return aside ? { ...done, at: standingOf(aside) } : this.#where(done);
  }
  /**
   * Where a part of a copy goes: beside the complete one that it takes the place of, or to where
   * there is none yet. `had` is what is there of it. It says why, where none can begin here.
   */
  #goesTo(
    begins: boolean,
    { key, instead }: { key: string; instead?: Instead },
  ): { side: Side; had?: Head | undefined; instead?: Head["instead"] } | No {
    const there = this.#complete();
    if (!there) return { side: this.#main, had: this.#log.head() };
    const had = this.#asideHead();
    if (begins && instead) {
      const n = there === "damaged" ? undefined : there.copied?.of.n;
      const why = this.#differs(there, instead, key);
      return why ?? { side: this.#aside, had, instead: { ...instead, ...(n ? { n } : {}) } };
    }
    if (had && !begins) return { side: this.#aside, had };
    if (there === "damaged") throw new Damaged("What the server has can't be read");
    return no("there", words.there);
  }
  /** The complete copy that is here, or nothing. `damaged` is for one that nobody can read. */
  #complete(): Head | "damaged" | undefined {
    try {
      const head = this.#log.head();
      return head?.whole ? head : undefined;
    } catch (error) {
      if (error instanceof Damaged) return "damaged";
      throw error;
    }
  }
  /** Why another copy can't take the place of the complete one, which has to be as that computer saw it. */
  #differs(there: Head | "damaged", instead: Instead, key: string): No | undefined {
    if (there === "damaged") return undefined;
    if (there.copied?.of.id !== instead.id) return no("there", words.there);
    // The owner can have seen that another computer has it to itself, and means that one too.
    if (there.home && ![key, instead.home].includes(there.home.key))
      return no("away", words.away(there.home.name));
    if (there.revision !== instead.revision || there.said !== instead.said)
      return no("moved", words.moved);
    return undefined;
  }
  /**
   * What computers signed of what the copy has. Whose signature counts and for which copy it was,
   * each computer that reads it checks. Here they only have to be in order and within the copy.
   */
  #takes(
    log: Log,
    from: number,
    packed: Uint8Array,
    head: Head | undefined,
    now: () => Partial<Head>,
  ): Moved {
    if (!head) return no("gone", words.gone);
    const all = textsIn(packed).map((text) => written.parse(jsonOf(text)));
    if (from !== 1 && from !== log.lastSigned().count + 1) return no("order");
    this.#at.once(() => {
      if (from === 1) log.unsigned();
      let { to: at } = log.lastSigned();
      for (const one of all) {
        const { from, to } = one;
        const inOrder =
          from[0] >= at[0] && from[1] >= at[1] && to[0] >= from[0] && to[1] >= from[1];
        if (!inOrder || to[0] + to[1] === from[0] + from[1]) throw new Refused(words.signedOrder);
        if (to[0] > head.revision || to[1] > head.said) throw new Refused(words.signedOrder);
        log.signs(one);
        at = to;
      }
      log.setMeta("head", { ...head, ...now() });
    });
    return { ok: true, at: standingOf(head) };
  }
  #begins({ log, talk }: Side, knows: number, instead: Head["instead"]): Head {
    talk.shuts();
    return log.begin(knows, instead);
  }
  /** Nothing of the project stays here. */
  #empties(all = true) {
    this.#project = undefined;
    this.#log.drop(all);
    this.#talk.shuts();
    this.#asideRests();
    this.#aside.talk.shuts();
  }
  #dropsAside() {
    this.#aside.log.drops();
    this.#aside.talk.shuts();
  }
  /** Nothing of a copy that isn't complete stays here. The complete one beside it does. */
  #stopsAt({ log }: Side) {
    if (log === this.#log) this.#empties(false);
    else this.#dropsAside();
  }
  /**
   * The copy is complete, if it is the same as the original, and that computer signs that this is
   * what it has. From now on the server has the last word. When only the answer to that was lost, it
   * is said again, whatever came since, and changes nothing.
   */
  finish(input: unknown, key: string, address: string): Moved {
    return this.#safely((): Moved => {
      const { copy, n, to, signature, former, format: knows } = copying.parse(input);
      const there = this.#complete();
      if (there && there !== "damaged" && there.copied?.signature === signature)
        return this.#stands();
      const side = there ? this.#aside : this.#main;
      const { log, talk } = side;
      const head = log.head();
      if (!head) return there ? no("there", words.there) : no("gone", words.gone);
      if (!isAt(head, to) || !log.sound(head)) return no("differs", words.notSame);
      const of = { address, id: copy, n };
      const { instead, bytes: _, came: __, ...rest } = head;
      const before = instead?.n ?? 0;
      if (n <= before || n > before + mostTimes) return no("invalid", words.times);
      if (!signedIt(key, haveText(of, this.#id, to), signature) || !this.#signedFor(side, of))
        return no("unsigned", words.unsigned);
      // Somebody can have gone on with the other one while this one came.
      const why = there && instead && this.#differs(there, instead, key);
      if (why) return why;
      talk.open();
      this.#at.once(() => {
        log.setMeta("former", former);
        const copied = { of, to, key, signature };
        const next = { ...rest, format: Math.max(head.format, knows), copied, whole: true };
        log.setMeta("head", next);
        if (there) log.takesOver();
      });
      if (there) {
        this.rests();
        this.#talk.shuts();
        this.#aside.talk.shuts();
      }
      return this.#stands();
    });
  }
  /** Whether everything that says it was written for that very copy was signed for it. */
  #signedFor({ log, talk }: Side, of: CopyOf): boolean {
    const chains = (at: Written["to"]): Reached => ({
      ...{ revision: at[0], chain: at[0] ? (log.chainAt(at[0]) ?? "") : "" },
      ...{ said: at[1], saidChain: talk.chainAt(at[1]) },
    });
    for (let after = 0; ; ) {
      const some = log.signed(after, limits.signed);
      for (const { of: other, key, from, to, format, signature } of some) {
        after = to[0] + to[1];
        const text = () => writtenText(of, this.#id, chains(from), chains(to), format);
        if (!other && !signedIt(key, text(), signature)) return false;
      }
      if (some.length < limits.signed) return true;
    }
  }
  /**
   * One computer has the project to itself, or is done with that, or another one takes the project
   * back. The first two only at the very state that the server has, so that nothing can be left out.
   */
  moves(input: unknown, computer: Pick<Home, "key" | "name">): Moved {
    const done = this.#safely((): Moved => {
      const { type, at, was } = moving.parse(input);
      const head = this.#head();
      const { home: had, ...rest } = head;
      const mine = had?.key === computer.key;
      const before = type === "away" && had?.key === was ? had : undefined;
      if (type !== "take" && had && !mine && !before) return no("away", words.away(had.name));
      if (type !== "take" && !isAt(at, head)) return no("moved", words.moved);
      const { key, name } = computer;
      const home = { ...{ key, name }, at: before?.at ?? Date.now() };
      if (type === "away" ? !mine : !!had)
        this.#at.once(() => {
          this.#log.same(head);
          const moves = (rest.moves ?? 0) + 1;
          this.#log.setMeta("head", { ...rest, ...(type === "away" ? { home } : {}), moves });
        });
      return this.#stands();
    });
    return done.ok ? done : this.#where(done);
  }
  /** A copy that the owner stopped on its way. It never counted, and what it was to replace stays. */
  stops(): { ok: true; all: boolean } | No {
    return this.#safely(() => {
      const isFirst = !this.#complete();
      if (!isFirst && !this.#asideHead()) return no("there", words.there);
      this.#stopsAt(isFirst ? this.#main : this.#aside);
      return { ok: true as const, all: isFirst };
    });
  }
  /** Nothing of it stays here. Only the computer that has the project to itself can ask for that. */
  leaves(key: string): { ok: true; home?: Home } | No {
    return this.#safely(() => {
      const head = this.#log.head();
      if (!head) return { ok: true as const };
      // A first copy never counted before it was complete.
      if (!head.whole) {
        this.#empties();
        return { ok: true as const };
      }
      const { home } = head;
      if (!home) return no("moved", words.notAway);
      if (home.key !== key) return no("away", words.away(home.name));
      this.#empties();
      return { ok: true as const, home };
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
