import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { demoProjects, samples } from "../apps/web/fixtures";
import { type Project, project, type WorkResult } from "../packages/contracts";
import { inert } from "../packages/contracts/requests";
import { type Item, type WorkInput, workCommand } from "../packages/contracts/work";
import { DiskFull, storageWhy } from "../packages/core";
import {
  type AnswerInput,
  answerAbout,
  answerAction,
  answerWords,
  bugTitle,
  carriedFrom,
  cleaned,
  dismissAction,
  failAction,
  followUpLines,
  freshest,
  goAction,
  goesAlong,
  leftBehind,
  noAction,
  Outbox,
  passAction,
  undoMs,
  wentWords,
} from "../packages/core/answers";
import { ownerRows } from "../packages/core/attention";
import { fieldsOf } from "../packages/core/control";
import { aloneWords, stoppedWork } from "../packages/core/newer";
import { needsYou } from "../packages/core/now";
import { planAsk } from "../packages/core/plans";
import { openOn, type Request, requests } from "../packages/core/requests";
import { eventOf, takenBack } from "../packages/core/undo";
import { applyWork, WorkError, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { noDefault } from "./fixtures/levels";

/* Synthetic projects in memory only; the clock is fake (B60). */
const start = new Date(2026, 11, 21, 12);
beforeEach(() => {
  vi.useFakeTimers({ now: start });
});
afterEach(() => {
  vi.useRealTimers();
});

type As = { client: string; agent?: string };
const owner: As = { client: "owner" };
const builder: As = { client: "g/build", agent: "Builder" };
const coordinator: As = { client: "c/lead", agent: "Coordinator" };
const worker = { kind: "Agent", name: "Builder" } as const;
const uuid = () => crypto.randomUUID();

/**
 * A catalog and the window that reads it. The window keeps its own copy, which
 * goes stale when an agent writes; the catalog replays a write by its ID, as
 * the real one does. `next` decides how the coming sends go wrong.
 */
class Desk {
  /** The catalog. */
  p: Project;
  /** What the window shows. */
  seen: Project;
  sent: { id: string; revision: number; action: WorkInput }[] = [];
  next: ("lost" | "dropped" | "hang" | WorkResult)[] = [];
  offline = false;
  left: string[] = [];
  stayed: string[] = [];
  unwritten: string[] = [];
  changes = 0;
  written = new Map<string, Project>();
  /** How agents' writes are judged. */
  judged = noDefault;
  outbox: Outbox;
  constructor() {
    const fields = { title: "Synth", key: "SY", status: "Active" };
    this.p = project.parse({
      ...fields,
      id: "synth",
      revision: 1,
      history: [
        { before: null, after: fields, revision: 1, actor: "Owner", at: start.toISOString() },
      ],
    });
    this.seen = this.p;
    this.outbox = new Outbox({
      send: (p, action, id) => this.send(p, action, id),
      project: (id) => (id === this.seen.id ? this.seen : undefined),
      reload: async () => {
        if (this.offline) throw Error("offline");
        this.seen = this.p;
      },
      saved: (p) => {
        this.seen = p;
      },
      changed: () => {
        this.changes++;
      },
      leave: (how) => {
        this.left.push(how);
      },
      stay: (how) => {
        this.stayed.push(how);
      },
      undone: (e) => {
        this.unwritten.push(e.request);
      },
    });
  }
  /** Write to the catalog, as an agent or the owner elsewhere. The window doesn't see it yet. */
  act(action: WorkInput, as: As = owner, id: string = uuid()) {
    const cmd = workCommand.parse({
      projectId: this.p.id,
      requestId: id,
      expectedRevision: this.p.revision,
      action,
    });
    this.p = applyWork(this.p, cmd, as.client, new Date(), as.agent, this.judged);
    return id;
  }
  look() {
    this.seen = this.p;
  }
  async send(p: Project, action: WorkInput, id: string): Promise<WorkResult> {
    this.sent.push({ id, revision: p.revision, action });
    const how = this.next.shift();
    if (how === "hang") return new Promise(() => {});
    if (how === "dropped") throw Error("never arrived");
    if (typeof how === "object") return how;
    const before = this.written.get(id);
    if (before) return { ok: true, project: before };
    if (p.revision !== this.p.revision) return { ok: false, reason: "conflict" };
    try {
      this.act(action, owner, id);
    } catch (e) {
      if (!(e instanceof WorkError)) throw e;
      return { ok: false, reason: e.reason, ...(e.why ? { why: e.why } : {}) };
    }
    this.written.set(id, this.p);
    if (how === "lost") throw Error("the reply was lost");
    return { ok: true, project: this.p };
  }
  issue(title: string, more: object = {}) {
    return this.act({ type: "create", fields: { kind: "Issue", title, ...more } } as WorkInput);
  }
  ask(on: string, question: string, options = ["Timeline", "Volume"]) {
    return this.act(
      {
        type: "ask",
        id: on,
        kind: "decide",
        decide: { question, options: options.map((title) => ({ title })), fallback: "I wait" },
      },
      builder,
    );
  }
  /** A plan, which agents send where the owner checks everything (B63). */
  plan(on: string, question = "Swap the op-amp") {
    const decide = planAsk(question, "A TL072 for the 741.");
    return this.act({ type: "ask", id: on, kind: "decide", decide }, builder);
  }
  deliver(on: string, note = "Ready") {
    this.act({ type: "claim", id: on, worker }, builder);
    return this.act({ type: "review", id: on, note, release: true }, builder);
  }
  item(id: string) {
    const item = workspace(this.p).items.get(id);
    if (!item) throw Error("missing");
    return item;
  }
  request(id: string) {
    const r = requests(this.p).get(id);
    if (!r) throw Error("missing");
    return r;
  }
  /** Give an answer through the window, as the pane does. */
  answer(request: string, action: AnswerInput) {
    return this.outbox.post(this.seen, { id: uuid(), request, action });
  }
  choose(request: string, choice = 1, why = "") {
    return this.answer(request, answerAction(this.request(request), { choice, why }, uuid()));
  }
  pass(request: string) {
    return this.answer(request, passAction(this.request(request), [], []));
  }
  fail(request: string, note = "Still broken") {
    const bug = { id: uuid(), title: bugTitle(note) };
    return this.answer(request, failAction(this.request(request), note, bug));
  }
  /** How often the catalog holds a verdict on a request: never more than once. */
  verdicts(request: string) {
    return this.p.history.filter(
      ({ work: w }) => w && "resolve" in w && w.resolve?.some((r) => r.id === request),
    ).length;
  }
  state(request: string) {
    return this.outbox.of(request)?.state;
  }
  words(request: string) {
    const entry = this.outbox.of(request);
    return entry && answerWords(entry, this.seen);
  }
}
/** Let the promises already under way settle, without moving the clock. */
const settle = () => vi.advanceTimersByTimeAsync(0);

test("nothing is sent before five seconds, and Undo sends nothing (B60)", async () => {
  const d = new Desk();
  const ask = d.ask(d.issue("Map the encoder"), "What first?");
  d.look();
  expect(d.choose(ask)).toBe("posted");
  expect(d.words(ask)?.text).toBe("You answered “What first?” with “Volume”. Saving in 5 seconds.");
  await vi.advanceTimersByTimeAsync(undoMs - 1);
  expect([d.sent.length, d.state(ask)]).toEqual([0, "waiting"]);
  expect(d.outbox.undo(ask)).toBe(true);
  await vi.advanceTimersByTimeAsync(undoMs * 2);
  expect([d.sent.length, d.verdicts(ask), d.outbox.list().length]).toEqual([0, 0, 0]);
  // Answered again and left alone, it is sent once, at five seconds.
  d.choose(ask);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect([d.sent.length, d.verdicts(ask), d.state(ask)]).toEqual([1, 1, "saved"]);
  // Too late to undo what is written.
  expect(d.outbox.undo(ask)).toBe(false);
  expect(d.words(ask)).toMatchObject({
    text: "You answered “What first?” with “Volume”. You can read it again in Docs.",
    open: { doc: d.request(ask).resolution?.decision, label: "Read it" },
  });
  // The window is told of every change, and the list is the same object until one.
  expect(d.outbox.list()).toBe(d.outbox.list());
  const [list, changes] = [d.outbox.list(), d.changes];
  d.outbox.drop(ask);
  expect(d.outbox.list()).not.toBe(list);
  expect(d.changes).toBe(changes + 1);
  // It stays known as saved here, so the page can move on to the next request.
  expect(d.outbox.savedHere(ask)).toBe(true);
});

test("a spot check waits five seconds, is undone and is answered as any check is (B63)", async () => {
  const d = new Desk();
  d.judged = { standard: { level: "delegated" }, pick: true };
  const checker: As = { client: "c/check", agent: "Checker" };
  const picked = (title: string) => {
    const id = d.issue(title);
    d.deliver(id);
    return { id, spot: d.act({ type: "close", id, note: "Tried it" }, checker) };
  };
  const [one, two, three] = ["Map the encoder", "Tune it", "Label it"].map(picked) as [
    ReturnType<typeof picked>,
    ReturnType<typeof picked>,
    ReturnType<typeof picked>,
  ];
  d.look();
  expect(d.pass(one.spot)).toBe("posted");
  await vi.advanceTimersByTimeAsync(undoMs - 1);
  expect(d.outbox.undo(one.spot)).toBe(true);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect([d.sent.length, d.verdicts(one.spot)]).toEqual([0, 0]);
  // The work was closed already, so a Pass doesn't say that it closed it.
  d.pass(one.spot);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect([d.verdicts(one.spot), d.state(one.spot)]).toEqual([1, "saved"]);
  expect(d.words(one.spot)).toEqual({
    text: "You said SY-1 looks good. It stays closed.",
    retry: false,
  });
  d.fail(two.spot);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.request(two.spot).resolution).toMatchObject({ outcome: "failed" });
  expect(d.words(two.spot)?.text).toBe(
    "You sent SY-2 back. It's back with Builder, along with bug SY-4.",
  );
  // Reopened by an agent while the answer waits, it is told as that, and nothing is lost.
  d.fail(three.spot);
  d.act(
    { type: "edit", id: three.id, fields: { kind: "Issue", title: "Label it", stage: "Doing" } },
    builder,
  );
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.state(three.spot)).toBe("refused");
  expect(d.words(three.spot)?.text).toMatch(/^Builder reopened SY-3 first, so your /);
});

test("a plan is answered in the owner's words, with no document, and undone as any answer is (B63)", async () => {
  const d = new Desk();
  const id = d.issue("Trim the oscillator");
  d.act({ type: "level", level: "hands-on" });
  const plan = d.plan(id);
  d.look();
  d.answer(plan, goAction(d.request(plan)));
  expect(d.words(plan)?.text).toBe("You approved the plan for SY-1. Saving in 5 seconds.");
  await vi.advanceTimersByTimeAsync(undoMs - 1);
  d.outbox.undo(plan);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect([d.sent.length, d.request(plan).resolution]).toEqual([0, undefined]);
  // A no takes what they wrote with it, and there is no document to open for either.
  d.answer(plan, noAction(d.request(plan), "Keep the 741"));
  expect(d.words(plan)?.text).toBe("You sent back the plan for SY-1. Saving in 5 seconds.");
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.request(plan).resolution).toMatchObject({ choice: 1, note: "Keep the 741" });
  expect(d.words(plan)).toEqual({
    text: "You sent back the plan for SY-1. Builder will get your note.",
    retry: false,
  });
  const second = d.plan(id, "Trim it by hand");
  d.look();
  d.answer(second, goAction(d.request(second)));
  // The reply is lost, and what is saved is known for this answer all the same.
  d.next = ["lost"];
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.words(second)).toEqual({
    text: "You approved the plan for SY-1. Builder can start on SY-1.",
    retry: false,
  });
  expect([d.verdicts(second), workspace(d.p).documents.size]).toEqual([1, 0]);
  expect(d.request(second).resolution).not.toHaveProperty("decision");
  expect(() => d.act({ type: "claim", id, worker }, builder)).not.toThrow();
});

test("an answer never counts for work that was changed after its plan, and says so (B63)", async () => {
  const d = new Desk();
  const id = d.issue("Trim the oscillator");
  d.act({ type: "level", level: "hands-on" });
  const reword = (title: string) =>
    d.act({ type: "edit", id, fields: { ...fieldsOf(d.item(id)), title } }, coordinator);
  for (const said of ["go", "no"] as const) {
    const plan = d.plan(id);
    d.look();
    const r = d.request(plan);
    d.answer(plan, said === "go" ? goAction(r) : noAction(r, "Keep the 741"));
    reword(`Trim it, ${said}`);
    const sent = d.sent.length;
    await vi.advanceTimersByTimeAsync(undoMs);
    expect(d.sent.length - sent).toBe(1);
    expect(d.request(plan).resolution?.outcome).toBe("ended");
    const text = `Coordinator changed SY-1 after this plan was sent, so your answer wasn't saved.${said === "no" ? " Hub kept your note." : ""}`;
    expect(d.words(plan)).toMatchObject({ text, retry: false });
    expect(() => d.act({ type: "claim", id, worker }, builder)).toThrow();
    // Once there is a new plan it leads there, and the answer to that is the last word.
    const next = d.plan(id, "Trim it by hand");
    d.look();
    expect(d.words(plan)?.open).toEqual({ request: next, label: "Open the new plan" });
    d.answer(next, noAction(d.request(next), "Not by hand"));
    await vi.advanceTimersByTimeAsync(undoMs);
    expect([d.state(plan), d.state(next)]).toEqual([undefined, "saved"]);
  }
  // Started by the owner meanwhile, in another window.
  const plan = d.plan(id);
  d.look();
  d.answer(plan, goAction(d.request(plan)));
  d.act({ type: "edit", id, fields: { ...fieldsOf(d.item(id)), stage: "Doing" } });
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.words(plan)?.text).toBe("You started SY-1, so your answer wasn't saved.");
});

test("another window's answer to a plan is taken for this one's only when it says the same (B63)", async () => {
  const d = new Desk();
  d.act({ type: "level", level: "hands-on" });
  const cases: [(r: Request) => AnswerInput, (r: Request) => AnswerInput, string | undefined][] = [
    [goAction, (r) => noAction(r, "Keep the 741"), ""],
    [(r) => noAction(r, "Keep the 741"), (r) => noAction(r, "Keep it"), " Hub kept your note."],
    [(r) => noAction(r, "Keep the 741"), goAction, " Hub kept your note."],
    [goAction, dismissAction, ""],
    // It says all they said, so it is saved whichever window did it.
    [goAction, goAction, undefined],
    [(r) => noAction(r, "Keep\n741"), (r) => noAction(r, "Keep\n741"), undefined],
  ];
  for (const [mine, theirs, kept] of cases) {
    const plan = d.plan(d.issue("Trim the oscillator"));
    d.look();
    const r = d.request(plan);
    d.answer(plan, mine(r));
    d.act(theirs(r));
    await vi.advanceTimersByTimeAsync(undoMs);
    expect([d.state(plan), d.verdicts(plan)]).toEqual([
      kept === undefined ? "saved" : "refused",
      1,
    ]);
    if (kept !== undefined)
      expect(d.words(plan)?.text).toBe(
        `You'd already answered this plan, so your answer wasn't saved.${kept}`,
      );
    if (kept === undefined || d.request(plan).resolution?.choice !== 1) continue;
    // A note of theirs isn't in the next plan, so the line leads to where it is.
    const next = d.plan(r.on, "Trim it by hand");
    d.look();
    expect(d.words(plan)?.open).toEqual(
      kept ? { request: plan, label: "Open" } : { request: next, label: "Open the new plan" },
    );
  }
});

test("an answer that another window had saved first goes by the write that saved it (B166)", async () => {
  const d = new Desk();
  const check = d.deliver(d.issue("Label the row"));
  d.look();
  d.pass(check);
  const theirs = d.act(passAction(d.request(check), [], []));
  await vi.advanceTimersByTimeAsync(undoMs);
  const saved = d.outbox.of(check);
  expect(saved).toMatchObject({ state: "saved", as: theirs });
  // So this window has the same Undo, and knows when that was taken back.
  const event = eventOf(d.seen, saved?.as);
  expect(event).toBe(d.p.revision);
  d.act({ type: "undo", event: event ?? 0 });
  d.look();
  expect(takenBack(d.seen, event ?? 0)).toBe(true);
  // One of its own goes by its own ID.
  d.pass(check);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.outbox.of(check)?.state).toBe("saved");
  expect(d.outbox.of(check)).not.toHaveProperty("as");
});

test("a second answer sends the first at once, in order (B60)", async () => {
  const d = new Desk();
  const item = d.issue("Map the encoder");
  const [first, second, third] = ["One?", "Two?", "Three?"].map((q) => d.ask(item, q)) as [
    string,
    string,
    string,
  ];
  d.look();
  d.choose(first);
  await vi.advanceTimersByTimeAsync(1000);
  d.choose(second, 0);
  // The first goes out now; the second waits for its own five seconds.
  expect([d.state(first), d.state(second)]).toEqual(["sending", "waiting"]);
  await settle();
  expect([d.verdicts(first), d.verdicts(second)]).toEqual([1, 0]);
  await vi.advanceTimersByTimeAsync(undoMs - 1);
  expect(d.verdicts(second)).toBe(0);
  // A third in the same moment as the second's: one send at a time, each on the last one's result.
  d.choose(third);
  void d.outbox.flush();
  await settle();
  expect([first, second, third].map((r) => d.verdicts(r))).toEqual([1, 1, 1]);
  expect(d.sent).toHaveLength(3);
  expect(d.sent.every((s, i) => !i || s.revision > (d.sent[i - 1]?.revision ?? 0))).toBe(true);
});

test("Undo that comes while an answer is saved stops it, or is kept for what is saved (B166)", async () => {
  const d = new Desk();
  const item = d.issue("Map the encoder");
  const [first, second, third] = ["One?", "Two?", "Three?"].map((q) => d.ask(item, q)) as [
    string,
    string,
    string,
  ];
  d.look();
  // It is on its way and hasn't been written: nothing is.
  d.choose(first);
  void d.outbox.flush();
  expect(d.state(first)).toBe("sending");
  expect(d.outbox.undo(first)).toBe(false);
  expect(d.words(first)?.text).toBe("Undoing…");
  await settle();
  expect([d.outbox.list().length, d.sent.length, d.verdicts(first)]).toEqual([0, 0, 0]);
  // It was sent, and its answer comes later. Until then nobody can say what there is to take back.
  let answer: (result: WorkResult) => void = () => {};
  const send = d.send.bind(d);
  d.send = async (p, action, id) => {
    const result = await send(p, action, id);
    await new Promise<void>((go) => {
      answer = () => go();
    });
    return result;
  };
  d.choose(second);
  void d.outbox.flush();
  await settle();
  d.outbox.undo(second);
  expect(d.outbox.of(second)).toMatchObject({ state: "sending", undoing: true });
  answer({ ok: false, reason: "invalid" });
  await settle();
  expect(d.outbox.of(second)).toMatchObject({ state: "saved", undoing: true });
  // One that was refused needs no taking back, and says nothing more.
  d.send = async () => ({ ok: false, reason: "invalid" });
  d.choose(third);
  void d.outbox.flush();
  await Promise.resolve();
  d.outbox.undo(third);
  await settle();
  expect(d.outbox.of(third)).toBeUndefined();
});

test("an answer the owner went on from is saved at once, and is named only when it isn't saved (B166)", async () => {
  const d = new Desk();
  const [first, second] = [
    d.ask(d.issue("Map it"), "What first?"),
    d.ask(d.issue("Wire it"), "Red?"),
  ];
  d.look();
  // Closing its line is going on: it isn't waited for, and nothing more is said of it.
  d.choose(first);
  d.outbox.pass();
  expect([d.state(first), d.outbox.of(first)?.quiet]).toEqual(["sending", true]);
  await settle();
  expect([d.verdicts(first), d.outbox.list()]).toEqual([1, []]);
  expect(d.outbox.savedHere(first)).toBe(true);
  // Nothing is left to go on from, so no window is told of a change.
  const { changes } = d;
  d.outbox.pass();
  expect(d.changes).toBe(changes);
  // One that couldn't be saved is news, whatever came after it, and stays until it is settled.
  d.next = [{ ok: false, reason: "storage" }];
  d.choose(second);
  d.outbox.pass();
  await settle();
  expect(d.state(second)).toBe("refused");
  expect(d.outbox.of(second)?.quiet).toBeUndefined();
  d.outbox.pass();
  expect(d.words(second)).toMatchObject({ retry: true });
  expect(d.unwritten).toEqual([]);
  // The window hears of what went back before it was written, to say where that is now.
  d.outbox.drop(second);
  d.choose(second);
  d.outbox.undo(second);
  expect(d.unwritten).toEqual([second]);
});

test("a request that is open again after Undo can be answered here again (B166)", async () => {
  const d = new Desk();
  const [knob, panel] = ["Map the encoder", "Draw the panel"].map((title) => d.issue(title)) as [
    string,
    string,
  ];
  const [first, second] = [d.ask(knob, "One?"), d.ask(panel, "Two?")];
  d.look();
  d.choose(first);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect([d.outbox.savedHere(first), d.state(first)]).toEqual([true, "saved"]);
  const event = d.p.revision;
  // The list keeps the last saved one alone, which is what the bar shows.
  d.choose(second);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.outbox.list().map((e) => e.request)).toEqual([second]);
  // Taken back in another window, which this one hears of a moment later.
  d.act({ type: "undo", event });
  expect(d.outbox.savedHere(first)).toBe(true);
  d.look();
  expect(d.outbox.savedHere(first)).toBe(false);
  expect(d.choose(first, 0)).toBe("posted");
  await vi.advanceTimersByTimeAsync(undoMs);
  expect([d.outbox.savedHere(first), d.request(first).resolution?.choice]).toEqual([true, 0]);
});

test("answering the same request again while it waits or is sent does nothing (B60)", async () => {
  const d = new Desk();
  const ask = d.ask(d.issue("Map the encoder"), "What first?");
  d.look();
  d.choose(ask, 1);
  expect(d.choose(ask, 0)).toBe("busy");
  d.next = ["hang"];
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.state(ask)).toBe("sending");
  expect(d.choose(ask, 0)).toBe("busy");
  expect(d.sent).toHaveLength(1);
  expect(d.sent[0]?.action).toMatchObject({ choice: 1 });
  expect(d.words(ask)?.text).toBe("You answered “What first?” with “Volume”. Saving your answer…");
});

test("a stale answer goes again at the new revision with the same request ID (B60)", async () => {
  const d = new Desk();
  const item = d.issue("Map the encoder");
  const ask = d.ask(item, "What first?");
  d.look();
  d.choose(ask);
  // An agent writes to the project while the answer waits.
  d.act({ type: "comment", id: item, note: "Still here" }, builder);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.sent).toHaveLength(2);
  expect(new Set(d.sent.map((s) => s.id)).size).toBe(1);
  expect(d.sent.map((s) => s.revision)).toEqual([d.p.revision - 3, d.p.revision - 2]);
  expect([d.verdicts(ask), d.state(ask)]).toEqual([1, "saved"]);

  // A project that never stops changing is given up on after three tries, and the answer kept.
  const other = d.ask(item, "And then?");
  d.look();
  const conflict: WorkResult = { ok: false, reason: "conflict" };
  d.next = [conflict, conflict, conflict];
  d.choose(other);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.sent).toHaveLength(5);
  expect(d.words(other)).toEqual({
    text: "Your answer wasn't saved because SY-1 keeps changing. It's still here, so try again.",
    open: { request: other, label: "Open" },
    retry: true,
  });
  // Trying again is the same write, sent without another wait.
  d.outbox.retry(other);
  await settle();
  expect(d.sent.at(-1)?.id).toBe(d.sent.at(-2)?.id);
  expect([d.verdicts(other), d.state(other)]).toEqual([1, "saved"]);
});

test("a lost reply is recognised as saved, not sent twice (B60)", async () => {
  const d = new Desk();
  const item = d.issue("Map the encoder");
  const answers: [string, (request: string) => unknown][] = [
    [d.ask(item, "What first?"), (r) => d.choose(r)],
    [d.ask(item, "And then?"), (r) => d.answer(r, dismissAction(d.request(r)))],
    [d.deliver(d.issue("Label the row")), (r) => d.pass(r)],
    [d.deliver(d.issue("Wire the jack")), (r) => d.fail(r)],
  ];
  for (const [request, give] of answers) {
    d.look();
    d.next = ["lost"];
    const before = d.sent.length;
    give(request);
    await vi.advanceTimersByTimeAsync(undoMs);
    expect([d.sent.length - before, d.verdicts(request), d.state(request)]).toEqual([
      1,
      1,
      "saved",
    ]);
  }

  // With the catalog out of reach too, Hub can't tell, says so, and keeps the answer.
  const last = d.ask(item, "Last one?");
  d.look();
  d.next = ["lost"];
  d.offline = true;
  d.choose(last);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.state(last)).toBe("refused");
  expect(d.words(last)).toMatchObject({
    text: "Hub couldn't confirm that your answer was saved. It's still here, so try again.",
    retry: true,
  });
  // It had landed. Trying again is the same write, so the catalog still holds it once.
  d.offline = false;
  d.outbox.retry(last);
  await settle();
  expect([d.verdicts(last), d.state(last)]).toEqual([1, "saved"]);
  expect(d.sent.at(-1)?.id).toBe(d.sent.at(-2)?.id);
});

test("the owner's answer to what waits for a coordinator is known as theirs too (B63)", async () => {
  const d = new Desk();
  d.judged = { ...noDefault, coordinator: true };
  d.act({ type: "level", level: "delegated" });
  const back = (r: string, note: string) =>
    d.answer(r, { type: "return", id: d.request(r).on, request: r, note });
  const answers: ((request: string) => unknown)[] = [(r) => d.pass(r), (r) => back(r, "It hums")];
  for (const give of answers) {
    const request = d.deliver(d.issue("Label the row"));
    expect(d.request(request).for).toEqual({ kind: "Coordinator" });
    d.look();
    d.next = ["lost"];
    give(request);
    await vi.advanceTimersByTimeAsync(undoMs);
    expect([d.verdicts(request), d.state(request)]).toEqual([1, "saved"]);
  }
  // Settled some other way first, it isn't: a coordinator closed one, the owner's other window
  // sent one back with other words, and in a third they took the check over.
  const first: ((id: string, request: string) => void)[] = [
    (id, request) => d.act({ type: "close", id, request, note: "Tried it" }, coordinator),
    (id, request) => d.act({ type: "return", id, request, note: "Too quiet" }),
    (id, request) => d.act({ type: "answer", id, request, outcome: "approved" }),
  ];
  for (const other of first)
    for (const give of answers) {
      const id = d.issue("Wire the jack");
      const request = d.deliver(id);
      d.look();
      give(request);
      other(id, request);
      await vi.advanceTimersByTimeAsync(undoMs);
      expect(d.state(request)).toBe("refused");
    }
});

test("an answer that never arrived is not sent again on its own (B60)", async () => {
  const d = new Desk();
  const ask = d.ask(d.issue("Map the encoder"), "What first?");
  for (const how of ["dropped", { ok: false, reason: "storage" }] as const) {
    d.look();
    d.next = [how];
    const before = d.sent.length;
    d.choose(ask);
    await vi.advanceTimersByTimeAsync(undoMs * 3);
    expect([d.sent.length - before, d.verdicts(ask), d.state(ask)]).toEqual([1, 0, "refused"]);
    expect(d.words(ask)?.text).toBe(
      "Hub couldn't confirm that your answer was saved. It's still here, so try again.",
    );
  }
  // On a full disk it is known that nothing was saved (B91).
  d.look();
  d.next = [{ ok: false, reason: "storage", ...storageWhy(new DiskFull()) }];
  d.choose(ask);
  await vi.advanceTimersByTimeAsync(undoMs * 3);
  expect(d.words(ask)?.text).toBe(
    "The disk is full, so nothing was saved. Try again once there's more space. Your answer is still here.",
  );
  d.outbox.retry(ask);
  await settle();
  expect([d.verdicts(ask), d.state(ask)]).toEqual([1, "saved"]);
});

test("a superseded, closed or returned check is not answered, and says why (B60)", async () => {
  const d = new Desk();
  const ends: [string, (id: string, request: string) => unknown, string][] = [
    [
      "Sent again",
      (id) => d.deliver(id, "Ready, really"),
      "Builder finished SY-1 again, so your answer wasn't saved. Hub kept your note.",
    ],
    [
      "Closed by an agent",
      (id) => d.act({ type: "close", id, note: "Read the change" }, coordinator),
      "Closed by Coordinator, not reviewed by you, so your answer wasn't saved.",
    ],
    [
      "Sent back",
      (id) => d.act({ type: "return", id, note: "Not this one" }, coordinator),
      "Coordinator sent SY-3 back first, so your answer wasn't saved.",
    ],
    [
      "Taken back",
      (id) => d.act({ type: "claim", id, worker }, builder),
      "Builder took SY-4 back first, so your answer wasn't saved.",
    ],
    [
      "Accepted elsewhere",
      (id) => d.act({ type: "close", id }),
      "You closed SY-5 first, so your answer wasn't saved.",
    ],
    [
      "Failed elsewhere",
      (id, request) => d.act({ type: "return", id, request, note: "Again" }),
      "SY-6 was already reviewed, so your answer wasn't saved.",
    ],
  ];
  for (const [title, end, text] of ends) {
    const id = d.issue(title);
    const request = d.deliver(id);
    d.look();
    // Only an answer with a note says it is kept.
    if (title === "Sent again") d.fail(request);
    else d.pass(request);
    end(id, request);
    const sent = d.sent.length;
    await vi.advanceTimersByTimeAsync(undoMs);
    // The first send is refused as stale; the reload shows the check has ended, and that is all.
    expect(d.sent.length - sent, title).toBe(1);
    expect(d.state(request), title).toBe("refused");
    expect(d.words(request)?.text, title).toBe(text);
    expect(d.words(request)?.retry, title).toBe(false);
    const passed = d.request(request).resolution?.outcome === "passed";
    expect(passed, title).toBe(false);
  }
  const again = d.outbox.list()[0];
  const open = openOn(d.p, again?.on ?? "")[0]?.id;
  expect(again && answerWords(again, d.p).open).toEqual({
    request: open,
    label: "Open the new review",
  });
  // What the window already knows is not sent at all.
  const id = d.issue("Known to be closed");
  const request = d.deliver(id);
  d.look();
  d.pass(request);
  d.act({ type: "close", id, note: "Read the change" }, coordinator);
  d.look();
  const sent = d.sent.length;
  await vi.advanceTimersByTimeAsync(undoMs);
  expect([d.sent.length - sent, d.state(request)]).toEqual([0, "refused"]);
  // Trying again can't revive it.
  d.outbox.retry(request);
  await settle();
  expect([d.sent.length - sent, d.state(request)]).toEqual([0, "refused"]);
});

test("a request that left the list while the owner was on it says what became of it (B60)", () => {
  const d = new Desk();
  const id = d.issue("Label the row");
  const review = () => {
    d.act({ type: "claim", id, worker }, builder);
    return d.act({ type: "review", id, note: "Ready" }, builder);
  };
  const said = (request: string) => wentWords(d.p, d.request(request));
  // Still open, but off the list while the work is held: by a hold, or by a question.
  const first = review();
  d.act({ type: "hold", id, reason: "After the show" });
  expect(said(first).text).toBe(
    "SY-1 is on hold. This review will come back once you take it off hold.",
  );
  d.act({ type: "unhold", id });
  const ask = d.act(
    {
      type: "ask",
      id,
      kind: "decide",
      blocks: true,
      decide: { question: "Which font?", options: [], fallback: "The old one" },
    },
    builder,
  );
  expect(said(first).text).toBe(
    "You need to answer a question about SY-1 first. This review will come back after that.",
  );
  d.act({ type: "answer", id, request: ask, outcome: "dismissed" });
  expect(said(ask)).toEqual({ text: "This question is no longer open." });
  // Ended by an agent: taken back, then sent again, which leaves a new check to answer.
  d.act({ type: "progress", id, note: "One more fix" }, builder);
  expect(said(first)).toEqual({ text: "Builder took SY-1 back." });
  const second = d.act({ type: "review", id, note: "Ready again", release: true }, builder);
  expect(said(first)).toEqual({
    text: "Builder finished SY-1 again.",
    next: second,
  });
  d.act({ type: "return", id, note: "Not yet" }, coordinator);
  expect(said(second)).toEqual({ text: "Coordinator sent SY-1 back." });
  const third = review();
  d.act({ type: "release", id }, builder);
  d.act({ type: "return", id, request: third, note: "Too small" });
  expect(said(third)).toEqual({ text: "SY-1 was already reviewed." });
  const fourth = d.deliver(id);
  d.act({ type: "close", id, note: "Read the change" }, coordinator);
  // An agent's close is never told as a check, by either of the two ways to close it (B60).
  expect(said(fourth)).toEqual({ text: "Closed by Coordinator, not reviewed by you." });
  d.act({ type: "edit", id, fields: { kind: "Issue", title: "Label the row", worker } });
  const fifth = d.deliver(id);
  d.act({ type: "close", id, request: fifth, note: "Read the change" }, coordinator);
  expect(said(fifth)).toEqual({ text: "Closed by Coordinator, not reviewed by you." });
  // The owner's own close is one.
  d.act({ type: "edit", id, fields: { kind: "Issue", title: "Label the row", worker } });
  const sixth = d.deliver(id);
  d.act({ type: "close", id });
  expect(said(sixth)).toEqual({ text: "You closed SY-1." });
});

test("an agent's review that ended says how, also when a check of yours follows (B60)", () => {
  const d = new Desk();
  const reviewer = { kind: "Agent", name: "Coordinator" };
  const id = d.issue("Label the row", { reviewer });
  const said = (request: string) => wentWords(d.p, d.request(request));
  const first = d.deliver(id);
  d.act({ type: "return", id, request: first, note: "Too small" }, coordinator);
  expect(said(first)).toEqual({ text: "Coordinator sent SY-1 back." });
  const second = d.deliver(id);
  const check = d.act({ type: "answer", id, request: second, outcome: "approved" }, coordinator);
  expect(said(second)).toEqual({ text: "Coordinator approved SY-1.", next: check });
  expect(said(first)).toEqual({ text: "Coordinator sent SY-1 back.", next: check });
  // Closed by the reviewer's own approval, it was never checked by the owner.
  const small = d.issue("Wire the jack", { reviewer });
  const own = d.deliver(small);
  d.act({ type: "close", id: small, request: own, note: "Read the change" }, coordinator);
  expect(d.request(own).resolution?.outcome).toBe("approved");
  expect(said(own)).toEqual({ text: "Closed by Coordinator, not reviewed by you." });
});

test("a note for a check that ended is carried into the new one (B60)", () => {
  const d = new Desk();
  const id = d.issue("Label the row");
  const first = d.deliver(id);
  const second = d.deliver(id, "Ready, really");
  const other = d.deliver(d.issue("Wire the jack"));
  const drafts = new Set([first]);
  expect(carriedFrom(d.p, d.request(second), (r) => drafts.has(r))).toBe(first);
  expect(carriedFrom(d.p, d.request(other), (r) => drafts.has(r))).toBeUndefined();
  // Not from a check the owner did answer, whose note is spent, nor to a question.
  d.act({ type: "return", id, request: second, note: "Wrong label" });
  const third = d.deliver(id);
  drafts.add(second);
  expect(carriedFrom(d.p, d.request(third), (r) => drafts.has(r))).toBe(first);
  const ask = d.ask(id, "Which label?");
  expect(carriedFrom(d.p, d.request(ask), (r) => drafts.has(r))).toBeUndefined();
});

test("what the owner typed goes along when an agent's check passes the work on to them (B181)", () => {
  const d = new Desk();
  const id = d.issue("Label the row", { reviewer: { kind: "Agent", name: "Coordinator" } });
  const agents = d.deliver(id);
  const drafts = new Set([agents]);
  const left = () => leftBehind(d.p, id, (r) => drafts.has(r)).map((r) => r.id);
  expect(left()).toEqual([]);
  const theirs = d.act({ type: "answer", id, request: agents, outcome: "approved" }, coordinator);
  expect(goesAlong(d.request(agents))).toBe(true);
  expect(carriedFrom(d.p, d.request(theirs), (r) => drafts.has(r))).toBe(agents);
  // Until something new takes it, it is on the page of the issue to be read.
  expect(left()).toEqual([agents]);
  // Sent back by the owner, they have answered this work, and it is of no use any more.
  d.act({ type: "return", id, request: theirs, note: "Wrong label" });
  expect(left()).toEqual([]);
  // What an agent sends back leads to no check, so the text stays to be read.
  const again = d.deliver(id);
  drafts.add(again);
  d.act({ type: "return", id, request: again, note: "Too small" }, coordinator);
  expect(goesAlong(d.request(again))).toBe(false);
  expect(left()).toEqual([again]);
  // Neither does the answer to a question they were asked besides.
  const asked = d.ask(id, "Oak or beech?");
  d.act({ type: "answer", id, request: asked, outcome: "dismissed" });
  expect(left()).toEqual([again]);
  // What they had typed for that question is there as well.
  drafts.add(asked);
  expect(left()).toEqual([asked, again]);
});

test("what stopped work that no request is about names who did it and the check since (B181)", () => {
  const d = new Desk();
  const id = d.issue("Label the row");
  const item = () => workspace(d.p).items.get(id) as Item;
  const stage = (to: string) =>
    d.act({ type: "edit", id, fields: { ...fieldsOf(item()), stage: to } } as never);
  stage("Review");
  const read = d.p.revision;
  stage("Done");
  const text = "This is no longer waiting for you.";
  expect(stoppedWork(d.p, item(), read)).toEqual({ text, by: undefined });
  stage("Doing");
  const check = d.deliver(id);
  expect(stoppedWork(d.p, item(), read)).toEqual({
    text: "Builder finished this again.",
    by: "Builder",
    next: `${d.p.id}:${check}`,
  });
});

test("forbidden, limited and held keep the answer for another try (B60)", async () => {
  const d = new Desk();
  const ask = d.ask(d.issue("Map the encoder"), "What first?");
  d.look();
  const refusals: [WorkResult, string][] = [
    [
      { ok: false, reason: "forbidden", why: "Only the owner answers." },
      "Hub couldn't save this answer. Only the owner answers.",
    ],
    [
      { ok: false, reason: "limited" },
      "Too much is already waiting for you in this project, so your answer wasn't saved. Answer some of the rest first.",
    ],
    [{ ok: false, reason: "invalid" }, "Hub couldn't save this answer."],
  ];
  for (const [refusal, text] of refusals) {
    d.next = [refusal];
    const before = d.sent.length;
    d.choose(ask);
    await vi.advanceTimersByTimeAsync(undoMs * 3);
    expect([d.sent.length - before, d.verdicts(ask)]).toEqual([1, 0]);
    expect(d.words(ask)).toEqual({
      text,
      open: { request: ask, label: "Open" },
      retry: true,
    });
  }
  // Answering another request leaves the refused one in place.
  const next = d.ask(d.issue("Label the row"), "Which font?");
  d.look();
  d.choose(next);
  expect(d.outbox.list().map((e) => [e.request, e.state])).toEqual([
    [ask, "refused"],
    [next, "waiting"],
  ]);
  d.outbox.retry(ask);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect([d.verdicts(ask), d.verdicts(next)]).toEqual([1, 1]);

  // Work on hold can't be approved. Once the hold is lifted, the same answer can.
  const id = d.issue("Wire the jack");
  const check = d.deliver(id);
  d.look();
  d.pass(check);
  d.act({ type: "hold", id, reason: "After the show" }, coordinator);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.state(check)).toBe("refused");
  expect(d.words(check)).toEqual({
    text: "SY-3 is on hold, so your answer wasn't saved. Take it off hold first.",
    open: { item: id, label: "Open" },
    retry: true,
  });
  d.act({ type: "unhold", id });
  d.look();
  expect(d.words(check)).toEqual({
    text: "This is off hold now and your answer is still here, so send it again.",
    open: { request: check, label: "Open" },
    retry: true,
  });
  d.outbox.retry(check);
  await settle();
  expect([d.verdicts(check), d.state(check)]).toEqual([1, "saved"]);
  expect(d.words(check)?.text).toBe("You approved SY-3. It's closed now.");

  // Work a question holds says so, and leads to the question.
  const other = d.issue("Paint the case");
  d.act({ type: "claim", id: other, worker }, builder);
  const paint = d.act({ type: "review", id: other, note: "Ready" }, builder);
  d.look();
  d.pass(paint);
  const colour = d.act(
    {
      type: "ask",
      id: other,
      kind: "decide",
      blocks: true,
      decide: { question: "Which colour?", fallback: "Red" },
    },
    builder,
  );
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.words(paint)).toEqual({
    text: "You need to answer a question about SY-4 first, so this answer wasn't saved.",
    open: { request: colour, label: "Open the question" },
    retry: true,
  });
});

test("a refused answer names itself, and is not sent again once the owner changed it (B60)", async () => {
  const d = new Desk();
  const item = d.issue("Map the encoder");
  const first = d.ask(item, "What first?");
  const second = d.ask(item, "How many detents?", []);
  d.look();
  const lost: WorkResult = { ok: false, reason: "limited" };
  const about = (request: string) => {
    const e = d.outbox.of(request);
    return e && answerAbout(e, d.seen);
  };
  d.next = [lost, lost, lost];
  d.choose(first);
  d.answer(second, answerAction(d.request(second), { why: `24, ${"or so ".repeat(30)}` }, uuid()));
  await d.outbox.flush();
  // Two lines with the same reason still say which answer each holds.
  expect(about(first)).toEqual({ key: "SY-1", said: "“Volume” to “What first?”" });
  expect(about(second)?.said).toMatch(/^“24, or so .*…” to “How many detents\?”$/);
  expect(about(second)?.said.length).toBeLessThan(120);
  expect([d.words(first)?.retry, d.words(second)?.retry]).toEqual([true, true]);

  // Once the owner chose something else, the old answer can no longer be sent.
  const [sent, changes] = [d.sent.length, d.changes];
  d.outbox.edited(first);
  d.outbox.edited(first);
  expect(d.changes).toBe(changes + 1);
  expect(d.words(first)).toEqual({
    text: "Too much is already waiting for you in this project, so your answer wasn't saved. Answer some of the rest first. You've since changed your answer, so send it again.",
    open: { request: first, label: "Open" },
    retry: false,
  });
  d.outbox.retry(first);
  await settle();
  expect([d.sent.length - sent, d.state(first), d.words(second)?.retry]).toEqual([
    0,
    "refused",
    true,
  ]);
  // The new answer takes its place, with a Try again of its own.
  d.choose(first, 0);
  expect(d.outbox.list().map((e) => e.request)).toEqual([second, first]);
  await d.outbox.flush();
  expect([about(first)?.said, d.words(first)?.retry]).toEqual([
    "“Timeline” to “What first?”",
    true,
  ]);
  d.outbox.retry(first);
  await settle();
  expect(d.request(first).resolution).toMatchObject({ outcome: "answered", choice: 0 });
  // Changing an answer that waits, or that is saved, is nothing to the outbox.
  d.outbox.edited(first);
  expect(d.state(first)).toBe("saved");

  // The other answers name themselves too, and a Pass says what it adds.
  const check = d.deliver(item);
  const other = d.ask(item, "Which “knob”?");
  d.look();
  const said = (action: AnswerInput) => {
    d.answer(action.type === "answer" ? other : check, action);
    const e = d.outbox.list().at(-1);
    if (e) d.outbox.undo(e.request);
    return e && answerAbout(e, d.seen).said;
  };
  const up = { id: uuid(), title: "Bigger font" };
  // The agent's own quotation marks can't end the quote.
  expect(said(dismissAction(d.request(other)))).toBe('Dismiss “Which "knob"?”');
  expect(said(passAction(d.request(check), [], []))).toBe("Approve");
  expect(said(passAction(d.request(check), [up], []))).toBe("Approve with 1 follow-up");
  expect(said(failAction(d.request(check), "Upside down", { ...up, id: uuid() }))).toBe(
    "Send back",
  );
});

test("a bug closed while a Pass waits is left out, and the saved line says so (B60)", async () => {
  const d = new Desk();
  const id = d.issue("Label the row");
  const bugs = ["Upside down", "Too small", "Too dark"].map((title) => {
    d.look();
    d.act(failAction(d.request(d.deliver(id)), title, { id: uuid(), title }));
    return [...workspace(d.p).items.values()].at(-1)?.id as string;
  }) as [string, string, string];
  const close = (bug: string) => {
    d.act({ type: "claim", id: bug, worker }, builder);
    d.act({ type: "review", id: bug, note: "Fixed", release: true }, builder);
  };
  const pass = (request: string, closes: string[]) => {
    d.look();
    return d.answer(request, passAction(d.request(request), [], closes));
  };
  const check = d.deliver(id);
  pass(check, bugs);
  // While it waits an agent fixes one, whose own review closes it.
  close(bugs[0]);
  expect(workspace(d.p).items.get(bugs[0])?.stage).toBe("Done");
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.words(check)).toEqual({
    text: "You approved SY-1. It's closed now. 2 bugs closed. 1 was already closed.",
    retry: false,
  });
  expect(d.request(check).resolution?.closes).toEqual(bugs.slice(1));
  // One write, sent again under one ID.
  expect(new Set(d.sent.map((s) => s.id)).size).toBe(1);

  // Every bug closed meanwhile leaves a plain Pass.
  d.act({
    type: "edit",
    id,
    fields: { kind: "Issue", title: "Label the row", stage: "Doing", worker },
  });
  const bug = { id: uuid(), title: "Too bright" };
  d.act(failAction(d.request(d.deliver(id)), "Too bright", bug));
  const again = d.deliver(id);
  pass(again, [bug.id]);
  close(bug.id);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.words(again)?.text).toBe(
    "You approved SY-1. It's closed now. 1 bug was already closed.",
  );

  // A bug put on hold, or moved elsewhere, needs a new answer: sending this one again can't work.
  d.act({
    type: "edit",
    id,
    fields: { kind: "Issue", title: "Label the row", stage: "Doing", worker },
  });
  const [held, moved] = [uuid(), uuid()];
  d.act(failAction(d.request(d.deliver(id)), "Loose", { id: held, title: "Loose" }));
  d.act(failAction(d.request(d.deliver(id)), "Bent", { id: moved, title: "Bent" }));
  const third = d.deliver(id);
  pass(third, [held, moved]);
  d.act({ type: "hold", id: held, reason: "Later" });
  await vi.advanceTimersByTimeAsync(undoMs);
  const open = { request: third, label: "Open" };
  expect(d.words(third)).toEqual({
    text: "Your answer would also close a bug that's on hold, so it wasn't saved. Open the review and answer again.",
    open,
    retry: false,
  });
  pass(third, [moved]);
  const other = d.issue("Wire the jack");
  d.act({ type: "edit", id: moved, fields: { kind: "Subtask", title: "Bent", parent: other } });
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.words(third)).toEqual({
    text: "Hub couldn't save this answer. Open the review and answer again.",
    open,
    retry: false,
  });
  expect(d.verdicts(third)).toBe(0);
});

test("flush sends what is waiting (B60)", async () => {
  const d = new Desk();
  const item = d.issue("Map the encoder");
  const [first, second] = [d.ask(item, "One?"), d.ask(item, "Two?")];
  d.look();
  d.choose(first);
  d.choose(second);
  expect(d.outbox.busy).toBe(true);
  // A browser tab that closes has only this moment: no timer passes before both are written.
  const flushed = d.outbox.flush();
  await expect(flushed).resolves.toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  expect([d.verdicts(first), d.verdicts(second), d.outbox.busy]).toEqual([1, 1, false]);
  await expect(d.outbox.flush()).resolves.toBe(true);
  expect(d.sent).toHaveLength(2);
});

test("closing or reloading waits for the answer, then goes on (B60)", async () => {
  const d = new Desk();
  const item = d.issue("Map the encoder");
  const [first, second] = [d.ask(item, "One?"), d.ask(item, "Two?")];
  d.look();
  // With nothing waiting, the window goes at once.
  expect(d.outbox.leaving("close")).toBe(false);
  for (const [request, how] of [
    [first, "close"],
    [second, "reload"],
  ] as const) {
    d.choose(request);
    expect(d.outbox.leaving(how)).toBe(true);
    // Held until the catalog has it, then closed or reloaded as asked, once.
    expect(d.left).not.toContain(how);
    await settle();
    expect([d.verdicts(request), d.left.filter((l) => l === how).length]).toEqual([1, 1]);
    // The close Hub then asks for itself is not held again.
    expect(d.outbox.leaving(how)).toBe(false);
  }
  // A reply lost on the way out is looked up, so the window goes only once the answer is there.
  const third = d.ask(item, "Three?");
  d.look();
  d.next = ["lost"];
  d.choose(third);
  expect(d.outbox.leaving("close")).toBe(true);
  await settle();
  expect([d.verdicts(third), d.left]).toEqual([1, ["close", "reload", "close"]]);
});

test("closing while a reload still saves closes the window (B60)", async () => {
  const d = new Desk();
  const ask = d.ask(d.issue("Map the encoder"), "What first?");
  d.look();
  d.choose(ask);
  expect(d.outbox.leaving("reload")).toBe(true);
  expect(d.outbox.leaving("close")).toBe(false);
  await settle();
  // The last thing asked for is what happens, once the catalog has the answer.
  expect([d.left, d.verdicts(ask)]).toEqual([["close"], 1]);
});

test("another window's answer is never taken for this one's (B60)", async () => {
  const d = new Desk();
  const ask = d.ask(d.issue("Map the encoder"), "What first?");
  const check = d.deliver(d.issue("Label the row"));
  d.look();
  // The same choice and the same verdict, each with a document or a bug of its own.
  d.choose(ask, 1);
  d.act(answerAction(d.request(ask), { choice: 1 }, uuid()));
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.state(ask)).toBe("refused");
  expect(d.words(ask)?.text).toBe("This question is no longer open, so your answer wasn't saved.");
  d.look();
  d.fail(check, "Upside down");
  d.act(failAction(d.request(check), "Upside down", { id: uuid(), title: "Upside down" }));
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.state(check)).toBe("refused");
  expect([d.verdicts(ask), d.verdicts(check)]).toEqual([1, 1]);
  expect(d.outbox.savedHere(ask)).toBe(false);
});

test("a refusal while the window closes keeps it open and says why (B60)", async () => {
  const d = new Desk();
  const ask = d.ask(d.issue("Map the encoder"), "What first?");
  d.look();
  d.choose(ask);
  d.next = [{ ok: false, reason: "limited" }];
  expect(d.outbox.leaving("close")).toBe(true);
  await settle();
  expect([d.left, d.state(ask), d.verdicts(ask)]).toEqual([[], "refused", 0]);
  // Main hears that it stays, so that the next close asks again about what is typed (B91).
  expect(d.stayed).toEqual(["close"]);
  expect(d.words(ask)?.text).toContain(
    "Too much is already waiting for you in this project, so your answer wasn't saved. Answer some of the rest first.",
  );
  // The owner has been told, so closing again goes through.
  expect(d.outbox.leaving("close")).toBe(false);
  // After another try, the window waits for that one too.
  d.outbox.retry(ask);
  expect(d.outbox.leaving("close")).toBe(true);
  await settle();
  expect([d.left, d.verdicts(ask)]).toEqual([["close"], 1]);
});

test("a stuck write can't trap the owner: a second close goes through (B60)", async () => {
  const d = new Desk();
  const ask = d.ask(d.issue("Map the encoder"), "What first?");
  d.look();
  d.choose(ask);
  d.next = ["hang"];
  expect(d.outbox.leaving("close")).toBe(true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect([d.left, d.state(ask)]).toEqual([[], "sending"]);
  expect(d.outbox.leaving("close")).toBe(false);
});

test("the window waits for a bug that is being saved as it does for an answer (B64)", async () => {
  const d = new Desk();
  /** Another save: the test says whether it goes through, or that nothing came of it at all. */
  const saving = () => {
    let resolve: (saved: boolean) => void = () => {};
    let reject: (why: Error) => void = () => {};
    d.outbox.waitFor(
      new Promise((done, fail) => {
        [resolve, reject] = [done, fail];
      }),
    );
    return { resolve, reject };
  };
  const first = saving();
  // Told at once, so main knows by the time the owner closes the window.
  expect(d.changes).toBe(1);
  expect([d.outbox.busy, d.outbox.leaving("close")]).toEqual([true, true]);
  await settle();
  expect(d.left).toEqual([]);
  first.resolve(true);
  await settle();
  expect([d.left, d.outbox.busy, d.outbox.leaving("close")]).toEqual([["close"], false, false]);

  // Nothing was saved, so the window stays and the form can say why.
  for (const end of ["resolve", "reject"] as const) {
    const next = saving();
    expect(d.outbox.leaving("reload")).toBe(true);
    if (end === "resolve") next.resolve(false);
    else next.reject(Error("Nothing answers"));
    await settle();
    expect([d.left, d.outbox.busy]).toEqual([["close"], false]);
  }

  // With an answer under way as well, it goes once both are saved.
  const ask = d.ask(d.issue("Map the encoder"), "What first?");
  d.look();
  d.choose(ask);
  const both = saving();
  expect(d.outbox.leaving("close")).toBe(true);
  await settle();
  expect([d.verdicts(ask), d.left]).toEqual([1, ["close"]]);
  // One that never ends can't trap the owner.
  expect(d.outbox.leaving("close")).toBe(false);
  both.resolve(true);
  await settle();
  expect(d.left).toEqual(["close", "close"]);
});

test("an answer that can't be a write is refused before it waits (B60)", async () => {
  const d = new Desk();
  const check = d.deliver(d.issue("Label the row"));
  d.look();
  expect(d.fail(check, "x".repeat(4001))).toBe("invalid");
  expect(d.outbox.list()).toEqual([]);
  // A project that is gone is said, not sent.
  expect(d.fail(check)).toBe("posted");
  d.seen = project.parse({ ...d.p, id: "elsewhere" });
  await expect(d.outbox.flush()).resolves.toBe(false);
  expect(d.sent).toHaveLength(0);
  expect(d.words(check)).toEqual({
    text: "You answered something that's no longer in Hub, so your answer wasn't saved.",
    retry: false,
  });
});

test("what an answer did reads in the owner's words (B60)", async () => {
  const d = new Desk();
  const item = d.issue("Map the encoder");
  const dismissed = d.ask(item, "Which knob?");
  const open = d.ask(item, "How many detents?", []);
  const check = d.deliver(d.issue("Label the row"));
  d.look();
  const said = () => d.outbox.list().map((e) => answerWords(e, d.seen).text);
  d.answer(dismissed, dismissAction(d.request(dismissed)));
  // It is said with one press, so there is no note.
  expect(d.outbox.list()[0]?.action).not.toHaveProperty("note");
  expect(said()).toEqual(["You dismissed “Which knob?”. Saving in 5 seconds."]);
  await d.outbox.flush();
  expect(said()).toEqual(["You dismissed “Which knob?”. Builder will see that."]);
  d.answer(open, answerAction(d.request(open), { why: "24" }, uuid()));
  // A saved line makes room for the next answer.
  expect(said()).toEqual(["You answered “How many detents?”. Saving in 5 seconds."]);
  d.fail(check, "The label is upside down\nand too small");
  await d.outbox.flush();
  const bug = d.request(check).resolution?.bug;
  expect(answerWords(d.outbox.of(check) as never, d.seen)).toEqual({
    text: "You sent SY-2 back. It's back with Builder, along with bug SY-3.",
    open: { item: bug, label: "Open the bug" },
    retry: false,
  });
  expect(workspace(d.p).items.get(bug ?? "")).toMatchObject({
    title: "The label is upside down",
    description: "The label is upside down\nand too small",
    stage: "To do",
  });
  // A Pass with follow-ups that also closes the bug says both.
  const again = d.deliver(item);
  const second = d.deliver(d.request(check).on);
  d.look();
  const ups = followUpLines("- Bigger font\n\n* Second colour").map((title) => ({
    id: uuid(),
    title,
  }));
  d.answer(second, passAction(d.request(second), ups, [bug ?? ""]));
  expect(said().at(-1)).toBe("You approved SY-2. Saving in 5 seconds.");
  await d.outbox.flush();
  expect(said().at(-1)).toBe(
    "You approved SY-2. It's closed now. 2 follow-ups added. 1 bug closed.",
  );
  expect(workspace(d.p).items.get(ups[0]?.id ?? "")?.title).toBe("Bigger font");
  d.fail(again);
  expect(said().at(-1)).toBe("You sent SY-1 back. Saving in 5 seconds.");
});

test("the owner's text loses hidden characters and keeps its line breaks (B60)", () => {
  const text = " Use \u202eblue\u200b\r\nnot\tred\rplease \u{1F469}\u200d\u{1F4BB}\u0007\u{E0041} ";
  const clean = cleaned(text);
  expect(clean).toBe("Use blue\nnot\tred\nplease \u{1F469}\u{1F4BB}");
  expect(inert(clean)).toBe(true);
  expect(cleaned("\u200b\n\u200b")).toBe("");
  // Titles are one line of at most 160 characters, never cut inside a character.
  expect(bugTitle("\n\n  The  label\tis wrong \nmore")).toBe("The label is wrong");
  expect(bugTitle("\u{1F469}".repeat(100))).toBe("\u{1F469}".repeat(80));
  expect(bugTitle(`${"x".repeat(159)}\u{1F469}`)).toBe("x".repeat(159));
  // A follow-up too long for a title is kept whole, so the pane can say so instead of cutting it.
  expect(followUpLines(`One\n${"x".repeat(161)}`)).toEqual(["One", "x".repeat(161)]);
  expect(followUpLines("- One\n\n \u2022 Two\n3 knobs\n\u200b\n")).toEqual([
    "One",
    "Two",
    "3 knobs",
  ]);
  // Every action the pane builds from such text is a write Hub accepts.
  const d = new Desk();
  const ask = d.ask(d.issue("Map the encoder"), "What first?");
  d.look();
  expect(d.choose(ask, 0, text)).toBe("posted");
  expect(d.outbox.of(ask)?.action).toMatchObject({ note: clean });
});

test("a slow read can't bring an answered request back (B60)", async () => {
  const d = new Desk();
  const ask = d.ask(d.issue("Map the encoder"), "What first?");
  d.look();
  const slow = d.seen;
  d.choose(ask);
  await d.outbox.flush();
  const other = { ...d.p, id: "other" };
  expect(freshest([slow, other], [d.seen])).toEqual([d.seen, other]);
  // A newer read wins, and a project the read no longer has is gone.
  expect(freshest([d.seen], [slow, other])).toEqual([d.seen]);
  expect(freshest([slow], undefined)).toEqual([slow]);
});

test("the real catalog holds an answer once, though its reply was lost and it was sent again (B60)", async () => {
  vi.useRealTimers();
  const store = await openCatalog(":memory:");
  try {
    const { id } = store.save({
      version: 2,
      requestId: uuid(),
      expectedRevision: 0,
      fields: { title: "Synth", key: "SY" },
    });
    const now = () => store.get(id) as Project;
    const write = (action: WorkInput, as: As = owner, requestId = uuid()) => {
      store.work(
        { projectId: id, requestId, expectedRevision: now().revision, action },
        as.client,
        as.agent,
      );
      return requestId;
    };
    const item = write({ type: "create", fields: { kind: "Issue", title: "Map the encoder" } });
    const ask = write(
      {
        type: "ask",
        id: item,
        kind: "decide",
        decide: { question: "What first?", options: [{ title: "Volume" }], fallback: "I wait" },
      },
      builder,
    );
    let replies = 0;
    let readable = false;
    const outbox = new Outbox({
      send: async (p, action, requestId) => {
        const saved = store.work(
          { projectId: p.id, requestId, expectedRevision: p.revision, action },
          "desktop-owner",
        );
        if (++replies === 1) throw Error("the reply was lost");
        return { ok: true, project: saved };
      },
      project: now,
      reload: async () => {
        if (!readable) throw Error("offline");
      },
      saved: () => {},
      changed: () => {},
      leave: () => {},
    });
    const seen = now();
    const request = requests(seen).get(ask);
    if (!request) throw Error("missing");
    const decision = uuid();
    outbox.post(seen, {
      id: uuid(),
      request: ask,
      action: answerAction(request, { choice: 0, why: "" }, decision),
    });
    await expect(outbox.flush()).resolves.toBe(false);
    readable = true;
    outbox.retry(ask);
    await outbox.flush();
    expect(outbox.of(ask)?.state).toBe("saved");
    const written = now().history.filter(({ work: w }) => w?.type === "answer");
    expect(written).toHaveLength(1);
    expect([...workspace(now()).documents.keys()]).toEqual([decision]);
  } finally {
    store.close();
  }
});

test("the demo shows a question that stops work and a check, both sample data (B60)", () => {
  vi.useRealTimers();
  const at = new Date();
  const projects = demoProjects(at);
  // Every other sample is as it was, and each load builds the same requests.
  expect(projects.filter((p) => p.id !== "keys")).toEqual(samples.filter((p) => p.id !== "keys"));
  expect(demoProjects(at)).toEqual(projects);
  const rows = needsYou({ projects, now: at.getTime() });
  expect(rows.map((r) => [r.kind, r.title])).toEqual([
    ["decide", "What should the encoder control first?"],
    ["verify", "Label the function row"],
  ]);
  expect(ownerRows(projects, at).map((r) => [r.line, r.requester])).toEqual([
    ["Blocks “Map the rotary encoder”", "Builder"],
    [expect.any(String), "Builder"],
  ]);
  expect(rows.every((r) => r.since !== null && r.since < at.getTime())).toBe(true);
  const [question, check] = rows.map((r) =>
    requests(projects.find((p) => p.id === "keys") as Project).get(r.id.split(":")[1] ?? ""),
  );
  expect(question?.raise.decide?.options.map((o) => o.title)).toEqual([
    "Timeline scrubbing",
    "Volume",
  ]);
  expect(question?.raise.decide?.recommend).toBe(0);
  expect(check?.raise.verify).toMatchObject({
    test: expect.any(String),
    expected: expect.any(String),
    build: expect.any(String),
  });
});

test("a line about what ended names it once, also a plan or a question (B211)", () => {
  for (const [text, says] of [
    ["Builder took PS-1 back.", "Builder took PS-1 back."],
    [
      "You started PS-1, so you don't need to answer this plan.",
      "You started PS-1, so you don't need to answer its plan.",
    ],
    ["Builder withdrew this plan.", "Builder withdrew the plan for PS-1."],
    ["This question was answered.", "The question about PS-1 was answered."],
    ["Builder finished this again.", "Builder finished PS-1 again."],
    // Another issue's number only begins with the same.
    ["You closed PS-12 with this.", "You closed PS-12 with PS-1."],
    ["Builder sent a newer version.", "PS-1: Builder sent a newer version."],
    [
      "This is on hold until a question about it is answered.",
      "PS-1 is on hold until a question about it is answered.",
    ],
  ] as const)
    expect(aloneWords(text, "PS-1")).toBe(says);
});
