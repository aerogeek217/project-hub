import { describe, expect, test } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import { agentWrote, changedBy, stoppedBy } from "../packages/core/newer";
import { requests } from "../packages/core/requests";
import { requirements } from "../packages/core/requirements";
import { workspace } from "../packages/core/work";
import { hub } from "./fixtures/discussions";
import { LevelsDesk } from "./fixtures/levels-desk";
import { start } from "./fixtures/messages";
import { RequirementDesk } from "./fixtures/requirements-desk";

/*
 * The owner never answers something they haven't seen (B141, W21). A page says by which version
 * it answers, and here is the rule under it: the store takes no answer to one that isn't the
 * newest, whatever the page does. Nothing is written then.
 */
const at = new Date(2026, 11, 22, 12);
const request = (d: { p: Parameters<typeof requests>[0] }, id: string) => {
  const found = requests(d.p).get(id);
  if (!found) throw Error("No such request");
  return found;
};

describe("an answer to a version that isn't the newest is refused, and writes nothing", () => {
  /** What the owner reads, the answers they could give, and what happens meanwhile. */
  type Case = { d: LevelsDesk; answers: WorkInput[]; meanwhile: () => void };
  const again = (d: LevelsDesk, id: string) => () => void d.deliver(id, -10);
  const check = (meanwhile: (d: LevelsDesk, id: string) => () => void): Case => {
    const d = new LevelsDesk(at);
    const id = d.issue("Filter sweep");
    const request = d.deliver(id, -20);
    const followUps = [{ id: crypto.randomUUID(), title: "Louder" }];
    return {
      d,
      answers: [
        { type: "close", id, request },
        { type: "close", id, request, note: "Fine", followUps },
        { type: "return", id, request, note: "It clicks" },
      ],
      meanwhile: meanwhile(d, id),
    };
  };
  const cases: [string, () => Case][] = [
    ["a check that was sent again", () => check(again)],
    ["work that an agent took back", () => check((d, id) => () => d.claim(id, -10))],
    [
      "a plan",
      () => {
        const d = new LevelsDesk(at);
        d.handsOn();
        const id = d.issue("Filter sweep");
        const request = d.plan(id, "Sweep slower", "1. Turn it down.", -20);
        const answer = { type: "answer" as const, id, request };
        return {
          d,
          answers: [
            { ...answer, outcome: "answered", choice: 0 },
            { ...answer, outcome: "answered", choice: 1, note: "No" },
          ],
          meanwhile: () => {
            d.reword(id, "Slow filter sweep", -11);
            d.plan(id, "Sweep slower", "1. Turn it down.\n2. Say so.", -10);
          },
        };
      },
    ],
    [
      "a question that is settled",
      () => {
        const d = new LevelsDesk(at);
        const id = d.issue("Filter sweep");
        d.claim(id, -30);
        const answer = { type: "answer" as const, id, request: d.ask(id, "Low or band?", -20) };
        const decision = { id: crypto.randomUUID() };
        return {
          d,
          answers: [
            { ...answer, outcome: "answered", choice: 0, decision },
            { ...answer, outcome: "dismissed" },
          ],
          meanwhile: () => void d.act({ ...answer, outcome: "dismissed" }, -10),
        };
      },
    ],
    [
      "a change to a requirement that says something else by now",
      () => {
        const d = new LevelsDesk(at);
        const id = d.need("Stay in tune");
        d.propose({ title: "Stay in tune all night" }, "Shows are long.", id, -20);
        const view = requirements(d.p).get(id);
        if (!view?.proposal) throw Error("Nothing was suggested");
        const { revision: read } = view.record;
        const { revision: proposal } = view.proposal;
        return {
          d,
          answers: [{ type: "settle", id, proposal, outcome: "accept", read }],
          meanwhile: () => d.rewrite(id, { title: "Stay in tune for an hour" }, -10),
        };
      },
    ],
  ];
  test.each(cases)("%s", (_, make) => {
    const { d, answers, meanwhile } = make();
    const read = d.p;
    for (const answer of answers) {
      d.act(answer, 0);
      d.p = read;
    }
    meanwhile();
    const { revision } = d.p;
    for (const answer of answers) expect(() => d.act(answer, 0)).toThrow();
    expect(d.p.revision).toBe(revision);
  });

  test("any answer, once anything in the project was written", () => {
    const d = new RequirementDesk(at);
    const id = d.issue("Filter sweep");
    const read = d.deliver(id, -20);
    const { revision: expectedRevision } = d.p;
    d.issue("Case");
    const action: WorkInput = { type: "close", id, request: read };
    const cmd = { projectId: d.p.id, requestId: crypto.randomUUID(), expectedRevision, action };
    expect(d.work(cmd)).toMatchObject({ ok: false, reason: "conflict" });
    expect(workspace(d.p).items.get(id)?.stage).toBe("Review");
  });

  test("an idea or a report, once anything about it was written", async () => {
    const h = await hub();
    h.idea("Glide between notes");
    const [read] = h.list().projects;
    const work = read?.history.at(-1)?.work;
    if (!read || !work || !("item" in work)) throw Error("No idea");
    const { id } = work.item;
    const about = { id, outcome: "drop", note: "Not now", expectedRevision: read.revision };
    h.agent("Scout", "triage", about);
    for (const action of [
      { type: "triage", id, outcome: "drop", note: "No" },
      { type: "triage", id, outcome: "accept", lane: "Next" },
    ] as WorkInput[]) {
      const sent = { projectId: h.id, requestId: crypto.randomUUID(), action };
      expect(h.work({ ...sent, expectedRevision: read.revision })).toMatchObject({
        ...{ ok: false, reason: "conflict" },
      });
    }
    expect(h.list().projects[0]?.revision).toBe(read.revision + 1);
    h.close();
  });

  test("a message", async () => {
    const h = await hub();
    const { discussion } = h.agent("App", "discuss", start("Which bus?", "CAN or ARINC?"));
    const reply = (more: object) => {
      const action = { type: "reply", to: null, body: "CAN", ...more };
      const command = { requestId: crypto.randomUUID(), projectId: h.id, discussion, action };
      return h.discuss({ type: "write", command });
    };
    const says = { discussion, action: { type: "reply", to: null, body: "Forget CAN" } };
    h.agent("App", "discuss", says);
    // An answer says what it is to, and a remark can say it.
    expect(reply({ answer: true })).toMatchObject({ ok: false, reason: "invalid" });
    expect(reply({ answer: true, seen: 1 })).toMatchObject({ ok: false, reason: "changed" });
    expect(reply({ seen: 1 })).toMatchObject({ ok: false, reason: "changed" });
    const read = reply({ answer: true, seen: 2 });
    expect(read.ok && read.discussions[0]?.map((e) => e.type)).toEqual(["start", "reply", "reply"]);
    // Nothing of that is kept with it, and what they wrote themselves they have read.
    expect(JSON.stringify(read)).not.toContain('"seen"');
    expect(reply({ seen: 2 }).ok).toBe(true);
    // It is the window's word, and no agent's tool takes it.
    const told = { ...says, action: { ...says.action, seen: 1 } };
    expect(() => h.agent("App", "discuss", told)).toThrow();
    h.close();
  });
});

describe("what Hub says beside the buttons", () => {
  test("a newer version of a check, and work that was taken back", () => {
    const d = new LevelsDesk(at);
    const id = d.issue("Filter sweep");
    const first = d.deliver(id, -20);
    d.claim(id, -11);
    const gone = stoppedBy(d.p, request(d, first));
    expect(gone.next).toBeUndefined();
    expect(gone.text).toContain("Builder");
    const review = { type: "review", id, note: "Again", release: true } as WorkInput;
    const second = d.act(review, -10, "Builder");
    expect(stoppedBy(d.p, request(d, first))).toEqual({
      text: "Builder sent a newer version.",
      next: second,
    });
  });
  test("a newer plan", () => {
    const d = new LevelsDesk(at);
    d.handsOn();
    const id = d.issue("Filter sweep");
    const first = d.plan(id, "Sweep slower", "1. Turn it down.", -20);
    d.reword(id, "Slow filter sweep", -11);
    const second = d.plan(id, "Sweep slower", "1. Turn it down.\n2. Say so.", -10);
    expect(stoppedBy(d.p, request(d, first))).toEqual({
      text: "Builder sent a newer plan.",
      next: second,
    });
  });
  test("who changed some work since it was read, and nobody by name when no agent did", () => {
    const d = new LevelsDesk(at);
    const id = d.issue("Filter sweep");
    const { revision } = d.p;
    d.act({ type: "comment", id, note: "Fine" }, -5);
    expect(agentWrote(d.p, id)).toBeUndefined();
    expect(changedBy(d.p, id, revision)).toEqual({
      text: "This has changed since you opened it.",
    });
    d.act({ type: "comment", id, note: "Slower" }, -4, "Scout");
    expect(changedBy(d.p, id, revision)).toEqual({
      text: "Scout changed this while you had it open.",
      by: "Scout",
    });
  });
});
