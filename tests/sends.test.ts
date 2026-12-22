import { expect, test } from "vitest";
import type { Project, WorkResult } from "../packages/contracts";
import type { WorkInput } from "../packages/contracts/work";
import { draftOf, formWrite } from "../packages/core/requirementPage";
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
  const desk = { slow: false, reads: true };
  const sends = new Sends(d.p, {
    submit: async (p: Project, action: WorkInput, requestId: string): Promise<WorkResult> => {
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

test("a write nobody answered goes again under its own ID, and never takes the page back in time (B62)", async () => {
  const { d, desk, sends, shown } = page();
  const id = d.propose({ title: "Keep time" }, "Asked for");
  sends.see(d.p);
  const proposal = d.p.revision;
  const action: WorkInput = { type: "settle", id, proposal, outcome: "accept", read: proposal };
  d.lost = 1;
  desk.reads = false;
  const lost = await sends.send(() => ({ action }));
  expect(lost).toMatchObject({ ok: false, unsure: d.requests[0] });
  // The store answers a repeat with the project as it was at that write.
  d.propose({ title: "Fold flat" }, "Asked for");
  desk.reads = true;
  expect(await sends.send(() => ({ action }))).toMatchObject({ ok: true });
  expect(d.requests).toEqual([d.requests[0], d.requests[0]]);
  expect(shown.at(-1)).toBe(d.p.revision);
});

test("a new requirement whose answer got lost is made once, whatever is changed before it goes again (B62)", async () => {
  for (const [saved, reads] of [
    [true, true],
    [true, false],
    [false, true],
  ] as const) {
    const { d, desk, sends, titles } = page();
    if (saved) d.lost = 1;
    else {
      const work = d.work.bind(d);
      let answers = 0;
      d.work = (input) => (answers++ ? work(input) : { ok: false, reason: "storage" });
    }
    let title = "Fit in a pocket";
    let tried: string | undefined;
    const write = (p: Project) => formWrite(p, { draft: { ...draftOf(), title }, tried });
    desk.reads = reads;
    const lost = await sends.send(write);
    tried = lost.ok ? undefined : lost.unsure;
    expect(tried).toBeTruthy();
    desk.reads = true;
    title = "Fit in a coat pocket";
    expect(await sends.send(write)).toMatchObject({ ok: true });
    expect(titles()).toEqual(["Fit in a coat pocket"]);
    expect([...requirements(d.p).keys()]).toEqual([tried]);
    // Saved again as it is, there is nothing left to send.
    const { length } = d.sent;
    expect(await sends.send(write)).toMatchObject({ ok: true });
    expect(d.sent).toHaveLength(length);
  }
});
