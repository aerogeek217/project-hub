import { describe, expect, it } from "vitest";
import {
  type AnswerInput,
  acceptAction,
  answerWords,
  type Draft,
  failAction,
  goAction,
  noAction,
  Outbox,
  passAction,
} from "../packages/core/answers";
import { checksOf } from "../packages/core/checks";
import { queueFor } from "../packages/core/control";
import { Drafts } from "../packages/core/drafts";
import {
  answeredLines,
  askedWords,
  ownerAsks,
  replied,
  replyIn,
  stillAsked,
  textsAsked,
} from "../packages/core/ownerAsks";
import { questionsIn } from "../packages/core/questions";
import { type Request, requests } from "../packages/core/requests";
import { wholePass } from "../packages/core/wholeAnswer";
import { LevelsDesk } from "./fixtures/levels-desk";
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
    ["Does it still click? No.", []],
    // Words that only start as an answer does are none.
    ["Blue or green for it? No strong preference from me.", ["Blue or green for it?"]],
    ["Which one should I keep? Not sure which you use.", ["Which one should I keep?"]],
    [
      "Do you want it on phones? Because it is slow there, I left it out.",
      ["Do you want it on phones?"],
    ],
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
    const replyTo = textsAsked(asked);
    expect(stillAsked(asked, { reply: "Yes", replyTo })).toBeUndefined();
    expect(stillAsked(asked, { noReply: true, replyTo })).toBeUndefined();
    expect(replyIn(asked, { reply: " Yes ", replyTo })).toBe("Yes");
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

describe("an answer and the question it was for (B144)", () => {
  const openCheck = (d: RequestDesk, id: string) => {
    const r = [...requests(d.p).values()].find(
      (one) => one.on === id && one.kind === "verify" && !one.resolution,
    );
    if (!r) throw Error("No check");
    return { requests: [r], requirements: [], closes: [] };
  };
  const rounds = () => {
    const d = desk();
    const id = d.issue("Show a legend");
    d.deliver(id, -40, verify("There is a legend. Should it show on phones too?"));
    const first = openCheck(d, id);
    const replyTo = textsAsked(ownerAsks(d.p, first.requests));
    return { d, id, key: first.requests[0]?.id ?? "", replyTo, drafts: new Drafts() };
  };

  it("asks again after another round that asks something else, and keeps the words", () => {
    const { d, id, key, replyTo, drafts } = rounds();
    drafts.keep(key, { reply: "Yes, please", replyTo });
    d.deliver(id, -10, verify("The legend is shorter. Can I delete the old one for good?"));
    const now = openCheck(d, id);
    const asked = ownerAsks(d.p, now.requests);
    const draft = drafts.of(d.p, now);
    expect(draft.reply).toBe("Yes, please");
    expect(stillAsked(asked, draft)).toBe("new");
    expect(askedWords(asked, "new", draft).text).toBe(
      "Builder asks something else since you wrote your answer. Look at that first, and then you can approve it.",
    );
    // With a no they go along as they are, and say what they were about.
    expect(replyIn(asked, draft)).toBe(
      "Yes, please (I wrote this about: Should it show on phones too?)",
    );
  });
  it("takes no tick along that one needs no answer, unless the same is asked", () => {
    for (const [changed, left] of [
      ["Shorter now. Can I delete the old one for good?", "text"],
      ["Shorter now. Should it show on phones too?", undefined],
    ] as const) {
      const { d, id, key, replyTo, drafts } = rounds();
      drafts.keep(key, { noReply: true, replyTo });
      d.deliver(id, -10, verify(changed));
      const now = openCheck(d, id);
      expect(stillAsked(ownerAsks(d.p, now.requests), drafts.of(d.p, now))).toBe(left);
    }
  });
});

describe("whoever asked hears the answer (B144)", () => {
  const heard = (d: RequestDesk, agent: string) =>
    queueFor([d.p], agent, `${agent}/${agent}`, undefined, at.getTime())
      .flatMap((row) => row.answered ?? [])
      .map(({ question, note }) => [question, note]);
  const openOn = (d: RequestDesk, id: string): Request => {
    const r = [...requests(d.p).values()].find((one) => one.on === id && !one.resolution);
    if (!r) throw Error("Nothing waits");
    return r;
  };
  const changed = "It is tinted. Should the lid match?";
  const delegated = () => {
    const d = new LevelsDesk(at);
    d.delegate();
    d.connect();
    const id = d.issue("Tint the case");
    d.send(id, "Builder", -20, { changed });
    return { d, id };
  };

  it("when a coordinator closed the work and the owner only looks at it", () => {
    const d = new LevelsDesk(at);
    d.delegate();
    const { id } = d.closed("Tint the case", -90, { changed });
    d.act(replied(passAction(openOn(d, id), [], []), "Yes, the same green"), -10);
    expect(heard(d, "Builder")).toEqual([["Should the lid match?", "Yes, the same green"]]);
    expect(heard(d, "Coordinator")).toEqual([]);
  });
  it("when the owner approves what waits for a coordinator", () => {
    const { d, id } = delegated();
    d.act(replied(acceptAction(openOn(d, id)), "Yes, the same green"), -10);
    expect(heard(d, "Builder")).toEqual([["Should the lid match?", "Yes, the same green"]]);
  });
  it("when a coordinator passed the work on with a question of its own", () => {
    const pass = () => {
      const { d, id } = delegated();
      const note = "Looks right to me. Do you want the logo on it?";
      const request = openOn(d, id).id;
      d.act({ type: "answer", id, request, outcome: "approved", note }, -15, "Coordinator");
      return { d, r: openOn(d, id) };
    };
    const yes = pass();
    yes.d.act(replied(passAction(yes.r, [], []), "Lid yes, logo no"), -10);
    expect(heard(yes.d, "Builder")).toEqual([["Should the lid match?", "Lid yes, logo no"]]);
    const own = "Do you want the logo on it?";
    expect(heard(yes.d, "Coordinator")).toEqual([[own, "Lid yes, logo no"]]);
    // Sent back, Builder reads it as the reason. The coordinator reads it only when it is an answer.
    const bug = { id: crypto.randomUUID(), title: "It is too dark" };
    const no = pass();
    no.d.act(replied(failAction(no.r, "Too dark", bug), "No logo"), -10);
    expect(heard(no.d, "Builder")).toEqual([]);
    expect(heard(no.d, "Coordinator")).toEqual([
      [own, "Too dark\n\nAnswer to your question: No logo"],
    ]);
    const silent = pass();
    silent.d.act(failAction(silent.r, "Too dark", bug), -10);
    expect(heard(silent.d, "Coordinator")).toEqual([]);
  });
  it("when more than one asked about a whole requirement", () => {
    const d = new LevelsDesk(at);
    const need = d.need("Stay in tune");
    const [a, b] = [d.piece("Trim it", [need]), d.piece("Warm it", [need])];
    d.send(a, "Builder", -30, { changed: "Trimmed. Does the hum bother you?" });
    d.send(b, "Third", -20, { changed: "Warm now. Is forty degrees too hot?" });
    const check = checksOf(d.p).find((one) => one.requirements.length);
    if (!check) throw Error("No check of the whole");
    d.act(replied(wholePass(d.p, check, {}), "No. Yes."), -10);
    expect(heard(d, "Builder")).toEqual([["Does the hum bother you?", "No. Yes."]]);
    expect(heard(d, "Third")).toEqual([["Is forty degrees too hot?", "No. Yes."]]);
  });
});

it("doesn't save a yes when a question came in its five seconds (B144)", async () => {
  const d = desk();
  const id = d.issue("Print the case");
  d.deliver(id, -40, verify("It prints."));
  let read = d.p;
  const sent: AnswerInput[] = [];
  const box = new Outbox({
    async send(p, action) {
      if (p.revision !== d.p.revision) return { ok: false, reason: "conflict" };
      sent.push(action);
      d.act(action, 0);
      return { ok: true, project: d.p };
    },
    project: () => read,
    async reload() {
      read = d.p;
    },
    saved() {},
    changed() {},
    leave() {},
  });
  const [r] = [...requests(d.p).values()];
  if (!r) throw Error("No check");
  box.post(d.p, { id: crypto.randomUUID(), request: r.id, action: acceptAction(r) });
  d.ask(id, "Should it be black?", -1);
  await box.flush();
  expect(sent).toEqual([]);
  const [entry] = box.list();
  expect(entry && answerWords(entry, d.p).text).toBe(
    "Your answer wasn't saved, because Builder asked you something about SY-1 in the meantime. Answer that first.",
  );
});
