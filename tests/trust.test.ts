import { describe, expect, test } from "vitest";
import type { Reached, Statement } from "../packages/contracts/sync";
import {
  isAt,
  markText,
  nothing,
  sharedText,
  statementText,
  writtenText,
} from "../packages/core/synced";
import { countsFrom, trustedBy } from "../packages/core/trust";
import {
  chained,
  codeFor,
  newComputerKey,
  signedBy,
  signedHeaders,
  signedIt,
  signText,
} from "../packages/platform/signing";

/*
 * Whose signature counts on a computer (B106, S08, ADR 0098): its own and those of the computers the
 * owner compared, one after the other. The server's word for a computer counts for nothing.
 */
const at = (revision: number, said = 0): Reached => ({
  ...{ revision, said },
  chain: revision ? chained("", `entry ${revision}`) : "",
  saidChain: said ? chained("", `message ${said}`) : "",
});
const [desk, laptop, tower, stranger] = ["desk", "laptop", "tower", "stranger"];
let time = 1;
const says = (kind: Statement["kind"], by: string, about: string, more: Partial<Statement> = {}) =>
  ({ kind, by, about, name: about, at: time++, signature: "", ...more }) as Statement;
const names = (me: string, all: Statement[]) => [...trustedBy(me, all).keys()].sort();

describe("the computers that count", () => {
  test("are this one and those it let in, one after the other", () => {
    const all = [says("trusts", desk, laptop), says("trusts", laptop, tower)];
    expect(names(desk, all)).toEqual([desk, laptop, tower]);
    // In whatever order the server gives them.
    expect(names(desk, [...all].reverse())).toEqual([desk, laptop, tower]);
    // The laptop hasn't said anything of the desk, so on it that one doesn't count yet.
    expect(names(laptop, all)).toEqual([laptop, tower]);
  });
  test("aren't those that only somebody else vouches for", () => {
    const all = [says("trusts", stranger, tower), says("trusts", stranger, desk)];
    expect(names(desk, all)).toEqual([desk]);
    expect(names(desk, [...all, says("removes", stranger, desk)])).toEqual([desk]);
  });
  test("are out once one of them says so, but for what they wrote before", () => {
    const counts = { shed: at(12, 3) };
    const all = [
      ...[says("trusts", desk, laptop), says("trusts", desk, tower)],
      says("removes", tower, laptop, { counts, vouched: [] }),
    ];
    const who = trustedBy(desk, all);
    const wrote = (key: string, revision: number, said = 0, project = "shed") =>
      countsFrom(who, project, { key, to: { revision, said } });
    expect([wrote(laptop, 12, 3), wrote(laptop, 13, 3), wrote(laptop, 12, 4)]).toEqual([
      ...[true, false, false],
    ]);
    expect(wrote(laptop, 1, 0, "another")).toBe(false);
    expect([wrote(tower, 99), wrote(desk, 99), wrote(stranger, 1)]).toEqual([true, true, false]);
  });
  test("don't come in through one that was removed, unless they were in by then", () => {
    const all = [
      ...[says("trusts", desk, laptop), says("trusts", laptop, tower)],
      says("removes", desk, laptop, { vouched: [tower] }),
      says("trusts", laptop, stranger),
    ];
    expect(names(desk, all)).toEqual([desk, laptop, tower]);
    // The same whoever comes first.
    expect(names(desk, [...all].reverse())).toEqual([desk, laptop, tower]);
  });
  test("are both out when two removed each other, on a third one", () => {
    const all = [
      ...[says("trusts", desk, laptop), says("trusts", desk, tower)],
      says("removes", laptop, tower, { counts: { shed: at(5) } }),
      says("removes", tower, laptop, { counts: { shed: at(4) } }),
    ];
    const who = trustedBy(desk, all);
    for (const [key, last] of [
      [laptop, 4],
      [tower, 5],
    ] as const) {
      expect(countsFrom(who, "shed", { key, to: { revision: last, said: 0 } })).toBe(true);
      expect(countsFrom(who, "shed", { key, to: { revision: last + 1, said: 0 } })).toBe(false);
    }
  });
  test("count up to the least that two say of one", () => {
    const all = [
      ...[says("trusts", desk, laptop), says("trusts", desk, tower)],
      says("removes", desk, laptop, { counts: { shed: at(9), barn: at(3) } }),
      says("removes", tower, laptop, { counts: { shed: at(7) } }),
    ];
    const who = trustedBy(desk, all);
    const wrote = (project: string, revision: number) =>
      countsFrom(who, project, { key: laptop, to: { revision, said: 0 } });
    expect([wrote("shed", 7), wrote("shed", 8), wrote("barn", 1)]).toEqual([true, false, false]);
  });
  test("leave this one in, whatever the others say of it", () => {
    const all = [says("trusts", desk, laptop), says("removes", laptop, desk)];
    expect(countsFrom(trustedBy(desk, all), "shed", { key: desk, to: at(50) })).toBe(true);
  });
});

describe("what a computer signs", () => {
  const pair = newComputerKey();
  test("counts for that text and that key alone", () => {
    const text = writtenText("shed", nothing, at(3));
    const signature = signText(pair, text);
    expect(signedIt(pair.key, text, signature)).toBe(true);
    expect(signedIt(newComputerKey().key, text, signature)).toBe(false);
    for (const other of [
      writtenText("barn", nothing, at(3)),
      writtenText("shed", at(1), at(3)),
      writtenText("shed", nothing, at(4)),
      writtenText("shed", nothing, { ...at(3), chain: at(4).chain }),
      writtenText("shed", nothing, { ...at(3), saidChain: at(4).chain }),
      `${text} `,
    ])
      expect(signedIt(pair.key, other, signature)).toBe(false);
    expect(signedIt("A".repeat(43), text, signature)).toBe(false);
    expect(signedIt("not a key", text, signature)).toBe(false);
  });
  test("is another text for each kind, and for each server", () => {
    const [a, b] = ["https://a.example", "https://b.example"];
    const one = { kind: "trusts", about: pair.key, name: "Desk", by: pair.key, at: 5 } as const;
    const settings = { n: 1, lists: {}, paused: false } as never;
    const mark = { key: pair.key, at: 5, projects: { shed: at(1) } };
    const all = [
      ...[statementText(a, one), statementText(b, one)],
      statementText(a, { ...one, kind: "removes" }),
      statementText(a, { ...one, kind: "removes", counts: {} }),
      statementText(a, { ...one, kind: "removes", vouched: [] }),
      ...[markText(a, mark), markText(b, mark), sharedText(a, settings, pair.key, 5)],
      writtenText("shed", nothing, at(1)),
    ];
    expect(new Set(all).size).toBe(all.length);
    // The server can give the projects in any order.
    const projects = { shed: at(1), barn: at(2) };
    const turned = { barn: at(2), shed: at(1) };
    expect(markText(a, { ...mark, projects })).toBe(markText(a, { ...mark, projects: turned }));
  });
  test("is never a request, nor the other way round", () => {
    const sending = { method: "GET", address: "https://a.example", path: "/v1/computers" };
    const headers = signedHeaders(pair, sending, new Uint8Array(), Date.now());
    const head = {
      ...{ key: pair.key, time: Number(headers["hub-time"]), once: String(headers["hub-once"]) },
      ...{ digest: String(headers["hub-digest"]), signature: String(headers["hub-signature"]) },
    };
    expect(signedBy(head, sending)).toBe(true);
    const text = writtenText("shed", nothing, at(1));
    expect(signedIt(pair.key, text, head.signature)).toBe(false);
    expect(signedBy({ ...head, signature: signText(pair, text) }, sending)).toBe(false);
    expect(codeFor(pair.key)).toMatch(/^.{4}-.{4}-.{4}$/);
  });
  test("says where a project is, and two that differ in one part aren't the same", () => {
    expect(isAt(at(3, 1), at(3, 1))).toBe(true);
    for (const more of [{ revision: 4 }, { chain: "x" }, { said: 2 }, { saidChain: "x" }])
      expect(isAt(at(3, 1), { ...at(3, 1), ...more })).toBe(false);
  });
});
