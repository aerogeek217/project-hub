import { lstatSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import {
  computersAnswer,
  doneAnswer,
  type JoinedComputer,
  joinAnswer,
  refusal,
  waitingAnswer,
} from "../../packages/contracts/computers";
import {
  type ChangesFile,
  changesFile,
  type JoinedFile,
  joinedFile,
  type ServerRequest,
  type ServerState,
  type ServerStop,
  serverRequest,
  serverState,
} from "../../packages/contracts/joined";
import {
  type AgentKey,
  changedAnswer,
  type KeyChange,
  type KnownChange,
  keysAnswer,
  keysPath,
  lastChange,
  madeAnswer,
  plainName,
  projectsAnswer,
} from "../../packages/contracts/keys";
import type { TrustView } from "../../packages/contracts/trusted";
import {
  accessPrompt,
  connectorAddresses,
  endOfDay,
  isGood,
  isUnseen,
  keyPrompt,
  revokePrompt,
} from "../../packages/core/cloudKeys";
import { holdCode, withoutCode } from "../../packages/core/codeInName";
import { readCode } from "../../packages/core/computers";
import {
  approvePrompt,
  confirmPrompt,
  joinPrompt,
  leavePrompt,
  type OnlyThere,
  removePrompt,
  serverAddress,
} from "../../packages/core/joined";
import { misleads } from "../../packages/core/requests";
import { hashOf, newAgentKey } from "../../packages/platform/agentKeys";
import { codeFor, newComputerKey } from "../../packages/platform/signing";
import {
  type Answer,
  call,
  type Joined,
  NoAnswer,
  type Refusing,
  readAnswer,
  TooLarge,
} from "./calls";
import { type KeyVault, writePrivate } from "./githubKeys";
import type { Confirm } from "./pulls";
import { isRefusal } from "./syncing";

/** What the owner does about whom this computer trusts, and what they see of it. */
export type TrustHere = {
  /** What the owner sees of it on the computer with this name and key. */
  view(name: string, key: string): TrustView | undefined;
  /** This computer was let in just now, and so far trusts nobody but itself. */
  joins(): Promise<void>;
  /** The owner compared its code, so what is done on it counts. */
  lets(key: string, name: string): Promise<void>;
  /** What only that computer has, which the owner hears before they remove it. */
  only(key: string): Promise<OnlyThere>;
  /** It was removed from the server. `stays` are those that count only through it, and still do. */
  removes(
    key: string,
    name: string,
    stays: readonly { key: string; name: string }[],
  ): Promise<void>;
  /** The owner has read that these were removed on another computer. */
  read(keys: readonly string[]): void;
  /** The computer that signed that this one was removed, where that is known. */
  removedBy(): string | undefined;
};
export type JoinedOptions = {
  profile: string;
  /** What this computer is called until the owner says something else. */
  name: string;
  /** Undefined where this computer can't seal, and then it can't join. */
  vault(): KeyVault | undefined;
  /** How it reaches the server. Only the address that was joined is ever asked. */
  request: typeof fetch;
  /** The title of a project, where it's on this computer. */
  title?: (id: string) => string | undefined;
  /** The names of the agents with access on this computer. */
  names?: () => readonly string[];
  /** Whom this computer trusts, once projects can sync (trusting.ts). */
  trust?: () => TrustHere | undefined;
  /** Something changed that the window should show, such as a computer that is new. */
  changed(): void;
  now?: () => number;
  /** How long the server has for an answer, in milliseconds. */
  patience?: number;
  /** Smoke runs join nothing. */
  readOnly?: boolean;
};
const patience = 15_000;
class Stopped extends Error {
  readonly why: ServerStop;
  readonly minutes: number | undefined;
  constructor(why: ServerStop, minutes?: number) {
    super(why);
    this.why = why;
    this.minutes = minutes;
  }
}
/** What the server refuses, as Hub's own reasons. Whatever else it says isn't shown. */
const reasons: Record<string, ServerStop> = {
  clock: "clock",
  many: "many",
  crowded: "crowded",
  often: "often",
  gone: "gone",
  before: "before",
};
/** The same for a request about the keys of agents. */
const keyReasons: Record<string, ServerStop> = {
  clock: "clock",
  named: "keyNamed",
  over: "keyGone",
  many: "keyMany",
  often: "keyOften",
  ends: "keyEnds",
  projects: "keyProjects",
  gone: "keyGone",
  none: "keyNone",
  full: "keyFull",
  changes: "keyChanges",
  // A server from before the projects of a key could change has nothing at that address.
  unavailable: "keyOlder",
};
/**
 * This computer and the server that it joins (B103, ADR 0095). Its key is made here, its private half
 * is sealed for this user and never leaves, and every request is signed with it. The server is
 * asked by the owner's own steps, and every so often who else has joined. It can't ask back.
 *
 * The keys of agents in the cloud are made here too (B105, ADR 0096), and get projects or lose some
 * (PH-181). The server gets the hash of one, the window gets the key in a single answer, and nothing
 * keeps it.
 */
export function joinedDesk(o: JoinedOptions) {
  const now = o.now ?? Date.now;
  const path = join(o.profile, "server.sealed.json");
  const changesPath = join(o.profile, "server.keys.json");
  /** Hub is closing, so nothing is asked any more. */
  const over = new AbortController();
  /** The key of this computer, once it was opened, so that not every request opens it anew. */
  let opened: { sealed: string; secret: string } | undefined;
  /** A key that the server may have taken in without this computer hearing of it. */
  let unsure: { of: string; key: string } | undefined;
  /** Lets go of a question that is out, so that nobody waits for a server that says nothing. */
  let asking: AbortController | undefined;
  /** How often the owner went on without an answer. What was asked before that isn't asked any more. */
  let wentOn = 0;
  /** One at a time, so that no answer is about something that has changed since. */
  let turn: Promise<unknown> = Promise.resolve();
  function serial<T>(run: () => Promise<T>): Promise<T> {
    const next = turn.then(run, run);
    turn = next.catch(() => {});
    return next;
  }

  /** What is in one of the files, or nothing where it doesn't read in full. */
  function read<T>(from: string, kind: z.ZodType<T>): T | undefined {
    if (o.readOnly) return undefined;
    try {
      const info = lstatSync(from);
      if (!info.isFile() || info.size > 4_000_000) return undefined;
      return kind.parse(JSON.parse(readFileSync(from, "utf8")));
    } catch {
      return undefined;
    }
  }
  function write<T>(to: string, kind: z.ZodType<T>, value: T) {
    try {
      writePrivate(to, JSON.stringify(kind.parse(value)));
    } catch {
      throw new Stopped("unsaved");
    }
  }
  /** What is kept, or nothing. A file that doesn't read in full is no key. */
  const load = (): JoinedFile | undefined => read(path, joinedFile);
  const save = (file: JoinedFile) => write(path, joinedFile, file);
  function forget() {
    for (const one of [path, changesPath])
      for (const file of [`${one}.tmp`, one]) rmSync(file, { force: true });
  }
  /**
   * What the server said of keys whose projects changed (PH-181), with what the owner knows of it. When
   * the file is gone, what was known shows once more.
   */
  const history = (): ChangesFile =>
    read(changesPath, changesFile) ?? { version: 1, can: false, changes: [] };
  /**
   * Keeps what the server says now. `all` is everything it knows, and otherwise only what one change
   * was about. `knows`: the owner knows of it already.
   */
  function hears(all: boolean, said: readonly KeyChange[] | undefined, knows: Knows = () => false) {
    const had = history();
    const of = ({ id, project }: KeyChange) => `${id} ${project}`;
    const before = new Map(had.changes.map((one) => [of(one), one]));
    const now = (said ?? []).map((one): KnownChange => {
      const seen = knows(one) ? lastChange(one) : before.get(of(one))?.seen;
      return { ...one, ...(seen === undefined ? {} : { seen }) };
    });
    const named = new Set(now.map(of));
    const rest = all && said ? [] : had.changes.filter((one) => !named.has(of(one)));
    const next: ChangesFile = { version: 1, can: !!said, changes: [...now, ...rest] };
    if (JSON.stringify(next) !== JSON.stringify(had)) write(changesPath, changesFile, next);
  }
  /** What the owner hasn't seen yet of keys that they know. */
  const unseen = ({ seenAgents }: JoinedFile) =>
    history().changes.filter((one) => seenAgents.includes(one.id) && isUnseen(one));

  /** The private half of this computer's key. */
  async function opens({ sealed }: JoinedFile): Promise<string> {
    const vault = o.vault();
    if (!vault || over.signal.aborted) throw new Stopped("unsealed");
    if (opened?.sealed === sealed) return opened.secret;
    const secret = await vault.decrypt(Buffer.from(sealed, "base64")).catch(() => undefined);
    if (!secret) throw new Stopped("key");
    opened = { sealed, secret };
    return secret;
  }
  /** Sends one signed request to the server and gives its answer, which has to be of that kind. */
  async function send<T extends { ok: true }>(
    file: JoinedFile,
    method: "GET" | "POST",
    to: string,
    kind: z.ZodType<T>,
    value?: object,
  ): Promise<T> {
    const secret = await opens(file);
    const { address, key } = file;
    const asked = { method, path: to, ...(value ? { body: JSON.stringify(value) } : {}) };
    const line = { request: o.request, now, patience: o.patience ?? patience };
    const signal = asking ? AbortSignal.any([over.signal, asking.signal]) : over.signal;
    let answer: Answer;
    try {
      answer = await call({ address, me: { key, secret } }, asked, { ...line, signal });
    } catch (error) {
      if (error instanceof NoAnswer) throw new Stopped("offline");
      // A key that signs nothing isn't one.
      throw new Stopped(error instanceof TooLarge ? "strange" : "key");
    }
    let no: Refusing;
    try {
      const said = readAnswer(answer, kind, refusal);
      if (!isRefusal(said)) return said;
      no = said;
    } catch {
      throw new Stopped("strange");
    }
    if (no.reason === "removed") throw new Removed();
    // It failed over there, before or after it was kept.
    if (no.reason === "internal") throw new Stopped("unclear");
    if (no.reason === "today")
      throw new Stopped("today", Math.max(1, Math.ceil(((no.until ?? now()) - now()) / 60_000)));
    const minutes = no.now === undefined ? undefined : Math.round((now() - no.now) / 60_000);
    const of = to.startsWith("/v1/keys") ? keyReasons : reasons;
    const known = Object.hasOwn(of, no.reason) ? of[no.reason] : undefined;
    throw new Stopped(known ?? "refused", minutes);
  }

  /** Asks to join, or whether this computer is in by now. */
  async function knock(file: JoinedFile): Promise<JoinedFile> {
    const { waiting } = await send(file, "POST", "/v1/computers", joinAnswer, { name: file.name });
    if (waiting) return file;
    const next = await who({ ...file, state: "joined" }, true);
    await o.trust?.()?.joins();
    return next;
  }
  /**
   * Asks who has joined and which agents have a key, and keeps it. All that were there before this
   * computer came for the first time are known. When it was removed and comes again, what is there
   * since then isn't.
   */
  async function who(file: JoinedFile, first = false): Promise<JoinedFile> {
    const [{ computers }, { keys: agents, changes }, { projects }] = await Promise.all([
      send(file, "GET", "/v1/computers", computersAnswer),
      send(file, "GET", keysPath, keysAnswer),
      send(file, "GET", "/v1/projects", projectsAnswer),
    ]);
    heard([...computers, ...agents].map(({ name }) => name));
    const all = computers.map(({ key }) => key);
    const keys = agents.map(({ id }) => id);
    const firstEver = first && !file.seen.length;
    const seen = firstEver ? all : file.seen.filter((key) => all.includes(key));
    const seenAgents = firstEver ? keys : file.seenAgents.filter((id) => keys.includes(id));
    const next = { ...file, computers, agents, projects, seen, seenAgents, asked: now() };
    const known = JSON.stringify(unseen(file));
    // Before the rest, so that nobody sees a key with other projects and no word about them.
    hears(true, changes, () => firstEver);
    save(next);
    const before = new Set([
      ...file.computers.map(({ key }) => key),
      ...file.agents.map(({ id }) => id),
    ]);
    const come = [...fresh(next).map(({ key }) => key), ...freshAgents(next).map(({ id }) => id)];
    const anew = JSON.stringify(unseen(next)) !== known;
    if (first || anew || come.some((one) => !before.has(one))) o.changed();
    return next;
  }
  /** Those that the owner hasn't seen here. Who let one in is what the server says, so it counts for nothing. */
  const fresh = ({ key: mine, computers, seen }: JoinedFile) =>
    computers.filter(({ key }) => key !== mine && !seen.includes(key));
  /** The names and titles that the server gave since Hub started, also those it doesn't list any more. */
  const given = new Set<string>();
  /** So many letters no honest server gives. Hub takes no code after that, so that none is forgotten. */
  const givenMost = 500_000;
  let letters = 0;
  function heard(names: Iterable<string>) {
    for (const name of names) {
      if (letters >= givenMost || given.has(name)) continue;
      given.add(name);
      letters += name.length;
    }
  }
  /** Stops where the server could have put a code in front of the owner, who should read it over there. */
  function notGiven(code: string, { computers, agents, name, key }: JoinedFile) {
    if (letters >= givenMost) throw new Stopped("tooMuch");
    const known = o.trust?.()?.view(name, key)?.computers ?? [];
    const names = [...given, ...[...computers, ...agents, ...known].map((one) => one.name)];
    if (holdCode(names, code)) throw new Stopped("inName");
  }
  const freshAgents = ({ agents, seenAgents }: JoinedFile) =>
    agents.filter(({ id }) => !seenAgents.includes(id));
  /** Whether a key was made here and nobody ever saw it, since the answer with it was lost. */
  const isLost = (one: AgentKey, file: JoinedFile) =>
    one.by === file.key &&
    isGood(one, now()) &&
    !file.seenAgents.includes(one.id) &&
    file.unsure.includes(plainName(one.name));

  function view(
    file: JoinedFile | undefined,
    stop?: Stopped,
    made?: ServerState["made"],
  ): ServerState {
    const at = (): ServerState["at"] => {
      if (!file) return { state: "none", name: o.name };
      const { state, address, name, key, computers, agents, projects, asked } = file;
      const { by } = file.removal ?? {};
      const removal = file.removal && { ...file.removal, ...(by ? { by: withoutCode(by) } : {}) };
      if (state === "waiting") return { state, address, name, code: codeFor(key) };
      if (state === "removed") return { state, address, name, ...(removal ? { removal } : {}) };
      const trust = o.trust?.()?.view(name, key);
      const { can, changes } = history();
      return {
        ...{ state, address, name, key, computers: computers.map(shown) },
        fresh: fresh(file).map((one) => one.key),
        ...{ agents, projects, freshAgents: freshAgents(file).map(({ id }) => id) },
        ...(can ? { changes } : {}),
        ...(asked === undefined ? {} : { asked }),
        ...(trust ? { trust: { ...trust, computers: trust.computers.map(shown) } } : {}),
      };
    };
    return serverState.parse({
      ...{ secure: !o.readOnly && !!o.vault(), at: at() },
      ...(stop ? { stop: stop.why } : {}),
      ...(stop?.minutes === undefined ? {} : { minutes: stop.minutes }),
      ...(made ? { made } : {}),
    });
  }

  const steps: {
    [K in ServerRequest["type"]]: (
      cmd: Extract<z.infer<typeof serverRequest>, { type: K }>,
      confirm: Confirm,
      /** Gives the window a key that was made, in the answer to this step. */
      show: (made: NonNullable<ServerState["made"]>) => void,
    ) => Promise<JoinedFile | undefined>;
  } = {
    async status() {
      return load();
    },
    async check() {
      const file = load();
      asking = new AbortController();
      const { signal } = asking;
      try {
        if (file?.state === "waiting") return await knock(file);
        return file?.state === "joined" ? await who(file) : file;
      } catch (error) {
        // The owner went on, so that there's no answer is nothing to tell them.
        if (signal.aborted && !(error instanceof Removed)) return load();
        throw error;
      } finally {
        asking = undefined;
      }
    },
    async join({ address: typed, name }, confirm) {
      const had = load();
      if (had && had.state !== "removed") return had;
      const address = serverAddress(typed);
      if (!address) throw new Stopped("address");
      const vault = o.readOnly ? undefined : o.vault();
      if (!vault) throw new Stopped("unsealed");
      if (!(await confirm(joinPrompt(address, name)))) return had;
      // A new key each time, since one that was removed never comes back.
      const { key, secret } = newComputerKey();
      const bytes = await vault.encrypt(secret).catch(() => undefined);
      const opens = bytes && (await vault.decrypt(bytes).catch(() => undefined)) === secret;
      if (!opens || bytes.includes(secret)) throw new Stopped("unsaved");
      const known = had?.address === address ? had : undefined;
      const file: JoinedFile = {
        ...{ version: 1, state: "waiting", address, name, key },
        ...{ sealed: bytes.toString("base64"), computers: [], seen: known?.seen ?? [] },
        ...{ agents: [], seenAgents: known?.seenAgents ?? [], projects: [], unsure: [] },
      };
      // The server has to answer before anything is kept, so a wrong address leaves nothing.
      const { waiting } = await send(file, "POST", "/v1/computers", joinAnswer, { name });
      save(file);
      return waiting ? file : knock(file);
    },
    async cancel() {
      const file = load();
      if (file?.state !== "waiting") return file;
      if (!file.seen.length) forget();
      // It was in before and was removed, so it goes on knowing what the owner knew.
      else save({ ...file, state: "removed" });
      return load();
    },
    async approve({ code: typed }, confirm) {
      const file = joinedNow();
      const code = readCode(typed);
      if (!code) throw new Stopped("code");
      notGiven(code, file);
      const to = `/v1/computers/waiting?code=${code}`;
      const { computer } = await send(file, "GET", to, waitingAnswer);
      // The code is made from the key, so a server can't pass off another one.
      if (!computer || codeFor(computer.key) !== code) throw new Stopped("nobody");
      if (!(await confirm(approvePrompt(computer.name, code)))) return file;
      // It's known here from now on, also when the answer to this gets lost.
      const next = { ...file, seen: [...new Set([...file.seen, computer.key])] };
      save(next);
      await send(next, "POST", "/v1/computers/approve", doneAnswer, computer);
      // The owner compared its code just now, so what is done on it counts here from now on.
      await o.trust?.()?.lets(computer.key, computer.name);
      return who(next);
    },
    async remove({ key, stays = [] }, confirm) {
      const file = joinedNow();
      const trust = o.trust?.();
      const all = trust?.view(file.name, file.key)?.computers ?? [];
      const there = file.computers.find((computer) => computer.key === key);
      const known = all.find((computer) => computer.key === key);
      const name = there?.name ?? known?.name;
      if (!name || key === file.key) throw new Stopped("gone");
      const got = history().changes.filter(({ added }) => added?.by === key);
      /** Whether that computer gave it a project that it still has. */
      const isChanged = ({ id, projects, by }: AgentKey) =>
        by !== key && got.some((one) => one.id === id && projects.includes(one.project));
      const theirs = file.agents.filter(
        (agent) => isGood(agent, now()) && (agent.by === key || isChanged(agent)),
      );
      const only = await trust?.only(key);
      // One that another computer removed is off the server, and here it can still be to do. So can
      // one that left by itself.
      const isThere = !!there && there.removed === undefined;
      const about = [theirs.length, only, !isThere, theirs.some(isChanged)] as const;
      if (!(await confirm(removePrompt(name, ...about)))) return file;
      if (isThere) await send(file, "POST", "/v1/computers/remove", doneAnswer, { key });
      const may = new Set(known?.leaves.map((one) => one.key));
      const kept = all.filter((one) => stays.includes(one.key) && may.has(one.key));
      await trust?.removes(key, name, kept);
      return who(file);
    },
    /** The owner compared the code of one that joined before this one, or that another one let in. */
    async confirm({ code: typed }, confirm) {
      const trust = o.trust?.();
      let file = joinedNow();
      if (!trust) throw new Stopped("refused");
      const code = readCode(typed);
      if (!code) throw new Stopped("code");
      if (codeFor(file.key) === code) throw new Stopped("ownCode");
      const has = ({ computers }: JoinedFile) =>
        computers.find(({ key, removed }) => removed === undefined && codeFor(key) === code);
      if (!has(file)) file = await who(file);
      notGiven(code, file);
      const one = has(file);
      if (!one) throw new Stopped("noneHas");
      if (await confirm(confirmPrompt(one.name, code))) await trust.lets(one.key, one.name);
      return load();
    },
    async read() {
      const file = load();
      if (!file?.removal) return file;
      const next = { ...file, removal: { ...file.removal, read: true } };
      save(next);
      return next;
    },
    async leave(_cmd, confirm) {
      const file = load();
      if (file?.state === "removed") {
        forget();
        return undefined;
      }
      if (file?.state !== "joined") return file;
      const others = file.computers.filter(
        ({ key, removed }) => key !== file.key && removed === undefined,
      );
      if (!(await confirm(leavePrompt(!others.length)))) return file;
      let told = true;
      try {
        await send(file, "POST", "/v1/computers/remove", doneAnswer, { key: file.key });
      } catch (error) {
        told = error instanceof Removed;
      }
      forget();
      if (!told) throw new Stopped("left");
      return undefined;
    },
    async seen({ keys, agents = [], changes = [] }) {
      const file = load();
      if (file?.state !== "joined") return file;
      o.trust?.()?.read(keys);
      const known = file.computers.map(({ key }) => key).filter((key) => keys.includes(key));
      const ids = file.agents.map(({ id }) => id).filter((id) => agents.includes(id));
      const next = {
        ...{ ...file, seen: [...new Set([...file.seen, ...known])] },
        seenAgents: [...new Set([...file.seenAgents, ...ids])],
      };
      save(next);
      // What changed again since the window showed it is still new.
      const { can, changes: all } = history();
      const until = new Map(changes.map(({ id, at }) => [id, at]));
      const knows = (one: KeyChange) => lastChange(one) <= (until.get(one.id) ?? 0);
      if (can && changes.length) hears(true, all, knows);
      return next;
    },
    async makeKey(cmd, confirm, show) {
      const { name, level, projects, until, connector, replaces } = cmd;
      let file = joinedNow();
      // The same again is the same key, so that no answer that got lost leaves one that nobody has.
      const of = JSON.stringify(cmd);
      const again = unsure?.of === of;
      // The new key gets what the owner saw at the old one, so that has to be what it still has. An
      // old one that is gone was replaced by the first try, whose answer got lost.
      const sorted = (ids: readonly string[]) => String([...ids].sort());
      const looksAt = async () => {
        if (!replaces) return undefined;
        file = await who(file);
        const one = file.agents.find(({ id }) => id === replaces);
        const good = !!one && isGood(one, now());
        if (!good && !again) throw new Stopped("keyGone");
        // The question goes by these, so they have to be those of the key that stops working.
        const isIt = one?.name === name && one.level === level;
        if (good && !(isIt && sorted(one.projects) === sorted(projects)))
          throw new Stopped("keyMoved");
        return one;
      };
      const had = await looksAt();
      const same = (one: string) => plainName(one) === plainName(name);
      const taken = file.agents.filter(
        (one) => one !== had && isGood(one, now()) && same(one.name),
      );
      const free = taken.every((one) => isLost(one, file)) && !(o.names?.() ?? []).some(same);
      if (misleads(name)) throw new Stopped("keyMisleads");
      if (!again && !free) throw new Stopped("keyNamed");
      const ends = endOfDay(until);
      if (!(ends > now())) throw new Stopped("keyEnds");
      const titles = projects.flatMap((id) => o.title?.(id) ?? []);
      const asked = { name, level, titles, others: projects.length - titles.length };
      if (!(await confirm(keyPrompt({ ...asked, ends, connector, replaces: !!replaces }))))
        return file;
      // Another computer can have changed it while the question was open.
      await looksAt();
      // Written down first, so that this computer knows of it after a crash as well.
      const others = file.unsure.filter((one) => one !== plainName(name));
      file = { ...file, unsure: [...others.slice(-99), plainName(name)] };
      try {
        save(file);
      } catch {
        // The key can still be made. Only its name would count as taken if the answer got lost.
      }
      if (!unsure || !again) unsure = { of, key: newAgentKey() };
      const { key } = unsure;
      const about = {
        ...{ name, level, projects, ends },
        ...(connector ? { addresses: connectorAddresses } : {}),
      };
      const make = (instead = replaces) => {
        const sent = { hash: hashOf(key), ...about, ...(instead ? { replaces: instead } : {}) };
        return send(file, "POST", "/v1/keys", madeAnswer, sent);
      };
      let id: string;
      try {
        ({ id } = await make().catch(async (error) => {
          if (!(error instanceof Stopped) || error.why !== "keyNamed") throw error;
          // One that was made here and never shown takes the name. The new one comes in its place.
          file = await who(file);
          const lost = file.agents.find((one) => isLost(one, file) && same(one.name));
          if (!lost) throw error;
          return make(lost.id);
        }));
      } catch (error) {
        // It stays the same key for the next try, whatever the answer was: a first try whose answer
        // got lost may have been stored, and what stops the second one says nothing of that.
        if (error instanceof Stopped && error.why === "keyGone") unsure = undefined;
        throw error;
      }
      unsure = undefined;
      // It counts as seen once the window has shown it, and says so. One that nobody saw is new.
      show({ id, key });
      const over = { ended: now(), endedBy: file.key };
      const agents: AgentKey[] = [
        ...file.agents
          .filter((one) => one.id !== id)
          .map((one) =>
            one.id === replaces || (isLost(one, file) && same(one.name))
              ? { ...one, ...over }
              : one,
          ),
        { id, ...about, made: now(), by: file.key },
      ];
      const next = { ...file, agents, unsure: others };
      try {
        save(next);
      } catch {
        // The key is shown all the same, and the next look at the server finds it.
      }
      return next;
    },
    async revokeKey({ id }, confirm) {
      const file = joinedNow();
      const one = file.agents.find((agent) => agent.id === id);
      if (!one || !isGood(one, now())) throw new Stopped("keyGone");
      if (!(await confirm(revokePrompt(one.name)))) return file;
      await send(file, "POST", "/v1/keys/end", doneAnswer, { id });
      return who(file);
    },
    async changeKeys({ keys, add, remove }, confirm) {
      // The question says what each key gets and loses, so Hub looks first at what it has now.
      const before = history();
      let file = await who(joinedNow());
      const mine = (one: KeyChange) =>
        [one.added, one.removed].some((at) => at?.at === lastChange(one) && at.by === file.key);
      if (!history().can) throw new Stopped("keyOlder");
      // A change by another computer that the owner couldn't have seen comes first. Theirs would
      // hide it, since one place keeps only the last of each kind.
      const named = new Set([...add, ...remove]);
      const known = new Map(before.changes.map((one) => [`${one.id} ${one.project}`, one]));
      const moved = history().changes.some((one) => {
        if (!keys.includes(one.id) || !named.has(one.project) || !isUnseen(one)) return false;
        const old = known.get(`${one.id} ${one.project}`);
        return !mine(one) && lastChange(one) > (old ? lastChange(old) : 0);
      });
      if (before.can && moved) throw new Stopped("keyMoved");
      const changes = keys.flatMap((id) => {
        const one = file.agents.find((agent) => agent.id === id);
        if (!one || !isGood(one, now())) throw new Stopped("keyGone");
        const come = add.filter((project) => !one.projects.includes(project));
        const go = remove.filter((project) => one.projects.includes(project));
        if (one.projects.length + come.length === go.length) throw new Stopped("keyNone");
        return come.length || go.length ? [{ one, add: come, remove: go }] : [];
      });
      const [first] = changes;
      if (!first) return file;
      const of = (ids: readonly string[]) => {
        const titles = ids.flatMap((id) => o.title?.(id) ?? []);
        return { titles, others: ids.length - titles.length };
      };
      // Several keys only get one project, so what is true of the first is true of each.
      const asked = accessPrompt(
        changes.map(({ one }) => one),
        ...[of(first.add), of(first.remove)],
      );
      if (!(await confirm(asked))) return file;
      for (const { one, add, remove } of changes) {
        const to = "/v1/keys/projects";
        const done = await send(file, "POST", to, changedAnswer, { id: one.id, add, remove });
        const { projects } = done;
        file = {
          ...file,
          agents: file.agents.map((agent) =>
            agent.id === one.id ? { ...agent, projects } : agent,
          ),
        };
        // The owner said yes to it here. What another computer did just before still shows.
        hears(false, done.changes, mine);
        save(file);
      }
      // It's done, also when the server can't be asked for the list right after it.
      return who(file).catch((error) => {
        if (error instanceof Removed) throw error;
        return file;
      });
    },
  };
  function joinedNow() {
    const file = load();
    if (file?.state !== "joined") throw new Stopped("refused");
    return file;
  }

  /** The server says that this computer was removed, which the owner hears once. */
  function isRemoved(file: JoinedFile): JoinedFile {
    const by = o.trust?.()?.removedBy();
    const removal = { ...(by ? { by } : {}), at: now(), signed: !!by, read: false };
    const gone: JoinedFile = {
      ...{ ...file, state: "removed", computers: [], agents: [], projects: [] },
      ...(file.state === "joined" ? { removal } : {}),
    };
    save(gone);
    o.changed();
    return gone;
  }
  /** Does one step. Being removed by another computer can come out at any of them. */
  async function run(cmd: z.infer<typeof serverRequest>, confirm: Confirm): Promise<ServerState> {
    let made: ServerState["made"];
    try {
      const step = steps[cmd.type] as (
        ...of: [typeof cmd, Confirm, (one: typeof made) => void]
      ) => Promise<JoinedFile>;
      const file = await step(cmd, confirm, (one) => {
        made = one;
      });
      return view(file, undefined, made);
    } catch (error) {
      const file = load();
      if (error instanceof Removed && file) return view(isRemoved(file));
      return view(file, error instanceof Stopped ? error : new Stopped("refused"));
    }
  }
  function inTurn(cmd: z.infer<typeof serverRequest>, confirm: Confirm) {
    const since = wentOn;
    return serial(() =>
      run(cmd.type === "check" && since !== wentOn ? { type: "status" } : cmd, confirm),
    );
  }
  return {
    request(input: unknown, confirm: Confirm): Promise<ServerState> {
      const parsed = serverRequest.safeParse(input);
      if (!parsed.success) return Promise.reject(Error("Invalid request"));
      const { type } = parsed.data;
      if (type === "cancel" || type === "leave") {
        wentOn++;
        asking?.abort();
      }
      return inTurn(parsed.data, confirm);
    },
    /** Asks who has joined, now and then. A computer that never joined asks for nothing. */
    async look() {
      if (load()?.state === "joined") await inTurn({ type: "check" }, never);
    },
    /** The server and the key of this computer, while it's in there. */
    async here(): Promise<Joined | undefined> {
      const file = load();
      if (file?.state !== "joined") return undefined;
      const { address, name, key } = file;
      try {
        return { address, name, me: { key, secret: await opens(file) } };
      } catch {
        return undefined;
      }
    },
    /** What the server last said of who has joined. */
    computers: (): readonly JoinedComputer[] => (load()?.computers ?? []).map(shown),
    /** What else the server gave that the owner can read, such as the titles of projects. */
    heard,
    /** Something else than a step of the owner's heard that this computer was removed. */
    removed() {
      const key = load()?.key;
      // In its turn, or a step that is under way would put back what it read before.
      void serial(async () => {
        const file = load();
        if (file?.state === "joined" && file.key === key) isRemoved(file);
      }).catch(() => {});
    },
    /** The names of the agents in the cloud, so that none on this computer gets the same. */
    names(): string[] {
      const file = load();
      return file ? file.agents.filter((one) => isGood(one, now())).map(({ name }) => name) : [];
    },
    /** The window has closed. */
    stop() {
      over.abort();
      asking?.abort();
    },
  };
}
type Knows = (one: KeyChange) => boolean;
const never: Confirm = async () => false;
/** A computer as Hub shows it, whatever the server calls it. */
const shown = <T extends { name: string }>(one: T): T => ({ ...one, name: withoutCode(one.name) });
/** The server says that this computer was removed. */
class Removed extends Error {}
