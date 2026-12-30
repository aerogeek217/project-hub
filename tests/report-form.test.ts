import { expect, test } from "vitest";
import { reviewLevels } from "../packages/contracts/work";
import { bucket, focus, ideaAction } from "../packages/core/focus";
import {
  type Anew,
  bugAction,
  type FormPicture,
  goesTo,
  NotTaken,
  type NotTakenWhy,
  notTakenWords,
  ReportForm,
  type ReportRequest,
  type ReportText,
  reported,
  savedAs,
  smallerWords,
  startShown,
  startWith,
  type TheLine,
  takesFiles,
  titleOf,
  toFit,
  toldWith,
  tooLong,
  typedText,
  undoReport,
  wentOn,
  within,
} from "../packages/core/report";
import { Sends } from "../packages/core/sends";
import { nameOf, triageRows } from "../packages/core/triagePage";
import { workspace } from "../packages/core/work";
import { FormDesk } from "./fixtures/form-desk";
import { goesBy } from "./fixtures/levels";
import { png } from "./fixtures/pictures";
import { another, thereWhen } from "./fixtures/requirements";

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
 * The page's side of the form. A file here is named for the picture it holds. The test says when
 * each is read, or why it can't be used.
 */
function page(kind: "bug" | "idea" = "bug", d = new FormDesk(at)) {
  const reading = new Map<number, (why?: NotTakenWhy) => void>();
  const form = new ReportForm<{ name: string; n: number }>(
    kind,
    ({ n }) =>
      new Promise((done, fail) => {
        reading.set(n, (why) => (why ? fail(new NotTaken(why)) : done(anew(n))));
      }),
  );
  const add = (...pictures: number[]) => form.add(pictures.map((n) => ({ name: `${n}.png`, n })));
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
    add(...pictures);
    for (const n of pictures) await read(n);
  }
  return { d, form, add, read, sends, stored, sent, replies, save, filled };
}

test("under a title of its own all the owner typed is in the description (B146)", () => {
  const what = "It hums.\nOnly at night.";
  expect(reported("bug", text({ what, title: " The lamp hums at night " }))).toEqual({
    title: "The lamp hums at night",
    description: `What happened\n${what}`,
  });
  expect(reported("idea", text({ what, more: "Soon.", title: "Quiet lamp" }))).toEqual({
    title: "Quiet lamp",
    description: `${what}\n\nSoon.`,
  });
  // An empty one leaves it to the first line again.
  expect(reported("idea", text({ what, title: " " }))).toEqual({
    title: "It hums.",
    description: "Only at night.",
  });
  expect(typedText("bug", text({ what, steps: " Wait. ", more: "Not in a bug" }))).toBe(
    `${what}\n\nWait.`,
  );
});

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
    description: `What happened\n${words}\nTwice today.\n\nExpected behavior\nIt stays open.`,
  });
});

test("a start replaces only an opening question that came with a start (PH-48)", () => {
  const starts = [
    { name: "Freeform", category: "General", question: "" },
    { name: "Workshop", category: "Workshop", question: "Which wood?" },
    { name: "Reuse · Shelf", category: "Home", question: "How much light?", template: "shelf" },
  ] as const;
  const [freeform, workshop, shelf] = starts;
  const choose = (start: (typeof starts)[number], more: Partial<ReportText>) => {
    const next = { ...text(more), ...startWith(start, text(more), starts) };
    return [next.category, next.question, next.template, startShown(next, starts)];
  };
  // Nothing typed, only spaces, or what another start brought.
  for (const question of [undefined, "", " \n", "Which wood?", " How much light? "])
    expect(choose(workshop, question === undefined ? {} : { question })).toEqual([
      "Workshop",
      "Which wood?",
      undefined,
      1,
    ]);
  expect(choose(freeform, { category: "Workshop", question: "Which wood?" })).toEqual([
    "General",
    "",
    undefined,
    0,
  ]);
  // The owner's own words, also when they began as a start's.
  for (const question of ["How heavy?", "Which wood is cheap?"]) {
    expect(choose(workshop, { question })).toEqual(["Workshop", question, undefined, 1]);
    expect(choose(shelf, { question })).toEqual(["Home", question, "shelf", 2]);
    // The earlier idea is let go with the choice, and the words stay.
    expect(choose(freeform, { category: "Home", template: "shelf", question })).toEqual([
      "General",
      question,
      undefined,
      0,
    ]);
  }
  // With the box empty again no start is shown as chosen, so the same one can be.
  for (const more of [{ category: "Workshop" }, { category: "Home", template: "shelf" }])
    expect(startShown(text({ ...more, question: "" }), starts)).toBe(0);
  // An earlier idea that had no question is still shown as chosen.
  const bare = { name: "Reuse · Lamp", category: "Home", question: "", template: "lamp" };
  expect(startShown(text({ category: "Home", template: "lamp" }), [...starts, bare])).toBe(3);
  // A category of the owner's own belongs to no start, and never to an earlier idea they didn't choose.
  expect(startShown(text({ category: "Garden", question: "How heavy?" }), starts)).toBe(0);
  expect(startShown(text({ category: "Home", question: "How heavy?" }), starts)).toBe(0);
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
      "What happened\nIt was open for an hour.\n\nSteps to reproduce\n1. Pull the cable\n2. Look",
  });
  const idea = text({ what: "Dark colours\nFor the night.", more: "Follow the system." });
  expect(reported("idea", idea)).toEqual({
    title: "Dark colours",
    description: "For the night.\n\nFollow the system.",
  });
  // Said before anything is sent, with the headings counted.
  const room = 8000 - "Expected behavior\n".length;
  expect(tooLong("bug", text({ what: "Hum", should: "x".repeat(room) }))).toBe(0);
  expect(tooLong("bug", text({ what: "Hum", should: "x".repeat(room + 3) }))).toBe(3);
});

test("the line under the box says what then happens, at every level and whoever is connected (B64)", () => {
  const says = new Set<string>();
  for (const level of [undefined, ...reviewLevels])
    for (const coordinator of [true, false]) {
      const d = new FormDesk(at);
      if (level) d.act({ type: "level", level }, -100);
      const places = { standard: goesBy(), there: thereWhen(coordinator) };
      const said = goesTo(d.p, "bug", false, places);
      const id = d.act(bugAction({ title: "Hum", description: "" }), 1);
      const [row] = triageRows([d.p], places);
      expect(row).toMatchObject({ item: { id } });
      expect(said, `${level} ${coordinator}`).toBe(
        row?.kind === "entry" && row.waits === "coordinator"
          ? "Your coordinator decides what happens next."
          : "You decide what happens next.",
      );
      says.add(said);
    }
  expect(says.size).toBe(2);
  // Before Hub knows who is connected it says only what holds either way.
  const d = new FormDesk(at);
  const unknown = { standard: goesBy(), there: undefined };
  expect(goesTo(d.p, "bug", false, unknown)).toBe("This bug goes to the Inbox.");
  const owner = { ...unknown, standard: goesBy({ level: "hands-on" }) };
  expect(goesTo(d.p, "bug", false, owner)).toBe("You decide what happens next.");
  // The project's own level comes before the one for all projects.
  d.act({ type: "level", level: "hands-on" }, -100);
  const elsewhere = { standard: goesBy({ level: "delegated" }), there: another };
  expect(goesTo(d.p, "bug", false, elsewhere)).toBe("You decide what happens next.");
});

test("a priority is planned at once and first in Up next, and an idea is parked (B64)", async () => {
  const bug = page();
  bug.d.issue("Quiet the supply");
  const places = { standard: goesBy(), there: another };
  bug.form.write({ what: "The lamp hums", first: true });
  expect(goesTo(bug.d.p, "bug", true, places)).toBe(
    "This bug goes to the top of the backlog right away.",
  );
  const first = await bug.save();
  if (!first) throw Error("Not saved");
  const next = focus(first.project, () => 0).nextUp.map((i) => i.title);
  expect(next).toEqual(["The lamp hums", "Quiet the supply"]);
  expect(triageRows([first.project], places)).toEqual([]);
  expect(savedAs(first.project, first.id, "bug")).toBe("Added SY-2 to the backlog.");

  const idea = page("idea", bug.d);
  idea.form.write({ what: "Dark colours", more: "For the night." });
  const kept = await idea.save();
  if (!kept) throw Error("Not saved");
  expect(savedAs(kept.project, kept.id, "idea")).toBe("Added SY-3 to Ideas.");
  // One written under an epic waits there.
  const sound = bug.d.issue("Sound", { kind: "Epic" });
  bug.d.act(ideaAction({ title: "Fold flat", parent: sound }), 3);
  const parked = items(bug.d).filter((i) => i.suggestion === "parked");
  expect(parked.map((i) => [i.title, i.origin, i.parent, bucket(i)])).toEqual([
    ["Dark colours", "idea", null, "ideas"],
    ["Fold flat", "idea", sound, "ideas"],
  ]);
  expect(focus(bug.d.p, () => 0).nextUp.map((i) => i.title)).toEqual(next);
  expect(triageRows([bug.d.p], places)).toEqual([]);
});

/** The desk with something the owner saved, which the page then knows of. */
function reporter() {
  const { d, sends } = page();
  const add = (title: string, first = false) => {
    const id = d.act(bugAction({ title, description: "", ...(first ? { first } : {}) }), 1);
    sends.see(d.p);
    return id;
  };
  const undo = async (id: string) => {
    sends.see(d.p);
    return undoReport(sends, id);
  };
  return { d, sends, add, undo };
}

test("Undo drops what was just saved, and can be pressed again when nobody answered (B64)", async () => {
  const { d, sends, add, undo } = reporter();
  const bug = add("Hum");
  expect(savedAs(d.p, bug, "bug")).toBe("Reported as SY-1.");
  const urgent = add("Smoke", true);
  const idea = d.act(ideaAction({ title: "Dark colours" }), 1);
  for (const [id, name] of [
    [bug, "SY-1"],
    [urgent, "SY-2"],
    [idea, "SY-3"],
  ] as const) {
    const dropped = {
      ok: true,
      text: `Undone. You can still find ${name} in Issues by its number.`,
    };
    expect(await undo(id)).toEqual(dropped);
    expect(d.item(id).suggestion).toBe("dismissed");
    // Dropped already, which is all the owner wanted.
    const writes = d.sent.length;
    expect(await undo(id)).toEqual(dropped);
    expect(d.sent).toHaveLength(writes);
  }

  const quiet = add("Click");
  d.down = 9;
  const unsure = "Hub couldn't confirm that this was undone.";
  expect(await undo(quiet)).toEqual({ ok: false, text: unsure, again: true });
  d.down = 0;
  // Saved, though nobody says so: what is there now does.
  d.lost = 2;
  expect((await undo(quiet)).text).toBe("Undone. You can still find SY-4 in Issues by its number.");
  // A refusal that says why is no answer that got lost.
  const other = add("Buzz");
  const { desk } = sends as unknown as { desk: { submit: () => Promise<unknown> } };
  desk.submit = async () => ({ ok: false, reason: "limited", why: "The project is full." });
  expect(await undo(other)).toEqual({
    ok: false,
    text: "SY-5 is still there. The project is full.",
    again: true,
  });
});

test("Undo keeps what someone else has gone on with, and says why (B64)", async () => {
  const kept = async (
    said: string,
    meanwhile: (d: FormDesk, id: string) => void,
    first = false,
  ) => {
    const { d, add, undo } = reporter();
    d.delegate();
    d.connect();
    const id = add("Hum", first);
    meanwhile(d, id);
    const { revision } = d.p;
    expect(await undo(id)).toEqual({ ok: false, text: said });
    expect(d.p.revision, said).toBe(revision);
  };
  const accept = (d: FormDesk, id: string) => d.decide(id, { outcome: "accept", note: "Real" }, 2);
  await kept("Hub kept SY-1, because Coordinator already added it to the plan.", accept);
  await kept("Hub kept SY-1, because you already added it to the plan.", (d, id) => {
    d.act({ type: "accept", id }, 2);
  });
  await kept("SY-1 has been merged into SY-2. Open it to undo that.", (d, id) => {
    const work = d.issue("Quiet the supply");
    d.decide(id, { outcome: "merge", into: work, note: "The same" }, 2);
  });
  // A priority is planned from the start, so nobody decides on it, and work can hang on it at once.
  const hangs = (said: string, meanwhile: (d: FormDesk, id: string) => void) =>
    kept(`Hub kept SY-1, because ${said}.`, meanwhile, true);
  await hangs("SY-2 was merged into it", (d, id) => {
    d.decide(d.bug("Buzz"), { outcome: "merge", into: id, note: "The same" }, 2);
  });
  await hangs("SY-2 is under it", (d, id) => {
    d.issue("Swap the coil", { parent: id, kind: "Subtask" });
  });
  await hangs("SY-2, SY-3, SY-4 and 1 more are blocked by it", (d, id) => {
    for (const title of ["Scale", "Label", "Case", "Box"]) d.issue(title, { dependencies: [id] });
  });
  await hangs("work on it has already started", (d, id) => d.claim(id, 3));
  await hangs("it's already done", (d, id) => d.change(id, { stage: "Done" }, 3));

  // What was put away is nothing it would take along.
  const { d, add, undo } = reporter();
  const id = add("Hum", true);
  const under = d.issue("Swap the coil", { parent: id, kind: "Subtask" });
  d.act({ type: "dismiss", id: under }, 2);
  expect((await undo(id)).text).toContain(
    "Undone. You can still find SY-1 in Issues by its number.",
  );

  // Someone is quicker while Undo is on its way: it is asked again of what is there now.
  const late = reporter();
  const last = late.add("Hum");
  late.d.delegate(1);
  late.d.connect();
  accept(late.d, last);
  expect((await undoReport(late.sends, last)).text).toContain(
    "Coordinator already added it to the plan",
  );
  expect(late.d.item(last).suggestion).toBe("accepted");
});

test("the bar has one line, the last thing the owner did, and a late word never takes its place (B64, B166)", () => {
  type Line = { id: string; text: string; busy?: true };
  const says = (...lines: Line[]) => {
    let bar: TheLine<Line> = { passed: [], turn: 0 };
    const late: string[] = [];
    for (const line of lines) {
      const next = toldWith(bar, line);
      if (next.late) late.push(next.late.text);
      bar = next;
    }
    return { says: bar.line?.text, turn: bar.turn, late };
  };
  const first = { id: "a", text: "Reported A" };
  const second = { id: "b", text: "Reported B" };
  const taking = { id: "a", text: "Undoing…", busy: true as const };
  const dropped = { id: "a", text: "Undone. A" };
  expect(says(first, second)).toEqual({ says: "Reported B", turn: 2, late: [] });
  // What comes of the same thing is no other thing that they did.
  expect(says(first, taking)).toEqual({ says: "Undoing…", turn: 2, late: [] });
  expect(says(first, taking, dropped)).toEqual({ says: "Undone. A", turn: 2, late: [] });
  expect(says(first, taking, second)).toEqual({ says: "Reported B", turn: 3, late: [] });
  expect(says(first, taking, second, dropped)).toEqual({
    ...{ says: "Reported B", turn: 3 },
    late: ["Undone. A"],
  });
  expect(says(first, taking, second, dropped, { id: "c", text: "Reported C" }).says).toBe(
    "Reported C",
  );
  // Closed while it was on its way, it stays closed.
  const closed = wentOn({ line: taking, passed: [], turn: 1 });
  expect(closed).toEqual({ passed: ["a"], turn: 1 });
  expect(toldWith(closed, dropped)).toEqual({ passed: [], turn: 1, late: dropped });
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
  expect(takesFiles("C:\\Users\\Alex\\shot 1.png", ["shot 1.png"])).toBe(true);
  expect(takesFiles("file:///home/alex/shot%201.png", ["shot 1.png"])).toBe(true);
  // A % that is only part of a name, and a name that is only part of what is said.
  expect(takesFiles("/home/alex/50%.png", ["50%.png"])).toBe(true);
  expect(takesFiles("It hums in shot 1.png", ["shot 1.png"])).toBe(false);
});

test("up to four pictures stand in the order they were added, and the rest are told (B64)", async () => {
  const { form, add, read } = page();
  let told = 0;
  const stop = form.subscribe(() => {
    told++;
  });
  const widths = () => form.pictures.map(({ anew }) => anew?.width);
  add(1, 2, 3);
  expect(widths()).toEqual([undefined, undefined, undefined]);
  await read(1);
  await read(2, "not-image");
  await read(3);
  expect(widths()).toEqual([801, 803]);
  expect(form.said).toBe("Picture 2 added, 803 × 600 pixels.");
  expect(notTakenWords(form.left)).toBe(
    "“2.png” wasn't added. Pictures have to be PNG, JPEG or WebP, and can't be animated.",
  );
  add(4, 5, 6, 7);
  // Why an earlier one was no longer added is no news. The last two wait for what is being read.
  expect([widths().length, form.left]).toEqual([4, []]);
  await read(4);
  await read(5, "too-large");
  // So one that is no picture takes no place from one that is.
  await read(6);
  expect(widths()).toEqual([801, 803, 804, 806]);
  expect(notTakenWords(form.left)).toBe(
    "“5.png” wasn't added. Pictures can be up to 32 MB, 67 megapixels and 32,768 pixels a side. “7.png” wasn't added. A bug can have up to 4 pictures.",
  );
  form.remove(form.pictures[3]?.n ?? 0);
  // One that is removed while it is read never comes back, and its place is free at once.
  add(8, 9);
  form.remove(form.pictures[3]?.n ?? 0);
  expect([form.said, form.pictures.length]).toEqual(["Picture 4 removed.", 4]);
  await read(8, "broken");
  // It is gone, so nothing more is said of it.
  expect([form.said, form.left]).toEqual(["Picture 4 removed.", []]);
  await read(9);
  expect(widths()).toEqual([801, 803, 804, 809]);
  form.remove(form.pictures[0]?.n ?? 0);
  expect(widths()).toEqual([803, 804, 809]);
  form.remove(form.pictures[0]?.n ?? 0);
  add(17, 18);
  await read(17, "unread");
  // What is said while the owner still adds more stays until they can have seen it.
  add(10, 11, 12);
  await read(18);
  await read(10);
  expect(notTakenWords(form.left)).toBe(
    "“17.png” wasn't added. Hub couldn't read the file. Try adding it again. “11.png” and “12.png” weren't added. A bug can have up to 4 pictures.",
  );
  add(...[13, 14, 15, 16]);
  expect(notTakenWords(form.left)).toBe("4 files weren't added. A bug can have up to 4 pictures.");
  expect(told).toBeGreaterThan(8);
  stop();
  const heard = told;
  form.write({ what: "Hum" });
  expect(told).toBe(heard);
});

test("a picture that is still being read goes with the bug, as the form is by then (B64)", async () => {
  const { form, add, read, save, sent } = page();
  form.write({ what: "Hum", steps: "Switch it on" });
  add(1, 2, 3);
  await read(1);
  const saving = save();
  await settle();
  expect(form.busy).toBe("pictures");
  expect(sent()).toHaveLength(0);
  // Nothing went out yet, so one can still be left out. A second press is the same save.
  form.remove(form.pictures[0]?.n ?? 0);
  expect(await save()).toBeUndefined();
  await read(3);
  await read(2);
  expect(await saving).toMatchObject({ project: { title: "Synth" } });
  expect(sent()).toMatchObject([
    { description: "Steps to reproduce\nSwitch it on", pictures: [anew(2).bytes, anew(3).bytes] },
  ]);
  expect([form.busy, form.paused]).toEqual([undefined, false]);
});

test("a bug the owner goes on with while a picture is read doesn't go by itself (B64)", async () => {
  const ways: [string, (at: ReturnType<typeof page>) => void][] = [
    ["words", ({ form }) => form.write({ what: "Hum, and then it st" })],
    ["priority", ({ form }) => form.write({ first: true })],
    ["a picture", ({ add }) => add(2)],
  ];
  for (const [how, change] of ways) {
    const at = page();
    const { form, add, read, save, sent } = at;
    form.write({ what: "Hum" });
    add(1);
    const first = save();
    await settle();
    expect([form.busy, form.paused], how).toEqual(["pictures", false]);
    change(at);
    expect([form.busy, form.paused], how).toEqual([undefined, true]);
    expect(await first, how).toBeUndefined();
    await read(1);
    if (how === "a picture") await read(2);
    // More of the same changes nothing: it waits for the owner.
    form.write({ steps: "Switch it on" });
    await settle();
    expect([form.busy, form.paused, form.failed, sent().length], how).toEqual([
      undefined,
      true,
      undefined,
      0,
    ]);
    expect(await save(), how).toBeDefined();
    expect(form.paused, how).toBe(false);
    expect(sent(), how).toHaveLength(1);
  }

  // Words that went meanwhile are missed as they are at first.
  const other = page();
  other.form.write({ what: "Hum" });
  other.add(1);
  const empty = other.save();
  other.form.write({ what: "" });
  await other.read(1);
  expect(await empty).toBeUndefined();
  expect(await other.save()).toBeUndefined();
  expect([other.form.empty, other.sent().length]).toEqual([true, 0]);

  // Closing the form is no news when it opens again, whether it still waited or not.
  const { form, add, save, sent } = page();
  form.write({ what: "Hum" });
  add(1);
  void save();
  await settle();
  form.write({ what: "Hum, and" });
  form.stop();
  expect([form.busy, form.paused]).toEqual([undefined, false]);
  void save();
  await settle();
  form.stop();
  expect([form.busy, form.paused, sent().length]).toEqual([undefined, false, 0]);
});

test("a picture that never finishes reading holds up no other, and never the owner (B64)", async () => {
  const { form, add, read, replies, save, sent } = page();
  form.write({ what: "Hum" });
  add(1, 2, 3);
  // The first one hangs. Those after it are read all the same.
  await read(2);
  await read(3);
  expect(form.pictures.map(({ anew }) => anew?.width)).toEqual([undefined, 802, 803]);
  const first = save();
  await settle();
  expect(form.busy).toBe("pictures");
  // The owner closes the form: nothing is sent, and all of it stays.
  form.stop();
  expect(form.busy).toBeUndefined();
  // Pressed again, however soon, it waits again, until the one that hangs is removed.
  const second = save();
  expect(await first).toBeUndefined();
  await settle();
  expect([form.failed, form.pictures.length, sent().length]).toEqual([undefined, 3, 0]);
  expect(form.busy).toBe("pictures");
  form.remove(form.pictures[0]?.n ?? 0);
  expect(await second).toBeDefined();
  expect(sent().map(({ pictures }) => pictures)).toEqual([[anew(2).bytes, anew(3).bytes]]);

  // One that was removed before is waited for no more either.
  const again = page();
  again.form.write({ what: "Buzz" });
  again.add(1, 2);
  await again.read(2);
  again.form.remove(again.form.pictures[0]?.n ?? 0);
  expect(await again.save()).toBeDefined();

  // Once it is on its way it can't be stopped, and nothing in it changes.
  const late = page();
  await late.filled("Click", 1);
  let answer: (() => void) | undefined;
  const desk = {
    report: () =>
      new Promise<never>((_, fail) => {
        answer = () => fail(Error("The answer is lost"));
      }),
    sends: late.sends,
    read: async () => late.d.p,
  };
  const going = late.form.save(late.d.p, desk);
  await settle();
  late.form.stop();
  late.form.remove(late.form.pictures[0]?.n ?? 0);
  late.add(2);
  expect([late.form.busy, late.form.pictures.length]).toEqual(["answer", 1]);
  expect(notTakenWords(late.form.left)).toBe(
    "“2.png” wasn't added. The bug was already being saved.",
  );
  answer?.();
  await settle();
  answer?.();
  expect(await going).toBeUndefined();
  expect(late.form.failed?.text).toContain("couldn't confirm");
  expect(replies).toEqual([]);
});

test("a file that is no picture takes no place from one that is, also while it saves (B64)", async () => {
  const { form, add, read, save, sent } = page();
  form.write({ what: "Hum" });
  add(1, 2, 3, 4, 5);
  const saving = save();
  await read(2, "not-image");
  // The owner has to know of it before the bug goes out without it.
  expect(await saving).toBeUndefined();
  for (const n of [1, 3, 4, 5]) await read(n);
  expect(form.pictures.map(({ anew }) => anew?.width)).toEqual([801, 803, 804, 805]);
  expect(form.left).toEqual([{ why: "not-image", name: "2.png" }]);
  expect(await save()).toBeDefined();
  expect(sent().map(({ pictures }) => pictures.length)).toEqual([4]);
});

test("a picture that fits stays as it is, and a larger one is made smaller until it does (B64)", async () => {
  const limits = { bytes: 1000, pixels: 10_000, side: 200 };
  /** A picture whose file has this many bytes a pixel, as a PNG and as a JPEG at its best. */
  const fitted = async (width: number, height: number, asPng: number, asJpeg: number) => {
    const tried: string[] = [];
    const made = await toFit(
      { width, height },
      async (size, type, quality = 1) => {
        tried.push(`${size.width}×${size.height} ${type}${type === "jpeg" ? ` ${quality}` : ""}`);
        const each = type === "png" ? asPng : asJpeg * quality;
        return { size: Math.ceil(size.width * size.height * each) };
      },
      limits,
    );
    return { tried, made };
  };
  expect(await fitted(100, 90, 0.1, 9)).toEqual({
    tried: ["100×90 png"],
    made: { file: { size: 900 }, size: { width: 100, height: 90 }, smaller: false },
  });
  const { tried, made } = await fitted(100, 100, 9, 0.12);
  expect(tried).toEqual(["100×100 png", "100×100 jpeg 0.9", "100×100 jpeg 0.7"]);
  expect(made?.smaller).toBe(false);
  // Over main's pixels or side it is never tried at its own size, and goes as a PNG when that fits.
  expect((await fitted(300, 100, 0.05, 9)).tried).toEqual(["173×57 png"]);
  expect((await fitted(2000, 2, 0.05, 9)).made).toMatchObject({
    size: { width: 200, height: 1 },
    smaller: true,
  });
  // Whatever it is, it goes in: few tries, each a real step, and nothing smaller than it has to be.
  for (const each of [0.15, 0.2, 1, 9]) {
    const { tried, made } = await fitted(120, 90, 9, each);
    expect(made?.smaller, `${each}`).toBe(true);
    expect(made?.file.size).toBeLessThanOrEqual(limits.bytes);
    expect(made?.file.size).toBeGreaterThan(limits.bytes / 2);
    expect(tried.length).toBeLessThan(6);
  }
  // One that can't be made at all is no endless try.
  expect(await toFit({ width: 9, height: 9 }, async () => undefined, limits)).toBeUndefined();
  // What main takes is what it is measured by.
  const phone = await toFit({ width: 5712, height: 4284 }, async () => ({ size: 1 }));
  const { width = 0, height = 0 } = phone?.size ?? {};
  expect(width * height).toBeLessThanOrEqual(24_000_000);
  expect(width * height).toBeGreaterThan(23_900_000);
  expect(width / height).toBeCloseTo(4 / 3, 3);
  expect(within({ width: 640, height: 400 }, 320)).toEqual({ width: 320, height: 200 });
  expect(within({ width: 64, height: 40 }, 320)).toEqual({ width: 64, height: 40 });
});

test("the form says which pictures were made smaller (B64)", async () => {
  const pictures = (...smaller: boolean[]): FormPicture[] =>
    smaller.map((is, n) => ({ n, anew: { ...anew(n), ...(is ? { smaller: true } : {}) } }));
  expect(smallerWords([...pictures(false), { n: 5 }])).toBe("");
  expect(smallerWords(pictures(false, true))).toBe(
    "Picture 2 was too large, so Hub made it smaller.",
  );
  expect(smallerWords(pictures(true, false, true))).toBe(
    "Pictures 1 and 3 were too large, so Hub made them smaller.",
  );
  const form = new ReportForm<{ name: string }>("bug", async () => ({ ...anew(1), smaller: true }));
  form.add([{ name: "photo.jpg" }]);
  await settle();
  expect(form.said).toBe(
    "Picture 1 added, 801 × 600 pixels. It was too large, so Hub made it smaller.",
  );
});

test("nothing is sent when that picture can't be used, until the owner presses again (B64)", async () => {
  const { form, add, read, save, sent } = page();
  form.write({ what: "Hum" });
  add(1, 2);
  await read(1);
  const saving = save();
  await read(2, "broken");
  expect(await saving).toBeUndefined();
  expect(sent()).toHaveLength(0);
  expect(form.left).toEqual([{ why: "broken", name: "2.png" }]);
  expect(form.failed?.text).toBe(
    "Nothing is saved yet, because a picture couldn't be added. Press Report bug again to go on without it.",
  );
  expect(await save()).toBeDefined();
  expect(sent().map(({ pictures }) => pictures.length)).toEqual([1]);
});

test("nothing is sent without words, or with more than Hub can keep (B64)", async () => {
  const { d, form, add, read, save } = page();
  form.write({ what: " \n ", should: "Silence" });
  // It is said at once, whatever is still being read.
  add(1);
  expect(await save()).toBeUndefined();
  await read(1, "broken");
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
    text: "This was already saved as SY-1, without your latest changes. If you press Report bug now, you'll add a second one.",
    earlier: { id: first?.id, name: "SY-1", project: d.p.id },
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
  const { d, form, stored, replies, save, sent, filled } = page();
  await filled("Hum", 1);
  expect(form.savedAfterAll(d.p)).toBeUndefined();
  stored.reads = false;
  replies.push("no answer", "no answer");
  await save();
  // It never got there.
  expect(form.savedAfterAll(d.p)).toBeUndefined();
  replies.push("lost", "no answer");
  await save();
  // The next form says what it was saved as, or it would look lost.
  expect(form.savedAfterAll(d.p)).toEqual({ id: sent()[0]?.id, name: "SY-1", project: d.p.id });
  form.write({ first: true });
  expect(form.savedAfterAll(d.p)).toBeUndefined();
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

test("why pictures weren't added reads right for one file and for several (B216, PH-157)", () => {
  const left = (why: "broken" | "unread" | "too-large", ...names: string[]) =>
    notTakenWords(names.map((name) => ({ why, name })));
  expect(left("broken", "a.png")).toBe(
    "“a.png” wasn't added. Hub couldn't open the file. It may be damaged.",
  );
  expect(left("broken", "a.png", "b.png")).toBe(
    "“a.png” and “b.png” weren't added. Hub couldn't open these files. They may be damaged.",
  );
  expect(left("unread", "a.png", "b.png")).toBe(
    "“a.png” and “b.png” weren't added. Hub couldn't read these files. Try adding them again.",
  );
  expect(left("too-large", "a.png", "b.png")).toMatch(
    /^“a\.png” and “b\.png” weren't added\. Pictures can be up to /,
  );
});
