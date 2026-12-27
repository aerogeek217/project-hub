import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { entryIn } from "../apps/server/log";
import { event } from "../packages/contracts";
import { reached, shared as sharedIn, statement } from "../packages/contracts/sync";
import { inside, type Keeps, type Known, leftOut, outside } from "../packages/core/outside";
import { nothing, sharedText, statementText, writtenText } from "../packages/core/synced";
import { chained, newComputerKey, signedIt, signText } from "../packages/platform/signing";
import { computer, onTop, shared } from "./server/fixtures/computer";
import { type Original, original } from "./server/fixtures/original";

/* Check of B106's method at 8914fefd. Each test says what happens today, so it passes today. */
let from: Original;
beforeEach(async () => {
  from = await original();
});
afterEach(() => from.close());

describe("X1 an entry has one way to be written", () => {
  const tries = (text: string): [string, string][] => [
    ["a field twice", text.replace('{"', '{"revision":9,"')],
    ["a space", text.replace(":", ": ")],
    ["1.0", text.replace('"revision":2', '"revision":2.0')],
    ["2e0", text.replace('"revision":2', '"revision":2e0')],
    ["an escaped letter", text.replace("Door", "\\u0044oor")],
    ["a field nobody knows", text.replace('{"', '{"mine":1,"')],
    ["__proto__ with something", text.replace('{"', '{"__proto__":{"a":1},"')],
    ["__proto__ with nothing", text.replace('{"', '{"__proto__":{},"')],
    ["constructor", text.replace('{"', '{"constructor":{},"')],
    ["a mark that turns text", text.replace("Door", "Do\u202eor")],
    ["letters put together from two", text.replace("Door", "Do\u0308or")],
    ["half a letter", text.replace("Door", "Door\\ud800")],
    ["spaces around", text.replace("Door", " Door ")],
    ["the number of another", text.replace('"revision":2', '"revision":3')],
  ];
  test("the server takes only that", () => {
    from.issue("Door");
    const [, text = ""] = from.texts();
    const got = tries(text).map(([name, one]) => {
      expect(one, name).not.toBe(text);
      try {
        const read = entryIn(one, 2);
        return `${name}: taken, ${JSON.stringify(read) === one ? "the same" : "read as another text"}`;
      } catch (error) {
        return `${name}: ${(error as Error).message}`;
      }
    });
    console.log(got.join("\n"));
  });
});

test("X2 the texts to sign can't be taken for one another", () => {
  const me = computer(newComputerKey());
  const address = "https://hub.example";
  const to = onTop(nothing, ["a"]);
  const all = [
    writtenText("p", nothing, to),
    writtenText("p", to, nothing),
    writtenText('p",0,"', nothing, to),
    statementText(address, { kind: "trusts", about: me.key, name: 'x","y', by: me.key, at: 1 }),
    statementText(address, { kind: "trusts", about: me.key, name: "x", by: me.key, at: 1 }),
    sharedText(address, shared(), me.key, 1),
  ];
  expect(new Set(all).size).toBe(all.length);
  // Signatures are of one kind of text, and the key is part of Ed25519's own hash.
  const signature = signText(me, all[0] ?? "");
  for (const other of all.slice(1)) expect(signedIt(me.key, other, signature)).toBe(false);
  // The server isn't in the first of them, though it's in all others.
  expect(all[0]).not.toContain("hub.example");
  expect(writtenText.length).toBe(3);
});

test("X3 an object without fields and a list with nothing give the same text to sign", () => {
  const at = "https://hub.example";
  const lists = shared().lists as Record<string, unknown>;
  const one = sharedText(at, { ...shared(), lists: { ...lists, extra: {} } } as never, "k", 1);
  const two = sharedText(at, { ...shared(), lists: { ...lists, extra: [] } } as never, "k", 1);
  expect(one).toBe(two);
  // No use to anybody today, since each field of the contract is only one of the two.
  expect(sharedIn.safeParse({ ...shared(), lists: { ...lists, extra: [] } }).success).toBe(false);
});

test("X4 names of projects that JavaScript has a meaning for", () => {
  const to = onTop(nothing, ["a"]);
  const me = computer();
  const text = `{"kind":"removes","about":"${me.key}","name":"x","by":"${me.key}","at":1,"counts":{"__proto__":${JSON.stringify(to)}},"signature":"${"A".repeat(86)}"}`;
  const read = statement.safeParse(JSON.parse(text));
  console.log(
    `X4: __proto__ as a project: ${read.success ? JSON.stringify(Object.keys(read.data.counts ?? {})) : "refused"}`,
  );
  expect(reached.safeParse(to).success).toBe(true);
});

describe("X5 what stands for a path", () => {
  const home = ["", "Users", "sam"].join("/");
  const path = `${home}/${"deep/".repeat(20)}app.zip`;
  const keeps: Keeps = {
    alias: (a) => a,
    token: (t) => (t === path ? "aaaaaaaaaaaaaaaa" : "bbbbbbbbbbbbbbbb"),
    folders: [home],
  };
  const known: Known = {
    access: () => undefined,
    text: (t) => (t === "aaaaaaaaaaaaaaaa" ? path : undefined),
  };
  /** A review from the cloud whose build is that. */
  const review = (build: string) => {
    const id = from.issue("Door", { stage: "To do" });
    const as = [`key-${crypto.randomUUID()}/s1`, "Builder"] as const;
    from.work({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, ...as);
    const verify = { test: "Close the door", expected: "It shuts", build };
    from.work({ type: "review", id, note: "Ready", verify }, ...as);
    return event.parse(JSON.parse(from.texts().at(-1) ?? ""));
  };
  test("X5a from the cloud it makes an entry that the computer it stands for can't read", () => {
    const stands = leftOut("aaaaaaaaaaaaaaaa");
    const came = review(`${"x".repeat(499 - stands.length)} ${stands}`);
    expect(event.safeParse(came).success).toBe(true);
    const here = inside(came, known);
    const read = event.safeParse(here);
    expect(read.success).toBe(false);
    console.log(`X5a: ${read.error?.issues[0]?.message}`);
  });
  test("X5b what comes in and goes out again isn't always the text that was signed", () => {
    const came = review(`see /etc ${leftOut("aaaaaaaaaaaaaaaa")}`);
    const again = outside(inside(came, known), keeps);
    expect(JSON.stringify(again)).not.toBe(JSON.stringify(came));
    expect(chained("", JSON.stringify(again))).not.toBe(chained("", JSON.stringify(came)));
  });
});

test("X6 a text with spaces around is taken, and isn't what the contract makes of it", () => {
  from.issue("Door");
  const [, text = ""] = from.texts();
  const wide = text.replace('"title":"Door"', '"title":" Door "');
  expect(() => entryIn(wide, 2)).not.toThrow();
  expect(JSON.stringify(event.parse(JSON.parse(wide)))).not.toBe(wide);
});
