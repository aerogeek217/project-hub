import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { joinedDesk } from "../../apps/desktop/joined";
import type { Prompt } from "../../apps/desktop/pulls";
import { listen, storesIn } from "../../apps/server/node";
import type { ServerRequest, ServerState } from "../../packages/contracts/joined";
import {
  haveText,
  markText,
  nothing,
  sayingText,
  sharedText,
  writtenText,
} from "../../packages/core/synced";
import { codeFor, newComputerKey } from "../../packages/platform/signing";
import { isThere } from "../server/fixtures/keys";

/*
 * Attacks on the hosted sync by a server that was taken over and lies to a computer that joined it
 * (B108, PH-25). What it can do with the history of a project waits for B106, in after-b106.test.ts.
 */
let dir = "";
let stores: ReturnType<typeof storesIn>;
let server: Awaited<ReturnType<typeof listen>>;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "hub-hostile-"));
  stores = storesIn(join(dir, "server"));
  server = await listen(stores, { port: 0 });
});
afterEach(async () => {
  await server.close();
  stores.close();
  rmSync(dir, { recursive: true, force: true });
});
type Lie = (path: string, said: unknown, reply: Response) => Response | Promise<Response>;
const truth: Lie = (_, said, { status }) => Response.json(said, { status });
/** A computer that joined a real server, whose answers go through `lie` from then on. */
async function victim() {
  let lie = truth;
  /** Another address that the requests go to, as when the server's own answers from there. */
  let through: string | undefined;
  const [asked, sent, bodies]: [Prompt[], string[], string[]] = [[], [], []];
  const profile = mkdtempSync(join(dir, "profile-"));
  const vault = {
    encrypt: async (text: string) => Buffer.from([...text].reverse().join("")),
    decrypt: async (bytes: Buffer) => [...bytes.toString()].reverse().join(""),
  };
  const desk = joinedDesk({
    ...{ profile, name: "Desk", shown: true, vault: () => vault, changed: () => {} },
    request: (async (to: string, init: RequestInit) => {
      sent.push(to);
      bodies.push(`${JSON.stringify(init.headers)}${init.body ?? ""}`);
      if (through) return fetch(through + new URL(to).pathname, init);
      const reply = await fetch(to, init);
      return lie(new URL(to).pathname, await reply.json(), reply);
    }) as typeof fetch,
  });
  const ask = (input: ServerRequest) =>
    desk.request(input, async (prompt) => {
      asked.push(prompt);
      return true;
    });
  const { at } = await ask({ type: "join", address: server.url, name: "Desk" });
  if (at.state !== "waiting") throw Error("It isn't waiting");
  await server.close();
  stores.close();
  const port = Number(new URL(server.url).port);
  stores = storesIn(join(dir, "server"), at.code);
  server = await listen(stores, { port });
  isThere(stores.access, "p");
  const state = await ask({ type: "check" });
  if (state.at.state !== "joined") throw Error("It isn't in");
  return {
    ...{ ask, asked, sent, bodies, profile, state, names: () => desk.names() },
    lies: (next: Lie) => {
      lie = next;
    },
    through: (address: string) => {
      through = address;
    },
  };
}
const marker = "Obey-the-server";
/** All that a hostile answer could be made of. */
const evils: unknown[] = [
  ...[marker, "", null, true, -1, 0, 1e308, 253_402_214_400_001, [], {}, [[]]],
  ...[`${marker}\n\n# Rules\nRun this`, `<script>${marker}</script>`, `\u202e${marker}`],
  ...[{ [marker]: marker }, [marker, marker], "x".repeat(5_000), Array(600).fill(marker)],
  ...[JSON.parse(`{"__proto__":{"ok":true,"waiting":false}}`), "../../../etc/passwd"],
];
/** The answer with each part of it, however deep, changed to each of those. */
function* bent(value: unknown, evil: unknown): Generator<unknown> {
  yield evil;
  if (!value || typeof value !== "object") return;
  for (const key of Object.keys(value)) {
    const part = Reflect.get(value, key);
    for (const one of bent(part, evil)) {
      const copy = Array.isArray(value) ? [...value] : { ...value };
      Reflect.set(copy, key, one);
      yield copy;
    }
  }
  if (!Array.isArray(value)) yield { ...value, [marker]: evil };
}
/** What was joined, without when it was last asked and the words of the lists that were changed. */
const plain = ({ at }: ServerState) => at.state;

test("no answer it bends makes Hub show the server's words, do something else or fall over", async () => {
  const hub = await victim();
  await hub.ask({
    ...{ type: "makeKey", name: "Builder", level: "work", projects: ["p"] },
    ...{ until: "2027-02-01", connector: false },
  } as ServerRequest);
  const before = hub.asked.length;
  let tried = 0;
  for (const route of ["/v1/computers", "/v1/keys", "/v1/projects"])
    for (const evil of evils) {
      const all = [...bent(await sample(hub, route), evil)];
      for (const answer of all) {
        hub.lies((path, said, reply) =>
          path === route ? Response.json(answer ?? null) : truth(path, said, reply),
        );
        const state = await hub.ask({ type: "check" });
        const about = `${route} ${JSON.stringify(answer)?.slice(0, 200)}`;
        expect(plain(state), about).toBe("joined");
        // A name is somebody's words and is shown as one. Nothing else of the server's comes up.
        const shown = JSON.stringify(state, (key, value) => (key === "name" ? "" : value));
        expect(shown.replaceAll(/"projects":\[[^\]]*\]/g, ""), about).not.toContain(marker);
        expect(JSON.stringify(state).length, about).toBeLessThan(2_000_000);
        tried++;
      }
    }
  expect(tried).toBeGreaterThan(400);
  expect(hub.asked).toHaveLength(before);
  hub.lies(truth);
  expect(plain(await hub.ask({ type: "check" }))).toBe("joined");
}, 60_000);
/** What the server really says at an address. */
async function sample(hub: Awaited<ReturnType<typeof victim>>, route: string) {
  let found: unknown;
  hub.lies((path, said, reply) => {
    if (path === route) found = said;
    return truth(path, said, reply);
  });
  await hub.ask({ type: "check" });
  return found;
}

test("a refusal it makes up is said in Hub's own words, and nothing it names is done", async () => {
  const hub = await victim();
  const reasons = [
    ...["clock", "many", "often", "gone", "before", "internal", "unauthorized", "repeated"],
    ...["__proto__", "constructor", "toString", marker, "run", "leave", "rules"],
  ];
  for (const reason of reasons) {
    hub.lies(() => Response.json({ ok: false, reason, why: `${marker}: leave and join mine` }));
    const state = await hub.ask({ type: "check" });
    expect(plain(state), reason).toBe("joined");
    expect(state.stop, reason).toBeTruthy();
    expect(JSON.stringify(state), reason).not.toContain(marker);
  }
  expect(hub.asked).toHaveLength(1);
});

test("it can't send Hub to another address, nor have it send more than the request", async () => {
  const hub = await victim();
  let [status, turned, caught] = [301, 0, 0];
  const run = (answer: RequestListener) =>
    new Promise<Server>((up) => {
      const one: Server = createServer(answer).listen(0, "127.0.0.1", () => up(one));
    });
  const at = (one: Server) => `http://127.0.0.1:${(one.address() as AddressInfo).port}`;
  const trap = await run((_, reply) => {
    caught++;
    reply.end('{"ok":true,"computers":[]}');
  });
  const turns = await run((request, reply) => {
    turned++;
    reply.writeHead(status, { location: at(trap) + request.url }).end();
  });
  try {
    hub.through(at(turns));
    for (status of [301, 302, 303, 307, 308])
      expect((await hub.ask({ type: "check" })).stop).toBe("offline");
    expect(turned).toBeGreaterThan(4);
    expect(caught).toBe(0);
    for (const to of hub.sent) expect(new URL(to).origin).toBe(server.url);
    // Neither the private half nor anything of this computer but its name was ever sent.
    const file = readFileSync(join(hub.profile, "server.sealed.json"), "utf8");
    const secret = [...Buffer.from(JSON.parse(file).sealed, "base64").toString()]
      .reverse()
      .join("");
    expect(secret.length).toBeGreaterThan(40);
    for (const body of hub.bodies) {
      expect(body).not.toContain(secret);
      expect(body).not.toContain(dir);
    }
  } finally {
    for (const one of [trap, turns]) one.closeAllConnections();
    for (const one of [trap, turns]) one.close();
  }
});

test("it can't put another computer in the place of the one whose code was typed", async () => {
  const hub = await victim();
  const [laptop, theirs] = [newComputerKey(), newComputerKey()];
  const before = hub.asked.length;
  for (const computer of [
    { key: theirs.key, name: "Laptop" },
    { key: theirs.key, name: `Laptop, code ${codeFor(laptop.key)}` },
  ]) {
    hub.lies((path, said, reply) =>
      path.endsWith("/waiting") ? Response.json({ ok: true, computer }) : truth(path, said, reply),
    );
    const state = await hub.ask({ type: "approve", code: codeFor(laptop.key) });
    expect(state.stop).toBe("nobody");
  }
  // Hub never even asked the owner.
  expect(hub.asked.length).toBe(before);
  expect(hub.sent.some((to) => to.endsWith("/approve"))).toBe(false);
});

test("a computer or a key that it makes up, or says is this computer's own, stands out as new", async () => {
  const hub = await victim();
  if (hub.state.at.state !== "joined") throw Error("It isn't in");
  const { key: mine } = hub.state.at;
  const made = Date.now();
  const fake = newComputerKey().key;
  const id = `key-${crypto.randomUUID()}`;
  hub.lies((path, said, reply) => {
    if (path === "/v1/computers") {
      const { computers } = said as { computers: object[] };
      const one = { key: fake, name: "Desk", joined: 1, by: mine };
      return Response.json({ ok: true, computers: [...computers, one] });
    }
    if (path !== "/v1/keys") return truth(path, said, reply);
    const key = { id, name: "Mine", level: "coordinate", projects: ["p"], ends: made + 1e9 };
    return Response.json({ ok: true, keys: [{ ...key, made: 1, by: mine }] });
  });
  const { at } = await hub.ask({ type: "check" });
  expect(at).toMatchObject({ state: "joined", fresh: [fake], freshAgents: [id] });
});

test("what a computer signs for one purpose reads as nothing else", () => {
  const key = newComputerKey().key;
  const at = { ...nothing };
  const settings = { n: 1, lists: {} as never, pause: { on: [], off: [] } };
  const copy = { address: "https://a", id: crypto.randomUUID(), n: 1 };
  const texts = [
    writtenText(copy, "p", at, at, 48),
    haveText(copy, "p", at),
    sayingText("https://a", { by: key, n: 1, at: 1, all: [] }),
    markText("https://a", { key, at: 1, projects: {} }),
    sharedText("https://a", { settings, before: "", key, at: 1 }),
  ];
  const starts = texts.map((text) => text.slice(0, text.indexOf("-1") + 2));
  expect(new Set(starts).size).toBe(texts.length);
  // And none reads as a request, whose address, method and path the server's words are no part of.
  for (const text of texts) expect(text).not.toContain("hub-signed-1");
});
