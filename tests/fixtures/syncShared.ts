import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect } from "vitest";
import { settingsChain } from "../../apps/desktop/trusting";
import type { Saying, Shared } from "../../packages/contracts/sync";
import { setNow } from "../../packages/core/latest";
import { sayingText, sharedText } from "../../packages/core/synced";
import { chainOf } from "../../packages/core/trust";
import { signText } from "../../packages/platform/signing";
import { type Cloud, good } from "../server/fixtures/cloud";
import {
  brokenConnection,
  computerOn,
  folder,
  limitsOf,
  type On,
  pairs,
  refusedConnection,
  two,
} from "./syncDesk";

/*
 * What tests of the owner's computers do again and again: change something that all of them share,
 * let time go by, put one back from a backup, remove one, or answer as a server that was taken over.
 */
export const comment = (id: string, note: string) => ({ type: "comment", id, note });
export const notes = (at: On, id: string) =>
  at.get(id).history.flatMap(({ work }) => (work?.type === "comment" ? [work.note] : []));
export const serverSays = async (at: On) => {
  const reply = await (await at.desk.server())?.settings();
  if (!reply || "reason" in reply || !reply.settings) throw Error("It has none");
  const { settings, key } = reply.settings;
  return { ...settings, ...limitsOf(settings), paused: settings.pause.on.length > 0, key };
};
export const pause = (at: On, paused: boolean) => {
  at.own.paused = paused;
  at.desk.trust.wants({ paused });
};
export const limit = (at: On, id: string, n: number | null) => {
  const { [id]: _, ...rest } = at.own.returns;
  at.own.returns = n === null ? rest : { ...rest, [id]: n };
  at.desk.trust.wants({ returns: { [id]: n } });
};
/** A limit that whoever has a computer's key sets, in the place of the one there. */
export const setsLimit = (id: string, to: number | null) => (now: Shared) => ({
  returns: { ...now.returns, [id]: setNow(crypto.randomUUID().slice(0, 8), to, now.returns?.[id]) },
});
export const adds = (at: On, name: string) =>
  at.desk.through(() => {
    const now = at.store.preferences();
    const statuses = [...now.statuses, { id: crypto.randomUUID(), name, color: "#336699" }];
    return at.store.configure({ ...now, statuses }, undefined);
  });
export const looks = async (...all: On[]) => {
  for (const at of all) await at.desk.look();
};
export const rounds = async (n: number, ...all: On[]) => {
  for (let i = 0; i < n; i++)
    for (const at of all) {
      at.later(11 * 60_000);
      await at.desk.look();
    }
};
export async function joins(server: Cloud, at: On, by: On) {
  good(await server.joins(at.me, at.name));
  const next = { key: at.me.key, name: at.name };
  good(await server.signed("POST", "/v1/computers/approve", next, by.me));
  for (const one of [by, at]) await one.knows();
  await at.desk.trusts.joins();
  await looks(at);
}
export const confirms = (at: On, other: On) => at.desk.trusts.lets(other.me.key, other.name);
export const backup = (at: On) => {
  const dir = folder();
  const db = new DatabaseSync(at.path);
  db.exec(`VACUUM INTO '${join(dir, "hub.sqlite")}'`);
  db.close();
  copyFileSync(join(at.dir, "server.trust.json"), join(dir, "server.trust.json"));
  return dir;
};
export const countsOn = (at: On, key: string) =>
  at.desk.trust.view(at.name, at.me.key)?.computers.find((one) => one.key === key)?.counts;
/** What Hub shows of a project and of the pause: nothing wrong is "current" and undefined. */
export const shows = async (at: On, id: string) => [
  (await at.shows(id))?.is,
  (await at.asks({ type: "status" })).status.unsent,
];
/** An answer of the server's, with only what these tests change in it. */
export type Said = {
  lists: { by: string; all: { counts?: Record<string, { decided?: number }> }[] }[];
  settings?: { settings: { n: number }; before: string };
};
/** What a server that was taken over makes of its answers to this computer. */
export const tells = (at: On, path: string, method: string, make: (said: Said) => unknown) => {
  at.net.after = async (request, reply) => {
    if (new URL(request.url).pathname !== path || request.method !== method) return undefined;
    return Response.json(make(await reply.json()), { status: reply.status });
  };
};

export const is = (request: Request, method: string, end: string) =>
  request.method === method && new URL(request.url).pathname.endsWith(end);
/**
 * Does something while the connection breaks each time that is sent, before it gets there or once it
 * did. Nobody knows then whether it counts.
 */
export async function loses(
  at: On,
  when: "before" | "after",
  end: string,
  run: () => Promise<unknown>,
) {
  at.net[when] = (request: Request) => {
    if (is(request, "POST", end)) throw brokenConnection();
    return undefined;
  };
  await expect(run()).rejects.toMatchObject({ closed: "unsure" });
  at.net[when] = undefined;
}
export const failsInside = () =>
  Response.json({ ok: false, reason: "internal", why: "It failed" }, { status: 500 });

export const unsent = async (at: On) => (await at.asks({ type: "status" })).status.unsent;
/** A server, a desk, a laptop and a kitchen, all with the same project. */
export async function three() {
  const all = await two();
  const kitchen = await computerOn(all.server, "Kitchen");
  await pairs(all.server, all.desk, kitchen);
  good(await kitchen.desk.copying.brings(all.id));
  await rounds(2, all.desk, all.laptop, kitchen);
  return { ...all, kitchen };
}
/** The owner removes one on another computer, as Settings does: from the server first. */
export async function removes(server: Cloud, on: On, gone: On, stays: On) {
  good(await server.signed("POST", "/v1/computers/remove", { key: gone.me.key }, on.me));
  const left = [{ key: stays.me.key, name: stays.name }];
  await on.desk.trusts.removes(gone.me.key, gone.name, left);
}
/** A computer that somebody else lets in with that one. */
export async function theirs(server: Cloud, by: On, name = "Theirs") {
  const one = await computerOn(server, name);
  good(await server.joins(one.me, name));
  good(await server.signed("POST", "/v1/computers/approve", { key: one.me.key, name }, by.me));
  return one;
}
/** What whoever has a computer's key signs of the others, on top of what it said last. */
export async function forges(server: Cloud, at: On, all: Saying["all"]) {
  const it = await at.desk.server();
  const said = await it?.said();
  if (!it || !said || "reason" in said) throw Error("No list");
  const n = (said.lists.find(({ by }) => by === at.me.key)?.n ?? 0) + 1;
  const one = { by: at.me.key, n, at: Date.now(), all };
  const next: Saying = { ...one, signature: signText(at.me, sayingText(server.address, one)) };
  good(await it.says(next));
}
/** Settings that whoever has a computer's key signs, on top of those that the server has. */
export async function signsSettings(server: Cloud, at: On, make: (now: Shared) => Partial<Shared>) {
  const it = await at.desk.server();
  const there = await it?.settings();
  if (!it || !there || "reason" in there || !there.settings || !there.passed) throw Error("None");
  const { settings: last, passed, since } = there;
  const { joined: _, skips: __, ...now } = last.settings;
  const said = {
    settings: { ...now, ...make(now), n: now.n + 1 },
    before: chainOf(last, settingsChain),
    key: at.me.key,
    at: Date.now(),
  };
  const settings = { ...said, signature: signText(at.me, sharedText(server.address, said)) };
  const all = { settings, passed: [...passed, settingsChain.digest(last)] };
  return it.sets({ ...all, ...(since ? { since } : {}) });
}
/** What it sends never gets there, and it has no connection from then on. */
export async function losesPut(at: On) {
  at.net.before = (request) => {
    if (!is(request, "PUT", "/v1/settings")) return undefined;
    at.net.down = true;
    throw refusedConnection();
  };
  await looks(at);
  at.net.before = undefined;
  expect(at.net.down).toBe(true);
}
/** What it sends gets there, and then the connection breaks, so it never hears of it. */
export async function losesAnswer(at: On) {
  at.net.after = (request) => {
    if (!is(request, "PUT", "/v1/settings")) return undefined;
    at.net.down = true;
    throw refusedConnection();
  };
  await looks(at);
  at.net.after = undefined;
  expect(at.net.down).toBe(true);
}
