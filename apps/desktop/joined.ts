import { lstatSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import {
  computersAnswer,
  doneAnswer,
  joinAnswer,
  refusal,
  waitingAnswer,
} from "../../packages/contracts/computers";
import {
  type JoinedFile,
  joinedFile,
  type ServerRequest,
  type ServerState,
  type ServerStop,
  serverRequest,
  serverState,
} from "../../packages/contracts/joined";
import { readCode } from "../../packages/core/computers";
import {
  approvePrompt,
  joinPrompt,
  leavePrompt,
  removePrompt,
  serverAddress,
} from "../../packages/core/joined";
import { codeFor, newComputerKey, signedHeaders } from "../../packages/platform/signing";
import { type KeyVault, writePrivate } from "./githubKeys";
import type { Confirm } from "./pulls";

export type JoinedOptions = {
  profile: string;
  /** What this computer is called until the owner says something else. */
  name: string;
  /** Whether the window shows any of this. */
  shown: boolean;
  /** Undefined where this computer can't seal, and then it can't join. */
  vault(): KeyVault | undefined;
  /** How it reaches the server. Only the address that was joined is ever asked. */
  request: typeof fetch;
  /** Something changed that the window should show, such as a computer that is new. */
  changed(): void;
  now?: () => number;
  /** How long the server has for an answer, in milliseconds. */
  patience?: number;
  /** Smoke runs join nothing. */
  readOnly?: boolean;
};
const patience = 15_000;
/** How large an answer may be. */
const largest = 500_000;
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
  often: "often",
  gone: "gone",
  before: "before",
};
/** All that comes in an answer, up to what Hub ever reads of one. */
async function textOf(reply: Response): Promise<string> {
  const reader = reply.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = (await reader?.read()) ?? { done: true };
    if (done || !value) break;
    size += value.length;
    if (size > largest) {
      await reader?.cancel();
      throw new Stopped("strange");
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString();
}

/**
 * This computer and the server that it joins (B103, ADR 0095). Its key is made here, its private half
 * is sealed for this user and never leaves, and every request is signed with it. The server is
 * asked by the owner's own steps, and every so often who else has joined. It can't ask back.
 */
export function joinedDesk(o: JoinedOptions) {
  const now = o.now ?? Date.now;
  const path = join(o.profile, "server.sealed.json");
  let stopped = false;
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

  /** What is kept, or nothing. A file that doesn't read in full is no key. */
  function load(): JoinedFile | undefined {
    if (o.readOnly) return undefined;
    try {
      const info = lstatSync(path);
      if (!info.isFile() || info.size > 2_000_000) return undefined;
      return joinedFile.parse(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      return undefined;
    }
  }
  function save(file: JoinedFile) {
    try {
      writePrivate(path, JSON.stringify(joinedFile.parse(file)));
    } catch {
      throw new Stopped("unsaved");
    }
  }
  function forget() {
    for (const one of [`${path}.tmp`, path]) rmSync(one, { force: true });
  }

  /** Sends one signed request to the server and gives its answer, which has to be of that kind. */
  async function send<T>(
    file: JoinedFile,
    method: "GET" | "POST",
    to: string,
    kind: z.ZodType<T>,
    value?: object,
  ): Promise<T> {
    const vault = o.vault();
    if (!vault || stopped) throw new Stopped("unsealed");
    const secret = await vault.decrypt(Buffer.from(file.sealed, "base64")).catch(() => undefined);
    if (!secret) throw new Stopped("key");
    const body = value === undefined ? undefined : JSON.stringify(value);
    const { address, key } = file;
    const sending = { method, address, path: to };
    const signed = () => {
      try {
        return signedHeaders({ key, secret }, sending, Buffer.from(body ?? ""), now());
      } catch {
        throw new Stopped("key");
      }
    };
    const once = async () => {
      const headers = signed();
      const late = AbortSignal.timeout(o.patience ?? patience);
      const signal = asking ? AbortSignal.any([late, asking.signal]) : late;
      const reply = await o.request(address + to, {
        ...{ method, headers, ...(body === undefined ? {} : { body }) },
        // It stays with the one address that was joined.
        ...{ redirect: "error", signal },
      });
      return textOf(reply);
    };
    let text: string;
    try {
      // A connection kept from before is dead once the server has started anew, and only sending on it
      // shows that. Each step here counts once however often it's sent, so it's sent again.
      text = await once().catch((error) => {
        const over = error instanceof Error && /^(?:Timeout|Abort)Error$/.test(error.name);
        if (over || error instanceof Stopped || stopped) throw error;
        return once();
      });
    } catch (error) {
      throw error instanceof Stopped ? error : new Stopped("offline");
    }
    let said: unknown;
    try {
      said = JSON.parse(text);
    } catch {
      throw new Stopped("strange");
    }
    const good = kind.safeParse(said);
    if (good.success) return good.data;
    const { data: no } = refusal.safeParse(said);
    if (!no) throw new Stopped("strange");
    if (no.reason === "removed") throw new Removed();
    const minutes = no.now === undefined ? undefined : Math.round((now() - no.now) / 60_000);
    const known = Object.hasOwn(reasons, no.reason) ? reasons[no.reason] : undefined;
    throw new Stopped(known ?? "refused", minutes);
  }

  /** Asks to join, or whether this computer is in by now. */
  async function knock(file: JoinedFile): Promise<JoinedFile> {
    const { waiting } = await send(file, "POST", "/v1/computers", joinAnswer, { name: file.name });
    if (waiting) return file;
    return who({ ...file, state: "joined" }, true);
  }
  /** Asks who has joined, and keeps it. All that were there before this computer came are known. */
  async function who(file: JoinedFile, first = false): Promise<JoinedFile> {
    const { computers } = await send(file, "GET", "/v1/computers", computersAnswer);
    const all = computers.map(({ key }) => key);
    const seen = first ? all : file.seen.filter((key) => all.includes(key));
    const next = { ...file, computers, seen, asked: now() };
    save(next);
    const before = new Set(file.computers.map(({ key }) => key));
    if (first || fresh(next).some(({ key }) => !before.has(key))) o.changed();
    return next;
  }
  /** Those that the owner hasn't seen here. Who let one in is what the server says, so it counts for nothing. */
  const fresh = ({ key: mine, computers, seen }: JoinedFile) =>
    computers.filter(({ key }) => key !== mine && !seen.includes(key));

  function view(file: JoinedFile | undefined, stop?: Stopped): ServerState {
    const at = (): ServerState["at"] => {
      if (!file) return { state: "none", name: o.name };
      const { state, address, name, key, computers, asked } = file;
      if (state === "waiting") return { state, address, name, code: codeFor(key) };
      if (state === "removed") return { state, address, name };
      return {
        ...{ state, address, name, key, computers, fresh: fresh(file).map((one) => one.key) },
        ...(asked === undefined ? {} : { asked }),
      };
    };
    return serverState.parse({
      ...{ shown: o.shown, secure: !o.readOnly && !!o.vault(), at: at() },
      ...(stop ? { stop: stop.why } : {}),
      ...(stop?.minutes === undefined ? {} : { minutes: stop.minutes }),
    });
  }

  const steps: {
    [K in ServerRequest["type"]]: (
      cmd: Extract<z.infer<typeof serverRequest>, { type: K }>,
      confirm: Confirm,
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
      const file: JoinedFile = {
        ...{ version: 1, state: "waiting", address, name, key },
        ...{ sealed: bytes.toString("base64"), computers: [], seen: [] },
      };
      // The server has to answer before anything is kept, so a wrong address leaves nothing.
      const { waiting } = await send(file, "POST", "/v1/computers", joinAnswer, { name });
      save(file);
      return waiting ? file : knock(file);
    },
    async cancel() {
      if (load()?.state === "waiting") forget();
      return load();
    },
    async approve({ code: typed }, confirm) {
      const file = joinedNow();
      const code = readCode(typed);
      if (!code) throw new Stopped("code");
      const to = `/v1/computers/waiting?code=${code}`;
      const { computer } = await send(file, "GET", to, waitingAnswer);
      // The code is made from the key, so a server can't pass off another one.
      if (!computer || codeFor(computer.key) !== code) throw new Stopped("nobody");
      if (!(await confirm(approvePrompt(computer.name, code)))) return file;
      // It's known here from now on, also when the answer to this gets lost.
      const next = { ...file, seen: [...new Set([...file.seen, computer.key])] };
      save(next);
      await send(next, "POST", "/v1/computers/approve", doneAnswer, computer);
      return who(next);
    },
    async remove({ key }, confirm) {
      const file = joinedNow();
      const one = file.computers.find((computer) => computer.key === key);
      if (!one || key === file.key) throw new Stopped("gone");
      if (!(await confirm(removePrompt(one.name)))) return file;
      await send(file, "POST", "/v1/computers/remove", doneAnswer, { key });
      return who(file);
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
    async seen({ keys }) {
      const file = load();
      if (file?.state !== "joined") return file;
      const known = file.computers.map(({ key }) => key).filter((key) => keys.includes(key));
      const next = { ...file, seen: [...new Set([...file.seen, ...known])] };
      save(next);
      return next;
    },
  };
  function joinedNow() {
    const file = load();
    if (file?.state !== "joined") throw new Stopped("refused");
    return file;
  }

  /** Does one step. Being removed by another computer can come out at any of them. */
  async function run(cmd: z.infer<typeof serverRequest>, confirm: Confirm): Promise<ServerState> {
    try {
      const step = steps[cmd.type] as (one: typeof cmd, ask: Confirm) => Promise<JoinedFile>;
      return view(await step(cmd, confirm));
    } catch (error) {
      const file = load();
      if (error instanceof Removed && file) {
        const gone: JoinedFile = { ...file, state: "removed", computers: [], seen: [] };
        save(gone);
        o.changed();
        return view(gone);
      }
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
      // What the window doesn't show does nothing either, also on a computer that joined before.
      if (!o.shown) return Promise.resolve(view(undefined));
      const { type } = parsed.data;
      if (type === "cancel" || type === "leave") {
        wentOn++;
        asking?.abort();
      }
      return inTurn(parsed.data, confirm);
    },
    /** Asks who has joined, now and then. A computer that never joined asks for nothing. */
    async look() {
      if (o.shown && load()?.state === "joined") await inTurn({ type: "check" }, never);
    },
    /** The window has closed. */
    stop() {
      stopped = true;
      asking?.abort();
    },
  };
}
const never: Confirm = async () => false;
/** The server says that this computer was removed. */
class Removed extends Error {}
