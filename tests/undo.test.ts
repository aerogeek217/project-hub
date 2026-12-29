import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import type { WorkInput } from "../packages/contracts/work";
import { entriesOn, entrySaid, workSaid } from "../packages/core/activity";
import { historySince } from "../packages/core/clients";
import { fieldsOf } from "../packages/core/control";
import { undoneSince } from "../packages/core/hearsBack";
import { requests } from "../packages/core/requests";
import { answerAt, endedBy, lastAnswerOn, undoable, undoWords } from "../packages/core/undo";
import { undoHeard } from "../packages/core/undoNews";
import { workspace } from "../packages/core/work";
import { asBuilder, asCoordinator, bench, issue, owner, texts } from "./fixtures/requirements";

/* What the owner takes back, by hand: the words, who may, and what counts as one answer (B166). */
type Bench = ReturnType<typeof bench>;
const uuid = () => crypto.randomUUID();
const minute = 60_000;
const later = (b: Bench) => {
  b.state.now = new Date(b.state.now.getTime() + minute);
};
/** Finished work that waits for the owner's check. */
function finished(b: Bench, more: object = {}) {
  const id = b.act(issue("Tune the filter", more));
  later(b);
  const request = b.deliver(id);
  later(b);
  return { id, request };
}
const undo = (b: Bench, event = b.state.p.revision, as = owner) =>
  b.act({ type: "undo", event } as WorkInput, as);
const why = (run: () => unknown) => {
  try {
    run();
  } catch (e) {
    const { reason, why: words } = e as { reason?: string; why?: string };
    return { reason, words };
  }
  return undefined;
};
const claims = (b: Bench, id: string, as = asBuilder) =>
  b.act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as);

test("an approval goes back, and the check is open again as it was", () => {
  const b = bench();
  const { id, request } = finished(b);
  const before = b.item(id);
  b.act({ type: "close", id, request, note: "Sounds right" });
  expect(b.item(id).stage).toBe("Done");
  expect(lastAnswerOn(b.state.p, id)?.words).toBe("approved this");
  undo(b);
  expect(b.item(id)).toEqual(before);
  expect(b.request(request).resolution).toBeUndefined();
  expect(lastAnswerOn(b.state.p, id)).toBeUndefined();
  // Nothing is deleted. The issue's activity shows both, and so does the project's history.
  const said = entriesOn(b.state.p, id).map((one) =>
    "back" in one ? "back" : entrySaid(one, () => "").text,
  );
  expect(said.slice(-2)).toEqual(["You approved this", "back"]);
  const { items } = workspace(b.state.p);
  const lines = b.state.p.history.map((one) => workSaid(one, items, b.state.p));
  expect(lines.slice(-2)).toEqual([
    "You approved “Tune the filter”",
    "You undid this: you approved “Tune the filter”",
  ]);
});

test("only the owner takes back what they decided", () => {
  const b = bench();
  const { id, request } = finished(b);
  b.act({ type: "close", id, request });
  for (const as of [asBuilder, asCoordinator]) {
    expect(why(() => undo(b, undefined, as))).toEqual({
      reason: "forbidden",
      words: undoWords.owner,
    });
    // Nor can one say that what it writes belongs to an answer of the owner's.
    const cmd = { type: "comment", id, note: "Fine" } as WorkInput;
    expect(why(() => b.part(cmd, uuid(), as))).toEqual({
      reason: "forbidden",
      words: undoWords.part,
    });
  }
  expect(b.item(id).stage).toBe("Done");
});

test("what an agent decided isn't the owner's to undo, and nor is who works on something", () => {
  const b = bench();
  const { id } = finished(b);
  b.act({ type: "return", id, note: "No" }, asCoordinator);
  expect(undoable(b.state.p, b.state.p.revision)).toEqual({ why: undoWords.none });
  claims(b, id);
  b.act({ type: "release", id });
  expect(undoable(b.state.p, b.state.p.revision)).toEqual({ why: undoWords.none });
  expect(undoable(b.state.p, 9999)).toEqual({ why: undoWords.none });
});

test("it can't once someone has built on it, and the words say who did what", () => {
  const cases: [string, (b: Bench, id: string) => unknown, string][] = [
    ["claim", (b, id) => claims(b, id), "Builder has already started on this."],
    [
      "message",
      (b, id) => b.act({ type: "comment", id, note: "On it" }, asBuilder),
      "Builder has written about this since.",
    ],
    ["own change", (b, id) => b.move(id, { priority: "High" }), "You've changed this since."],
    [
      "question",
      (b, id) => {
        claims(b, id);
        b.act(
          {
            ...{ type: "ask", id, kind: "decide" },
            decide: {
              question: "Which?",
              options: [{ title: "A" }, { title: "B" }],
              fallback: "A",
            },
          } as WorkInput,
          asBuilder,
        );
      },
      // What came first is what ended it.
      "Builder has already started on this.",
    ],
  ];
  for (const [name, run, words] of cases) {
    const b = bench();
    const { id, request } = finished(b);
    b.act({ type: "return", id, request, note: "It hums" });
    const { revision } = b.state.p;
    later(b);
    run(b, id);
    const answer = answerAt(b.state.p, revision);
    expect(answer && endedBy(b.state.p, answer, id)?.text, name).toBe(words);
    expect(why(() => undo(b, revision))?.words, name).toBe(words.replace("this", "PS-1"));
  }
});

test("work that only the answer let begin ends it, and other work doesn't", () => {
  const b = bench();
  const { id, request } = finished(b);
  const next = b.act(issue("Label the box", { dependencies: [id] }));
  const other = b.act(issue("Draw the logo"));
  b.act({ type: "close", id, request });
  const { revision } = b.state.p;
  const ended = () => {
    const answer = answerAt(b.state.p, revision);
    return answer && endedBy(b.state.p, answer, id);
  };
  claims(b, other);
  expect(ended()).toBeUndefined();
  claims(b, next);
  expect(ended()).toMatchObject({
    text: "Builder has already started on PS-2, which was blocked by this.",
    ...{ on: next, owner: false },
  });
  expect(why(() => undo(b, revision))?.words).toBe(
    "Builder has already started on PS-2, which was blocked by PS-1.",
  );
});

test("follow-ups and a bug are put away, and one that someone took up keeps the answer", () => {
  const b = bench();
  const { id, request } = finished(b);
  const [more, bug] = [uuid(), uuid()];
  b.act({ type: "close", id, request, followUps: [{ id: more, title: "Try it outdoors" }] });
  undo(b);
  expect(b.item(more).suggestion).toBe("dismissed");
  expect(b.item(id).stage).toBe("Review");
  later(b);
  b.act({ type: "return", id, request, note: "Hums", bug: { id: bug, title: "Hum" } });
  const { revision } = b.state.p;
  b.act({ type: "comment", id: bug, note: "I hear it" }, asBuilder);
  expect(why(() => undo(b, revision))?.words).toBe(
    "Builder has written about PS-3 since, which came from PS-1.",
  );
});

test("one answer about several things goes back as one", () => {
  const b = bench();
  const need = b.need("Stays in tune", { criteria: texts("Within a cent") });
  const [one, two] = [finished(b), finished(b)];
  for (const { id } of [one, two]) b.cite(id, [need]);
  const before = [b.item(one.id), b.item(two.id), b.status(need)];
  b.verify([need], [one.request, two.request]);
  expect(b.status(need)).toBe("verified");
  const { revision } = b.state.p;
  // Whichever of its entries is named, and each of the two issues has the line.
  for (const id of [one.id, two.id, need])
    expect(lastAnswerOn(b.state.p, id)?.answer.event, id).toBe(revision);
  undo(b, lastAnswerOn(b.state.p, one.id)?.answer.first);
  expect([b.item(one.id), b.item(two.id), b.status(need)]).toEqual(before);
});

test("several writes that say they are one answer go back as one (closing an epic)", () => {
  const b = bench();
  const epic = b.act(issue("Panel", { kind: "Epic" }));
  const [one, two] = ["Knobs", "Lights"].map((title) => b.act(issue(title, { parent: epic })));
  if (!one || !two) throw Error();
  const before = [epic, one, two].map(b.item);
  const part = uuid();
  b.part({ type: "dismiss", id: one }, part);
  later(b);
  // A minute later, after a look that failed, it goes on.
  b.part({ type: "dismiss", id: two }, part);
  later(b);
  const fields = { ...fieldsOf(b.item(epic)), stage: "Done" as const };
  b.part({ type: "edit", id: epic, fields }, part);
  expect([b.item(one).suggestion, b.item(epic).stage]).toEqual(["dismissed", "Done"]);
  expect(lastAnswerOn(b.state.p, epic)?.words).toBe("closed this");
  undo(b);
  expect([epic, one, two].map(b.item)).toEqual(before);
});

test("an answer from before schema 42 is known by the moment its entries share", () => {
  const b = bench();
  const { id, request } = finished(b);
  const more = uuid();
  b.act({ type: "close", id, request, followUps: [{ id: more, title: "Try it outdoors" }] });
  later(b);
  const other = b.act(issue("Draw the logo"));
  // As an older Hub wrote it.
  const old = b.state.p.history.map(({ part: _part, ...entry }) => entry);
  b.state.p = { ...b.state.p, id: uuid(), history: old };
  const event = lastAnswerOn(b.state.p, id)?.answer.event ?? 0;
  expect(answerAt(b.state.p, event)?.entries).toHaveLength(2);
  undo(b, event);
  expect(b.item(id).stage).toBe("Review");
  expect(b.item(more).suggestion).toBe("dismissed");
  expect(b.item(other).suggestion).toBeUndefined();
});

test("taken back twice, or given again and taken back again", () => {
  const b = bench();
  const { id, request } = finished(b);
  b.act({ type: "close", id, request });
  const first = b.state.p.revision;
  undo(b, first);
  expect(why(() => undo(b, first))?.words).toBe(undoWords.already);
  // Undo itself is no answer.
  expect(why(() => undo(b))?.words).toBe(undoWords.none);
  b.act({ type: "return", id, request, note: "It hums" });
  expect(lastAnswerOn(b.state.p, id)?.words).toBe("sent this back");
  expect(requests(b.state.p).get(request)?.resolution?.outcome).toBe("failed");
  undo(b);
  expect(b.item(id).stage).toBe("Review");
});

test("a merge or an idea turned into a requirement goes back, also the requirement it made", () => {
  const b = bench();
  const idea = b.act(issue("Save presets", {}, { suggest: true, origin: "idea" }), asBuilder);
  const before = b.item(idea);
  const need = b.act({
    ...{ type: "requirement", from: { type: "item", id: idea } },
    fields: { title: "Presets are kept" },
  } as WorkInput);
  expect(lastAnswerOn(b.state.p, idea)?.words).toBe("made this a requirement");
  undo(b);
  expect(b.item(idea)).toEqual(before);
  expect(b.status(need)).toBe("dropped");
});

test("an agent that read the answer is told once what was taken back and what holds", () => {
  const b = bench();
  const { id, request } = finished(b);
  const read = b.state.p.revision;
  b.act({ type: "close", id, request });
  const seen = b.state.p.revision;
  undo(b);
  const says =
    "The owner took back that they approved PS-1, so it's waiting for their review again.";
  const [heard, ...more] = undoneSince(b.state.p, seen);
  expect(heard && [heard.revision, undoHeard(b.state.p, heard)]).toEqual([seen + 1, says]);
  expect(more).toEqual([]);
  // It was there and gone again before this one looked.
  expect(undoneSince(b.state.p, read)).toEqual([]);
  expect(undoneSince(b.state.p, seen + 1)).toEqual([]);
  expect(historySince(b.state.p, read, b.notes).history).toMatchObject([
    { revision: seen, type: "close", undoneBy: seen + 1, key: "PS-1" },
    { revision: seen + 1, type: "undo", undid: seen, says },
  ]);
});

test("a project that was put off comes back on the day it had before", () => {
  const b = bench();
  b.act({ type: "snooze", date: "2027-01-05" });
  undo(b);
  const day = () => (b.state.p as Project).revisitDate ?? null;
  expect(day()).toBe(null);
  b.act({ type: "snooze", date: "2027-01-05" });
  b.act({ type: "snooze", date: "2027-02-01" });
  undo(b);
  expect(day()).toBe("2027-01-05");
});
