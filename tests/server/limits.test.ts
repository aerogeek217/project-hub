import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AccessStore } from "../../apps/server/access";
import { keyWords } from "../../apps/server/keys";
import { changes, days, limits, plan, planStores, prices, stored } from "../../apps/server/limits";
import { words } from "../../apps/server/project";
import type { Storage } from "../../apps/server/storage";
import { event } from "../../packages/contracts";
import { format } from "../../packages/contracts/format";
import { defaults } from "../../packages/contracts/preferences";
import { cloudTools } from "../../packages/core/cloud";
import { longLog } from "../fixtures/long-log";
import { type Agent, type Cloud, cloud, good, type Reply, type Took } from "./fixtures/cloud";
import { everyTool } from "./fixtures/everyTool";
import { busy, chainOf, type Original, original, packed } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/** What keys can take of a host's day and of its storage, and what is always left (PH-19, B102). */
const uuid = () => crypto.randomUUID();
/** An entry of a made-up project, with another short name. */
const named = (key: string) => (text: string) => text.replaceAll('"key":"GS"', `"key":"${key}"`);
const day = 24 * 60 * 60_000;
const now = Date.UTC(2027, 0, 4, 9);
const midnight = Date.UTC(2027, 0, 5);
test("keys never get more than half of what the plan gives in a day, or of what it stores", () => {
  // From Cloudflare's page of its limits, as the trial of B101 noted them.
  expect(plan).toEqual({ requests: 100_000, read: 5_000_000, written: 100_000 });
  for (const what of ["requests", "read", "written"] as const) {
    expect(days.all[what]).toBeLessThanOrEqual(plan[what] / 2);
    expect(days.key[what]).toBeLessThanOrEqual(days.all[what] / 4);
  }
  expect(20 * stored.bytes.all).toBeLessThan(planStores);
  for (const { copy, keys, all } of [stored.bytes, stored.memory]) {
    expect(copy).toBeLessThan(keys);
    expect(keys).toBeLessThan(all);
  }
  // How long the owner can wait in a long project goes by these (ADR 0094).
  expect(limits.searches).toEqual({ key: 10, all: 20 });
  // Cloudflare ends the program at 128 MB, and what a call throws away again comes on top.
  expect(stored.memory.all).toBeLessThan(0.75 * 128_000_000);
  // One key adds less in a day than what is left for the owner in a project that is full for keys.
  expect(days.key.bytes).toBeLessThan(stored.bytes.all - stored.bytes.keys);
});

describe.each(parts)("what keys take, over %s", (_, make) => {
  let from: Original;
  let server: Cloud;
  let failures = 0;
  beforeEach(async () => {
    vi.useFakeTimers({ now, toFake: ["Date"] });
    failures = 0;
    from = await busy();
    server = await cloud(make);
  });
  afterEach(() => {
    vi.useRealTimers();
    from.close();
    expect(server.failures).toHaveLength(failures);
  });
  const keyed = async (name: string, more: object = {}) =>
    server.agent({ name, level: "coordinate", projects: [from.id], ...more });
  const used = (): { all: Took & { bytes: number }; keys: Record<string, { spent: Took }> } =>
    JSON.parse(String(server.storage("access").run("SELECT what FROM used")[0]?.what));
  const spentBy = ({ id }: Agent) => used().keys[id]?.spent as Took;
  /** Takes nearly all of a key's day, so that `left` is there still. */
  const nearly = ({ id }: Agent, left: Took, most = days.key) => {
    const { requests, read, written } = spentBy({ id } as Agent) ?? {
      requests: 0,
      read: 0,
      written: 0,
    };
    const cost = {
      requests: most.requests - requests - left.requests,
      ...{ read: most.read - read - left.read - 10, bytes: 0 },
      written: most.written - written - left.written,
    };
    expect(server.keys().spend(id, cost, Date.now())).toEqual({ ok: true });
  };
  const comment = () => ({
    ...{ projectId: from.id, requestId: uuid(), action: { type: "comment", note: "Use oak." } },
    expectedRevision: server.project(from.id).look()?.revision,
  });
  const byOwner = (id: string) => {
    const { action, ...more } = comment();
    return server.signed("POST", `/v1/projects/${from.id}/changes`, {
      ...{ ...more, action: { ...action, id } },
    });
  };
  const door = () =>
    JSON.parse(from.texts().find((text) => text.includes("Hang the door")) ?? "").work.item.id;

  test("every tool pays for what it takes, before it runs", async () => {
    await server.copies(from);
    const builder = await keyed("Builder", { level: "work" });
    const lead = await keyed("Lead");
    const went = new Set<string>();
    // The server throws where a call took more than it paid (fixtures/cloud.ts).
    await everyTool({ builder, lead }, async (name, run) => {
      const said = good(await run());
      went.add(name);
      expect(server.last?.took.requests).toBeGreaterThan(1);
      return said;
    });
    expect([...went].sort()).toEqual([...cloudTools("coordinate")].sort());
    // The same when the host let go of everything before each call, and has to read it all again.
    server.restart();
    good(await builder("list"));
    for (const name of ["queue", "feed", "next", "inspect"] as const) {
      server.restart();
      good(await builder(name, name === "inspect" ? { id: "GS-1" } : {}));
    }
    for (let i = 0; i < 3; i++) {
      server.restart();
      good(await lead.writes("idea", { title: `Idea ${i}` }));
    }
  });

  test("calls side by side, and one sent again and again, never get past a key's day", async () => {
    await server.copies(from);
    const lead = await keyed("Lead");
    good(await lead("list"));
    const write = { requests: 3, read: 100, written: 2 + changes.write };
    nearly(lead, { requests: 4 * write.requests, read: 10_000, written: 4 * write.written });
    // Each is another write, and all come at once.
    const all = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        lead.writes("desktop", { type: "comment", id: door(), note: `Note ${i}.` }),
      ),
    );
    // Those that came first found something left, and each of them paid before it ran.
    expect(all.filter(({ why }) => why === keyWords.day).length).toBeGreaterThanOrEqual(8);
    for (const what of ["requests", "read", "written"] as const)
      expect(spentBy(lead)[what]).toBeLessThanOrEqual(days.key[what]);
    const over = await lead("list");
    expect(over).toMatchObject({ ok: false, reason: "limited", why: keyWords.day });
    expect(over.why).toContain("midnight UTC");
    // One request that counts once takes as much each time.
    vi.setSystemTime(midnight);
    const other = await keyed("Other");
    const args = { requestId: uuid(), title: "Paint it", note: "It's bare." };
    const { revision } = server.project(from.id).look() as { revision: number };
    nearly(other, { requests: 3 * write.requests, read: 10_000, written: 3 * write.written });
    const said: Reply[] = [];
    for (let i = 0; i < 6; i++)
      said.push(await other("idea", { ...args, expectedRevision: revision }));
    expect(said.map(({ ok }) => ok)).toEqual([true, true, true, false, false, false]);
    expect(server.project(from.id).look()?.revision).toBe(revision + 1);
  });

  test("all keys together leave half of the day for the owner's computers", async () => {
    await server.copies(from);
    const agents: Agent[] = [];
    for (const name of ["A", "B", "C", "D"]) agents.push(await keyed(name));
    const fresh = await keyed("E");
    for (const agent of agents) {
      good(await agent("list"));
      nearly(agent, { requests: 0, read: 0, written: 0 });
    }
    for (const what of ["requests", "read", "written"] as const)
      expect(used().all[what]).toBeLessThanOrEqual(plan[what] / 2);
    // This one made no call yet, and it says so in other words.
    const over = await fresh("list");
    expect(over).toMatchObject({ ok: false, reason: "limited", why: keyWords.all });
    for (const word of ["midnight UTC", "owner's computers"]) expect(over.why).toContain(word);
    expect(await agents[0]?.("list")).toMatchObject({ ok: false, why: keyWords.day });
    // Turning them away takes next to nothing, however many keys there are.
    const { used: at } = server.storage("access");
    const { read, written } = at;
    await fresh("list");
    expect(at.written).toBe(written);
    expect(at.read - read).toBeLessThan(5);
    // Nor does one that is made now, or that takes the place of another.
    expect(await (await keyed("F"))("list")).toMatchObject({ why: keyWords.all });
    // What a computer sends goes through, and so does all else that only a computer can do.
    expect(await byOwner(door())).toMatchObject({ status: 200, ok: true });
    expect(await server.signed("GET", `/v1/projects/${from.id}`)).toMatchObject({ ok: true });
    expect(await server.signed("GET", "/v1/keys")).toMatchObject({ ok: true });
    vi.setSystemTime(midnight);
    good(await fresh("list"));
    good(await (agents[0] as Agent)("list"));
  });

  test("another key, a new start of the server or an old clock gives nobody another day", async () => {
    await server.copies(from);
    const lead = await keyed("Lead");
    good(await lead("list"));
    nearly(lead, { requests: 2, read: 200, written: 1 });
    good(await lead("list"));
    const over = { ok: false, reason: "limited", why: keyWords.day };
    expect(await lead("list")).toMatchObject(over);
    server.restart();
    expect(await lead("list")).toMatchObject(over);
    // One that takes its place goes on with its day, and so does one of the same name.
    const second = await keyed("Lead", { replaces: lead.id });
    expect(await second("list")).toMatchObject(over);
    expect(await server.signed("POST", "/v1/keys/end", { id: second.id })).toMatchObject({
      ok: true,
    });
    const third = await keyed("ＬＥＡＤ");
    expect(await third("list")).toMatchObject(over);
    // One for somebody else doesn't.
    good(await (await keyed("Builder"))("list"));
    vi.setSystemTime(midnight);
    good(await third("list"));
    vi.setSystemTime(midnight - 60_000);
    nearly(third, { requests: 0, read: 0, written: 0 });
    vi.setSystemTime(now);
    expect(await third("list")).toMatchObject(over);
    const sent = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    const raw = await server.posted(third.key, sent);
    expect(raw).toMatchObject({ status: 429, reason: "limited" });
    expect(Number(raw.headers.get("retry-after"))).toBe((midnight + day - now) / 1000);
  });

  test("a call that asks several projects pays for each of them first", async () => {
    await server.copies(from);
    const others = [await original(), await original(), await original()];
    try {
      for (const other of others) {
        other.issue("Gate");
        await server.copies(other);
      }
      const projects = [from, ...others].map(({ id }) => id);
      const lead = await keyed("Lead", { projects });
      // Each checks what it took against what it paid.
      good(await lead("me", { model: "Model 5" }));
      expect(server.last?.took.requests).toBeGreaterThanOrEqual(6);
      const all = good(await lead("projects"));
      expect(all.projects).toHaveLength(4);
      expect(server.last?.took.requests).toBe(6);
      // Without anything to say, one of them knows who it is.
      expect(good(await lead("me")).you).toMatchObject({ name: "Lead", model: "Model 5" });
      expect(server.last?.took.requests).toBe(2);
      good(await lead("inspect", { id: "GS-1", projectId: from.id }));
      // When that isn't left, none of them is asked.
      nearly(lead, { requests: 5, read: 5_000, written: 100 });
      const asked = vi.spyOn(server.project(from.id), "ask");
      for (const [name, args] of [["projects"], ["me", { model: "Model 6" }]] as const)
        expect(await lead(name, args)).toMatchObject({ ok: false, why: keyWords.day });
      expect(asked).not.toHaveBeenCalled();
    } finally {
      for (const other of others) other.close();
    }
  });

  test("a call that fails and is tried again pays again, and says when nobody knows", async () => {
    await server.copies(from);
    const lead = await keyed("Lead");
    good(await lead("list"));
    const store = server.project(from.id);
    const real = store.ask.bind(store) as (...of: unknown[]) => string;
    let times = 0;
    const ask = vi.spyOn(store, "ask");
    ask.mockImplementation((...of: unknown[]) => {
      const done = real(...of);
      if (++times === 1) throw Error("Durable Object reset");
      return done;
    });
    failures = 1;
    good(await lead.writes("idea", { title: "Paint it", note: "It's bare." }));
    expect(server.last?.took.requests).toBe(5);
    expect(server.last?.paid.requests).toBe(5);
    // It was written, and there's nothing left to ask again with.
    times = 0;
    failures = 3;
    nearly(lead, { requests: 3, read: 1_000, written: 100 });
    const { revision } = store.look() as { revision: number };
    const said = await lead.writes("idea", { title: "Oil it", note: "It squeaks." });
    expect(said).toMatchObject({ ok: false, reason: "internal", why: /same requestId/ });
    expect(store.look()?.revision).toBe(revision + 1);
  });

  test("a write that was stored is never called refused, whatever the second try lacks", async () => {
    await server.copies(from);
    /** Stores an idea and loses the answer with all that is in memory. Then `then` comes first. */
    async function loses(lead: Agent, then: () => void) {
      server.cold();
      const store = server.project(from.id);
      const real = store.ask.bind(store) as (...of: unknown[]) => unknown;
      const revision = store.look()?.revision ?? 0;
      vi.spyOn(store, "ask").mockImplementation(((...of: unknown[]) => {
        const done = real(...of);
        if (typeof done !== "string") return done;
        server.cold();
        then();
        // The next one has to read all of it again, which in a long project takes more than was paid.
        const next = server.project(from.id);
        vi.spyOn(next, "ask").mockImplementationOnce(((...[, , has]: { read: number }[]) => ({
          needs: { ...has, read: (has?.read ?? 0) + 5_000 },
        })) as never);
        throw Error("Durable Object reset");
      }) as never);
      const said = await lead.writes("idea", { title: "Oil it", note: "It squeaks." });
      expect(server.project(from.id).look()?.revision).toBe(revision + 1);
      failures = server.failures.length;
      return said;
    }
    const unknown = { ok: false, reason: "internal", why: /same requestId/ };
    // The day has no more for a second try, or for what that one needs, or it has enough.
    const lead = await keyed("Lead");
    for (const [i, read] of [100, 300, 20_000].entries()) {
      vi.setSystemTime(now + i * day);
      good(await lead("list"));
      nearly(lead, { requests: 30, read, written: 100 });
      const said = await loses(lead, () => {});
      expect([read, said]).toMatchObject([read, read < 5_000 ? unknown : { ok: true }]);
    }
    const gone = await keyed("Gone");
    good(await gone("list"));
    const ends = () => server.keys().end(gone.id, server.desk.key, Date.now());
    expect(await loses(gone, ends)).toMatchObject(unknown);
  });

  test("a new key says nothing of when the one before it was used, and has what that one spent", async () => {
    await server.copies(from);
    const lastOf = async ({ id }: Agent) => {
      const { keys } = await server.signed("GET", "/v1/keys");
      return keys.find((one: Reply) => one.id === id).last;
    };
    const lead = await keyed("Lead");
    good(await lead("list"));
    expect(await lastOf(lead)).toBe(now);
    const spent = spentBy(lead);
    const made = now + 20_000;
    vi.setSystemTime(made);
    const second = await keyed("Lead", { replaces: lead.id });
    expect(await lastOf(second)).toBeUndefined();
    expect(spentBy(second)).toEqual(spent);
    for (let i = 1; i < limits.minute; i++) good(await second("list"));
    // It was made in the minute that the other one began, and that minute's calls count for both.
    expect(await lastOf(second)).toBe(made);
    expect(await second("list")).toMatchObject({ ok: false, why: keyWords.minute });
  });

  test("a clock that was wrong once doesn't hold the keys back", async () => {
    await server.copies(from);
    const lead = await keyed("Lead", { ends: now + 90 * day });
    vi.setSystemTime(now + 30 * day);
    good(await lead("list"));
    nearly(lead, { requests: 0, read: 0, written: 0 });
    vi.setSystemTime(now);
    good(await lead("list"));
    // One that is only a little ahead, as around midnight, gives nobody another day.
    vi.setSystemTime(midnight + 60_000);
    good(await lead("list"));
    nearly(lead, { requests: 0, read: 0, written: 0 });
    vi.setSystemTime(midnight - 60_000);
    expect(await lead("list")).toMatchObject({ ok: false, why: keyWords.day });
  });

  test("a key with many projects finds one by its short name without asking all of them", async () => {
    await server.copies(from);
    const others: Original[] = [];
    try {
      for (let i = 0; i < 19; i++) {
        const other = await original();
        others.push(other);
        other.issue("Gate");
        await server.copies({ ...other, texts: () => other.texts().map(named(`S${i}`)) });
      }
      const all = [...others.map(({ id }) => id), from.id];
      const lead = await keyed("Lead", { projects: all });
      const pays = () => server.last?.paid.requests as number;
      good(await lead("inspect", { id: "GS-1" }));
      // Three groups were asked, each of which costs a request to pay for.
      expect(pays()).toBe(2 + 3 + 20);
      // From then on it's known where to look first.
      for (const id of ["GS-1", "GS-2"]) {
        good(await lead("inspect", { id }));
        expect(pays()).toBe(4);
      }
      good(await lead("inspect", { id: "S0-1" }));
      expect(pays()).toBe(2 + 1 + 8);
      expect(await lead("inspect", { id: "XX-1" })).toMatchObject({ reason: "invalid" });
      // One that can't be read is in nobody's way.
      const [damaged = ""] = all;
      server.storage(damaged).run("UPDATE meta SET value='{}' WHERE name='head'");
      server.restart();
      expect(good(await lead("inspect", { id: "S1-1" })).title).toBe("Gate");
      expect(server.failures).toHaveLength(1);
      const said = await lead("inspect", { id: "S0-1", projectId: damaged });
      expect(said).toMatchObject({ ok: false, reason: "damaged" });
      failures = server.failures.length;
    } finally {
      for (const other of others) other.close();
    }
  });

  test("a call doesn't read more for each key there is", async () => {
    await server.copies(from);
    const lead = await keyed("Lead");
    const reads = async () => {
      good(await lead("list"));
      good(await lead("list"));
      return server.last?.took.read as number;
    };
    const alone = await reads();
    for (let i = 0; i < 15; i++) await keyed(`Agent ${i}`);
    expect(await reads()).toBe(alone);
    // One that is ended is out at once, and one that is over by its date as well.
    const last = await keyed("Last", { ends: now + day });
    good(await last("list"));
    vi.setSystemTime(now + day + 1);
    expect(await server.speaks(last.key, "tools/list")).toMatchObject({ status: 401 });
    good(await lead("list"));
    good(await server.signed("POST", "/v1/keys/end", { id: lead.id }));
    expect(await server.speaks(lead.key, "tools/list")).toMatchObject({ status: 401 });
  });

  test("what a key writes in a day has an end, also in large notes", async () => {
    await server.copies(from);
    const lead = await keyed("Lead");
    const note = "é".repeat(4_000);
    // Two bytes each, in the history and in the lines, as a guess that is never too low.
    good(await lead.writes("desktop", { type: "comment", id: door(), note }));
    const { bytes } = used().all;
    expect(bytes).toBeGreaterThanOrEqual(prices.write.bytes);
    const { id } = lead;
    const cost = { requests: 0, read: 0, written: 0, bytes: days.key.bytes - bytes - 1_000 };
    expect(server.keys().spend(id, cost, Date.now())).toEqual({ ok: true });
    expect(await lead.writes("idea", { title: "One more" })).toMatchObject({ why: keyWords.day });
    good(await lead("list"));
  });

  test("the calls that an older server counted go on, once", () => {
    const storage = make();
    storage.run(
      "CREATE TABLE calls(id TEXT PRIMARY KEY NOT NULL,day TEXT NOT NULL,today INTEGER NOT NULL,since INTEGER NOT NULL,minute INTEGER NOT NULL) WITHOUT ROWID",
    );
    for (const [id, on, today] of [
      ["a", "2027-01-04", 300],
      ["b", "2027-01-03", 900],
      ["c", "2027-01-04", 5],
    ] as const)
      storage.run("INSERT INTO calls VALUES(?,?,?,?,?)", id, on, today, now - 1_000, 7);
    for (let i = 0; i < 2; i++) new AccessStore(storage);
    const what = JSON.parse(String(storage.run("SELECT what FROM used")[0]?.what));
    expect(what).toMatchObject({ day: "2027-01-04", all: { requests: 610, written: 305 } });
    expect(what.keys.a).toMatchObject({ spent: { requests: 600 }, since: now - 1_000, minute: 7 });
    expect(what.keys.b).toMatchObject({ spent: { requests: 0 }, since: now - 1_000 });
    expect(storage.run("SELECT name FROM sqlite_master WHERE name='calls'")).toEqual([]);
  });
});

describe("a long project", { timeout: 120_000 }, () => {
  const make = parts[1]?.[1] as (typeof parts)[number][1];
  const long = async (entries: number) => {
    const { p } = longLog({ issues: entries / 25, entries, topics: 0 });
    const texts = p.history.map((entry) => JSON.stringify(event.parse(entry)));
    const server = await cloud(make);
    const path = `/v1/projects/${p.id}`;
    for (let i = 0; i < entries; i += 2_000) {
      const part = new Uint8Array(packed(texts.slice(i, i + 2_000)));
      good(await server.signed("PUT", `${path}/copy?from=${i + 1}&format=${format}`, part));
    }
    const end = { revision: entries, chain: chainOf(texts), settings: { lists: defaults() } };
    good(await server.signed("POST", `${path}/copied`, end));
    const of = (name: string) =>
      server.agent({ name, level: "coordinate", projects: [p.id] } as const);
    return { server, of, lead: await of("Lead") };
  };

  test.each([
    [1_000, true],
    [5_000, false],
    [12_000, false],
    [40_000, false],
  ])("with %i entries, whether it's one answer goes by what is sent: %s", async (entries, ok) => {
    const { server, lead } = await long(entries);
    good(await lead("list"));
    const said = await lead("project");
    if (ok) {
      expect(good(said).project.history).toHaveLength(entries);
      expect(JSON.stringify(said).length).toBeLessThan(limits.reply);
    } else expect(said).toMatchObject({ ok: false, reason: "limited", why: /Ask with since/ });
    // It was paid once, and nothing went wrong on the way.
    expect(server.last?.paid.requests).toBe(2);
    expect(server.failures).toEqual([]);
  });

  test("searches at once each count once, and a key has few of them in a minute", async () => {
    const { server, of, lead } = await long(12_000);
    good(await lead("list"));
    const most = limits.searches;
    const search = (one: Agent) => one("search", { words: "ka lo" });
    // Each of them needs more than it paid as it came in, and comes again once that is paid.
    const all = await Promise.all(Array.from({ length: most.key + 3 }, () => search(lead)));
    expect(all.filter(({ ok }) => ok)).toHaveLength(most.key);
    expect(all.find(({ ok }) => !ok)).toMatchObject({ reason: "limited" });
    // Others have theirs, and all keys together have an end as well.
    let went = 0;
    for (const one of [await of("Second"), await of("Third")])
      for (let i = 0; i < most.key; i++) if ((await search(one)).ok) went++;
    expect(went).toBe(most.all - most.key);
    expect(server.failures).toEqual([]);
  });

  test("what is said and given in a project counts for its memory, and so does a long note", async () => {
    const { server, of, lead } = await long(1_000);
    const [id = ""] = lead.sent.projects;
    const weight = () => server.project(id).weight;
    good(await lead("list"));
    const before = weight();
    const says = { type: "start", kind: "question", subject: "Door", audience: "project" };
    const body = `→ ${"oil the hinge ".repeat(500)}`;
    const other = await of("Second");
    const action = { ...says, body, to: { kind: "Agent", name: "Lead" } };
    good(await other.writes("discuss", { action }));
    const said = weight();
    // It has a letter that makes all of it two bytes a letter.
    expect(said - before).toBeGreaterThan(2 * body.length);
    good(await lead("feed"));
    expect(weight()).toBeGreaterThan(said);
    // The same when it's read again.
    const after = weight();
    server.cold();
    good(await lead("feed"));
    expect(Math.abs(weight() - after)).toBeLessThan(2_000);
  });
});

describe.each(parts)("how much a project can have, over %s", (_, make) => {
  let from: Original;
  /** What the storage says it has on top of what it really has. */
  let more = 0;
  const sized = (): Storage => {
    const at = make();
    return {
      used: at.used,
      run: (sql, ...values) => at.run(sql, ...values),
      once: (write) => at.once(write),
      get size() {
        return at.size + more;
      },
    };
  };
  let server: Cloud;
  beforeEach(async () => {
    more = 0;
    from = await busy();
    server = await cloud(sized);
  });
  afterEach(() => {
    from.close();
    expect(server.failures).toEqual([]);
  });
  const change = (id: string, note = "Use oak.") =>
    server.signed("POST", `/v1/projects/${from.id}/changes`, {
      ...{ projectId: from.id, requestId: uuid(), action: { type: "comment", id, note } },
      expectedRevision: server.project(from.id).look()?.revision,
    });

  test("a key stops first, a computer goes on, and both can always read", async () => {
    await server.copies(from);
    const of = (name: string, level: "work" | "coordinate") =>
      server.agent({ name, level, projects: [from.id] });
    const [builder, lead] = [await of("Builder", "work"), await of("Lead", "coordinate")];
    const { id } = good(await builder.writes("claim", { id: "GS-1" }));
    const starts = { type: "start", kind: "question", subject: "Hinges", audience: "project" };
    const says = { ...starts, body: "They squeak.", to: { kind: "Agent", name: "Lead" } };
    good(await builder.writes("discuss", { action: says }));
    const seen = () => JSON.stringify(server.project(from.id).look());
    const was = seen();
    more = stored.bytes.keys;
    const full = { ok: false, reason: "limited", why: words.keysFull };
    // Whatever would write is refused as a whole, and nothing of it is there.
    for (const [name, args] of [
      ["progress", { id, note: "One hinge." }],
      ["idea", { title: "Paint it" }],
      ["discuss", { action: { ...says, body: "They still squeak." } }],
      ["release", { id }],
    ] as const)
      expect([name, await builder.writes(name, args)]).toMatchObject([name, full]);
    expect(await lead.writes("desktop", { type: "comment", id, note: "Oil." })).toMatchObject(full);
    expect(seen()).toBe(was);
    // What only looks still answers, though it can't keep what it told to whom.
    for (const name of ["list", "queue", "feed", "next", "discussions"] as const)
      good(await lead(name));
    expect(good(await lead("feed")).discussions).toHaveLength(1);
    good(await lead("inspect", { id }));
    server.restart();
    expect(good(await lead("feed")).discussions).toHaveLength(1);
    // What counted while there was room still counts when it's sent again as another request.
    good(await builder.writes("discuss", { action: says }));
    expect(good(await lead("discussions")).discussions).toHaveLength(1);
    // The owner goes on, until there is no more room at all.
    expect(await change(id)).toMatchObject({ status: 200, ok: true });
    more = stored.bytes.all;
    expect(await change(id)).toMatchObject({
      status: 507,
      ok: false,
      reason: "full",
      why: words.full,
    });
    const path = `/v1/projects/${from.id}`;
    expect(await server.signed("GET", path)).toMatchObject({ ok: true });
    const lists = { lists: defaults() };
    expect(await server.signed("PUT", `${path}/settings`, lists)).toMatchObject({ ok: true });
    // With room again the same agent goes on.
    more = 0;
    good(await builder.writes("release", { id }));
  });

  test("a first copy that is too large is refused, and leaves nothing there", async () => {
    const texts = from.texts();
    const path = `/v1/projects/${from.id}`;
    const send = (at: number, some: string[]) =>
      server.signed(
        "PUT",
        `${path}/copy?from=${at}&format=${format}`,
        new Uint8Array(packed(some)),
      );
    expect(await send(1, texts.slice(0, 4))).toMatchObject({ ok: true, at: { revision: 4 } });
    const { size } = server.storage(from.id);
    expect(size).toBeGreaterThan(0);
    more = stored.bytes.copy;
    const refused = await send(5, texts.slice(4));
    expect(refused).toMatchObject({ status: 507, ok: false, reason: "full", why: words.large });
    expect(refused.at).toBeUndefined();
    expect(server.storage(from.id).size - more).toBeLessThan(size);
    expect(await server.signed("GET", path)).toMatchObject({ status: 404, reason: "gone" });
    expect(await server.signed("GET", "/v1/projects")).toMatchObject({ projects: [] });
    // It can begin anew once it fits.
    more = 0;
    await server.copies(from);
    expect(server.project(from.id).look()).toMatchObject({
      ...{ revision: texts.length, chain: chainOf(texts), whole: true },
    });
  });
});
