import { expect, test } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import type { Draft } from "../packages/core/answers";
import { type Check, checksOf, needName } from "../packages/core/checks";
import { fieldsOf } from "../packages/core/control";
import { Drafts } from "../packages/core/drafts";
import { requirements } from "../packages/core/requirements";
import { criterionId, failWords, wholeFail, wholePass } from "../packages/core/wholeAnswer";
import { askedApart, changesSince, checkNow, readOf, sameRead } from "../packages/core/wholeCheck";
import { WorkError } from "../packages/core/work";
import { asBuilder, asCoordinator, bench, issue, owner, texts } from "./fixtures/requirements";

/*
 * Random projects that change under an open check (B62), the same ones every time: whatever the
 * page offers, core accepts, and it does what the page said. Synthetic, and in memory only.
 */

/** The same numbers for the same seed. */
function dice(seed: number) {
  let at = seed;
  const next = () => {
    at = (at * 48271) % 2147483647;
    return at / 2147483647;
  };
  for (let i = 0; i < 5; i++) next();
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
  return { chance: (of: number) => next() < of, upTo: (n: number) => Math.floor(next() * n), pick };
}

/** Up to three requirements with up to five pieces of work, most of it sent and some failed once. */
function world(seed: number) {
  const { chance, upTo, pick } = dice(seed);
  const b = bench();
  const log: string[] = [];
  const needs = Array.from({ length: 1 + upTo(3) }, (_, i) =>
    b.need(`Promise ${i}`, chance(0.7) ? { criteria: texts(`A${i}`, `B${i}`) } : {}),
  );
  const work = Array.from({ length: 1 + upTo(5) }, (_, i) => {
    const cites = needs.filter(() => chance(0.6));
    return b.act(issue(`Work ${i}`, {}, { cites: cites.length ? cites : [pick(needs)] }));
  });
  for (const id of work) if (chance(0.9)) b.deliver(id);
  const [whole] = checksOf(b.state.p).filter((one) => one.requirements.length);
  const [view] = whole?.requirements ?? [];
  if (whole && view && chance(0.5)) {
    const [c] = view.record.criteria;
    const tick = c ? criterionId(view.record.id, c.n) : view.record.id;
    b.act(wholeFail(b.state.p, whole, { unmet: [tick], wrong: "It hums" }) as WorkInput);
    log.push("failed once");
    for (const id of view.work) if (b.item(id).stage === "Doing" && chance(0.9)) b.deliver(id);
    for (const id of requirements(b.state.p).get(view.record.id)?.work ?? [])
      if (b.item(id).found) {
        work.push(id);
        if (chance(0.5)) b.move(id, { stage: "Done" });
      }
  }
  let turn = 0;
  /**
   * One thing the owner or an agent might do meanwhile, mostly to what a check is about when there
   * is one. What the rules refuse doesn't happen.
   */
  const change = (check?: Check) => {
    turn++;
    const near = !!check && chance(0.8);
    const pieces = check?.requirements.flatMap((view) => view.work) ?? [];
    const on = pick(near && pieces.length ? pieces : work);
    const need = near ? pick(check.requirements).record.id : pick(needs);
    const as = pick([owner, asCoordinator]);
    const [name, run] = pick<[string, () => unknown]>([
      ["link", () => b.cite(on, [need], as)],
      ["unlink", () => b.act({ type: "cite", id: on, remove: [need] })],
      ["new work", () => work.push(b.act(issue(`Late ${turn}`, {}, { cites: [need] }), as))],
      ["send", () => b.deliver(on, asBuilder)],
      ["reopen", () => b.move(on, { stage: "Doing" }, as)],
      ["done", () => b.move(on, { stage: "Done" }, as)],
      [
        "move",
        () =>
          b.act({ type: "edit", id: on, fields: { ...fieldsOf(b.item(on)), parent: pick(work) } }),
      ],
      ["hold", () => b.act({ type: "hold", id: on, reason: "Wait" })],
      ["unhold", () => b.act({ type: "unhold", id: on })],
      ["rewrite", () => b.change(need, { title: `Text ${turn}` })],
      ["correct", () => b.change(need, { title: `Typo ${turn}` }, { same: true })],
      ["propose", () => b.propose({ title: `Better ${turn}` }, need)],
      ["defer", () => b.set(need, "deferred")],
      ["restore", () => b.set(need, "accepted")],
      [
        "new requirement",
        () => {
          needs.push(b.need(`More ${turn}`));
          b.cite(on, needs.slice(-1));
        },
      ],
    ]);
    const was = b.state.p;
    try {
      run();
      log.push(name);
    } catch (e) {
      if (!(e instanceof WorkError)) throw e;
      b.state.p = was;
    }
  };
  return { b, chance, upTo, pick, log, change };
}

test("whatever the page of a whole check offers, core accepts (B62)", () => {
  const seen = { checks: 0, stopped: 0, passed: 0, failed: 0 };
  for (let seed = 1; seed <= 160; seed++) {
    const { b, chance, upTo, pick, log, change } = world(seed);
    for (let i = upTo(3); i >= 0; i--) change();
    const wholes = checksOf(b.state.p).filter((one) => one.requirements.length);
    if (!wholes.length) continue;
    seen.checks++;
    log.push("|");
    // The page keeps the check it opened with, and what the owner ticked in it, while the project goes on.
    const shown = pick(wholes);
    const read = readOf(b.state.p, shown);
    const ticks = (check: Check) =>
      check.requirements.flatMap(({ record: { id, criteria } }) =>
        criteria.length ? criteria.map((c) => criterionId(id, c.n)) : [id],
      );
    const all = ticks(shown);
    const unmet = [...new Set([pick(all), ...all.filter(() => chance(0.2))])];
    const back = Object.fromEntries(
      shown.requests.flatMap((r) => (chance(0.3) ? [[r.id, chance(0.5)]] : [])),
    );
    const drafts = new Drafts();
    const first = shown.requirements[0]?.record.id as string;
    drafts.keep(first, { form: "fail", unmet, back, wrong: "It hums", about: read });
    for (let i = upTo(4); i > 0; i--) change(shown);
    const p = b.state.p;
    const live = checkNow(p, read);
    const same = sameRead(readOf(p, live), read);
    const moved = changesSince(p, read);
    const told = `seed ${seed}: ${log.join(", ")}. ${moved.map((one) => one.text).join(" ")}`;
    const stop = moved.some((one) => one.stops === "any")
      ? "any"
      : moved.some((one) => one.stops === "pass") && "pass";
    if (stop) seen.stopped++;
    // Nothing changes unsaid, and what stops an answer leaves a way on.
    if (!same) expect(moved.length, told).toBeGreaterThan(0);
    if (stop) expect(!same || askedApart(p, shown).length > 0, told).toBe(true);
    /** The answer as core takes it, on the project as it is, which stays as it is. */
    const answer = (action: WorkInput) => {
      // Under an ID of its own, since what is worked out of a project is kept by ID and revision.
      b.state.p = { ...p, id: crypto.randomUUID() };
      try {
        b.act(action);
      } catch (e) {
        throw Error(`${told} Refused: ${e instanceof WorkError ? e.why : e}`);
      }
      const after = requirements(b.state.p);
      b.state.p = p;
      return after;
    };
    const statusIn = (views: ReturnType<typeof requirements>, id: string) => views.get(id)?.status;
    const current = same ? live : shown;
    const asked = current.requirements.map((view) => view.record.id);
    if (!stop) {
      const after = answer(wholePass(p, current, {}));
      for (const id of asked) expect(statusIn(after, id), told).toBe("verified");
      for (const id of after.keys())
        if (!asked.includes(id))
          expect(statusIn(after, id) === "verified", told).toBe(
            statusIn(requirements(p), id) === "verified",
          );
      seen.passed++;
    }
    const fails = (check: Check, draft: Draft) => {
      const action = wholeFail(p, check, draft);
      if (!action) return;
      const words = failWords(p, check, draft);
      const after = answer(action);
      for (const one of action.requirements) {
        const view = after.get(one.id);
        if (!view) throw Error(told);
        // Only what the owner ticked fails, and what is met is verified or named as waiting.
        const ticked = draft.unmet?.some((tick) => tick.startsWith(one.id)) ?? false;
        expect([one.met, !!view.failed && !one.met], told).toEqual([!ticked, ticked]);
        const waits = words
          .split(". ")
          .some((s) => s.includes("unchecked until") && ` ${s}`.includes(` ${needName(p, view)}`));
        if (one.met) expect([view.status === "verified", waits], told).toEqual([!waits, waits]);
      }
      seen.failed++;
    };
    if (stop !== "any") fails(current, { form: "fail", unmet, back, wrong: "It hums" });
    // Shown as it is now, their note is in one check, with only those ticks that are on its page.
    if (!live.requirements.length) continue;
    const others = checksOf(p).filter(
      (one) =>
        one.requirements.length &&
        !one.requirements.some(({ record }) =>
          ticks(live).some((tick) => tick.startsWith(record.id)),
        ),
    );
    const taken = [live, ...others].map((check) => ({ check, draft: drafts.of(p, check) }));
    expect(
      taken.filter(({ draft }) => draft.wrong === "It hums"),
      told,
    ).toHaveLength(1);
    for (const { check, draft } of taken) {
      const here = ticks(check).filter((tick) => unmet.includes(tick));
      expect(here, told).toEqual(expect.arrayContaining(draft.unmet ?? []));
      const now = changesSince(p, readOf(p, check));
      if (!now.some((one) => one.stops === "any")) fails(check, draft);
      if (!now.some((one) => one.stops)) answer(wholePass(p, check, {}));
    }
  }
  // The numbers say that the projects still reach what they are for.
  expect(seen.checks).toBeGreaterThan(50);
  expect(seen.stopped).toBeGreaterThan(20);
  expect(seen.passed).toBeGreaterThan(20);
  expect(seen.failed).toBeGreaterThan(50);
}, 30_000);
