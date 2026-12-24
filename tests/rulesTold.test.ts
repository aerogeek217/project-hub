import { expect, test } from "vitest";
import type { RuleSet } from "../packages/contracts/rules";
import { rulesIn } from "../packages/core/rules";
import {
  atConnect,
  nothingGiven,
  type RulesNow,
  type RulesReader,
  rulesNews,
  rulesNow,
  versionsAlone,
  wholeRules,
} from "../packages/core/rulesText";
import { boatyard, dinghy, forDocument, forProject, knots, set, shared } from "./fixtures/rules";

/*
 * What a session is told of the owner's rules is true for exactly what it gets (B156, PH-67, ADR
 * 0080). Every way in which the rules for every project and those of one project can stand, since
 * the session read them. Made-up rules in memory only.
 */

type Is = "counts" | "changed" | "waits" | "taken back" | "never";
const at = "2026-12-22T09:00:00.000Z";
/** The rules as they are now, or as the session read them. */
function hub(all: Is, own: Is, before = false) {
  const waits = new Set<string>();
  const texts = [
    ["shared", shared, all, boatyard, set({ also: "Whisper." })],
    ["project:p", forProject("p"), own, dinghy, set({ also: "Row slowly." })],
  ] as const;
  const entries = texts.flatMap(([key, about, is, text, other]) => {
    if (is === "never") return [];
    const said: RuleSet[] = [text];
    if (!before && is === "changed") said.push(other);
    if (!before && is === "taken back") said.push(set());
    if (!before && is === "waits") waits.add(key);
    return said.map((text, i) => ({
      ...{ type: "version" as const, by: "Owner" as const, at, id: `${key}:${i}` },
      ...{ about, n: i + 1, text },
    }));
  });
  const view = rulesIn(entries);
  return (reader: RulesReader): RulesNow => rulesNow(view, reader, (key) => waits.has(key));
}
const boat: RulesReader = { project: { id: "p", key: "DIN" } };
const nobody: RulesReader = {};

const [S, O, SO] = ["for every project", "for DIN", "both"];
const said = {
  allGone: "The owner has taken back the rules for every project.",
  ownGone: "The owner has taken back the rules for project DIN.",
  noOther: "That doesn't change the rules that a project has of its own.",
  allStay: "Those for every project still count.",
  ownStay: "Those for project DIN still count.",
  again: "The rules for project DIN still count. Here they are once more.",
  none: "None count here now.",
  allChanged:
    "The owner has changed the rules for every project since you read them. What they say now counts.",
  ownChanged:
    "The owner has changed the rules for project DIN since you read them. What they say now counts.",
  waits:
    "The owner keeps rules for agents in Hub, but hasn't confirmed them all since Hub's data was restored. Until they do, Hub gives you none of them, so ask before you change anything.",
  ownWaits:
    "The owner hasn't confirmed their rules for project DIN since Hub's data was restored. Until they do, ask before you change anything in it, also where the rules for every project say that you may.",
  onlyOwnWaits:
    "The owner hasn't confirmed their rules for project DIN since Hub's data was restored. Until they do, ask before you change anything in it.",
};
type Told = { says: string[]; text?: string } | undefined;
const told = (text: string | undefined, ...says: (keyof typeof said)[]): Told => ({
  says: says.map((one) => said[one]),
  ...(text ? { text } : {}),
});
const nothing = undefined;
/** What a reply brought: the sentences that are about this session, and which rules came. */
function heard(reply: ReturnType<typeof rulesNews>): Told {
  if (!reply) return undefined;
  const has = (word: string) => reply.text?.includes(word);
  const all = has("name of a boat") || has("Whisper") ? S : "";
  const own = has("In project DIN:") ? O : "";
  const text = all && own ? SO : all || own;
  // These two go with every text and say nothing of what happened.
  const says = reply.says.replace(/ ?These are the owner's own rules for agents\..*$/, "");
  return { says: says ? [says] : [], ...(text ? { text } : {}) };
}
const same = (a: Told, b: Told) =>
  expect([a?.says.join(" ") ?? null, a?.text]).toEqual([b?.says.join(" ") ?? null, b?.text]);

/**
 * For each pair: what a reply about no project and then one about DIN bring, and what the two bring
 * the other way round. The session had read both before, or as far as there were any.
 */
const table: [Is, Is, [Told, Told], [Told, Told]][] = [
  ["counts", "counts", [nothing, nothing], [nothing, nothing]],
  ["counts", "waits", [nothing, told(S, "ownWaits")], [told(S, "ownWaits"), nothing]],
  [
    ...(["counts", "taken back"] as const),
    [nothing, told(S, "ownGone", "allStay")],
    [told(S, "ownGone", "allStay"), nothing],
  ],
  ["counts", "never", [nothing, nothing], [nothing, nothing]],
  // Nothing is sent while the ones for every project wait, whatever the others are.
  ["waits", "counts", [told("", "waits"), nothing], [told("", "waits"), nothing]],
  ["waits", "waits", [told("", "waits"), nothing], [told("", "waits"), nothing]],
  ["waits", "taken back", [told("", "waits"), nothing], [told("", "waits"), nothing]],
  ["waits", "never", [told("", "waits"), nothing], [told("", "waits"), nothing]],
  [
    ...(["taken back", "counts"] as const),
    [told("", "allGone", "noOther"), told(O, "again")],
    [told(O, "allGone", "ownStay"), nothing],
  ],
  [
    ...(["taken back", "waits"] as const),
    [told("", "allGone", "noOther"), told("", "onlyOwnWaits")],
    [told("", "allGone", "onlyOwnWaits"), nothing],
  ],
  [
    ...(["taken back", "taken back"] as const),
    [told("", "allGone", "noOther"), told("", "ownGone", "none")],
    [told("", "allGone", "ownGone", "none"), nothing],
  ],
  [
    ...(["taken back", "never"] as const),
    [told("", "allGone", "noOther"), nothing],
    [told("", "allGone", "none"), nothing],
  ],
  ["never", "counts", [nothing, nothing], [nothing, nothing]],
  ["never", "waits", [nothing, told("", "onlyOwnWaits")], [told("", "onlyOwnWaits"), nothing]],
  [
    ...(["never", "taken back"] as const),
    [nothing, told("", "ownGone", "none")],
    [told("", "ownGone", "none"), nothing],
  ],
  ["never", "never", [nothing, nothing], [nothing, nothing]],
  // A new text for every project leaves the others as they are, and brings them once more.
  [
    ...(["changed", "counts"] as const),
    [told(S, "allChanged"), told(SO, "again")],
    [told(SO, "allChanged"), nothing],
  ],
  [
    ...(["changed", "taken back"] as const),
    [told(S, "allChanged"), told(S, "ownGone", "allStay")],
    [told(S, "allChanged", "ownGone"), nothing],
  ],
  ["counts", "changed", [nothing, told(SO, "ownChanged")], [told(SO, "ownChanged"), nothing]],
  [
    ...(["taken back", "changed"] as const),
    [told("", "allGone", "noOther"), told(O, "ownChanged")],
    [told(O, "allGone", "ownChanged"), nothing],
  ],
];

test("whatever became of the two, a session hears that of each and of no other (B156)", () => {
  const firstFour: Is[] = ["counts", "waits", "taken back", "never"];
  for (const all of firstFour)
    for (const own of firstFour)
      expect(table.filter(([a, b]) => a === all && b === own)).toHaveLength(1);
  for (const [all, own, queueFirst, issueFirst] of table)
    for (const [expected, order] of [
      [queueFirst, [nobody, boat]],
      [issueFirst, [boat, nobody]],
    ] as const) {
      const had = nothingGiven();
      for (const reader of [nobody, boat]) rulesNews(hub(all, own, true)(reader), reader, had);
      const got = order.map((reader) => heard(rulesNews(hub(all, own)(reader), reader, had)));
      const where = `${all}, ${own}, ${order[0] === boat ? "issue" : "queue"} first`;
      for (const i of [0, 1])
        expect([where, i, got[i]?.says.join(" "), got[i]?.text]).toEqual([
          ...[where, i, expected[i]?.says.join(" "), expected[i]?.text || undefined],
        ]);
      // It has heard everything by now.
      for (const reader of order)
        expect(rulesNews(hub(all, own)(reader), reader, had)).toBeUndefined();
    }
});

test("the first reply, one at connect and one without a session say the same of each (B156)", () => {
  const all: Is[] = ["counts", "waits", "taken back", "never"];
  for (const every of all)
    for (const own of all) {
      const now = hub(every, own)(boat);
      const start = atConnect(now);
      const first = rulesNews(now, boat, nothingGiven());
      expect(first).toEqual(wholeRules(now));
      const sentences = [start, first?.says, versionsAlone(now)?.says];
      const [waits, ownWaits] = [every === "waits", every !== "waits" && own === "waits"];
      const wait = every === "counts" ? said.ownWaits : said.onlyOwnWaits;
      for (const text of sentences) {
        expect([every, own, text?.includes(said.waits) ?? false]).toEqual([every, own, waits]);
        expect([every, own, text?.includes(wait) ?? false]).toEqual([every, own, ownWaits]);
      }
      const [sharedCounts, ownCounts] = [every === "counts", !waits && own === "counts"];
      for (const text of [start, first?.text]) {
        expect(!!text?.includes("name of a boat")).toBe(sharedCounts);
        expect(!!text?.includes("drill the keel")).toBe(ownCounts);
      }
      // A version stands there only for what came.
      if (ownWaits) expect(first?.versions).not.toHaveProperty("project");
      expect(first === undefined).toBe(!waits && !ownWaits && !sharedCounts && !ownCounts);
    }
});

test("one project that waits says so there, and nothing of the others, back and forth (B156)", () => {
  const waiting = new Set(["project:p"]);
  const view = rulesIn(
    [
      [shared, boatyard],
      [forProject("p"), dinghy],
      [forProject("q"), set({ ask: "- Ask before you solder." })],
    ].map(([about, text], i) => ({
      ...{ type: "version", by: "Owner", at, id: `${i}`, n: 1 },
      ...{ about, text },
    })) as never,
  );
  const radio: RulesReader = { project: { id: "q", key: "RAD" } };
  const had = nothingGiven();
  const next = (reader: RulesReader) =>
    rulesNews(
      rulesNow(view, reader, (key) => waiting.has(key)),
      reader,
      had,
    );
  expect(next(boat)?.says).toContain(said.ownWaits);
  const other = next(radio);
  expect(other?.text).toContain("Ask before you solder");
  expect(other?.says).not.toMatch(/confirmed/);
  for (const reader of [boat, radio, nobody, boat]) expect(next(reader)).toBeUndefined();
  waiting.clear();
  expect(next(radio)).toBeUndefined();
  const now = next(boat);
  expect(now?.says).toMatch(/^The owner has confirmed their rules for project DIN, so they count/);
  expect(now?.text).toContain("Never drill the keel");
});

test("once the owner has confirmed them, a session gets all of it again, a project's own too (B156)", () => {
  const had = nothingGiven();
  rulesNews(hub("counts", "counts")(boat), boat, had);
  rulesNews(hub("waits", "counts")(boat), boat, had);
  const now = rulesNews(hub("counts", "counts")(nobody), nobody, had);
  expect(now?.says).toMatch(
    /^The owner has confirmed their rules for every project, so they count/,
  );
  expect(heard(now)?.text).toBe(S);
  same(heard(rulesNews(hub("counts", "counts")(boat), boat, had)), told(SO, "again"));
});

test("whoever asks for all of it gets all of it, with what is new (B156)", () => {
  const had = nothingGiven();
  const ask = (all: Is, own: Is) => rulesNews(hub(all, own)(boat), boat, had, true);
  expect(ask("counts", "counts")).toEqual(wholeRules(hub("counts", "counts")(boat)));
  expect(ask("counts", "counts")).toEqual(wholeRules(hub("counts", "counts")(boat)));
  same(heard(ask("changed", "counts")), told(SO, "allChanged"));
  expect(ask("waits", "counts")).toEqual({ says: said.waits });
  expect(ask("waits", "counts")).toEqual({ says: said.waits });
});

test("a list of documents says that one read before may be another by now (B156)", () => {
  const page = { type: "version", by: "Owner", at, id: "d", n: 2 } as const;
  const view = rulesIn([{ ...page, about: forDocument("d"), text: knots }]);
  // As after Hub has started again, when it remembers nothing of the session.
  const first = rulesNews(
    rulesNow(view, {}, () => false),
    nobody,
    nothingGiven(),
  );
  expect(first?.documents).toMatchObject([{ document: 1, version: 2 }]);
  expect(first?.says).toContain("once more when its version isn't the one you read");
});
