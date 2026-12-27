import { createHash, randomInt } from "node:crypto";
import type { z } from "zod";
import { type Project, project } from "../../packages/contracts";
import { envelope } from "../../packages/contracts/clients";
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
import { dispatch, type Owner } from "../../packages/core/clients";
import { spotEvery } from "../../packages/core/levels";
import { endClaimWaits, WorkError } from "../../packages/core/work";
import { asWritten, sameWork, workOf, writeWork } from "../../packages/core/writes";
import { recent } from "./limits";
import { Damaged, type Head, Log, Refused, sealOf } from "./log";
import type { Storage } from "./storage";

/*
 * One project on the server (B102, ADR 0094). It keeps the project's history, lets the rules of
 * packages/core decide about each change, and passes the history on. Whoever calls it has been
 * checked before (access.ts). It answers with data and throws nothing on purpose, since what it
 * throws loses its kind on the way to another process.
 */

/** Who an agent is, by the key it came with. */
export type Agent = { key: string; name: string; level: Level };
type No = { ok: false; reason: string; why?: string };
const no = (reason: string, why?: string): No => ({ ok: false, reason, ...(why ? { why } : {}) });
/** A part of a copy, or a change, that didn't fit says how far the project is. */
export type Moved = { ok: true; at: Standing } | (No & { at?: Standing });
export const words = {
  noSession:
    "Every write says which session it comes from. Pass your own session ID as session, the same one each time.",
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
} as const;
const owner = "desktop-owner";
const bare = project.omit({ history: true });
const standingOf = ({ revision, chain, format, whole }: Head): Standing => ({
  ...{ revision, chain, format, whole },
});
/** What is wrong with what was asked, and not with the server. */
const refusal = (error: unknown) =>
  error instanceof Conflict ||
  error instanceof WorkError ||
  error instanceof Refused ||
  (error instanceof Error && error.name === "ZodError");

export class ProjectStore {
  readonly #at: Storage;
  readonly #id: string;
  readonly #log: Log;
  /** The project as it was up to that chain, once somebody needed the rules. */
  #project: { is: Project; chain: string } | undefined;
  /** How many entries came since it was read. They stay in memory whole, so it's read anew at times. */
  #since = 0;
  readonly #recent: number;
  /** Of so many entries, the newest, the notes stay in memory. */
  constructor(at: Storage, id: string, keep = recent) {
    this.#at = at;
    this.#id = id;
    this.#recent = keep;
    this.#log = new Log(at, keep);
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
    if (this.#project?.chain === head.chain) return this.#project.is;
    const history = this.#log.read(head);
    const last = history.at(-1);
    if (!last) throw new Damaged("A project has an entry");
    const { id, revision } = { id: this.#id, revision: head.revision };
    const is = { ...bare.parse({ ...last.after, id, revision }), history };
    this.#project = { is, chain: head.chain };
    this.#since = 0;
    return is;
  }
  /**
   * Saves what a write added, with the request that it came with and the entry which that one gets
   * as its answer. When that fails, the project is read again before anything else.
   */
  #save(next: Project, had: number, sent: { request: string; digest: string; revision: number }) {
    const head = this.#head();
    const from = this.#project?.chain;
    this.#project = undefined;
    // Another process can have written since this one read the project that it decided by.
    if (head.chain !== from) throw Error("Somebody else wrote to this project");
    const added = next.history.slice(had).map((entry) => ({ entry, text: JSON.stringify(entry) }));
    // The server's kinds of entries are in it from now on.
    const { chain } = this.#log.add({ ...head, format }, added, () => {
      const { request, revision, digest } = sent;
      const seal = sealOf(request, `${revision} ${digest}`);
      this.#at.run("INSERT INTO sent VALUES(?,?,?,?)", request, revision, digest, seal);
    });
    this.#since += added.length;
    if (this.#since < this.#recent) this.#project = { is: next, chain };
    return next;
  }
  /** The owner's lists and defaults, as a computer sent them last. */
  settings(): Settings {
    const { data } = settings.safeParse(this.#log.meta("settings"));
    if (!data) throw new Damaged("Another version wrote the owner's settings");
    return data;
  }
  /** Writes by the same rules as the catalog on a computer does, and a request sent again counts once. */
  #work(
    input: unknown,
    client: string,
    agent?: string,
    check?: (p: Project) => void,
    full = false,
  ): Project {
    const cmd = workOf(input, agent);
    const digest = createHash("sha256")
      .update(sameWork(JSON.stringify([client, cmd])))
      .digest("base64url");
    const p = this.#get();
    if (cmd.projectId !== p.id) throw new Conflict("unknown");
    const [had] = this.#at.run("SELECT * FROM sent WHERE request=?", cmd.requestId);
    if (had) {
      if (had.seal !== sealOf(cmd.requestId, `${had.revision} ${had.digest}`))
        throw new Damaged("What became of this request is gone");
      if (had.digest !== digest) throw new Conflict("replayed");
      return asWritten(p, Number(had.revision));
    }
    check?.(p);
    const { lists, returns } = this.settings();
    const now = new Date();
    const next = writeWork(p, cmd, {
      ...{ client, agent, full, now, lists, returns, wrote: () => [] },
      // Nobody who may check is known here before there are keys for that (B105).
      ...{ pick: agent !== undefined && randomInt(spotEvery) === 0, coordinator: false },
    });
    // What an undo brings back can be the wait of an agent that may not go on with its work (B182).
    const cut = cmd.action.type === "undo" ? endClaimWaits(next, now, () => false) : undefined;
    const { requestId: request } = cmd;
    return this.#save(cut ?? next, p.history.length, { request, digest, revision: next.revision });
  }
  /**
   * What the rules for agents ask of a catalog. They turn every error into a refusal, so one that
   * isn't a refusal is told to `broke` first: it has to be known, and the call is worth another try.
   */
  #owner(broke: (error: unknown) => void): Owner {
    const heard = <T>(run: () => T): T => {
      try {
        return run();
      } catch (error) {
        if (!refusal(error)) broke(error);
        throw error;
      }
    };
    return {
      get: (id) => (id === this.#id ? heard(() => this.#there()) : undefined),
      notes: (id, revisions) =>
        id === this.#id ? heard(() => this.#log.notes(revisions)) : new Map(),
      preferences: () => heard(() => this.settings().lists),
      keyOwner: (prefix) => {
        const named = () => this.#there()?.key === prefix || this.#former().includes(prefix);
        return heard(named) ? this.#id : undefined;
      },
      work: (input, client, agent, check, _images, full) =>
        heard(() => this.#work(input, client, agent, check, full)),
    };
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

  /**
   * One call of an agent, by the rules for agents on a computer, as the text of its reply. An agent
   * in the cloud never has full access, at any level.
   */
  ask({ key, name, level }: Agent, { session, call }: z.infer<typeof agentCall>): string {
    const { data: named } = envelope.safeParse(call);
    const refuse = ({ reason, why }: No) =>
      JSON.stringify({ ...no(reason, why), ...(named ? { requestId: named.requestId } : {}) });
    // What isn't a call at all is told what is wrong with it, as on a computer.
    if (named && !session && !looking.has(named.operation))
      return refuse(no("invalid", words.noSession));
    const failed = this.#safely(() => {
      if (this.#there()) this.settings();
      return undefined;
    });
    if (failed) return refuse(failed);
    const broke: unknown[] = [];
    const client = session ? `${key}/${session}` : key;
    const grant = { projectId: this.#id, client, name, write: level !== "read" };
    const owner = this.#owner((error) => broke.push(error));
    const reply = JSON.stringify(dispatch(owner, grant, call));
    this.#log.rest();
    const [first] = broke;
    if (!first) return reply;
    this.#project = undefined;
    const why = this.#safely((): undefined => {
      throw first;
    });
    return why ? refuse(why) : reply;
  }
  /** A change by the owner, on one of their computers. It gets the entry like everyone else. */
  change(input: unknown): Moved {
    const done = this.#safely((): Moved => {
      this.#work(input, owner);
      return { ok: true, at: this.look() as Standing };
    });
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
      return { ok: true, at: standingOf(this.#log.add(head, added, () => {})) };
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
      if (error instanceof WorkError) return no(error.reason, error.why);
      if (error instanceof Error && error.name === "ZodError") return no("invalid");
      throw error;
    }
  }
}
