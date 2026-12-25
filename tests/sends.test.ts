import { expect, test } from "vitest";
import type { Project, WorkResult } from "../packages/contracts";
import type { WorkInput } from "../packages/contracts/work";
import { DiskFull, storageWhy } from "../packages/core";
import { draftOf, formWrite, savedAfterAll } from "../packages/core/requirementPage";
import { requirements } from "../packages/core/requirements";
import { Sends } from "../packages/core/sends";
import { RequirementDesk } from "./fixtures/requirements-desk";

/* The owner's writes from one page, one after another (B62). The fixture answers by the rules every
   write follows, and each answer comes when the test lets it. */
const at = new Date(2026, 11, 22, 12);
function page() {
  const d = new RequirementDesk(at);
  const waiting: (() => void)[] = [];
  const shown: number[] = [];
  const desk = { slow: false, reads: true, full: false };
  const sends = new Sends(d.p, {
    submit: async (p: Project, action: WorkInput, requestId: string): Promise<WorkResult> => {
      if (desk.full) return { ok: false, reason: "storage", ...storageWhy(new DiskFull()) };
      const result = d.work({ projectId: p.id, requestId, expectedRevision: p.revision, action });
      if (desk.slow) await new Promise<void>((go) => waiting.push(go));
      return result;
    },
    read: async () => {
      if (!desk.reads) throw Error("Nothing answers");
      return d.p;
    },
    show: (p) => shown.push(p.revision),
    words: ({ reason, why }) => why ?? reason,
  });
  const settle = () => new Promise((go) => setImmediate(go));
  /** Lets the answer to the write that is out arrive. */
  const answer = async () => {
    await settle();
    waiting.shift()?.();
    await settle();
  };
  const accept = (id: string): WorkInput => {
    const view = requirements(d.p).get(id);
    const [proposal = 1, read = 1] = [view?.proposal?.revision, view?.record.revision];
    return { type: "settle", id, proposal, outcome: "accept", read };
  };
  const state = (id: string) => requirements(d.p).get(id)?.record.state;
  const titles = () => [...requirements(d.p).values()].map((view) => view.record.title);
  return { d, desk, sends, shown, answer, settle, accept, state, titles };
}

test("a second answer waits for the first and is sent then, and the same one pressed twice goes once (B62)", async () => {
  const { d, desk, sends, shown, answer, settle, accept, state } = page();
  const [one, two] = ["Keep time", "Fold flat"].map((title) => d.propose({ title }, "Asked for"));
  if (!one || !two) throw Error("No proposals");
  sends.see(d.p);
  desk.slow = true;
  const [first, again, second] = [one, one, two].map((id) => {
    const action = accept(id);
    return sends.send(() => ({ action }));
  });
  await settle();
  expect(d.sent).toHaveLength(1);
  await answer();
  expect(d.sent).toHaveLength(2);
  await answer();
  expect(await Promise.all([first, again, second])).toMatchObject([
    { ok: true },
    { ok: true },
    { ok: true },
  ]);
  // Each went on the project the one before it left, so neither had to be sent again.
  expect(d.sent).toHaveLength(2);
  expect([one, two].map(state)).toEqual(["accepted", "accepted"]);
  expect(shown.at(-1)).toBe(d.p.revision);
});

test("a refused answer never keeps the next from being sent (B62)", async () => {
  const { d, sends, accept, state } = page();
  const id = d.propose({ title: "Keep time" }, "Asked for");
  const own = d.need("Stay in tune");
  sends.see(d.p);
  const refused = sends.send(() => ({
    action: { type: "requirement", id: own, state: "accepted" },
  }));
  const action = accept(id);
  const next = sends.send(() => ({ action }));
  expect(await refused).toMatchObject({ ok: false, text: "SY-R2 is already accepted." });
  expect(await next).toMatchObject({ ok: true });
  expect(state(id)).toBe("accepted");
});

test("a write goes again on a newer project only while it means the same there (B62)", async () => {
  const { d, sends, titles } = page();
  const id = d.need("Stay in tune");
  sends.see(d.p);
  const unchanged = (p: Project) => requirements(p).get(id)?.record.title === "Stay in tune";
  const rename = (title: string) => () => ({
    action: { type: "requirement" as const, id, fields: { title } },
  });
  // An agent wrote about something else meanwhile.
  d.issue("Paint the case");
  expect(await sends.send(rename("Hold the pitch"), unchanged)).toMatchObject({ ok: true });
  d.rewrite(id, { title: "Hold it for an hour" });
  const sent = d.sent.length;
  expect(await sends.send(rename("Hold it all day"), unchanged)).toMatchObject({
    ok: false,
    text: "conflict",
  });
  expect(d.sent.length).toBe(sent + 1);
  expect(titles()).toEqual(["Hold it for an hour"]);
  // The one before it changed the text that this one was written on.
  d.rewrite(id, { title: "Stay in tune" });
  sends.see(d.p);
  const [first, second] = [rename("First"), rename("Second")].map((r) => sends.send(r, unchanged));
  expect(await first).toMatchObject({ ok: true });
  expect(await second).toMatchObject({ ok: false, text: "conflict" });
  expect(titles()).toEqual(["First"]);
});

test("a full disk is a plain no, and not something nobody can tell (B91)", async () => {
  const { d, desk, sends, titles } = page();
  const id = d.need("Stay in tune");
  sends.see(d.p);
  desk.full = true;
  const rename = () =>
    sends.send(() => ({ action: { type: "requirement", id, fields: { title: "Hold it" } } }));
  const refused = await rename();
  expect(refused).toMatchObject({ ok: false, text: new DiskFull().message });
  expect(refused).not.toHaveProperty("unsure");
  desk.full = false;
  expect(await rename()).toMatchObject({ ok: true });
  expect(titles()).toEqual(["Hold it"]);
});

test("a write whose answer got lost is asked about again, and is made once (B62)", async () => {
  const { d, desk, sends, shown, titles } = page();
  const id = d.need("Stay in tune");
  sends.see(d.p);
  for (const reads of [true, false]) {
    desk.reads = reads;
    d.lost = 1;
    const before = d.p.revision;
    const title = reads ? "Alpha" : "Beta";
    const action: WorkInput = { type: "requirement", id, fields: { title } };
    // The store knows the ID, so the owner hears that it was saved and nothing is left to try.
    expect(await sends.send(() => ({ action }))).toMatchObject({ ok: true });
    expect(new Set(d.requests.slice(-2)).size).toBe(1);
    expect(d.p.revision).toBe(before + 1);
    expect(shown.at(-1)).toBe(d.p.revision);
    expect(titles()).toEqual([title]);
  }
  // One that never got there goes the same way, and is saved by the second try.
  d.down = 1;
  const action: WorkInput = { type: "requirement", id, fields: { title: "Gamma" } };
  expect(await sends.send(() => ({ action }))).toMatchObject({ ok: true });
  expect(titles()).toEqual(["Gamma"]);
});

test("a write nobody answered twice goes again under its own ID, and never takes the page back in time (B62)", async () => {
  const { d, desk, sends, shown } = page();
  const id = d.propose({ title: "Keep time" }, "Asked for");
  sends.see(d.p);
  const proposal = d.p.revision;
  const action: WorkInput = { type: "settle", id, proposal, outcome: "accept", read: proposal };
  d.lost = 2;
  desk.reads = false;
  const lost = await sends.send(() => ({ action }));
  expect(lost).toMatchObject({ ok: false, unsure: d.requests[0] });
  // The store answers a repeat with the project as it was at that write.
  d.propose({ title: "Fold flat" }, "Asked for");
  desk.reads = true;
  expect(await sends.send(() => ({ action }))).toMatchObject({ ok: true });
  expect(new Set(d.requests)).toEqual(new Set([d.requests[0]]));
  expect(shown.at(-1)).toBe(d.p.revision);
});

test("the same answer given again later is a new one, once the page knows more (B62)", async () => {
  for (const seen of [true, false]) {
    const { d, desk, sends, state, titles } = page();
    const id = d.need("Stay in tune");
    sends.see(d.p);
    const say = (action: WorkInput) => sends.send(() => ({ action }));
    const rename = (title: string) => say({ type: "requirement", id, fields: { title } });
    const move = (to: "accepted" | "deferred") => say({ type: "requirement", id, state: to });
    for (const [first, back, now] of [
      [() => rename("Alpha"), () => rename("Beta"), () => titles()[0]],
      [() => move("deferred"), () => move("accepted"), () => state(id)],
    ] as const) {
      d.lost = 2;
      desk.reads = false;
      expect(await first()).toMatchObject({ ok: false });
      const wanted = now();
      desk.reads = true;
      // The owner takes it back here, or in another window that this page then hears from.
      if (seen) expect(await back()).toMatchObject({ ok: true });
      else {
        d.rewrite(id, { title: "Beta" });
        if (wanted === "deferred") d.set(id, "accepted", 1);
        sends.see(d.p);
      }
      expect(now()).not.toBe(wanted);
      expect(await first()).toMatchObject({ ok: true });
      expect(now()).toBe(wanted);
    }
  }
});

test("what is there now tells whether a new one was saved, when no answer does (B62)", async () => {
  const { d, sends, titles } = page();
  const own = d.need("Stay in tune");
  sends.see(d.p);
  d.lost = 2;
  const write = (p: Project) => formWrite(p, { draft: { ...draftOf(), title: "Fold flat" } });
  const sent = await sends.send(write);
  expect(sent).toMatchObject({ ok: true, requestId: d.requests[0] });
  expect(titles()).toEqual(["Stay in tune", "Fold flat"]);
  // New work, and the text of one that is there, are found the same way.
  d.lost = 2;
  const fields = { kind: "Issue" as const, title: "Tune the filter" };
  const linked = await sends.send(() => ({ action: { type: "create", fields, cites: [own] } }));
  expect(linked).toMatchObject({ ok: true });
  d.lost = 2;
  const typed = { ...draftOf(requirements(d.p).get(own)?.record), title: "Hold the pitch" };
  expect(await sends.send((p) => formWrite(p, { draft: typed, of: own }))).toMatchObject({
    ok: true,
  });
  expect(titles()).toEqual(["Hold the pitch", "Fold flat"]);
});

test("a new requirement nobody could say was saved is made once, and no other text overwrites it (B62)", async () => {
  for (const saved of [true, false]) {
    const { d, desk, sends, titles } = page();
    if (saved) d.lost = 2;
    else d.down = 2;
    let title = "Fit in a pocket";
    let tried: string | undefined;
    const write = (p: Project) => formWrite(p, { draft: { ...draftOf(), title }, tried });
    desk.reads = false;
    const lost = await sends.send(write);
    tried = lost.ok ? undefined : lost.unsure;
    if (!tried) throw Error("It was saved");
    desk.reads = true;
    title = "Survive a drop";
    // Nobody hears of this one either, and what is there isn't what it says.
    d.down = 2;
    expect(await sends.send(write)).toMatchObject({ ok: false, unsure: tried });
    const next = await sends.send(write);
    // Not saved then, it goes by the ID it had. Saved, it stays as it is and the owner is told.
    expect(next.ok).toBe(!saved);
    expect(titles()).toEqual([saved ? "Fit in a pocket" : "Survive a drop"]);
    expect([...requirements(d.p).keys()]).toEqual([tried]);
    // However often it is sent, and though the page has seen the one that is there.
    expect((await sends.send(write)).ok).toBe(!saved);
    expect(titles()).toHaveLength(1);
    const draft = { ...draftOf(), title };
    expect(savedAfterAll(d.p, tried, draft)).toMatchObject({ same: !saved });
    if (saved)
      expect(savedAfterAll(d.p, tried, draft)?.text).toBe(
        "SY-R1 “Fit in a pocket” was saved after all. Saving this adds another one.",
      );
    tried = undefined;
    expect(await sends.send(write)).toMatchObject({ ok: true });
    expect(titles().at(-1)).toBe("Survive a drop");
    expect(titles()).toHaveLength(2);
  }
});
