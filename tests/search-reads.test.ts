import { afterAll, beforeAll, expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { dispatch } from "../packages/core/clients";
import { findable, mayRead } from "../packages/core/grantReads";
import { requirements } from "../packages/core/requirements";
import { searchPage } from "../packages/core/searching";
import { standingOf } from "../packages/core/triageSays";
import { workspace } from "../packages/core/work";
import {
  everythingRead,
  type Reply,
  type SearchedHub,
  searchedHub,
  uuid,
} from "./fixtures/searched";

/*
 * What a search can find is what the same access reads through Hub's other tools, no more and no
 * less (B162, ADR 0084). Every text of two made-up projects has a word of its own, so each is
 * looked for by itself.
 */

let h: SearchedHub;
beforeAll(async () => {
  h = await searchedHub();
}, 60_000);
afterAll(() => h.store.close());

type Access = { projectId: string; write: boolean; full?: boolean; name: string };
/** What a search finds, as an agent with this access gets it. */
function look(access: Access, words: string, offset = 0) {
  const p = h.get(access.projectId);
  const { items } = workspace(p);
  const standing = { review: "delegated", now: Date.now() } as const;
  const { things } = findable(h.store, p, access, {
    place: (id) => ({ key: null, title: h.get(id).title }),
    standing: (item) => standingOf(p, item, items, standing as never, undefined),
  });
  return searchPage(things, words, offset, () => ({})) as {
    count: number;
    results: Reply[];
    next: number | null;
  };
}
const accesses = (): Record<string, Access> => ({
  "reads Synth": { projectId: h.synth, write: false, name: "Reader" },
  "reads Radio": { projectId: h.radio, write: false, name: "Reader" },
  "works in Synth": { projectId: h.synth, write: true, name: "Builder" },
  "works in Synth, where one topic is for its name": {
    projectId: h.synth,
    write: true,
    name: "Other",
  },
  "works in Radio": { projectId: h.radio, write: true, name: "Builder" },
  "full, in Synth": { projectId: h.synth, write: true, full: true, name: "Lead" },
  "full, in Radio": { projectId: h.radio, write: true, full: true, name: "Lead" },
});
/** What some access can read in another way, and a search doesn't look through. */
const leftOut = [
  "Synth's title",
  "brief",
  "Synth's next action",
  // How it was called before it was edited, which only the history has.
  "Changed before's title",
  "Changed before's description",
  "work session's goal",
  "attached file",
  // `feed` cuts a long note on a requirement there, and only the history has the rest.
  "end of why it was dropped",
];
const isLeftOut = (what: string) => leftOut.some((one) => what.endsWith(one));

test("a search finds what the other tools let the same access read, no more and no less", () => {
  for (const [who, access] of Object.entries(accesses())) {
    const read = everythingRead(h, access);
    const wrong: string[] = [];
    let found = 0;
    for (const [what, word] of h.words) {
      const { count, results } = look(access, word);
      const may = read.includes(word);
      if (count > 0 && !may) wrong.push(`finds what it can't read: ${what}`);
      if (count === 0 && may && !isLeftOut(what)) wrong.push(`doesn't find: ${what}`);
      if (count) found++;
      // Nor does a result say anything else that this access can't read.
      for (const [other, one] of h.words)
        if (JSON.stringify(results).includes(one) && !read.includes(one))
          wrong.push(`says ${other} with ${what}`);
    }
    expect(wrong, who).toEqual([]);
    expect(found, who).toBeGreaterThan(access.write ? 80 : 20);
  }
}, 60_000);

test("the texts that some access can't read are among those", () => {
  const all = accesses();
  const finds = (who: string, what: string) => {
    const word = h.words.get(what);
    if (!word) throw Error(`No such text: ${what}`);
    return look(all[who] as Access, word).count > 0;
  };
  // Read-only access has the titles, a hold that stands and what is written in discussions.
  for (const what of [
    "Finished's title",
    "hold that stands",
    "remark on an issue",
    "project reply",
  ])
    expect(finds("reads Synth", what), what).toBe(true);
  for (const what of ["Finished's description", "progress", "open's question", "passed"])
    expect(finds("reads Synth", what), what).toBe(false);
  expect(finds("reads Synth", "requirement's title")).toBe(true);
  expect(finds("reads Synth", "requirement's statement")).toBe(false);
  // Another project, but for what that shares with this one, and from where on it does.
  expect(finds("works in Synth", "Radio's Finished's title")).toBe(false);
  expect(finds("works in Synth", "Radio's topic for all of Synth's opening")).toBe(true);
  expect(finds("works in Synth", "Radio's reply shared with Synth")).toBe(true);
  for (const what of ["opening", "subject"])
    expect(finds("works in Synth", `Radio's topic shared from its reply's ${what}`)).toBe(
      // The subject the owner gave it is what the topic is called for everyone who has it.
      what === "subject",
    );
  expect(finds("works in Synth", "Radio's topic that was shared's opening")).toBe(false);
  expect(finds("works in Synth", "Radio's topic for one agent of Synth's opening")).toBe(false);
  expect(
    finds(
      "works in Synth, where one topic is for its name",
      "Radio's topic for one agent of Synth's opening",
    ),
  ).toBe(true);
  // What the owner keeps beside the work is for full access, but for the answer to a question.
  for (const what of ["owner's Research document", "owner's Decision document"]) {
    expect(finds("works in Synth", what), what).toBe(false);
    expect(finds("full, in Synth", what), what).toBe(true);
  }
  expect(finds("works in Synth", "rewritten decision's body")).toBe(true);
});

test("read-only access hears no date but a discussion's, and none moves the order", () => {
  const reads = accesses()["reads Synth"] as Access;
  const works = accesses()["works in Synth"] as Access;
  const word = (what: string) => h.words.get(what) ?? "";
  for (const what of ["Finished's title", "hold that stands", "requirement's title"]) {
    expect(look(reads, word(what)).results[0], what).not.toHaveProperty("date");
    expect(look(works, word(what)).results[0], what).toHaveProperty("date");
  }
  for (const what of ["remark on an issue", "project reply"])
    expect(look(reads, word(what)).results[0], what).toHaveProperty("date");
  // What changes in a text it doesn't read shows in nothing that it gets.
  const need = (title: string) => {
    const criteria = [{ text: "One" }];
    h.work(h.synth, { type: "requirement", fields: { title, statement: "It holds", criteria } });
    return [...requirements(h.get(h.synth)).values()].at(-1)?.record.id as string;
  };
  const older = need("The calliope stays");
  need("The calliope shows");
  const before = [reads, works].map((access) => JSON.stringify(look(access, "calliope")));
  h.work(h.synth, {
    ...{ type: "requirement", id: older, fields: { statement: "It holds in the rain" } },
  });
  expect(JSON.stringify(look(reads, "calliope"))).toBe(before[0]);
  // Whoever reads it finds what changed last first.
  expect(look(works, "calliope").results[0]?.title).toBe("The calliope stays");
});

test("each result leads to the whole text", () => {
  const access = accesses()["works in Synth"] as Access;
  const ask = (operation: string, payload: object) =>
    JSON.stringify(
      dispatch(
        h.store,
        { client: "g-Builder/s1", ...access },
        { schemaVersion: 1, requestId: uuid(), operation, payload },
      ),
    );
  let read = 0;
  for (const [what, word] of h.words) {
    for (const { key, link, request, revision, kind, in: where } of look(access, word).results) {
      // A note on a requirement is in the feed alone.
      if (kind === "Requirement" && where === "note") continue;
      const text = link
        ? ask("discussions", { id: link })
        : request
          ? ask("requests", { id: request })
          : kind === "Requirement"
            ? ask("requirements", { id: key })
            : ask("inspect", { id: key, ...(revision ? { revision } : {}) });
      expect(text, `${what}, ${where}`).toContain(word);
      read++;
    }
  }
  expect(read).toBeGreaterThan(80);
});

test("a result says what it is, where it stands and what became of it", () => {
  const access = accesses()["works in Synth"] as Access;
  const first = (what: string) => look(access, h.words.get(what) ?? "").results[0] as Reply;
  const today = new Date().toISOString().slice(0, 10);
  expect(first("Finished's title")).toEqual({
    ...{ key: "SY-1", title: `The ${h.words.get("Finished's title")} text`, kind: "Issue" },
    ...{ stage: "Done", date: today, in: "title" },
  });
  expect(first("comment on finished work")).toMatchObject({
    ...{ key: "SY-1", in: "comment", revision: expect.any(Number) },
    line: `The ${h.words.get("comment on finished work")} text`,
  });
  expect(first("step's title")).toMatchObject({ kind: "Subtask", taskOf: "SY-1" });
  expect(first("parked report's title")).toMatchObject({ triage: "parked" });
  expect(first("dropped report's title")).toMatchObject({ triage: "dropped" });
  expect(first("waiting report's title")).toMatchObject({ triage: "waiting" });
  const target = first("Target's title").key;
  expect(first("merged report's title")).toMatchObject({ triage: "merged", into: target });
  // What was written on merged work and on a step is on the issue that has it now.
  expect(first("talk on merged work")).toMatchObject({ key: target, in: "message" });
  expect(first("talk on a step")).toMatchObject({ key: "SY-1", in: "message" });
  expect(first("topic moved to an issue's opening")).toMatchObject({ key: target });
  expect(first("topic moved off an issue")).toMatchObject({ kind: "Discussion" });
  const word = (what: string) => `The ${h.words.get(what)} text`;
  expect(first("answered's question")).toMatchObject({
    ...{ kind: "Decision", status: "answered", answer: word("answered's option") },
    on: first("Asked about's title").key,
  });
  expect(first("open's why")).toMatchObject({ kind: "Question", status: "open", in: "question" });
  expect(first("dismissed's question")).toMatchObject({ kind: "Question", status: "dismissed" });
  expect(first("requirement's criterion")).toMatchObject({
    ...{ key: "SY-R1", kind: "Requirement", in: "criteria" },
  });
  expect(first("proposed statement")).toMatchObject({ key: "SY-R1", in: "proposal" });
  expect(first("why it was dropped")).toMatchObject({ status: "dropped" });
  expect(first("Radio's reply shared with Synth")).toMatchObject({
    ...{ kind: "Discussion", from: "Radio" },
  });
  expect(first("Epic's title")).toMatchObject({ kind: "Epic" });
});

test("when Hub can't read the discussions of another project, its own are still found", () => {
  const access = accesses()["works in Synth"] as Access;
  const p = h.get(h.synth) as Project;
  const o = { place: () => ({ key: null, title: "Radio" }), standing: () => undefined };
  const broken = () => {
    throw Error("No");
  };
  const own = h.words.get("project reply") ?? "";
  const some = findable({ ...h.store, shared: broken }, p, access, o);
  expect(some.talkFailed).toBe(true);
  expect((searchPage(some.things, own, 0, () => ({})) as Reply).count).toBe(1);
  const none = findable({ discussions: broken, notes: h.store.notes }, p, access, o);
  expect(none.talkFailed).toBe(true);
  expect((searchPage(none.things, own, 0, () => ({})) as Reply).count).toBe(0);
  const issue = h.words.get("Finished's title") ?? "";
  expect((searchPage(none.things, issue, 0, () => ({})) as Reply).count).toBe(1);
});

test("documents take full access, whatever else a grant says", () => {
  expect(mayRead({ write: false })).toEqual({ texts: false, documents: false });
  expect(mayRead({ write: false, full: true }).documents).toBe(false);
  expect(mayRead({ write: true })).toEqual({ texts: true, documents: false });
  expect(mayRead({ write: true, full: true })).toEqual({ texts: true, documents: true });
});
