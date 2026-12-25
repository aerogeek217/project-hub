import { expect, test } from "vitest";
import { release, runnerClient, toolsLevel } from "../packages/contracts/clients";
import { discussionDesk } from "../packages/core/discussionDesk";
import { gave, knownFrom } from "../packages/core/known";
import { requirements } from "../packages/core/requirements";
import { workspace } from "../packages/core/work";
import { dice } from "./fixtures/long-log";
import { dayOfReading, harbour, type Reply } from "./fixtures/long-notes";

/*
 * How little an agent reads twice (B171, ADR 0086). Made-up projects only.
 */

const uuid = () => crypto.randomUUID();
/** What a reply has however often one asks. `takenBack` is said once. */
const lasting = ({ requestId: _, leftOut: _l, since: _s, takenBack: _t, ...reply }: Reply) => reply;
const named = (row: Reply) => row.id ?? row.key;

/** What an agent knows of an item after a reply, by the words of the tool's description. */
function learned(known: Reply | undefined, reply: Reply): Reply {
  const now = lasting(reply);
  for (const name of reply.leftOut ?? []) {
    if (name === "activity") continue;
    const had = known?.[name];
    expect(had, name).toBeDefined();
    const fresh = now[name];
    if (!fresh) now[name] = had;
    else {
      const rows = new Map(had.map((row: Reply) => [named(row), row]));
      for (const row of fresh) rows.set(named(row), row);
      now[name] = [...rows.values()];
    }
  }
  return now;
}
const byName = (rows: Reply[]) =>
  [...rows].sort((a, b) => String(named(a)).localeCompare(String(named(b))));

/**
 * Characters that `dayOfReading` read with the build before (a92d627f), of which 64 percent of an
 * `inspect` were notes and 22 percent the description.
 */
const before = { first: 70_796, second: 31_390, changes: 91_515 };
const sum = (size: typeof before) => size.first + size.second + size.changes;

test("what agents read of work is at least a third shorter, on realistic replies (B171)", async () => {
  const run = async (again: (last: number) => object) => {
    const h = await harbour();
    try {
      return await dayOfReading(h, again);
    } finally {
      h.close();
    }
  };
  const [{ size, calls }, plain] = await Promise.all([
    run((since) => ({ since })),
    run(() => ({})),
  ]);
  expect(calls).toEqual({ first: 12, second: 6, changes: 4 });
  expect(sum(size)).toBeLessThan((sum(before) * 2) / 3);
  // Read again, an item is less than half as long, and so is what changed in a project.
  expect(size.second).toBeLessThan(before.second / 2);
  expect(size.changes).toBeLessThan(before.changes / 2);
  // An agent that never says what it knows reads less as well.
  expect(sum(plain.size)).toBeLessThan((sum(before) * 2) / 3);
}, 30_000);

test("whatever happens between two looks, what is new makes the first one whole (B171)", async () => {
  const done = new Map<string, number>();
  let shorter = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const h = await harbour({ issues: 3 });
    const roll = dice(seed);
    const pick = <T>(from: readonly T[]) => from[Math.floor(roll() * from.length)] as T;
    const talk = discussionDesk(h.store);
    const items = () => workspace(h.get()).items;
    const open = (id: string, kind: string) =>
      (dispatched(id).requests as Reply[] | undefined)?.find(
        (r) => r.status === "open" && r.kind === kind,
      )?.id;
    const dispatched = (id: string) => h.agent("Looker", "inspect", { id }, false);
    const fields = (id: string, more: object) => {
      const item = items().get(id) as Reply;
      const kept = ["kind", "title", "description", "stage", "parent", "lane", "dependencies"];
      return {
        ...Object.fromEntries(kept.flatMap((k) => (k in item ? [[k, item[k]]] : []))),
        ...more,
      };
    };
    const needs: string[] = [];
    const topics: string[] = [];
    const wrote = (action: object, discussion: string | null = null) => {
      const requestId = uuid();
      const command = { projectId: h.projectId, requestId, discussion, action };
      const reply = talk({ type: "write", command } as never) as Reply;
      if (!reply.ok) throw Error(JSON.stringify(reply));
      return requestId;
    };
    const acts: Record<string, (id: string) => unknown> = {
      edit: (id) => h.owner({ type: "edit", id, fields: fields(id, { description: h.text(200) }) }),
      retitle: (id) => h.owner({ type: "edit", id, fields: fields(id, { title: h.text(30) }) }),
      comment: (id) => h.owner({ type: "comment", id, note: h.note() }),
      claim: (id) => h.agent("Builder", "claim", { id }),
      progress: (id) => h.agent("Builder", "progress", { id, note: h.note() }),
      task: (id) => h.agent("Builder", "task", { parent: id, title: h.text(30) }),
      closeTask: (id) => {
        const step = [...items().values()].find((i) => i.parent === id && i.kind === "Subtask");
        return h.owner({
          type: "edit",
          id: step?.id,
          fields: fields(step?.id ?? "", { stage: "Done" }),
        });
      },
      dropTask: (id) => {
        const step = [...items().values()].find((i) => i.parent === id && i.kind === "Subtask");
        const parent = pick(h.ids);
        return h.owner({ type: "edit", id: step?.id, fields: fields(step?.id ?? "", { parent }) });
      },
      decide: (id) =>
        h.agent("Builder", "decide", {
          ...{ id, question: h.text(60), why: h.text(200), default: "Wait" },
          options: [{ title: "Red" }, { title: "Blue" }],
        }),
      answer: (id) =>
        h.owner({
          ...{ type: "answer", id, request: open(id, "decide"), outcome: "answered", choice: 0 },
          ...{ note: h.text(100), decision: { id: uuid() } },
        }),
      review: (id) =>
        h.agent("Builder", "review", {
          ...{ id, note: h.note(), evidence: h.text(100), verification: h.text(100) },
          ...{ remaining: "Nothing", test: h.text(80), expected: "It runs" },
        }),
      giveBack: (id) =>
        h.owner({ type: "return", id, note: h.note(), request: open(id, "verify") }),
      close: (id) => h.owner({ type: "close", id, note: h.text(90), request: open(id, "verify") }),
      undo: () => {
        const answers = h
          .get()
          .history.filter((e) => ["answer", "return", "close"].includes(e.work?.type ?? ""));
        return h.owner({ type: "undo", event: answers.at(-1)?.revision });
      },
      need: () =>
        needs.push(
          h.owner({
            type: "requirement",
            fields: {
              ...{ title: h.text(40), statement: h.text(150) },
              criteria: [{ text: h.text(60) }, { text: h.text(60) }],
            },
          }),
        ),
      cite: (id) => h.owner({ type: "cite", id, add: [pick(needs)] }),
      uncite: (id) => h.owner({ type: "cite", id, remove: [pick(needs)] }),
      reword: () =>
        h.owner({ type: "requirement", id: pick(needs), fields: { statement: h.text(120) } }),
      check: () => {
        const id = pick(needs);
        const { wording } = requirements(h.get()).get(id) as Reply;
        return h.owner({
          ...{ type: "verify", requests: [], note: h.text(90) },
          requirements: [{ id, wording, met: false, unmet: [1] }],
        });
      },
      merge: (id) => {
        const { id: report } = h.agent("Tester", "issue", {
          ...{ title: h.text(40), scope: h.text(90), acceptance: h.text(60), dependencies: [] },
        });
        return h.owner({
          type: "triage",
          id: report,
          outcome: "merge",
          into: id,
          note: h.text(60),
        });
      },
      topic: (id) =>
        topics.push(
          wrote({
            ...{ type: "start", kind: "question", subject: h.text(40), body: h.text(150) },
            ...{ to: null, audience: "project", item: id },
          }),
        ),
      reply: () => wrote({ type: "reply", to: null, body: h.text(120) }, pick(topics)),
      move: (id) => wrote({ type: "move", item: pick([id, null]) }, pick(topics)),
      hold: (id) => h.owner({ type: "hold", id, reason: h.text(60) }),
      unhold: (id) => h.owner({ type: "unhold", id, note: h.text(60) }),
    };
    const known = new Map<string, { reply: Reply; revision: number }>();
    const names = Object.keys(acts);
    for (const name of names) done.set(name, done.get(name) ?? 0);
    try {
      for (let step = 0; step < 160; step++) {
        const [name, on] = [pick(names), pick(h.ids)];
        try {
          acts[name]?.(on);
          done.set(name, (done.get(name) ?? 0) + 1);
        } catch {
          // Hub refused it here, and it changes nothing.
        }
        if (roll() < 0.6) continue;
        const id = pick(h.ids);
        const had = known.get(id);
        // Mostly what the last look gave, now and then a revision from a later reply, or nothing.
        const how = roll();
        const since = how < 0.75 ? had?.revision : how < 0.9 ? h.get().revision : undefined;
        const reply = await h.ask("inspect", { id, ...(since ? { since } : {}) });
        const whole = await h.ask("inspect", { id });
        expect(reply.ok, JSON.stringify(reply)).toBe(true);
        expect("since" in reply).toBe(!!had && since !== undefined);
        const { activity, earlier, ...now } = learned(had?.reply, reply);
        const { activity: all, earlier: _, ...is } = lasting(whole);
        for (const list of ["requirements", "tasks", "requests", "alsoReported"])
          if (Array.isArray(is[list])) {
            // The latest ten requests are in a whole look, and an agent can know older ones.
            const has = new Set(is[list].map(named));
            now[list] = byName(now[list].filter((row: Reply) => has.has(named(row))));
            is[list] = byName(is[list]);
          }
        expect(now).toEqual(is);
        const from = reply.since ?? 0;
        expect(activity).toEqual(all.filter((n: Reply) => n.revision > from));
        expect(reply.leftOut?.includes("activity") ?? false).toBe(
          !!reply.since && h.get().history.some((e) => e.revision <= from && noted(e, id)),
        );
        if (earlier !== null) expect(earlier).toBeGreaterThan(from);
        if (reply.leftOut) shorter += JSON.stringify(whole).length - JSON.stringify(reply).length;
        known.set(id, { reply: { ...lasting(reply), ...now }, revision: reply.revision });
      }
    } finally {
      h.close();
    }
  }
  // Every kind of change happened, and most replies were much shorter for it.
  expect([...done].filter(([, n]) => n < 3)).toEqual([]);
  expect(shorter).toBeGreaterThan(100_000);
}, 60_000);
function noted(e: Reply, id: string) {
  return e.work?.item?.id === id && !!e.work.note;
}

test("a returned item gives the whole reason, however old it is, until it is handed in again (B171)", async () => {
  const h = await harbour({ issues: 1 });
  try {
    const id = h.ids[0] as string;
    const reason = `${h.text(3900)} END`;
    const hand = { evidence: "Log", verification: "Ran it", remaining: "Nothing", release: true };
    h.agent("Builder", "claim", { id });
    h.agent("Builder", "review", { id, note: "Finished", ...hand });
    h.owner({ type: "return", id, note: reason });
    const at = h.get().revision;
    for (let n = 0; n < 6; n++) h.owner({ type: "comment", id, note: h.text(300) });
    const waits = await h.ask("inspect", { id });
    expect(waits.activity.some((n: Reply) => n.revision === at)).toBe(false);
    expect(waits.returned).toMatchObject({ revision: at, by: "Owner", note: reason });
    expect(waits.returned.to.worker).toBe("Builder");
    // Also for one that knows all else, and once somebody has claimed it.
    const again = await h.ask("inspect", { id, since: waits.revision });
    expect(again.returned).toEqual(waits.returned);
    expect(again).not.toHaveProperty("toCorrect");
    h.agent("Builder", "claim", { id });
    const claimed = await h.ask("inspect", { id });
    expect(claimed).not.toHaveProperty("returned");
    expect(claimed.toCorrect).toEqual({ revision: at, by: "Owner", note: reason });
    const later = await h.ask("inspect", { id, since: claimed.revision });
    expect(later.toCorrect).toEqual(claimed.toCorrect);
    h.owner({ type: "comment", id, note: "Go on" });
    h.agent("Builder", "review", { id, note: "Corrected", ...hand });
    const handed = await h.ask("inspect", { id });
    for (const field of ["returned", "toCorrect"]) expect(handed).not.toHaveProperty(field);
  } finally {
    h.close();
  }
});

test("only a session that has read an item gets less of it, and it can ask for everything again (B171)", async () => {
  const h = await harbour({ issues: 2 });
  try {
    const id = h.ids[1] as string;
    const ask = (more: object = {}, how: object = {}) => h.ask("inspect", { id, ...more }, how);
    const first = await ask();
    for (const field of ["since", "leftOut", "toCorrect"]) expect(first).not.toHaveProperty(field);
    const nothing = await ask({ since: first.revision });
    expect(nothing).toMatchObject({
      ...{ since: first.revision, activity: [], earlier: null, title: first.title },
      ...{ level: first.level, levelSays: first.levelSays },
      leftOut: ["description", "requests", "activity"],
    });
    for (const field of ["description", "requests"]) expect(nothing).not.toHaveProperty(field);
    expect(JSON.stringify(nothing).length).toBeLessThan(1_500);

    // After its session was summarized it leaves `since` out.
    expect(lasting(await ask())).toEqual(lasting(first));
    // One that read nothing of it gets all of it, whatever it says: another session, or any after
    // a new start of Hub.
    const other = await ask({ since: first.revision }, { session: "s2" });
    expect(other).not.toHaveProperty("since");
    expect(other.description).toBe(first.description);
    expect(other.activity).toHaveLength(4);
    // One from the future, or from another reply, hides nothing.
    h.owner({ type: "comment", id, note: "Look at the valve" });
    const capped = await ask({ since: h.get().revision + 100 });
    expect(capped).toMatchObject({
      since: first.revision,
      activity: [{ note: "Look at the valve" }],
    });

    // Older notes come as before, or only those after what it knows.
    const older = await ask({ before: first.earlier });
    expect(older.activity.map((n: Reply) => n.revision)).toEqual([first.earlier - 1]);
    const from = h.get().revision;
    await ask();
    for (let n = 0; n < 6; n++) h.owner({ type: "comment", id, note: `Note ${n}` });
    const page = await ask({ since: from });
    expect(page.activity.map((n: Reply) => n.note)).toEqual([2, 3, 4, 5].map((n) => `Note ${n}`));
    const rest = await ask({ since: from, before: page.earlier });
    expect(rest.activity.map((n: Reply) => n.note)).toEqual(["Note 0", "Note 1"]);
    expect(rest.earlier).toBeNull();
  } finally {
    h.close();
  }
});

test("what was read in another catalog counts for nothing, nor what the runner looks at (B171)", async () => {
  const h = await harbour({ issues: 1 });
  try {
    const id = h.ids[0] as string;
    const p = h.get();
    const last = p.history.length - 1;
    gave("g/s", p, id);
    expect(knownFrom("g/s", p, id, p.revision)).toBe(p.revision);
    expect(knownFrom("g/s", p, id, 3)).toBe(3);
    for (const [who, of] of [
      ["g/t", id],
      ["g/s", "other"],
    ] as const)
      expect(knownFrom(who, p, of, p.revision)).toBeUndefined();
    // An older backup: other work was written since, up to the same revision.
    const history = p.history.map((e, n) =>
      n === last ? { ...e, at: "2020-01-01T00:00:00Z" } : e,
    );
    expect(knownFrom("g/s", { ...p, history }, id, p.revision)).toBeUndefined();
    const less = { ...p, revision: last, history: p.history.slice(0, last) };
    expect(knownFrom("g/s", less, id, last)).toBeUndefined();

    // The runner looks under the session of the agent it will start, which hasn't read it.
    const seen = await h.ask("inspect", { id }, { client: runnerClient });
    const agent = await h.ask("inspect", { id, since: seen.revision });
    expect(agent).not.toHaveProperty("since");
    expect(agent.description).toBe(seen.description);
  } finally {
    h.close();
  }
});

test("a note that is cut says how long it is, and one more call reads it whole (B171)", async () => {
  const h = await harbour({ issues: 1 });
  try {
    const id = h.ids[0] as string;
    const old = { client: { version: release, tools: toolsLevel - 1 } };
    const [first, second, third] = [`${h.text(1990)} END`, h.text(240), h.text(1800)];
    h.owner({ type: "comment", id, note: first });
    const at = h.get().revision;
    h.owner({ type: "comment", id, note: second });
    h.owner({ type: "comment", id, note: third });
    const need = h.owner({
      type: "requirement",
      fields: { title: "Dry", statement: "It stays dry" },
    });
    const why = `${h.text(1700)} END`;
    h.owner({ type: "requirement", id: need, state: "dropped", note: why });
    const dropped = h.get().revision;

    // The newest is as long as before. A few words more than 200 aren't worth a call.
    const notes = (await h.ask("inspect", { id })).activity.slice(-3);
    expect(notes[0]).toMatchObject({ revision: at, cut: true, length: first.length });
    expect(notes[0].note.length).toBeLessThanOrEqual(200);
    expect(notes[1]).toMatchObject({ note: second });
    expect(notes[1]).not.toHaveProperty("cut");
    expect(notes[2]).toMatchObject({ cut: true, length: third.length });
    expect(notes[2].note).toHaveLength(1500);
    expect((await h.ask("inspect", { id, revision: at })).note.note).toBe(first);

    const changes = async (since: number, how = {}) =>
      (await h.ask("project", { since }, how)).history as Reply[];
    for (const row of await changes(0)) expect(row.note?.length ?? 0).toBeLessThanOrEqual(250);
    const rows = await changes(at - 1);
    expect(rows[0]).toMatchObject({ revision: at, cut: true, length: first.length });
    expect(rows.at(-1)).toMatchObject({ revision: dropped, cut: true, length: why.length });
    expect((await h.ask("project", { revision: at })).change).toMatchObject({ id, note: first });
    const { change } = await h.ask("project", { revision: dropped });
    expect(change).toMatchObject({ key: "HB-R1", state: "dropped", note: why });
    expect(change).not.toHaveProperty("cut");
    expect(await h.ask("project", { revision: 9999 })).toMatchObject({
      ...{ ok: false, reason: "unavailable" },
      why: "The project has no change with that revision.",
    });

    // The whole project as well, but not in the catalog.
    const { project } = await h.ask("project");
    const { note, cut, length } = project.history[at - 1].work;
    expect({ note: note.length <= 200, cut, length }).toEqual({
      ...{ note: true, cut: true },
      length: first.length,
    });
    expect(h.get().history[at - 1]?.work).toMatchObject({ note: first });

    // An older connector has no way to read the note of a requirement whole, so it gets as much of
    // it as before. That of an item it can read with `inspect`.
    const told = await changes(at - 1, old);
    expect(told[0]?.note.length).toBeLessThanOrEqual(200);
    expect(told.at(-1)?.note).toHaveLength(1500);
    const whole = (await h.ask("project", {}, old)).project.history;
    expect(whole[at - 1].work.note.length).toBeLessThanOrEqual(200);
    expect(whole[dropped - 1].work.note).toBe(why);
  } finally {
    h.close();
  }
});
