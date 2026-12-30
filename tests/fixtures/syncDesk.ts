import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll } from "vitest";
import { syncDesk } from "../../apps/desktop/sync";
import { syncSwitch } from "../../apps/desktop/syncSwitch";
import { storageOf } from "../../apps/server/node";
import type { JoinedComputer } from "../../packages/contracts/computers";
import type { AgentHere, CloudRules } from "../../packages/contracts/desk";
import type { Shared } from "../../packages/contracts/sync";
import type { SyncRequest } from "../../packages/contracts/syncing";
import { copiesIn, limitIn } from "../../packages/core/latest";
import type { Prompt } from "../../packages/core/syncPrompts";
import { type ComputerKey, newComputerKey } from "../../packages/platform/signing";
import { type Cloud, cloud, good } from "../server/fixtures/cloud";
import { computerAt, openStores, uuid } from "./syncing";

/*
 * Computers with Hub on them and a server between them (B106), all in this process and made up. What
 * they send goes through `net`, where a test can cut it off at any point.
 */
const folders: string[] = [];
export function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), "hub-sync-"));
  folders.push(dir);
  return dir;
}
/**
 * Each test makes several, and all of them together would fill a disk after a while. Windows deletes
 * no folder whose catalog is still open, so those close first.
 */
afterAll(() => {
  for (const store of openStores.splice(0))
    try {
      store.close();
    } catch {
      // A test closed it itself.
    }
  for (const dir of folders.splice(0))
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // A test opened something else in it.
    }
});
export const newServer = (address?: string): Promise<Cloud> =>
  cloud(() => storageOf(new DatabaseSync(":memory:")), address);

/** An error as fetch gives it when nothing of a request has left. */
export const refusedConnection = () =>
  new TypeError("fetch failed", {
    cause: Object.assign(Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
  });
/** One for a connection that broke after it was sent. */
export const brokenConnection = () =>
  new TypeError("fetch failed", {
    cause: Object.assign(Error("other side closed"), { code: "UND_ERR_SOCKET" }),
  });
export type Net = {
  /** The server can't be reached. */
  down: boolean;
  /** Runs before the server gets a request. What it throws or gives is the answer, and that's all. */
  before?: ((request: Request) => unknown) | undefined;
  /** Runs after the server did it. What it throws the sender gets in place of the answer. */
  after?: ((request: Request, reply: Response) => unknown) | undefined;
  /** Everything that was sent, as method and path. */
  sent: string[];
  /** The bodies of it, as text where it is text. */
  bodies: string[];
};

export async function computerOn(
  server: Cloud,
  name: string,
  {
    me = newComputerKey(),
    dir = folder(),
    waits,
    part,
  }: {
    me?: ComputerKey;
    dir?: string;
    waits?: number;
    part?: { bytes: number; texts: number };
  } = {},
) {
  const it = await computerAt(join(dir, "hub.sqlite"), me);
  let clock = 0;
  const net: Net = { down: false, sent: [], bodies: [] };
  const request: typeof fetch = async (url, init) => {
    if (net.down) throw refusedConnection();
    const asked = new Request(url as string, init);
    const { pathname, search } = new URL(asked.url);
    net.sent.push(`${asked.method} ${pathname}${search}`);
    net.bodies.push(Buffer.from(await asked.clone().arrayBuffer()).toString());
    const first = await net.before?.(asked);
    if (first instanceof Response) return first;
    // Time goes by for all of them, so the clocks still agree.
    const reply = await server.ask(asked, Date.now() + clock);
    const other = await net.after?.(asked, reply.clone());
    return other instanceof Response ? other : reply;
  };
  let computers: JoinedComputer[] = [];
  const own = {
    returns: {} as Record<string, number>,
    paused: false,
    rules: noRules,
    agents: [] as AgentHere[],
    /** Those of these projects, where a test needs them as main.ts gives them. */
    agentsOf: undefined as ((ids: readonly string[]) => AgentHere[]) | undefined,
    rulesOf: undefined as ((ids: readonly string[]) => typeof noRules) | undefined,
    /** What the owner does while lists of another computer are taken over. */
    taking: undefined as (() => unknown) | undefined,
    /** What the owner or an agent does while a backup is made, which has nothing of that. */
    saving: undefined as (() => unknown) | undefined,
    /** How often the window was told that something changed. */
    news: 0,
  };
  const told: string[] = [];
  /** The names and titles that its Hub had from the server. */
  const heard: string[] = [];
  const failures: unknown[] = [];
  let backups = 0;
  /** How much of each project is in the last backup. */
  let saved = new Map<string, { revision: number; said: number }>();
  /** Whether it is in the server, as far as it knows. */
  let isIn = true;
  const joined = async () => (isIn ? { address: server.address, name, me } : undefined);
  const { store } = it;
  const make = () =>
    syncDesk({
      heard: (names) => void heard.push(...names),
      ...{ profile: dir, store, request, patience: 2_000 },
      // As long as in the app, where a test doesn't say otherwise.
      ...{ ...(waits ? { waits } : {}), ...(part ? { part } : {}) },
      joined,
      computers: () => computers,
      own: {
        lists: () => store.preferences(),
        async takes(theirs, numbered, all, before) {
          store.takeLists(theirs, numbered, all, before);
          own.taking?.();
        },
        returns: () => own.returns,
        setReturns: (returns) => {
          own.returns = returns;
        },
        paused: () => own.paused,
        setPaused: (on) => {
          own.paused = on;
        },
      },
      agents: (ids) => own.agentsOf?.(ids) ?? own.agents,
      rules: (ids) => own.rulesOf?.(ids) ?? own.rules,
      async backup() {
        backups++;
        saved = new Map(it.sync.standing().map(({ id }) => [id, it.sync.sizeOf(id)]));
        await own.saving?.();
      },
      removed: () => void told.push("removed"),
      changed: () => void own.news++,
      failed: (error) => void failures.push(error),
      now: () => Date.now() + clock,
      pause: async () => {},
    });
  let desk = make();
  const switches = () =>
    syncSwitch({
      ...{ store, desk, joined, computers: () => computers, returns: () => own.returns },
      ...{ changed: () => {}, failed: (error) => void failures.push(error) },
    });
  let switched = switches();
  /** What Hub asked the owner on it, and which answers they press, in turn. */
  const asked: Prompt[] = [];
  const knows = async () => {
    computers = good(await server.signed("GET", "/v1/computers", undefined, me)).computers;
  };
  const all = {
    ...it,
    get me() {
      return me;
    },
    ...{ net, own, told, heard, failures, name, dir, knows },
    computers: () => computers,
    /** The server lists others than it did. */
    lists(all: JoinedComputer[]) {
      computers = all;
    },
    get address() {
      return server.address;
    },
    get desk() {
      return desk;
    },
    backups: () => backups,
    /** How much of a project the last backup has. */
    saved: (id: string) => saved.get(id),
    /** Time goes by on this computer. */
    later(ms: number) {
      clock += ms;
    },
    /** Hub was closed on it and starts again. The catalog stays open, which changes nothing. */
    restarts() {
      desk.stop();
      desk = make();
      switched = switches();
    },
    asked,
    /** Hub's window asks for something, and the owner presses this in the prompt. */
    async asks(input: SyncRequest, press?: string | (() => unknown)) {
      return switched.request(input, async (prompt) => {
        asked.push(prompt);
        const answer = typeof press === "function" ? await press() : press;
        const at = prompt.answers.indexOf(String(answer));
        if (answer !== undefined && at < 0) throw Error(`Nothing says ${answer}`);
        return at < 0 ? undefined : at;
      });
    },
    /** How the switch of a project stands. */
    async shows(id: string) {
      const { status } = await switched.request({ type: "status" }, async () => undefined);
      return status.projects.find((one) => one.id === id)?.state;
    },
    /** What the owner sees of changes that weren't saved, latest first. */
    async unsaved() {
      const { status } = await switched.request({ type: "status" }, async () => undefined);
      return status.unsaved ?? [];
    },
    /** It isn't in the server any more, as after it left. */
    leaves() {
      isIn = false;
    },
    /** It leaves the server and joins again, for which it has another key. */
    async rejoins(by: { me: ComputerKey }, isListed = false) {
      desk.stop();
      const { key } = me;
      // One that lost its key can't take its old entry out.
      if (!isListed) good(await server.signed("POST", "/v1/computers/remove", { key }, me));
      me = newComputerKey();
      desk = make();
      switched = switches();
      good(await server.joins(me, name));
      const next = { key: me.key, name };
      good(await server.signed("POST", "/v1/computers/approve", next, by.me));
      await knows();
      // As the app does it, before it has asked for anything else.
      await desk.trusts.joins();
      return me.key;
    },
    /** It joins another server, which nobody else is in yet, or as a later one where that says so. */
    async moves(to: Cloud, key = to.desk) {
      desk.stop();
      server = to;
      isIn = true;
      me = key;
      desk = make();
      switched = switches();
      if (key === to.desk) await knows();
    },
    /** Does something as Hub does it for the owner or an agent. */
    does: (id: string, action: object, agent?: string, requestId: string = uuid()) =>
      desk.through(() => it.work(id, action, agent, requestId)),
    tells: (id: string, topic: string | null, action: object, agent?: string, request = uuid()) =>
      desk.through(() => it.says(id, topic, action, agent, request)),
    mode: (id: string) => it.sync.syncedAt(id)?.mode,
    why: (id: string) => it.sync.syncedAt(id)?.why,
    /** The project syncs from now on, and all of it is on the server. */
    async syncs(id: string) {
      good(await desk.copying.start(id, { address: server.address }));
      await desk.look();
      await desk.copying.goesOn(id);
      if (it.sync.syncedAt(id)?.mode !== "on")
        throw Error(`It doesn't sync: ${JSON.stringify([desk.trouble(), failures, all.why(id)])}`);
    },
  };
  return all;
}
export type On = Awaited<ReturnType<typeof computerOn>>;

const noRules: CloudRules = { digest: "A".repeat(43), texts: [] };
/** Lets the second computer in, and the owner compares the codes on both. */
export async function pairs(server: Cloud, first: On, second: On) {
  good(await server.joins(second.me, second.name));
  const { key } = second.me;
  good(await server.signed("POST", "/v1/computers/approve", { key, name: second.name }, first.me));
  await first.knows();
  await second.knows();
  const [one, two] = [await first.desk.server(), await second.desk.server()];
  if (!one || !two) throw Error("No server");
  // Each starts with what it knows of the server.
  await second.desk.look();
  await first.desk.trust.lets(one, key, second.name);
  await second.desk.trust.lets(two, first.me.key, first.name);
  await first.desk.look();
  await second.desk.look();
}
/** A first computer with a project that syncs, and a second one that has a copy of it. */
export async function two({ waits }: { waits?: number } = {}) {
  const server = await newServer();
  const how = waits ? { waits } : {};
  const desk = await computerOn(server, "Desk", { me: server.desk, ...how });
  await desk.knows();
  const made = desk.project("Garden shed", "GS");
  await desk.syncs(made.id);
  const laptop = await computerOn(server, "Laptop", how);
  await pairs(server, desk, laptop);
  good(await laptop.desk.copying.brings(made.id));
  return { server, desk, laptop, ...made };
}

/** What settings say of each project, by itself. A limit that was taken out isn't in it. */
export const limitsOf = (settings: {
  returns?: Shared["returns"] | undefined;
  copies?: Shared["copies"] | undefined;
}) => {
  const plain = <T, U>(all: Record<string, T> = {}, is: (one: T) => U) =>
    Object.fromEntries(
      Object.entries(all).flatMap(([id, one]) => (is(one) ? [[id, is(one)]] : [])),
    );
  return { returns: plain(settings.returns, limitIn), copies: plain(settings.copies, copiesIn) };
};
