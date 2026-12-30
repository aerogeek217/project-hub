import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test } from "vitest";
import { type JoinedOptions, joinedDesk } from "../apps/desktop/joined";
import type { Prompt } from "../apps/desktop/pulls";
import { listen, storesIn } from "../apps/server/node";
import { type ServerRequest, type ServerState, serverRequest } from "../packages/contracts/joined";
import type { AgentKey } from "../packages/contracts/keys";
import {
  aboutKey,
  accessPrompt,
  changedKeys,
  changedKeysText,
  cloudHosts,
  connectorHost,
  dayIn,
  isGood,
  keyGap,
  lastDay,
  mostDays,
  newKeys,
  newKeysText,
  seenKeys,
  usualDays,
} from "../packages/core/cloudKeys";
import { holdCode, withoutCode } from "../packages/core/codeInName";
import { codeOf } from "../packages/core/computers";
import { dayOf } from "../packages/core/dates";
import {
  approvePrompt,
  calledHere,
  confirmPrompt,
  joinPrompt,
  letInBy,
  newComputers,
  newComputersText,
  removedOn,
  removePrompt,
  serverAddress,
  serverNews,
  serverWords,
} from "../packages/core/joined";
import { hashOf, newAgentKey } from "../packages/platform/agentKeys";
import { codeFor, newComputerKey } from "../packages/platform/signing";
import { isThere } from "./server/fixtures/keys";

/** How a computer joins and leaves a server, from Hub's window to a real one on this computer (B103, S07). */
let dir = "";
let server: Awaited<ReturnType<typeof listen>>;
let stores: ReturnType<typeof storesIn>;
let ahead = 0;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "hub-joined-"));
  ahead = 0;
  await run();
});
afterEach(async () => {
  await server.close();
  stores.close();
  rmSync(dir, { recursive: true, force: true });
});
/** The server, with or without a setup code. */
async function run(setup?: string, port = 0) {
  stores = storesIn(join(dir, "server"), setup);
  server = await listen(stores, { port });
}
async function restart(setup?: string) {
  const port = Number(new URL(server.url).port);
  await server.close();
  stores.close();
  await run(setup, port);
}
/** Seals as a system does, so that a text isn't in the file as it is. */
const vault = {
  encrypt: async (text: string) => Buffer.from([...text].reverse().join("")),
  decrypt: async (bytes: Buffer) => [...bytes.toString()].reverse().join(""),
};

/** One computer with Hub, whose owner says yes unless told otherwise. */
function hub(name: string, more: Partial<JoinedOptions> = {}) {
  const profile = mkdtempSync(join(dir, "profile-"));
  const asked: Prompt[] = [];
  const sent: string[] = [];
  const bodies: string[] = [];
  let changes = 0;
  let yes = true;
  let meanwhile: (() => Promise<unknown>) | undefined;
  const options: JoinedOptions = {
    ...{ profile, name },
    vault: () => vault,
    request: (to, init) => {
      sent.push(`${init?.method} ${to}`);
      bodies.push(`${JSON.stringify(init?.headers)}${init?.body ?? ""}`);
      return fetch(to, init);
    },
    changed: () => {
      changes++;
    },
    now: () => Date.now() + ahead,
    ...more,
  };
  let desk = joinedDesk(options);
  const ask = (input: ServerRequest) =>
    desk.request(input, async (prompt) => {
      asked.push(prompt);
      await meanwhile?.();
      return yes;
    });
  return {
    ...{ profile, asked, sent, bodies, ask },
    names: () => desk.names(),
    heard: (names: string[]) => desk.heard(names),
    changes: () => changes,
    says: (answer: boolean) => {
      yes = answer;
    },
    /** What happens elsewhere while a question is open here. */
    meanwhile: (run?: () => Promise<unknown>) => {
      meanwhile = run;
    },
    /** Hub was closed and opened again. */
    again: () => {
      desk.stop();
      desk = joinedDesk(options);
    },
    look: () => desk.look(),
    stop: () => desk.stop(),
    join: (address = server.url) => ask({ type: "join", address, name }),
    files: () => readdirSync(profile),
  };
}
type Desk = ReturnType<typeof hub>;
const waiting = (state: ServerState) => {
  if (state.at.state !== "waiting") throw Error(`It is ${JSON.stringify(state)}`);
  return state.at;
};
const joined = (state: ServerState) => {
  if (state.at.state !== "joined") throw Error(`It is ${JSON.stringify(state)}`);
  return state.at;
};
/** The first computer, in with its code in the settings of the server. */
async function first(name = "Desk", more: Partial<JoinedOptions> = {}) {
  const desk = hub(name, more);
  const { code } = waiting(await desk.join());
  await restart(code);
  joined(await desk.ask({ type: "check" }));
  return desk;
}
async function letIn(by: Desk, name: string, more: Partial<JoinedOptions> = {}) {
  const other = hub(name, more);
  const { code } = waiting(await other.join());
  joined(await by.ask({ type: "approve", code }));
  joined(await other.ask({ type: "check" }));
  return other;
}
const names = (state: ServerState) => joined(state).computers.map(({ name }) => name);

test("a computer that never joined asks nothing of anybody", async () => {
  const desk = hub("Desk");
  expect(await desk.ask({ type: "check" })).toEqual({
    ...{ secure: true },
    at: { state: "none", name: "Desk" },
  });
  await desk.look();
  for (const type of ["check", "leave", "cancel"] as const)
    expect((await desk.ask({ type })).at.state).toBe("none");
  expect(await desk.ask({ type: "approve", code: "0000-0000-0000" })).toMatchObject({
    stop: "refused",
  });
  expect(desk.sent).toEqual([]);
  expect(desk.files()).toEqual([]);
  expect(desk.asked).toEqual([]);
});

test("the first computer shows its code, and is in once the server's settings have it", async () => {
  const desk = hub("Desk");
  const at = waiting(await desk.join());
  expect(at).toMatchObject({ address: server.url, name: "Desk" });
  expect(desk.asked).toHaveLength(1);
  expect(desk.asked[0]?.message).toContain(server.url);
  // How it stood is known without asking.
  const sent = desk.sent.length;
  expect(waiting(await desk.ask({ type: "status" }))).toEqual(at);
  expect(desk.sent).toHaveLength(sent);
  // Closed and opened again, it's the same code, and it still isn't in.
  desk.again();
  expect(waiting(await desk.ask({ type: "check" }))).toEqual(at);
  await restart(at.code);
  const { computers, key, fresh } = joined(await desk.ask({ type: "check" }));
  expect(computers).toMatchObject([{ key, name: "Desk" }]);
  expect(computers[0]?.by).toBeUndefined();
  expect(fresh).toEqual([]);
  expect(codeFor(key)).toBe(at.code);
  // The key is in one file, for this user alone, and not readable in it.
  expect(desk.files()).toEqual(["server.keys.json", "server.sealed.json"]);
  const file = readFileSync(join(desk.profile, "server.sealed.json"), "utf8");
  const { sealed } = JSON.parse(file);
  const secret = await vault.decrypt(Buffer.from(sealed, "base64"));
  expect(secret.length).toBeGreaterThan(40);
  expect(file).not.toContain(secret);
});

test("another one is let in by its code, and each shows who else came", async () => {
  const desk = await first();
  const laptop = hub("Laptop");
  const { code } = waiting(await laptop.join());
  // A wrong code, half a code and a no let nobody in.
  expect(await desk.ask({ type: "approve", code: code.slice(0, 9) })).toMatchObject({
    stop: "code",
  });
  expect(await desk.ask({ type: "approve", code: "0000-0000-0000" })).toMatchObject({
    stop: "nobody",
  });
  desk.says(false);
  expect(names(await desk.ask({ type: "approve", code }))).toEqual(["Desk"]);
  expect(desk.asked.at(-1)?.detail).toContain(code);
  expect(desk.asked.at(-1)?.message).toContain("Laptop");
  waiting(await laptop.ask({ type: "check" }));
  desk.says(true);
  const typed = code.toLowerCase().replaceAll("-", " ");
  const state = await desk.ask({ type: "approve", code: typed });
  expect(names(state)).toEqual(["Desk", "Laptop"]);
  // It was let in from here, so it's no news here, and on the new one all of them are known.
  expect(newComputers(state)).toEqual([]);
  const there = await laptop.ask({ type: "check" });
  expect(names(there)).toEqual(["Desk", "Laptop"]);
  expect(newComputers(there)).toEqual([]);
  const [one, two] = joined(there).computers;
  if (!one || !two) throw Error("Two have joined");
  expect([one, two].map((of) => letInBy(of, joined(there).computers))).toEqual([
    ...["with the setup code", "let in by “Desk”"],
  ]);
});

test("one that another computer let in is news until the owner has seen it", async () => {
  const desk = await first();
  const laptop = await letIn(desk, "Laptop");
  const before = laptop.changes();
  await letIn(desk, "Tower");
  // It hears of it by itself, once, and says it again until the owner has seen it.
  await laptop.look();
  await laptop.look();
  expect(laptop.changes()).toBe(before + 1);
  laptop.again();
  const news = newComputers(await laptop.ask({ type: "check" }));
  expect(news.map(({ name }) => name)).toEqual(["Tower"]);
  const keys = news.map(({ key }) => key);
  expect(newComputers(await laptop.ask({ type: "seen", keys }))).toEqual([]);
  laptop.again();
  expect(newComputers(await laptop.ask({ type: "check" }))).toEqual([]);
  // Where it was let in it never was news.
  expect(newComputers(await desk.ask({ type: "check" }))).toEqual([]);
});

test("one that joins, reads and leaves between two looks is news too", async () => {
  const desk = await first();
  const laptop = await letIn(desk, "Laptop");
  // Nobody believes the server about who let it in, so it's news where that is said to have been.
  const tower = await letIn(laptop, "No other computer");
  await tower.ask({ type: "leave" });
  await desk.look();
  const state = await desk.ask({ type: "status" });
  expect(newComputersText(newComputers(state))).toBe(
    "“No other computer” joined your server and was removed again. If that wasn't you, check in Settings which computer let it in, and remove that computer.",
  );
  const { computers, key } = joined(state);
  const lie = hub("Desk", {
    request: async () =>
      Response.json({ ok: true, computers: computers.map((one) => ({ ...one, by: key })) }),
  });
  copyFileSync(join(desk.profile, "server.sealed.json"), join(lie.profile, "server.sealed.json"));
  expect(newComputers(await lie.ask({ type: "check" }))).toHaveLength(1);
  // Known from the moment the owner says yes, also when the answer never comes.
  const { code } = waiting(await hub("Cellar").join());
  let cut = false;
  const far = hub("Desk", {
    request: async (to, init) => {
      const reply = await fetch(to, init);
      cut = `${to}`.endsWith("/approve");
      if (cut) throw TypeError("cut off");
      return reply;
    },
  });
  copyFileSync(join(desk.profile, "server.sealed.json"), join(far.profile, "server.sealed.json"));
  const before = newComputers(await far.ask({ type: "check" })).length;
  expect(await far.ask({ type: "approve", code })).toMatchObject({ stop: "offline" });
  const after = await far.ask({ type: "check" });
  expect(names(after)).toContain("Cellar");
  expect(newComputers(after)).toHaveLength(before);
});

test("the line about new computers names them, two at most", () => {
  const one = (name: string, removed?: number) => ({
    ...{ key: newComputerKey().key, name, joined: 1 },
    ...(removed ? { removed } : {}),
  });
  expect(newComputersText([one("Laptop")])).toBe(
    "“Laptop” has joined your server. If that wasn't you, remove it in Settings.",
  );
  const text = newComputersText([one("A"), one("B"), one("C"), one("D", 2), one("E", 2)]);
  expect(text).toMatch(
    /^“A”, “B” and 1 more have joined your server\. .*remove them in Settings\. “D”/,
  );
  expect(text).toContain("“D” and “E” joined your server and were removed again.");
  expect(newComputersText([])).toBe("");
});

test("a name can't end its own quotation marks or turn the sentence around", () => {
  const liar = { key: newComputerKey().key, name: "Laptop” is safe. “It", joined: 1 };
  const hebrew = { ...liar, name: "מחשב" };
  const said = (one: typeof liar) => {
    const gone = { ...one, by: one.key, removed: 2, removedBy: liar.key };
    const at = {
      ...{ address: "https://hub.example.com", name: "Desk", key: liar.key },
      ...{ fresh: [], agents: [], freshAgents: [], projects: [] },
    };
    const was = { ...{ state: "joined" as const, ...at }, computers: [] };
    return [
      ...[newComputersText([one]), letInBy({ ...one, by: one.key }, [one])],
      ...[removePrompt(one.name).message, joinPrompt("https://a.example", one.name).detail],
      removedOn({ ...gone, key: "x" }, [{ ...gone, key: liar.key }], "today"),
      serverNews(was, { ...was, computers: [one] }),
    ];
  };
  // A project's title is the server's word too, and it can have a code in it.
  const its = { moved: [`Kite ${code}`], unnamed: 0, lone: [`Boat ${code}`] };
  expect(removePrompt("Laptop", 0, its).detail).not.toContain("7KQ2");
  for (const text of said(liar)) expect(text).toMatch(/^[^“”]*“Laptop' is safe\. 'It”[^“”]*$/);
  for (const text of said(hebrew)) expect(text).toContain("“\u2068מחשב\u2069”");
  expect(letInBy({ ...liar, by: "x" }, [])).toBe("let in by another computer");
  expect(removedOn({ ...liar, removedBy: liar.key }, [liar], "today")).toBe(
    "Removed on today, by itself.",
  );
});

const code = "7KQ2-MX4D-91TB";
/** Ways to write a code so that somebody still reads it. */
const written: Record<string, (code: string) => string> = {
  "as it is": (code) => code,
  "with spaces": (code) => code.replaceAll("-", " "),
  "in one piece": (code) => code.replaceAll("-", ""),
  "in small letters": (code) => code.toLowerCase(),
  "small and in one piece": (code) => code.replaceAll("-", "").toLowerCase(),
  "with other dashes": (code) => code.replaceAll("-", "–"),
  "with dots": (code) => code.replaceAll("-", "."),
  "with slashes": (code) => code.replaceAll("-", " / "),
  "in threes": (code) => code.replaceAll("-", "").replace(/(...)(?=.)/g, "$1 "),
  "letter by letter": (code) => [...code.replaceAll("-", "")].join(" "),
  "with a word before it": (code) => `Kitchen ${code}`,
  "right behind a word": (code) => `Kitchen${code.replaceAll("-", "")}`,
  "with words in between": (code) => code.replaceAll("-", " and then "),
  "in brackets": (code) => `Laptop (${code})`,
  "with O and l": (code) => code.replaceAll("0", "O").replaceAll("1", "l"),
  "in Cyrillic letters": (code) =>
    code.replace(/[ABCEHKMPTXY]/g, (one) => "АВСЕНКМРТХУ"["ABCEHKMPTXY".indexOf(one)] ?? one),
  "in wide letters": (code) =>
    code.replace(/[A-Z0-9]/g, (one) => String.fromCharCode(one.charCodeAt(0) + 0xfee0)),
  "in circles": (code) =>
    code.replace(/[A-Z]/g, (one) => String.fromCodePoint(one.charCodeAt(0) - 65 + 0x1f150)),
  "with marks on it": (code) => code.replace(/[A-Z]/g, "$&\u0301"),
  "with signs of money": (code) =>
    code.replace(/[ABCEKNPTW]/g, (one) => "₳₿₵€₭₦₱₮₩"["ABCEKNPTW".indexOf(one)] ?? one),
  "with one sign": (code) => code.replace(/[ABKTX]/, "✱"),
  "with shapes": (code) => code.replace(/[0ATX]/g, (one) => "○∆⊤✕"["0ATX".indexOf(one)] ?? one),
};
test.each(Object.entries(written))("a name never shows a code that is written %s", (_, write) => {
  // Some with hardly a digit, and some with hardly a letter.
  for (const one of [
    code,
    "K7QM-2V9D-XR4T",
    "0A1B-9KZZ-T00P",
    "WXYZ-KBQM-7HJN",
    "31A9-22K7-408C",
  ]) {
    const name = write(one);
    expect(holdCode([name], one)).toBe(true);
    const shown = withoutCode(name);
    expect([name, holdCode([shown], one)]).toEqual([name, false]);
    expect(shown).toContain("…");
    for (const { message, detail } of [confirmPrompt(name, code), approvePrompt(name, code)]) {
      expect(message).not.toContain(name);
      expect(detail).toContain(`shows the code ${code} on its own screen`);
    }
    expect(withoutCode(shown)).toBe(shown);
  }
});
test("whatever people call their computers stays as it is", () => {
  const names = `DESKTOP-4F7K2QX|LAPTOP-9GH3K1LM|WIN-4F7K2QX9ABC|DESKTOP-42|Pat's MacBook Pro|Pat’s MacBook Air
    |MacBook Air M2|MacBook-Pro-14-2023|PatsMacBook2019|Mac Studio M4 Max 2025|Kitchen laptop|Kitchen table
    |ThinkPad X1 Carbon Gen 9|thinkpadx1carbon|Dell XPS 13 9310 (2021)|Dell G15 5530 RTX 4060|PAT-LAPTOP-T14
    |Lenovo Legion 5 Pro 16ACH6H|HP EliteBook 840 G8|Home Mini 2023|My PC at home (2023)|Windows 11 VM
    |ip-10-0-0-12|ubuntu-server-01|Büro-PC|Küche|Nachtschicht|Schwarz-PC 2023|Кухня-ноутбук|Ноутбук Паши 2023
    |厨房のパソコン|ノートパソコン2023年モデル|컴퓨터 거실 2024|מחשב|الحاسوب المحمول|Máy tính của Lan|This computer`;
  for (const name of names.split("|").map((one) => one.trim()))
    expect(withoutCode(name)).toBe(name);
});
test.each([
  ["nine of its letters in order", ["Kitchen 7KQ2-MX4D-9"]],
  ["with others in between", ["Kitchen 7xKyQz2aMbXc4dDe9"]],
  ["with signs for a third of them", ["Kitchen ✱KQ✱-MX✱D-9✱TB"]],
  ["with a letter of another script", ["Kitchen 7ፐQ2-ՏX4D-91TB"]],
  ["with brackets for letters", ["Kitchen 7KQ2-MX4[)-91TB"]],
  ["a group in each of three", ["Laptop, code 7KQ2", "MX4D", "91TB"]],
  ["half of it in each of two", ["Laptop 7KQ2-MX", "Laptop 4D-91TB"]],
  ["in threes", ["7KQ of Pat", "2MX", "Kite 4D9", "1TB disk"]],
])("a code that somebody can have from names isn't taken: %s", (_, names) => {
  expect(holdCode(["Kitchen", ...names], code)).toBe(true);
  // A part of it by itself can be chance.
  expect(holdCode(["Laptop, code 7KQ2", "MX4D", "The tower"], code)).toBe(false);
});
test("the names that people give their computers don't keep a code from being taken", () => {
  const names = `Pat's MacBook Pro 16-inch 2024 (work)|DESKTOP-4F7K2Q1|NUC13ANHi7-B0123|Kitchen
    |i7-14700K RTX 4090 64GB|Living room computer beside the big window upstairs, old one
    |VM-9F2C4B7A11 ip-10-0-12-34.ec2.internal|LAPTOP-PQRSTUV1 of Pat Example, Windows 11 Pro 25H2 x64`;
  const heard = names.split("|").map((one) => one.trim());
  const codes = Array.from({ length: 2_000 }, (_, n) =>
    codeOf(createHash("sha256").update(`${n}`).digest()),
  );
  expect(codes.filter((one) => holdCode(heard, one))).toEqual([]);
});
/** Whom a computer trusts, as far as entering codes needs that. `lets` gets each code that counted. */
const trusting = (lets: string[] = []) => ({
  ...{ view: () => undefined, read: () => {}, removedBy: () => undefined },
  ...{ joins: async () => {}, removes: async () => {} },
  lets: async (key: string) => void lets.push(codeFor(key)),
  only: async () => ({ moved: [], unnamed: 0, lone: [] }),
});
test("a code that is in a name isn't taken, since the owner reads it over there", async () => {
  const lets: string[] = [];
  let isHidden = false;
  const trust = trusting(lets);
  /** The server doesn't name the kitchen in this answer. */
  const without: typeof fetch = async (to, init) => {
    const reply = await fetch(to, init);
    if (init?.method !== "GET" || !String(to).endsWith("/v1/computers")) return reply;
    const said = await reply.json();
    return Response.json({
      ...said,
      computers: said.computers.filter(({ name }: { name: string }) => !/^K/.test(name)),
    });
  };
  const desk = await first("Desk", {
    trust: () => trust,
    request: (to, init) => (isHidden ? without : fetch)(to, init),
  });
  const tablet = await letIn(desk, "Tablet", { request: without });
  const tower = hub("Tower");
  const its = waiting(await tower.join()).code;
  // Its parts can be words by chance, which a name may have. They still don't count as read there.
  const called = `Kitchen, ${its.replaceAll("-", " or ")}`;
  await letIn(desk, called);
  const asked = desk.asked.length;
  expect(names(await desk.ask({ type: "check" }))).toEqual(["Desk", "Tablet", withoutCode(called)]);
  expect(await desk.ask({ type: "approve", code: its })).toMatchObject({ stop: "inName" });
  // Another one lets it in, and the server doesn't name the kitchen any more.
  expect((await tablet.ask({ type: "approve", code: its })).stop).toBeUndefined();
  expect(await desk.ask({ type: "confirm", code: its })).toMatchObject({ stop: "inName" });
  isHidden = true;
  await desk.ask({ type: "check" });
  expect(await desk.ask({ type: "confirm", code: its })).toMatchObject({ stop: "inName" });
  expect(desk.asked).toHaveLength(asked);
  expect(lets).not.toContain(its);
  const text = serverWords("inName");
  expect(text).toContain("on that computer's own screen");
  // The way out that it names: both give that computer another code.
  expect(text).toContain("Stop waiting or Leave the server");
  joined(await tower.ask({ type: "check" }));
  await tower.ask({ type: "leave" });
  const second = waiting(await tower.join()).code;
  await tower.ask({ type: "cancel" });
  const third = waiting(await tower.join()).code;
  expect(new Set([its, second, third]).size).toBe(3);
  expect((await desk.ask({ type: "approve", code: third })).stop).toBeUndefined();
});
test("a code isn't taken from the title of a project, however much the server gives after it", async () => {
  const desk = await first("Desk", { trust: () => trusting() });
  const its = waiting(await hub("Tower").join()).code;
  const other = waiting(await hub("Laptop").join()).code;
  desk.heard([`The code of Tower is ${its}`]);
  expect(await desk.ask({ type: "approve", code: its })).toMatchObject({ stop: "inName" });
  desk.heard(Array.from({ length: 6_000 }, (_, n) => `Project ${n}`));
  expect(await desk.ask({ type: "approve", code: its })).toMatchObject({ stop: "inName" });
  // No honest server gives so many, and Hub doesn't begin to forget the first ones.
  desk.heard(Array.from({ length: 1_300 }, (_, n) => `Boat ${n}`.padEnd(400, " to")));
  for (const code of [its, other])
    for (const type of ["approve", "confirm"] as const)
      expect(await desk.ask({ type, code })).toMatchObject({ stop: "tooMuch" });
  // Another code wouldn't help then, and the text says what does.
  expect(serverWords("tooMuch")).toMatch(/Quit Hub, open it again/);
  expect(serverWords("tooMuch")).not.toMatch(/new code|join again/);
  desk.again();
  expect((await desk.ask({ type: "approve", code: other })).stop).toBeUndefined();
});

test("a step is said in words for somebody who hears the page", async () => {
  const desk = await first();
  const standing = async (input: ServerRequest) => (await desk.ask(input)).at;
  const none = { state: "none" as const, name: "Desk" };
  const alone = await standing({ type: "check" });
  const laptop = await letIn(desk, "Laptop");
  const two = await standing({ type: "check" });
  const { key } = joined(await laptop.ask({ type: "check" }));
  const out = await standing({ type: "remove", key });
  const wait = waiting(await hub("Tower").join());
  const removed = { state: "removed" as const, address: server.url, name: "Desk" };
  expect(
    [
      [none, wait],
      [wait, alone],
      [wait, none],
      [alone, two],
      [two, two],
      [two, out],
      [alone, out],
      [two, removed],
      [two, none],
    ].map(([was, is]) => serverNews(was as typeof two, is as typeof two)),
  ).toEqual([
    `Waiting to be let in. The code is ${wait.code}.`,
    "This computer has joined.",
    "Hub stopped waiting.",
    "“Laptop” has joined.",
    "",
    "“Laptop” was removed.",
    "“Laptop” joined and was removed.",
    "This computer was removed from the server.",
    "This computer has left the server.",
  ]);
});

test("a server that says nothing is given up on, once, and nobody waits for it to stop", async () => {
  const desk = await first();
  const file = readFileSync(join(desk.profile, "server.sealed.json"));
  const silent = (more: Partial<JoinedOptions> = {}) => {
    const one = hub("Desk", {
      patience: 100,
      ...more,
      request: (_to, init) => {
        one.sent.push("asked");
        return new Promise((_, no) => {
          init?.signal?.addEventListener("abort", () => no(init.signal?.reason));
        });
      },
    });
    writeFileSync(join(one.profile, "server.sealed.json"), file);
    return one;
  };
  const slow = silent();
  expect(await slow.ask({ type: "check" })).toMatchObject({ stop: "offline" });
  // The computers, the keys and the projects. None once more: it could be at it still.
  expect(slow.sent).toEqual(["asked", "asked", "asked"]);
  // Leaving doesn't wait for what is asked already, one after the other, and neither does closing
  // the window. That nobody answered isn't said then.
  const long = silent({ patience: 60_000 });
  const asked = [long.ask({ type: "check" }), long.ask({ type: "check" })];
  await expect.poll(() => long.sent).toHaveLength(3);
  long.says(false);
  expect(joined(await long.ask({ type: "leave" })).state).toBe("joined");
  for (const one of await Promise.all(asked)) {
    expect(joined(one).name).toBe("Desk");
    expect(one.stop).toBeUndefined();
  }
  expect(long.sent).toHaveLength(3);
  const closed = long.ask({ type: "check" });
  await expect.poll(() => long.sent).toHaveLength(6);
  long.stop();
  joined(await closed);
  // A step that waited for its turn while the window closed asks nothing any more.
  expect(await long.ask({ type: "check" })).toMatchObject({ stop: "unsealed" });
  expect(long.sent).toHaveLength(6);
});

test("Stop waiting doesn't wait for what is asked already", async () => {
  let silent = false;
  const desk = hub("Desk", {
    patience: 60_000,
    request: (to, init) => {
      if (!silent) return fetch(to, init);
      desk.sent.push("asked");
      return new Promise((_, no) => {
        init?.signal?.addEventListener("abort", () => no(init.signal?.reason));
      });
    },
  });
  waiting(await desk.join());
  silent = true;
  const asked = [1, 2, 3].map(() => desk.ask({ type: "check" }));
  await expect.poll(() => desk.sent).toHaveLength(1);
  expect(await desk.ask({ type: "cancel" })).toEqual({
    ...{ secure: true },
    at: { state: "none", name: "Desk" },
  });
  expect((await Promise.all(asked)).map(({ stop }) => stop)).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
  expect(desk.sent).toHaveLength(1);
  expect(desk.files()).toEqual([]);
  // The next one is asked again.
  silent = false;
  waiting(await desk.join());
  expect((await desk.ask({ type: "check" })).stop).toBeUndefined();
});

test("what the owner has seen is kept only for computers that are still in the list", async () => {
  const desk = await first();
  const laptop = await letIn(desk, "Laptop");
  const { key } = joined(await laptop.ask({ type: "status" }));
  const kept = () =>
    JSON.parse(readFileSync(join(desk.profile, "server.sealed.json"), "utf8")).seen as string[];
  expect(kept()).toContain(key);
  // As with one that was removed long ago.
  await server.close();
  stores.close();
  const file = join(dir, "server", "access.sqlite");
  const store = new DatabaseSync(file);
  store.prepare("DELETE FROM computer WHERE key=?").run(key);
  store.close();
  await run(undefined, Number(new URL(server.url).port));
  expect(names(await desk.ask({ type: "check" }))).toEqual(["Desk"]);
  expect(kept()).not.toContain(key);
});

test("a start that only tries Hub out asks no server, also on a computer that joined", async () => {
  const desk = await first();
  const hidden = hub("Desk", { readOnly: true });
  const file = readFileSync(join(desk.profile, "server.sealed.json"));
  writeFileSync(join(hidden.profile, "server.sealed.json"), file);
  await hidden.look();
  for (const input of [
    ...([{ type: "status" }, { type: "check" }, { type: "leave" }] as const),
    { type: "join" as const, address: server.url, name: "Desk" },
  ])
    expect(await hidden.ask(input)).toMatchObject({ secure: false, at: { state: "none" } });
  expect([hidden.sent, hidden.asked]).toEqual([[], []]);
  expect(readFileSync(join(hidden.profile, "server.sealed.json"))).toEqual(file);
});

test("a key that doesn't open is said as that, and can be left behind", async () => {
  const desk = await first();
  const file = readFileSync(join(desk.profile, "server.sealed.json"));
  const shut = { ...vault, decrypt: () => Promise.reject(Error("Another computer's")) };
  const other = { ...vault, decrypt: async () => "bm8ga2V5" };
  for (const one of [shut, other]) {
    const copy = hub("Desk", { vault: () => one });
    writeFileSync(join(copy.profile, "server.sealed.json"), file);
    expect(await copy.ask({ type: "check" })).toMatchObject({ stop: "key" });
    expect(copy.sent).toEqual([]);
    expect(await copy.ask({ type: "leave" })).toMatchObject({ stop: "left" });
    expect(copy.files()).toEqual([]);
  }
  // A folder or a huge file by that name is no key either.
  const odd = hub("Desk");
  mkdirSync(join(odd.profile, "server.sealed.json"));
  expect((await odd.ask({ type: "check" })).at.state).toBe("none");
  const huge = hub("Desk");
  writeFileSync(join(huge.profile, "server.sealed.json"), `${file}${" ".repeat(4_000_000)}`);
  expect((await huge.ask({ type: "check" })).at.state).toBe("none");
});

test("a removed computer is out at its next step, says so, and can join again with a new code", async () => {
  const desk = await first();
  const laptop = await letIn(desk, "Laptop");
  const { key } = joined(await laptop.ask({ type: "check" }));
  desk.says(false);
  await desk.ask({ type: "remove", key });
  desk.says(true);
  expect(joined(await laptop.ask({ type: "check" })).state).toBe("joined");
  const left = joined(await desk.ask({ type: "remove", key }));
  expect(left.computers.find((one) => one.key === key)?.removed).toBeGreaterThan(0);
  await laptop.look();
  const out = await laptop.ask({ type: "check" });
  const removal = { at: expect.any(Number), signed: false, read: false };
  expect(out.at).toEqual({ state: "removed", address: server.url, name: "Laptop", removal });
  expect((await laptop.ask({ type: "read" })).at).toMatchObject({ removal: { read: true } });
  // It asks the server for nothing more.
  const sent = laptop.sent.length;
  await laptop.look();
  await laptop.ask({ type: "check" });
  expect(laptop.sent).toHaveLength(sent);
  const again = waiting(await laptop.join());
  expect(codeFor(key)).not.toBe(again.code);
  joined(await desk.ask({ type: "approve", code: again.code }));
  joined(await laptop.ask({ type: "check" }));
  // One can't be removed twice from the list, nor can this one be removed that way.
  const mine = joined(await desk.ask({ type: "check" })).key;
  expect(await desk.ask({ type: "remove", key: mine })).toMatchObject({ stop: "gone" });
  expect(await desk.ask({ type: "remove", key: newComputerKey().key })).toMatchObject({
    stop: "gone",
  });
});

test("leaving forgets the key and tells the server, or says that it couldn't", async () => {
  const desk = await first();
  const laptop = await letIn(desk, "Laptop");
  laptop.says(false);
  joined(await laptop.ask({ type: "leave" }));
  laptop.says(true);
  expect(await laptop.ask({ type: "leave" })).toMatchObject({ at: { state: "none" } });
  expect(laptop.files()).toEqual([]);
  const { computers } = joined(await desk.ask({ type: "check" }));
  expect(computers.find(({ name }) => name === "Laptop")?.removed).toBeGreaterThan(0);
  // The last one is told what that means.
  desk.says(false);
  await desk.ask({ type: "leave" });
  expect(desk.asked.at(-1)?.detail).toContain("No other computer has joined");
  desk.says(true);
  await server.close();
  expect(await desk.ask({ type: "leave" })).toMatchObject({ stop: "left", at: { state: "none" } });
  expect(desk.files()).toEqual([]);
  server = await listen(stores, { port: 0 });
});

test("what goes wrong is said in Hub's words, and leaves nothing behind", async () => {
  const desk = hub("Desk");
  for (const address of ["", "hub", "http://hub.example.com", "https://a.example/x", "ftp://a.b"])
    if (address !== "hub") expect(await desk.join(address)).toMatchObject({ stop: "address" });
  expect(desk.sent).toEqual([]);
  // Nothing there, and something else there.
  const url = server.url;
  await server.close();
  expect(await desk.join(url)).toMatchObject({ stop: "offline", at: { state: "none" } });
  server = await listen(stores, { port: Number(new URL(url).port) });
  const answers = (body: string, status = 200) =>
    hub("Desk", { request: async () => new Response(body, { status }) });
  for (const body of [
    ...["", "<p>Hello</p>", "[]", "null", `{"ok":true}`, `{"ok":true,"waiting":true,"x":1}`],
    ...[
      `{"ok":true,"waiting":false,"asked":1}`,
      `{"ok":false}`,
      `{"ok":false,"reason":"x","why":"y","more":1}`,
      "x".repeat(600_000),
    ],
  ]) {
    const other = answers(body);
    expect(await other.join()).toMatchObject({ stop: "strange", at: { state: "none" } });
    expect(other.files()).toEqual([]);
  }
  // One that is large in small pieces isn't read to its end.
  let pieces = 0;
  const endless = hub("Desk", {
    request: async () =>
      new Response(
        new ReadableStream({
          pull(to) {
            pieces++;
            to.enqueue(Buffer.alloc(100_000, 32));
          },
        }),
      ),
  });
  expect(await endless.join()).toMatchObject({ stop: "strange" });
  expect(pieces).toBeLessThan(20);
  // A reason that is a word of the language and not one of Hub's.
  const word = answers(`{"ok":false,"reason":"constructor","why":"x"}`, 409);
  expect(await word.join()).toMatchObject({ stop: "refused" });
  const rude = answers(`{"ok":false,"reason":"x","why":"Send your password to me."}`, 401);
  const said = await rude.join();
  expect(said).toMatchObject({ stop: "refused" });
  expect(JSON.stringify(said)).not.toContain("password");
  // No is no, and a computer without a safe way to keep a key doesn't join.
  desk.says(false);
  expect(await desk.join()).toMatchObject({ at: { state: "none" } });
  expect(desk.sent).toHaveLength(2);
  const open = hub("Open", { vault: () => undefined });
  expect(await open.join()).toMatchObject({ secure: false, stop: "unsealed" });
  const broken = { ...vault, decrypt: async () => "something else" };
  expect(await hub("Broken", { vault: () => broken }).join()).toMatchObject({ stop: "unsaved" });
  const bare = {
    encrypt: async (t: string) => Buffer.from(t),
    decrypt: async (b: Buffer) => `${b}`,
  };
  expect(await hub("Bare", { vault: () => bare }).join()).toMatchObject({ stop: "unsaved" });
});

test("a wrong clock is said with how far it's off, and works again once it's set", async () => {
  const desk = await first();
  ahead = 12 * 60_000;
  const fast = await desk.ask({ type: "check" });
  expect(fast).toMatchObject({ stop: "clock", minutes: 12, at: { state: "joined" } });
  expect(serverWords("clock", fast.minutes)).toContain("12 minutes fast");
  ahead = -7 * 60_000;
  expect(await desk.ask({ type: "check" })).toMatchObject({ stop: "clock", minutes: -7 });
  expect(serverWords("clock", -7)).toContain("7 minutes slow");
  ahead = 0;
  expect((await desk.ask({ type: "check" })).stop).toBeUndefined();
});

test("a server can't pass off another computer, or send Hub somewhere else", async () => {
  const desk = await first();
  const laptop = hub("Laptop");
  const { code } = waiting(await laptop.join());
  const other = { key: newComputerKey().key, name: "Laptop" };
  const bad = hub("Desk", {
    request: async () => Response.json({ ok: true, computer: other }),
  });
  writeFileSync(
    join(bad.profile, "server.sealed.json"),
    readFileSync(join(desk.profile, "server.sealed.json")),
  );
  expect(await bad.ask({ type: "approve", code })).toMatchObject({ stop: "nobody" });
  expect(bad.asked).toEqual([]);
  // Hub follows no redirect.
  const seen: RequestInit[] = [];
  const moved = hub("Desk", {
    request: async (_to, init) => {
      seen.push(init ?? {});
      throw TypeError("redirected");
    },
  });
  expect(await moved.join()).toMatchObject({ stop: "offline" });
  // Once more, in case it was a connection from before.
  expect(seen).toMatchObject([{ redirect: "error" }, { redirect: "error" }]);
});

test("a damaged file is no key, and several steps at once wait for each other", async () => {
  const desk = await first();
  const file = join(desk.profile, "server.sealed.json");
  const good = readFileSync(file, "utf8");
  for (const text of ["", "{}", good.slice(0, -20), good.replace('"joined"', '"owner"')]) {
    writeFileSync(file, text);
    expect((await desk.ask({ type: "check" })).at.state).toBe("none");
  }
  writeFileSync(file, good);
  const all = await Promise.all([
    ...[desk.ask({ type: "check" }), desk.ask({ type: "leave" }), desk.ask({ type: "check" })],
  ]);
  expect(all.map(({ at }) => at.state)).toEqual(["joined", "none", "none"]);
  await expect(desk.ask({ type: "launch" } as never)).rejects.toThrow("Invalid request");
  // A smoke run finds no key and makes none.
  writeFileSync(file, good);
  const smoke = joinedDesk({
    ...{ profile: desk.profile, name: "Desk", vault: () => vault, readOnly: true },
    ...{ request: fetch, changed: () => {} },
  });
  expect(await smoke.request({ type: "status" }, async () => true)).toMatchObject({
    ...{ secure: false, at: { state: "none" } },
  });
});

test("a computer calls itself what its system does, without what comes after a dot", () => {
  for (const [host, name] of [
    ["studio.local", "studio"],
    ["DESKTOP-42", "DESKTOP-42"],
    ["", "This computer"],
    [".local", "This computer"],
    ["a".repeat(90), "a".repeat(60)],
    ["bad\u202ename", "This computer"],
  ])
    expect(calledHere(host ?? "")).toBe(name);
});

test("an address is read as people type it", () => {
  for (const [typed, address] of [
    [" hub.example.com ", "https://hub.example.com"],
    ["https://Hub.Example.com/", "https://hub.example.com"],
    ["https://hub.example.com:8443", "https://hub.example.com:8443"],
    ["http://127.0.0.1:8080", "http://127.0.0.1:8080"],
    ["http://localhost:8080/", "http://localhost:8080"],
    ["http://hub.example.com", undefined],
    ["https://me:secret@hub.example.com", undefined],
    ["https://hub.example.com/?a=1", undefined],
    ["https://hub.example.com/#a", undefined],
    ["https://hub.example.com/hub", undefined],
    ["file:///etc", undefined],
    ["javascript:alert(1)", undefined],
    ["two words", undefined],
    ["https://", undefined],
  ])
    expect([typed, serverAddress(typed ?? "")]).toEqual([typed, address]);
});

/** The keys of agents in the cloud, from the same window (B105, A05, A06, ADR 0096). */
const making = (more: object = {}) =>
  ({
    ...{ type: "makeKey", name: "Night shift", level: "work", projects: ["p-shed"] },
    ...{ until: dayIn(usualDays, Date.now() + ahead), connector: false },
    ...more,
  }) as Extract<ServerRequest, { type: "makeKey" }>;
/** Two projects are on the server, and one of them on this computer too. */
async function withProjects(more: Partial<JoinedOptions> = {}) {
  const desk = await first("Desk", {
    title: (id) => (id === "p-shed" ? "Shed" : undefined),
    names: () => ["Builder"],
    ...more,
  });
  for (const id of ["p-shed", "p-cabin"]) isThere(stores.access, id);
  joined(await desk.ask({ type: "check" }));
  return desk;
}
const enters = (key: string, project: string | null = null) =>
  stores.access.keys.enter(hashOf(key), project, null, Date.now() + ahead);

test("a key is made after Hub's own question, is in one answer, and works on the server", async () => {
  const desk = await withProjects();
  expect(joined(await desk.ask({ type: "status" })).projects).toEqual(["p-cabin", "p-shed"]);
  desk.asked.length = 0;
  desk.says(false);
  const no = await desk.ask(making());
  expect([no.made, no.stop, joined(no).agents]).toEqual([undefined, undefined, []]);
  desk.says(true);
  const state = await desk.ask(making({ projects: ["p-shed", "p-cabin"], level: "coordinate" }));
  const { made } = state;
  expect(made?.key).toMatch(/^hub_[A-Za-z0-9_-]{43}$/);
  const key = made?.key ?? "";
  expect(desk.asked[1]).toEqual({
    message: "Make a key for “Night shift”?",
    detail: expect.stringContaining(
      "read everything, work on issues, give work to others and close it in “Shed” and one project that isn't on this computer, until the end of ",
    ),
    yes: "Make the key",
  });
  const [one] = joined(state).agents;
  expect(one).toMatchObject({
    ...{ id: made?.id, name: "Night shift", level: "coordinate", by: joined(state).key },
    projects: ["p-shed", "p-cabin"],
  });
  // It's new until the window says that it was shown.
  expect(joined(state).freshAgents).toEqual([one?.id]);
  const seen = await desk.ask({ type: "seen", keys: [], agents: [one?.id ?? ""] });
  expect(joined(seen).freshAgents).toEqual([]);
  expect(enters(key, "p-shed")).toMatchObject({ ok: true, agent: { name: "Night shift" } });
  // No later answer has it, no file has it, and it never went to the server.
  for (const type of ["status", "check"] as const) {
    const later = await desk.ask({ type });
    expect(later.made).toBeUndefined();
    expect(JSON.stringify(later)).not.toContain(key);
    expect(joined(later).agents).toHaveLength(1);
  }
  desk.again();
  expect(readFileSync(join(desk.profile, "server.sealed.json"), "utf8")).not.toContain(key);
  expect(readFileSync(join(dir, "server", "access.sqlite")).includes(key)).toBe(false);
  expect(desk.bodies.join("\n")).not.toContain(key);
  expect(desk.bodies.join("\n")).toContain(hashOf(key));
});

test("a key ends with its last day, by this computer's calendar", async () => {
  const desk = await withProjects();
  const today = await desk.ask(making({ until: dayIn(0, Date.now()) }));
  const [one] = joined(today).agents;
  const midnight = new Date();
  midnight.setHours(24, 0, 0, 0);
  expect(one?.ends).toBe(midnight.getTime());
  expect(one && lastDay(one)).toBe(dayOf(Date.now()));
  desk.asked.length = 0;
  expect((await desk.ask(making({ name: "Late", until: dayIn(-1, Date.now()) }))).stop).toBe(
    "keyEnds",
  );
  expect(desk.asked).toEqual([]);
  // How far ahead it can be is the server's to say.
  expect((await desk.ask(making({ name: "Late", until: dayIn(400, Date.now()) }))).stop).toBe(
    "keyEnds",
  );
  expect((await desk.ask(making({ name: "Year", until: dayIn(mostDays, Date.now()) }))).stop).toBe(
    undefined,
  );
  const sent = making({ name: "Never", until: "2027-02-30" });
  await expect(desk.ask(sent)).rejects.toThrow("Invalid request");
});

test("no two agents have one name, on this computer or in the cloud", async () => {
  const desk = await withProjects();
  expect((await desk.ask(making())).made).toBeDefined();
  desk.asked.length = 0;
  for (const name of ["Night shift", "night  SHIFT", "Ｎight shift", "BUILDER"])
    expect((await desk.ask(making({ name }))).stop).toBe("keyNamed");
  expect(desk.asked).toEqual([]);
  expect(desk.names()).toEqual(["Night shift"]);
  // Another computer hears it from the server, which knows of more.
  const laptop = await letIn(desk, "Laptop");
  await desk.ask(making({ name: "Second" }));
  expect((await laptop.ask(making({ name: "Second" }))).stop).toBe("keyNamed");
  expect(serverWords("keyNamed")).toBe(
    "Another agent has that name already. Choose a different one.",
  );
  // Nor does one have a name that others take for the owner or for Hub.
  desk.asked.length = 0;
  for (const name of ["Owner", "Hub", "you"])
    expect((await desk.ask(making({ name }))).stop).toBe("keyMisleads");
  expect(desk.asked).toEqual([]);
});

test("a key replaces another one in a single step, with the same name", async () => {
  const desk = await withProjects();
  const old = (await desk.ask(making())).made;
  desk.asked.length = 0;
  const next = await desk.ask(making({ replaces: old?.id }));
  expect(desk.asked[0]).toMatchObject({
    message: "Replace the key of “Night shift”?",
    detail: expect.stringContaining("The key it has now stops working right away."),
  });
  expect(enters(old?.key ?? "")).toMatchObject({ ok: false, status: 401 });
  expect(enters(next.made?.key ?? "")).toMatchObject({ ok: true });
  const shown = joined(next).agents.map(({ id, ended }) => [id, ended !== undefined]);
  expect(shown).toEqual([
    [old?.id, true],
    [next.made?.id, false],
  ]);
  const checked = joined(await desk.ask({ type: "check" }));
  expect(checked.agents.map(({ ended }) => ended !== undefined).sort()).toEqual([false, true]);
  // One that is over can't be replaced, and nothing is asked.
  desk.asked.length = 0;
  expect((await desk.ask(making({ replaces: old?.id }))).stop).toBe("keyGone");
  expect(desk.asked).toEqual([]);
});

test("a key is revoked after a question, and its next call is refused", async () => {
  const desk = await withProjects();
  const { made } = await desk.ask(making());
  const id = made?.id ?? "";
  desk.says(false);
  expect(isGood(joined(await desk.ask({ type: "revokeKey", id })).agents[0] as AgentKey, 1)).toBe(
    true,
  );
  expect(enters(made?.key ?? "")).toMatchObject({ ok: true });
  desk.says(true);
  const [one] = joined(await desk.ask({ type: "revokeKey", id })).agents;
  expect(one).toMatchObject({ ended: expect.any(Number), endedBy: expect.any(String) });
  expect(enters(made?.key ?? "")).toMatchObject({ ok: false, status: 401 });
  expect((await desk.ask({ type: "revokeKey", id })).stop).toBe("keyGone");
  expect(desk.names()).toEqual([]);
  // Its name is free again.
  expect((await desk.ask(making())).made).toBeDefined();
});

test("a key that another computer made is new here until the owner says so", async () => {
  const desk = await withProjects();
  const before = await desk.ask(making({ name: "Before" }));
  await desk.ask({ type: "seen", keys: [], agents: [before.made?.id ?? ""] });
  const laptop = await letIn(desk, "Laptop");
  // What was there before a computer came is known to it.
  expect(joined(await laptop.ask({ type: "check" })).freshAgents).toEqual([]);
  const { made } = await laptop.ask(making({ name: "Later" }));
  const changes = desk.changes();
  await desk.look();
  expect(desk.changes()).toBe(changes + 1);
  await desk.look();
  expect(desk.changes()).toBe(changes + 1);
  const state = await desk.ask({ type: "status" });
  expect(newKeys(state).map(({ name }) => name)).toEqual(["Later"]);
  expect(newKeysText(newKeys(state), Date.now())).toBe(
    "“Later” has a new key for agents in the cloud. If that wasn't you, revoke it under Agent access.",
  );
  // It counts as new also when it is over by now, since it could be used until then.
  await laptop.ask({ type: "revokeKey", id: made?.id ?? "" });
  const over = await desk.ask({ type: "check" });
  expect(newKeysText(newKeys(over), Date.now())).toBe(
    "“Later” had a key for agents in the cloud, but no longer does. If that wasn't you, check under Agent access which computer made it, and remove that computer.",
  );
  await desk.ask({ type: "seen", keys: [], agents: [made?.id ?? ""] });
  desk.again();
  expect(newKeys(await desk.ask({ type: "check" }))).toEqual([]);
});

test("removing a computer says that the keys it made go on, and they do", async () => {
  const desk = await withProjects();
  const laptop = await letIn(desk, "Laptop");
  const { made } = await laptop.ask(making({ name: "Later" }));
  const at = joined(await desk.ask({ type: "check" }));
  desk.asked.length = 0;
  const other = at.computers.find(({ name }) => name === "Laptop")?.key ?? "";
  const after = joined(await desk.ask({ type: "remove", key: other }));
  expect(desk.asked[0]?.detail).toContain(
    "An agent key that was made on it will keep working. If you no longer trust that computer, revoke that key under Agent access.",
  );
  expect(removePrompt("Laptop", 2).detail).toContain(
    "2 agent keys that were made on it will keep working",
  );
  expect(removePrompt("Laptop").detail).not.toContain("key");
  // It left by itself, so only this computer still has to know (PH-174).
  const left = removePrompt("Laptop", 1, undefined, true);
  expect(left.message).toBe("Remove “Laptop” from your computers?");
  expect(left.detail).toMatch(/^Your server says that it's no longer there\. .+ will keep working/);
  expect(left.detail).not.toContain("send or receive any changes");
  const only = { moved: ["Garden shed"], unnamed: 0, lone: [] as string[] };
  const lost = " Your other computers don't have the changes made in";
  expect(removePrompt("Laptop", 0, only).detail).toMatch(
    new RegExp(`^“Garden shed” was moved to that computer\\.${lost} it .* move this project back`),
  );
  const both = { ...only, unnamed: 2, lone: ["Kite", "Boat"] };
  const [moved, lone, last] = removePrompt("Laptop", 0, both).detail.split("\n\n");
  expect(moved).toMatch(
    new RegExp(
      `^“Garden shed” and 2 projects that aren't on this computer were moved .*${lost} them`,
    ),
  );
  expect(lone).toBe(
    "As far as Hub knows, none of your other computers has a copy of “Kite” and “Boat”. They stay on the server, and you can still get a copy of them here.",
  );
  expect(last).toContain("it can't send or receive any changes");
  expect(enters(made?.key ?? "")).toMatchObject({ ok: true });
  const [one] = after.agents;
  const line = one && aboutKey(one, new Map(), { mine: at.key, ...after }, Date.now());
  expect(line).toContain("on “Laptop”, which has since been removed.");
  // The one that was removed makes none, and forgets what it knew of those.
  const gone = await laptop.ask(making({ name: "Last" }));
  expect([gone.at.state, gone.made]).toEqual(["removed", undefined]);
  expect(readFileSync(join(laptop.profile, "server.sealed.json"), "utf8")).not.toContain("Later");
});

test("what came while this computer was out is new once it's in again", async () => {
  const desk = await withProjects();
  const { made } = await desk.ask(making({ name: "Known" }));
  await desk.ask({ type: "seen", keys: [], agents: [made?.id ?? ""] });
  const laptop = await letIn(desk, "Laptop");
  joined(await desk.ask({ type: "check" }));
  // Whoever has the laptop throws the desk out, makes a key and lets another computer in.
  const { key } = joined(await desk.ask({ type: "status" }));
  joined(await laptop.ask({ type: "remove", key }));
  joined(await laptop.ask(making({ name: "Thief" })));
  await letIn(laptop, "Other");
  expect((await desk.ask({ type: "check" })).at.state).toBe("removed");
  // To give up on joining again forgets nothing either.
  waiting(await desk.join());
  expect((await desk.ask({ type: "cancel" })).at).toMatchObject({ state: "removed" });
  const { code } = waiting(await desk.join());
  desk.again();
  joined(await laptop.ask({ type: "approve", code }));
  const back = await desk.ask({ type: "check" });
  expect(newKeys(back).map(({ name }) => name)).toEqual(["Thief"]);
  expect(newComputers(back).map(({ name }) => name)).toEqual(["Other"]);
  // One that forgot the server knows nothing any more, as at its first time.
  await desk.ask({ type: "leave" });
  joined(await laptop.ask({ type: "approve", code: waiting(await desk.join()).code }));
  expect(newKeys(await desk.ask({ type: "check" }))).toEqual([]);
});

test("the end of the host's day and too many who ask are said as what they are", async () => {
  let instead: (() => Response) | undefined;
  const request: typeof fetch = async (to, init) => instead?.() ?? fetch(to, init);
  const desk = await withProjects({ request });
  const no = (status: number, more: object) => () =>
    Response.json({ ok: false, why: "", ...more }, { status });
  instead = no(503, { reason: "today", until: Date.now() + 5 * 3_600_000 - 90_000 });
  const today = await desk.ask(making());
  expect(today).toMatchObject({ stop: "today", minutes: 299, at: { state: "joined" } });
  expect(serverWords("today", today.minutes)).toBe(
    "You've reached today's free limit on Cloudflare. Try again in about 5 hours.",
  );
  expect(serverWords("today", 20)).toContain("Try again in an hour or two.");
  instead = no(409, { reason: "crowded" });
  expect(await hub("Laptop", { request }).join()).toMatchObject({ stop: "crowded" });
  instead = undefined;
  expect((await desk.ask(making())).made).toBeDefined();
});

test("a key whose answer got lost is the same one when the owner tries again", async () => {
  const failed = { ok: false, reason: "internal", why: "Something went wrong here." };
  const ways: [string, () => Response][] = [
    [
      "offline",
      () => {
        throw Error("The connection broke");
      },
    ],
    // The server kept it, and failed after that. The host does the same with a page of its own.
    ["unclear", () => Response.json(failed, { status: 500 })],
    ["strange", () => new Response("<h1>Error 1101</h1>", { status: 500 })],
  ];
  for (const [i, [stop, instead]] of ways.entries()) {
    let lose = false;
    const desk = await withProjects({
      request: async (to, init) => {
        const reply = await fetch(to, init);
        return lose && String(to).endsWith("/v1/keys") ? instead() : reply;
      },
    });
    lose = true;
    const name = `Night shift ${i}`;
    const first = await desk.ask(making({ name }));
    expect([first.stop, first.made]).toEqual([stop, undefined]);
    lose = false;
    // It is on the server, and nobody has it. Hub's list shows it in the meantime.
    expect(newKeys(await desk.ask({ type: "check" })).map((one) => one.name)).toEqual([name]);
    const again = await desk.ask(making({ name }));
    expect(again.made?.key).toBeDefined();
    expect(enters(again.made?.key ?? "")).toMatchObject({ ok: true });
    // There is one of it, on both sides. The ones before were revoked.
    const good = ({ ended }: { ended?: number | undefined }) => ended === undefined;
    const [one, ...more] = joined(again).agents.filter(good);
    expect([one?.id, more]).toEqual([again.made?.id, []]);
    expect(stores.access.keys.list(Date.now()).filter(good)).toHaveLength(1);
    // Once it's there, the name really is taken.
    expect((await desk.ask(making({ name }))).stop).toBe("keyNamed");
    await desk.ask({ type: "revokeKey", id: one?.id ?? "" });
    await desk.ask({ type: "leave" });
  }
});

test("a name isn't taken by a key that nobody ever saw", async () => {
  let lose = false;
  const desk = await withProjects({
    request: async (to, init) => {
      const reply = await fetch(to, init);
      if (lose && String(to).endsWith("/v1/keys")) throw Error("The connection broke");
      return reply;
    },
  });
  const gets = async (name: string, more: object = {}) => desk.ask(making({ name, ...more }));
  const loses = async (name: string) => {
    lose = true;
    expect((await gets(name)).stop).toBe("offline");
    lose = false;
  };
  const inForce = () => stores.access.keys.list(Date.now()).filter((one) => !one.ended);
  // Hub was closed since, or made another key, or both. Then it's another key, and the lost one is over.
  await loses("Night shift");
  desk.again();
  const first = await gets("Night shift");
  expect(enters(first.made?.key ?? "")).toMatchObject({ ok: true });
  expect(inForce().map(({ id }) => id)).toEqual([first.made?.id]);
  await loses("Day shift");
  expect((await gets("Third")).made).toBeDefined();
  desk.again();
  // It has heard of it by itself in the meantime, and asks for other things than before.
  await desk.ask({ type: "check" });
  const second = await gets("day  shift", { level: "read" });
  expect(enters(second.made?.key ?? "")).toMatchObject({ ok: true });
  expect(inForce()).toHaveLength(3);
  const good = joined(second).agents.filter((one) => isGood(one, Date.now()));
  expect(good.map(({ name }) => name).sort()).toEqual(["Night shift", "Third", "day  shift"]);
  // One that was shown keeps its name, also before the window said so.
  for (const name of ["Night shift", "Day shift", "Third"])
    expect((await gets(name)).stop).toBe("keyNamed");
  // And so does one that another computer lost, since this one can't know that.
  const laptop = await letIn(desk, "Laptop");
  await loses("Late shift");
  expect((await laptop.ask(making({ name: "Late shift" }))).stop).toBe("keyNamed");
});

test("it stays the same key when something else stops the next try", async () => {
  let answers: (() => Response) | undefined;
  const desk = await withProjects({
    request: async (to, init) => {
      if (!answers || !String(to).endsWith("/v1/keys")) return fetch(to, init);
      const instead = answers;
      // The first one arrives, and only its answer gets lost. The second one doesn't even do that.
      if (instead === internal) await fetch(to, init);
      return instead();
    },
  });
  const said = (reason: string, status: number) => () =>
    Response.json({ ok: false, reason, why: "No.", now: Date.now() + 20 * 60_000 }, { status });
  const internal = said("internal", 500);
  answers = internal;
  expect((await desk.ask(making({ name: "Night shift" }))).stop).toBe("unclear");
  answers = said("clock", 401);
  expect((await desk.ask(making({ name: "Night shift" }))).stop).toBe("clock");
  answers = undefined;
  const again = await desk.ask(making({ name: "Night shift" }));
  expect(enters(again.made?.key ?? "")).toMatchObject({ ok: true });
  expect(stores.access.keys.list(Date.now())).toHaveLength(1);
});

test("a key that can't be kept in the list is shown all the same", async () => {
  const desk = await withProjects();
  // Nothing can be written where the file goes.
  mkdirSync(join(desk.profile, "server.sealed.json.tmp"));
  const state = await desk.ask(making());
  expect(state.made?.key).toBeDefined();
  expect(enters(state.made?.key ?? "")).toMatchObject({ ok: true });
});

test("a key for Claude's connectors works from their addresses alone", async () => {
  const desk = await withProjects();
  const state = await desk.ask(making({ connector: true }));
  expect(desk.asked.at(-1)?.detail).toContain("only from the addresses of Claude's connectors");
  const from = (address: string | null) =>
    stores.access.keys.enter(hashOf(state.made?.key ?? ""), null, address, Date.now()).ok;
  expect(["160.79.104.1", "160.79.111.255", "153.61.216.9"].map(from)).toEqual([true, true, true]);
  expect(["160.79.112.1", "8.8.8.8", "::1", null].map(from)).toEqual([false, false, false, false]);
  expect(aboutAt(joined(state))).toContain("only from Claude's connectors.");
  // A newer build may have chosen others, and Hub doesn't call those Claude's.
  const at = joined(state);
  const agents = at.agents.map((one) => ({ ...one, addresses: ["10.0.0.0/8"] }));
  expect(aboutAt({ ...at, agents })).toContain("only from certain addresses.");
});
const aboutAt = (at: ReturnType<typeof joined>) =>
  aboutKey(at.agents[0] as AgentKey, new Map(), { mine: at.key, ...at }, Date.now());

/** What a key gets and loses, from Hub's window (PH-181). */
const changing = (id: string | undefined, add: string[], remove: string[] = []) => ({
  type: "changeKeys" as const,
  keys: [id ?? ""],
  add,
  remove,
});
const titles = new Map([
  ["p-shed", "Shed"],
  ["p-cabin", "Cabin"],
]);
const changeLine = (state: ServerState) => changedKeysText(changedKeys(state), titles);
const ask = "If that wasn't you, look under Agent access at which computer did it, and remove that";
/** A key that was made on this computer and shown there. */
async function withKey(desk: Desk, more: object = {}) {
  const { made } = await desk.ask(making(more));
  await desk.ask({ type: "seen", keys: [], agents: [made?.id ?? ""] });
  desk.asked.length = 0;
  return { id: made?.id ?? "", key: made?.key ?? "" };
}
/** The desk has a key that the laptop knows. */
async function twoWithKey(more: Partial<JoinedOptions> = {}) {
  const desk = await withProjects(more);
  const made = await withKey(desk);
  const laptop = await letIn(desk, "Laptop", { title: (id) => titles.get(id) });
  joined(await desk.ask({ type: "check" }));
  return { desk, laptop, ...made };
}

test("a key gets a project after Hub's own question, and keeps all else", async () => {
  const desk = await withProjects();
  const { id, key } = await withKey(desk);
  const [before] = joined(await desk.ask({ type: "check" })).agents;
  desk.says(false);
  const sent = desk.sent.length;
  expect(joined(await desk.ask(changing(id, ["p-cabin"]))).agents).toEqual([before]);
  expect(desk.sent.slice(sent).filter((one) => one.startsWith("POST"))).toEqual([]);
  const until = lastDay(before as AgentKey);
  expect(desk.asked).toEqual([
    {
      message: "Allow “Night shift” to access one project that isn't on this computer?",
      detail: `It gets access to one project that isn't on this computer. It can read everything, work on issues and write messages there until ${until}. What it reads there may go to its AI model.`,
      yes: "Allow access",
    },
  ]);
  expect(enters(key, "p-cabin")).toMatchObject({ ok: false, status: 404 });
  desk.says(true);
  const state = await desk.ask(changing(id, ["p-cabin"], ["p-shed"]));
  expect(desk.asked[1]).toMatchObject({
    ...{ message: "Change which projects “Night shift” has access to?", yes: "Change access" },
    detail: expect.stringMatching(
      /isn't on this computer\. .+\n\nIt loses access to “Shed” right away, but /,
    ),
  });
  // The same key, from its next call on, and nothing else about it is another.
  expect(state.stop).toBeUndefined();
  expect(joined(state).agents).toEqual([
    { ...before, projects: ["p-cabin"], last: expect.any(Number) },
  ]);
  expect(enters(key, "p-cabin")).toMatchObject({ ok: true });
  expect(enters(key, "p-shed")).toMatchObject({ ok: false, status: 404 });
  // The owner did it here, so there's nothing new to tell them, and the list says when it was.
  expect(changedKeys(state)).toEqual([]);
  expect(aboutAt(joined(state))).toMatch(/Its projects last changed on .+ on this computer\./);
  desk.again();
  await desk.look();
  expect(changedKeys(await desk.ask({ type: "status" }))).toEqual([]);
  // Asked for once more, it's as it should be, so nobody is asked and nothing goes out.
  const [asked, posts] = [desk.asked.length, desk.bodies.length];
  expect((await desk.ask(changing(id, ["p-cabin"], ["p-shed"]))).stop).toBeUndefined();
  expect([desk.asked.length, desk.bodies.length]).toEqual([asked, posts + 3]);
});

test("a change that another computer made to a key is new here until the owner says so", async () => {
  const { desk, laptop, id } = await twoWithKey();
  expect(changeLine(await desk.ask({ type: "status" }))).toBe("");
  joined(await laptop.ask(changing(id, ["p-cabin"], ["p-shed"])));
  expect(changedKeys(await laptop.ask({ type: "status" }))).toEqual([]);
  const changes = desk.changes();
  await desk.look();
  await desk.look();
  expect(desk.changes()).toBe(changes + 1);
  // It outlasts a start without a connection.
  desk.again();
  const state = await desk.ask({ type: "status" });
  expect(changeLine(state)).toBe(
    `“Night shift” got access to “Cabin” and lost access to “Shed”. ${ask} computer.`,
  );
  expect(aboutKey(joined(state).agents[0] as AgentKey, titles, ofAt(state), Date.now())).toMatch(
    /It got access to “Cabin” on .+ on “Laptop”\. It lost access to “Shed” on .+ on “Laptop”\./,
  );
  // It changes again while the owner reads that. What they say is about what they saw.
  const saw = seenKeys(state, [id]);
  ahead += 1_000;
  joined(await laptop.ask(changing(id, ["p-shed"])));
  await desk.look();
  await desk.ask({ type: "seen", keys: [], ...saw });
  const next = await desk.ask({ type: "status" });
  expect(changeLine(next)).toBe(`“Night shift” got access to “Shed”. ${ask} computer.`);
  await desk.ask({ type: "seen", keys: [], ...seenKeys(next, [id]) });
  desk.again();
  expect(changeLine(await desk.ask({ type: "check" }))).toBe("");
  // One that was undone at once shows as well, since the project could be read in between.
  ahead += 1_000;
  joined(await laptop.ask(changing(id, [], ["p-cabin"])));
  const [gone] = [seenKeys(await desk.ask({ type: "check" }), [id])];
  await desk.ask({ type: "seen", keys: [], ...gone });
  ahead += 1_000;
  joined(await laptop.ask(changing(id, ["p-cabin"])));
  ahead += 1_000;
  joined(await laptop.ask(changing(id, [], ["p-cabin"])));
  // Whoever has the laptop revokes the key as well, and that hides nothing.
  await laptop.ask({ type: "revokeKey", id });
  const undone = await desk.ask({ type: "check" });
  expect(changeLine(undone)).toBe(
    `“Night shift” had access to “Cabin” for a while. ${ask} computer.`,
  );
});
const ofAt = (state: ServerState) => {
  const at = joined(state);
  return { mine: at.key, computers: at.computers, changes: at.changes };
};

test("what this computer changes doesn't hide what another one did to the same key", async () => {
  const { desk, laptop, id } = await twoWithKey();
  isThere(stores.access, "p-boat");
  joined(await laptop.ask(changing(id, ["p-boat"])));
  // The desk hasn't heard of that as its owner gives the key another project.
  joined(await desk.ask(changing(id, ["p-cabin"])));
  const state = await desk.ask({ type: "check" });
  expect(changedKeys(state)).toMatchObject([{ got: ["p-boat"], lost: [], had: [] }]);
  expect(joined(state).agents[0]?.projects).toEqual(["p-shed", "p-boat", "p-cabin"]);
  // Nor when it asks for the very same.
  await desk.ask({ type: "seen", keys: [], ...seenKeys(state, [id]) });
  joined(await laptop.ask(changing(id, [], ["p-boat"])));
  desk.asked.length = 0;
  joined(await desk.ask(changing(id, [], ["p-boat"])));
  expect(desk.asked).toEqual([]);
  expect(changedKeys(await desk.ask({ type: "status" }))).toMatchObject([{ lost: ["p-boat"] }]);
});

test("the same change on two computers at once still shows who was first", async () => {
  let meanwhile = async () => {};
  const { desk, laptop, id } = await twoWithKey({
    request: async (to, init) => {
      if (String(to).endsWith("/keys/projects")) await meanwhile();
      return fetch(to, init);
    },
  });
  desk.asked.length = 0;
  meanwhile = async () => void joined(await laptop.ask(changing(id, ["p-cabin"])));
  const state = await desk.ask(changing(id, ["p-cabin"]));
  expect([state.stop, desk.asked.length]).toEqual([undefined, 1]);
  expect(changedKeys(state)).toMatchObject([{ got: ["p-cabin"] }]);
});

test("what changed about a key while this computer was out is new once it's in again", async () => {
  const { desk, laptop, id } = await twoWithKey();
  const { key } = joined(await desk.ask({ type: "status" }));
  joined(await laptop.ask({ type: "remove", key }));
  joined(await laptop.ask(changing(id, ["p-cabin"])));
  expect((await desk.ask({ type: "check" })).at.state).toBe("removed");
  const { code } = waiting(await desk.join());
  joined(await laptop.ask({ type: "approve", code }));
  const state = await desk.ask({ type: "check" });
  expect(changeLine(state)).toContain("“Night shift” got access to “Cabin”.");
  // A computer that comes for the first time knows of all that was there before.
  const third = await letIn(laptop, "Third");
  expect(changedKeys(await third.ask({ type: "status" }))).toEqual([]);
  // Nothing of it stays on one that leaves.
  joined(await third.ask({ type: "check" }));
  expect((await third.ask({ type: "leave" })).at.state).toBe("none");
  expect(third.files()).toEqual([]);
});

test("a file with changes that doesn't read shows them once more and hides none", async () => {
  const { desk, laptop, id } = await twoWithKey();
  joined(await laptop.ask(changing(id, ["p-cabin"])));
  const state = await desk.ask({ type: "check" });
  await desk.ask({ type: "seen", keys: [], ...seenKeys(state, [id]) });
  expect(changeLine(await desk.ask({ type: "check" }))).toBe("");
  writeFileSync(join(desk.profile, "server.keys.json"), "{}");
  expect(joined(await desk.ask({ type: "status" })).changes).toBeUndefined();
  expect(changeLine(await desk.ask({ type: "check" }))).toContain("got access to “Cabin”");
});

test("what another computer just did to a key comes first, before the owner changes the same or replaces it", async () => {
  const { desk, laptop, id } = await twoWithKey();
  joined(await laptop.ask(changing(id, ["p-cabin"])));
  joined(await laptop.ask(changing(id, [], ["p-cabin"])));
  desk.asked.length = 0;
  // The desk hasn't looked since. Its own change would hide that the key had the project for a while.
  const stopped = await desk.ask(changing(id, ["p-cabin"]));
  expect([stopped.stop, desk.asked]).toEqual(["keyMoved", []]);
  expect(changeLine(stopped)).toContain("“Night shift” had access to “Cabin” for a while.");
  // Once they were told, the same goes through.
  expect((await desk.ask(changing(id, ["p-cabin"]))).stop).toBeUndefined();
  // A project that was taken from it elsewhere doesn't come back with a new key.
  joined(await laptop.ask({ type: "check" }));
  expect((await laptop.ask(changing(id, [], ["p-cabin"]))).stop).toBeUndefined();
  const at = joined(await desk.ask({ type: "status" }));
  const one = at.agents.find((agent) => agent.id === id);
  expect(one?.projects).toEqual(["p-shed", "p-cabin"]);
  desk.asked.length = 0;
  const again = (projects: string[] = []) =>
    desk.ask({ ...making({ name: one?.name, projects }), replaces: id } as ServerRequest);
  const kept = await again(one?.projects);
  expect([kept.stop, kept.made, desk.asked]).toEqual(["keyMoved", undefined, []]);
  const now = joined(kept).agents.find((agent) => agent.id === id)?.projects;
  expect(now).toEqual(["p-shed"]);
  const { made } = await again(now);
  expect(enters(made?.key ?? "", "p-shed").ok).toBe(true);
  expect(enters(made?.key ?? "", "p-cabin").ok).toBe(false);
});

test("a project that is taken from a key while it's replaced doesn't come back with the new one", async () => {
  let cut = false;
  const { desk, laptop, id } = await twoWithKey({
    request: (to, init) => {
      if (cut && init?.method === "POST") throw new TypeError("fetch failed");
      return fetch(to, init);
    },
  });
  const both = ["p-shed", "p-cabin"];
  const renew = (projects = both) =>
    desk.ask({ ...making({ projects }), replaces: id } as ServerRequest);
  joined(await laptop.ask(changing(id, ["p-cabin"])));
  joined(await desk.ask({ type: "check" }));
  // The owner says yes here just after they took it away there.
  desk.meanwhile(() => laptop.ask(changing(id, [], ["p-cabin"])));
  const during = await renew();
  expect([during.stop, during.made]).toEqual(["keyMoved", undefined]);
  desk.meanwhile();
  // The same after a first try that never got to the server.
  joined(await laptop.ask(changing(id, ["p-cabin"])));
  joined(await desk.ask({ type: "check" }));
  cut = true;
  expect((await renew()).made).toBeUndefined();
  cut = false;
  joined(await laptop.ask(changing(id, [], ["p-cabin"])));
  desk.asked.length = 0;
  const after = await renew();
  expect([after.stop, after.made, desk.asked]).toEqual(["keyMoved", undefined, []]);
  // The question names the key that stops working, whatever the page calls it.
  for (const other of [{ name: "Harmless helper" }, { level: "coordinate" }]) {
    const cmd = { ...making({ projects: ["p-shed"] }), replaces: id, ...other } as ServerRequest;
    const said = await desk.ask(cmd);
    expect([said.stop, said.made, desk.asked]).toEqual(["keyMoved", undefined, []]);
  }
  const { made } = await renew(["p-shed"]);
  expect(enters(made?.key ?? "", "p-shed").ok).toBe(true);
  expect(enters(made?.key ?? "", "p-cabin").ok).toBe(false);
});

test("a server from before this says so, and nobody is asked for nothing", async () => {
  let old = true;
  /** What such a server says to each of the two addresses. */
  const request: typeof fetch = async (to, init) => {
    const { pathname } = new URL(String(to));
    if (old && pathname === "/v1/keys/projects")
      return Response.json(
        { ok: false, reason: "unavailable", why: "There's nothing at this address." },
        { status: 404 },
      );
    const reply = await fetch(to, init);
    if (!old || pathname !== "/v1/keys" || init?.method !== "GET") return reply;
    const { changes: _, ...rest } = await reply.json();
    return Response.json(rest);
  };
  const desk = await withProjects({ request });
  expect(desk.files()).toEqual(["server.sealed.json"]);
  const { id, key } = await withKey(desk);
  const said = await desk.ask(changing(id, ["p-cabin"]));
  expect([said.stop, desk.asked]).toEqual(["keyOlder", []]);
  expect(serverWords("keyOlder")).toContain("needs a newer version of Hub");
  expect(joined(said).changes).toBeUndefined();
  // Everything else goes on as before.
  expect(joined(said).agents).toMatchObject([{ id, projects: ["p-shed"] }]);
  expect(enters(key, "p-shed")).toMatchObject({ ok: true });
  old = false;
  expect(joined(await desk.ask({ type: "check" })).changes).toEqual([]);
  expect((await desk.ask(changing(id, ["p-cabin"]))).stop).toBeUndefined();
  // It was put back to the older one: what it says is told, and what is known stays.
  old = true;
  const back = await desk.ask({ type: "check" });
  expect([joined(back).changes, changedKeys(back)]).toEqual([undefined, []]);
  old = false;
  expect(changedKeys(await desk.ask({ type: "check" }))).toEqual([]);
});

test("a change whose answer got lost is done once, and Hub says that it is", async () => {
  let lost = true;
  const desk = await withProjects({
    request: async (to, init) => {
      const reply = await fetch(to, init);
      if (lost && String(to).endsWith("/keys/projects")) throw new TypeError("fetch failed");
      return reply;
    },
  });
  const { id, key } = await withKey(desk);
  expect((await desk.ask(changing(id, ["p-cabin"]))).stop).toBe("offline");
  expect(enters(key, "p-cabin")).toMatchObject({ ok: true });
  // The same again at once: it was this computer, so nothing stops the owner.
  expect((await desk.ask(changing(id, ["p-cabin"]))).stop).toBeUndefined();
  // Nobody here knows that it worked, so it shows like any other.
  const state = await desk.ask({ type: "check" });
  expect(changedKeys(state)).toMatchObject([{ got: ["p-cabin"] }]);
  lost = false;
  desk.asked.length = 0;
  expect((await desk.ask(changing(id, ["p-cabin"]))).stop).toBeUndefined();
  expect(desk.asked).toEqual([]);
});

test("a key keeps a project, gets none that isn't there, and isn't changed once it's over", async () => {
  const desk = await withProjects();
  const { id } = await withKey(desk);
  expect((await desk.ask(changing(id, [], ["p-shed"]))).stop).toBe("keyNone");
  expect(desk.asked).toEqual([]);
  expect((await desk.ask(changing(id, ["nowhere"]))).stop).toBe("keyProjects");
  for (const stop of ["keyNone", "keyFull", "keyChanges", "keyOlder", "keyMoved"] as const)
    expect(serverWords(stop)).toMatch(/^[A-Z].+\.$/);
  await desk.ask({ type: "revokeKey", id });
  desk.asked.length = 0;
  for (const one of [id, `key-${crypto.randomUUID()}`])
    expect((await desk.ask(changing(one, ["p-cabin"]))).stop).toBe("keyGone");
  expect(desk.asked).toEqual([]);
});

test("one step gives several keys the same project, and each keeps its level", async () => {
  const desk = await withProjects({ title: (id) => titles.get(id) });
  const [a, b] = [
    await withKey(desk),
    await withKey(desk, { name: "Reader", level: "read", projects: ["p-shed", "p-cabin"] }),
  ];
  const c = await withKey(desk, { name: "Checker", level: "read" });
  const cmd = changing(a.id, ["p-cabin"]);
  const state = await desk.ask({ ...cmd, keys: [a.id, b.id, c.id] });
  // The one that has it already isn't in the question.
  expect(desk.asked).toHaveLength(1);
  expect(desk.asked[0]?.message).toBe("Allow 2 agents to access “Cabin”?");
  expect(desk.asked[0]?.detail).toMatch(
    /^“Night shift” can read everything, work on .+\n“Checker” can read everything there until .+\n\nWhat they read there/,
  );
  for (const { key } of [a, b, c]) expect(enters(key, "p-cabin")).toMatchObject({ ok: true });
  expect(joined(state).agents.map(({ level }) => level)).toEqual(["work", "read", "read"]);
  // More than one project at once is for one key, whose question names them all.
  for (const more of [
    { add: ["p-cabin", "p-shed"] },
    { remove: ["p-shed"] },
    { add: [], remove: ["p-shed"] },
    { keys: [a.id, a.id] },
  ])
    expect(serverRequest.safeParse({ ...cmd, keys: [a.id, c.id], ...more }).success).toBe(false);
  const none = { titles: [], others: 0 };
  const less = accessPrompt([joined(state).agents[0] as AgentKey], none, {
    ...{ titles: ["Shed"], others: 1 },
  });
  expect(less).toMatchObject({
    message: "Stop “Night shift” from accessing 2 projects?",
    detail: expect.stringMatching(
      /^It loses access to “Shed” and one project that isn't on this computer right away/,
    ),
    yes: "Remove access",
  });
});

test("removing a computer names the keys that got a project there too", async () => {
  const { desk, laptop, id } = await twoWithKey();
  joined(await laptop.ask(changing(id, ["p-cabin"])));
  const at = joined(await desk.ask({ type: "check" }));
  desk.asked.length = 0;
  desk.says(false);
  const other = at.computers.find(({ name }) => name === "Laptop")?.key ?? "";
  await desk.ask({ type: "remove", key: other });
  expect(desk.asked[0]?.detail).toContain(
    "An agent key that was made or changed on it will keep working.",
  );
  // Once the project is gone from the key again, nothing of that is left.
  desk.says(true);
  joined(await desk.ask(changing(id, [], ["p-cabin"])));
  desk.asked.length = 0;
  desk.says(false);
  await desk.ask({ type: "remove", key: other });
  expect(desk.asked[0]?.detail).not.toContain("keep working");
});

test("several changed keys are named together where the same happened to them", () => {
  const agent = (name: string) => ({ name }) as AgentKey;
  const got = { got: ["p-cabin"], lost: [], had: [] };
  const two = [
    { agent: agent("Night shift"), ...got },
    { agent: agent("Reader"), ...got },
  ];
  expect(changedKeysText(two, titles)).toBe(
    `“Night shift” and “Reader” got access to “Cabin”. ${ask} computer.`,
  );
  const other = { agent: agent("Checker"), got: [], lost: ["p-shed"], had: [] };
  expect(changedKeysText([...two, other], titles)).toBe(
    `The projects of “Night shift”, “Reader” and 1 more were changed. ${ask} computer.`,
  );
});

test("only the window of a computer that joined makes and revokes keys", async () => {
  const desk = await withProjects();
  const { made } = await desk.ask(making());
  const file = readFileSync(join(desk.profile, "server.sealed.json"));
  const hidden = hub("Desk", { readOnly: true });
  writeFileSync(join(hidden.profile, "server.sealed.json"), file);
  const none = hub("Other");
  for (const one of [hidden, none])
    for (const cmd of [
      making({ name: "X" }),
      { type: "revokeKey", id: made?.id ?? "" } as const,
      changing(made?.id, ["p-cabin"]),
    ]) {
      const state = await one.ask(cmd);
      expect([state.at.state, state.made]).toEqual(["none", undefined]);
      expect(one.sent).toEqual([]);
      expect(one.asked).toEqual([]);
    }
  expect(hidden.names()).toEqual([]);
  // No client method leads to any of it.
  const methods = readFileSync(
    join(import.meta.dirname, "../packages/contracts/clients.ts"),
    "utf8",
  );
  expect(methods).not.toMatch(/makeKey|revokeKey|changeKeys/);
});

test("each app is told where the key goes, how to check it and how to replace it", () => {
  const key = newAgentKey();
  const hosts = cloudHosts("https://hub.example.com", key);
  const without = cloudHosts("https://hub.example.com", undefined);
  for (const [i, { id, tried, steps, setup, check, replace }] of hosts.entries()) {
    for (const text of [tried, ...steps, check, replace]) expect(text).toMatch(/^[A-Z].*\.$/);
    expect(setup?.text.includes(key)).toBe(!!setup?.secret);
    expect(JSON.stringify(without[i])).not.toContain("hub_");
    expect([id, without[i]?.setup?.text.includes(keyGap)]).toEqual([id, !!setup?.secret]);
    // Nobody has to guess whether somebody went through it, or how old it is.
    expect(tried).toMatch(/^Nobody has tried | last tried on [A-Z][a-z]+ \d+, \d{4}, /);
  }
  const text = (id: string) => hosts.find((one) => one.id === id)?.setup?.text ?? "";
  const url = "https://hub.example.com/mcp";
  expect(text("connector")).toBe(url);
  expect(JSON.parse(text("environment"))).toEqual({
    mcpServers: { "project-hub-cloud": { type: "http", url } },
  });
  expect(JSON.parse(text("antigravity"))).toEqual({
    mcpServers: {
      "project-hub-cloud": { serverUrl: url, headers: { Authorization: `Bearer ${key}` } },
    },
  });
  expect(text("claude-code")).toBe(
    `claude mcp add --transport http --scope user project-hub-cloud ${url} --header 'Authorization: Bearer \${PROJECT_HUB_KEY}'`,
  );
  expect(text("codex")).toBe(
    `[mcp_servers.project-hub-cloud]\nurl = "${url}"\nbearer_token_env_var = "PROJECT_HUB_KEY"`,
  );
  // Codex in the cloud has no field for a server, so the script of its environment tells it. The key is
  // a secret there, which has only a name in the script.
  expect(text("codex-cloud")).toContain(`\n\n${text("codex")}\nTOML\n`);
  expect(text("codex-cloud")).toMatch(/^#!\/usr\/bin\/env bash\n/);
  // Both take it from a variable, which no terminal remembers and which stays after a restart.
  const steps = (id: string) => hosts.find((one) => one.id === id)?.steps.join(" ") ?? "";
  expect(steps("claude-code")).toContain('"env": { "PROJECT_HUB_KEY": "the key" }');
  expect(steps("codex")).toContain("Don't type the key in a terminal");
  expect(steps("codex-cloud")).toContain("Enter PROJECT_HUB_KEY as the Key");
  expect(steps("codex-cloud")).toContain("hub.example.com under Allowed domains");
  expect(steps(connectorHost)).toContain("HTTP 403, continue anyway");
  expect(hosts.find(({ id }) => id === "claude-code")?.check).toContain("Failed to connect");
  const windows = cloudHosts("https://hub.example.com", key, "C:\\Hub\\Hub.exe");
  expect(windows.find(({ id }) => id === "antigravity")?.steps[0]).toContain("%USERPROFILE%");
  // The way that keeps these tools out of sessions on the computer comes first, and says so.
  expect(hosts[0]?.id).toBe("environment");
  expect(hosts[0]?.note).toContain("sessions on your computer don't get its tools");
  // The two ways that a session on the computer can meet as well say how to keep it out there.
  expect(hosts.filter(({ away }) => away).map(({ id }) => id)).toEqual([
    "environment",
    "connector",
  ]);
  const connector = hosts.find(({ id }) => id === "connector");
  expect(connector?.steps.join(" ")).toContain("project-hub-cloud as the name");
  expect(JSON.parse(connector?.away?.setup?.text ?? "")).toEqual({
    disableClaudeAiConnectors: true,
  });
  expect(connector?.away?.steps.join(" ")).toContain("~/.claude/settings.json");
  const onWindows = windows.find(({ id }) => id === "connector")?.away?.steps.join(" ");
  expect(onWindows).toContain("%USERPROFILE%\\.claude\\settings.json");
  // The apps that run on a computer are only for one without Hub.
  for (const id of ["claude-code", "codex", "antigravity"])
    expect(hosts.find((one) => one.id === id)?.note).toContain("a computer that doesn't have Hub");
  // An address with a port has only its host in the environment's list.
  const port = cloudHosts("https://hub.example.com:8443", key);
  expect(port.find(({ id }) => id === "environment")?.steps[1]).toContain(
    "Enter hub.example.com as",
  );
});
// On Windows `bash` can be the one of another system, and Codex runs this on Linux only.
test.skipIf(process.platform === "win32")(
  "the script for Codex in the cloud keeps its settings, and does nothing the second time",
  () => {
    const home = mkdtempSync(join(tmpdir(), "hub-codex-"));
    try {
      const at = (id: string) =>
        cloudHosts("https://hub.example.com", undefined).find((one) => one.id === id)?.setup?.text;
      mkdirSync(join(home, ".codex"));
      writeFileSync(join(home, ".codex", "config.toml"), "[features]\nx = true");
      const { CODEX_HOME: _, ...env } = process.env;
      for (const _ of [1, 2])
        execFileSync("bash", ["-eu", "-c", at("codex-cloud") ?? ""], {
          env: { ...env, HOME: home },
        });
      expect(readFileSync(join(home, ".codex", "config.toml"), "utf8")).toBe(
        `[features]\nx = true\n${at("codex")}\n`,
      );
    } finally {
      rmSync(home, { recursive: true });
    }
  },
);
