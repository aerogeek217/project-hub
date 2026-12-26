import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { DiscussionsWaiting } from "../packages/contracts/discussions";
import { defaults } from "../packages/contracts/preferences";
import type { WorkInput } from "../packages/contracts/work";
import { answerWords, Outbox, passAction } from "../packages/core/answers";
import { fieldsOf } from "../packages/core/control";
import { owner } from "../packages/core/issuePanel";
import { writeOn } from "../packages/core/onNewest";
import { planChoice } from "../packages/core/plans";
import { type Request, requests } from "../packages/core/requests";
import { requirements } from "../packages/core/requirements";
import { Sends } from "../packages/core/sends";
import { afterLook, type Finishing, finishes, type Held, type Look } from "../packages/core/settle";
import { IdeaDesk } from "./fixtures/idea-desk";

/*
 * Whatever finishes work looks for a question to the owner in the messages right before it, and
 * there is one way for all of it (B150, W26, ADR 0071).
 */
const now = new Date("2026-12-22T12:00:00.000Z");

/** The code of the window, without its styles and its drawings. */
const sources = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((one) =>
    one.isDirectory()
      ? sources(join(folder, one.name))
      : /\.tsx?$/.test(one.name)
        ? [join(folder, one.name)]
        : [],
  );
test("the window writes to a project's work in one place, after the last look (B150, W26)", () => {
  const sends = sources("apps/web").flatMap((file) => {
    const text = readFileSync(file, "utf8");
    return [...text.matchAll(/(portfolio|desktop|bridge|hub)\s*\??\.\s*work\s*(\?\.)?\(/g)].map(
      ({ index }) => ({ file, before: text.slice(Math.max(0, index - 250), index) }),
    );
  });
  expect(sends.map(({ file }) => file)).toEqual([join("apps", "web", "catalog.ts")]);
  expect(sends[0]?.before).toContain("afterLook(");
  // Nor does it take the desktop's calls anywhere else, where nobody would find them by that.
  const taken = sources("apps/web").filter((file) =>
    /\bwork\b[^;\n]*\}\s*=\s*(window|globalThis)\.portfolio|portfolio\s*\??\.?\[/.test(
      readFileSync(file, "utf8"),
    ),
  );
  expect(taken).toEqual([]);
});

/** Whether a kind of write can finish work. A new one has to be added here, or types fail. */
const kinds: Record<WorkInput["type"], boolean> = {
  ...{ edit: true, review: true, close: true, verify: true, answer: true },
  ...{ create: false, accept: false, dismiss: false, order: false, claim: false, progress: false },
  ...{ handoff: false, release: false, retest: false, writes: false, assign: false, return: false },
  ...{ triage: false, comment: false, hold: false, unhold: false, unreserve: false, ask: false },
  ...{ keep: false, ownerCheck: false, scope: false, session: false, attach: false },
  ...{ document: false, snooze: false, requirement: false, requirementState: false },
  ...{ cite: false, groom: false, level: false, propose: false, settle: false, undo: false },
  endWait: false,
};

/** Asks the owner something on some work, and tries a write of theirs. */
async function tried(d: IdeaDesk, item: string, action: WorkInput) {
  const talk: DiscussionsWaiting = [
    {
      ...{ projectId: d.p.id, item, line: "Which one?", subject: "Which one?", who: "Nav" },
      ...{ discussion: crypto.randomUUID(), message: item, event: `question@${item}` },
      since: now.toISOString(),
    },
  ];
  let wrote = 0;
  const go = (look: Look, known: DiscussionsWaiting = [], anyway = false) =>
    afterLook(d.p, action, { look: async () => look, known: () => known, anyway }, async () => {
      wrote++;
      return { ok: true, project: d.p };
    });
  const held = async (...given: Parameters<typeof go>) => {
    const made = await go(...given);
    return made.ok ? "saved" : (made as Held).held;
  };
  const all = [
    ...[await held(talk), await held([]), await held("unread"), await held("unread", talk)],
    ...[await held("unread", [], true), await held("unreadable"), await held("unreadable", talk)],
    await held("unreadable", [], true),
  ];
  // With nothing asked, and with the owner's word where nobody can look.
  expect(wrote).toBe(2);
  return all;
}
const stopped = [
  ...["asked", "saved", "unread", "asked", "unread", "unreadable", "unreadable", "saved"],
];

test("each way to finish work is stopped by a question, and by not knowing of one (B150, W26)", async () => {
  const d = new IdeaDesk(now);
  const open = (on: string, plan = false) =>
    [...requests(d.p).values()].find(
      (r) => r.on === on && !r.resolution && !plan === (r.kind === "verify"),
    ) as Request;
  const knob = d.issue("Smooth the knob");
  const step = d.issue("Sand it", { kind: "Subtask", parent: knob });
  const done = (id: string): WorkInput => ({
    ...{ type: "edit", id },
    fields: { ...fieldsOf(d.item(id)), stage: "Done" },
  });
  // By its status, on the board, or as one of several, also for a question on a step in it.
  expect(await tried(d, knob, done(knob))).toEqual(stopped);
  expect(await tried(d, step, done(knob))).toEqual(stopped);
  // An epic, for itself and for what is in it.
  const tune = d.issue("Play a tune", { kind: "Epic" });
  const song = d.issue("Write a song", { parent: tune });
  expect(await tried(d, tune, done(tune))).toEqual(stopped);
  expect(await tried(d, song, done(tune))).toEqual(stopped);
  // Approved without a check, or by one, with the bugs that close along.
  expect(await tried(d, knob, { type: "close", id: knob })).toEqual(stopped);
  const lid = d.issue("Fit the lid");
  d.deliver(lid, -10);
  const bug = d.issue("It squeaks", { parent: lid });
  const pass = passAction(open(lid), [], [bug]);
  expect(await tried(d, lid, pass)).toEqual(stopped);
  expect(await tried(d, bug, pass)).toEqual(stopped);
  // Whole requirements, for the pieces that are accepted, and not for those that go back.
  const need = d.need("The lid closes");
  const [front, back] = [d.issue("Front lid"), d.issue("Back lid")];
  for (const id of [front, back]) {
    d.link(id, need);
    d.deliver(id, -5);
  }
  const some = {
    ...{ type: "verify", requests: [open(front).id, open(back).id], note: "The back one bends" },
    requirements: [{ id: need, met: false, criteria: [] }],
    back: [open(back).id],
  } as unknown as WorkInput;
  expect(finishes(d.p, some)).toEqual([front]);
  expect(await tried(d, front, some)).toEqual(stopped);
  expect(requirements(d.p).get(need)?.work).toEqual([front, back]);
  const whole = {
    ...{ type: "verify", requests: [open(front).id, open(back).id] },
    requirements: [{ id: need, met: true, criteria: [] }],
  } as unknown as WorkInput;
  expect(finishes(d.p, whole).sort()).toEqual([front, back].sort());
  // And the owner's yes to a plan.
  d.handsOn();
  const foot = d.issue("Fit the feet");
  d.plan(foot, "Screw them on", "They wobble");
  const go = (choice: number) =>
    ({ type: "answer", id: foot, request: open(foot, true).id, choice }) as unknown as WorkInput;
  expect(await tried(d, foot, go(planChoice.go))).toEqual(stopped);
  expect(finishes(d.p, go(planChoice.no))).toEqual([]);
});

test("what finishes nothing needs no look (B150, W26)", async () => {
  const d = new IdeaDesk(now);
  const [knob, panel] = [d.issue("Smooth the knob"), d.issue("Draw the panel", { stage: "Done" })];
  let looks = 0;
  const look = async () => {
    looks++;
    return "unreadable" as const;
  };
  const edit = (id: string, more: object) =>
    ({ type: "edit", id, fields: { ...fieldsOf(d.item(id)), ...more } }) as WorkInput;
  for (const action of [
    ...[edit(knob, { stage: "Doing" }), edit(knob, { stage: "Review" }), edit(knob, {})],
    ...[edit(knob, { assignee: null }), edit(panel, { stage: "To do" }), edit(panel, {})],
    { type: "claim", id: knob, worker: owner },
    { type: "hold", id: knob, reason: "Not now" },
    { type: "return", id: knob, note: "Again" },
    { type: "review", id: knob, note: "Ready" },
    { type: "comment", id: knob, note: "Nice" },
  ] as WorkInput[])
    expect(
      (
        await afterLook(d.p, action, { look, known: () => [] }, async () => ({
          ...{ ok: true, project: d.p },
        }))
      ).ok,
    ).toBe(true);
  expect(looks).toBe(0);
  const known: Finishing["type"][] = ["edit", "review", "close", "verify", "answer"];
  const finishing = Object.entries(kinds).flatMap(([type, can]) => (can ? [type] : []));
  expect(finishing.sort()).toEqual([...known].sort());
});

test("the owner's own report on an agent's step finishes it, so a question stops that too (B150)", async () => {
  const d = new IdeaDesk(now);
  const knob = d.issue("Smooth the knob");
  d.claim(knob, -50);
  const step = d.act(
    { type: "create", fields: { kind: "Subtask", title: "Sand it", parent: knob } },
    -45,
    "Builder",
  );
  const review = { type: "review", id: step, note: "Ready", release: true } as WorkInput;
  // The owner takes over once nobody works on it any more. Nobody checks a step after that.
  d.act({ type: "claim", id: step, worker: owner } as WorkInput, -1);
  expect(finishes(d.p, review)).toEqual([step]);
  d.act(review, 0);
  expect(d.item(step).stage).toBe("Done");
});

/** How an agent can ask, a moment before the owner's write goes out. */
const waysToAsk = ["with choices", "in the messages"] as const;
/** What the messages give then, for work that a question is on. */
const inTalk = (d: IdeaDesk, item: string): DiscussionsWaiting => [
  {
    ...{ projectId: d.p.id, item, line: "Which one?", subject: "Which one?", who: "Nav" },
    ...{ discussion: crypto.randomUUID(), message: item, event: `question@${item}` },
    since: now.toISOString(),
  },
];

test("a question that came a moment ago keeps work from Done in the panel too, also on a step in it (B150, W26)", async () => {
  for (const how of waysToAsk)
    for (const on of ["itself", "a step"]) {
      const d = new IdeaDesk(now);
      const knob = d.issue("Smooth the knob");
      const step = d.issue("Sand it", { kind: "Subtask", parent: knob });
      // What the panel shows, before the agent asks.
      const read = d.p;
      const fields = { ...fieldsOf(d.item(knob)), stage: "Done" };
      let talk: DiscussionsWaiting = [];
      if (how === "in the messages") talk = inTalk(d, on === "itself" ? knob : step);
      else d.ask(on === "itself" ? knob : step, "Which paper?", -1);
      const sends = new Sends(read, {
        submit: (p, action, requestId) =>
          afterLook(p, action, { look: async () => talk, known: () => [] }, async () =>
            d.work({ projectId: p.id, requestId, action, expectedRevision: p.revision }),
          ),
        read: async () => d.p,
        show: () => {},
        words: ({ reason }) => reason,
      });
      const action = { type: "edit", id: knob, fields } as WorkInput;
      const sent = await writeOn(sends, { read, latest: read, action, words: defaults() });
      expect([sent.ok, d.item(knob).stage], `${how}, on ${on}`).toEqual([false, "To do"]);
      if (how === "with choices" && on === "a step")
        expect(sent).toMatchObject({
          text: "SY-1 has SY-2 in it, which waits for your answer, so nothing was saved.",
        });
    }
});

test("a requirement that isn't met accepts no piece that somebody just asked about (B150, W26, B62)", async () => {
  for (const how of waysToAsk) {
    const d = new IdeaDesk(now);
    const need = d.need("The lid closes");
    const [front, back] = [d.issue("Front lid"), d.issue("Back lid")];
    for (const id of [front, back]) {
      d.link(id, need);
      d.deliver(id, -5);
    }
    const open = (on: string) =>
      [...requests(d.p).values()].find(
        (r) => r.on === on && !r.resolution && r.kind === "verify",
      ) as Request;
    const action = {
      ...{ type: "verify", requests: [open(front).id, open(back).id], note: "The back bends" },
      requirements: [{ id: need, wording: requirements(d.p).get(need)?.wording, met: false }],
      back: [open(back).id],
    } as unknown as Parameters<Outbox["post"]>[1]["action"];
    let talk: DiscussionsWaiting = [];
    const outbox = new Outbox({
      send: (p, action, requestId) =>
        afterLook(p, action, { look: async () => talk, known: () => [] }, async () =>
          d.work({ projectId: p.id, requestId, action, expectedRevision: p.revision }),
        ),
      project: () => d.p,
      ...{ reload: async () => {}, saved: () => {}, changed: () => {}, leave: () => {} },
    });
    const [request, other] = [open(front).id, open(back).id];
    outbox.post(d.p, { id: crypto.randomUUID(), request, with: [other], action });
    if (how === "with choices") d.ask(front, "Which hinge?", -1);
    else talk = inTalk(d, front);
    await outbox.flush();
    const [entry] = outbox.list();
    expect(entry, how).toMatchObject({ state: "refused", refusal: { reason: "asked" } });
    if (entry) expect(answerWords(entry, d.p).text).toContain("asked you something about SY-1");
    expect([front, back].map((id) => d.item(id).stage)).toEqual(["Review", "Review"]);
  }
});
