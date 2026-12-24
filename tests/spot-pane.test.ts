import { expect, test } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import { answerWords, Outbox } from "../packages/core/answers";
import { type Check, checksOf, spotChecks, wentWords } from "../packages/core/checks";
import { Drafts } from "../packages/core/drafts";
import { picturesGo, pictureWords } from "../packages/core/images";
import { landed } from "../packages/core/now";
import { openOn, spotOn } from "../packages/core/requests";
import { criteriaOf, doneBefore, reportedIn } from "../packages/core/wholeCheck";
import {
  type As,
  asBuilder,
  asCoordinator,
  bench,
  builder,
  issue,
  now,
  owner,
  texts,
} from "./fixtures/requirements";

/* What the owner's screens say of a spot check, and what they do with what is typed in one (B63). */

type Bench = ReturnType<typeof bench>;
const day = 86_400_000;
const third: As = { client: "d/one", agent: "Third" };
const alone = (b: Bench, request: string): Check => ({
  requests: [b.request(request)],
  requirements: [],
  closes: [],
});
/** A project left to agents, with one piece an agent closed and Hub picked. */
function picked(cites: string[] = [], b = bench()) {
  b.act({ type: "level", level: "delegated" });
  b.state.pick = true;
  const id = b.act(issue("Trim the oscillator", {}, cites.length ? { cites } : {}));
  b.deliver(id);
  return { b, id, spot: close(b, id) };
}
const close = (b: Bench, id: string, as = asCoordinator) =>
  b.act({ type: "close", id, note: "Played it for an hour" }, as);
const shown = (b: Bench, id: string) => {
  const r = spotOn(b.state.p, id);
  if (!r) throw Error("Not picked");
  return r.id;
};

test("the row the owner has open stays past the two weeks, and no other does", () => {
  const { b, spot } = picked();
  const { p } = b.state;
  const late = now.getTime() + 14 * day;
  const id = `${p.id}:${spot}`;
  expect(spotChecks([p], late)).toEqual([]);
  expect(spotChecks([p], late, `${p.id}:other`)).toEqual([]);
  expect(spotChecks([p], late, id).map((r) => r.id)).toEqual([id]);
  // Not once it is answered.
  b.act({ type: "close", id: b.request(spot).on, request: spot });
  expect(spotChecks([b.state.p], late, id)).toEqual([]);
});

test("a spot check is said to have left its list only once it has", () => {
  const { b, spot } = picked();
  const at = now.getTime();
  const said = (ms?: number) => wentWords(b.state.p, b.request(spot), false, ms).text;
  const rest = "You can still check it on its own page.";
  expect(said(at + 60_000)).toBe(`PS-1 isn't in this list any more. ${rest}`);
  expect(said(at + 14 * day - 1)).toBe(`PS-1 isn't in this list any more. ${rest}`);
  expect(said(at + 14 * day)).toBe(`PS-1 left this list after 14 days. ${rest}`);
});

test("what became of a check leads to the spot check that came after it", () => {
  const b = bench();
  b.act({ type: "level", level: "delegated" });
  b.state.pick = true;
  const id = b.act(issue("Trim the oscillator"));
  const check = b.deliver(id);
  const went = (request: string) => wentWords(b.state.p, b.request(request), true);
  // The owner was on its check when an agent closed the work.
  const first = close(b, id);
  expect(went(check)).toEqual({
    text: "Closed by Coordinator, not checked by you.",
    next: first,
  });
  // Another one reopens it, and it goes round again.
  b.move(id, { stage: "Doing" }, third);
  expect(went(first)).toEqual({ text: "Third reopened PS-1 first." });
  const again = b.deliver(id);
  expect(went(first)).toEqual({ text: "Builder finished PS-1 again.", next: again });
  const second = close(b, id);
  expect(second).not.toBe(first);
  expect(went(first)).toEqual({ text: "Coordinator closed PS-1 again.", next: second });
});

test("what the owner wrote goes to the next check of the work, spot check or not", () => {
  const b = bench();
  b.act({ type: "level", level: "delegated" });
  b.state.pick = true;
  const id = b.act(issue("Trim the oscillator"));
  const check = b.deliver(id);
  const drafts = new Drafts();
  const said = { form: "fail" as const, wrong: "It drifts" };
  drafts.keep(check, said);
  const first = close(b, id);
  expect(drafts.of(b.state.p, alone(b, first))).toEqual(said);
  b.move(id, { stage: "Doing" }, third);
  const again = b.deliver(id);
  expect(drafts.of(b.state.p, alone(b, again))).toEqual(said);
  expect([drafts.peek(check), drafts.peek(first)]).toEqual([undefined, undefined]);
});

test("an answer to a spot check that comes to nothing says why, and leads back to it", async () => {
  const { b, id, spot } = picked();
  const replies = ["storage", "written"];
  const outbox = new Outbox({
    send: async (_p, action, requestId) => {
      if (replies.shift() === "storage") return { ok: false, reason: "storage" };
      b.act(action, owner, requestId);
      return { ok: true, project: b.state.p };
    },
    project: () => b.state.p,
    reload: async () => {},
    saved: () => {},
    changed: () => {},
    leave: () => {},
  });
  const bug = { id: crypto.randomUUID(), title: "It drifts" };
  const fail = { type: "return" as const, id, request: spot, note: "It drifts", bug };
  const said = () => outbox.list().map((e) => answerWords(e, b.state.p));
  outbox.post(b.state.p, { id: crypto.randomUUID(), request: spot, action: fail });
  await outbox.flush();
  expect(said()).toEqual([
    {
      text: "Hub can't tell whether your answer was saved. It's still here, so try again.",
      open: { request: spot, label: "Open" },
      retry: true,
    },
  ]);
  // Before they try again another agent takes the work back in hand.
  b.move(id, { stage: "Doing" }, third);
  b.act({ type: "claim", id, worker: { kind: "Agent", name: "Third" } }, third);
  outbox.retry(spot);
  await outbox.flush();
  expect(said()).toEqual([
    {
      text: "Third reopened PS-1 first, so your answer wasn't saved. Your note is kept.",
      // What they wrote is there to copy, since the work has no check to put it in.
      open: { request: spot, label: "Open" },
      retry: false,
    },
  ]);
  expect(b.item(id)).toMatchObject({ stage: "Doing", worker: { name: "Third" } });
});

test("the pictures of a spot check that nobody answered say when Hub deleted them", () => {
  const { b, id, spot } = picked();
  const at = now.getTime();
  const r = b.request(spot);
  // Its work is closed, so no agent sends another one.
  expect(pictureWords("gone", false, r, at + 21 * day - 1)).toEqual({
    text: "This picture is gone.",
  });
  expect(pictureWords("gone", false, r, at + 21 * day)).toEqual({
    text: "This picture is gone. Hub deletes the pictures of a spot check 21 days after the work was closed.",
  });
  expect(pictureWords("unreadable", false, r, at)).toEqual(pictureWords("unreadable", false));
  // Answered in time, they go by the answer, however late it is now.
  b.act({ type: "close", id, request: spot });
  expect(pictureWords("gone", true, b.request(spot), at + 60 * day).text).toBe(
    "This picture is gone. Hub deletes pictures 7 days after an answer.",
  );
});

test("a spot check that waited for three weeks promises nothing of its pictures any more", () => {
  const { b, id, spot } = picked();
  const at = now.getTime();
  const goes = (ms: number) => picturesGo(b.request(spot), at + ms);
  const either =
    "Hub deletes these 7 days after you answer, or 21 days after the work was closed, unless you keep them.";
  expect([goes(0), goes(21 * day - 1), goes(21 * day)]).toEqual([either, either, undefined]);
  b.act({ type: "close", id, request: spot });
  expect(goes(60 * day)).toBe("Hub deletes these 7 days after the answer, unless you keep them.");
  // Answered after they were gone, the answer has nothing to do with it.
  const answered = (ms: number) => {
    const r = b.request(spot);
    const by = r.resolution;
    if (!by) throw Error("Not answered");
    return { ...r, resolution: { ...by, at: new Date(at + ms).toISOString() } };
  };
  const late = answered(21 * day);
  expect(picturesGo(late, at + 22 * day)).toBeUndefined();
  expect(pictureWords("gone", true, late, at + 22 * day).text).toBe(
    "This picture is gone. Hub deletes the pictures of a spot check 21 days after the work was closed.",
  );
  expect(picturesGo(answered(21 * day - 1), at + 60 * day)).toBeDefined();
});

/** A picked piece of a requirement that waits for another, so the owner can check it whole later. */
function half(also: string[] = []) {
  const b = bench();
  const tune = b.need("Stay in tune");
  const rest = b.act(issue("Log the drift", {}, { cites: [tune] }));
  const one = picked([tune, ...also], b);
  return { ...one, tune, rest };
}
const since = "Closed by Coordinator. You checked PS-R1 since.";

test("work the owner has checked whole since is over with as a spot check (B63)", () => {
  const { b, id, spot, tune, rest } = half();
  const at = now.getTime() + 60_000;
  const list = (open?: string) => spotChecks([b.state.p], at, open).map((r) => r.request.id);
  const row = () => landed([b.state.p], at).rows.find((one) => one.item?.id === id);
  const request = b.deliver(rest);
  const [whole] = checksOf(b.state.p).filter((one) => one.requirements.length);
  const before = () =>
    whole && doneBefore(b.state.p, whole).find(({ item }) => item.id === id)?.unchecked;
  expect([list(), row()?.spot, row()?.since]).toEqual([[spot], spot, undefined]);
  expect(before()).toBe("Closed by Coordinator, not checked by you");
  // Not met, they have found something wrong with it, and it isn't over.
  const bug = { id: crypto.randomUUID(), title: "It drifts" };
  b.verify([{ id: tune, met: false }], [request], { note: "It drifts", back: [request], bug });
  expect(list()).toEqual([spot]);
  b.verify([tune], [b.deliver(rest)], { closes: [bug.id] });
  expect(list()).toEqual([]);
  expect(row()).toMatchObject({ since });
  expect([row()?.unchecked, row()?.spot]).toEqual([undefined, undefined]);
  expect(before()).toBe(since);
  // With it open they keep it, and on the work it can be answered for good.
  expect(list(`${b.state.p.id}:${spot}`)).toEqual([spot]);
  expect(spotOn(b.state.p, id)?.id).toBe(spot);
  // More work for the requirement, or other text, doesn't take back that they looked.
  b.act(issue("Shield", {}, { cites: [tune] }));
  b.change(tune, { title: "Stay in tune all day" });
  expect([list(), row()?.since]).toEqual([[], since]);
  b.act({ type: "close", id, request: spot });
  expect([row()?.checked, row()?.since]).toEqual(["Coordinator", undefined]);
});

test("only a check of all it is for, with this work in it, counts as a look (B63)", () => {
  const list = (b: Bench) => spotChecks([b.state.p], now.getTime()).length;
  // One of two requirements is met, and the other waits.
  const two = bench();
  const quiet = two.need("Quiet when idle");
  const tune = two.need("Stay in tune");
  two.act(issue("Log the drift", {}, { cites: [tune] }));
  const shield = two.act(issue("Shield the coil", {}, { cites: [quiet] }));
  const one = picked([quiet, tune], two);
  two.verify([quiet], [two.deliver(shield)]);
  expect([two.status(quiet), list(two)]).toEqual(["verified", 1]);
  // Without that link it is for the one they checked.
  two.act({ type: "cite", id: one.id, remove: [tune] });
  expect(list(two)).toBe(0);
  // Linked only after they checked it, it is work they haven't seen there.
  const after = half();
  after.b.act({ type: "cite", id: after.id, remove: [after.tune] });
  after.b.verify([after.tune], [after.b.deliver(after.rest)]);
  after.b.cite(after.id, [after.tune]);
  expect(list(after.b)).toBe(1);
  // They checked it, and then an agent did more to the work and closed it again.
  const again = half();
  again.b.verify([again.tune], [again.b.deliver(again.rest)]);
  expect(list(again.b)).toBe(0);
  again.b.act(issue("Shield the coil", {}, { cites: [again.tune] }));
  again.b.move(again.id, { stage: "Doing" }, third);
  again.b.deliver(again.id);
  close(again.b, again.id);
  expect(list(again.b)).toBe(1);
  // For no requirement at all, only the owner's own answer will do.
  expect(list(picked().b)).toBe(1);
});

test("a spot check shows what its worker said of the criteria, and nobody else's word", () => {
  const b = bench();
  const [tune, quiet] = [
    b.need("Stay in tune", { criteria: texts("From cold", "For an hour") }),
    b.need("Quiet when idle", { criteria: texts("No hum") }),
  ];
  const other = b.act(issue("Shield the coil", {}, { cites: [tune, quiet] }));
  const id = b.act(issue("Trim the oscillator", {}, { cites: [tune, quiet] }));
  b.act({ type: "level", level: "delegated" });
  b.state.pick = true;
  const send = (on: string, criteria: object[], as: As) => {
    b.act({ type: "claim", id: on, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
    const review = { type: "review", id: on, note: "Ready", release: true, verify: { criteria } };
    return b.act(review as WorkInput, as);
  };
  // Two others say something else of it: one that waits, and one that is done already.
  const says = [1, 2].map((criterion) => ({ requirement: tune, criterion, met: "no" }));
  send(other, says, third);
  const done = b.act(issue("Label the jack", {}, { cites: [tune] }));
  b.act({ type: "close", id: done, request: send(done, says, third) });
  send(id, [{ requirement: tune, criterion: 2, met: "yes", evidence: "2 cents" }], asBuilder);
  const spot = close(b, id);
  const said = reportedIn(b.state.p, b.request(spot));
  expect(said.map(({ view }) => view.record.id)).toEqual([tune]);
  expect(said[0]?.criteria).toEqual([
    {
      n: 2,
      text: "For an hour",
      reports: [
        {
          key: "PS-2",
          who: "Builder",
          said: "yes",
          text: "Builder says it's met",
          evidence: "2 cents",
        },
      ],
    },
  ]);
  // Nor of a requirement it isn't for any more, or one the owner has dropped.
  const was = b.state.p;
  b.act({ type: "cite", id, remove: [tune] });
  expect(reportedIn(b.state.p, b.request(spot))).toEqual([]);
  b.state.p = { ...was, id: crypto.randomUUID() };
  b.set(tune, "dropped");
  expect(reportedIn(b.state.p, b.request(spot))).toEqual([]);
  b.state.p = was;
  // The other piece is asked with the requirement, and what this one said is there as well.
  const [whole] = checksOf(b.state.p).filter((one) => one.requirements.length);
  expect(whole?.requests.map((r) => r.on)).toEqual([other]);
  const view = whole?.requirements.find((one) => one.record.id === tune);
  const reports = whole && view && criteriaOf(b.state.p, whole, view)[1]?.reports;
  expect(reports?.map((r) => r.key)).toEqual(["PS-1", "PS-2", "PS-3"]);
});

test("Landed says of a picked close whose it was, and whether the owner looked", () => {
  const { b, id, spot } = picked();
  const row = () => landed([b.state.p], now.getTime() + 60_000).rows[0];
  expect(row()).toMatchObject({ unchecked: "Coordinator", spot });
  expect(row()?.checked).toBeUndefined();
  b.act({ type: "close", id, request: spot });
  expect(row()).toMatchObject({ checked: "Coordinator" });
  expect([row()?.unchecked, row()?.spot]).toEqual([undefined, undefined]);
  // Failed, it hasn't landed at all.
  const other = picked();
  const bug = { id: crypto.randomUUID(), title: "It drifts" };
  other.b.act({ type: "return", id: other.id, request: other.spot, note: "It drifts", bug });
  expect(landed([other.b.state.p], now.getTime() + 60_000).rows).toEqual([]);
  expect(openOn(other.b.state.p, other.id)).toEqual([]);
  expect(builder.name).toBe(other.b.item(other.id).worker?.name);
  expect(() => shown(other.b, other.id)).toThrow("Not picked");
});
