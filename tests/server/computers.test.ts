import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, test } from "vitest";
import { AccessStore } from "../../apps/server/access";
import { computerWords, mostComputers, mostRemoved } from "../../apps/server/computers";
import { listen, storesIn } from "../../apps/server/node";
import { type Host, serve, serveWords } from "../../apps/server/serve";
import { computerCode, computerKey, moment, signedHeads } from "../../packages/contracts/computers";
import { clockOff, codeOf, readCode } from "../../packages/core/computers";
import {
  type ComputerKey,
  codeFor,
  isSomeones,
  newComputerKey,
  signedHeaders,
} from "../../packages/platform/signing";
import { keyIn } from "./fixtures/keys";
import { parts } from "./fixtures/parts";

/** How computers join and leave, and what a request has to be signed with (B103, S07). */
const address = "https://hub.example";
const start = Date.UTC(2027, 0, 5, 9);
const minute = 60_000;
let now = start;

describe.each(parts)("computers, over %s", (_, make) => {
  let at: ReturnType<typeof make>;
  let access: AccessStore;
  let host: Host;
  /** The server with a setup code in its settings, or started again with the same store. */
  function run(setup?: string) {
    access = new AccessStore(at, setup);
    host = {
      ...{ access, keys: access.keys, computers: access.computers, desk: access.desk },
      news: (...said) => access.news(...said),
      project: () => {
        throw Error("No project is asked here");
      },
      pictures: () => {
        throw Error("No project is asked here");
      },
      failed: (error) => {
        throw error;
      },
    };
  }
  beforeEach(() => {
    now = start;
    at = make();
    run();
  });

  type Sent = { method: string; path: string; body?: string; headers: Record<string, string> };
  /** What a computer sends, signed. */
  const signed = (
    from: ComputerKey,
    method: string,
    path: string,
    value?: unknown,
    { time = now, address: to = address } = {},
  ): Sent => {
    const body = value === undefined ? undefined : JSON.stringify(value);
    const sending = { method, address: to, path };
    const headers = signedHeaders(from, sending, Buffer.from(body ?? ""), time);
    return { method, path, headers, ...(body === undefined ? {} : { body }) };
  };
  type Said = { status: number; computers?: unknown[]; [part: string]: unknown };
  async function send({ method, path, body, headers }: Sent) {
    const more = { method, headers, ...(body === undefined ? {} : { body }) };
    const reply = await serve(new Request(address + path, more), host, now);
    const said = (await reply.json()) as Record<string, unknown>;
    return { status: reply.status, ...said } as Said;
  }
  const asks = (from: ComputerKey, name = "Desk") =>
    send(signed(from, "POST", "/v1/computers", { name }));
  const lists = (from: ComputerKey) => send(signed(from, "GET", "/v1/computers"));
  const finds = (from: ComputerKey, code: string) =>
    send(signed(from, "GET", `/v1/computers/waiting?code=${code}`));
  const lets = (from: ComputerKey, key: string, name = "Laptop") =>
    send(signed(from, "POST", "/v1/computers/approve", { key, name }));
  const removes = (from: ComputerKey, key: string) =>
    send(signed(from, "POST", "/v1/computers/remove", { key }));
  /** The first computer, in with the setup code. */
  async function first() {
    const desk = newComputerKey();
    run(codeFor(desk.key));
    expect(await asks(desk)).toMatchObject({ status: 200, waiting: false });
    return desk;
  }
  const unknown = { status: 401, reason: "unauthorized", why: computerWords.unknown };

  test("the first one joins with the code in the settings, and nobody else does", async () => {
    const [desk, other] = [newComputerKey(), newComputerKey()];
    // Without a code in the settings nobody comes in, also not with an empty or a damaged one.
    for (const setup of [undefined, "", "   ", "no code", codeFor(desk.key).slice(0, 13)]) {
      run(setup);
      expect(await asks(desk)).toMatchObject({ status: 200, waiting: true });
      expect(await lists(desk)).toMatchObject(unknown);
    }
    // As somebody types it.
    run(` ${codeFor(desk.key).toLowerCase().replaceAll("-", " ")}\n`);
    expect(await asks(other)).toMatchObject({ waiting: true });
    expect(await asks(desk)).toEqual({ status: 200, ok: true, waiting: false });
    // Its answer can get lost, and it asks again.
    expect(await asks(desk)).toEqual({ status: 200, ok: true, waiting: false });
    const { computers } = await lists(desk);
    expect(computers).toEqual([{ key: desk.key, name: "Desk", joined: start }]);
    expect(await lists(other)).toMatchObject(unknown);
  });

  test("another one is let in by its code on a joined computer", async () => {
    const desk = await first();
    const laptop = newComputerKey();
    expect(await finds(desk, codeFor(laptop.key))).toEqual({ status: 200, ok: true });
    expect(await asks(laptop, "Laptop")).toMatchObject({ waiting: true });
    expect(await finds(desk, "0000-0000-0000")).toEqual({ status: 200, ok: true });
    const typed = codeFor(laptop.key).toLowerCase().replaceAll("-", "");
    expect(await finds(desk, typed)).toEqual({
      ...{ status: 200, ok: true },
      computer: { key: laptop.key, name: "Laptop" },
    });
    // Looking doesn't let it in, and it can't do that itself.
    expect(await lets(laptop, laptop.key)).toMatchObject(unknown);
    expect(await lists(laptop)).toMatchObject(unknown);
    now += minute;
    expect(await lets(desk, laptop.key)).toEqual({ status: 200, ok: true });
    expect(await lets(desk, laptop.key)).toEqual({ status: 200, ok: true });
    expect(await asks(laptop, "Laptop")).toMatchObject({ waiting: false });
    // Both show who came in, when, and who let it in.
    for (const one of [desk, laptop])
      expect((await lists(one)).computers).toEqual([
        { key: desk.key, name: "Desk", joined: start },
        { key: laptop.key, name: "Laptop", joined: start + minute, by: desk.key },
      ]);
    expect(await finds(desk, typed)).toEqual({ status: 200, ok: true });
  });

  test("one that asks is forgotten after two minutes, and a flood of them writes nothing", async () => {
    const desk = await first();
    const laptop = newComputerKey();
    await asks(laptop, "Laptop");
    now += 2 * minute + 1;
    expect(await finds(desk, codeFor(laptop.key))).toEqual({ status: 200, ok: true });
    const before = at.used.written;
    await asks(laptop, "Laptop");
    for (let n = 0; n < 600; n++) await asks(newComputerKey(), "Stranger");
    expect(at.used.written).toBe(before);
    // Nobody pushes it out, and it goes on waiting as it asks again every few seconds.
    expect(await finds(desk, codeFor(laptop.key))).toMatchObject({ computer: { name: "Laptop" } });
    expect(await asks(newComputerKey(), "Late")).toMatchObject({ status: 409, reason: "crowded" });
    now += minute;
    expect(await asks(laptop, "Laptop")).toMatchObject({ ok: true, waiting: true });
    // The others go by themselves, and then there's room again.
    now += minute + 1;
    expect(await finds(desk, codeFor(laptop.key))).toMatchObject({ computer: { name: "Laptop" } });
    expect(await asks(newComputerKey(), "Late")).toMatchObject({ ok: true, waiting: true });
  });

  test("a removed one gets and sends nothing more, and never comes back with its key", async () => {
    const desk = await first();
    const laptop = newComputerKey();
    await lets(desk, laptop.key);
    // Sent before it was removed, and still on its way.
    const late = signed(laptop, "GET", "/v1/computers");
    now += minute;
    expect(await removes(desk, laptop.key)).toEqual({ status: 200, ok: true });
    now += minute;
    expect(await removes(desk, laptop.key)).toEqual({ status: 200, ok: true });
    const removed = { status: 401, reason: "removed", why: computerWords.removed };
    expect(await send(late)).toMatchObject(removed);
    expect(await lists(laptop)).toMatchObject(removed);
    expect(await lets(laptop, newComputerKey().key)).toMatchObject(removed);
    expect(await removes(laptop, desk.key)).toMatchObject(removed);
    expect(await asks(laptop, "Laptop")).toMatchObject({ reason: "removed" });
    expect(await lets(desk, laptop.key)).toMatchObject({ status: 409, reason: "before" });
    // Not even with its code in the settings: a setup code works once.
    run(codeFor(laptop.key));
    expect(await asks(laptop, "Laptop")).toMatchObject(removed);
    // It could be removed after the server looked at who sent this, so the store looks too.
    const { computers } = host;
    const { reason, why } = removed;
    for (const done of [
      computers.approve(newComputerKey().key, "Tower", laptop.key, now),
      computers.remove(desk.key, laptop.key, now),
    ])
      expect(done).toEqual({ ok: false, reason, why });
    expect((await lists(desk)).computers).toContainEqual({
      ...{ key: laptop.key, name: "Laptop", joined: start, by: desk.key },
      ...{ removed: start + minute, removedBy: desk.key },
    });
    // With a new key it can.
    const again = newComputerKey();
    expect(await lets(desk, again.key)).toMatchObject({ status: 200 });
    expect(await lists(again)).toMatchObject({ status: 200 });
    expect(await removes(desk, newComputerKey().key)).toMatchObject({
      status: 409,
      reason: "gone",
    });
  });

  test("with all of them lost, a new code in the settings lets one in, which removes the others", async () => {
    const lost = await first();
    const fresh = newComputerKey();
    run(codeFor(fresh.key));
    expect(await asks(fresh, "New desk")).toMatchObject({ waiting: false });
    // The lost one sees it too.
    expect((await lists(lost)).computers?.length).toBe(2);
    expect(await removes(fresh, lost.key)).toMatchObject({ status: 200 });
    expect(await lists(lost)).toMatchObject({ reason: "removed" });
    // It can leave by itself, and then nobody is left to let one in.
    expect(await removes(fresh, fresh.key)).toMatchObject({ status: 200 });
    expect(await lists(fresh)).toMatchObject({ reason: "removed" });
  });

  test("a message counts once, also after the server started anew", async () => {
    const desk = await first();
    const laptop = newComputerKey();
    const message = signed(desk, "POST", "/v1/computers/approve", {
      ...{ key: laptop.key, name: "Laptop" },
    });
    expect(await send(message)).toMatchObject({ status: 200 });
    const repeated = { status: 401, reason: "repeated", why: computerWords.repeated };
    expect(await send(message)).toMatchObject(repeated);
    run();
    expect(await send(message)).toMatchObject(repeated);
    // Up to the time from which on it is too old.
    now += clockOff;
    expect(await send(message)).toMatchObject(repeated);
    now += 1;
    expect(await send(message)).toMatchObject({ status: 401, reason: "clock", now });
    // One from a clock that is ahead is known for as long as its time is good.
    const ahead = signed(desk, "GET", "/v1/computers", undefined, { time: now + clockOff });
    expect(await send(ahead)).toMatchObject({ status: 200 });
    for (const later of [clockOff, clockOff - 1]) {
      now += later;
      await lists(desk);
      expect(await send(ahead)).toMatchObject(repeated);
    }
    now += 2;
    expect(await send(ahead)).toMatchObject({ reason: "clock" });
    // The server's own clock jumps ahead and back, and what was sent stays known.
    const once = signed(desk, "GET", "/v1/computers");
    expect(await send(once)).toMatchObject({ status: 200 });
    now += 11 * minute;
    await lists(desk);
    now -= 11 * minute;
    expect(await send(once)).toMatchObject(repeated);
    // It isn't kept for longer than about an hour.
    now += 80 * minute;
    await lists(desk);
    expect(at.run("SELECT COUNT(*) AS n FROM once")).toEqual([{ n: 1 }]);
  });

  test("a clock that is off is said, with the server's time, and only to a joined computer", async () => {
    const desk = await first();
    for (const time of [now - clockOff - 1, now + clockOff + 1]) {
      const off = signed(desk, "GET", "/v1/computers", undefined, { time });
      expect(await send(off)).toMatchObject({ status: 401, reason: "clock", now });
      const other = signed(newComputerKey(), "GET", "/v1/computers", undefined, { time });
      expect(await send(other)).toMatchObject(unknown);
    }
    const joining = signed(newComputerKey(), "POST", "/v1/computers", { name: "A" }, { time: 1 });
    expect(await send(joining)).toMatchObject({ reason: "clock", now });
  });

  test("whatever was changed on the way is refused, and nothing of it counts", async () => {
    const [desk, other, laptop] = [await first(), newComputerKey(), newComputerKey()];
    const value = { key: laptop.key, name: "Laptop" };
    const good = () => signed(desk, "POST", "/v1/computers/approve", value);
    const heads = (more: Record<string, string>) => {
      const sent = good();
      return { ...sent, headers: { ...sent.headers, ...more } };
    };
    const { headers } = good();
    const flipped = (text = "") => (text.startsWith("A") ? "B" : "A") + text.slice(1);
    const changed: [string, Sent][] = [
      ["another key", heads({ [signedHeads.key]: other.key })],
      [
        "signed by another",
        {
          ...good(),
          headers: {
            ...signed(other, "POST", "/v1/computers/approve", value).headers,
            [signedHeads.key]: desk.key,
          },
        },
      ],
      ["another time", heads({ [signedHeads.time]: String(now + 1) })],
      ["another number", heads({ [signedHeads.once]: "A".repeat(22) })],
      [
        "the signature of another message",
        heads({ [signedHeads.signature]: headers[signedHeads.signature] ?? "" }),
      ],
      [
        "a changed signature",
        heads({ [signedHeads.signature]: flipped(headers[signedHeads.signature]) }),
      ],
      ["another digest", heads({ [signedHeads.digest]: "A".repeat(43) })],
      ["another path", { ...good(), path: "/v1/computers/remove" }],
      ["something after the path", { ...good(), path: "/v1/computers/approve?x=1" }],
      [
        "for another server",
        signed(desk, "POST", "/v1/computers/approve", value, { address: "https://other.example" }),
      ],
      [
        "without HTTPS",
        signed(desk, "POST", "/v1/computers/approve", value, { address: "http://hub.example" }),
      ],
      ...Object.values(signedHeads).map((name): [string, Sent] => [
        `no ${name}`,
        heads({ [name]: "" }),
      ]),
      ["a time that is no number", heads({ [signedHeads.time]: "1e12" })],
      ["a key written in another way", heads({ [signedHeads.key]: `${desk.key}=` })],
      ["a key with another last letter", heads({ [signedHeads.key]: alias(desk.key) })],
    ];
    for (const [what, sent] of changed)
      expect({ what, ...(await send(sent)) }).toMatchObject({ what, ...unknown });
    // The body is checked after the signature, and before anything is done.
    const body = { ...good(), body: JSON.stringify({ ...value, name: "Other" }) };
    expect(await send(body)).toMatchObject({ status: 400, why: serveWords.changed });
    expect((await lists(desk)).computers?.length).toBe(1);
  });

  test("a project's addresses for computers need the same signature", async () => {
    const [desk, stranger] = [await first(), newComputerKey()];
    for (const [method, path, value] of [
      ["GET", "/v1/keys"],
      ["POST", "/v1/keys", {}],
      ["POST", "/v1/keys/end", {}],
      ["GET", "/v1/projects"],
      ["POST", "/v1/news", {}],
      ["GET", "/v1/settings"],
      ["PUT", "/v1/settings", {}],
      ["PUT", "/v1/rules", {}],
      ["GET", "/v1/says"],
      ["POST", "/v1/says", {}],
    ] as [string, string, object?][]) {
      expect(await send(signed(stranger, method, path, value))).toMatchObject(unknown);
      expect(await send({ ...signed(desk, method, path, value), headers: {} })).toMatchObject(
        unknown,
      );
    }
    for (const [method, what, value] of [
      ["GET", ""],
      ["GET", "/newer?after=0&said=0&format=49"],
      ["POST", "/changes", {}],
      ["PUT", "/copy?from=1&format=49", {}],
      ["PUT", "/copy?from=1&format=49&what=messages", {}],
      ["POST", "/copied", {}],
      ["POST", "/moves", {}],
      ["DELETE", ""],
      ["POST", "/pictures", {}],
      ["PUT", `/pictures?digest=${"a".repeat(64)}`, {}],
      ["GET", `/pictures?digest=${"a".repeat(64)}`],
    ] as [string, string, object?][]) {
      const path = `/v1/projects/p1${what}`;
      expect(await send(signed(stranger, method, path, value))).toMatchObject(unknown);
      expect(await send({ ...signed(desk, method, path, value), headers: {} })).toMatchObject(
        unknown,
      );
    }
    // A key of an agent opens none of this, and a computer's signature isn't one.
    const { key } = keyIn(access, desk.key, now, {
      ...{ level: "coordinate", projects: ["p1"] },
    });
    const bearer = { authorization: `Bearer ${key}` };
    for (const path of ["/v1/computers", "/v1/keys", "/v1/projects", "/v1/projects/p1"])
      expect(await send({ method: "GET", path, headers: bearer })).toMatchObject(unknown);
    const calls = signed(desk, "POST", "/v1/projects/p1/calls", {});
    expect(await send(calls)).toMatchObject({ status: 401, why: serveWords.noKey });
  });

  test("names and requests that Hub would never send are refused", async () => {
    const desk = await first();
    for (const name of ["", "  ", "x".repeat(61), "a\nb", "a\u202eb", "a\u200bb", 7, null]) {
      const sent = signed(newComputerKey(), "POST", "/v1/computers", { name });
      expect(await send(sent)).toMatchObject({ status: 400 });
      const lets = signed(desk, "POST", "/v1/computers/approve", {
        ...{ key: newComputerKey().key, name },
      });
      expect(await send(lets)).toMatchObject({ status: 400 });
    }
    expect(await lets(desk, "short")).toMatchObject({ status: 400 });
    expect(await lets(desk, alias(newComputerKey().key))).toMatchObject({ status: 400 });
    const large = signed(newComputerKey(), "POST", "/v1/computers", { name: "x".repeat(3000) });
    expect(await send(large)).toMatchObject({ status: 413 });
    for (const [method, path] of [
      ...[
        ["DELETE", ""],
        ["PUT", ""],
        ["GET", "/approve"],
        ["POST", "/waiting"],
        ["POST", "/x"],
      ],
    ])
      expect(await send(signed(desk, method ?? "", `/v1/computers${path}`))).toMatchObject({
        status: 404,
      });
  });

  test("a removed computer doesn't come back with its key written in another way", async () => {
    const desk = await first();
    const laptop = await first();
    await removes(desk, laptop.key);
    const other = { ...laptop, key: alias(laptop.key) };
    expect(codeFor(other.key)).toBe(codeFor(laptop.key));
    run(codeFor(laptop.key));
    expect(await asks(other)).toMatchObject(unknown);
    expect((await lists(desk)).computers?.length).toBe(2);
  });

  test("one that is removed before all of its message is there does nothing with it", async () => {
    const [desk, thief, other] = [await first(), newComputerKey(), newComputerKey()];
    await lets(desk, thief.key, "Thief");
    for (const [verb, path, value] of [
      ["POST", "/v1/computers/approve", { key: other.key, name: "Other" }],
      ["POST", "/v1/computers/remove", { key: desk.key }],
      ["GET", "/v1/computers", {}],
      ["GET", "/v1/computers/waiting?code=0000-0000-0000", {}],
    ] as const) {
      const { method, headers, body = "" } = signed(thief, verb, path, value);
      let rest = () => {};
      const slow = new ReadableStream({
        start(to) {
          rest = () => {
            to.enqueue(Buffer.from(body));
            to.close();
          };
        },
      });
      const sent = { method: "POST", headers, body: slow, duplex: "half" } as RequestInit;
      // A GET can have a body too, though it can't be made here in another way.
      const request = Object.defineProperty(new Request(address + path, sent), "method", {
        value: method,
      });
      const reply = serve(request, host, now);
      await new Promise((done) => setTimeout(done, 5));
      await removes(desk, thief.key);
      rest();
      const { status } = await reply;
      const said = await (await reply).json();
      expect({ path, status, ...said }).toMatchObject({ path, status: 401, reason: "removed" });
      expect(said.computers).toBeUndefined();
      // It's let in once more by the test alone, for the next round.
      at.run("UPDATE computer SET removed=NULL,removedBy=NULL WHERE key=?", thief.key);
    }
    const { computers = [] } = await lists(desk);
    expect((computers as { name: string }[]).map(({ name }) => name).sort()).toEqual([
      ...["Desk", "Thief"],
    ]);
    expect(await lists(desk)).toMatchObject({ status: 200 });
  });

  test("nothing of what a stranger sends is read", async () => {
    const desk = await first();
    let reads = 0;
    for (const from of [undefined, newComputerKey()]) {
      const endless = new ReadableStream(
        {
          pull(to) {
            reads++;
            to.enqueue(new Uint8Array(10));
          },
        },
        { highWaterMark: 0 },
      );
      const path = "/v1/computers/approve";
      const headers = from ? signed(from, "POST", path, {}).headers : {};
      const sent = { method: "POST", headers, body: endless, duplex: "half" } as RequestInit;
      const reply = await serve(new Request(address + path, sent), host, now);
      expect(reply.status).toBe(401);
    }
    expect(reads).toBe(0);
    expect((await lists(desk)).computers?.length).toBe(1);
  });

  test("a joined computer can't hide one behind hundreds that it lets in and removes", async () => {
    const [desk, hidden] = [await first(), newComputerKey()];
    await lets(desk, hidden.key, "Hidden");
    let inside = 1;
    for (let n = 0; n < 30; n++) {
      const one = newComputerKey();
      const done = await lets(desk, one.key, `No ${n}`);
      if (done.ok) inside++;
      else expect(done).toMatchObject({ status: 409, reason: "often", why: computerWords.often });
      if (done.ok) await removes(desk, one.key);
    }
    expect(inside).toBe(mostComputers);
    now += 24 * 60 * minute + 1;
    for (let days = 0; days < 8; days++) {
      for (let n = 0; n < mostComputers; n++) {
        const one = newComputerKey();
        expect(await lets(desk, one.key)).toMatchObject({ status: 200 });
        await removes(desk, one.key);
        now += 1;
      }
      now += 24 * 60 * minute + 1;
    }
    const { computers = [] } = await lists(desk);
    expect(computers).toHaveLength(mostRemoved + 2);
    expect(computers).toContainEqual(expect.objectContaining({ key: hidden.key }));
    // The ones that went are the oldest.
    const gone = (computers as { removed?: number }[]).filter(({ removed }) => removed);
    expect(Math.min(...gone.map(({ removed = 0 }) => removed))).toBeGreaterThan(start + minute);
  });

  test("two joined computers never have the same name", async () => {
    const desk = await first();
    const long = "x".repeat(60);
    for (const name of [
      "Laptop",
      "laptop",
      "Laptop (2)",
      "Ｌaptop",
      "Lap  top",
      "Lap\u00a0top",
      long,
      long,
      "🙂".repeat(30),
    ])
      expect(await lets(desk, newComputerKey().key, name)).toMatchObject({ status: 200 });
    expect(await lets(desk, newComputerKey().key, "🙂".repeat(30))).toMatchObject({ status: 200 });
    const names = ((await lists(desk)).computers as { name: string }[]).map(({ name }) => name);
    expect(names.sort()).toEqual(
      [
        ...[
          "Desk",
          "Laptop",
          "laptop (2)",
          "Laptop (2) (2)",
          "Ｌaptop (3)",
          "Lap top",
          "Lap top (2)",
          long,
        ],
        ...[`${"x".repeat(56)} (2)`, "🙂".repeat(30), `${"🙂".repeat(28)} (2)`],
      ].sort(),
    );
    // A name is free again once its computer is gone.
    const laptop = (await lists(desk)).computers as { name: string; key: string }[];
    await removes(desk, laptop.find(({ name }) => name === "Laptop")?.key ?? "");
    const next = newComputerKey();
    await lets(desk, next.key, "Laptop");
    expect((await lists(desk)).computers).toContainEqual(
      expect.objectContaining({ key: next.key, name: "Laptop" }),
    );
  });

  test("a key that nobody holds never joins, though anybody can sign with it", async () => {
    const one = Buffer.alloc(32);
    one[0] = 1;
    const signature = Buffer.concat([one, Buffer.alloc(32)]).toString("base64url");
    for (const sign of [0, 0x80]) {
      one[31] = sign;
      const key = one.toString("base64url");
      run(codeFor(key));
      const { headers, ...sent } = signed(newComputerKey(), "POST", "/v1/computers", { name: "A" });
      const forged = { [signedHeads.key]: key, [signedHeads.signature]: signature };
      expect(await send({ ...sent, headers: { ...headers, ...forged } })).toMatchObject(unknown);
    }
  });

  test("twenty at most, and a setup code still works then", async () => {
    const desk = await first();
    for (let n = 1; n < mostComputers; n++)
      expect(await lets(desk, newComputerKey().key, `No ${n}`)).toMatchObject({ status: 200 });
    const next = newComputerKey();
    expect(await lets(desk, next.key)).toMatchObject({ status: 409, reason: "many" });
    run(codeFor(next.key));
    expect(await asks(next)).toMatchObject({ waiting: false });
  });
});

test("every key that nobody holds is known, however it's written", () => {
  // A point of an order of 8 or less has one of five values for y, which are worked out here.
  const p = 2n ** 255n - 19n;
  const mod = (n: bigint) => ((n % p) + p) % p;
  const pow = (base: bigint, exponent: bigint) => {
    let [out, b] = [1n, mod(base)];
    for (let e = exponent; e; e >>= 1n) {
      if (e & 1n) out = mod(out * b);
      b = mod(b * b);
    }
    return out;
  };
  const over = (n: bigint) => pow(n, p - 2n);
  /** Both square roots, or none. */
  const roots = (n: bigint) => {
    const one = pow(n, (p + 3n) / 8n);
    const found = [one, mod(one * pow(2n, (p - 1n) / 4n))].find((r) => mod(r * r) === mod(n));
    return found === undefined ? [] : [found, p - found];
  };
  const d = mod(-121665n * over(121666n));
  // Twice a point of order 8 has y = 0, and so its own y solves d·y⁴ + 2y² = 1.
  const eighth = roots(1n + d).flatMap((root) => roots((root - 1n) * over(d)));
  expect(eighth).toHaveLength(2);
  for (const y of eighth) expect(mod(d * y ** 4n + 2n * y * y)).toBe(1n);
  const all = [0n, 1n, p - 1n, ...eighth].flatMap((y) => (y + p < 2n ** 255n ? [y, y + p] : [y]));
  expect(all).toHaveLength(7);
  for (const y of all)
    for (const sign of [0, 0x80]) {
      const bytes = Buffer.from(y.toString(16).padStart(64, "0"), "hex").reverse();
      bytes[31] = (bytes[31] ?? 0) | sign;
      expect([y, isSomeones(bytes.toString("base64url"))]).toEqual([y, false]);
    }
  for (let n = 0; n < 20; n++) expect(isSomeones(newComputerKey().key)).toBe(true);
});
/** The same key in base64url with another last letter, which most readers take for the same bytes. */
function alias(key: string) {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const other = key.slice(0, -1) + letters[letters.indexOf(key.slice(-1)) + 1];
  expect(Buffer.from(other, "base64url").equals(Buffer.from(key, "base64url"))).toBe(true);
  return other;
}
test("no moment is later than what can be shown as a date everywhere", () => {
  expect(moment.safeParse(Date.UTC(9999, 0)).success).toBe(true);
  for (const wrong of [0, -1, 1.5, 253_402_300_800_000, 8_640_000_000_000_000])
    expect(moment.safeParse(wrong).success).toBe(false);
});
test("a code has twelve characters that nobody confuses, and is read as people type it", () => {
  expect(codeOf(new Uint8Array(32))).toBe("0000-0000-0000");
  expect(codeOf(new Uint8Array(32).fill(255))).toBe("ZZZZ-ZZZZ-ZZZZ");
  expect(codeOf(Uint8Array.from([0x00, 0x44, 0x32, 0x14, 0xc7, 0x42, 0x54, 0xbf]))).toBe(
    "0123-4567-89AB",
  );
  for (let n = 0; n < 50; n++) {
    const { key, secret } = newComputerKey();
    expect(computerKey.safeParse(key).success).toBe(true);
    const code = codeFor(key);
    expect(computerCode.safeParse(code).success).toBe(true);
    expect(readCode(code)).toBe(code);
    expect(secret).not.toContain(key);
  }
  expect(readCode("ol23 4567-89ab")).toBe("0123-4567-89AB");
  expect(readCode(" i123456789ab ")).toBe("1123-4567-89AB");
  for (const text of ["", "0123-4567-89A", "0123-4567-89ABC", "0123-4567-89AU", "0123-4567-89A!"])
    expect(readCode(text)).toBeUndefined();
});

test("over a real connection, and with the address that is said and not the one a request says", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-computers-"));
  const desk = newComputerKey();
  const stores = storesIn(dir, codeFor(desk.key));
  const server = await listen(stores, { port: 0, address });
  try {
    const ask = async (to: string, headers: Record<string, string> = {}) => {
      const body = JSON.stringify({ name: "Desk" });
      const sending = { method: "POST", address: to, path: "/v1/computers" };
      const signed = signedHeaders(desk, sending, Buffer.from(body), Date.now());
      const all = { ...signed, ...headers };
      const reply = await fetch(`${server.url}/v1/computers`, {
        method: "POST",
        body,
        headers: all,
      });
      return reply.json();
    };
    expect(await ask(server.url)).toMatchObject({ ok: false, reason: "unauthorized" });
    expect(
      await ask("https://other.example", { "x-forwarded-host": "other.example" }),
    ).toMatchObject({ ok: false, reason: "unauthorized" });
    expect(await ask(address)).toEqual({ ok: true, waiting: false });
  } finally {
    await server.close();
    stores.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
