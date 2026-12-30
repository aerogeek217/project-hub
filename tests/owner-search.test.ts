import { expect, test } from "vitest";
import { findDesk } from "../apps/desktop/find";
import { workspace } from "../packages/core/work";
import { longLog } from "./fixtures/long-log";
import { catalog } from "./fixtures/requirements";
import { searchedHub } from "./fixtures/searched";

/* The owner's own search in descriptions, decisions and messages (B230, PH-107). */
const all = { agentWork: true };

test("every text that people and agents wrote is found, in its own project", async () => {
  const hub = await searchedHub();
  try {
    const desk = findDesk(hub.store);
    const missing: string[] = [];
    for (const [what, word] of hub.words) {
      const { hits } = await desk.request({ words: word, ...all });
      if (!hits.length) missing.push(what);
      for (const hit of hits) {
        expect([hub.synth, hub.radio]).toContain(hit.project);
        if (hit.line) expect(hit.line).toContain(word);
        // What opens is there.
        const { items, documents } = workspace(hub.get(hit.project));
        if ("item" in hit.at) expect(items.has(hit.at.item), what).toBe(true);
        if ("document" in hit.at) expect(documents.has(hit.at.document), what).toBe(true);
      }
    }
    // The window finds titles by itself, and what was turned down it finds nowhere. The rest is what
    // no search looks through (ADR 0084): the project's own page, texts from before an edit, what a
    // work session is for and attached files.
    const left = missing
      .map((what) => what.replace(/^Radio's (?=.*'s? |why |end )/, ""))
      .filter((what) => !/'s (title|scope|acceptance)( now)?$|document title$/.test(what));
    expect([...new Set(left)].sort()).toEqual([
      "Changed before's description",
      "Radio's attached file",
      "Radio's brief",
      "Synth's brief",
      "Synth's next action",
      "attached file",
      "end of why it was dropped",
      "why drop",
      "why merge",
      "work session's goal",
    ]);
  } finally {
    hub.store.close();
  }
});

test("many titles with a word take no place from an issue that has it only in its text", async () => {
  const { act, store } = await catalog();
  try {
    const make = (title: string, description: string) =>
      act({ type: "create", fields: { kind: "Issue", title, description } });
    const id = make("Something else", "The backup of the synth goes to a card.");
    for (let i = 0; i < 10; i++) make(`Backup part ${i}`, `All about the backup, part ${i}.`);
    const { hits } = await findDesk(store).request({ words: "Backup", agentWork: false });
    expect(hits[0]?.at).toEqual({ item: id });
  } finally {
    store.close();
  }
});

test("a result says where it opens, and only chosen projects are searched", async () => {
  const hub = await searchedHub();
  const { store, synth, radio, words } = hub;
  try {
    const desk = findDesk(store);
    const find = async (what: string, more: object = {}) =>
      (await desk.request({ words: words.get(what), ...all, ...more })).hits;
    const [outcome] = await find("outcome");
    expect(outcome).toMatchObject({ project: synth, at: { topic: expect.any(String) } });
    expect(outcome?.title).toContain(words.get("project topic's subject"));
    expect(outcome?.date).toMatch(/^20\d\d-/);
    // A message on an issue opens there, at the message.
    expect((await find("remark on an issue"))[0]?.at).toEqual({
      ...{ item: expect.any(String), topic: expect.any(String), message: expect.any(String) },
    });
    expect((await find("requirement's statement"))[0]?.at).toEqual({
      requirement: expect.any(String),
    });
    expect(await find("outcome", { projects: [radio] })).toEqual([]);
    expect(await find("outcome", { projects: [synth] })).toHaveLength(1);
    // A topic that two projects share is one result.
    expect(await find("Radio's later reply for Synth")).toHaveLength(1);
    // The small steps of agents are looked through only when they show.
    expect(await find("step's note")).toHaveLength(1);
    expect(await find("step's note", { agentWork: false })).toEqual([]);
    // Nothing has both of these, so what has one of them is shown, and Hub says so.
    const both = `${words.get("outcome")} ${words.get("Radio's outcome")}`;
    const reply = await desk.request({ words: both, ...all });
    expect(reply.some).toBe(true);
    expect(reply.hits).toHaveLength(2);
    for (const bad of [{ words: "", ...all }, { words: "a" }, { words: "a", ...all, more: 1 }])
      await expect(desk.request(bad)).rejects.toThrow("Invalid request");
  } finally {
    store.close();
  }
});

test("Hub goes on while a very long history is searched, and a newer search stops an older one", async () => {
  const { p, shelf, vocabulary } = longLog();
  const store = {
    ...shelf,
    get: () => p,
    all: () => [{ id: p.id }],
    talked: () => "1",
    isRemoved: () => false,
  } as unknown as Parameters<typeof findDesk>[0];
  const desk = findDesk(store);
  const words = vocabulary.slice(0, 3).join(" ");
  // The first one reads the project.
  await desk.request({ words, ...all });
  const waits: number[] = [];
  let [last, on] = [performance.now(), true];
  const beat = () => {
    const now = performance.now();
    waits.push(now - last);
    last = now;
    if (on) setImmediate(beat);
  };
  setImmediate(beat);
  const old = desk.request({ words: "xylophone", ...all });
  const next = desk.request({ words, ...all });
  expect(await old).toEqual({ hits: [], stopped: true });
  expect((await next).hits).toHaveLength(8);
  on = false;
  expect(waits.length).toBeGreaterThan(10);
  // Sorting what was found is the longest part that nothing interrupts.
  waits.sort((a, b) => b - a);
  expect(waits[1]).toBeLessThan(250);
}, 60_000);
