import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { type AddressInfo, connect, createServer, Server } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { linkDesk, linksToPage } from "../apps/desktop/links";
import {
  agentGuide,
  guideWithoutLinks,
  organization,
  ownerSees,
  rules,
  tools,
} from "../packages/core/guide";
import { askedFor, issueLink, linkPort } from "../packages/core/issueLink";
import { type LinkServer, listenForLinks } from "../packages/platform/links";
import { openCatalog } from "../packages/sqlite";

/*
 * Links from a chat (B128, W24): what may ask Hub to open an issue, against a real server on a free
 * port of this computer, and the owner's switch. tests/links.spec.ts has the page and a browser.
 */

const ends: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const end of ends.splice(0).reverse()) await end();
});
function temp() {
  const dir = mkdtempSync(join(tmpdir(), "hub links "));
  ends.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** What a browser sends for a link that another program opens. */
const browser = {
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Dest": "document",
};
type Asked = {
  method?: string;
  path?: string;
  /** Undefined leaves a header out. */
  headers?: Record<string, string | undefined>;
  more?: string[];
};
const raw = (port: number, { method = "GET", path = "/PH-48", headers, more = [] }: Asked = {}) =>
  [
    `${method} ${path} HTTP/1.1`,
    ...Object.entries({ Host: `localhost:${port}`, ...browser, ...headers })
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => `${name}: ${value}`),
    ...more,
    "",
    "",
  ].join("\r\n");
/** Sends bytes as they are, and gives back all that comes until the connection ends. */
function say(port: number, bytes: string, host = "127.0.0.1") {
  return new Promise<string>((resolve) => {
    let got = "";
    const socket = connect({ port, host }, () => socket.write(bytes));
    socket.setEncoding("utf8").on("data", (part) => {
      got += part;
    });
    socket.on("error", () => {}).on("close", () => resolve(got));
  });
}
const status = (reply: string) => Number(/^HTTP\/1\.1 (\d{3})/.exec(reply)?.[1] ?? 0);

/** A server whose clock is past the pause between two links at every look, unless it stands still. */
async function hub({ still = false, lasts }: { still?: boolean; lasts?: number } = {}) {
  const opened: string[] = [];
  const clock = { at: 0 };
  const server = await listenForLinks({
    port: 0,
    open: (key) => opened.push(key),
    now: () => {
      if (!still) clock.at += 1000;
      return clock.at;
    },
    ...(lasts ? { lasts } : {}),
  });
  ends.push(() => server.close());
  const ask = (asked?: Asked) => say(server.port, raw(server.port, asked));
  return { ...server, opened, clock, ask };
}
/** Another program that has a port. */
async function other(port = 0, host = "127.0.0.1") {
  const server = createServer().listen({ port, host });
  await new Promise((resolve, reject) => server.once("listening", resolve).once("error", reject));
  const close = () => new Promise((done) => server.close(done));
  ends.push(close);
  return { port: (server.address() as AddressInfo).port, close };
}

test("a link has one address, and agents write that one (W24)", () => {
  expect(linkPort).toBe(47800);
  expect(issueLink("PH-48")).toBe("http://localhost:47800/PH-48");
  expect(agentGuide).toContain("`[PH-48](http://localhost:47800/PH-48)`");
  // An agent that only reads the context folder writes to files, where a link has no place.
  expect([organization, tools, rules, ownerSees].join()).not.toContain("47800");
});

test("a request is one key and nothing else (W24)", () => {
  const headers = { host: [`localhost:${linkPort}`], ...lower(browser) };
  const at = (path: string | undefined, method = "GET") =>
    askedFor({ method, path, headers }, linkPort);
  expect(at("/PH-48")).toEqual({ key: "PH-48" });
  expect(at("/ph-48")).toEqual({ key: "PH-48" });
  expect(at("/ABCDEF-999999")).toEqual({ key: "ABCDEF-999999" });
  for (const path of [
    undefined,
    "",
    "/",
    "PH-48",
    "//PH-48",
    "/PH-48/",
    "/PH-48/approve",
    "/PH-48?x=1",
    "/PH-48?",
    "/PH-48#x",
    "/PH-48;x",
    "/ PH-48",
    "/PH-48 ",
    "/\u00a0PH-48",
    "/PH-48\n",
    "/PH%2D48",
    "/%50H-48",
    "/PH-48%20",
    "/PH%252D48",
    "/PH-0",
    "/PH-048",
    "/PH-1000000",
    "/P-1",
    "/ABCDEFG-1",
    "/PH-48,PH-49",
    "/../PH-48",
    "/PH‑48",
    "/favicon.ico",
    `/PH-${"1".repeat(60)}`,
    `http://localhost:${linkPort}/PH-48`,
    "*",
  ])
    expect(at(path), String(path)).toEqual({ refused: "nothing" });
  for (const method of ["POST", "HEAD", "PUT", "DELETE", "OPTIONS", "PATCH", "get", ""])
    expect(at("/PH-48", method), method).toEqual({ refused: "nothing" });
});
const lower = (headers: Record<string, string>) =>
  Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), [value]]));

test("every key gets the same page, which has nothing of the catalog in it (W24)", async () => {
  const { ask, opened } = await hub();
  const [one, two] = [await ask(), await ask({ path: "/ZZ-999999" })];
  const [head = "", body = ""] = one.split("\r\n\r\n");
  expect(status(one)).toBe(200);
  // Only the key, the length of the page and the time differ.
  const same = (reply: string, key: string) =>
    reply.replaceAll(key, "KEY").replace(/(Content-Length|Date): .*/g, "$1");
  expect(same(two, "ZZ-999999")).toBe(same(one, "PH-48"));
  expect(body).toContain("<p>Hub is opening PH-48. You can close this tab.</p>");
  expect(body).not.toMatch(/<script|<link|<img|<iframe|href|src=|http|url\(/i);
  expect(opened).toEqual(["PH-48", "ZZ-999999"]);

  const headers = Object.fromEntries(
    head
      .split("\r\n")
      .slice(1)
      .map((line) => [line.split(": ")[0]?.toLowerCase(), line.slice(line.indexOf(": ") + 2)]),
  );
  const style = /<style>(.*)<\/style>/.exec(body)?.[1] ?? "";
  const hash = createHash("sha256").update(style).digest("base64");
  expect(headers).toEqual({
    "content-security-policy": `default-src 'none'; style-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cross-origin-resource-policy": "same-origin",
    "content-type": "text/html; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
    connection: "close",
    date: expect.any(String),
  });
});

test("only this computer's own names for itself are answered (W24)", async () => {
  const { ask, opened, port } = await hub();
  for (const Host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`])
    expect(status(await ask({ headers: { Host } })), Host).toBe(200);
  expect(opened).toHaveLength(3);
  for (const Host of [
    "localhost",
    "127.0.0.1",
    `localhost:${port + 1}`,
    `LOCALHOST:${port}`,
    `localhost.:${port}`,
    `evil.example:${port}`,
    `localhost.evil.example:${port}`,
    `0.0.0.0:${port}`,
    `127.0.0.2:${port}`,
    `127.1:${port}`,
    `user@localhost:${port}`,
    "",
  ])
    expect(status(await ask({ headers: { Host } })), Host).toBe(404);
  // Without one, or with two, it isn't clear which was meant.
  expect(status(await ask({ headers: { Host: undefined } }))).not.toBe(200);
  expect(status(await ask({ more: ["Host: evil.example"] }))).not.toBe(200);
  expect(opened).toHaveLength(3);
});

test("a web page opens nothing, whatever way it asks (W24)", async () => {
  const { ask, opened } = await hub();
  const refused = async (headers: Record<string, string | undefined>) => {
    const reply = await ask({ headers });
    expect(status(reply), JSON.stringify(headers)).toBe(403);
    expect(reply).toContain("Hub opens links from other programs, not from web pages.");
    expect(reply).not.toContain("PH-48");
    expect(reply.toLowerCase()).not.toContain("access-control-");
  };
  for (const site of ["cross-site", "same-site", "same-origin", "None", "none, cross-site", ""])
    await refused({ "Sec-Fetch-Site": site, Origin: "https://evil.example" });
  for (const mode of ["no-cors", "cors", "same-origin", "websocket", ""])
    await refused({ "Sec-Fetch-Mode": mode });
  for (const dest of ["iframe", "image", "empty", "script", "embed", "object", ""])
    await refused({ "Sec-Fetch-Dest": dest });
  // One that is missing isn't taken for granted.
  for (const name of Object.keys(browser)) await refused({ [name]: undefined });
  expect(status(await ask({ more: ["Sec-Fetch-Site: cross-site"] }))).toBe(403);
  expect(opened).toEqual([]);
});

test("a browser that can't say where a link comes from gets the reason (W24)", async () => {
  const { ask, opened } = await hub();
  const none = Object.fromEntries(Object.keys(browser).map((name) => [name, undefined]));
  const safari = (version: string) =>
    `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Safari/605.1.15`;
  const why = "Hub can't open this link, because this browser doesn't say where it was clicked.";
  // Safari says "none" for a web page that hides its address, until 18.
  for (const headers of [
    none,
    { "User-Agent": safari("16.4") },
    { "User-Agent": safari("17.6") },
  ]) {
    const reply = await ask({ headers });
    expect(status(reply)).toBe(403);
    expect(reply).toContain(why);
    expect(reply).toContain("Content-Type: text/html");
  }
  expect(opened).toEqual([]);
  const chrome =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
  for (const agent of [safari("18.0"), safari("26.1"), chrome])
    expect(status(await ask({ headers: { "User-Agent": agent } })), agent).toBe(200);
  expect(opened).toHaveLength(3);
});

test("an address that a browser loads ahead of time opens nothing (W24)", async () => {
  const { ask, opened } = await hub();
  for (const more of ["Sec-Purpose: prefetch;prerender", "Purpose: prefetch", "X-Moz: prefetch"])
    expect(status(await ask({ more: [more] })), more).toBe(404);
  expect(opened).toEqual([]);
});

test("other paths, methods and bytes get nothing, and Hub goes on (W24)", async () => {
  const { ask, opened, port } = await hub();
  for (const path of ["/", "/favicon.ico", "/PH-48?x=1", "/PH%2D48", "/PH-48/", "/../PH-48"])
    expect(status(await ask({ path })), path).toBe(404);
  for (const method of ["POST", "HEAD", "PUT", "DELETE", "OPTIONS"])
    expect(status(await ask({ method })), method).toBe(404);
  for (const bytes of [
    raw(port, { path: `/PH-${"1".repeat(20_000)}` }),
    raw(port, { more: [`Cookie: ${"x".repeat(20_000)}`] }),
    raw(port, { path: "/PH-48 x" }),
    raw(port, { method: "CONNECT" }),
    "\x16\x03\x01\x02\x00\x01\x00\x01\xfc\x03\x03",
    "hello\r\n\r\n",
  ])
    expect(await say(port, bytes), bytes.slice(0, 30)).toBe("");
  expect(opened).toEqual([]);
  // A longer cookie of another server on localhost doesn't matter, and is never read.
  expect(status(await ask({ more: [`Cookie: ${"x".repeat(9000)}`] }))).toBe(200);
  expect(opened).toEqual(["PH-48"]);
});

test("at most one link opens in a second, also when two come at once (W24)", async () => {
  const { ask, opened, clock } = await hub({ still: true });
  clock.at = 5000;
  const both = await Promise.all([ask(), ask({ path: "/PH-49" })]);
  expect(both.map(status).sort()).toEqual([200, 429]);
  expect(opened).toHaveLength(1);
  expect(both.find((reply) => status(reply) === 429)).toContain("Wait a second");
  clock.at = 5999;
  expect(status(await ask())).toBe(429);
  // What is refused for another reason doesn't use up the second.
  clock.at = 6000;
  expect(status(await ask({ headers: { "Sec-Fetch-Site": "cross-site" } }))).toBe(403);
  expect(status(await ask({ path: "/PH-50" }))).toBe(200);
  expect(opened.at(-1)).toBe("PH-50");
  // The computer's clock may be set back.
  clock.at = 100;
  expect(status(await ask({ path: "/PH-51" }))).toBe(200);
});

test("slow and many connections end by themselves, and one gets one answer (W24)", async () => {
  const { ask, opened, port } = await hub({ lasts: 400 });
  const began = Date.now();
  const lasted = await Promise.all(
    Array.from(
      { length: 12 },
      () =>
        new Promise<number>((resolve) => {
          const socket = connect({ port, host: "127.0.0.1" }, () =>
            socket.write("GET /PH-48 HTTP/1.1\r\nX: "),
          );
          // A byte now and then doesn't keep it open.
          const drip = setInterval(() => socket.writable && socket.write("x"), 50);
          socket.on("error", () => {});
          socket.on("close", () => {
            clearInterval(drip);
            resolve(Date.now() - began);
          });
        }),
    ),
  );
  // Eight are let in and end after their time. The others are turned away at once.
  lasted.sort((a, b) => a - b);
  expect(lasted.filter((ms) => ms > 350)).toHaveLength(8);
  expect(lasted.at(-1)).toBeLessThan(3000);
  expect(opened).toEqual([]);
  // Two requests on one connection: the second is never read.
  const twice = await say(port, raw(port) + raw(port, { path: "/PH-49" }));
  expect(twice.match(/HTTP\/1\.1 /g)).toHaveLength(1);
  expect(opened).toEqual(["PH-48"]);
  expect(status(await ask())).toBe(200);
});

test("what goes wrong when a link opens stays there (W24)", async () => {
  let tries = 0;
  const server = await listenForLinks({
    port: 0,
    open: () => {
      tries++;
      throw Error("The window has gone");
    },
    now: () => tries * 5000,
  });
  ends.push(() => server.close());
  expect(status(await say(server.port, raw(server.port)))).toBe(200);
  await vi.waitFor(() => expect(tries).toBe(1));
  expect(status(await say(server.port, raw(server.port)))).toBe(200);
  await vi.waitFor(() => expect(tries).toBe(2));
});

test("only this computer can reach it, on ::1 as well where there is one (W24)", async () => {
  const listen = vi.spyOn(Server.prototype, "listen");
  const { port } = await hub();
  expect(listen.mock.calls.map(([options]) => options)).toEqual([
    { host: "127.0.0.1", port: 0, ipv6Only: true },
    { host: "::1", port, ipv6Only: true },
  ]);
  const six = await other(0, "::1").then(
    () => true,
    () => false,
  );
  expect(status(await say(port, raw(port), "::1"))).toBe(six ? 200 : 0);
  // Not by an address that other computers can use.
  for (const { address, internal, family } of Object.values(networkInterfaces()).flatMap(
    (all) => all ?? [],
  ))
    if (!internal && family === "IPv4") expect(await say(port, raw(port), address)).toBe("");
});

test("a port that another program has is left alone (W24)", async () => {
  const taken = await other();
  await expect(listenForLinks({ port: taken.port, open: () => {} })).rejects.toMatchObject({
    code: "EADDRINUSE",
  });
  // On ::1 it would get the links, so Hub lets go of the other address too.
  const free = await other();
  await free.close();
  const listen = Server.prototype.listen;
  const six = (code: string) =>
    vi.spyOn(Server.prototype, "listen").mockImplementation(function (this: Server, ...args) {
      const [options] = args as unknown as [{ host: string }];
      if (options.host !== "::1") return listen.apply(this, args as never);
      setImmediate(() => this.emit("error", Object.assign(Error(code), { code })));
      return this;
    });
  six("EADDRINUSE");
  await expect(listenForLinks({ port: free.port, open: () => {} })).rejects.toMatchObject({
    code: "EADDRINUSE",
  });
  vi.restoreAllMocks();
  await (await other(free.port)).close();
  // A computer without IPv6 has only the first.
  six("EADDRNOTAVAIL");
  const server = await listenForLinks({ port: free.port, open: () => {} });
  ends.push(() => server.close());
  expect(status(await say(server.port, raw(server.port)))).toBe(200);
});

test("closing ends every connection and frees the port (W24)", async () => {
  const { port, close, opened } = await hub();
  const waiting = say(port, "GET /PH-48 HT");
  await new Promise((resolve) => setTimeout(resolve, 50));
  await close();
  expect(await waiting).toBe("");
  expect(await say(port, raw(port))).toBe("");
  expect(opened).toEqual([]);
  await (await other(port)).close();
});

async function freePort() {
  const { port, close } = await other();
  await close();
  return port;
}
/** The desk on a free port, as main has it on the real one. */
async function desk(profile = temp(), port?: number) {
  const free = port ?? (await freePort());
  const opened: string[] = [];
  const made = linkDesk({ profile, port: free, open: (key) => opened.push(key) });
  ends.push(() => made.stop());
  return { ...made, profile, opened, port: free, file: join(profile, "links-v1.json") };
}

test("links are on until the owner turns them off, on this device (W24)", async () => {
  const one = await desk();
  expect(one.opens()).toBe(false);
  await one.start();
  expect(one.state()).toEqual({ on: true, state: "listening" });
  expect(one.opens()).toBe(true);
  expect(existsSync(one.file)).toBe(false);
  expect(status(await say(one.port, raw(one.port)))).toBe(200);
  await vi.waitFor(() => expect(one.opened).toEqual(["PH-48"]));

  expect(await one.request({ type: "open", on: false })).toEqual({ on: false, state: "off" });
  expect(one.opens()).toBe(false);
  expect(await say(one.port, raw(one.port))).toBe("");
  expect(JSON.parse(readFileSync(one.file, "utf8"))).toEqual({ on: false });
  if (process.platform !== "win32") expect(statSync(one.file).mode & 0o777).toBe(0o600);
  expect(readdirSync(one.profile)).toEqual(["links-v1.json"]);
  // The next start keeps to it.
  const next = await desk(one.profile, one.port);
  await next.start();
  expect(next.state()).toEqual({ on: false, state: "off" });
  expect(await say(one.port, raw(one.port))).toBe("");
  // Quick changes end where the last one says.
  await Promise.all([true, false, true].map((on) => next.request({ type: "open", on })));
  expect(next.state()).toEqual({ on: true, state: "listening" });
  expect(status(await say(one.port, raw(one.port)))).toBe(200);

  // It closes when Hub quits, and nothing opens it again.
  await next.stop();
  expect(await say(one.port, raw(one.port))).toBe("");
  await next.start();
  expect(await say(one.port, raw(one.port))).toBe("");
  await (await other(one.port)).close();
});

test("Hub goes on when another program has the address, and tries again later (W24)", async () => {
  const taken = await other();
  const { start, state, request, opens } = await desk(temp(), taken.port);
  await start();
  expect(state()).toEqual({ on: true, state: "taken" });
  expect(opens()).toBe(false);
  expect(await request({ type: "status" })).toEqual({ on: true, state: "taken" });
  await taken.close();
  expect(await request({ type: "status" })).toEqual({ on: true, state: "listening" });
  expect(opens()).toBe(true);
});

test("a settings file that can't be read leaves links off (W24)", async () => {
  for (const text of ["{not json", "{}", '{"on":"yes"}', '{"on":true,"port":80}', "null"]) {
    const profile = temp();
    writeFileSync(join(profile, "links-v1.json"), text);
    const { start, state } = await desk(profile);
    await start();
    expect(state(), text).toEqual({ on: false, state: "off" });
  }
});

test("another copy of Hub never listens, and its window can't change that (W24)", async () => {
  const profile = temp();
  const listen = vi.fn(async () => ({}) as LinkServer);
  const { start, state, request, opens } = linkDesk({
    profile,
    port: undefined,
    open: () => {},
    listen,
  });
  await start();
  expect(await request({ type: "status" })).toEqual({ on: false, state: "elsewhere" });
  await expect(request({ type: "open", on: true })).rejects.toThrow("Unavailable");
  for (const input of [
    undefined,
    null,
    {},
    { type: "listen" },
    { type: "open" },
    { type: "open", on: 1 },
    { type: "status", port: 80 },
    { type: "open", on: true, host: "0.0.0.0" },
  ])
    await expect(request(input)).rejects.toThrow("Invalid request");
  expect([state().state, opens()]).toEqual(["elsewhere", false]);
  expect(listen).not.toHaveBeenCalled();
  expect(readdirSync(profile)).toEqual([]);
});

test("a link that comes while the window loads waits, and only the last (W24)", () => {
  const state = { loading: true, destroyed: false, fronts: 0 };
  const sent: unknown[][] = [];
  const page = Object.assign(new EventEmitter(), {
    send: (...all: unknown[]) => void sent.push(all),
    isLoading: () => state.loading,
    isDestroyed: () => state.destroyed,
  });
  const open = linksToPage(page as never, () => {
    state.fronts++;
  });
  open("PH-1");
  open("PH-2");
  // The window comes to the front at once, and the issue once it can.
  expect([state.fronts, sent]).toEqual([2, []]);
  state.loading = false;
  page.emit("did-stop-loading");
  expect(sent).toEqual([["portfolio:link", "PH-2"]]);
  open("PH-3");
  expect(sent.at(-1)).toEqual(["portfolio:link", "PH-3"]);
  // While it loads again, and after its page was lost.
  state.loading = true;
  open("PH-4");
  expect(sent).toHaveLength(2);
  state.loading = false;
  page.emit("did-stop-loading");
  expect(sent.at(-1)).toEqual(["portfolio:link", "PH-4"]);
  page.emit("render-process-gone");
  open("PH-5");
  expect(sent).toHaveLength(3);
  page.emit("did-stop-loading");
  expect(sent.at(-1)).toEqual(["portfolio:link", "PH-5"]);
  page.emit("did-stop-loading");
  expect(sent).toHaveLength(4);
  state.destroyed = true;
  open("PH-6");
  expect([state.fronts, sent.length]).toEqual([5, 4]);
});

test("agents hear with `standard` whether links open here (W24)", async () => {
  const store = await openCatalog(":memory:");
  ends.push(() => store.close());
  const heard = async (links?: () => boolean) => {
    const none = undefined;
    const sessions = new Sessions(store, async () => ({}), Date.now, none, none, none, none, links);
    const reply = await (
      sessions as unknown as {
        answer(info: object, input: unknown, authorize: () => void): Promise<{ standard: string }>;
      }
    ).answer(
      { id: "a", name: "App", started: 0 },
      { schemaVersion: 1, requestId: crypto.randomUUID(), operation: "standard", payload: {} },
      () => {},
    );
    return reply.standard;
  };
  expect(await heard()).toBe(agentGuide);
  expect(await heard(() => true)).toBe(agentGuide);
  expect(await heard(() => false)).toBe(guideWithoutLinks);
  expect(guideWithoutLinks).not.toContain("localhost");
  expect(guideWithoutLinks).toContain("Links from a chat are off in this Hub.");
  // Nothing else differs.
  const rest = (text: string) => text.replace(/## Naming an issue in a chat\n\n.*(\n|$)/, "");
  expect(rest(guideWithoutLinks)).toBe(rest(agentGuide));
});
