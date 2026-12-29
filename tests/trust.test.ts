import { describe, expect, test } from "vitest";
import type {
  Change,
  Numbered,
  Reached,
  Said,
  Saying,
  Shared,
  Statement,
} from "../packages/contracts/sync";
import { copiesIn, eachOf, limitIn, notIn, setNow } from "../packages/core/latest";
import { isPaused, samePause, together } from "../packages/core/pauses";
import {
  haveText,
  isAt,
  markText,
  nothing,
  sayingText,
  sharedText,
  writtenText,
} from "../packages/core/synced";
import {
  canBegin,
  chainOf,
  distrusted,
  fitting,
  type Given,
  heard,
  mostSaid,
  onTop,
  removing,
  type SettingsChain,
  type Settled,
  saidIn,
  settingsCame,
  settingsCount,
  settledOn,
  type Trusted,
  trustedBy,
  unlike,
  withheld,
} from "../packages/core/trust";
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
const [desk, laptop, tower, chair, stranger] = ["desk", "laptop", "tower", "chair", "stranger"];
let time = 1;
const says = (kind: Statement["kind"], by: string, about: string, more: Partial<Statement> = {}) =>
  ({ kind, by, about, name: about, at: time++, ...more }) as Statement;
/** The chains of a project that is as it was, for as far as whoever asks has it. */
const chains =
  (most = 1000) =>
  (to: { revision: number; said: number }) =>
    to.revision > most ? undefined : at(to.revision, to.said);
const counts = (
  who: ReadonlyMap<string, Trusted>,
  project: string,
  key: string,
  revision: number,
  said = 0,
) => distrusted(who, project, { key, to: { revision, said } }, chains()) ?? "counts";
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
    const all = [
      ...[says("trusts", desk, laptop), says("trusts", desk, tower)],
      says("removes", tower, laptop, { counts: { shed: at(12, 3) } }),
    ];
    const who = trustedBy(desk, all);
    expect([
      counts(who, "shed", laptop, 12, 3),
      counts(who, "shed", laptop, 13, 3),
      counts(who, "shed", laptop, 12, 4),
      counts(who, "another", laptop, 1),
    ]).toEqual(["counts", "removed", "removed", "removed"]);
    expect([counts(who, "shed", tower, 99), counts(who, "shed", desk, 99)]).toEqual([
      ...["counts", "counts"],
    ]);
    expect(counts(who, "shed", stranger, 1)).toBe("unknown");
  });
  test("don't count for another past, nor before the reader has got that far", () => {
    const who = trustedBy(desk, [
      says("trusts", desk, laptop),
      says("removes", desk, laptop, { counts: { shed: at(12, 3) } }),
    ]);
    const wrote = { key: laptop, to: { revision: 5, said: 0 } };
    expect(distrusted(who, "shed", wrote, chains(11))).toBe("behind");
    const other = () => ({ ...at(12, 3), chain: "another" });
    expect(distrusted(who, "shed", wrote, other)).toBe("changed");
    const messages = () => ({ ...at(12, 3), saidChain: "another" });
    expect(distrusted(who, "shed", wrote, messages)).toBe("changed");
  });
  test("don't come in through one that was removed, unless somebody else lets them in", () => {
    const all = [
      ...[says("trusts", desk, laptop), says("trusts", laptop, tower)],
      ...[says("trusts", laptop, stranger), says("removes", desk, laptop)],
    ];
    expect(names(desk, all)).toEqual([desk, laptop]);
    all.push(says("trusts", desk, tower));
    expect(names(desk, all)).toEqual([desk, laptop, tower]);
    expect(names(desk, [...all].reverse())).toEqual([desk, laptop, tower]);
  });
  test("are both out when two removed each other, on a third one", () => {
    const who = trustedBy(desk, [
      ...[says("trusts", desk, laptop), says("trusts", desk, tower)],
      says("removes", laptop, tower, { counts: { shed: at(5) } }),
      says("removes", tower, laptop, { counts: { shed: at(4) } }),
    ]);
    for (const [key, last] of [
      [laptop, 4],
      [tower, 5],
    ] as const) {
      expect(counts(who, "shed", key, last)).toBe("counts");
      expect(counts(who, "shed", key, last + 1)).toBe("removed");
    }
  });
  test("of two that removed each other, neither says what the owner decided or set last", () => {
    const lets = [says("trusts", desk, laptop), says("trusts", desk, tower)];
    const late = { ...at(50), decided: 9_000 };
    const last = { settings: { n: 7, hash: "made up" } };
    const all = [
      ...[...lets, says("removes", tower, laptop, { counts: { shed: at(4) } })],
      says("removes", laptop, tower, { counts: { shed: at(5) }, ...last }),
      // The laptop is stolen, and says of itself that all it writes counts.
      says("removes", laptop, laptop, { counts: { shed: late }, ...last }),
    ];
    const who = trustedBy(desk, all);
    expect(who.get(laptop)?.until).toEqual({ shed: at(4) });
    expect([laptop, tower].map((key) => who.get(key)?.settings)).toEqual([undefined, undefined]);
    // Nor does it get further by that where nobody else removed it.
    expect(counts(trustedBy(desk, [...lets, ...all.slice(-1)]), "shed", laptop, 60)).toBe("counts");
    const now = trustedBy(desk, [
      ...all,
      says("removes", desk, laptop, { counts: { shed: late } }),
    ]);
    expect(now.get(laptop)?.until).toEqual({ shed: late });
  });
  test("aren't put out by one that was removed, on any of them", () => {
    const all = [
      ...[says("trusts", desk, tower), says("trusts", desk, stranger)],
      ...[says("trusts", stranger, desk), says("trusts", tower, desk)],
      ...[says("removes", desk, laptop), says("removes", laptop, tower, { counts: {} })],
      ...[says("removes", laptop, desk), says("trusts", tower, laptop)],
    ];
    // The laptop is stolen, and the tower still says that it let it in.
    for (const me of [desk, stranger, tower]) {
      const who = trustedBy(me, me === desk ? all : all.slice(0, -2).concat(all.slice(-1)));
      expect([laptop, tower, desk].map((key) => counts(who, "shed", key, 50))).toEqual([
        ...["removed", "counts", "counts"],
      ]);
    }
    // Where it says that the desk is out as well, the others can't tell which of the two is right,
    // until the owner says on one of them which it is.
    const who = trustedBy(stranger, all);
    expect([laptop, desk].map((key) => counts(who, "shed", key, 50))).toEqual([
      ...["removed", "removed"],
    ]);
    const now = trustedBy(stranger, [...all, says("removes", stranger, laptop)]);
    expect([laptop, tower, desk].map((key) => counts(now, "shed", key, 50))).toEqual([
      ...["removed", "counts", "counts"],
    ]);
  });
  test("count up to the least that two say of one, where both name the project, each number with its chain", () => {
    const who = trustedBy(desk, [
      ...[says("trusts", desk, laptop), says("trusts", desk, tower)],
      says("removes", desk, laptop, { counts: { shed: at(9, 1), barn: at(3) } }),
      says("removes", tower, laptop, { counts: { shed: at(7, 4) } }),
    ]);
    expect(who.get(laptop)?.until).toEqual({ shed: at(7, 1), barn: at(3) });
    expect([counts(who, "shed", laptop, 7, 1), counts(who, "shed", laptop, 8)]).toEqual([
      ...["counts", "removed"],
    ]);
    // The tower doesn't have the barn, so it says nothing of it.
    expect([counts(who, "barn", laptop, 3), counts(who, "barn", laptop, 4)]).toEqual([
      ...["counts", "removed"],
    ]);
    expect(counts(who, "house", laptop, 1)).toBe("removed");
  });
  test("leave this one in, whatever the others say of it", () => {
    const who = trustedBy(desk, [says("trusts", desk, laptop), says("removes", laptop, desk)]);
    expect(counts(who, "shed", desk, 50)).toBe("counts");
  });
});

/** What a computer says of the others, as the list with that number. */
const list = (by: string, n: number, ...all: Statement[]): Saying =>
  ({ by, n, at: n, all, signature: "" }) as Saying;
const settingsHashes: SettingsChain = {
  chained: (chain, text) => `${chain} ${text}`.trim(),
  digest: ({ settings, key }) => `${key}${settings.n}`,
};
const hashes = {
  saying: ({ by, n, all }: Saying) => `${by} ${n} ${all.length}`,
  settings: settingsHashes,
};
/** The settings after which these computers each changed them, one after the other. */
const settings = (...keys: string[]): Settled => {
  const passed = keys.slice(0, -1).map((key, i) => `${key}${i + 1}`);
  const [n, key] = [keys.length, keys.at(-1)];
  const one = { key, before: passed.join(" "), at: n, signature: "", settings: { n } };
  return { settings: one, passed } as unknown as Settled;
};
/** The chain up to these, as a mark names it. */
const chainTo = (...keys: string[]) => ({
  settings: { n: keys.length, hash: keys.map((key, i) => `${key}${i + 1}`).join(" ") },
});
const chainAt = (n: number, ...keys: string[]) => chainTo(...keys.slice(0, n)).settings.hash;
const marked = (key: string, more: object) =>
  ({ key, at: 1, projects: {}, signature: "", ...more }) as Given["marks"][number];

describe("removing a computer", () => {
  const gone = (about: string) => ({ about, name: about, at: 9, counts: { shed: at(20) } });
  test("takes over whom that one had removed, so none of those comes back", () => {
    // Desk let in the laptop and the tower. The laptop removed the tower, which was stolen.
    const lists = [
      list(desk, 1, says("trusts", desk, laptop), says("trusts", desk, tower)),
      list(laptop, 2, says("removes", laptop, tower, { counts: { shed: at(10) } })),
      list(tower, 1, says("trusts", tower, desk)),
    ];
    // Then the owner gives the laptop away.
    const all = removing(desk, lists, gone(laptop));
    const now = [list(desk, 2, ...(all as Statement[])), ...lists.slice(1)];
    const said = now[0]?.all.map(({ kind, about, counts }) => [kind, about, counts]);
    expect(said).toEqual([
      ["removes", laptop, { shed: at(20) }],
      ["removes", tower, { shed: at(10) }],
    ]);
    const next = [list(stranger, 1, says("trusts", stranger, desk)), ...now];
    for (const [me, given] of [
      [desk, now],
      [stranger, next],
      // A server that leaves out what the laptop said changes nothing.
      [stranger, next.filter(({ by }) => by !== laptop)],
    ] as const) {
      const who = trustedBy(me, saidIn(given));
      expect([counts(who, "shed", tower, 10), counts(who, "shed", tower, 11)]).toEqual([
        ...["counts", "removed"],
      ]);
    }
    // Without taking it over the tower would be back.
    const only = [list(desk, 2, says("trusts", desk, tower), says("removes", desk, laptop))];
    expect(counts(trustedBy(desk, saidIn([...only, ...lists.slice(1)])), "shed", tower, 99)).toBe(
      "counts",
    );
  });
  test("leaves in whom the owner names, also where only that one had let them in, or removed them", () => {
    const lists = [
      list(desk, 1, says("trusts", desk, laptop), says("trusts", desk, stranger)),
      list(laptop, 2, says("trusts", laptop, tower), says("removes", laptop, stranger)),
    ];
    const who = (stays: string[]) => {
      const names = stays.map((about) => ({ about, name: about, at: 9 }));
      const all = removing(desk, lists, gone(laptop), names) as Statement[];
      const now = trustedBy(desk, saidIn([list(desk, 2, ...all), ...lists.slice(1)]));
      return [tower, stranger].map((key) => counts(now, "shed", key, 5));
    };
    expect([who([]), who([tower]), who([tower, stranger])]).toEqual([
      ["unknown", "removed"],
      ["counts", "removed"],
      ["counts", "counts"],
    ]);
  });
  test("keeps what this computer had said of the others before", () => {
    const [a, b, c] = [
      says("trusts", desk, tower),
      says("removes", desk, stranger, { counts: { barn: at(2) } }),
      says("trusts", desk, laptop),
    ];
    const all = removing(desk, [list(desk, 1, a, b, c)], gone(laptop));
    expect(all).toHaveLength(3);
    expect(all).toEqual(expect.arrayContaining([a, b, { ...gone(laptop), kind: "removes" }]));
  });
  test("of a stolen one makes nothing of what others wrote uncertain, whatever that one said", () => {
    // The tower is stolen, and says that the laptop is out and nothing of it counts.
    const all = [
      ...[says("trusts", desk, laptop), says("trusts", laptop, tower)],
      ...[says("removes", tower, laptop, { counts: {} }), says("trusts", stranger, desk)],
    ];
    for (const me of [desk, stranger])
      expect(counts(trustedBy(me, all), "shed", laptop, 5)).toBe("removed");
    const now = [...all, says("removes", desk, tower, { counts: { shed: at(3) } })];
    for (const me of [desk, stranger])
      expect(counts(trustedBy(me, now), "shed", laptop, 5)).toBe("counts");
  });
});

describe("what the server says next", () => {
  test("of a computer that was removed isn't heard, nor an older list than there was", () => {
    const known = [
      list(tower, 1, says("trusts", tower, desk)),
      list(desk, 3, says("trusts", desk, laptop), says("removes", desk, laptop)),
      list(laptop, 1),
    ];
    const later = list(laptop, 2, says("removes", laptop, desk));
    expect(heard(tower, known, [later])).toEqual(known);
    const now = heard(tower, known, [list(desk, 2), list(desk, 4), list(tower, 9)]);
    expect(now.map(({ by, n }) => [by, n])).toEqual([
      [tower, 1],
      [desk, 4],
      [laptop, 1],
    ]);
    expect(counts(trustedBy(tower, saidIn(known)), "shed", desk, 50)).toBe("counts");
  });
  test("lacks something that a computer signed, or has another one for it", () => {
    const who = trustedBy(desk, [says("trusts", desk, laptop), says("trusts", desk, tower)]);
    const all: Given = {
      lists: [list(laptop, 2)],
      settings: settings(desk, desk, laptop, desk),
      marks: [marked(laptop, { says: { n: 2, hash: `${laptop} 2 0` } })],
    };
    expect(withheld(all, who, hashes)).toEqual([]);
    const given = (more: object) => withheld({ ...all, ...more }, who, hashes);
    expect(given({ lists: [] })).toEqual([{ by: laptop, what: "says" }]);
    expect(given({ lists: [list(laptop, 1)] })).toEqual([{ by: laptop, what: "says" }]);
    // A newer one than it had said something of can be there.
    expect(given({ lists: [list(laptop, 3)] })).toEqual([]);
    expect(given({ lists: [list(laptop, 2, says("trusts", laptop, stranger))] })).toEqual([
      { by: laptop, what: "says", apart: true },
    ]);
    const saw = (...keys: string[]) => given({ marks: [marked(tower, chainTo(...keys))] });
    const four = [desk, desk, laptop, desk];
    expect([saw(...four.slice(0, 2)), saw(...four), saw(...four, desk)]).toEqual([
      ...[[], [], [{ by: tower, what: "settings" }]],
    ]);
    // Others that somebody signed are gone, also where newer ones were put on top of that since.
    const apart = [[{ by: tower, what: "settings", apart: true }]];
    expect([saw(desk, desk, laptop, laptop)]).toEqual(apart);
    expect([saw(desk, laptop)]).toEqual(apart);
    // Nobody hears a stranger, or one that was removed.
    const says4 = { says: { n: 4, hash: "" } };
    expect(given({ marks: [marked(stranger, says4)] })).toEqual([]);
    const out = trustedBy(desk, [says("trusts", desk, laptop), says("removes", desk, laptop)]);
    expect(withheld({ ...all, marks: [marked(laptop, says4)] }, out, hashes)).toEqual([]);
  });
  test("lets a new computer begin once the one that let it in said after that how far all is", () => {
    const who = trustedBy(tower, [says("trusts", tower, desk)]);
    const lists = [list(desk, 4, says("trusts", desk, tower))];
    const mark = (n?: number, key = desk) =>
      ({
        ...{ key, at: 1, projects: {}, signature: "" },
        ...(n ? { says: { n, hash: "" } } : {}),
      }) as Given["marks"][number];
    const can = (marks: Given["marks"], given = lists) =>
      canBegin(tower, { lists: given, marks }, who);
    expect([can([]), can([mark()]), can([mark(3)]), can([mark(4, stranger)])]).toEqual([
      ...[false, false, false, false],
    ]);
    expect([can([mark(4)]), can([mark(7)])]).toEqual([true, true]);
    // Who lets itself in hasn't been let in.
    const mine = [list(tower, 1, says("trusts", tower, tower))];
    expect(can([mark(1, tower)], mine)).toBe(false);
  });
  test("of the settings counts only on top of those that are here", () => {
    const trusted = trustedBy(desk, [says("trusts", desk, laptop), says("trusts", desk, tower)]);
    const came = (mine: Settled | undefined, one: Settled) =>
      settingsCame(mine, one, trusted, hashes.settings);
    const two = [desk, desk];
    const had = settings(...two);
    expect(came(undefined, settings(...two, laptop))).toBe("newer");
    expect(came(had, settings(...two))).toBe("same");
    // Two computers each wrote the second.
    expect(came(had, settings(desk, laptop))).toBe("apart");
    // What isn't in those here isn't older, however low its number is.
    expect([came(had, settings(desk)), came(had, settings(laptop))]).toEqual(["older", "apart"]);
    expect(came(had, settings(...two, laptop))).toBe("newer");
    // Also where this one missed some. But never without what it had, or a pause would be gone.
    expect(came(had, settings(...two, tower, laptop))).toBe("newer");
    expect(came(had, settings(desk, laptop, laptop))).toBe("apart");
    expect(came(had, settings(desk, laptop, tower, laptop))).toBe("apart");
    const { passed, ...one } = settings(...two, tower, laptop);
    // Those that don't fit together themselves are nobody's.
    expect(came(had, { ...one, passed: passed.slice(1) })).toBe("unknown");
    expect(came(undefined, { ...one, passed: [] })).toBe("unknown");
    expect(came(had, settings(...two, stranger))).toBe("unknown");
  });
  test("of the settings counts once a computer that had both put them together, and not before", () => {
    const trusted = trustedBy(desk, [says("trusts", desk, laptop), says("trusts", desk, tower)]);
    const came = (mine: Settled, one: Settled) => settingsCame(mine, one, trusted, hashes.settings);
    /** What this computer puts on top of what the server has, with its own in it. */
    const puts = (there: Settled, ours: Settled | undefined, isWith: boolean, by = desk) => {
      const { settings: last } = there;
      const more = onTop(there, ours, isWith, hashes.settings);
      const next = { key: by, before: chainOf(last, hashes.settings), at: 1, signature: "" };
      const all = { n: last.settings.n + 1, ...more } as Shared;
      return settledOn(there, { ...next, settings: all }, hashes.settings);
    };
    const [ours, theirs] = [settings(desk, desk, desk), settings(desk, laptop)];
    const both = puts(theirs, ours, true);
    expect(both.settings.settings).toEqual({
      ...{ n: 3, joined: [2, 3].map((n) => ({ n, hash: chainAt(n, desk, desk, desk) })) },
    });
    expect([came(ours, both), came(theirs, both), came(both, ours), came(both, theirs)]).toEqual([
      ...["newer", "newer", "older", "older"],
    ]);
    // What a stranger put there is passed over, so nobody takes it for part of the owner's.
    const made = settings(desk, laptop, stranger);
    const without = puts(made, theirs, false);
    expect(without.settings.settings.skips).toEqual([[3, 3]]);
    expect([came(theirs, without), came(made, without), came(without, made)]).toEqual([
      ...["newer", "apart", "older"],
    ]);
    // It stays passed over, and what was joined stays in, with more on top of that.
    const more = puts(without, without, true, tower);
    expect([came(theirs, more), came(made, more)]).toEqual(["newer", "apart"]);
    const third = puts(both, both, true, tower);
    expect([came(ours, third), came(theirs, third)]).toEqual(["newer", "newer"]);
  });
  test("of a pause: letting agents go on ends only the pauses that this computer knew of", () => {
    const all = together({ on: ["a"], off: [] }, { on: ["b"], off: ["a"] });
    expect(all).toEqual({ on: ["b"], off: ["a"] });
    expect([isPaused(all), isPaused(together(all, { on: [], off: ["b"] }))]).toEqual([true, false]);
    // One that is over doesn't come back with an older version of the settings.
    expect(isPaused(together({ on: [], off: ["a", "b"] }, { on: ["a"], off: [] }))).toBe(false);
    expect(samePause(all, together(undefined, all))).toBe(true);
    expect(samePause(all, { on: ["b"], off: ["c"] })).toBe(false);
  });
  test("of the settings is short however often they changed, and still says what they follow", () => {
    const trusted = trustedBy(desk, []);
    const came = (mine: Settled | undefined, one: Settled) =>
      settingsCame(mine, one, trusted, hashes.settings, 3);
    /** After so many changes on this computer, with the latest three before the last. */
    const upTo = (n: number) => {
      let all = settings(desk);
      for (let i = 2; i <= n; i++) {
        const { settings: next } = settings(...Array<string>(i).fill(desk));
        all = settledOn(all, next, hashes.settings, 3);
      }
      return all;
    };
    const ten = upTo(10);
    expect(ten).toMatchObject({ passed: ["desk7", "desk8", "desk9"], since: { n: 6 } });
    expect([came(undefined, ten), came(upTo(9), ten), came(upTo(6), ten)]).toEqual([
      ...["newer", "newer", "newer"],
    ]);
    // Nobody can tell what was before that, so this computer puts the two together.
    expect(came(upTo(5), ten)).toBe("apart");
    expect(came(ten, upTo(12))).toBe("newer");
    const { since: _, ...without } = ten;
    expect(came(undefined, without)).toBe("unknown");
    expect(came(undefined, { ...ten, since: { n: 6, hash: "other" } })).toBe("unknown");
    // Nobody signed where they begin. With fewer than are kept, somebody left some out.
    const cut = {
      ...ten,
      passed: ten.passed.slice(1),
      since: { n: 7, hash: chainAt(7, ...Array<string>(7).fill(desk)) },
    };
    expect(came(undefined, cut)).toBe("unknown");
    // A mark from before that is nothing to compare with, and one from after it is.
    const missing = (...keys: string[]) =>
      withheld(
        { lists: [], marks: [marked(desk, chainTo(...keys))], settings: ten },
        trusted,
        hashes,
      );
    const [some, more] = [Array<string>(4).fill(desk), Array<string>(7).fill(desk)];
    expect([missing(...some), missing(...more), missing(...some, laptop)]).toEqual([[], [], []]);
    expect(missing(...more, laptop)).toEqual([{ by: desk, what: "settings", apart: true }]);
  });
  test("of the settings counts too where the one that signed them was removed after that", () => {
    const signed = settings(desk, laptop);
    const removedAt = (...last: (Numbered | undefined)[]) =>
      trustedBy(desk, [
        ...[says("trusts", desk, tower), says("trusts", desk, laptop), says("trusts", desk, chair)],
        ...last.map((one, i) => ({
          ...says("removes", i ? chair : tower, laptop),
          ...(one ? { settings: one } : {}),
        })),
      ]);
    const came = (...last: (Numbered | undefined)[]) =>
      settingsCame(settings(desk), signed, removedAt(...last), hashes.settings);
    // The removal names the last settings that counted. It's nothing that the server could say.
    expect(came(chainTo(desk, laptop).settings)).toBe("newer");
    for (const other of [
      undefined,
      chainTo(desk).settings,
      chainTo(desk, tower).settings,
      chainTo(desk, laptop, desk).settings,
    ])
      expect(came(other)).toBe("unknown");
    // Of two removals the one that names less.
    expect(came(chainTo(desk, laptop).settings, chainTo(desk).settings)).toBe("unknown");
    expect(came(chainTo(desk, laptop).settings, chainTo(desk, laptop, desk).settings)).toBe(
      "newer",
    );
    // A computer that went by them already goes on with them, unless they came after that.
    let isFirst = true;
    const goesOn = (...last: (Numbered | undefined)[]) =>
      settingsCount(signed, removedAt(...last), hashes.settings, () => isFirst);
    expect([goesOn(undefined), goesOn(chainTo(desk, laptop, desk).settings)]).toEqual([true, true]);
    expect([goesOn(chainTo(desk).settings), goesOn(chainTo(desk, tower).settings)]).toEqual([
      false,
      false,
    ]);
    // A later number says nothing where those aren't among the ones before it.
    isFirst = false;
    expect(goesOn(chainTo(desk, laptop, desk).settings)).toBe(false);
  });
  test("of a project is compared with what the others saw of the same copy", () => {
    const who = trustedBy(desk, [says("trusts", desk, laptop)]);
    const saw = (copy: string, n: number, there = at(5)) =>
      unlike(
        "shed",
        { id: "copy 2", n: 2 },
        [marked(laptop, { projects: { shed: { copy, n, at: there } } })],
        who,
        chains(6),
      ).map(({ how }) => how);
    expect([saw("copy 2", 2), saw("copy 2", 2, at(7))]).toEqual([[], ["behind"]]);
    expect(saw("copy 2", 2, { ...at(5), chain: "another" })).toEqual(["changed"]);
    // It hasn't looked since the project was sent anew, or it has a newer one that isn't given here.
    expect(saw("copy 1", 1, { ...at(5), chain: "another" })).toEqual([]);
    expect(saw("copy 3", 3)).toEqual(["behind"]);
    expect(saw("copy 9", 2)).toEqual(["changed"]);
  });
});

describe("what the owner set for each project", () => {
  const boat = "11111111-1111-4111-8111-111111111111";
  const shed = "22222222-2222-4222-8222-222222222222";
  type One = Record<string, Change<number | null>>;
  const limitsIn = (all: One) =>
    Object.fromEntries(Object.entries(all).map(([id, one]) => [id, limitIn(one)]));
  /** The owner sets it where that was known. */
  const sets = (had: One, id: string, to: number | null, project = boat): One => ({
    ...had,
    [project]: setNow(id, to, had[project]),
  });
  const old = sets({}, "old", 3);
  test("counts where they knew of the other one, whichever comes first", () => {
    for (const to of [8, 1, null]) {
      const later = sets(old, "later", to);
      expect(limitsIn(eachOf(old, later))).toEqual({ [boat]: to });
      expect(limitsIn(eachOf(later, old))).toEqual({ [boat]: to });
      // Also where one in between is missing, as when a server was put back.
      const last = sets(sets(later, "more", 7), "last", 9);
      expect(limitsIn(eachOf(old, last, later))).toEqual({ [boat]: 9 });
    }
    const more = sets(old, "shed", 1, shed);
    expect(limitsIn(eachOf(old, more))).toEqual({ [boat]: 3, [shed]: 1 });
    expect(eachOf(more, old)).toEqual(more);
  });
  test("is the stricter limit, and the copies of both, where neither knew of the other", () => {
    for (const [a, b] of [
      [8, 1],
      [1, 8],
      [null, 1],
    ] as const) {
      // How often one of them was changed says nothing.
      const one = sets(sets(sets(old, "a1", 5), "a2", 6), "a3", a);
      const other = sets(old, "b1", b);
      expect(limitsIn(eachOf(one, other))).toEqual({ [boat]: 1 });
      expect(limitsIn(eachOf(other, one))).toEqual({ [boat]: 1 });
      // Until they set it again where both are known. That takes the place of either.
      const both = eachOf(one, other);
      const last = sets(both, "last", 7);
      expect(limitsIn(eachOf(other, last, one, both))).toEqual({ [boat]: 7 });
    }
    const copies = (all: string[], id: string) => ({ [boat]: setNow(id, all, undefined) });
    const all = eachOf(copies([desk, tower], "a"), copies([laptop, desk], "b"));
    expect(copiesIn(all[boat])).toEqual([desk, laptop, tower].sort());
  });
  test("waits to be sent only where the settings don't have it in them", () => {
    const mine = sets(old, "mine", 8);
    expect(notIn(mine, old)).toEqual(mine);
    expect(notIn(mine, {})).toEqual(mine);
    // Where it got there, and where another one took its place since.
    expect(notIn(mine, mine)).toEqual({});
    expect(notIn(mine, sets(mine, "later", 2))).toEqual({});
    const both = eachOf(sets(old, "other", 2), mine);
    expect(notIn(mine, both)).toEqual({});
    // Once more changes nothing.
    expect(eachOf(both, mine)).toEqual(both);
  });
  test("isn't lost by what doesn't fit together, and doesn't grow for ever", () => {
    const one = { on: [{ id: "a", to: 2 }], off: ["b"] };
    const other = { on: [{ id: "b", to: 5 }], off: ["a"] };
    const both = eachOf({ [boat]: one }, { [boat]: other });
    expect(limitsIn(both)).toEqual({ [boat]: 2 });
    expect(eachOf(both, { [boat]: one }, { [boat]: other })).toEqual(both);
    let all = old;
    for (let i = 0; i < 150; i++) all = sets(all, `n${i}`, i + 1);
    expect(all[boat]?.off).toHaveLength(100);
    const many = Array.from({ length: 50 }, (_, i) => sets({}, `n${i}`, 60 - i));
    expect(eachOf(...many)[boat]?.on).toHaveLength(20);
    expect(limitsIn(eachOf(...many))).toEqual({ [boat]: 11 });
  });
});

describe("what this computer says of more than there's room for", () => {
  const [me, stolen, friend, old] = ["me", "stolen", "friend", "old"];
  const says = (about: string, kind: Said["kind"], more: Partial<Said> = {}): Said => ({
    ...{ about, kind, name: about, at: 1 },
    ...more,
  });
  const upTo = { revision: 1, chain: "a".repeat(64), said: 0, saidChain: "" };
  const madeUp = Array.from({ length: 2_000 }, (_, n) =>
    says(`made-up-${n}`, "removes", { taken: true }),
  );
  const fits = (all: Said[], known: Saying[] = [], named = [stolen]) =>
    fitting(me, known, all, named, () => new Map([[old, new Set(["shed"])]]));

  test("goes out whole while it has room", () => {
    const all = [says(friend, "trusts"), says(stolen, "removes")];
    expect(fits(all)).toEqual(all);
  });
  test("begins with the owner's word, whom they confirmed, and who would count again", () => {
    const taken = { taken: true } as const;
    const back = says("back", "removes", taken);
    const lists = [{ by: friend, n: 1, at: 1, signature: "", all: [says("back", "trusts")] }];
    const all = [...madeUp, says(old, "removes", taken), back, says("own", "removes")];
    const said = fits(
      [...all, says(friend, "trusts"), says(stolen, "removes")],
      [...lists, { by: me, n: 1, at: 1, signature: "", all: [says("made-up-1999", "removes")] }],
    ).map(({ about }) => about);
    expect(said).toHaveLength(mostSaid.computers);
    // What was taken over before goes in front of what comes new.
    expect(said.slice(0, 6)).toEqual([stolen, friend, "own", "back", old, "made-up-1999"]);
  });
  test("leaves out how far projects were that the other one wrote nothing in", () => {
    const counts = Object.fromEntries(
      Array.from({ length: 9_000 }, () => [crypto.randomUUID(), upTo]),
    );
    const long = says(old, "removes", { counts: { ...counts, shed: upTo } });
    const [first, second] = fits([says(stolen, "removes"), long]);
    expect([first?.about, second?.counts]).toEqual([stolen, { shed: upTo }]);
  });
});

describe("what a computer signs", () => {
  const here = { address: "https://a.example", id: "copy 1", n: 1 };
  const pair = newComputerKey();
  test("counts for that text and that key alone", () => {
    const text = writtenText(here, "shed", nothing, at(3), 49);
    const signature = signText(pair, text);
    expect(signedIt(pair.key, text, signature)).toBe(true);
    expect(signedIt(newComputerKey().key, text, signature)).toBe(false);
    for (const other of [
      writtenText(here, "barn", nothing, at(3), 49),
      writtenText(here, "shed", at(1), at(3), 49),
      writtenText(here, "shed", nothing, at(4), 49),
      writtenText(here, "shed", nothing, { ...at(3), chain: at(4).chain }, 49),
      writtenText(here, "shed", nothing, { ...at(3), saidChain: at(4).chain }, 49),
      writtenText(here, "shed", nothing, at(3), 48),
      writtenText({ ...here, address: "https://b.example" }, "shed", nothing, at(3), 49),
      writtenText({ ...here, id: "copy 2" }, "shed", nothing, at(3), 49),
      writtenText({ ...here, n: 2 }, "shed", nothing, at(3), 49),
      haveText(here, "shed", at(3)),
      `${text} `,
    ])
      expect(signedIt(pair.key, other, signature)).toBe(false);
    expect(signedIt("A".repeat(43), text, signature)).toBe(false);
    expect(signedIt("not a key", text, signature)).toBe(false);
  });
  test("is another text for each kind, and for each server", () => {
    const [a, b] = ["https://a.example", "https://b.example"];
    const said = { kind: "trusts", about: pair.key, name: "Desk", at: 5 } as const;
    const list = (more: object = {}, n = 1) => ({
      ...{ by: pair.key, n, at: 5, all: [{ ...said, ...more }] },
    });
    const shared = { settings: { n: 1, lists: {} } as never, before: "", key: pair.key, at: 5 };
    const seen = (revision: number, n = 1) => ({ copy: "copy 1", n, at: at(revision) });
    const mark = { key: pair.key, at: 5, projects: { shed: seen(1) } };
    const had = { n: 1, hash: "x" };
    const all = [
      ...[sayingText(a, list()), sayingText(b, list()), sayingText(a, list({}, 2))],
      sayingText(a, { ...list(), all: [] }),
      sayingText(a, list({ kind: "removes" })),
      sayingText(a, list({ kind: "removes", counts: {} })),
      ...[{}, { decided: 1 }, { decided: 2 }].map((more) =>
        sayingText(a, list({ kind: "removes", counts: { shed: { ...at(1), ...more } } })),
      ),
      sayingText(a, list({ kind: "removes", counts: {}, counted: true })),
      sayingText(a, list({ kind: "removes", counts: {}, taken: true })),
      sayingText(a, list({ kind: "removes", counts: {}, settings: had })),
      ...[markText(a, mark), markText(b, mark), markText(a, { ...mark, says: had })],
      markText(a, { ...mark, settings: had }),
      markText(a, { ...mark, projects: { shed: seen(1, 2) } }),
      ...[sharedText(a, shared), sharedText(b, shared), sharedText(a, { ...shared, before: "x" })],
      // A list with nothing in it isn't the same as something without fields.
      sharedText(a, { ...shared, settings: { n: 1, lists: [] } as never }),
      writtenText(here, "shed", nothing, at(1), 49),
      haveText(here, "shed", at(1)),
    ];
    expect(new Set(all).size).toBe(all.length);
    // The server can give the projects in any order.
    const projects = { shed: seen(1), barn: seen(2) };
    const turned = { barn: seen(2), shed: seen(1) };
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
    const text = writtenText(here, "shed", nothing, at(1), 49);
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
