import { describe, expect, it } from "vitest";
import type { Project } from "../packages/contracts";
import { discussionDesk, waitingForOwner } from "../packages/core/discussionDesk";
import { asksOwner } from "../packages/core/toOwner";
import { talkAsks } from "../packages/core/topics";
import { agent, asks, move, reply, talk } from "./fixtures/issue-talk";

/*
 * Whom a question that begins with "@Owner" is for when it goes on to call an agent, and what
 * clears a reopened question (B184, PH-98): a last look.
 */
type Talk = Awaited<ReturnType<typeof talk>>;
const waiting = (t: Talk) => waitingForOwner(t.store as never, t.store.discussedProjects());
const kinds = (t: Talk) => waiting(t).map(({ event }) => event.split("@")[0]);
const names = ["Builder", "Nav"];

describe("a text that names the owner first and asks an agent (B184, B148)", () => {
  // The commit before this one left these with the agent.
  for (const text of [
    "@Owner approved it, @Builder can you order the screws?",
    "@Owner says brass, did you order the screws, @Builder?",
    "@Owner, brass it is. @Builder, the old screws don't fit. Can you order new ones?",
    "@Owner, for your information: brass.\n@Builder:\n- Did you order the screws?",
    "@Owner, brass it is. Why? It doesn't rust. @Builder, please order the screws.",
  ])
    it(`asks the agent: ${text}`, () => expect(asksOwner(text, names)).toBe(false));
  // These were the owner's before as well.
  for (const text of [
    "@Owner, brass it is, so @Builder, can you order the screws?",
    "@Owner, brass it is. Hey Builder, did you order the screws?",
    "@Owner, brass it is. **Builder**, did you order the screws?",
    "@Owner, brass it is.\n- Builder: did you order the screws?",
    "@Owner, brass it is. Why? It doesn't rust.",
  ])
    it(`doesn't ask the owner either: ${text}`, () => expect(asksOwner(text, names)).toBe(false));
  it("doesn't keep an issue open once the agent that was asked has answered", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    t.ask(t.p, "Builder/a", "claim", { id });
    const text = "@Owner, brass it is. @Builder, the old screws don't fit. Can you order new ones?";
    const { discussion } = t.say("Nav/a", asks(id, text));
    t.say("Builder/a", reply("Yes, they come on Monday.", { answer: true }), discussion);
    expect(talkAsks(t.get(t.p) as Project, [id], waiting(t))).toEqual([]);
  });
});

describe("odd names (B184)", () => {
  for (const [text, known, is] of [
    ["@Owner, brass?", [], true],
    ["@Owner, brass?", ["Owner"], true],
    ["@Owner, brass?", ["C++ (v2) [x]*", "a|b", "$^", ".", "\\"], true],
    ["@Owner, brass it is. C++ (v2) [x]*, did you order?", ["C++ (v2) [x]*"], false],
    ["@Owner (QA), yours?", ["Owner (QA)"], false],
    ["**@Owner Tools**, yours?", ["Owner Tools"], false],
    ["@Owner.bot, yours?", ["Owner.bot"], false],
    ["@Owner:QA, yours?", ["Owner:QA"], false],
  ] as [string, string[], boolean][])
    it(`${text} with ${JSON.stringify(known)}`, () => expect(asksOwner(text, known)).toBe(is));
  // It took the square of its length, which is minutes for this one.
  it("reads a word of any length at once (B106)", () => {
    const long = "a".repeat(300_000);
    for (const text of ["@Owner, oak? Yes.", "@Owner, is it oak? Yes.", "@Owner is it oak?"])
      expect(asksOwner(text.replace(/oak/i, long), names)).toBe(asksOwner(text, names));
  });
});

describe("a reopened question of the owner's can be cleared (B184, B148)", () => {
  /** The button, for the first thing that waits. */
  const press = (t: Talk) => {
    const [one] = waiting(t);
    if (!one) return;
    const { discussion, message, event } = one;
    if (!/^(outcome|reopened)@/.test(event))
      return t.mine({ type: "acknowledge", message }, discussion);
    const seen = { type: "seen", projectId: t.p, discussion, revision: 99, entries: [message] };
    return discussionDesk(t.store as never)(seen as never);
  };
  async function reopened(...answers: string[]) {
    const t = await talk();
    const id = t.issue("Rear cover");
    const q = { type: "start", kind: "question", item: id, body: "Which hinge?", to: agent("Nav") };
    const discussion = t.mine(q);
    t.say("Nav/a", { type: "resolve", text: "Brass", rationale: "Rust", seen: 1 }, discussion);
    const resolution = t.store.discussions(t.p)[0]?.at(-1)?.id;
    t.say("Nav/a", { type: "reopen", resolution, reason: "Out of stock." }, discussion);
    for (const one of answers) t.say("Nav/a", reply(one, { answer: true }), discussion);
    return { t, id, discussion };
  }
  it("with one press on an issue, and it stays gone when the topic moves", async () => {
    const { t, id, discussion } = await reopened("Steel.");
    expect(kinds(t)).toEqual(["reopened"]);
    press(t);
    expect(kinds(t)).toEqual([]);
    t.mine(move(null), discussion);
    expect(kinds(t)).toEqual(["answer"]);
    press(t);
    expect(kinds(t)).toEqual([]);
    t.mine(move(id), discussion);
    expect(kinds(t)).toEqual([]);
  });
  it("by writing", async () => {
    const { t, discussion } = await reopened("Steel.");
    t.mine(reply("Fine."), discussion);
    expect(kinds(t)).toEqual([]);
  });
  it("after an answer that names the owner, which is a press of its own", async () => {
    const { t } = await reopened("Steel, @Owner.");
    expect(kinds(t)).toEqual(["mention"]);
    press(t);
    expect(kinds(t)).toEqual(["reopened"]);
    press(t);
    expect(kinds(t)).toEqual([]);
  });
});
