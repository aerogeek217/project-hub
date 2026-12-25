import { expect, test } from "vitest";
import { discussionDesk } from "../packages/core/discussionDesk";
import { isOver, messageLinks, readDiscussion } from "../packages/core/discussions";
import { spotOf } from "../packages/core/issueTalk";
import { at, bench, iso, type Reply, setClock, uuid } from "./timed";

/*
 * Whatever is written on an issue, in whatever order, whoever works on it hears each message once,
 * and hears it with the next report (B150, W28). Made-up writes, handovers, moves and reads by
 * others of the same name, from fixed seeds, so a failure comes again.
 */
setClock();
const dice = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const [x, y, other] = ["Builder/x", "Builder/y", "Other/o"] as const;
type Session = typeof x | typeof y | typeof other;

test("each message on an issue reaches whoever works on it once, with the next report (B150)", async () => {
  let checked = 0;
  const seeds = Number(process.env.TALK_SEEDS ?? 60);
  for (let seed = 1; seed <= seeds; seed++) {
    const random = dice(seed * 7919);
    const pick = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)] as T;
    const b = await bench();
    const { p, ask, store, get } = b;
    const [id, two] = [b.issue("Rear cover"), b.issue("Front cover")];
    let now = 0;
    let holder: { who: Session; since: string } | undefined;
    const log: string[] = [];
    const note = (text: string) => log.push(`${now} ${text}`);
    /** What each session was given whole, and how often it was told with a report. */
    const given = new Map<Session, Map<string, number>>(
      [x, y, other].map((who) => [who, new Map()]),
    );
    /** How far a topic was when a session was last given something of it. */
    const reached = new Map<string, number>();
    const topic = (one: string) => readDiscussion(store.discussions(p, one)[0] as never);
    const read = (who: Session, ids: string[]) => {
      for (const one of ids) {
        given.get(who)?.set(one, given.get(who)?.get(one) ?? 0);
        const its = store.discussionWith(one) as string;
        reached.set(`${who} ${its}`, topic(its).revision);
      }
    };
    const inRows = (rows: Reply[] = []) =>
      rows.flatMap((row) => [
        ...(row.message && row.body !== undefined ? [row.message.id] : []),
        ...(row.also ?? []).map((one: Reply) => one.id),
      ]);
    const tell = (who: Session, reply: Reply) => {
      expect(reply.ok, JSON.stringify(reply)).toBe(true);
      expect(JSON.stringify(reply.said ?? []).length).toBeLessThanOrEqual(4000);
      const had = given.get(who) as Map<string, number>;
      for (const row of reply.said ?? []) {
        const { moved, messages } = topic(row.discussion);
        const told = moved && (reached.get(`${who} ${row.discussion}`) ?? 0) >= moved.revision;
        for (const one of inRows([row])) {
          const why = `told again: seed ${seed}\n${log.join("\n")}`;
          expect(had.has(one), why).toBe(false);
          // What a move brought comes in one row, and never after that.
          const here = spotOf(get(p), { about: id })?.has(
            messages.find((m) => m.id === one)?.on ?? null,
          );
          if (told) expect(here, why).toBe(true);
        }
      }
      for (const one of inRows(reply.said)) {
        read(who, [one]);
        had.set(one, 1);
      }
    };
    const act = (who: string, action: object, discussion: string | null = null) => {
      if (who !== "Owner")
        return ask(p, who, "discuss", { ...(discussion ? { discussion } : {}), action });
      const command = { requestId: uuid(), projectId: p, discussion, action };
      const result = discussionDesk(store as never)({ type: "write", command });
      return { ...result, discussion: discussion ?? command.requestId } as Reply;
    };
    const topics: string[] = [];
    for (let step = 0; step < 45; step++) {
      at(++now);
      const roll = random();
      const word = `m${now}`;
      if (roll < 0.22) {
        const who = pick(["Owner", "App/one", y]);
        const to = pick([undefined, undefined, "Other", "Builder"]);
        const item = pick([id, id, id, two]);
        const more = {
          ...pick([{}, { kind: "question" }]),
          ...(to ? { to: { kind: "Agent", name: to } } : {}),
        };
        const start = { type: "start", item, body: pick([word, `@Builder ${word}`]), ...more };
        topics.push(act(who, start).discussion);
        note(`${who} starts ${JSON.stringify(more)} on ${item === id ? "it" : "another"}`);
      } else if (roll < 0.5 && topics.length) {
        const one = pick(topics);
        const who = pick(["Owner", "App/one", x, y, other]);
        const d = topic(one);
        const ends = random() < 0.15 && d.kind !== "update";
        const seen = who === "Owner" ? { seen: d.revision } : {};
        const answer = ends ? { answer: true, ...seen } : {};
        const { ok } = act(who, { type: "reply", to: null, body: word, ...answer }, one);
        note(`${who} replies ${word}${ends ? " as the answer" : ""} to ${d.subject} ${ok}`);
      } else if (roll < 0.56 && topics.length) {
        const one = pick(topics);
        const d = topic(one);
        const last = d.resolution;
        const action =
          d.kind === "update" || !last
            ? { type: "resolve", text: word, rationale: "So", seen: d.revision }
            : { type: "reopen", resolution: last.id, reason: word };
        const { ok } = act("Owner", action, one);
        note(`the owner: ${action.type} ${d.subject} ${ok}`);
      } else if (roll < 0.64 && topics.length) {
        const one = pick(topics);
        const { ok } = act("Lead/l", { type: "move", item: pick([id, id, two, null]) }, one);
        note(`moved ${topic(one).subject} ${ok}`);
      } else if (roll < 0.72) {
        // One of the same name reads, and whoever works on it reads as well.
        const who = pick([x, y, other]);
        if (random() < 0.5) {
          const { talk } = ask(p, who, "inspect", { id });
          const whole = [...(talk?.open ?? []), ...(talk?.latest ?? [])].filter((l) => !l.cut);
          read(
            who,
            whole.map((l: Reply) => messageLinks(l.link)[0]?.message ?? ""),
          );
          note(`${who} inspects`);
        } else {
          read(who, inRows(ask(p, who, "feed", { mine: true }).discussions));
          note(`${who} reads its feed`);
        }
      } else if (roll < 0.8 && holder) {
        ask(p, holder.who, "release", { id });
        note(`${holder.who} lets it go`);
        holder = undefined;
      } else {
        let reply: Reply;
        if (!holder) {
          holder = { who: pick([x, x, y, other]), since: iso(now) };
          note(`${holder.who} takes it`);
          reply = ask(p, holder.who, "claim", { id });
        } else reply = ask(p, holder.who, "progress", { id, note: "On" });
        const { who, since } = holder;
        const before = given.get(who) as Map<string, number>;
        const had = new Set(before.keys());
        tell(who, reply);
        note(`${who} hears ${JSON.stringify(inRows(reply.said).length)} ${reply.moreSaid ?? ""}`);
        const all = !reply.moreSaid && !(reply.said ?? []).some((r: Reply) => r.unread);
        let more = reply;
        for (let n = 0; more.said; n++) {
          // Each report brings something new, so it comes to an end.
          expect(n, `seed ${seed}: ${JSON.stringify(more.said)}\n${log.join("\n")}`).toBeLessThan(
            60,
          );
          more = ask(p, who, "progress", { id, note: "On" });
          tell(who, more);
        }
        for (const entries of store.discussions(p)) {
          const d = readDiscussion(entries);
          const spot = spotOf(get(p), d);
          if (spot?.item.id !== id) continue;
          const came = d.moved;
          for (const m of d.messages) {
            const [name, session] = who.split("/");
            const { by } = m;
            if (by.kind === "Agent" && by.name === name && by.session === session) continue;
            const forOthers = d.to && !(d.to.kind === "Agent" && d.to.name === name);
            if (m.id === d.id && d.kind !== "update" && forOthers) continue;
            // An outcome ends what was said before it, but the question that is asked again.
            const asked = m.id === d.id && d.state === "open" && !d.answered;
            if (!asked && d.resolutions.some((r) => r.revision > m.revision)) continue;
            // What was settled before it came, or elsewhere, is no news.
            const here = spot.has(m.on);
            if (isOver(d) && (m.at < since || !here)) continue;
            checked++;
            const why = `seed ${seed}: ${who} never got ${m.body}\n${log.join("\n")}`;
            // What a move brought there is told once, in one row, as far as it fits.
            if (!here && came) {
              const had = before.has(m.id) || (reached.get(`${who} ${d.id}`) ?? 0) >= came.revision;
              expect(had, why).toBe(true);
              continue;
            }
            expect(before.has(m.id), why).toBe(true);
            // It came with this report, and not only with a later one.
            if (all && !had.has(m.id)) expect(before.get(m.id), why).toBe(1);
          }
        }
      }
    }
    store.close();
  }
  // The dice reach what they are for.
  expect(checked).toBeGreaterThan(seeds * 40);
}, 600_000);
