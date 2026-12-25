import { expect, test } from "vitest";
import { discussionDesk } from "../packages/core/discussionDesk";
import {
  type Discussion,
  isOver,
  readDiscussion,
  reopeningsIn,
} from "../packages/core/discussions";
import { spotOf } from "../packages/core/issueTalk";
import { at, bench, type Reply, setClock, uuid } from "./timed";

/*
 * Whatever is written on an issue, in whatever order, whoever works there hears it with the next
 * report, once, and never misses a word of the owner's (B150, W28). Made-up writes, handovers,
 * steps, moves and reads by others of the same name, from fixed seeds, so a failure comes again.
 */
setClock();
const dice = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const [x, y, other] = ["Builder/x", "Builder/y", "Other/o"] as const;
type Session = typeof x | typeof y | typeof other;
/** Everything that somebody said in a topic, in order. Each text is there once. */
const saidIn = (d: Discussion) =>
  [
    ...d.messages.map((m) => ({ ...m, text: m.body, is: "message" as const })),
    ...d.resolutions.map((r) => ({ ...r, is: "outcome" as const })),
    ...reopeningsIn(d).map((r) => ({ ...r, text: r.reason, is: "reopened" as const })),
  ].sort((a, b) => a.revision - b.revision);

test("each word on an issue reaches whoever works there once, with the next report (B150)", async () => {
  let checked = 0;
  let owners = 0;
  const seeds = Number(process.env.TALK_SEEDS ?? 60);
  const from = Number(process.env.TALK_FROM ?? 1);
  for (let seed = from; seed < from + seeds; seed++) {
    const random = dice(seed * 7919);
    const pick = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)] as T;
    const b = await bench();
    const { p, ask, store, get } = b;
    const [id, two] = [b.issue("Rear cover"), b.issue("Front cover")];
    ask(p, x, "claim", { id });
    const step = ask(p, x, "task", { parent: id, title: "Measure" }).id as string;
    ask(p, x, "release", { id });
    let now = 0;
    const log: string[] = [];
    const why = (text: string) => `${text}: seed ${seed}\n${log.join("\n")}`;
    const note = (text: string) => log.push(`${now} ${text}`);
    /** What each session was given, by the text, and whether a report told it. */
    const given = new Map<Session, Map<string, boolean>>(
      [x, y, other].map((who) => [who, new Map()]),
    );
    const topic = (one: string) => readDiscussion(store.discussions(p, one)[0] as never);
    const isHere = (d: Discussion) => spotOf(get(p), d)?.item.id === id;
    const own = (who: string, { by }: { by: Discussion["by"] }) =>
      by.kind === "Agent" && `${by.name}/${by.session}` === who;
    const inRows = (rows: Reply[] = []) =>
      rows
        .flatMap((row) => [row, ...(row.also ?? [])])
        .flatMap((one) => [
          ...(one.body === undefined ? [] : [one.body as string]),
          ...(one.reopened ? [one.reopened.reason as string] : []),
        ]);
    const read = (who: Session, texts: string[]) => {
      for (const text of texts) if (!given.get(who)?.has(text)) given.get(who)?.set(text, false);
    };
    const tell = (who: Session, reply: Reply) => {
      expect(reply.ok, why(JSON.stringify(reply))).toBe(true);
      expect(JSON.stringify(reply.said ?? []).length).toBeLessThanOrEqual(4000);
      const had = given.get(who) as Map<string, boolean>;
      for (const row of reply.said ?? []) {
        const d = topic(row.discussion);
        // That it left is said of what it was told of, and nothing else is told of what is elsewhere.
        expect(row.kind === "moved" || isHere(d), why("from elsewhere")).toBe(true);
        for (const text of inRows([row])) {
          expect(had.has(text), why(`${text} again`)).toBe(false);
          // What agents settled between them is no news to one who knew nothing of it.
          const one = saidIn(d).find((e) => e.text === text);
          if (!one || !isOver(d) || one.by.kind === "Owner") continue;
          const knew = saidIn(d).some(
            (e) =>
              e.revision < one.revision &&
              (e.by.kind === "Owner" ||
                own(who, e) ||
                had.has(e.text) ||
                inRows([row]).includes(e.text)),
          );
          const asked = d.by.kind === "Agent" && d.by.name === who.split("/")[0];
          expect(knew || asked, why(`${text} was settled between agents`)).toBe(true);
        }
      }
      for (const text of inRows(reply.said)) had.set(text, true);
    };
    const act = (who: string, action: object, discussion: string | null = null) => {
      if (who !== "Owner")
        return ask(p, who, "discuss", { ...(discussion ? { discussion } : {}), action });
      const command = { requestId: uuid(), projectId: p, discussion, action };
      const result = discussionDesk(store as never)({ type: "write", command });
      return { ...result, discussion: discussion ?? command.requestId } as Reply;
    };
    const topics: string[] = [];
    for (let turn = 0; turn < 50; turn++) {
      at(++now);
      const roll = random();
      const word = `m${now}`;
      if (roll < 0.22) {
        const who = pick(["Owner", "App/one", y]);
        const to = pick([undefined, undefined, "Other", "Builder"]);
        const item = pick([id, id, id, two, step]);
        const more = {
          ...pick([{}, { kind: "question" }]),
          ...(to ? { to: { kind: "Agent", name: to } } : {}),
        };
        const start = { type: "start", item, body: pick([word, `@Builder ${word}`]), ...more };
        topics.push(act(who, start).discussion);
        note(`${who} starts ${JSON.stringify(more)} on ${item === two ? "another" : "it"}`);
      } else if (roll < 0.48 && topics.length) {
        const one = pick(topics);
        const who = pick(["Owner", "Owner", "App/one", x, y, other]);
        const d = topic(one);
        const ends = random() < 0.15 && d.kind !== "update";
        const seen = who === "Owner" ? { seen: d.revision } : {};
        const answer = ends ? { answer: true, ...seen } : {};
        const { ok } = act(who, { type: "reply", to: null, body: word, ...answer }, one);
        note(`${who} replies ${word}${ends ? " as the answer" : ""} to ${d.subject} ${ok}`);
      } else if (roll < 0.58 && topics.length) {
        const one = pick(topics);
        const d = topic(one);
        const last = d.resolution;
        const action =
          d.kind === "update" || !last
            ? { type: "resolve", text: word, rationale: "So", seen: d.revision }
            : { type: "reopen", resolution: last.id, reason: word };
        const asked = d.by.kind === "Agent" ? `${d.by.name}/${d.by.session}` : "Owner";
        const who = pick(["Owner", asked]);
        note(`${who}: ${action.type} ${d.subject} ${act(who, action, one).ok}`);
      } else if (roll < 0.66 && topics.length) {
        const one = pick(topics);
        const who = pick(["Owner", "Lead/l", "Lead/l"]);
        const { ok } = act(who, { type: "move", item: pick([id, id, two, null]) }, one);
        note(`${who} moves ${topic(one).subject} ${ok}`);
      } else if (roll < 0.72) {
        // One of the same name reads, and whoever works on it reads as well.
        const who = pick([x, y, other]);
        if (random() < 0.5) {
          const { talk } = ask(p, who, "inspect", { id });
          read(who, inRows([...(talk?.open ?? []), ...(talk?.latest ?? [])]));
          note(`${who} inspects`);
        } else {
          read(who, inRows(ask(p, who, "feed", { mine: true }).discussions));
          note(`${who} reads its feed`);
        }
      } else if (roll < 0.78) {
        const work = pick([id, step]);
        const has = [x, y, other].find((who) => ask(p, who, "release", { id: work }).ok);
        if (has) note(`${has} lets ${work === id ? "it" : "the step"} go`);
      } else {
        const work = pick([id, id, step]);
        const report = (who: Session) => ask(p, who, "progress", { id: work, note: "On" });
        let reply: Reply | undefined;
        let who = [x, y, other].find((one) => {
          reply = report(one);
          return reply.ok;
        });
        if (!who || !reply?.ok) {
          who = pick([x, x, y, other]);
          reply = ask(p, who, "claim", { id: work });
          note(`${who} takes ${work === id ? "it" : "the step"} ${reply.ok}`);
          if (!reply.ok) continue;
        }
        const had = given.get(who) as Map<string, boolean>;
        const before = new Set(had.keys());
        tell(who, reply);
        note(`${who} hears ${JSON.stringify(inRows(reply.said))} ${reply.moreSaid ?? ""}`);
        const all = !reply.moreSaid && !(reply.said ?? []).some((r: Reply) => r.unread);
        const first = new Set(had.keys());
        for (let n = 0, more = reply; more.said; n++) {
          // Each report brings something new, so it comes to an end.
          expect(n, why(JSON.stringify(more.said))).toBeLessThan(60);
          more = report(who);
          tell(who, more);
        }
        for (const entries of store.discussions(p)) {
          const d = readDiscussion(entries);
          const spot = spotOf(get(p), d);
          if (spot?.item.id !== id) continue;
          const last = d.resolutions.at(-1);
          const said = saidIn(d);
          for (const e of said) {
            if (own(who, e)) continue;
            const text = `${who} never got ${e.text}`;
            if (e.by.kind !== "Owner") {
              // The question that is asked again isn't over with the outcome from before.
              const asked = e.revision === 1 && d.state === "open" && !d.answered;
              if (e.is === "message" && !asked && last && last.revision > e.revision) continue;
              if (e.is === "outcome" && (e.id !== last?.id || last.ended)) continue;
              // Whoever got the question since then may know by that.
              if (e.is === "reopened") continue;
              const forOthers = d.to && !(d.to.kind === "Agent" && d.to.name === who.split("/")[0]);
              if (e.revision === 1 && d.kind !== "update" && forOthers) continue;
              const knew = said.some(
                (o) =>
                  o.revision < e.revision &&
                  (o.by.kind === "Owner" || own(who, o) || had.has(o.text)),
              );
              if (isOver(d) && !knew) continue;
              // What a move brought there comes in one row, as far as it fits.
              if (!spot.has(e.on)) {
                expect(
                  said.some((o) => own(who, o) || had.has(o.text)),
                  why(text),
                ).toBe(true);
                continue;
              }
            } else owners++;
            checked++;
            expect(had.has(e.text), why(text)).toBe(true);
            // It came with this report, and not only with a later one.
            if (all && !before.has(e.text)) expect(first.has(e.text), why(text)).toBe(true);
          }
        }
      }
    }
    store.close();
  }
  // The dice reach what they are for.
  expect(checked).toBeGreaterThan(seeds * 40);
  expect(owners).toBeGreaterThan(seeds * 15);
}, 600_000);
