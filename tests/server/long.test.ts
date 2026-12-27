import { expect, test } from "vitest";
import { Log } from "../../apps/server/log";
import { ProjectStore } from "../../apps/server/project";
import { event } from "../../packages/contracts";
import { format } from "../../packages/contracts/format";
import { defaults } from "../../packages/contracts/preferences";
import type { Standing } from "../../packages/contracts/server";
import { longLog } from "../fixtures/long-log";
import { packed } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/*
 * How much of the storage a long project uses (B102), since Cloudflare counts every row that is
 * read or written, and has room for little in memory. The numbers are of rows and never of time.
 */
const { p } = longLog({ issues: 200, entries: 6_000, topics: 0 });
const texts = p.history.map((entry) => JSON.stringify(event.parse(entry)));

test.each(parts)("a long project costs few rows over %s", { timeout: 60_000 }, (_, make) => {
  const storage = make();
  const store = new ProjectStore(storage, p.id);
  const spent = (run: () => unknown) => {
    const { read, written } = storage.used;
    run();
    return { read: storage.used.read - read, written: storage.used.written - written };
  };
  const copy = spent(() => {
    for (let i = 0; i < texts.length; i += 2_000)
      expect(store.copy(i + 1, packed(texts.slice(i, i + 2_000)), format).ok).toBe(true);
  });
  // A row has up to 64 entries of the history or 256 of the state, so it is far less than one each.
  expect(copy.written).toBeLessThan(texts.length / 20);
  const { revision, chain } = store.look() as Standing;
  store.finish({ revision, chain, settings: { lists: defaults() } });

  // The first call after the server let go of it reads the state, and no row of the history.
  const again = new ProjectStore(storage, p.id);
  const agent = { key: "k", name: "Builder", level: "work" as const };
  const ask = (operation: string, payload: object) => {
    const call = { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload };
    return JSON.parse(again.ask(agent, { session: "s", call }));
  };
  const first = spent(() => expect(ask("list", {}).ok).toBe(true));
  expect(first.read).toBeLessThan(texts.length / 100);
  expect(first.written).toBe(0);
  // Once it is in memory, looking at it costs next to nothing.
  expect(spent(() => ask("list", {})).read).toBeLessThan(10);

  // A write costs the same however long the history is: the head, one row of each and the request.
  const { items } = ask("next", {});
  const all = items.length ? items : ask("list", {}).items;
  let now = again.look()?.revision ?? 0;
  const wrote = spent(() => {
    const change = {
      ...{ projectId: p.id, requestId: crypto.randomUUID(), expectedRevision: now },
      action: { type: "comment", id: all[0].id, note: "Use oak." },
    };
    expect(again.change(change)).toMatchObject({ ok: true });
  });
  expect(wrote.written).toBeLessThan(8);
  expect(wrote.read).toBeLessThan(20);
  now++;
  expect(again.look()?.revision).toBe(now);

  // What is new for a computer is one row or two.
  expect(spent(() => again.after(now - 1, format)).read).toBeLessThan(8);
});

test("the text of old notes isn't in what is kept in memory", { timeout: 60_000 }, () => {
  const [[, make]] = parts as [(typeof parts)[number]];
  const log = new Log(make());
  const note = "Every hinge was looked at, one by one. ".repeat(12).trim();
  const [first = ""] = texts;
  const { after, at } = JSON.parse(first);
  const id = crypto.randomUUID();
  const issue = {
    ...{ id, kind: "Issue", title: "Door", description: "", stage: "Doing", dependencies: [] },
    ...{ retests: [], lane: "Now", parent: null, lease: null },
  };
  const many = Array.from({ length: 2_500 }, (_, i) =>
    JSON.stringify(
      event.parse({
        ...{ revision: i + 2, before: after, after, at, actor: "Agent", agent: "Builder" },
        work: {
          type: i ? "progress" : "create",
          item: { ...issue, revision: i + 2 },
          ...(i ? { note: `${i} ${note}` } : {}),
        },
      }),
    ),
  );
  let head = log.begin(format);
  head = log.take(head, packed([first, ...many]));
  const history = log.read(head);
  const starts = history.filter(({ work }) => {
    const said = (work as { note?: unknown } | undefined)?.note;
    // Kept as it is, or with a way to read it.
    return typeof said === "string" || (said && Object.hasOwn(said, "start"));
  });
  expect(starts.length).toBeLessThanOrEqual(1_000);
  expect(history).toHaveLength(2_501);
});
