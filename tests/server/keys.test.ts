import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { computerWords } from "../../apps/server/computers";
import { keyWords, mostChanged, mostKeys, mostMade } from "../../apps/server/keys";
import { serveWords } from "../../apps/server/serve";
import { addressRange, isWithin, keysPath, mostProjects } from "../../packages/contracts/keys";
import { hashOf, looksLikeKey, newAgentKey } from "../../packages/platform/agentKeys";
import { newComputerKey } from "../../packages/platform/signing";
import { type Cloud, cloud, good } from "./fixtures/cloud";
import { onTop } from "./fixtures/computer";
import { isThere, keyWith } from "./fixtures/keys";
import { type Original, original } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/** How the owner's computers make keys and end them, and what a key is good for (B105, A06). */
const uuid = () => crypto.randomUUID();
const day = 24 * 60 * 60_000;

test("a range has its addresses and no others", () => {
  for (const [range, inside, outside] of [
    ["192.0.2.0/24", ["192.0.2.0", "192.0.2.255", "::ffff:192.0.2.7"], ["192.0.3.0", "::1"]],
    ["198.51.100.8/29", ["198.51.100.15"], ["198.51.100.7", "198.51.100.16"]],
    ["203.0.113.9/32", ["203.0.113.9"], ["203.0.113.8"]],
    ["2001:db8::/32", ["2001:db8::1", "2001:DB8:ffff::"], ["2001:db9::1", "192.0.2.1"]],
    ["2001:db8:0:1::/64", ["2001:db8:0:1:a:b:c:d"], ["2001:db8:0:2::"]],
  ] as const) {
    expect(addressRange.safeParse(range).success).toBe(true);
    for (const one of inside)
      expect([range, one, isWithin(one, [range])]).toEqual([range, one, true]);
    for (const one of outside)
      expect([range, one, isWithin(one, [range])]).toEqual([range, one, false]);
  }
  // Whatever isn't an address is in none, however it is written.
  for (const odd of [undefined, "", "x", "192.0.2", "192.0.2.256", "192.0.2.1.1", "192.0.2.1 "])
    expect(isWithin(odd, ["192.0.2.0/24", "0.0.0.1/1"])).toBe(false);
  for (const odd of ["1::2::3", "1:2:3", ":", "::g", "12345::", "::1%eth0", "0300.0.2.1"])
    expect(isWithin(odd, ["::1/1", "192.0.2.0/24"])).toBe(false);
  // All that there are is no limit, so nobody chooses it by mistake.
  for (const range of ["0.0.0.0/0", "::/0", "192.0.2.0", "192.0.2.0/33", "::1/129", "x/8", ""])
    expect([range, addressRange.safeParse(range).success]).toEqual([range, false]);
});

test("each key is another one, and only a key looks like one", () => {
  const many = new Set(Array.from({ length: 100 }, newAgentKey));
  expect(many.size).toBe(100);
  for (const key of many) expect(looksLikeKey(key)).toBe(true);
  for (const wrong of [
    "",
    "hub_",
    `hub_${"a".repeat(42)}`,
    `hub_${"a".repeat(44)}`,
    `x${newAgentKey()}`,
  ])
    expect(looksLikeKey(wrong)).toBe(false);
});

describe.each(parts)("keys, over %s", (_, make) => {
  let from: Original;
  let server: Cloud;
  beforeEach(async () => {
    vi.useFakeTimers({ now: Date.UTC(2027, 0, 5, 9), toFake: ["Date"] });
    from = await original();
    from.issue("Door");
    server = await cloud(make);
    await server.copies(from);
  });
  afterEach(() => {
    vi.useRealTimers();
    from.close();
    expect(server.failures).toEqual([]);
  });
  const sent = (more: object = {}) => keyWith(Date.now(), { projects: [from.id], ...more });
  const makes = (key: { sent: object }) => server.signed("POST", "/v1/keys", key.sent);
  const lists = async () => (await server.signed("GET", "/v1/keys")).keys;
  const ends = (id: string) => server.signed("POST", "/v1/keys/end", { id });

  test("a computer makes one, every computer sees it, and none of them the key itself", async () => {
    const laptop = newComputerKey();
    expect(await server.joins(laptop, "Laptop")).toMatchObject({ waiting: true });
    good(await server.signed("POST", "/v1/computers/approve", { key: laptop.key, name: "Laptop" }));
    expect(await server.signed("GET", "/v1/projects")).toMatchObject({ projects: [from.id] });
    const key = sent({ name: "Builder" });
    const made = good(await makes(key));
    // Its answer can get lost on the way, so the same one again is that one.
    expect(await makes(key)).toMatchObject({ ok: true, id: made.id });
    const { keys } = await server.signed("GET", "/v1/keys", undefined, laptop);
    expect(keys).toEqual([
      {
        ...{ id: made.id, name: "Builder", level: "work", projects: [from.id] },
        ...{ made: Date.now(), ends: key.sent.ends, by: server.desk.key },
      },
    ]);
    const all = server.storage("access").run("SELECT * FROM agent_key");
    for (const text of [JSON.stringify(keys), JSON.stringify(all)])
      expect(text).not.toContain(key.key.slice(4));
    expect(JSON.stringify(keys)).not.toContain(hashOf(key.key));
  });

  test("a key ends on its day, or when a computer ends it, and says no more than that", async () => {
    const agent = await server.agent({ projects: [from.id], ends: Date.now() + 90 * day });
    good(await agent("list"));
    vi.setSystemTime(Date.now() + 90 * day - 1);
    good(await agent("list"));
    vi.setSystemTime(Date.now() + 1);
    const refused = await server.speaks(agent.key, "tools/list");
    expect(refused).toMatchObject({ status: 401, reason: "unauthorized", why: keyWords.unknown });
    expect(refused.headers.get("www-authenticate")).toBe("Bearer");
    const other = await server.agent({ projects: [from.id] });
    good(await other.writes("claim", { id: "GS-1" }));
    expect(await ends(other.id)).toMatchObject({ ok: true });
    const nobody = await server.speaks(newAgentKey(), "ping");
    const ended = await server.speaks(other.key, "ping");
    expect({ ...ended, headers: 0 }).toEqual({ ...nobody, headers: 0 });
    // Once more is the same, with the time and the computer of the first.
    const [, first] = await lists();
    vi.setSystemTime(Date.now() + day);
    expect(await ends(other.id)).toMatchObject({ ok: true });
    expect((await lists())[1]).toEqual(first);
    expect(first).toMatchObject({ ended: expect.any(Number), endedBy: server.desk.key });
    expect(await ends(`key-${uuid()}`)).toMatchObject({ status: 409, why: keyWords.gone });
    // The same key can't come back.
    const again = { ...other.sent, ends: Date.now() + day };
    expect(await makes({ sent: again })).toMatchObject({ status: 409, why: keyWords.over });
  });

  test("a new key replaces another in one step, or nothing happens at all", async () => {
    const old = await server.agent({ name: "Builder", projects: [from.id] });
    const other = await server.agent({ name: "Checker", projects: [from.id] });
    const next = sent({ name: "Builder", replaces: old.id });
    // What is refused for another reason ends nothing.
    for (const more of [
      { projects: ["nowhere"] },
      { ends: Date.now() + 400 * day },
      { name: "Checker" },
    ])
      expect(await makes({ sent: { ...next.sent, ...more } })).toMatchObject({ status: 409 });
    good(await old("list"));
    const { id } = good(await makes(next));
    expect((await server.speaks(old.key, "ping")).status).toBe(401);
    good(await other("list"));
    expect((await server.speaks(next.key, "ping")).status).toBe(200);
    // Its answer can get lost here too. It doesn't end anything then.
    expect(await makes(next)).toMatchObject({ ok: true, id });
    expect((await server.speaks(next.key, "ping")).status).toBe(200);
    for (const replaces of [old.id, `key-${uuid()}`])
      expect(await makes(sent({ replaces }))).toMatchObject({ status: 409, why: keyWords.gone });
  });

  test("two agents in force never have one name, and a new key takes over an old one's", async () => {
    const first = await server.agent({ name: "Builder", projects: [from.id] });
    for (const name of ["Builder", "builder", "BUILDER ", "Ｂuilder"])
      expect(await makes(sent({ name }))).toMatchObject({ status: 409, why: keyWords.named });
    good(await first.writes("claim", { id: "GS-1" }));
    good(await first.writes("review", { ...handedIn, id: "GS-1" }));
    await ends(first.id);
    // It's the same agent under its new key, so it doesn't check what the first one did.
    const second = await server.agent({
      ...{ name: "Builder", level: "coordinate", projects: [from.id] },
    });
    const { levelSays, worker } = await second("inspect", { id: "GS-1" });
    expect([worker, levelSays]).toEqual([
      "Builder",
      expect.stringContaining("You did or filed this yourself"),
    ]);
  });

  test("no agent has a name that stands for the owner or for Hub (B106)", async () => {
    for (const name of ["Owner", "owner ", "The Owner", "Ｈub", "Hub", "You", "me"])
      expect([name, await makes(sent({ name }))]).toMatchObject([
        name,
        { status: 409, reason: "named", why: keyWords.named },
      ]);
    for (const name of ["Hubert", "Ownership", "Youri"]) good(await makes(sent({ name })));
  });

  test.each(["the computer asks again", "half an hour goes by"])(
    "a project that is deleted from the server is in no key any more, also when it comes back: %s (B106)",
    async (again) => {
      const other = await original();
      other.issue("Pane");
      await server.copies(other);
      const [both, one] = [
        await server.agent({ name: "Both", projects: [from.id, other.id] }),
        await server.agent({ name: "One", projects: [from.id] }),
      ];
      good(await one("list"));
      const { at } = await server.reads(from.id);
      const path = `/v1/projects/${from.id}`;
      const deletes = () => server.signed("DELETE", path);
      good(await server.signed("POST", `${path}/moves`, { type: "away", at: onTop(at, []) }));
      // It stops right after the project was emptied, and the computer asks once more.
      server.goes.pictures = () => {
        throw Error("The host went away");
      };
      expect(await deletes()).toMatchObject({ status: 500, reason: "internal" });
      server.goes.pictures = undefined;
      server.failures.length = 0;
      expect((await server.signed("GET", "/v1/projects")).projects).toContain(from.id);
      if (again === "the computer asks again") {
        good(await deletes());
        good(await deletes());
      } else {
        vi.setSystemTime(Date.now() + 31 * 60_000);
        const { projects, left } = await server.signed("POST", "/v1/news", {});
        expect([projects.length, left.length]).toEqual([1, 1]);
      }
      expect((await server.signed("GET", "/v1/projects")).projects).toEqual([other.id]);
      const all = await lists();
      expect(all.find(({ id }: { id: string }) => id === both.id)).toMatchObject({
        projects: [other.id],
      });
      expect(all.find(({ id }: { id: string }) => id === one.id)).toMatchObject({
        ...{ projects: [from.id], ended: Date.now(), endedBy: server.me.key },
      });
      await server.copies(from);
      expect(await server.speaks(one.key, "ping")).toMatchObject({ status: 401 });
      expect(await both("list", { projectId: from.id })).toMatchObject({ ok: false });
      good(await both("list", { projectId: other.id }));
      other.close();
    },
  );

  test("what isn't a key for something on the server is refused", async () => {
    const good = sent().sent;
    for (const wrong of [
      ...[{ name: "" }, { name: "x".repeat(51) }, { name: "a\u202eb" }, { name: "a\nb" }],
      ...[{ level: "full" }, { level: "owner" }, { projects: [] }, { hash: "x" }, { extra: 1 }],
      ...[{ projects: [from.id, from.id] }, { ends: "never" }, { addresses: [] }],
      ...[{ addresses: ["0.0.0.0/0"] }, { projects: Array.from({ length: 51 }, uuid) }],
    ])
      expect([wrong, await makes({ sent: { ...good, ...wrong } })]).toMatchObject([
        wrong,
        { status: 400, why: serveWords.key },
      ]);
    for (const ends of [Date.now(), Date.now() - 1, Date.now() + 367 * day])
      expect(await makes(sent({ ends }))).toMatchObject({ status: 409, why: keyWords.ends });
    // One that nobody copied, and one of which only a part is here.
    const half = uuid();
    for (const project of [uuid(), half])
      expect(await makes(sent({ projects: [from.id, project] }))).toMatchObject({
        ...{ status: 409, why: keyWords.projects },
      });
    expect(await lists()).toEqual([]);
  });

  test("so many are in force, and so many are made in a day", async () => {
    for (let i = 0; i < mostMade; i++) good(await makes(sent()));
    const over = sent();
    expect(await makes(over)).toMatchObject({ status: 409, why: keyWords.often });
    // Ending them doesn't help, or one could hide among hundreds.
    for (const { id } of await lists()) await ends(id);
    expect(await makes(over)).toMatchObject({ status: 409, why: keyWords.often });
    for (let n = 0; n < mostKeys; n++) {
      if (n % mostMade === 0) vi.setSystemTime(Date.now() + day);
      good(await makes(sent({ ends: Date.now() + 90 * day })));
    }
    vi.setSystemTime(Date.now() + day);
    expect(await makes(over)).toMatchObject({ status: 409, why: keyWords.many });
    // All in force are listed, and what is over beside them.
    expect((await lists()).length).toBe(mostKeys + mostMade);
  });

  test("a key for some addresses is refused from any other, and that costs it nothing", async () => {
    const agent = await server.agent({
      ...{ projects: [from.id], addresses: ["192.0.2.0/24", "2001:db8::/32"] },
    });
    const ping = (from?: string) => server.speaks(agent.key, "ping", {}, from);
    for (const from of ["198.51.100.1", "::1", "nonsense", undefined])
      for (let i = 0; i < 50; i++)
        expect(await ping(from)).toMatchObject({ status: 403, why: keyWords.address });
    expect((await lists())[0]).not.toHaveProperty("last");
    for (const from of ["192.0.2.9", "2001:db8::9"])
      expect(await ping(from)).toMatchObject({ status: 200 });
    expect((await lists())[0]).toMatchObject({ addresses: agent.sent.addresses, last: Date.now() });
  });

  /** A key gets projects and loses some, as a computer asks for it. */
  const changes = (id: string, add: string[], remove: string[] = [], by = server.desk) =>
    server.signed("POST", "/v1/keys/projects", { id, add, remove }, by);
  const history = async () => (await server.signed("GET", keysPath)).changes;

  test("a key gets a project or loses one, and its next call goes by that (PH-181)", async () => {
    const second = await original();
    try {
      await server.copies(second);
      const agent = await server.agent({ name: "Builder", level: "read", projects: [from.id] });
      const [before] = await lists();
      const opens = async () =>
        good(await agent("projects")).projects.map(({ id }: { id: string }) => id);
      const at = (projectId: string) => agent("inspect", { id: "GS-1", projectId });
      expect(await at(second.id)).toMatchObject({ ok: false, reason: "unavailable" });
      vi.setSystemTime(Date.now() + 60_000);
      const added = { at: Date.now(), by: server.desk.key };
      expect(await changes(agent.id, [second.id])).toEqual({
        ...{ status: 200, ok: true, projects: [from.id, second.id] },
        changes: [{ id: agent.id, project: second.id, added }],
      });
      expect(await opens()).toEqual([from.id, second.id]);
      second.issue("Roof");
      good(await server.sends(second));
      expect(good(await at(second.id)).title).toBe("Roof");
      // What it can do, for how long and who made it stay as they were.
      const { last: _last, ...now } = (await lists())[0];
      expect(now).toEqual({ ...before, projects: [from.id, second.id] });
      // The owner's computers hear at once in which projects it is.
      const { agents } = good(await server.signed("POST", "/v1/news", {}));
      expect(agents).toMatchObject([{ id: agent.id, projects: [from.id, second.id] }]);
      expect(await agent("claim", { id: "GS-1", projectId: second.id })).toMatchObject({
        ok: false,
      });
      // The other way round, both in one step.
      vi.setSystemTime(Date.now() + 60_000);
      good(await changes(agent.id, [], [from.id]));
      expect(await opens()).toEqual([second.id]);
      expect(await at(from.id)).toEqual(await at("nowhere"));
      expect(await at(from.id)).toMatchObject({ ok: false, why: keyWords.elsewhere });
      expect((await server.agent({ projects: [from.id] })).id).not.toBe(agent.id);
      good(await changes(agent.id, [from.id], [second.id]));
      expect(await opens()).toEqual([from.id]);
      // The host starts it anew, and it is as it was left.
      server.restart();
      expect(await opens()).toEqual([from.id]);
    } finally {
      second.close();
    }
  });

  test("a change that can't be made changes nothing about the key (PH-181)", async () => {
    const { id } = await server.agent({ projects: [from.id] });
    const other = await server.agent({ projects: [from.id], ends: Date.now() + day });
    const many = Array.from({ length: mostProjects }, (_, n) => `p-${n}`);
    for (const one of many) isThere({ desk: server.about() }, one);
    const before = await lists();
    for (const [add, remove, why] of [
      [[], [from.id], keyWords.none],
      [["nowhere"], [], keyWords.projects],
      // All of it or nothing.
      [["p-0", "nowhere"], [from.id], keyWords.projects],
      [many, [], keyWords.full],
    ] as [string[], string[], string][])
      expect(await changes(id, add, remove)).toMatchObject({ status: 409, why });
    for (const value of [
      { id },
      { id, add: [], remove: [] },
      { id, add: ["p-0"], remove: ["p-0"] },
      { id, add: ["p-0", "p-0"], remove: [] },
      { id, add: ["p-0"], remove: [], level: "coordinate" },
      { id, add: ["p-0"], remove: [], ends: Date.now() + 300 * day },
      { id: "x", add: ["p-0"], remove: [] },
    ])
      expect(await server.signed("POST", "/v1/keys/projects", value)).toMatchObject({
        ...{ status: 400, why: serveWords.changing },
      });
    expect(await lists()).toEqual(before);
    expect(await history()).toEqual([]);
    // A key that is over stays as it was, whichever way it ended.
    vi.setSystemTime(Date.now() + day);
    good(await ends(id));
    for (const one of [id, other.id, `key-${uuid()}`])
      expect(await changes(one, ["p-0"])).toMatchObject({ status: 409, why: keyWords.gone });
    expect((await lists()).map(({ projects }: { projects: string[] }) => projects)).toEqual([
      ...[[from.id], [from.id]],
    ]);
  });

  test("no key changes what a key is for, whatever its level (PH-181)", async () => {
    isThere({ desk: server.about() }, "p-0");
    const agent = await server.agent({ level: "coordinate", projects: [from.id] });
    const value = { id: agent.id, add: ["p-0"], remove: [] };
    const sent = { method: "POST", body: JSON.stringify(value) };
    for (const headers of [new Headers(), { authorization: `Bearer ${agent.key}` }]) {
      const asks = new Request(`${server.address}/v1/keys/projects`, { ...sent, headers });
      expect((await server.ask(asks)).status).toBe(401);
    }
    const stranger = newComputerKey();
    expect(await changes(agent.id, ["p-0"], [], stranger)).toMatchObject({ status: 401 });
    // None of its tools names a key either.
    const { result } = await server.speaks(agent.key, "tools/list");
    expect(JSON.stringify(result.tools)).not.toContain("keys/projects");
    expect((await lists())[0].projects).toEqual([from.id]);
  });

  test("every change is kept with its computer, also one that was undone (PH-181)", async () => {
    const laptop = newComputerKey();
    await server.joins(laptop, "Laptop");
    good(await server.signed("POST", "/v1/computers/approve", { key: laptop.key, name: "Laptop" }));
    isThere({ desk: server.about() }, "p-0");
    const { id } = await server.agent({ projects: [from.id] });
    expect(await history()).toEqual([]);
    const added = { at: Date.now(), by: laptop.key };
    good(await changes(id, ["p-0"], [], laptop));
    vi.setSystemTime(Date.now() + 1_000);
    // The same once more, as after an answer that was lost, is no change.
    expect(await changes(id, ["p-0"], ["nowhere"])).toMatchObject({
      changes: [{ id, project: "p-0", added }],
    });
    const removed = { at: Date.now(), by: laptop.key };
    good(await changes(id, [], ["p-0"], laptop));
    expect(await history()).toEqual([{ id, project: "p-0", added, removed }]);
    // It outlasts the key and the computer.
    good(await ends(id));
    good(await server.signed("POST", "/v1/computers/remove", { key: laptop.key }));
    expect(await changes(id, ["p-0"], [], laptop)).toMatchObject({
      ...{ status: 401, why: computerWords.removed },
    });
    expect(server.keys().change({ id, add: ["p-0"], remove: [] }, laptop.key, 1)).toMatchObject({
      ok: false,
    });
    expect(await history()).toEqual([{ id, project: "p-0", added, removed }]);
    // A Hub from before this takes no answer with more in it than it knows, so it gets none.
    expect(Object.keys(await server.signed("GET", "/v1/keys"))).toEqual(["status", "ok", "keys"]);
  });

  test("so many changes are made in a day, so that none can hide (PH-181)", async () => {
    const many = Array.from({ length: mostProjects - 1 }, (_, n) => `p-${n}`);
    for (const one of many) isThere({ desk: server.about() }, one);
    const keys: string[] = [];
    while (keys.length * many.length <= mostChanged)
      keys.push((await server.agent({ projects: [from.id] })).id);
    const [last = "", ...others] = keys.reverse();
    for (const id of others) good(await changes(id, many));
    expect(await changes(last, many)).toMatchObject({ status: 409, why: keyWords.changes });
    // Removing them again doesn't help.
    expect(await changes(others[0] ?? "", [], many)).toMatchObject({ why: keyWords.changes });
    expect((await history()).length).toBe(others.length * many.length);
    vi.setSystemTime(Date.now() + day);
    good(await changes(last, many));
    expect((await history()).length).toBe(keys.length * many.length);
  });

  test("a project that is deleted leaves every key, and that is no change of theirs", async () => {
    isThere({ desk: server.about() }, "p-0");
    const { id } = await server.agent({ projects: [from.id] });
    good(await changes(id, ["p-0"]));
    const [had] = await history();
    server.keys().loses("p-0", server.desk.key, Date.now() + 1);
    expect((await lists())[0].projects).toEqual([from.id]);
    expect(await history()).toEqual([had]);
  });

  test("a removed computer makes and ends none, and what it made still shows", async () => {
    const laptop = newComputerKey();
    await server.joins(laptop, "Laptop");
    good(await server.signed("POST", "/v1/computers/approve", { key: laptop.key, name: "Laptop" }));
    good(await server.signed("POST", "/v1/keys", sent().sent, laptop));
    good(await server.signed("POST", "/v1/computers/remove", { key: laptop.key }));
    const [key] = await lists();
    expect(key).toMatchObject({ by: laptop.key });
    for (const [method, path, value] of [
      ["GET", "/v1/keys"],
      ["GET", "/v1/projects"],
      ["POST", "/v1/keys", sent().sent],
      ["POST", "/v1/keys/end", { id: key.id }],
    ] as [string, string, object?][])
      expect(await server.signed(method, path, value, laptop)).toMatchObject({
        ...{ status: 401, why: computerWords.removed },
      });
    // Nor when it is removed between the two.
    expect(server.keys().make(sent().sent, laptop.key, Date.now())).toMatchObject({ ok: false });
    expect(server.keys().end(key.id, laptop.key, Date.now())).toMatchObject({ ok: false });
    expect(await lists()).toEqual([key]);
  });

  test("a key for one project finds nothing of another, whatever way it asks", async () => {
    const theirs = await original();
    try {
      const secret = theirs.issue("Secret cellar");
      await server.copies(theirs);
      const agent = await server.agent({ level: "coordinate", projects: [from.id] });
      const owner = await server.agent({ level: "coordinate", projects: [theirs.id] });
      const said = good(
        await owner.writes("discuss", {
          action: {
            ...{ type: "start", kind: "update", subject: "Damp", body: "The cellar is damp." },
            ...{ to: null, audience: "project" },
          },
        }),
      );
      const talk = said.discussion;
      expect(talk).toBeTruthy();
      const made = uuid();
      const plain = (text: string) => text.replaceAll(/"requestId":"[^"]*"/g, "");
      const both = async (name: string, args: (id: string) => object) => {
        const [real, not] = [
          JSON.stringify(await agent(name, args(name === "project" ? theirs.id : secret) as never)),
          JSON.stringify(await agent(name, args(made) as never)),
        ];
        // The same words as for something that isn't anywhere.
        expect([name, plain(real)]).toEqual([name, plain(not)]);
        expect(JSON.parse(real).ok).toBe(false);
        for (const word of ["cellar", "Secret"]) expect(real).not.toContain(word);
      };
      const write = { requestId: made, expectedRevision: 2 };
      await both("inspect", (id) => ({ id }));
      await both("claim", (id) => ({ ...write, id }));
      await both("progress", (id) => ({ ...write, id, note: "x" }));
      await both("acknowledge", (id) => ({ requestId: made, id, event: 2 }));
      await both("desktop", (id) => ({
        method: "work",
        input: { ...write, projectId: from.id, action: { type: "comment", id, note: "x" } },
      }));
      for (const [name, args] of [
        ["list", {}],
        ["next", {}],
        ["queue", {}],
        ["feed", {}],
        ["search", { words: "cellar" }],
        ["requests", {}],
        ["discussions", {}],
        ["discussions", { text: "damp" }],
        ["project", {}],
        ["projects", {}],
      ] as const) {
        // Its own project, and with the other's ID nothing.
        const own = JSON.stringify(good(await agent(name, args)));
        for (const word of ["cellar is", "Secret", theirs.id]) expect(own).not.toContain(word);
        if (name === "projects") continue;
        const [real, not] = [
          await agent(name, { ...args, projectId: theirs.id }),
          await agent(name, { ...args, projectId: made }),
        ];
        expect(plain(JSON.stringify(real))).toBe(plain(JSON.stringify(not)));
        expect(real).toMatchObject({ ok: false, why: keyWords.elsewhere });
      }
      // By the ID of a discussion, of one message, and as a cursor.
      for (const id of [talk, `hub:discussion/${talk}/${talk}`]) {
        const real = JSON.stringify(await agent("discussions", { id }));
        const not = JSON.stringify(await agent("discussions", { id: id.replaceAll(talk, made) }));
        expect(plain(real)).toBe(plain(not));
      }
      const after = await agent("discussions", { after: talk });
      const none = await agent("discussions", { after: made });
      expect(plain(JSON.stringify(after))).toBe(plain(JSON.stringify(none)));
      const reply = { discussion: talk, action: { type: "reply", body: "Hello" } };
      const wrote = await agent("discuss", { ...write, ...reply });
      const not = await agent("discuss", { ...write, ...reply, discussion: made });
      expect(plain(JSON.stringify(wrote))).toBe(plain(JSON.stringify(not)));
      expect(good(await owner("discussions", { id: talk })).entries?.length ?? 1).toBe(1);
      // Nor through the inner way.
      const inner = await server.signed("GET", `/v1/projects/${theirs.id}`);
      expect(inner.ok).toBe(true);
    } finally {
      theirs.close();
    }
  });

  test("one key for several projects says which, or names something that only one has", async () => {
    const second = await original();
    try {
      second.issue("Roof");
      const { key } = second.store.get(second.id) ?? {};
      expect(key).toBe("GS");
      await server.copies(second);
      const both = await server.agent({ projects: [from.id, second.id] });
      expect(good(await both("projects")).projects.map(({ id }: { id: string }) => id)).toEqual([
        ...[from.id, second.id],
      ]);
      expect((await both("queue")).why).toContain("projectId");
      for (const id of [from.id, second.id]) good(await both("queue", { projectId: id }));
      for (const id of [from.id, second.id])
        expect(good(await both("inspect", { id: "GS-1", projectId: id })).title).toBe(
          id === from.id ? "Door" : "Roof",
        );
      const list = await server.speaks(both.key, "tools/list");
      const queue = list.result.tools.find(({ name }: { name: string }) => name === "queue");
      expect(Object.keys(queue.inputSchema.properties)).toContain("projectId");
      // It says once who it is, and each project knows it.
      good(await both("me", { model: "Some model" }));
      for (const projectId of [from.id, second.id])
        expect(await both("me", { projectId })).toMatchObject({ you: { model: "Some model" } });
    } finally {
      second.close();
    }
  });
});
const handedIn = {
  ...{ note: "It hangs.", evidence: "Commit abc1234", verification: "Shut it twice." },
  ...{ remaining: "Nothing.", candidate: "abc1234", release: true },
  ...{ test: "Shut the door.", expected: "It shuts." },
};
