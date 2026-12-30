import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { type JoinedOptions, joinedDesk } from "../apps/desktop/joined";
import type { Prompt } from "../apps/desktop/pulls";
import { type SyncDesk, syncDesk } from "../apps/desktop/sync";
import { listen, storesIn } from "../apps/server/node";
import type { ServerRequest, ServerState } from "../packages/contracts/joined";
import type { TrustView } from "../packages/contracts/trusted";
import { computerAt } from "./fixtures/syncing";

/*
 * Joining, confirming, syncing and removing as the owner does it on the Sync page, with each
 * computer's key made and sealed by Hub, and a real server that is asked over a socket (B106, S07).
 */
let dir = "";
let server: Awaited<ReturnType<typeof listen>>;
let stores: ReturnType<typeof storesIn>;
const stops: (() => void)[] = [];
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "hub-syncing-"));
  stores = storesIn(join(dir, "server"));
  server = await listen(stores, { port: 0 });
});
afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  await server.close();
  stores.close();
  rmSync(dir, { recursive: true, force: true });
});
/** Seals as a system does, so that a text isn't in the file as it is. */
const vault = {
  encrypt: async (text: string) => Buffer.from([...text].reverse().join("")),
  decrypt: async (bytes: Buffer) => [...bytes.toString()].reverse().join(""),
};

async function hub(name: string) {
  const profile = mkdtempSync(join(dir, "profile-"));
  const it = await computerAt(":memory:");
  const { store } = it;
  const asked: Prompt[] = [];
  const failures: unknown[] = [];
  let desk: SyncDesk | undefined;
  const options: JoinedOptions = {
    ...{ profile, name, request: fetch },
    vault: () => vault,
    trust: () => desk?.trusts,
    changed: () => {},
  };
  const joined = joinedDesk(options);
  const syncing = syncDesk({
    ...{ profile, store, request: fetch, joined: joined.here, computers: joined.computers },
    own: {
      lists: () => store.preferences(),
      takes: async (...lists) => void store.takeLists(...lists),
      returns: () => ({}),
      setReturns: () => {},
      paused: () => false,
      setPaused: () => {},
    },
    agents: () => [],
    rules: () => ({ digest: "A".repeat(43), texts: [] }),
    backup: async () => {},
    removed: joined.removed,
    heard: joined.heard,
    changed: () => {},
    failed: (error) => void failures.push(error),
    isActive: () => true,
  });
  desk = syncing;
  stops.push(joined.stop, syncing.stop);
  let yes = true;
  const ask = (input: ServerRequest) =>
    joined.request(input, async (prompt) => {
      asked.push(prompt);
      return yes;
    });
  return {
    ...{ ...it, ask, asked, failures, look: syncing.look, syncing },
    join: () => ask({ type: "join", address: server.url, name }),
    says: (answer: boolean) => {
      yes = answer;
    },
  };
}
type Hub = Awaited<ReturnType<typeof hub>>;
const joinedAt = ({ at }: ServerState) => {
  if (at.state !== "joined") throw Error(`It is ${JSON.stringify(at)}`);
  return at;
};
const trustAt = (state: ServerState): TrustView => {
  const { trust } = joinedAt(state);
  if (!trust) throw Error("It says nothing of whom it trusts");
  return trust;
};
const codeOf = (state: ServerState) =>
  state.at.state === "waiting" ? state.at.code : trustAt(state).code;
/** What one computer says of the others, by name. */
const counts = (state: ServerState) =>
  Object.fromEntries(trustAt(state).computers.map((one) => [one.name, one.counts]));
/** The first computer, in with its code in the settings of the server. */
async function first(name: string) {
  const desk = await hub(name);
  const code = codeOf(await desk.join());
  const port = Number(new URL(server.url).port);
  await server.close();
  stores.close();
  stores = storesIn(join(dir, "server"), code);
  server = await listen(stores, { port });
  joinedAt(await desk.ask({ type: "check" }));
  return desk;
}
/** The owner reads the code on one computer and enters it on the other, and then the other way. */
async function together(one: Hub, second: Hub) {
  const code = codeOf(await second.join());
  await one.ask({ type: "approve", code });
  await second.ask({ type: "check" });
  await second.look();
  await second.ask({ type: "confirm", code: codeOf(await one.ask({ type: "status" })) });
  await one.look();
  await second.look();
}

describe("the Sync page and what syncs", () => {
  test("two computers are let in and confirmed, and a project goes from one to the other", async () => {
    const [desk, laptop] = [await first("Desk"), await hub("Laptop")];
    const code = codeOf(await laptop.join());
    await desk.ask({ type: "approve", code });
    expect(counts(await desk.ask({ type: "status" }))).toEqual({ Desk: "here", Laptop: "counts" });
    // Only the server says so on the new one, until the owner enters the first one's code there.
    const before = await laptop.ask({ type: "check" });
    expect(counts(before)).toEqual({ Desk: "unknown", Laptop: "here" });
    expect(trustAt(before).alone).toBe(true);

    const wrong = async (typed: string) =>
      (await laptop.ask({ type: "confirm", code: typed })).stop;
    const desks = codeOf(await desk.ask({ type: "status" }));
    expect(await wrong("nonsense")).toBe("code");
    expect(await wrong(code)).toBe("ownCode");
    const other = desks[0] === "A" ? `B${desks.slice(1)}` : `A${desks.slice(1)}`;
    expect(await wrong(other)).toBe("noneHas");
    laptop.says(false);
    expect(counts(await laptop.ask({ type: "confirm", code: desks }))).toMatchObject({
      Desk: "unknown",
    });
    laptop.says(true);
    const after = await laptop.ask({ type: "confirm", code: desks });
    expect(laptop.asked.at(-1)?.message).toContain("Desk");
    expect(counts(after)).toEqual({ Desk: "counts", Laptop: "here" });
    expect(trustAt(after).alone).toBe(false);

    const { id, item } = desk.project("Garden shed", "GS");
    await desk.look();
    expect(await desk.syncing.copying.start(id, { address: server.url })).toMatchObject({
      ok: true,
    });
    await desk.look();
    await laptop.look();
    expect(await laptop.syncing.copying.brings(id)).toMatchObject({ ok: true });
    await laptop.syncing.through(() =>
      laptop.work(id, { type: "comment", id: item, note: "Oiled" }),
    );
    await desk.look();
    expect(desk.get(id).history.at(-1)?.work).toMatchObject({ note: "Oiled" });
    expect(joinedAt(await desk.ask({ type: "check" })).projects).toEqual([id]);
    expect([desk.failures, laptop.failures]).toEqual([[], []]);
  });

  test("a computer is removed, those it let in stay as the owner says, and it's told who did it", async () => {
    const all = [
      await first("Desk"),
      await hub("Laptop"),
      await hub("Kitchen"),
      await hub("Attic"),
    ];
    const [desk, laptop, kitchen, attic] = all as [Hub, Hub, Hub, Hub];
    await together(desk, laptop);
    await together(laptop, kitchen);
    await together(laptop, attic);
    await desk.look();
    const { id } = laptop.project("Kite", "KI");
    await laptop.look();
    const start = await laptop.syncing.copying.start(id, { address: server.url });
    expect(start).toMatchObject({ ok: true });
    await laptop.look();
    const before = await desk.ask({ type: "check" });
    expect(counts(before)).toEqual({
      ...{ Desk: "here", Laptop: "counts", Kitchen: "counts", Attic: "counts" },
    });
    const at = (name: string) => trustAt(before).computers.find((one) => one.name === name);
    const [kitchens, attics] = [at("Kitchen")?.key ?? "", at("Attic")?.key ?? ""];
    expect(
      at("Laptop")
        ?.leaves.map(({ key }) => key)
        .sort(),
    ).toEqual([kitchens, attics].sort());
    // They only stay where the owner ticked them, and the server keeps both.
    const removed = await desk.ask({
      ...{ type: "remove", key: at("Laptop")?.key ?? "", stays: [kitchens] },
    });
    expect(counts(removed)).toEqual({
      ...{ Desk: "here", Laptop: "removed", Kitchen: "counts", Attic: "unknown" },
    });
    expect(desk.asked.at(-1)?.detail).toContain(
      "none of your other computers has a copy of “Kite”",
    );
    await desk.look();
    const told = await laptop.ask({ type: "check" });
    expect(told.at).toMatchObject({ state: "removed", removal: { read: false } });
    expect((await laptop.ask({ type: "read" })).at).toMatchObject({ removal: { read: true } });
    // The one that stays knows Desk only through Laptop, so it can't tell which of them was stolen.
    // Nothing new from either counts there until the owner enters Desk's code.
    await kitchen.look();
    const unsure = await kitchen.ask({ type: "check" });
    expect(counts(unsure)).toMatchObject({ Laptop: "disputed", Desk: "unknown" });
    const [desks] = trustAt(unsure).computers.flatMap(({ name, key }) =>
      name === "Desk" ? [key] : [],
    );
    expect(trustAt(unsure).computers.find(({ name }) => name === "Laptop")).toMatchObject({
      removedBy: [desks],
    });
    const code = codeOf(await desk.ask({ type: "status" }));
    const sure = await kitchen.ask({ type: "confirm", code });
    expect(counts(sure)).toMatchObject({ Laptop: "removed", Desk: "counts", Kitchen: "here" });
  });
});
