import { expect, test } from "vitest";
import { reviewLevels, type WorkInput } from "../packages/contracts/work";
import { bucket, focus, quickAdd } from "../packages/core/focus";
import {
  type Anew,
  bugAction,
  goesTo,
  NotTaken,
  type NotTakenWhy,
  notTakenWords,
  ReportForm,
  type ReportRequest,
  type ReportText,
  reported,
  savedAs,
  takesFiles,
  titleOf,
  tooLong,
  undoReport,
} from "../packages/core/report";
import { Sends } from "../packages/core/sends";
import { nameOf, triageRows } from "../packages/core/triagePage";
import { workspace } from "../packages/core/work";
import { FormDesk } from "./fixtures/form-desk";
import { png } from "./fixtures/pictures";

/* The form where the owner reports a bug or adds an idea (H37, B64): what is made of the words,
   where it goes, and what is sent again under which ID. The desk answers by the rules every write
   follows, and pictures are made up. */
const at = new Date(2026, 11, 22, 12);
const text = (more: Partial<ReportText>): ReportText => ({
  what: "",
  should: "",
  steps: "",
  more: "",
  first: false,
  ...more,
});
const settle = () => new Promise((go) => setImmediate(go));
const items = (d: FormDesk) => [...workspace(d.p).items.values()];
const count = (d: FormDesk, title: string) => items(d).filter((i) => i.title === title).length;
/** A picture as the window has saved it anew, each in a grey of its own. */
const anew = (n: number): Anew => ({
  bytes: new Uint8Array(png(n)),
  width: 800 + n,
  height: 600,
  small: `data:${n}`,
});

/**
 * The page's side of the form. A file here is a number: the picture it holds. The test says when
 * each is read, or why it can't be used.
 */
function page(kind: "bug" | "idea" = "bug", d = new FormDesk(at)) {
  const reading = new Map<number, (why?: NotTakenWhy) => void>();
  const form = new ReportForm<number>(
    kind,
    (n) =>
      new Promise((done, fail) => {
        reading.set(n, (why) => (why ? fail(new NotTaken(why)) : done(anew(n))));
      }),
  );
  const read = async (n: number, why?: NotTakenWhy) => {
    await settle();
    const done = reading.get(n);
    if (!done) throw Error(`Picture ${n} isn't being read`);
    done(why);
    await settle();
  };
  const stored = { reads: true };
  const sends = new Sends(d.p, {
    submit: async (p, action, requestId) =>
      d.work({ projectId: p.id, requestId, expectedRevision: p.revision, action }),
    read: async () => (stored.reads ? d.p : undefined),
    show: () => {},
    words: ({ reason, why }) => why ?? reason,
  });
  const { replies } = d;
  /** What this form sent with pictures. The desk can have others from an earlier one. */
  const before = d.reports.length;
  const sent = () => d.reports.slice(before);
  const report = async (request: ReportRequest) => d.withPictures(request);
  const desk = { report, sends, read: async () => (stored.reads ? d.p : undefined) };
  const save = (without?: boolean) => form.save(d.p, desk, without);
  /** One with pictures in it that have all been read. */
  async function filled(what: string, ...pictures: number[]) {
    form.write({ what });
    form.add(pictures);
    for (const n of pictures) await read(n);
  }
  return { d, form, read, sends, stored, sent, replies, save, filled };
}

test("the first line is the title, and nothing the owner typed is lost (B64)", () => {
  expect(titleOf("\n\n  The app closes  \nIt was open for an hour.")).toEqual({
    title: "The app closes",
    cut: false,
  });
  const exact = "x".repeat(160);
  expect(titleOf(exact)).toEqual({ title: exact, cut: false });
  const words = "When I pull the cable the app closes and what I typed is gone ".repeat(4).trim();
  const { title, cut } = titleOf(words);
  expect(cut).toBe(true);
  expect(title.length).toBeLessThanOrEqual(160);
  // Cut between two words, so none is left in half.
  expect(title.endsWith("…")).toBe(true);
  expect(words.startsWith(`${title.slice(0, -1)} `)).toBe(true);
  // A word that ends right where the room does stays whole.
  const fits = `${"y".repeat(100)} ${"z".repeat(58)}`;
  expect(titleOf(`${fits} more`).title).toBe(`${fits}…`);
  // One long word is cut where the room ends, and never through a character of two halves.
  expect(titleOf("x".repeat(200)).title).toBe(`${"x".repeat(159)}…`);
  expect(titleOf(`${"x".repeat(158)}${"😀".repeat(9)}`).title).toBe(`${"x".repeat(158)}…`);

  const long = reported("bug", text({ what: `${words}\nTwice today.`, should: "It stays open." }));
  expect(long).toEqual({
    title,
    description: `What goes wrong\n${words}\nTwice today.\n\nWhat should happen\nIt stays open.`,
  });
});

test("the parts of a bug stand under their headings, and what is left empty has none (B64)", () => {
  expect(reported("bug", text({ what: "The app closes" }))).toEqual({
    title: "The app closes",
    description: "",
  });
  const what = "The app closes \n\nIt was open for an hour.";
  const steps = " 1. Pull the cable\n2. Look ";
  expect(reported("bug", text({ what, steps }))).toEqual({
    title: "The app closes",
    description:
      "What goes wrong\nIt was open for an hour.\n\nHow to see it happen\n1. Pull the cable\n2. Look",
  });
  const idea = text({ what: "Dark colours\nFor the night.", more: "Follow the system." });
  expect(reported("idea", idea)).toEqual({
    title: "Dark colours",
    description: "For the night.\n\nFollow the system.",
  });
  // Said before anything is sent, with the headings counted.
  const room = 8000 - "What should happen\n".length;
  expect(tooLong("bug", text({ what: "Hum", should: "x".repeat(room) }))).toBe(0);
  expect(tooLong("bug", text({ what: "Hum", should: "x".repeat(room + 3) }))).toBe(3);
});

test("the line under the box says what then happens, at every level and whoever is connected (B64)", () => {
  const says = new Set<string>();
  for (const level of [undefined, ...reviewLevels])
    for (const coordinator of [true, false]) {
      const d = new FormDesk(at);
      if (level) d.act({ type: "level", level }, -100);
      const places = { standard: undefined, coordinator };
      const said = goesTo(d.p, "bug", false, places);
      const id = d.act(bugAction({ title: "Hum", description: "" }), 1);
      const [row] = triageRows([d.p], places);
      expect(row).toMatchObject({ item: { id } });
      expect(said, `${level} ${coordinator}`).toBe(
        row?.kind === "entry" && row.waits === "coordinator"
          ? "An agent finds the work it belongs to."
          : "You decide where it goes.",
      );
      says.add(said);
    }
  expect(says.size).toBe(2);
  // Before Hub knows who is connected it says only what holds either way.
  const d = new FormDesk(at);
  const unknown = { standard: undefined, coordinator: undefined };
  expect(goesTo(d.p, "bug", false, unknown)).toBe("It goes to Triage.");
  const owner = { ...unknown, standard: { level: "hands-on" as const } };
  expect(goesTo(d.p, "bug", false, owner)).toBe("You decide where it goes.");
  // The project's own level comes before the one for all projects.
  d.act({ type: "level", level: "hands-on" }, -100);
  const elsewhere = { standard: { level: "delegated" as const }, coordinator: true };
  expect(goesTo(d.p, "bug", false, elsewhere)).toBe("You decide where it goes.");
});

test("a priority is planned at once and first in Up next, and an idea is parked (B64)", async () => {
  const bug = page();
  bug.d.issue("Quiet the supply");
  const places = { standard: undefined, coordinator: true };
  bug.form.write({ what: "The lamp hums", first: true });
  expect(goesTo(bug.d.p, "bug", true, places)).toBe(
    "It's accepted at once and stands first in Up next.",
  );
  const first = await bug.save();
  if (!first) throw Error("Not saved");
  const next = focus(first.project, () => 0, at).nextUp.map((i) => i.title);
  expect(next).toEqual(["The lamp hums", "Quiet the supply"]);
  expect(triageRows([first.project], places)).toEqual([]);
  expect(savedAs(first.project, first.id, "bug")).toBe("Added SY-2 to Up next.");

  const idea = page("idea", bug.d);
  idea.form.write({ what: "Dark colours", more: "For the night." });
  const kept = await idea.save();
  if (!kept) throw Error("Not saved");
  expect(savedAs(kept.project, kept.id, "idea")).toBe("Added SY-3 to Ideas.");
  // The add box on the page does the same, under the area that is open.
  const sound = bug.d.issue("Sound", { kind: "Epic" });
  const area = focus(bug.d.p, () => 0, at).areas.find((a) => a.epic?.id === sound) ?? null;
  bug.d.act(quickAdd(" Fold flat ", "idea", area), 3);
  const parked = items(bug.d).filter((i) => i.suggestion === "parked");
  expect(parked.map((i) => [i.title, i.origin, i.parent, bucket(i)])).toEqual([
    ["Dark colours", "idea", null, "ideas"],
    ["Fold flat", "idea", sound, "ideas"],
  ]);
  const now = focus(bug.d.p, () => 0, at);
  expect(now.ideas.map((i) => i.title)).toEqual(["Dark colours", "Fold flat"]);
  expect(now.nextUp.map((i) => i.title)).toEqual(next);
  expect(triageRows([bug.d.p], places)).toEqual([]);
});

test("Undo drops what was just saved, and says so when somebody was quicker (B64)", async () => {
  const { d, sends } = page();
  const add = (action: WorkInput) => {
    const id = d.act(action, 1);
    sends.see(d.p);
    return id;
  };
  const stands = (id: string) => d.item(id).suggestion;
  const bug = add(bugAction({ title: "Hum", description: "" }));
  expect(savedAs(d.p, bug, "bug")).toBe("Reported as SY-1.");
  const urgent = add(bugAction({ title: "Smoke", description: "", first: true }));
  const idea = add(quickAdd("Dark colours", "idea", null));
  for (const [id, name] of [
    [bug, "SY-1"],
    [urgent, "SY-2"],
    [idea, "SY-3"],
  ] as const) {
    expect(await undoReport(sends, id)).toBe(`Dropped ${name}. You'll find it in All work.`);
    expect(stands(id)).toBe("dismissed");
    const { revision } = d.p;
    expect(await undoReport(sends, id)).toBe(`${name} is dropped already.`);
    expect(d.p.revision).toBe(revision);
  }

  // A coordinator found the work it belongs to in the meantime.
  const work = d.issue("Quiet the supply");
  const merged = add(bugAction({ title: "Buzz", description: "" }));
  d.connect();
  d.decide(merged, { outcome: "merge", into: work, note: "The same" }, 2);
  sends.see(d.p);
  expect(await undoReport(sends, merged)).toBe(
    "SY-5 went into SY-4 meanwhile. Open it to undo that.",
  );
  // Somebody works on it. Dropping it would take that away unasked.
  const begun = add(bugAction({ title: "Spark", description: "", first: true }));
  d.claim(begun, 3);
  sends.see(d.p);
  expect(await undoReport(sends, begun)).toBe(
    "Work on SY-6 has started, so it stays. Open it to see who has it.",
  );
  expect(stands(begun)).toBeUndefined();
  // Nobody answers.
  const quiet = add(bugAction({ title: "Click", description: "" }));
  d.down = 9;
  expect(await undoReport(sends, quiet)).toBe("SY-7 wasn't dropped. storage");
});

test("text that is pasted stays text, and a copied file is a picture (B64)", () => {
  expect(takesFiles("", ["image.png"])).toBe(true);
  expect(takesFiles("", [])).toBe(false);
  expect(takesFiles("It hums", [])).toBe(false);
  // A table or a page brings a picture of itself beside its text.
  expect(takesFiles("Volt\tAmpere\n12\t3", ["image.png"])).toBe(false);
  // Some systems give a copied file's name or place as text.
  expect(takesFiles("shot 1.png", ["shot 1.png"])).toBe(true);
  expect(takesFiles("/home/alex/a.png\r\n/home/alex/b.png\n", ["a.png", "b.png"])).toBe(true);
  expect(takesFiles("shot 1.png\nIt hums", ["shot 1.png"])).toBe(false);
});

test("up to four pictures stand in the order they were added, and the rest are told (B64)", async () => {
  const { form, read } = page();
  let told = 0;
  const stop = form.subscribe(() => {
    told++;
  });
  form.add([1, 2, 3]);
  expect(form.pictures.map(({ anew }) => anew)).toEqual([undefined, undefined, undefined]);
  await read(1);
  await read(2, "not-image");
  await read(3);
  expect(form.pictures.map(({ anew }) => anew?.width)).toEqual([801, 803]);
  expect(form.said).toBe("Picture 2 added, 803 × 600 pixels.");
  const most = 16 * 1024 * 1024;
  expect(notTakenWords(form.left, most)).toBe(
    "A picture wasn't added. Hub takes PNG, JPEG and WebP pictures that don't move.",
  );
  form.add([4, 5, 6, 7]);
  // Why an earlier one wasn't added is no news any more.
  expect(notTakenWords(form.left, most)).toBe(
    "2 pictures weren't added. A bug can have up to 4 pictures.",
  );
  await read(4);
  await read(5, "too-large");
  expect(form.left).toEqual(["many", "many", "too-large"]);
  expect(notTakenWords(form.left, most)).toContain(
    "A picture wasn't added. Hub takes pictures up to 16 MB, 24 megapixels and 32,768 pixels a side.",
  );
  // One that is removed while it is read never comes back, and its place is free at once.
  form.add([8]);
  await settle();
  const [, , , last] = form.pictures;
  form.remove(last?.n ?? 0);
  expect(form.said).toBe("Picture 4 removed.");
  form.add([9]);
  await read(8, "broken");
  // It is gone, so nothing more is said of it.
  expect([form.said, form.left]).toEqual(["Picture 4 removed.", []]);
  await read(9);
  expect(form.pictures.map(({ anew }) => anew?.width)).toEqual([801, 803, 804, 809]);
  form.remove(form.pictures[0]?.n ?? 0);
  expect(form.pictures.map(({ anew }) => anew?.width)).toEqual([803, 804, 809]);
  expect(told).toBeGreaterThan(8);
  stop();
  const heard = told;
  form.write({ what: "Hum" });
  expect(told).toBe(heard);
});

test("a picture that is still being read goes with the bug (B64)", async () => {
  const { form, read, save, sent } = page();
  form.write({ what: "Hum" });
  form.add([1, 2]);
  await read(1);
  const saving = save();
  await settle();
  expect(form.busy).toBe("pictures");
  expect(sent()).toHaveLength(0);
  // Meanwhile nothing in the form changes, and a second press is the same save.
  form.add([3]);
  form.remove(form.pictures[0]?.n ?? 0);
  expect(form.pictures).toHaveLength(2);
  expect(notTakenWords(form.left, 1)).toBe("A picture wasn't added. The bug was just being saved.");
  expect(await save()).toBeUndefined();
  await read(2);
  expect(await saving).toMatchObject({ project: { title: "Synth" } });
  expect(sent().map(({ pictures }) => pictures)).toEqual([[anew(1).bytes, anew(2).bytes]]);
  expect(form.busy).toBeUndefined();
});

test("nothing is sent when that picture can't be used, until the owner presses again (B64)", async () => {
  const { form, read, save, sent } = page();
  form.write({ what: "Hum" });
  form.add([1, 2]);
  await read(1);
  const saving = save();
  await read(2, "broken");
  expect(await saving).toBeUndefined();
  expect(sent()).toHaveLength(0);
  expect(form.left).toEqual(["broken"]);
  expect(form.failed?.text).toBe(
    "Nothing is saved yet, because a picture couldn't be added. Press Report bug again to go on without it.",
  );
  expect(await save()).toBeDefined();
  expect(sent().map(({ pictures }) => pictures.length)).toEqual([1]);
});

test("nothing is sent without words, or with more than Hub can keep (B64)", async () => {
  const { d, form, save } = page();
  form.write({ what: " \n ", should: "Silence" });
  expect(await save()).toBeUndefined();
  expect(form.empty).toBe(true);
  form.write({ what: "Hum" });
  expect(form.empty).toBe(false);
  form.write({ steps: "x".repeat(8001) });
  expect(await save()).toBeUndefined();
  expect(d.sent).toHaveLength(0);
  form.write({ steps: "" });
  expect(await save()).toBeDefined();
});

test("when the name is taken it goes again under a new ID, and only then (B64)", async () => {
  const { d, form, replies, save, sent, filled } = page();
  await filled("Hum", 1);
  replies.push("taken");
  expect(await save()).toBeDefined();
  expect(new Set(sent().map(({ id }) => id)).size).toBe(2);
  expect(count(d, "Hum")).toBe(1);

  // Taken twice, the owner hears it, and the next press has another ID again.
  const again = page("bug", d);
  await again.filled("Buzz", 1);
  again.replies.push("taken", "taken");
  expect(await again.save()).toBeUndefined();
  expect(again.form.failed?.text).toBe(
    "Hub couldn't save the pictures, because a file with that name is already there. Try again.",
  );
  expect(await again.save()).toBeDefined();
  expect(new Set(again.sent().map(({ id }) => id)).size).toBe(3);

  // No other refusal says that this ID is no good, and one of them may have been slow and not lost.
  const slow = page("bug", d);
  await slow.filled("Click", 1);
  slow.replies.push("late", "storage");
  expect(await slow.save()).toBeUndefined();
  expect(await slow.save()).toBeUndefined();
  expect(slow.form.failed).toEqual({ text: "Hub couldn't save the bug. Try again." });
  expect(await slow.save()).toBeDefined();
  expect(new Set(slow.sent().map(({ id }) => id)).size).toBe(1);
  expect(form.failed).toBeUndefined();
});

test("after a lost answer a bug is sent under the same ID and is there once (B64)", async () => {
  const { d, form, stored, replies, save, sent, filled } = page();
  await filled("Hum", 1);
  // The first answer is lost, and asking again gets it.
  replies.push("lost");
  expect(await save()).toBeDefined();
  expect(sent()).toHaveLength(2);
  expect(count(d, "Hum")).toBe(1);

  // Nobody answers at all, and nothing can be read either.
  const quiet = page("bug", d);
  await quiet.filled("Buzz", 1, 2);
  quiet.stored.reads = false;
  quiet.replies.push("lost", "no answer");
  expect(await quiet.save()).toBeUndefined();
  expect(quiet.form.failed?.text).toBe(
    "Hub couldn't confirm that this was saved. Try again: it's never saved twice.",
  );
  // What was typed and the pictures are still there.
  expect(quiet.form.text.what).toBe("Buzz");
  expect(quiet.form.pictures).toHaveLength(2);
  expect(await quiet.save()).toBeDefined();
  expect(new Set(quiet.sent().map(({ id }) => id)).size).toBe(1);
  expect(count(d, "Buzz")).toBe(1);

  // It can be read, and says that the bug is there.
  const heard = page("bug", d);
  await heard.filled("Click", 1);
  heard.replies.push("lost", "no answer");
  expect(await heard.save()).toMatchObject({ id: heard.sent()[0]?.id });
  expect(count(d, "Click")).toBe(1);
  expect([form.failed, stored.reads]).toEqual([undefined, true]);
});

test("the same holds without pictures, and for an idea (B64)", async () => {
  const d = new FormDesk(at);
  for (const kind of ["bug", "idea"] as const) {
    const { form, stored, save } = page(kind, d);
    form.write({ what: `Try ${kind}` });
    stored.reads = false;
    const before = d.requests.length;
    // Two answers, since what isn't heard is asked once more by itself.
    d.lost = 2;
    expect(await save()).toBeUndefined();
    expect(form.failed?.text).toContain("couldn't confirm");
    expect(await save()).toBeDefined();
    expect(new Set(d.requests.slice(before)).size).toBe(1);
    expect(count(d, `Try ${kind}`)).toBe(1);
  }
});

test("what was changed after a lost answer never gets lost, nor made twice unasked (B64)", async () => {
  const { d, form, stored, replies, save, sent, filled } = page();
  await filled("Hum", 1);
  stored.reads = false;
  replies.push("lost", "no answer");
  expect(await save()).toBeUndefined();
  stored.reads = true;
  form.write({ steps: "Switch it on" });
  // Nobody answers for this one either. The bug is there, but it can be the one from before.
  replies.push("no answer", "no answer");
  expect(await save()).toBeUndefined();
  expect(form.failed?.text).toContain("couldn't confirm");
  expect(await save()).toBeUndefined();
  const [first] = sent();
  expect(form.failed).toEqual({
    text: "Hub saved this before, as SY-1. What you changed since isn't in it. If you press Report bug now, that adds a second one.",
    earlier: { id: first?.id, name: "SY-1" },
  });
  expect(count(d, "Hum")).toBe(1);
  // The owner was told, so now it is a bug of its own.
  const second = await save();
  expect(second?.id).not.toBe(first?.id);
  expect(second && nameOf(second.project, second.id)).toBe("SY-2");

  // Without pictures it is the store that says so.
  const plain = page("idea", d);
  plain.form.write({ what: "Fold flat" });
  plain.stored.reads = false;
  d.lost = 2;
  expect(await plain.save()).toBeUndefined();
  plain.stored.reads = true;
  plain.form.write({ what: "Fold very flat" });
  expect(await plain.save()).toBeUndefined();
  expect(plain.form.failed).toMatchObject({ earlier: { name: "SY-3" } });
  expect([count(d, "Fold flat"), count(d, "Fold very flat")]).toEqual([1, 0]);
});

test("a form that was saved after all is done with, and one that was changed isn't (B64)", async () => {
  const { d, form, stored, replies, save, filled } = page();
  await filled("Hum", 1);
  expect(form.savedAfterAll(d.p)).toBe(false);
  stored.reads = false;
  replies.push("no answer", "no answer");
  await save();
  // It never got there.
  expect(form.savedAfterAll(d.p)).toBe(false);
  replies.push("lost", "no answer");
  await save();
  expect(form.savedAfterAll(d.p)).toBe(true);
  form.write({ first: true });
  expect(form.savedAfterAll(d.p)).toBe(false);
});

test("without Hub's picture folder the owner can still report the bug, and keeps the pictures until then (B64)", async () => {
  const { d, form, replies, save, sent, filled } = page();
  await filled("Hum", 1);
  for (const problem of ["inside-project", "refused", "unwritable", "late"] as const) {
    replies.push(problem);
    expect(await save()).toBeUndefined();
    expect(form.failed?.without, problem).toBe(true);
    expect(form.failed?.text).toContain("You can still report the bug without pictures.");
    expect(form.pictures).toHaveLength(1);
  }
  const saved = await save(true);
  if (!saved) throw Error("Not saved");
  expect(sent()).toHaveLength(4);
  expect(d.sent).toMatchObject([bugAction({ title: "Hum", description: "" })]);
  expect(d.sent[0]).not.toHaveProperty("first");
  expect(savedAs(saved.project, saved.id, "bug")).toBe("Reported as SY-1.");

  // What is wrong with one picture says which, and leaving all out is no way on.
  const other = page("bug", d);
  await other.filled("Buzz", 1, 2);
  const odd = { type: "report", problem: "not-image", image: 1 } as const;
  const desk = { report: async () => odd, sends: other.sends, read: async () => d.p };
  expect(await other.form.save(d.p, desk)).toBeUndefined();
  expect(other.form.failed).toEqual({
    text: "Picture 2: Hub can't use this picture: it isn't a whole PNG or JPEG.",
  });
});
