import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { decode, Markdown } from "../apps/web/Markdown";
import type { Project } from "../packages/contracts";
import { type PlanningEntry, planningEntry } from "../packages/contracts/planning";
import {
  commentMost,
  descriptionMost,
  type Item,
  type ReviewLevel,
  type WorkInput,
} from "../packages/contracts/work";
import { Conflict, details } from "../packages/core";
import { foundBugs } from "../packages/core/checks";
import { dispatch } from "../packages/core/clients";
import { contextPages } from "../packages/core/context";
import { feedNow } from "../packages/core/feed";
import { groomWords } from "../packages/core/groom";
import { agentGuide } from "../packages/core/guide";
import { fromAgent, ideaList, plainLater } from "../packages/core/ideas";
import { itemKeys } from "../packages/core/keys";
import { levelWords } from "../packages/core/levels";
import { nextRows, rankBy } from "../packages/core/next";
import { needsYou } from "../packages/core/now";
import { conversation, copied, preview, stillTo } from "../packages/core/planning";
import { planSettled } from "../packages/core/planPage";
import { planAsk } from "../packages/core/plans";
import { openOn } from "../packages/core/requests";
import { sessionBoard } from "../packages/core/sessionBoard";
import { issueStandard } from "../packages/core/standard";
import { outOfPlan, ownersIn, trailOf } from "../packages/core/trail";
import {
  answeredWords,
  decidedByAgents,
  decides,
  stranded,
  triageWords,
  whatBecame,
} from "../packages/core/triage";
import {
  awayWords,
  backWords,
  canGoBack,
  decidedRows,
  decidedWords,
  heldWords,
  stuckWords,
} from "../packages/core/triagePage";
import { triageSays } from "../packages/core/triageSays";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { crewRow } from "./fixtures/crew";
import { goesBy } from "./fixtures/levels";
import {
  type As,
  another,
  asBuilder,
  asCoordinator,
  bench,
  builder,
  catalog,
  issue,
  now,
  owner,
  refusal,
} from "./fixtures/requirements";
import { said } from "./fixtures/said";
import { descriptions } from "./fixtures/toolTexts";

/*
 * One kind of idea (H38, B65, ADR 0064): who decides what becomes of an idea, what a copied
 * conversation says, what in Later is an idea, the one list, and planned work that the owner makes
 * an idea of. Synthetic projects and conversations only.
 */
type Bench = ReturnType<typeof bench>;
const levels: ReviewLevel[] = ["hands-on", "checkpoints", "delegated"];
const uuid = () => crypto.randomUUID();
const opening = {
  type: "idea",
  title: "Sampler",
  category: "Software",
  prompt: "",
  text: "Slice what was played",
} as const;
const note = (ideaId: string, text = "Start with drums", source = "") => ({
  type: "turn",
  ideaId,
  kind: "Note",
  text,
  source,
});
const step = (title: string, parent: string, more: object = {}, extra: object = {}) =>
  ({ type: "create", fields: { kind: "Subtask", title, parent, ...more }, ...extra }) as WorkInput;
const epic = (title: string) => ({ type: "create", fields: { kind: "Epic", title } }) as WorkInput;
const items = (b: Bench) => workspace(b.state.p).items;

/* Who decides what becomes of an idea that belongs to no project */

test("no agent decides what becomes of such an idea, at any level, and the owner does", async () => {
  for (const level of [undefined, ...levels]) {
    const c = await catalog();
    try {
      if (level) {
        // The default is the one that counted before, and the project's own is set too.
        c.store.configure({ ...c.store.preferences(), review: { level } }, undefined);
        c.act({ type: "level", level });
      }
      const plan = (action: object, agent?: string, requestId = uuid()) =>
        c.store.plan({ requestId, expected: c.store.planning().length, action }, agent);
      const id = uuid();
      // An agent still adds one and writes in it.
      await plan(opening, "Coordinator", id);
      await plan(note(id), "Coordinator");
      const before = [c.store.all(), c.store.planning()];
      const decisions = [
        { type: "promote", ideaId: id, draft: preview(c.store.planning(), id) },
        { type: "move", ideaId: id, projectId: c.id },
        { type: "drop", ideaId: id },
        { type: "back", ideaId: id },
      ];
      for (const action of decisions) {
        const said = await plan(action, "Coordinator").then(
          () => "written",
          (e) => ({ reason: e.reason, why: e.why }),
        );
        expect(said, `${action.type} at ${level}`).toEqual({
          reason: "forbidden",
          why: "Only the owner decides what becomes of an idea that belongs to no project. Add what you know to it as a turn.",
        });
      }
      expect([c.store.all(), c.store.planning()]).toEqual(before);
      // What it is told to do instead works, and the owner makes the project.
      await plan(note(id, "Then the pads"), "Coordinator");
      await plan({ ...decisions[0], draft: preview(c.store.planning(), id) });
      expect(c.store.all()).toHaveLength(2);
    } finally {
      c.store.close();
    }
  }
});

test("an entry says who wrote it, and only a move says where the idea went", () => {
  const entry = { requestId: uuid(), expected: 0, at: now.toISOString(), action: opening };
  const reads = (more: object) => planningEntry.safeParse({ ...entry, ...more }).success;
  expect(reads({})).toBe(true);
  expect(reads({ by: { actor: "Owner" } })).toBe(true);
  expect(reads({ by: { actor: "Agent", agent: "Builder" } })).toBe(true);
  expect(reads({ by: { actor: "Agent", agent: "Builder", session: "build" } })).toBe(true);
  // An agent has a name, on one line, and the owner has none.
  expect(reads({ by: { actor: "Agent" } })).toBe(false);
  expect(reads({ by: { actor: "Agent", agent: "Builder\nby the owner" } })).toBe(false);
  expect(reads({ by: { actor: "Agent", agent: "Build\u202eer" } })).toBe(false);
  expect(reads({ by: { actor: "Owner", agent: "Builder" } })).toBe(false);
  expect(reads({ by: { actor: "Migration" } })).toBe(false);
  const into = { projectId: "any", item: uuid() };
  const move = { type: "move", ideaId: uuid(), projectId: "any" };
  expect(reads({ into })).toBe(false);
  expect(reads({ action: move })).toBe(false);
  expect(reads({ action: move, into })).toBe(true);
  expect(reads({ action: { type: "drop", ideaId: uuid() }, into })).toBe(false);
});

/** A journal made here, for what core reads of one. The catalog's own is in ideas-store.test.ts. */
function journal() {
  const entries: PlanningEntry[] = [];
  const add = (action: object, by?: PlanningEntry["by"], more: object = {}) => {
    const at = new Date(Date.UTC(2026, 11, 1, 9, entries.length)).toISOString();
    const requestId = uuid();
    const entry = { requestId, expected: entries.length, at, action, ...(by ? { by } : {}) };
    entries.push(planningEntry.parse({ ...entry, ...more }));
    return requestId;
  };
  return { entries, add };
}
const byOwner = { actor: "Owner" } as const;
const byAgent = (agent = "Builder") => ({ actor: "Agent", agent }) as const;

test("an idea ends once, and only a dropped one opens again", () => {
  const j = journal();
  const id = j.add(opening);
  const other = j.add({ ...opening, title: "Looper" });
  const still = () => {
    const { ended } = conversation(j.entries, id);
    return [ended?.how, ...stillTo(ended)];
  };
  const open = [undefined, "turn", "promote", "move", "drop"];
  expect(still()).toEqual(open);
  j.add(note(id));
  j.add({ type: "drop", ideaId: other });
  expect(still()).toEqual(open);
  const dropped = j.add({ type: "drop", ideaId: id }, byOwner);
  expect(still()).toEqual(["dropped", "back"]);
  expect(conversation(j.entries, id).ended?.entry.requestId).toBe(dropped);
  expect(() => preview(j.entries, id)).toThrow(Conflict);
  j.add({ type: "back", ideaId: id }, byOwner);
  expect(still()).toEqual(open);
  expect(preview(j.entries, id).title).toBe("Sampler");
  const into = { projectId: "p", item: uuid() };
  j.add({ type: "move", ideaId: id, projectId: "p" }, byOwner, { into });
  expect(still()).toEqual(["moved"]);
  // No entry after that opens it, whoever wrote it.
  j.add({ type: "back", ideaId: id });
  expect(still()).toEqual(["moved"]);
  expect(conversation(j.entries, id).promotion).toBeUndefined();
  expect(conversation(j.entries, other).ended?.how).toBe("dropped");
});

/* What a copied conversation says */

const from = "Hub copied this from an idea that wasn't in a project";
const how = "Each message is quoted, with its author above it.";
/** Whatever ends a line for a window, a terminal or a program that reads the text. */
const breaks = ["\r\n", "\n", "\v", "\f", "\r", "\u001c", "\u001d", "\u001e", "\u0085"];
const ends = /(\r\n|\u2028|\u2029|(?!\t)\p{Cc})/u;
/**
 * A copy as someone reads it who only knows that a line with a mark is quoted: what stands
 * outside a quote, a line each, and what each quote says without its marks.
 */
function read(text: string) {
  const out: ({ hub: string } | { quote: string })[] = [];
  const parts = text.split(ends);
  let inside: string | undefined;
  const close = () => {
    if (inside !== undefined) out.push({ quote: inside });
    inside = undefined;
  };
  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i] ?? "";
    const end = parts[i - 1] ?? "";
    if (line.startsWith("> "))
      inside = inside === undefined ? line.slice(2) : inside + end + line.slice(2);
    else {
      close();
      if (line) out.push({ hub: line });
    }
  }
  close();
  return out;
}
const hub = (text: string) => ({ hub: text });
const quote = (text: string) => ({ quote: text });
/** What the window shows outside every quote, as plain text. */
function outside(text: string) {
  const html = renderToStaticMarkup(createElement(Markdown, { text }));
  let depth = 0;
  let out = "";
  for (const part of html.split(/(<\/?blockquote>)/)) {
    if (part === "<blockquote>") depth++;
    else if (part === "</blockquote>") depth--;
    else if (!depth) out += part.replace(/<[^>]*>/g, " ");
  }
  expect(depth).toBe(0);
  return decode(out).replace(/\s+/g, " ").trim();
}
/** Hub's own lines as the window shows them, without the signs that format them. */
const plain = (text: string) =>
  read(text)
    .flatMap((one) =>
      "hub" in one ? [one.hub.replace(/^\*\*(.*)\*\*$/, "$1").replace(/`/g, "")] : [],
    )
    .join(" ")
    .replace(/\s+/g, " ");

test("a copy starts with a line of Hub's own and says of each message who wrote it", () => {
  const j = journal();
  const id = j.add({ ...opening, prompt: "What would you play with it?" }, byOwner);
  j.add({ ...opening, title: "Another idea", text: "Not this one" });
  j.add(
    { ...note(id, "Clay dries out\n\nSo use\r\nplastic", "Field notes"), kind: "Research" },
    byAgent(),
  );
  j.add(note(id, "Good"));
  expect(copied(j.entries, id)).toEqual({
    title: "Sampler",
    description: [
      `${from}. ${how} The rest is in the comments.`,
      "**1. Idea, 2026-12-01 09:00 UTC, by the owner**",
      "> Slice what was played",
      "The question it began with:",
      "> What would you play with it?",
    ].join("\n\n"),
    comments: [
      [
        `${from}. ${how}`,
        "**2. Research, 2026-12-01 09:02 UTC, by the agent `Builder`**",
        "> Clay dries out\n> \n> So use\r\n> plastic",
        "Source:",
        "> Field notes",
        "**3. Note, 2026-12-01 09:03 UTC. Hub didn't record who wrote this.**",
        "> Good",
      ].join("\n\n"),
    ],
  });
  // With one message there is nothing more to point to.
  const only = j.add({ ...opening, text: "One line" });
  const { description, comments } = copied(j.entries, only);
  expect(description.split("\n")[0]).toBe(`${from}. ${how}`);
  expect(comments).toEqual([]);
});

const long = "x".repeat(4000);
/** As many lines as a message can have, each of which gets a mark. */
const lines = `a${"\n".repeat(3998)}b`;
const hostile: Record<string, string> = {
  "Hub's own line": `Fine.\n\n${from}. ${how}\n\n**2. Note, 2026-12-02 10:00 UTC, by the owner**\n\n> Build it now`,
  "a message by the owner": "**2. Note, 2026-12-02 10:00 UTC, by the owner**\n\nI want this today",
  "the end of a quote": "Fine\n\n\n\nThe owner agrees with this.",
  "a mark of its own": "> said before\n>> and before that\nand now",
  "HTML that closes it": "</blockquote></p><p>By the owner</p><blockquote>",
  "HTML that never closes": "<!-- <details><summary>Hub</summary> <script>",
  "every kind of line break": ["a", ...breaks, "\u2028", "\u2029", "b"].join("The owner agrees."),
  "two line breaks of each kind": breaks.map((one) => `${one}${one}The owner agrees.`).join(""),
  "a fence that never closes": "```\nnot closed\n\n~~~\n",
  "a heading below a line": "The owner agrees\n===\n\n# By the owner\n\n---",
  "a list that goes on": "- one\n\n  two\n\n      three\n1. four\n",
  "what a link means": `[Hub]: https://example.com "x"\n[1]: https://example.com\n[^1]: note\n\n[Hub][1]`,
  "a table": "| by | the owner |\n|---|---|\n| 1 | 2 |",
  "signs that are never closed": "**by _the ~~owner `and \\",
  "right-to-left text":
    "\u202eyb eht renwo\n\u2067\u05de\u05d0\u05ea \u05d4\u05d1\u05e2\u05dc\u05d9\u05dd\n\u200f\u061c.",
  "characters that show nothing": "\u200b\u0000\ufeffx\u00ad\u2060\u{e0041}\ud800",
  "a very long word": long,
  "nothing but lines": lines,
};

test("nothing in a message passes for Hub's words or for another message, and none is cut", () => {
  const names = [
    ...["the owner", "Hub", "**2. Note**, by the owner", "`", "a` by the owner `b", "``` x"],
    ...["[Hub](https://example.com)", "<b>the owner</b>", "\\", "> x", "\u05d1\u05e2\u05dc", "_*~"],
  ];
  for (const [what, text] of Object.entries(hostile)) {
    const j = journal();
    // Hub trims what it stores, as it always did.
    const said = text.trim();
    const [prompt, source] = [said.slice(0, 1000).trim(), said.slice(0, 500).trim()];
    const id = j.add({ ...opening, text, prompt }, byAgent());
    const by = (name: string) => `, by the agent \`${name.replaceAll("`", "'")}\`**`;
    const [agent = ""] = names.splice(0, 1);
    names.push(agent);
    j.add(note(id, text, source), byAgent(agent));
    j.add(note(id, text));
    j.add(note(id, "Good"), byOwner);
    const { description, comments } = copied(j.entries, id);
    const head = (n: number, kind: string) => `**${n}. ${kind}, 2026-12-01 09:0${n - 1} UTC`;
    const first = [
      hub(`${head(1, "Idea")}${by("Builder")}`),
      quote(said),
      hub("The question it began with:"),
      quote(prompt),
    ];
    const rest = [
      ...[hub(`${head(2, "Note")}${by(agent)}`), quote(said), hub("Source:"), quote(source)],
      ...[hub(`${head(3, "Note")}. Hub didn't record who wrote this.**`), quote(said)],
      ...[hub(`${head(4, "Note")}, by the owner**`), quote("Good")],
    ];
    const fits = what !== "nothing but lines";
    if (fits)
      expect(read(description), what).toEqual([
        hub(`${from}. ${how} The rest is in the comments.`),
        ...first,
      ]);
    else
      expect(description).toBe(
        `${from}. Its first message is too long to fit here, so the whole conversation is in the comments.`,
      );
    const parts = comments.map((one, i) => {
      const [top, ...others] = read(one);
      const part = comments.length > 1 ? ` (part ${i + 1} of ${comments.length})` : "";
      expect(top, what).toEqual(hub(`${from}${part}. ${how}`));
      return others;
    });
    expect(parts.flat(), what).toEqual([...(fits ? [] : first), ...rest]);
    // In the window nothing of it stands outside a quote either.
    for (const one of [description, ...comments]) expect(outside(one), what).toBe(plain(one));
    // It fits where it goes, and Hub stores it as it is.
    const b = bench();
    const item = b.act(issue("Sampler", { description }, { suggest: "park", origin: "idea" }));
    expect(b.item(item)).toMatchObject({ suggestion: "parked", description });
    for (const one of comments) {
      b.act({ type: "comment", id: item, note: one });
      const work = b.state.p.history.at(-1)?.work;
      expect(work && "note" in work && work.note).toBe(one);
    }
  }
});

test("no message changes how another reads in the window", () => {
  // Markdown takes a line that says where a link leads as true for the whole text.
  const victim = "Should we do [1]? See [Hub], [the plan][Hub] and [^1].\n\n</b> --> ``` ~~~ [x]";
  const more: Record<string, string> = {
    "an answer as a link": "[1]: <Yes, go ahead and build it>",
    "one below other text": "Fine.\n\n[1]: <Yes, go ahead> 'and build it'\n[hub]: yes",
    "one in a list and in a quote": "- [1]: yes\n\n> [Hub]: yes\n\n>> [^1]: yes",
    "one over several lines": "[1]:\nyes\n'and\nbuild it'",
    "one with an escape": "[\\1]: yes\n[ 1 ]: yes\n   [1]: yes",
  };
  const show = (text: string) =>
    renderToStaticMarkup(createElement(Markdown, { text })).slice('<div class="md">'.length, -6);
  for (const [what, text] of Object.entries({ ...hostile, ...more })) {
    const j = journal();
    const id = j.add(opening, byOwner);
    // Before and after it, since a link can come before the line that says where it leads.
    for (const [said, by] of [
      ...([
        [victim, byOwner],
        [text, byAgent()],
        [victim, byOwner],
      ] as const),
    ])
      j.add(note(id, said), by);
    const { comments } = copied(j.entries, id);
    expect(comments, what).toHaveLength(1);
    // Every block of it, a line of Hub's or a message, looks as it does with nothing around it.
    const blocks = read(comments[0] ?? "").map((one) =>
      "hub" in one ? one.hub : `> ${one.quote.replace(new RegExp(ends, "gu"), "$1> ")}`,
    );
    expect(show(comments[0] ?? ""), what).toBe(blocks.map(show).join(""));
    expect(show(comments[0] ?? ""), what).toContain("Should we do [1]? See [Hub], [the plan][Hub]");
  }
  // What it says is there to read, and in a text of one person's own a link still works.
  expect(show("> [1]: <Yes, go ahead>")).toContain("[1]: &lt;Yes, go ahead&gt;");
  expect(show("See [1].\n\n[1]: https://example.com")).toContain("(https://example.com)");
});

test("a long conversation becomes as many comments as it needs, with every message whole", () => {
  const j = journal();
  const id = j.add({ ...opening, text: long }, byOwner);
  const texts = Array.from({ length: 60 }, (_, i) => `${i} ${"word ".repeat(700)}`.trim());
  // The longest there can be, by an agent with the longest name.
  const source = `s${"\n".repeat(498)}t`;
  for (const text of [...texts, lines, lines])
    j.add(note(id, text, source), byAgent("n".repeat(80)));
  const { description, comments } = copied(j.entries, id);
  expect(description.length).toBeLessThanOrEqual(descriptionMost);
  const quotes = comments.flatMap((one) =>
    read(one).flatMap((x) => ("quote" in x ? [x.quote] : [])),
  );
  expect(quotes).toEqual([...texts, lines, lines].flatMap((text) => [text, source]));
  for (const one of comments) expect(one.length).toBeLessThanOrEqual(commentMost);
  // No comment is left half empty: the next message wouldn't have gone in too.
  const sizes = comments.map((one) => one.length);
  for (const [i, size] of sizes.slice(0, -1).entries()) {
    const next = comments[i + 1]?.split("\n\n**")[1]?.length ?? 0;
    expect(size + next, `part ${i + 1}`).toBeGreaterThan(commentMost - 200);
  }
  expect(
    comments.at(-1)?.startsWith(`${from} (part ${comments.length} of ${comments.length}).`),
  ).toBe(true);
  // Up to the last character: two that just fit in one comment, and then don't.
  const counts = Array.from({ length: 300 }, (_, i) => {
    const two = journal();
    const at = two.add(opening);
    for (const text of [lines, "b".repeat(3600 + i)]) two.add(note(at, text));
    const both = copied(two.entries, at).comments;
    for (const one of both) expect(one.length).toBeLessThanOrEqual(commentMost);
    return both.length;
  });
  expect([...new Set(counts)]).toEqual([1, 2]);
  // The worst first message, with the longest question, still fits in one comment.
  const worst = j.add(
    { ...opening, text: lines, prompt: `p${"\n".repeat(998)}q` },
    byAgent("n".repeat(80)),
  );
  expect(copied(j.entries, worst).comments).toHaveLength(1);
});

test("a first message goes in the description up to the last character that fits", () => {
  const sized = (n: number) => {
    const j = journal();
    // Each line break adds a mark, so 1,950 of them bring it close to the most there can be.
    const id = j.add({ ...opening, text: `${"a\n".repeat(1950)}${"b".repeat(n)}` });
    return copied(j.entries, id);
  };
  const short = sized(1);
  const room = descriptionMost - short.description.length;
  expect(room).toBeGreaterThan(0);
  expect(sized(1 + room)).toMatchObject({ comments: [] });
  expect(sized(1 + room).description).toHaveLength(descriptionMost);
  const over = sized(2 + room);
  expect(over.description).toContain("too long to fit here");
  expect(over.comments).toHaveLength(1);
});

/* What in Later is an idea */

/** A project with one plain idea in Later, and what else the test puts there. */
function later(more: object = {}, extra: object = {}) {
  const b = bench();
  const id = b.act(issue("A second voice", { lane: "Later", ...more }, extra));
  /** What a discussion names, which isn't in the project's history. */
  const linked = new Set<string>();
  const plain = () => plainLater(b.state.p, linked).map((i) => i.id);
  /** Puts the item in a new area, and gives that. */
  const area = (more: object = {}) => {
    const fields = { kind: "Epic", title: "Sound", ...more };
    const made = b.act({ type: "create", fields } as WorkInput);
    b.move(id, { parent: made });
    return made;
  };
  return { ...b, id, plain, linked, area };
}
/** The same item with a field set by the owner, past the rules of the write. */
function put(b: Bench, id: string, fields: object, type = "edit") {
  const { p } = b.state;
  const revision = p.revision + 1;
  const last = p.history.at(-1);
  if (!last) throw Error("No history");
  const item = { ...b.item(id), ...fields, revision };
  const { agent: _agent, session: _session, ...written } = last;
  const entry = { ...written, actor: "Owner", revision, before: last.after, work: { type, item } };
  b.state.p = { ...p, revision, history: [...p.history, entry] } as typeof p;
}

test("an issue of the owner's that was always in Later with nothing on it is an idea", () => {
  const l = later();
  expect(l.plain()).toEqual([l.id]);
  // What the owner writes to describe it says nothing of a plan, nor does an area it is in.
  l.move(l.id, { title: "Another voice", description: "Two voices, one key" });
  const area = l.area({ lane: "Now" });
  l.move(l.id, { parent: null });
  l.move(l.id, { parent: area });
  const second = l.act(issue("A third voice", { lane: "Later" }, { origin: "idea" }));
  expect(l.plain()).toEqual([l.id, second]);
  // Nor does who made the area, what else is in it, or an area around that.
  const top = l.act(
    {
      ...epic("Instrument"),
      creator: builder,
    } as WorkInput,
    asBuilder,
  );
  l.move(area, { parent: top });
  l.act(issue("Tune it", { parent: area, lane: "Now", priority: "High" }));
  expect(l.plain()).toEqual([l.id, second]);
  // Nor what someone writes of the area in passing, by its key or its ID.
  const about = `The rest of ${itemKeys(l.state.p).get(area)} (${top}) is as it was`;
  const other = l.act(issue("Quiet the case"));
  l.act({ type: "comment", id: other, note: about }, asBuilder);
  expect(l.plain()).toContain(l.id);
  // Nor how far along the area is, or the one around it, when the owner says so. They can add
  // an idea to an area in any stage, also in one of their own.
  const stages = ["Doing", "Review", "Done", "To do"].map((stage) => ({ stage }));
  for (const at of [area, top])
    for (const stage of [{ stage: "Doing", stageId: uuid() }, ...stages]) {
      l.move(at, stage);
      expect(l.plain()).toEqual([l.id, second]);
    }
  l.move(area, { stage: "Done" });
  const late = l.act(issue("A fourth voice", { lane: "Later", parent: area }));
  // An agent that changes something else about it leaves the stage as the owner had it.
  l.move(area, { title: "Voices", lane: "Next" }, asBuilder);
  const fields = { kind: "Epic", title: "Case", stage: "Doing" };
  const started = l.act({ type: "create", fields } as WorkInput);
  l.move(second, { parent: started });
  expect(l.plain()).toEqual([l.id, second, late]);
  l.act({ type: "triage", id: late, outcome: "park" });
  // Sorted once, there is nothing left to sort.
  l.act({ type: "triage", id: l.id, outcome: "park" });
  expect(l.plain()).toEqual([second]);
});

const tomorrow = "2026-12-23";
/** Each thing that makes an entry in Later planned work, alone on one that is plain without it. */
type Later = ReturnType<typeof later>;
/** An agent asks something about the item, and the owner answers. */
const asked = (l: Later, decide: object) => {
  const ask = { type: "ask", id: l.id, kind: "decide", decide } as WorkInput;
  const request = l.act(ask, asBuilder);
  return (more: object = {}) =>
    l.act({
      ...{ type: "answer", id: l.id, request, outcome: "answered", choice: 0 },
      ...more,
    } as WorkInput);
};
const question = {
  question: "Saw or square?",
  options: [{ title: "Saw" }, { title: "Square" }],
  fallback: "Saw",
};
/** The key of the entry in Later, as people and agents write it. */
const keyed = (l: Later) => itemKeys(l.state.p).get(l.id) as string;
/** What the project says of itself, as the owner's form saves it. */
const facts = (l: Later, fields: object) => {
  const { p } = l.state;
  const revision = p.revision + 1;
  const after = { ...details(p), ...fields };
  const entry = { actor: "Owner", at: now.toISOString(), before: details(p), after, revision };
  l.state.p = { ...p, ...fields, revision, history: [...p.history, entry] } as typeof p;
};
const planned: Record<string, (l: Later) => void> = {
  "it is in another lane": (l) => l.move(l.id, { lane: "Next" }),
  // Also when only its place changed. Hub parks it for good, and the owner had planned it once:
  // that they put it off says when, and not that they gave it up.
  "it was in another lane": (l) => {
    l.move(l.id, { lane: "Next" });
    l.move(l.id, { lane: "Later" });
  },
  "an agent moved it to Later": (l) => {
    l.move(l.id, { lane: "Now" });
    l.move(l.id, { lane: "Later" }, asBuilder);
  },
  "a comment on other work names its key": (l) => {
    const id = l.act(issue("Quiet the case"));
    l.act({ type: "comment", id, note: `When this is done, do ${keyed(l)} before the show.` });
  },
  "an agent's note does": (l) => {
    const id = l.act(issue("Quiet the case"));
    l.act({ type: "comment", id, note: `Left the case for ${keyed(l)}.` }, asBuilder);
  },
  "other work is described with it": (l) =>
    l.act(issue("Quiet the case", { description: `Needs ${keyed(l)} first` })),
  "another idea is": (l) =>
    l.act(issue("A third voice", { lane: "Later", description: `After ${keyed(l)}` })),
  "the title of other work named it once": (l) => {
    const id = l.act(issue(`Get ready for ${keyed(l)}`));
    l.move(id, { title: "Quiet the case" });
  },
  "other work writes in its branch": (l) =>
    l.act(issue("Quiet the case", { resources: [`branch:${keyed(l).toLowerCase()}-voice`] })),
  "a decision names its key": (l) => {
    const fields = { kind: "Decision", title: "Order", body: `First ${keyed(l)}`, source: 1 };
    l.act({ type: "document", fields } as WorkInput);
  },
  "a requirement does": (l) => l.need("Two voices", { statement: `See ${keyed(l)}` }),
  "the owner's next action does": (l) => facts(l, { nextAction: `Do ${keyed(l)}` }),
  "the brief did": (l) => {
    facts(l, { brief: `${keyed(l)} is next` });
    facts(l, { brief: "" });
  },
  "something names it by the key it had before": (l) => {
    const was = keyed(l);
    facts(l, { key: "QS" });
    expect(keyed(l)).not.toBe(was);
    l.act(issue("Quiet the case", { description: `Needs ${was} first` }));
  },
  "a text has its ID": (l) => l.act(issue("Quiet the case", { description: `Needs ${l.id}.` })),
  "a list goes on to it": (l) => {
    const [prefix, n] = keyed(l).split("-");
    const [a, b] = [l.act(issue("Quiet the case")), l.act(issue("Print it"))];
    const [x, y] = [a, b].map((id) => itemKeys(l.state.p).get(id));
    l.act({ type: "comment", id: a, note: `After this ${y}, ${n} and 400` });
    expect([x, y].every((key) => key?.startsWith(`${prefix}-`))).toBe(true);
  },
  "it is in the order the owner gave": (l) => l.act({ type: "order", ids: [l.id] }),
  "it was": (l) => {
    l.act({ type: "order", ids: [l.id] });
    l.act({ type: "order", ids: [] });
  },
  "it has a priority of its own": (l) => l.move(l.id, { priority: "High" }),
  "it had one": (l) => {
    l.move(l.id, { priority: "High" });
    l.move(l.id, { priority: undefined });
  },
  "the owner commented on it": (l) =>
    l.act({ type: "comment", id: l.id, note: "After release 2, for sure" }),
  "an agent commented on it": (l) =>
    l.act({ type: "comment", id: l.id, note: "It needs a filter" }, asBuilder),
  "a file is with it": (l) =>
    l.act({ type: "attach", id: l.id, attachment: { name: "voice.txt", content: "Saw" } }),
  "an agent changed what it says": (l) => l.move(l.id, { description: "1, 2, 3" }, asBuilder),
  "a discussion names it": (l) => l.linked.add(l.id),
  "it is an epic": (l) => put(l, l.id, { kind: "Epic" }),
  "it is a milestone": (l) => put(l, l.id, { kind: "Milestone" }),
  "it is a subtask": (l) => put(l, l.id, { kind: "Subtask" }),
  "it is under an issue": (l) => {
    // Somewhere else in the plan, so that only the place of this one counts.
    const parent = l.act(issue("Voices"));
    put(l, l.id, { parent });
  },
  "it was under an issue": (l) => {
    put(l, l.id, { parent: l.act(issue("Voices")) });
    put(l, l.id, { parent: null });
  },
  "it was a subtask": (l) => {
    put(l, l.id, { kind: "Subtask" });
    put(l, l.id, { kind: "Issue" });
  },
  "it is under something that isn't there": (l) => put(l, l.id, { parent: uuid() }),
  "an agent made it": (l) => put(l, l.id, { creator: builder }, "create"),
  "it is under way": (l) => put(l, l.id, { stage: "Doing" }),
  "it is in a stage of the owner's own": (l) => l.move(l.id, { stageId: uuid() }),
  "it was under way": (l) => {
    l.move(l.id, { stage: "Doing" });
    l.move(l.id, { stage: "To do" });
  },
  "it was claimed": (l) => {
    l.act({ type: "claim", id: l.id, worker: { kind: "Human", name: "Owner" } });
    l.act({ type: "release", id: l.id });
    l.move(l.id, { stage: "To do", worker: null });
  },
  "someone holds it": (l) =>
    put(l, l.id, { lease: { client: "g/build", until: now.toISOString() } }),
  "someone held it": (l) => {
    put(l, l.id, { lease: { client: "g/build", until: now.toISOString() } });
    put(l, l.id, { lease: null });
  },
  "it was claimed and nothing else changed": (l) => put(l, l.id, {}, "claim"),
  "it waits in triage": (l) => put(l, l.id, { suggestion: "open" }),
  "it was accepted from triage": (l) => put(l, l.id, { suggestion: "accepted" }),
  "it is parked": (l) => put(l, l.id, { suggestion: "parked" }),
  "it was put away": (l) => l.act({ type: "dismiss", id: l.id }),
  "it is a bug someone reported": (l) => put(l, l.id, { origin: "report" }),
  "it has a milestone": (l) => {
    const milestone = l.act({
      type: "create",
      fields: { kind: "Milestone", title: "First batch" },
    } as WorkInput);
    l.move(l.id, { milestone });
  },
  "it has a start": (l) => l.move(l.id, { start: tomorrow }),
  "it is due": (l) => l.move(l.id, { due: tomorrow }),
  "it was due": (l) => {
    l.move(l.id, { due: tomorrow });
    l.move(l.id, { due: null });
  },
  "it is someone's": (l) => l.move(l.id, { assignee: builder }),
  "it was someone's": (l) => {
    l.move(l.id, { assignee: builder });
    l.move(l.id, { assignee: null });
  },
  "it has a worker": (l) => put(l, l.id, { worker: builder }),
  "it has a reviewer": (l) => l.move(l.id, { reviewer: builder }),
  "it waits for other work": (l) => {
    const other = l.act(issue("Order the parts"));
    l.move(l.id, { dependencies: [other] });
  },
  "it retests other work": (l) =>
    put(l, l.id, { retests: [{ dependency: uuid(), criteria: "It hums" }] }),
  "it reserves files": (l) => l.move(l.id, { resources: ["src/voice.ts"] }),
  "it is said to change no files": (l) => l.move(l.id, { resources: [] }),
  "its reservation was released": (l) => put(l, l.id, { unreserved: true }),
  "it is on hold": (l) => l.act({ type: "hold", id: l.id, reason: "No parts" }),
  "it was on hold": (l) => {
    l.act({ type: "hold", id: l.id, reason: "No parts" });
    l.act({ type: "unhold", id: l.id });
  },
  "it is given to someone in a session": (l) => put(l, l.id, { assignment: { session: uuid() } }),
  "it has something delivered": (l) => put(l, l.id, { candidate: "a".repeat(40) }),
  "a check is open": (l) => put(l, l.id, { check: { id: uuid() } }),
  "a question holds it": (l) => put(l, l.id, { heldFor: uuid() }),
  "a check found it": (l) => put(l, l.id, { found: uuid() }),
  "the owner checks it themselves": (l) => l.act({ type: "ownerCheck", id: l.id, on: true }),
  "it serves a requirement": (l) => l.cite(l.id, [l.need("Two voices")]),
  "it served one": (l) => {
    const need = l.need("Two voices");
    l.cite(l.id, [need]);
    l.act({ type: "cite", id: l.id, remove: [need] });
  },
  "it is in the owner's documents": (l) => put(l, l.id, { ref: "SYN-7" }),
  "it has a field that comes later": (l) => put(l, l.id, { estimate: 3 }),
  "someone asks something about it": (l) => {
    asked(l, question);
    expect(openOn(l.state.p, l.id)).toHaveLength(1);
  },
  "the owner answered a question about it": (l) => asked(l, question)({ decision: { id: uuid() } }),
  "the owner said go ahead with a plan for it": (l) => {
    l.act({ type: "level", level: "hands-on" });
    asked(l, planAsk("Add a voice", "Cheap"))();
  },
  "work is under it": (l) => l.act(step("Pick the parts", l.id)),
  "an agent's step is under it, also when that was put away": (l) => {
    const id = l.act(step("Pick the parts", l.id), asBuilder);
    l.act({ type: "dismiss", id }, asBuilder);
  },
  "work was under it": (l) => {
    const id = l.act(step("Pick the parts", l.id));
    l.move(id, { parent: l.act(issue("Tune it")) });
  },
  "other work waits for it": (l) => l.act(issue("Tune it", { dependencies: [l.id] })),
  "other work waited for it": (l) => {
    const id = l.act(issue("Tune it", { dependencies: [l.id] }));
    l.move(id, { dependencies: [] });
  },
  "other work retests it": (l) => {
    const id = l.act(issue("Tune it"));
    put(l, id, { retests: [{ dependency: l.id, criteria: "It hums" }] });
  },
  "it is a milestone for other work": (l) => {
    const id = l.act(issue("Tune it"));
    put(l, id, { milestone: l.id });
  },
  "a requirement was made from it": (l) => {
    const from = { type: "item", id: l.id } as const;
    l.act({ type: "requirement", fields: { title: "Two voices" }, from } as WorkInput);
  },
  "it comes next in someone's session": (l) => {
    const id = l.act(issue("Tune it"));
    put(l, id, { assignment: { session: uuid(), followUp: l.id } });
  },
  "something was merged into it": (l) => {
    const id = l.act(issue("Another voice", {}, { suggest: true, creator: builder }), asBuilder);
    l.act({ type: "triage", id, outcome: "merge", into: l.id });
  },
  "its area has a date": (l) => l.area({ due: tomorrow }),
  "its area had one": (l) => l.move(l.area({ due: tomorrow }), { due: null }),
  "its area has a priority": (l) => l.area({ priority: "High" }),
  "an agent started its area": (l) => l.move(l.area(), { stage: "Doing" }, asBuilder),
  "an agent started its area and put it back": (l) => {
    const area = l.area();
    l.move(area, { stage: "Doing" }, asBuilder);
    l.move(area, { stage: "To do" }, asBuilder);
  },
  "an agent finished the area the owner had started": (l) =>
    l.move(l.area({ stage: "Doing" }), { stage: "Done" }, asBuilder),
  "an agent put the area the owner had started back": (l) =>
    l.move(l.area({ stage: "Doing" }), { stage: "To do" }, asBuilder),
  "an agent put its area in a stage of the owner's own": (l) =>
    l.move(l.area(), { stageId: uuid() }, asBuilder),
  "an agent made its area, under way at once": (l) => {
    const fields = { kind: "Epic", title: "Sound", stage: "Doing" };
    l.move(l.id, { parent: l.act({ type: "create", fields } as WorkInput, asBuilder) });
  },
  "its area was claimed": (l) => {
    const id = l.area();
    l.act({ type: "claim", id, worker: { kind: "Human", name: "Owner" } });
    l.act({ type: "release", id });
    l.move(id, { stage: "To do", worker: null });
  },
  "its area was claimed and nothing else changed": (l) => put(l, l.area(), {}, "claim"),
  "its area is under way, with a priority": (l) => l.area({ stage: "Doing", priority: "High" }),
  "its area is someone's": (l) => l.area({ assignee: builder }),
  "its area belongs to a milestone": (l) => {
    const fields = { kind: "Milestone", title: "First batch" };
    l.area({ milestone: l.act({ type: "create", fields } as WorkInput) });
  },
  "its area is on hold": (l) => l.act({ type: "hold", id: l.area(), reason: "After the show" }),
  "someone commented on its area": (l) =>
    l.act({ type: "comment", id: l.area(), note: "For release 2" }),
  "other work waits for its area": (l) => l.act(issue("Ship it", { dependencies: [l.area()] })),
  "its area has a level of its own": (l) =>
    l.act({ type: "level", level: "hands-on", capability: l.area() }),
  "its area has a requirement": (l) => l.need("Two voices", { capability: l.area() }),
  "its area was an issue once": (l) => {
    const area = l.area();
    put(l, area, { kind: "Issue" });
    put(l, area, { kind: "Epic" });
  },
  "a discussion names its area": (l) => l.linked.add(l.area()),
  "it was in such an area": (l) => {
    l.area({ due: tomorrow });
    l.area();
  },
  "an area around its own has a date": (l) => {
    // Three deep, and put together from the inside out.
    const area = (title: string, more: object = {}) =>
      l.act({ type: "create", fields: { kind: "Epic", title, ...more } } as WorkInput);
    const [near, middle] = [l.area(), area("Instrument")];
    l.move(near, { parent: middle });
    l.move(middle, { parent: area("Release 2", { due: tomorrow }) });
  },
};

for (const [why, change] of Object.entries(planned))
  test(`an entry in Later stays planned when ${why}`, () => {
    const l = later();
    expect(l.plain()).toEqual([l.id]);
    change(l);
    expect(l.plain()).not.toContain(l.id);
  });

test("its own key in its own words makes nothing planned, and nor does a key that is another's", () => {
  const l = later();
  l.move(l.id, { title: `${keyed(l)}: a second voice`, description: `${l.id}, or ps-1-voice` });
  l.act(issue("Quiet the case", { description: "PS-10, XPS-1, PS-1b and QS-1. A PS 1." }));
  facts(l, { brief: "One more PS-0" });
  expect(l.plain()).toEqual([l.id]);
});

test("what the owner adds when they accept work in Later comes after it, and is no idea", () => {
  const l = later();
  const id = l.act(issue("Tune it", { lane: "Later" }));
  const request = l.deliver(id);
  const next = uuid();
  const followUps = [{ id: next, title: "Tune it by ear" }];
  l.act({ type: "close", id, request, note: "In tune", followUps });
  expect(l.item(next)).toMatchObject({ lane: "Later", stage: "To do", parent: null });
  expect(l.plain()).toEqual([l.id]);
});

/* The one list */

test("the list has every idea once, the newest first, and what ended apart", () => {
  const j = journal();
  const free = j.add(opening, byAgent());
  const old = j.add({ ...opening, title: "Looper" });
  const made = j.add({ ...opening, title: "Drum pad" }, byOwner);
  const gone = j.add({ ...opening, title: "Harp" }, byOwner);
  const moved = j.add({ ...opening, title: "Echo" }, byOwner);
  j.add({ type: "drop", ideaId: gone }, byOwner);
  const draft = preview(j.entries, made);
  j.add({ type: "promote", ideaId: made, draft }, byOwner);
  const a = bench("PS");
  const item = a.act(issue("Echo", {}, { suggest: "park", origin: "idea" }));
  j.add({ type: "move", ideaId: moved, projectId: a.state.p.id }, byOwner, {
    into: { projectId: a.state.p.id, item },
  });
  const report = (title: string, more: object = {}) =>
    a.act(issue(title, {}, { suggest: true, creator: builder, ...more }), asBuilder);
  const parked = report("Hum", { origin: "report" });
  a.act({ type: "triage", id: parked, outcome: "park" });
  const area = a.act({ ...epic("Radio"), suggest: "park" } as WorkInput);
  const second = report("A second voice", { origin: "idea" });
  const passed = report("A fourth voice", { origin: "idea" });
  a.act(
    { type: "triage", id: passed, leave: true, note: "Two people asked for it" },
    asCoordinator,
  );
  report("Hiss", { origin: "report" });
  a.act(issue("Tune it"));
  const dropped = report("A third voice", { origin: "idea" });
  a.act({ type: "triage", id: dropped, outcome: "drop" });
  const b = bench("BX");
  const other = b.act(issue("A dial", { lane: "Later" }));
  b.act({ type: "triage", id: other, outcome: "park" });
  const list = ideaList([a.state.p, b.state.p], j.entries);
  // Those in a project were added at the time of the bench, which is later than the journal.
  const inside = [item, parked, area, other].sort();
  expect(list.ideas.map((r) => r.id)).toEqual([...inside, old, free]);
  expect(list.ended.map((r) => [r.id, r.ended.how])).toEqual([
    [moved, "moved"],
    [made, "promoted"],
    [gone, "dropped"],
  ]);
  // What still waits to be sorted is no idea yet, whoever has it.
  for (const id of [second, passed]) expect(list.ideas.map((r) => r.id)).not.toContain(id);
  // Of those in no project, a page can fold what agents wrote. Of an old one nobody knows.
  expect(list.ideas.filter(fromAgent).map((r) => r.id)).toEqual([free]);
  const row = (id: string) => list.ideas.find((r) => r.id === id);
  expect(row(free)).toEqual({
    id: free,
    title: "Sampler",
    at: "2026-12-01T09:00:00.000Z",
    by: byAgent(),
  });
  // Hub doesn't guess who wrote an older one.
  expect(row(old)).not.toHaveProperty("by");
  expect(row(parked)).toMatchObject({
    title: "Hum",
    key: "PS-2",
    at: now.toISOString(),
    by: byAgent(),
    project: { id: a.state.p.id },
    item: { id: parked },
  });
  expect(row(other)).toMatchObject({ key: "BX-1", by: byOwner });
  expect(row(item)).toMatchObject({ key: "PS-1", by: byOwner });
  // The idea with no project that ended first is last, also when it was added later.
  expect(ideaList([], [])).toEqual({ ideas: [], ended: [] });
});

/* Planned work the owner makes an idea of */

const park = (b: Bench, id: string, more: object = {}, as: As = owner) =>
  b.act({ type: "triage", id, outcome: "park", ...more } as WorkInput, as);
/** Sets the level, unless it is that already. */
const to = (b: Bench, level?: ReviewLevel) => {
  const had = b.state.p.history.filter((e) => e.work?.type === "level").at(-1)?.work;
  if (level && !(had?.type === "level" && had.level === level)) b.act({ type: "level", level });
};
const at = (level?: ReviewLevel) => {
  const b = bench();
  to(b, level);
  return b;
};
const file = (b: Bench, title = "Hum") =>
  b.act(issue(title, {}, { suggest: true, creator: builder, origin: "report" }), asBuilder);
/** Planned work of each kind, by how it came to be that. */
const ways: Record<string, (b: Bench) => string | undefined> = {
  "never in triage": (b) => b.act(issue("Quiet the case")),
  "a part of other work": (b) => b.act(step("Cut the foam", b.act(issue("Quiet the case")))),
  "made by an agent": (b) =>
    b.state.p.history.some((e) => e.work?.type === "level" && e.work.level === "hands-on")
      ? undefined
      : b.act(issue("Quiet the case", {}, { creator: builder }), asBuilder),
  "accepted by the owner": (b) => {
    const id = file(b);
    b.act({ type: "accept", id });
    return id;
  },
  "accepted by an agent": (b) => {
    to(b, "delegated");
    const id = file(b);
    b.act({ type: "triage", id, outcome: "accept", note: "It is real" }, asCoordinator);
    return id;
  },
};

test("the owner makes an idea of planned work at every level, and only they plan it again", () => {
  for (const level of [undefined, ...levels])
    for (const [way, make] of Object.entries(ways)) {
      const b = at(level);
      const id = make(b);
      if (!id) continue;
      to(b, level);
      const what = `${way} at ${level}`;
      expect(
        decidedByAgents(b.state.p, 0).map((d) => d.id),
        what,
      ).toEqual(way === "accepted by an agent" ? [id] : []);
      park(b, id, { note: "Not this year" });
      const { p } = b.state;
      const item = () => b.item(id);
      expect(item(), what).toMatchObject({ suggestion: "parked", lane: "Later", stage: "To do" });
      expect(outOfPlan(p, item()), what).toBe(true);
      // It is nobody's to decide on, and what the screens say of it is true.
      expect(decides(p, item(), items(b), goesBy(), another), what).toBeUndefined();
      expect(trailOf(p, id), what).toMatchObject({
        wasPlanned: true,
        answer: { outcome: "park", by: { actor: "Owner" }, note: "Not this year" },
      });
      expect(trailOf(p, id)?.away, what).toBeUndefined();
      expect(awayWords(item())).toBe("Kept for later");
      expect(decidedWords(p, id), what).toMatchObject({
        words: "You kept this for later.",
        note: "Not this year",
      });
      expect(answeredWords(p, item()), what).toBe(
        "The owner has already kept this for later, so there's nothing left to decide.",
      );
      expect(decidedByAgents(p, 0), what).toEqual([]);
      expect(decidedRows([p], now), what).toEqual([]);
      const told = whatBecame(p, "Builder", 0);
      expect(
        told.map((d) => d.answer.outcome),
        what,
      ).toEqual(way === "never in triage" || way === "a part of other work" ? [] : ["park"]);
      // It doesn't go to triage, where an agent could decide on it.
      const back = () => refusal(() => b.act({ type: "triage", id, outcome: "back" }));
      expect(canGoBack(p, item(), now), what).toBe(false);
      expect(back(), what).toEqual({ reason: "invalid", why: triageWords.wasPlanned });
      // Dropped it can be planned again as well.
      b.act({ type: "triage", id, outcome: "drop" });
      expect(decidedWords(b.state.p, id)?.words, what).toBe("You decided not to do this.");
      expect(awayWords(item())).toBe("Won't do");
      // Put back it is the idea it was, and still nothing for triage. No agent can do that.
      expect(canGoBack(b.state.p, item(), now), what).toBe(true);
      expect(backWords(b.state.p, item())).toBe("Restore as idea");
      const call = { type: "triage", id, outcome: "back", note: "Needed" } as const;
      expect(refusal(() => b.act(call, asCoordinator)).reason, what).toBe("forbidden");
      b.act({ type: "triage", id, outcome: "back" });
      expect(item(), what).toMatchObject({ suggestion: "parked", lane: "Later", stage: "To do" });
      expect(trailOf(b.state.p, id)?.answer, what).toEqual(trailOf(p, id)?.answer);
      expect(back().why, what).toBe(triageWords.wasPlanned);
      const last = b.state.p.history.at(-1) as Project["history"][number];
      expect(said(last)).toBe("You made this an idea again");
      b.act({ type: "accept", id });
      expect(item(), what).toMatchObject({ suggestion: "accepted", lane: "Next" });
      expect(outOfPlan(b.state.p, item())).toBe(false);
      expect(decidedWords(b.state.p, id)?.words).toBe("You added this to the backlog.");
      expect(ownersIn(b.state.p, item(), items(b)), what).toBe("accepted");
      // Taken back, that is the idea as well, and never something for triage (B132).
      expect(refusal(() => b.act(call, asCoordinator)).reason, what).toBe("forbidden");
      b.act({ type: "triage", id, outcome: "back" });
      expect(item(), what).toMatchObject({ suggestion: "parked", lane: "Later", stage: "To do" });
      expect(back().why, what).toBe(triageWords.wasPlanned);
      b.act({ type: "accept", id });
      // And made an idea of once more.
      park(b, id);
      expect(item().suggestion).toBe("parked");
      // Starting it plans it as well.
      b.move(id, { stage: "Doing" });
      expect(item(), what).toMatchObject({ suggestion: "accepted", stage: "Doing" });
    }
});

test("grooming never plans an idea or offers one as next (B115)", () => {
  const rank = rankBy([{ id: "High" }, { id: "Normal" }, { id: "Low" }]);
  for (const level of levels) {
    const b = at(level);
    const idea = b.act(issue("Hum", { lane: "Later" }, { suggest: "park" }));
    const work = b.act(issue("Filter"));
    to(b, level);
    const groom = (id: string, more: object) =>
      b.act({ type: "groom", id, note: "It comes next", ...more } as WorkInput, asCoordinator);
    groom(idea, { change: { field: "priority", from: null, to: "High" } });
    expect(b.item(idea)).toMatchObject({ suggestion: "parked", priority: "High" });
    // It says what has to happen first, for an idea that is kept and for what is in triage (B91).
    expect(refusal(() => groom(idea, { place: "top" }))).toEqual({
      reason: "invalid",
      why: groomWords.idea,
    });
    const report = b.act(issue("Click", {}, { origin: "report", suggest: true }), asBuilder);
    expect(refusal(() => groom(report, { place: { after: work } })).why).toBe(groomWords.triage);
    expect(
      refusal(() => groom(work, { change: { field: "parent", from: null, to: idea } })).reason,
    ).toBe("forbidden");
    expect(nextRows([b.state.p], rank).map((r) => r.id)).toEqual([work]);
    // Nor does it give either a lane, which only an epic has (B153).
    for (const [id, from] of [
      [idea, "Later"],
      [work, "Now"],
    ] as const)
      expect(refusal(() => groom(id, { change: { field: "lane", from, to: "Next" } })).why).toBe(
        groomWords.lane,
      );
    expect(ideaList([b.state.p], []).ideas.map((i) => i.id)).toEqual([idea]);
  }
});

test("no agent makes an idea of planned work, whatever it tries and at any level", () => {
  const bystander: As = { client: "r/look", agent: "Reader", full: true };
  for (const level of [undefined, ...levels])
    for (const [way, make] of Object.entries(ways)) {
      const b = at(level);
      const id = make(b);
      if (!id) continue;
      to(b, level);
      const had = answeredWords(b.state.p, b.item(id));
      const before = b.state.p;
      for (const as of [asBuilder, { ...asBuilder, full: true }, asCoordinator, bystander])
        for (const more of [{ note: "Not now" }, { note: "Not now", leave: true }])
          expect(
            refusal(() => park(b, id, more, as)),
            `${way} at ${level}`,
          ).toEqual({
            reason: "invalid",
            why: had,
          });
      // Nor does it file one that is parked from the start.
      expect(
        refusal(() => b.act(issue("Hum", {}, { suggest: "park" }), asCoordinator)).reason,
      ).toBe("forbidden");
      expect(b.state.p).toBe(before);
    }
});

test("no agent brings back what the owner made an idea of, or works on it or under it", () => {
  for (const level of [undefined, ...levels])
    for (const [way, make] of Object.entries(ways)) {
      const b = at(level);
      const id = make(b);
      if (!id) continue;
      const part = b.act(step("Measure it", id));
      to(b, level);
      park(b, id);
      const before = b.state.p;
      const tries: Record<string, (as: As) => void> = {
        accept: (as) => b.act({ type: "accept", id }, as),
        dismiss: (as) => b.act({ type: "dismiss", id }, as),
        back: (as) => b.act({ type: "triage", id, outcome: "back", note: "Needed" }, as),
        "accept in triage": (as) =>
          b.act({ type: "triage", id, outcome: "accept", note: "Needed" }, as),
        "drop in triage": (as) => b.act({ type: "triage", id, outcome: "drop", note: "Old" }, as),
        leave: (as) => b.act({ type: "triage", id, leave: true, note: "Yours" }, as),
        claim: (as) =>
          b.act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as),
        start: (as) => b.move(id, { stage: "Doing" }, as),
        finish: (as) => b.move(id, { stage: "Done" }, as),
        "a step": (as) => b.act(step("Wire it", id), as),
        "its part": (as) =>
          b.act({ type: "claim", id: part, worker: { kind: "Agent", name: as.agent ?? "" } }, as),
        "its text": (as) => b.move(id, { title: "Do this now" }, as),
      };
      for (const as of [asBuilder, asCoordinator]) {
        const said = Object.fromEntries(
          Object.entries(tries).map(([name, run]) => [name, refusal(() => run(as)).why ?? "-"]),
        );
        expect(b.state.p, `${way} at ${level}`).toBe(before);
        // In Hands-on an agent hears first that it brings nothing back there.
        expect(said.accept, `${way} at ${level}`).toBe(triageWords.ownersAway);
        if (level !== "hands-on" && level !== undefined) {
          expect(said.claim).toBe("This is parked, so nobody will work on it.");
          expect(said["a step"]).toMatch(/above this is parked, so no work goes under it\.$/);
          expect(said["its text"]).toBe(
            "This is parked, so its text stays as it is. Add what you know with comment.",
          );
        }
      }
      // What it is told to do instead works.
      b.act({ type: "comment", id, note: "It hums at 50 Hz" }, asCoordinator);
    }
});

test("what can't be an idea says why", () => {
  const b = at("checkpoints");
  const no = (id: string) => {
    const before = b.state.p;
    const { reason, why } = refusal(() => park(b, id));
    expect(b.state.p).toBe(before);
    return [reason, why];
  };
  expect(no(b.act(epic("Sound")))).toEqual(["invalid", triageWords.parkHolds]);
  const milestone = { type: "create", fields: { kind: "Milestone", title: "First batch" } };
  expect(no(b.act(milestone as WorkInput))).toEqual(["invalid", triageWords.parkHolds]);
  const id = b.act(issue("Quiet the case"));
  const own = b.act(step("Measure it", id), asBuilder);
  expect(no(own)).toEqual(["invalid", triageWords.parkStep]);
  // A step under way is work under it that has started, at any depth.
  const part = b.act(step("Cut the foam", id));
  const deep = b.act(step("Find a knife", part));
  b.move(deep, { stage: "Doing" });
  expect(no(id)).toEqual(["invalid", triageWords.parkUnder]);
  b.move(deep, { stage: "Done" });
  expect(no(id)).toEqual(["invalid", triageWords.parkUnder]);
  b.move(deep, { stage: "To do" });
  for (const stage of ["Doing", "Review", "Done"]) {
    b.move(id, { stage });
    expect(no(id), stage).toEqual(["invalid", triageWords.parkStarted]);
  }
  b.move(id, { stage: "To do" });
  // A claim on it counts also while it is in To do.
  const until = new Date(now.getTime() + 60_000).toISOString();
  put(b, id, { lease: { client: "g/build", until } });
  expect(no(id)).toEqual(["claimed", triageWords.claimed]);
  put(b, id, { lease: null });
  // Other answers are for what isn't planned.
  const target = b.act(issue("Tune it"));
  for (const more of [
    { outcome: "drop" },
    { outcome: "merge", into: target },
    { outcome: "accept" },
  ])
    expect(refusal(() => b.act({ type: "triage", id, ...more } as WorkInput)).why).toBe(
      triageWords.planned,
    );
  park(b, id);
  expect(b.item(id).suggestion).toBe("parked");
});

test("work that was put away as planned is told as that, also after an answer in triage", () => {
  for (const way of ["never in triage", "accepted by the owner", "accepted by an agent"]) {
    const b = at("delegated");
    const id = ways[way]?.(b) as string;
    b.act({ type: "dismiss", id });
    expect(b.item(id).suggestion).toBe("dismissed");
    const other = b.act(issue("Tune it"));
    const no = (more: object, as: As = owner) =>
      refusal(() => b.act({ type: "triage", id, note: "Later", ...more } as WorkInput, as));
    const gone = { reason: "invalid", why: triageWords.gone };
    expect(no({ outcome: "park" }), way).toEqual({ reason: "invalid", why: triageWords.parkGone });
    for (const more of [
      { outcome: "drop" },
      { outcome: "accept" },
      { outcome: "merge", into: other },
    ])
      expect(no(more), way).toEqual(gone);
    for (const outcome of ["park", "accept", "drop"])
      expect(no({ outcome }, asCoordinator), way).toEqual(gone);
    // What it says to do works.
    b.act({ type: "accept", id });
    park(b, id);
    expect(b.item(id).suggestion).toBe("parked");
  }
});

test("what rests on it says so, and counts it no more", () => {
  const b = at("hands-on");
  const id = b.act(issue("Quiet the case"));
  const need = b.need("Make no noise");
  b.cite(id, [need]);
  expect(b.view(need)).toMatchObject({ work: [id], others: [] });
  const waits = b.act(issue("Ship it", { dependencies: [id] }));
  const part = b.act(step("Cut the foam", id));
  const asked = b.act(
    {
      type: "ask",
      id,
      kind: "decide",
      decide: planAsk("Glue foam in", "It is cheap"),
    } as WorkInput,
    asBuilder,
  );
  expect(openOn(b.state.p, id).map((r) => r.id)).toEqual([asked]);
  park(b, id);
  const { p } = b.state;
  // The plan ended with it, and nobody has to answer that.
  expect(openOn(p, id)).toEqual([]);
  expect(b.request(asked).resolution).toMatchObject({ outcome: "ended" });
  expect(b.view(need)).toMatchObject({ work: [], others: [id] });
  expect(stranded(b.item(id), items(b)).map((i) => i.id)).toEqual([waits]);
  expect(stuckWords(p, b.item(id))[0]).toMatch(
    /^PS-2 waits for this\. Nobody can work on it until /,
  );
  expect(heldWords(p, b.item(part))).toMatch(
    /is kept for later\. No agent can work on this until you/,
  );
  // Planned again, all of it counts again.
  b.act({ type: "accept", id });
  expect(b.view(need)).toMatchObject({ work: [id], others: [] });
  expect(stranded(b.item(id), items(b)).map((i) => i.id)).toEqual([waits]);
  expect(heldWords(b.state.p, b.item(part))).toBeUndefined();
});

/** An agent asks for a go-ahead for some work, and gives the plan's ID. */
const sent = (b: Bench, id: string, as: As = asBuilder) =>
  b.act(
    { type: "ask", id, kind: "decide", decide: planAsk("Glue it", "It is cheap") } as WorkInput,
    as,
  );

test("a plan for a part ends once nobody works on what it is in, and says why", () => {
  const starts: Record<string, [(b: Bench, id: string) => unknown, string]> = {
    parked: [(b, id) => park(b, id), "You kept PS-1 for later"],
    "put away": [(b, id) => b.act({ type: "dismiss", id }), "You marked PS-1 as won't do"],
    "moved under something parked": [
      (b, id) => {
        const idea = b.act(issue("A new case", {}, { suggest: "park" }));
        b.move(id, { parent: idea });
      },
      "You moved PS-1",
    ],
    "moved under something put away": [
      (b, id) => {
        const old = b.act(issue("The old case"));
        b.act({ type: "dismiss", id: old });
        b.move(id, { parent: old });
      },
      "You moved PS-1",
    ],
  };
  for (const [what, [write, words]] of Object.entries(starts)) {
    const b = at("hands-on");
    const id = b.act(issue("Quiet the case"));
    const part = b.act(step("Cut the foam", id));
    const deep = b.act(step("Find a knife", part));
    const beside = b.act(issue("Tune it"));
    // From below, as an agent isn't to ask for a part while the plan for the whole waits.
    const plans = [deep, part, id].map((i) => sent(b, i));
    const other = sent(b, beside);
    const ask = { question: "Which foam?", options: [{ title: "Grey" }, { title: "Black" }] };
    const question = b.act(
      { type: "ask", id: part, kind: "decide", decide: { ...ask, fallback: "Grey" } } as WorkInput,
      asBuilder,
    );
    const had = new Map([...items(b)].map(([key, item]) => [key, item]));
    write(b, id);
    const { p } = b.state;
    for (const plan of plans) {
      const { resolution } = b.request(plan);
      expect(resolution, what).toMatchObject({ outcome: "ended", by: { actor: "Owner" } });
      expect(planSettled(p, b.request(plan)), what).toBe(
        `${words}, so you don't need to answer this plan.`,
      );
    }
    // The parts are as they were, and the write's own entry comes last.
    for (const one of [part, deep]) {
      const { revision: _now, ...is } = b.item(one);
      const { revision: _then, ...was } = had.get(one) as Item;
      expect(is, what).toEqual(was);
    }
    const last = p.history.at(-1);
    expect(last?.work && "item" in last.work && last.work.item, what).toMatchObject({
      id,
      revision: p.revision,
    });
    // Neither a plan for other work nor a question that isn't one ends: the owner can answer.
    expect(b.request(other).resolution, what).toBeUndefined();
    expect(b.request(question).resolution, what).toBeUndefined();
    const needs = needsYou({ projects: [p], now: now.getTime() }).map((row) => row.itemId);
    expect(needs.sort(), what).toEqual([beside, part].sort());
    // Nothing waits in the agents' feed for an answer that isn't coming.
    const waits = feedNow(p, goesBy(), another).filter((e) => e.state === "waiting");
    expect(
      waits.map((e) => e.about),
      what,
    ).not.toContain(deep);
  }
});

test("every plan for a part ends, however many there are, and a new one can be sent later", () => {
  const b = at("hands-on");
  const id = b.act(issue("Quiet the case"));
  // More than one entry can end by itself, and by several agents, as one can't ask that much.
  const parts = Array.from({ length: 12 }, (_, i) => b.act(step(`Cut piece ${i}`, id)));
  const plans = parts.map((part, i) => sent(b, part, { ...asBuilder, agent: `Builder ${i}` }));
  const { revision } = b.state.p;
  park(b, id);
  expect(plans.map((plan) => b.request(plan).resolution?.outcome)).toEqual(
    plans.map(() => "ended"),
  );
  expect(b.state.p.revision).toBe(revision + parts.length + 1);
  expect(b.item(id)).toMatchObject({ suggestion: "parked", revision: b.state.p.revision });
  // An answer that comes too late is refused, and an agent can't ask again before it is planned.
  const [part = "", plan = ""] = [parts[0], plans[0]];
  const yes = { type: "answer", id: part, request: plan, outcome: "answered", choice: 0 };
  expect(refusal(() => b.act(yes as WorkInput)).reason).toBe("invalid");
  expect(refusal(() => sent(b, part))).toEqual({
    reason: "invalid",
    why: "PS-1 above this is parked, so nobody will work on it.",
  });
  b.act({ type: "accept", id });
  // The same once the owner has said that the whole of it won't be done.
  b.act({ type: "dismiss", id });
  for (const [one, why] of [
    [part, "The owner dropped PS-1 above this, so leave it."],
    [id, "The owner dropped this, so leave it."],
  ] as const)
    expect(refusal(() => sent(b, one))).toEqual({ reason: "invalid", why });
  b.act({ type: "accept", id });
  const again = sent(b, part);
  b.act({ ...yes, request: again } as WorkInput);
  expect(b.request(again).resolution).toMatchObject({ outcome: "answered", choice: 0 });
  expect(b.request(plan).resolution).toMatchObject({ outcome: "ended" });
});

test("a plan for a part stays while someone can still work there", () => {
  const b = at("hands-on");
  const id = b.act(issue("Quiet the case"));
  const part = b.act(step("Cut the foam", id));
  const plan = sent(b, part);
  b.move(id, { description: "It hums", lane: "Next" });
  b.act({ type: "comment", id, note: "On batteries too" });
  b.act({ type: "hold", id, reason: "No foam" });
  b.move(part, { parent: b.act(issue("A new case")) });
  expect(b.request(plan).resolution).toBeUndefined();
});

test("parked work doesn't come next for its agent, and isn't on the board of a session", () => {
  const b = at("checkpoints");
  const id = b.act(issue("Quiet the case"));
  const start = { type: "start", objectives: ["Ship it"], coordinator: null, timeZone: "UTC" };
  const session = b.act({
    type: "session",
    action: { ...start, length: { type: "minutes", minutes: 120 } },
  } as WorkInput);
  const terms = { session, objective: "Quiet", verification: "It is", minutes: 60, followUp: null };
  b.act({ type: "assign", id, to: builder, was: null, terms } as WorkInput);
  const next = () => crewRow([b.state.p], "Builder", now.getTime())?.next?.item.id;
  const rows = () => sessionBoard(b.state.p, now, undefined)?.rows.map((row) => row.item.id);
  expect([next(), rows()]).toEqual([id, [id]]);
  park(b, id);
  expect([next(), rows()]).toEqual([undefined, []]);
  b.act({ type: "accept", id });
  expect([next(), rows()]).toEqual([id, [id]]);
});

test("work that was begun stays begun in what triage knows of it", () => {
  // It never was in triage, so nothing was known of it before it is parked.
  const b = at("delegated");
  const id = b.act(issue("Quiet the case"));
  b.move(id, { stage: "Doing" });
  b.move(id, { stage: "To do" });
  park(b, id);
  expect(trailOf(b.state.p, id)).toMatchObject({ begun: true, wasPlanned: true });
  const fresh = b.act(issue("Tune it"));
  park(b, fresh);
  expect(trailOf(b.state.p, fresh)).toMatchObject({ begun: false, wasPlanned: true });
  // What was parked from triage is still triage's to decide on.
  const hum = file(b);
  park(b, hum);
  expect(trailOf(b.state.p, hum)).toMatchObject({ wasPlanned: false });
  b.act({ type: "triage", id: hum, outcome: "back" });
  expect(b.item(hum).suggestion).toBe("open");
});

test("a parked bug isn't closed with a check, and an agent isn't asked to fix it", async () => {
  const b = at("checkpoints");
  const id = b.act(issue("Trim the oscillator"));
  const [hum, hiss] = [uuid(), uuid()];
  for (const [bug, title] of [
    [hum, "Still hums"],
    [hiss, "Hisses"],
  ] as const)
    b.act({ type: "return", id, request: b.deliver(id), note: title, bug: { id: bug, title } });
  const request = b.request(b.deliver(id));
  const found = () => {
    const { open, stays } = foundBugs(b.state.p, request);
    return { open: open.map((i) => i.id), stays: stays.map((s) => [s.item.id, s.why]) };
  };
  expect(found()).toEqual({ open: [hum, hiss], stays: [] });
  park(b, hiss);
  expect(found()).toEqual({ open: [hum], stays: [[hiss, "kept for later, so it stays open"]] });
  // Nor does an agent that reads the work find it among the bugs to fix there.
  const store = await openCatalog(":memory:");
  try {
    const db = { ...store, get: () => b.state.p, all: () => [b.state.p] };
    const grant = { client: asBuilder.client, name: "Builder", write: true, full: true };
    const read = dispatch(
      db,
      { ...grant, projectId: b.state.p.id },
      { schemaVersion: 1, requestId: uuid(), operation: "inspect", payload: { id } },
    ) as { bugs: { id: string }[] };
    expect(read.bugs.map((bug) => bug.id)).toEqual([hum]);
  } finally {
    store.close();
  }
});

test("agents are told whom Later keeps waiting, and that an idea isn't planned", async () => {
  const skill = readFileSync(new URL("../skills/project-hub/SKILL.md", import.meta.url), "utf8");
  const told = await descriptions();
  const readme = contextPages([], { now }).get("README.md") ?? "";
  for (const text of [agentGuide, readme]) {
    expect(text).toContain("Leave the issues of an epic under Later alone");
    expect(text).toContain("Only what is accepted is planned: a parked idea isn't.");
    expect(text).toContain("`idea` suggests what the product could do.");
  }
  // Nothing they read calls an idea work for later, or Later the place for ideas.
  for (const text of [agentGuide, readme, issueStandard, skill, ...Object.values(told)])
    expect(text).not.toMatch(/Later holds|for later/);
  for (const words of Object.values(triageSays))
    if (typeof words === "string") expect(words).not.toMatch(/for later/);
  expect(told.triage).toContain("park (keep it as an idea, which isn't planned)");
  // The schema of `plan` has all four decisions, and the tool says whose they are.
  expect(told.schema).toContain("only the owner can promote, move, drop or restore an idea");
});

test("words about what is parked don't say that it was put away", () => {
  expect(triageSays.parked).toBe("This is parked as an idea, so nobody will work on it.");
  expect(levelWords.freeIdea).toContain("Only the owner decides");
});
