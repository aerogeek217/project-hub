import { describe, expect, it } from "vitest";
import type { Project } from "../packages/contracts";
import type { Item } from "../packages/contracts/work";
import { discussionDesk, waitingForOwner } from "../packages/core/discussionDesk";
import { inboxRows } from "../packages/core/inboxPage";
import { issueStands, rowsOf } from "../packages/core/issueStands";
import { asksOwner } from "../packages/core/toOwner";
import { talkAsks, waitsFor } from "../packages/core/topics";
import { workspace } from "../packages/core/work";
import { agent, asks, remark, reply, talk, topic } from "./fixtures/issue-talk";
import { uuid } from "./timed";

/*
 * Whom a question is for that begins with "@Owner", and what the strip says of a message that only
 * has to be read (B184, PH-98): a third look.
 */
type Talk = Awaited<ReturnType<typeof talk>>;
const now = 0;
const waiting = (t: Talk) => waitingForOwner(t.store as never, t.store.discussedProjects());
/** What waits on an issue, each with why, and what the strip says while it is open. */
function strips(t: Talk, id: string) {
  const p = t.get(t.p) as Project;
  const given = { projects: [p], triage: [], left: [], owners: [], discussions: waiting(t) };
  const at = { standard: undefined, there: undefined, now };
  const rows = rowsOf(inboxRows({ ...given, ...at } as never), id);
  const item = workspace(p).items.get(id) as Item;
  return rows.map((row) => {
    const { says } = issueStands(
      p,
      item,
      { standard: { review: undefined, now }, there: undefined },
      row,
    );
    return [row.opens.pane === "discuss" ? waitsFor(row.opens.waiting) : row.opens.pane, says.text];
  });
}
const started = (t: Talk, n = 0) => {
  const first = t.store.discussions(t.p)[n]?.[0];
  return first?.type === "start" ? first.to : undefined;
};
const without = /You don't have to answer|You only have to read it/;

describe("whom a question that begins with @Owner is for (B184, B150)", () => {
  it("isn't the owner when it only begins with something of theirs", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    t.ask(t.p, "Builder/a", "claim", { id });
    t.say("Nav/a", asks(id, "@Owner's plan says brass. Where are the brass screws?"));
    // The rule for whom a text is written to leaves this out too (toOwner.ts).
    expect(started(t)).toBeNull();
    expect(strips(t, id).map(([why]) => why)).not.toContain("asks");
    // Otherwise nobody can close the issue until the owner has answered what was asked of Builder.
    expect(talkAsks(t.get(t.p) as Project, [id], waiting(t))).toEqual([]);
  });
  it("isn't the owner when it begins with the name of a package", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    t.ask(t.p, "Builder/a", "claim", { id });
    t.say("Nav/a", asks(id, "@owner/case or @radio/case, which one do you build with?"));
    expect(started(t)).toBeNull();
  });
  it("is the other agent when the text tells of the owner and then asks that one", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    t.ask(t.p, "Builder/a", "claim", { id });
    const { discussion } = t.say(
      "Nav/a",
      asks(id, "@Owner chose brass. @Builder, did you order the screws?"),
    );
    t.say("Builder/a", reply("Yes, they come on Monday.", { answer: true }), discussion);
    // Builder was asked and has answered, so nothing is left for the owner to answer.
    expect(strips(t, id).map(([why]) => why)).not.toContain("asks");
  });
  it("gives a request that is sent again the same answer", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    const again = { requestId: uuid() };
    const one = t.say("Nav/a", asks(id, "@Owner, brass or steel?"), undefined, again);
    expect(t.say("Nav/a", asks(id, "@Owner, brass or steel?"), undefined, again)).toEqual(one);
    expect(one.to).toEqual({ kind: "Owner" });
    t.mine(reply("Brass", { answer: true, seen: 1 }), one.discussion as string);
    expect(t.say("Nav/a", asks(id, "@Owner, brass or steel?"), undefined, again).discussion).toBe(
      one.discussion,
    );
    expect(waiting(t)).toEqual([]);
  });
  it("is the owner in a decision and in a topic on no issue, counted once until answered", async () => {
    const t = await talk();
    for (const kind of ["question", "decision"]) {
      const { discussion } = t.say("Nav/a", asks(null, "@Owner, brass or steel?", { kind }));
      expect(waiting(t).map(({ event }) => event.split("@")[0])).toEqual([kind]);
      t.say("Builder/a", reply("Steel", { answer: true }), discussion);
      const closes = { type: "resolve", text: "Steel", rationale: "It holds", seen: 2 };
      expect(t.say("Nav/a", closes, discussion).ok).toBe(false);
      expect(waiting(t)).toHaveLength(1);
      t.mine(reply("Brass", { answer: true, seen: 2 }), discussion as string);
      expect(waiting(t)).toEqual([]);
    }
  });
  it("tells the agent so, also in a topic on no issue where it said nobody in particular", async () => {
    const t = await talk();
    const sent = t.say("Nav/a", asks(null, "@Owner, brass or steel?"));
    expect(started(t)).toEqual({ kind: "Owner" });
    expect(sent.to).toEqual({ kind: "Owner" });
  });
  it("is a question also where the agent left out what kind it is, and not where it says update", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    const text = "@Owner should the front be black or grey?";
    const { discussion } = t.say("Nav/a", remark(id, text));
    expect(started(t)).toEqual({ kind: "Owner" });
    expect(waiting(t).map(({ event }) => event.split("@")[0])).toEqual(["question"]);
    t.mine(reply("Black", { answer: true, seen: 1 }), discussion as string);
    expect(waiting(t)).toEqual([]);
    const update = t.say("Nav/a", remark(id, text, { kind: "update" }));
    expect(update).toMatchObject({ ok: true });
    expect(update.to).toBeFalsy();
    const kinds = t.store.discussions(t.p).map(([one]) => one?.type === "start" && one.kind);
    expect(kinds.sort()).toEqual(["question", "update"]);
  });
  it("leaves a remark, another `to` and the owner's own question as they are", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    t.say("Nav/a", remark(id, "@Owner, it fits."));
    t.say("Nav/a", asks(id, "@Owner, brass?", { to: agent("Builder") }));
    t.mine({ type: "start", kind: "question", item: id, body: "@Owner is me. Brass?" });
    expect([0, 1, 2].map((n) => started(t, n)).filter((to) => to?.kind === "Owner")).toEqual([]);
  });
});

describe("what the strip says of a text that asks (B184, PH-98)", () => {
  const says = async (body: string) => {
    const t = await talk();
    const id = t.issue("Rear cover");
    t.say("Nav/a", remark(id, body));
    return strips(t, id)[0]?.[1];
  };
  for (const body of [
    "@Owner, _brass or steel?_",
    "@Owner 真鍮と鋼のどちらにしますか？",
    "@Owner, tell me whether you want brass or steel. I can't go on without that.",
  ])
    it(`doesn't say that they don't have to answer: ${body}`, async () => {
      expect(await says(body)).not.toMatch(without);
    });
  it("doesn't say so where the end of their question asks something back", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    const q = { type: "start", kind: "question", item: id, body: "Which hinge?", to: agent("Nav") };
    const discussion = t.mine(q);
    const text = "It depends. Do you want brass or steel?";
    t.say("Nav/a", { type: "resolve", text, rationale: "Both fit", seen: 1 }, discussion);
    expect(strips(t, id)).toHaveLength(1);
    expect(strips(t, id)[0]?.[1]).not.toMatch(without);
  });
  it("doesn't say so where a question of theirs is opened again with one for them", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    const q = { type: "start", kind: "question", item: id, body: "Which hinge?", to: agent("Nav") };
    const discussion = t.mine(q);
    t.say("Nav/a", { type: "resolve", text: "Brass", rationale: "Rust", seen: 1 }, discussion);
    const resolution = t.store.discussions(t.p)[0]?.at(-1)?.id;
    const reason = "Do you mean the front hinge or the rear one?";
    t.say("Nav/a", { type: "reopen", resolution, reason }, discussion);
    expect(strips(t, id)).toHaveLength(1);
    expect(strips(t, id)[0]?.[1]).not.toMatch(without);
  });
});

describe("what only has to be read stays until they say so (B184, B148)", () => {
  it("also when something else in the topic was in sight", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    const q = { type: "start", kind: "question", item: id, body: "Which hinge?", to: agent("Nav") };
    const discussion = t.mine(q);
    t.say("Nav/a", { type: "resolve", text: "Brass", rationale: "Rust", seen: 1 }, discussion);
    const resolution = t.store.discussions(t.p)[0]?.at(-1)?.id;
    t.say("Nav/a", { type: "reopen", resolution, reason: "It's out of stock." }, discussion);
    t.say("Nav/a", reply("I look for another one."), discussion);
    expect(waiting(t).map(({ event }) => event.split("@")[0])).toEqual(["reopened"]);
    // The page marks the last message by itself once it was in sight, and not the reopening.
    const entries = [t.store.discussions(t.p)[0]?.at(-1)?.id];
    const seen = { type: "seen", projectId: t.p, discussion, revision: 4, entries };
    expect(discussionDesk(t.store as never)(seen).ok).toBe(true);
    expect(waiting(t).map(({ event }) => event.split("@")[0])).toEqual(["reopened"]);
  });
  it("and one press is enough, for each kind and with two outcomes in one topic", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    const q = { type: "start", kind: "question", item: id, body: "Which hinge?", to: agent("Nav") };
    const discussion = t.mine(q);
    const read = () => {
      const [one] = waiting(t);
      const seen = { type: "seen", projectId: t.p, discussion, revision: 99 };
      discussionDesk(t.store as never)({ ...seen, entries: [one?.message] });
      return waiting(t).length;
    };
    t.say("Nav/a", { type: "resolve", text: "Brass", rationale: "Rust", seen: 1 }, discussion);
    expect(read()).toBe(0);
    const resolution = t.store.discussions(t.p)[0]?.at(-1)?.id;
    t.say("Nav/a", { type: "reopen", resolution, reason: "Out of stock." }, discussion);
    expect(waiting(t)).toHaveLength(1);
    expect(read()).toBe(0);
    t.say("Nav/a", { type: "resolve", text: "Steel", rationale: "There", seen: 3 }, discussion);
    expect(waiting(t)).toHaveLength(1);
    expect(read()).toBe(0);
  });
  it("a reminder in a topic of its own is in the Inbox once", async () => {
    const t = await talk();
    const { discussion } = t.say("Nav/a", topic("How I drill"));
    t.say("Nav/a", reply("@Owner, shall I go on?"), discussion);
    expect(waiting(t).map((one) => waitsFor(one))).toEqual(["names"]);
  });
});

describe("which texts ask the owner without `to` (B184, B148)", () => {
  const names = ["Builder", "Nav", "Owner Tools"];
  for (const text of [
    "@Owner, brass or steel?",
    "@owner: I have two. Which one?",
    "@Owner brass or steel?",
    "@Owner, _brass or steel?_",
    "@Owner 真鍮と鋼のどちらにしますか？",
  ])
    it(`does: ${text}`, () => expect(asksOwner(text, names)).toBe(true));
  for (const text of [
    "@Owner, look",
    "@Owner chose brass. Where are the screws?",
    "@Owner chose brass. @Builder, did you order the screws?",
    "@Owner chose brass, right? Did you order the screws, @Builder?",
    "@Owner Tools, yours?",
    "@Owner's plan says brass, right?",
    "@owner/case or @radio/case?",
    "@Owner-Tools, yours?",
    "`@Owner`, is that the name?",
    "@Owner, see https://example.com/?a=b for the list.",
    "Brass or steel, @Owner?",
    // These could be for them, but nothing tells them from questions to an agent. They still wait to
    // be read.
    "@Owner, shall I ask @Nav?",
    "@Owner, brass or steel? @Builder says brass.",
    "@Owner I need a decision. Brass or steel?",
  ])
    it(`doesn't: ${text}`, () => expect(asksOwner(text, names)).toBe(false));
});

describe("which texts without `to` are for the owner, once more (B184, B148)", () => {
  const names = ["Builder", "Nav"];
  for (const text of [
    "@Owner, brass it is. Can @Builder order the screws?",
    "@Owner, as you said, brass. Builder, did you order the screws?",
    "@Owner, for your information: brass.\n- @Builder: did you order the screws?",
    "@Owner, for your information: brass.\n**@Builder**, did you order the screws?",
  ])
    it(`asks another agent: ${text}`, () => expect(asksOwner(text, names)).toBe(false));
  // These still wait to be read, so they are milder.
  for (const text of [
    "@Owner\nBrass or steel?",
    "@Owner, I need a decision. Brass or steel?!",
    "**@Owner**, brass or steel?",
  ])
    it(`asks the owner: ${text}`, () => expect(asksOwner(text, names)).toBe(true));
  it("doesn't keep an issue open once the agent that was asked has answered", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    t.ask(t.p, "Builder/a", "claim", { id });
    const text = "@Owner, brass it is. Can @Builder order the screws?";
    const { discussion } = t.say("Nav/a", asks(id, text));
    t.say("Builder/a", reply("Yes, they come on Monday.", { answer: true }), discussion);
    expect(talkAsks(t.get(t.p) as Project, [id], waiting(t))).toEqual([]);
  });
  it("takes no time for 20,000 characters of what makes such patterns slow", () => {
    const n = 20_000;
    const fill = (part: string, end = "") => `@Owner, ${part.repeat(n)}`.slice(0, n) + end;
    const all = [",@a", ", @x ", " ", "?", "? * ", ".)", '."""', "\n", "`", "```\n", "\n> ", "a. "];
    const began = performance.now();
    for (const part of all) for (const end of ["", "x"]) asksOwner(fill(part, end), names);
    expect(performance.now() - began).toBeLessThan(1000);
  });
});

describe("a question that was opened again, in any order of what comes after (B184, B148)", () => {
  type Row = ReturnType<typeof waiting>[number];
  const kind = ({ event }: Row) => event.split("@")[0];
  it("can always be cleared, never comes back and stands there once", async () => {
    for (let run = 0; run < 60; run++) {
      let seed = run * 7919 + 17;
      const pick = (n: number) => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return (seed % 7919) % n;
      };
      const t = await talk();
      const id = t.issue("Rear cover");
      const q = { type: "start", kind: "question", body: "Which hinge?", to: agent("Nav") };
      const on = run % 3 ? { item: id } : { subject: "Hinge", audience: "project" };
      const discussion = t.mine({ ...q, ...on });
      const entries = () => t.store.discussions(t.p)[0] ?? [];
      const press = (one: Row) => {
        const message = one.message;
        if (waitsFor(one) !== "closed")
          return t.command({ type: "acknowledge", message }, discussion).ok;
        const seen = { type: "seen", projectId: t.p, discussion, revision: entries().length };
        return discussionDesk(t.store as never)({ ...seen, entries: [message] }).ok;
      };
      const pressed = new Set<string>();
      const said: string[] = [];
      const check = () => {
        const rows = waiting(t);
        const about = `${run}: ${said.join(", ")}`;
        expect(rows.filter(({ event }) => pressed.has(event)).map(kind), about).toEqual([]);
        expect(new Set(rows.map(({ message }) => message)).size, about).toBe(rows.length);
        return rows;
      };
      for (let step = 0; step < 12; step++) {
        const ended = entries()
          .filter(({ type }) => type === "resolve")
          .at(-1);
        const open = entries()
          .filter(({ type }) => /^re(solve|open)$/.test(type))
          .at(-1);
        const seen = entries().length;
        const who = pick(2) ? "Nav/a" : "Builder/a";
        const does = pick(7);
        if (does === 0) t.say(who, reply("I look for it."), discussion);
        else if (does === 1) t.say(who, reply("Look, @Owner."), discussion);
        else if (does === 2) t.say(who, reply("Brass.", { answer: true }), discussion);
        else if (does < 5 && open?.type !== "resolve") {
          const end = { type: "resolve", text: "Brass", rationale: "Rust", seen };
          t.say("Nav/a", end, discussion);
        } else if (does < 5)
          t.say("Nav/a", { type: "reopen", resolution: ended?.id, reason: "None" }, discussion);
        else {
          const [one] = check();
          if (!one) continue;
          expect(press(one), said.join(", ")).toBe(true);
          pressed.add(one.event);
        }
        said.push(["says", "calls", "answers", "turns", "turns"][does] ?? "press");
        check();
      }
      for (let left = check(); left[0]; left = check()) {
        expect(press(left[0])).toBe(true);
        pressed.add(left[0].event);
      }
    }
  }, 60_000);
});
