import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { event } from "../packages/contracts";
import { projectId, saying, shared as sharedIn } from "../packages/contracts/sync";
import { entryFrom } from "../packages/core/arriving";
import { inside, type Keeps, type Known, leftOut, outside } from "../packages/core/outside";
import { haveText, nothing, sayingText, sharedText, writtenText } from "../packages/core/synced";
import { newComputerKey, signedIt, signText } from "../packages/platform/signing";
import { computer, hub, onTop, shared } from "./server/fixtures/computer";
import { type Original, original } from "./server/fixtures/original";

/*
 * What an agent that didn't build the method for signatures found in it (B106, ADR 0098), on the
 * texts. Each test was written for how it was and now says how it is.
 */
let from: Original;
beforeEach(async () => {
  from = await original();
});
afterEach(() => from.close());
const read = (text: string) => {
  try {
    entryFrom(text, 2);
    return "taken";
  } catch (error) {
    return (error as Error).message.replace("Entry 2 ", "");
  }
};

test("X1 an entry has one way to be written", () => {
  from.issue("Door");
  const [, text = ""] = from.texts();
  const [json, kind] = ["isn't written as Hub writes it.", "isn't of a kind that is known here."];
  const tries: [string, string, string][] = [
    ["as it is", text, "taken"],
    ["a field twice", text.replace('{"', '{"revision":9,"'), json],
    ["a space", text.replace(":", ": "), json],
    ["1.0", text.replace('"revision":2', '"revision":2.0'), json],
    ["2e0", text.replace('"revision":2', '"revision":2e0'), json],
    ["an escaped letter", text.replace("Door", "\\u0044oor"), json],
    ["a field nobody knows", text.replace('{"', '{"mine":1,"'), kind],
    ["__proto__ with something", text.replace('{"', '{"__proto__":{"a":1},"'), kind],
    ["__proto__ with nothing", text.replace('{"', '{"__proto__":{},"'), kind],
    ["constructor", text.replace('{"', '{"constructor":{},"'), kind],
    ["the number of another", text.replace('"revision":2', '"revision":3'), "isn't the next one."],
    // These are texts that people can write. They count as they came, and nobody makes others of them.
    ["letters put together from two", text.replace("Door", "Do\u0308or"), "taken"],
    ["half a letter", text.replace("Door", "Door\\ud800"), "taken"],
  ];
  expect(tries.map(([name, one]) => [name, read(one)])).toEqual(
    tries.map(([name, , says]) => [name, says]),
  );
});

test("X2 the texts to sign can't be taken for one another", () => {
  const me = computer(newComputerKey());
  const to = onTop(nothing, ["a"]);
  const copy = { address: hub, id: "1", n: 1 };
  const list = (name: string) =>
    sayingText(hub, {
      ...{ by: me.key, n: 1, at: 1 },
      all: [{ kind: "trusts", about: me.key, name, at: 1 }],
    });
  const all = [
    writtenText(copy, "p", nothing, to, 1),
    writtenText(copy, "p", to, nothing, 1),
    writtenText(copy, 'p",0,"', nothing, to, 1),
    writtenText({ ...copy, id: '1","p' }, "p", nothing, to, 1),
    writtenText({ ...copy, n: 11 }, "p", nothing, to, 1),
    haveText(copy, "p", to),
    ...[list('x","y'), list("x")],
    sharedText(hub, { settings: shared(), before: "", key: me.key, at: 1 }),
  ];
  expect(new Set(all).size).toBe(all.length);
  const signature = signText(me, all[0] ?? "");
  for (const other of all.slice(1)) expect(signedIt(me.key, other, signature)).toBe(false);
  // Every one of them says for which server it is.
  for (const text of all) expect(text).toContain("hub.example");
});

test("X3 an object without fields and a list with nothing are two texts", () => {
  const text = (extra: unknown) => {
    const settings = { ...shared(), lists: { ...shared().lists, extra } } as never;
    return sharedText(hub, { settings, before: "", key: "k", at: 1 });
  };
  expect(text({})).not.toBe(text([]));
  expect(sharedIn.safeParse({ ...shared(), lists: [] }).success).toBe(false);
});

test("X4 a project can't have a name that JavaScript has a meaning for", () => {
  const me = computer();
  const to = JSON.stringify(onTop(nothing, ["a"]));
  const parsed = (id: string) => {
    const one = me.says(hub, 1, { kind: "removes", about: me.key, counts: {} });
    const text = JSON.stringify(one).replace(
      '"counts":{}',
      `"counts":{${JSON.stringify(id)}:${to}}`,
    );
    const { data } = saying.safeParse(JSON.parse(text));
    return data && Object.keys(data.all[0]?.counts ?? {});
  };
  // It isn't in what is read of it, so a signature that is over it fits nothing.
  expect([parsed("shed"), parsed("__proto__")]).toEqual([["shed"], []]);
  expect(projectId.safeParse("__proto__").success).toBe(false);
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
    keeps,
  };
  const stands = leftOut("aaaaaaaaaaaaaaaa");
  /** A review from the cloud whose build is that. */
  const review = (build: string) => {
    const id = from.issue("Door", { stage: "To do" });
    const as = [`key-${crypto.randomUUID()}/s1`, "Builder"] as const;
    from.work({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, ...as);
    const verify = { test: "Close the door", expected: "It shuts", build };
    from.work({ type: "review", id, note: "Ready", verify }, ...as);
    return event.parse(JSON.parse(from.texts().at(-1) ?? ""));
  };
  const buildIn = (entry: ReturnType<typeof review>) => JSON.stringify(entry.work);
  test("X5a stays where the path has no room, so that the computer can read the entry", () => {
    const came = review(`${"x".repeat(499 - stands.length)} ${stands}`);
    const here = inside(came, known);
    expect(here).toBe(came);
    expect(event.safeParse(here).success).toBe(true);
    // With room for it the path is there again.
    const short = inside(review(`See ${stands}`), known);
    expect(buildIn(short)).toContain(`See ${path}`);
    expect(event.safeParse(short).success).toBe(true);
  });
  test("X5b isn't always the same once it goes out again, so each text is kept as it came", () => {
    // The server keeps what an agent in the cloud wrote as it is, also with a path of its own in it.
    const sent = JSON.stringify(review(`see here ${stands}`)).replace("see here", "see /etc");
    const came = event.parse(JSON.parse(sent));
    const again = outside(inside(came, known), keeps);
    expect(JSON.stringify(again)).not.toBe(JSON.stringify(came));
  });
});

test("X6 a text with spaces around is taken as one, and its chain is over the text as it came", () => {
  from.issue("Door");
  const [first = "", text = ""] = from.texts();
  const wide = text.replace('"title":"Door"', '"title":" Door "');
  const entry = entryFrom(wide, 2);
  expect(entry.work && "item" in entry.work && entry.work.item.title).toBe("Door");
  expect(onTop(nothing, [first, wide]).chain).not.toBe(onTop(nothing, [first, text]).chain);
});
