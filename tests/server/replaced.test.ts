import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { stored } from "../../apps/server/limits";
import { words } from "../../apps/server/project";
import type { Storage } from "../../apps/server/storage";
import { format } from "../../packages/contracts/format";
import type { Reached } from "../../packages/contracts/sync";
import { newComputerKey } from "../../packages/platform/signing";
import { type Cloud, cloud, good } from "./fixtures/cloud";
import { computer, onTop } from "./fixtures/computer";
import { type Original, original, packed } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/*
 * A computer sends its version of a project in place of the one on the server (B106, S09, ADR 0100).
 * Until all of it is there the project goes on as it was, and it stays so when the rest never comes.
 */
describe.each(parts)("a copy that takes the place of another, over %s", (_, make) => {
  let from: Original;
  let server: Cloud;
  let door: string;
  /** What the storage says it has on top of what it really has. */
  let more = 0;
  /** The same for what is there of a copy on its way. */
  let aside = 0;
  const laptop = computer(newComputerKey());
  const sized = (): Storage => {
    const at = make();
    return {
      used: at.used,
      run: (sql, ...values) => at.run(sql, ...values),
      once: (write) => at.once(write),
      empties: () => at.empties(),
      get size() {
        const sql = "SELECT 1 FROM sqlite_master WHERE name='next_history'";
        const isThere = aside > 0 && at.run(sql).length > 0;
        return at.size + more + (isThere ? aside : 0);
      },
    };
  };
  beforeEach(async () => {
    [more, aside] = [0, 0];
    from = await original();
    door = from.issue("Door", { stage: "To do" });
    server = await cloud(sized);
    await server.joins(laptop, "Laptop");
    good(await server.signed("POST", "/v1/computers/approve", { key: laptop.key, name: "Laptop" }));
    await server.copies(from);
  });
  afterEach(() => {
    vi.useRealTimers();
    from.close();
    expect(server.failures).toEqual([]);
  });
  type Had = Awaited<ReturnType<Cloud["reads"]>>;
  const path = () => `/v1/projects/${from.id}`;
  const seen = (at: Pick<Reached, "revision" | "said">, id: string) =>
    `&instead=${id}&seen=${at.revision}&seenSaid=${at.said}`;
  /** The first part of what the server had, as the version of that computer. */
  const begins = (had: Had, entries = had.entries, first = entries) =>
    server.signed(
      "PUT",
      `${path()}/copy?from=1&format=${format}${seen(had.at, had.at.copy.id)}`,
      new Uint8Array(packed(first)),
    );
  const next = (n: number) => ({ id: crypto.randomUUID(), n });
  async function ends(had: Had, as: { id: string; n: number }, by = server.me) {
    const wrote = had.written.map((one) => JSON.stringify({ ...one, of: had.copy.of }));
    const signed = `${path()}/copy?from=1&format=${format}&what=written`;
    good(await server.signed("PUT", signed, new Uint8Array(packed(wrote)), by));
    const end = by.ends(from.id, had.entries, had.messages, [], as);
    return server.signed("POST", `${path()}/copied`, end, by);
  }
  const says = (note: string) =>
    server.does(from.id, server.owner(from.id, { type: "comment", id: door, note }).change);

  test("everybody goes on with the one that is there until the end of the new one", async () => {
    const agent = await server.agent({ projects: [from.id] });
    const had = await server.reads(from.id);
    good(await begins(had, had.entries, had.entries.slice(0, 1)));
    expect(await server.reads(from.id)).toEqual(had);
    expect(server.lists(from.id)).toMatchObject({ copy: had.at.copy.id });
    good(await says("From the laptop"));
    good(await agent.writes("claim", { id: door }));
    const now = await server.reads(from.id);
    expect(now.entries).toHaveLength(had.entries.length + 2);
    // Also after the host let go of it, and for a computer that never saw it before.
    server.cold();
    expect(await server.reads(from.id, laptop)).toEqual(now);
    // The rest comes, but the computer that sends it has never seen what was written since.
    const rest = `${path()}/copy?from=2&format=${format}`;
    good(await server.signed("PUT", rest, new Uint8Array(packed(had.entries.slice(1)))));
    const late = await ends(had, next(had.at.copy.n + 1));
    expect(late).toMatchObject({ status: 409, reason: "moved", why: words.moved });
    expect(await server.reads(from.id)).toEqual(now);
    // It begins again on top of that.
    good(await begins(now));
    good(await ends(now, next(now.at.copy.n + 1)));
    expect((await server.reads(from.id)).entries).toEqual(now.entries);
    good(await says("On the new one"));
  });

  test("another computer that took the project to itself meanwhile keeps it", async () => {
    const had = await server.reads(from.id);
    good(await begins(had));
    const move = { type: "away", at: onTop(had.at, []) };
    good(await server.signed("POST", `${path()}/moves`, move, laptop));
    expect(await ends(had, next(had.at.copy.n + 1))).toMatchObject({ ok: false, reason: "away" });
    expect((await server.reads(from.id)).entries).toEqual(had.entries);
    expect(server.lists(from.id)?.home?.name).toBe("Laptop");
  });

  test("the owner stops it, and only what came of it goes", async () => {
    const had = await server.reads(from.id);
    const tables = () =>
      server
        .storage(from.id)
        .run("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
        .map(({ name }) => name);
    const before = tables();
    // There is nothing to stop yet, and the complete one isn't stopped this way.
    expect(await server.signed("DELETE", `${path()}/copy`)).toMatchObject({ reason: "there" });
    good(await begins(had));
    expect(tables().length).toBeGreaterThan(before.length);
    good(await server.signed("DELETE", `${path()}/copy`));
    expect(tables()).toEqual(before);
    expect(await server.reads(from.id)).toEqual(had);
    expect(await ends(had, next(had.at.copy.n + 1)).catch(() => "refused")).toBe("refused");
    // The way that takes a whole project away stays closed to it as well.
    good(await begins(had));
    expect(await server.signed("DELETE", path())).toMatchObject({ status: 409, reason: "moved" });
    expect(await server.reads(from.id)).toEqual(had);
  });

  test("one whose rest never comes is gone after a day, and another can begin at any time", async () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
    const had = await server.reads(from.id);
    good(await begins(had, had.entries, had.entries.slice(0, 1)));
    const beside = () =>
      server.storage(from.id).run("SELECT 1 FROM sqlite_master WHERE name LIKE 'next_%'").length;
    expect(beside()).toBeGreaterThan(0);
    // Another computer doesn't have to wait for that.
    const other = `${path()}/copy?from=1&format=${format}${seen(had.at, had.at.copy.id)}`;
    good(await server.signed("PUT", other, new Uint8Array(packed(had.entries)), laptop));
    good(await ends(had, next(had.at.copy.n + 1), laptop));
    expect(beside()).toBe(0);
    const now = await server.reads(from.id);
    good(await begins(now));
    vi.setSystemTime(Date.now() + 25 * 60 * 60_000);
    // The server compares some projects with its list each half hour, and sees it then.
    good(await server.signed("POST", "/v1/news", {}, laptop));
    expect(beside()).toBe(0);
    expect(await server.reads(from.id)).toEqual(now);
  });

  test("what comes of it takes no room from the one that is there, and one that is too large ends", async () => {
    const had = await server.reads(from.id);
    const long = [...had.entries];
    good(await begins(had, long));
    more = stored.bytes.all - server.storage(from.id).size + 1;
    // Together they're over it, and the project alone isn't.
    good(await says("There's still room"));
    const now = await server.reads(from.id);
    good(await server.signed("DELETE", `${path()}/copy`));
    [more, aside] = [0, stored.bytes.copy + 1];
    expect(await begins(now)).toMatchObject({ status: 507, reason: "full" });
    aside = 0;
    expect(await server.reads(from.id)).toEqual(now);
    good(await says("And it goes on"));
  });

  test("its number can be far above the one before, as after the server was put back", async () => {
    const back = server.keeps(from.id);
    let had = await server.reads(from.id);
    const first = had.at.copy.n;
    for (let n = 1; n < 4; n++) {
      good(await begins(had));
      good(await ends(had, next(first + n)));
      had = await server.reads(from.id);
    }
    back();
    const old = await server.reads(from.id);
    expect(old.at.copy.n).toBe(first);
    good(await begins(old));
    good(await ends(old, next(first + 4)));
    expect((await server.reads(from.id)).at.copy.n).toBe(first + 4);
  });
});
