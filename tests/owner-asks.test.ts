import { describe, expect, it } from "vitest";
import {
  type AnswerInput,
  acceptAction,
  type Draft,
  failAction,
  goAction,
  noAction,
} from "../packages/core/answers";
import { queueFor } from "../packages/core/control";
import {
  answeredLines,
  askedWords,
  ownerAsks,
  replied,
  replyIn,
  stillAsked,
} from "../packages/core/ownerAsks";
import { questionsIn } from "../packages/core/questions";
import { requests } from "../packages/core/requests";
import { RequestDesk } from "./fixtures/requests";

const at = new Date("2026-12-24T12:00:00Z");
const desk = () => new RequestDesk(at);
const verify = (changed: string, more: object = {}) => ({ verify: { changed, ...more } });

describe("the questions in what an agent wrote (B144)", () => {
  it.each([
    ["The legend is new. Should it show on phones too?", ["Should it show on phones too?"]],
    ["- Blue or green for the case?\n2. Done.", ["Blue or green for the case?"]],
    ["**Do you want the old icon back?** I kept both.", ["**Do you want the old icon back?**"]],
    [
      "Keep it? Drop it? Which one do you want?\nWhich one do you want?",
      ["Which one do you want?"],
    ],
    // A window that asks, an address, code, and what the next words answer.
    ['It now asks "Delete this song?" first.', []],
    ['It asks "Delete this song? You can\'t undo it." first.', []],
    ["It asks “Delete this song? You can't undo it.” first.", []],
    ["Open https://example.com/list?page=2 to see it.", []],
    ["The rule is `is this a question?` now.", []],
    ["Is it any faster? Yes, by a fifth.", []],
    ["Why?", []],
    ["", []],
  ])("%j", (text, found) => expect(questionsIn(text)).toEqual(found));

  it("stays short, however much an agent asks", () => {
    const many = Array.from({ length: 9 }, (_, i) => `Do you want part ${i}?`).join("\n");
    expect(questionsIn(many)).toHaveLength(5);
    expect(questionsIn(`Do you want ${"more ".repeat(200)}of it?`)[0]).toHaveLength(300);
  });
});

describe("what the owner answers before they approve (B144, W26)", () => {
  const checkOn = (d: RequestDesk, id: string) => {
    const found = [...requests(d.p).values()].find((r) => r.on === id && r.kind === "verify");
    if (!found) throw Error("No check");
    return found;
  };

  it("holds a yes for a question of its own until that is answered, and shows the answer then", () => {
    const d = desk();
    const id = d.issue("Print the case");
    d.claim(id, -60);
    const question = d.ask(id, "Should it be black?", -59);
    d.deliver(id, -20, verify("It prints."));
    const check = checkOn(d, id);
    const asked = ownerAsks(d.p, [check]);
    expect(asked.open.map((r) => r.id)).toEqual([question]);
    expect(stillAsked(asked, {})).toBe("open");
    // Nothing they write in the check stands for an answer to that.
    expect(stillAsked(asked, { reply: "Black", noReply: true })).toBe("open");
    expect(askedWords(asked, "open").text).toBe(
      "Builder asked you something about this. Answer that first, and then you can approve it.",
    );
    // Answered in this window, it holds nothing any more, though it isn't saved yet.
    expect(ownerAsks(d.p, [check], (one) => one === question).open).toEqual([]);
    const answer = {
      type: "answer",
      id,
      request: question,
      outcome: "answered",
      choice: 0,
      note: "Matte",
    } as const;
    const line = { id: question, question: "“Should it be black?”", answer: "Yes: Matte" };
    expect(answeredLines(d.p, check)).toEqual([]);
    expect(answeredLines(d.p, check, () => answer)).toEqual([line]);
    d.act({ ...answer, decision: { id: crypto.randomUUID() } }, -10);
    expect(ownerAsks(d.p, [check]).open).toEqual([]);
    expect(answeredLines(d.p, check)).toEqual([line]);
  });

  it("holds it for a question in the text as well, until they write something or say it needs nothing", () => {
    const d = desk();
    const id = d.issue("Show a legend");
    d.deliver(id, -20, verify("There is a legend. Should it show on phones too?"));
    const asked = ownerAsks(d.p, [checkOn(d, id)]);
    expect(asked.inText).toMatchObject([
      { who: "Builder", questions: ["Should it show on phones too?"] },
    ]);
    for (const draft of [{}, { reply: " \n" }] as Draft[])
      expect(stillAsked(asked, draft)).toBe("text");
    expect(askedWords(asked, "text").text).toBe(
      "Builder asks you something here. Write an answer first, and then you can approve it.",
    );
    expect(stillAsked(asked, { reply: "Yes" })).toBeUndefined();
    expect(stillAsked(asked, { noReply: true })).toBeUndefined();
    expect(replyIn(asked, { reply: " Yes " })).toBe("Yes");
    // Not what they had typed before they said that it needs none, nor where nothing is asked.
    expect(replyIn(asked, { reply: "Yes", noReply: true })).toBe("");
    expect(replyIn({ open: [], inText: [] }, { reply: "Yes" })).toBe("");
  });

  it("asks nothing for how to test it, or what they should see", () => {
    const d = desk();
    const id = d.issue("Show a legend");
    const more = { test: "Does the legend open?", expected: "Is it blue on the left?" };
    d.deliver(id, -20, verify("There is a legend.", more));
    expect(ownerAsks(d.p, [checkOn(d, id)])).toEqual({ open: [], inText: [] });
  });

  it("sends what they wrote along with a yes, and after the words of a no", () => {
    const d = desk();
    const id = d.issue("Show a legend");
    d.deliver(id, -20, verify("There is a legend. Should it show on phones too?"));
    const r = checkOn(d, id);
    const note = (action: AnswerInput) => ("note" in action ? action.note : undefined);
    expect(note(replied(acceptAction(r), "No"))).toBe("No");
    expect(note(replied(goAction(r), "Blue"))).toBe("Blue");
    expect(replied(acceptAction(r), "")).toEqual(acceptAction(r));
    const bug = { id: "bug", title: "It flickers" };
    expect(note(replied(failAction(r, "It flickers", bug), "No"))).toBe(
      "It flickers\n\nAnswer to your question: No",
    );
    expect(note(replied(noAction(r, "Smaller"), "No"))).toContain("Smaller\n\nAnswer");
  });

  it("lets the agent read the answer that came with the yes, for a week", () => {
    const d = desk();
    const [id, quiet] = [d.issue("Show a legend"), d.issue("Move the knob")];
    d.deliver(id, -20, verify("There is a legend. Should it show on phones too?"));
    d.deliver(quiet, -20, verify("It moved."));
    d.act(replied(acceptAction(checkOn(d, id)), "Only on wide ones"), -10);
    d.act(acceptAction(checkOn(d, quiet)), -10);
    const read = (days: number) =>
      queueFor([d.p], "Builder", "builder/builder", undefined, at.getTime() + days * 86_400_000);
    const rows = read(0);
    expect(rows).toMatchObject([
      {
        id,
        stage: "Done",
        answered: [
          {
            question: "Should it show on phones too?",
            outcome: "answered",
            note: "Only on wide ones",
          },
        ],
      },
    ]);
    expect(read(8)).toEqual([]);
    // Nobody else hears of it.
    expect(queueFor([d.p], "Fixer", "fixer/fixer", undefined, at.getTime())).toEqual([]);
  });
});
