import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { sealOf } from "../../apps/server/log";
import { Meter } from "../../apps/server/meter";
import { ProjectStore } from "../../apps/server/project";
import type { Storage } from "../../apps/server/storage";
import { Talk } from "../../apps/server/talk";
import { type Cloud, cloud, good, type Reply } from "./fixtures/cloud";
import { shared } from "./fixtures/computer";
import { everyTool } from "./fixtures/everyTool";
import { busy, type Original } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/** No call looks through a table that grows with the project (PH-19, B102, ADR 0094). */
describe.each(parts)("the statements of the server, over %s", (_, make) => {
  let from: Original;
  let server: Cloud;
  /** Every statement that ran, by what is in the storage that it ran on. */
  let ran: Map<string, Storage>;
  const watched = (): Storage => {
    const at = make();
    return {
      ...{ used: at.used, once: (write) => at.once(write), empties: () => at.empties() },
      get size() {
        return at.size;
      },
      run(sql, ...values) {
        ran.set(sql, at);
        return at.run(sql, ...values);
      },
    };
  };
  beforeEach(async () => {
    ran = new Map();
    from = await busy();
    server = await cloud(watched);
    await server.copies(from);
  });
  afterEach(() => {
    from.close();
    expect(server.failures).toEqual([]);
  });
  const crew = async () => {
    const of = (name: string, level: "work" | "coordinate") =>
      server.agent({ name, level, projects: [from.id] });
    return { builder: await of("Builder", "work"), lead: await of("Lead", "coordinate") };
  };
  /** Whether SQLite looks through a whole table for it, and not only for its last row. */
  const scans = (sql: string, at: Storage) =>
    at
      .run(`EXPLAIN QUERY PLAN ${sql}`, ...Array(sql.split("?").length - 1).fill(null))
      .filter(({ detail }) => String(detail).startsWith("SCAN"))
      .filter(() => !(/ORDER BY \w+ DESC LIMIT 1$/.test(sql.trim()) && !/WHERE/.test(sql)));

  test("each finds its rows by an index", async () => {
    const agents = await crew();
    ran = new Map();
    const run = async (_name: string, call: () => Promise<Reply>) => good(await call());
    await everyTool(agents, run);
    server.restart();
    good(await agents.lead("feed"));
    const all = [...ran].filter(([sql]) => /^\s*(SELECT|INSERT|UPDATE|DELETE)/i.test(sql));
    expect(all.length).toBeGreaterThan(20);
    // What tables there are is a short list, and so is that of the computers, read once.
    const short = /FROM (sqlite_master|there)/;
    const wide = all.filter(([sql, at]) => !short.test(sql) && scans(sql, at).length);
    expect(wide.map(([sql]) => sql)).toEqual([]);
    // It does see one that isn't so.
    const [, at] = all.find(([sql]) => sql.includes("FROM sent")) ?? [];
    expect(scans("SELECT * FROM sent WHERE digest=?", at as Storage)).toHaveLength(1);
  });

  test("a project whose messages were a row each is packed once, and says the same", async () => {
    const agents = await crew();
    await everyTool(agents, async (_name, call) => good(await call()));
    const { builder, lead } = agents;
    // A question to somebody who then says that they saw it, so that there is one of each kind.
    const asks = { type: "start", kind: "question", subject: "Oil", body: "Which oil?" };
    const to = { kind: "Agent", name: "Lead" };
    good(await builder.writes("discuss", { action: { ...asks, to, audience: "project" } }));
    const { discussion: id, event } = good(await lead("feed")).discussions[0];
    good(await lead.writes("acknowledge", { id, event }));
    const until = new Date(Date.now() + 1).toISOString();
    good(await lead("acknowledge", { requestId: crypto.randomUUID(), mentionsUntil: until }));
    const at = server.storage(from.id);
    const says = () => {
      const talk = new Talk(new Meter(at), from.id);
      const shelf = talk.shelf(() => {});
      const { id } = from;
      const readers = ["agent/builder", "agent/lead"];
      return JSON.stringify([
        ...[talk.topics(), shelf.receipts?.(id), shelf.acknowledgements?.(id)],
        ...[shelf.alertAcknowledgements?.(id), readers.map((one) => shelf.watches?.(id, one))],
        talk.topics().map(([first]) => shelf.dealtIn?.(first?.id ?? "", from.id)),
      ]);
    };
    const before = says();
    for (const word of ["squeak", '"mute"', '"question@']) expect(before).toContain(word);
    unpacked(at);
    const store = new ProjectStore(at, from.id);
    const call = { schemaVersion: 1, requestId: crypto.randomUUID(), operation: "discussions" };
    const agent = { key: lead.id, name: "Lead", level: "coordinate" as const, shared: shared() };
    const said = JSON.parse(store.ask(agent, { session: "s9", call: { ...call, payload: {} } }));
    expect(said).toMatchObject({ ok: true });
    expect(said.discussions).toHaveLength(2);
    expect(says()).toBe(before);
    const left = at.run("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
    // Those from before another copy took this one's place are in one that stays.
    expect(left.map(({ name }) => name)).toEqual([
      "before",
      "history",
      "messages",
      "meta",
      "readers",
      "sent",
      "state",
      "taken_back",
      "written",
    ]);
    // It goes on like any other, and a write costs no more than it does there.
    server.restart();
    good(await lead("feed"));
    good(await lead.writes("idea", { title: "Oil it", note: "It squeaks." }));
    expect(server.last?.took.written).toBeLessThan(10);
    expect(server.last?.took.read).toBeLessThan(60);
  });

  test("a message or a reader's row that was changed is never used", async () => {
    const agents = await crew();
    await everyTool(agents, async (_name, call) => good(await call()));
    const at = server.storage(from.id);
    for (const table of ["messages", "readers"]) {
      const [was] = at.run(`SELECT lines FROM ${table} WHERE n=1`);
      const lines = String(was?.lines);
      at.run(`UPDATE ${table} SET lines=? WHERE n=1`, lines.replace(/builder/i, "Forger"));
      server.restart();
      expect(await agents.lead("feed")).toMatchObject({ ok: false, reason: "damaged" });
      at.run(`UPDATE ${table} SET lines=? WHERE n=1`, lines);
      server.restart();
      good(await agents.lead("feed"));
    }
    server.failures.length = 0;
  });
});

/** Puts a project's messages and readers back into the tables of the server before this. */
function unpacked(at: Storage) {
  const lines = (table: string) =>
    at.run(`SELECT lines FROM ${table} ORDER BY n`).flatMap((row) => JSON.parse(String(row.lines)));
  const [messages, readers] = [lines("messages"), lines("readers")];
  for (const table of ["messages", "readers"]) at.run(`DROP TABLE ${table}`);
  for (const table of [
    "said(place INTEGER PRIMARY KEY,request TEXT NOT NULL UNIQUE,topic TEXT NOT NULL,revision INTEGER NOT NULL,record TEXT NOT NULL,command TEXT NOT NULL,seal TEXT NOT NULL,UNIQUE(topic,revision)) STRICT",
    "given(entry TEXT NOT NULL,reader TEXT NOT NULL,topic TEXT NOT NULL,revision INTEGER NOT NULL,at TEXT NOT NULL,PRIMARY KEY(entry,reader)) STRICT,WITHOUT ROWID",
    "watched(topic TEXT NOT NULL,reader TEXT NOT NULL,how TEXT NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(topic,reader)) STRICT,WITHOUT ROWID",
    "dealt(request TEXT PRIMARY KEY,event INTEGER NOT NULL,agent TEXT NOT NULL,client TEXT NOT NULL,at TEXT NOT NULL,UNIQUE(event,agent)) STRICT",
    "dealt_alert(request TEXT PRIMARY KEY,item TEXT NOT NULL,event TEXT NOT NULL,agent TEXT NOT NULL,client TEXT NOT NULL,at TEXT NOT NULL,UNIQUE(item,event,agent)) STRICT",
    "lately(id INTEGER PRIMARY KEY,client TEXT NOT NULL,request TEXT NOT NULL) STRICT",
  ])
    at.run(`CREATE TABLE ${table}`);
  for (const [request, topic, entry, command] of messages) {
    const [revision, record] = [entry.revision, JSON.stringify(entry)];
    const seal = sealOf(request, JSON.stringify([topic, revision, record, command]));
    at.run(
      "INSERT INTO said(request,topic,revision,record,command,seal) VALUES(?,?,?,?,?,?)",
      ...[request, topic, revision, record, command, seal],
    );
  }
  for (const [kind, a, b, c, d] of readers) {
    if (kind === "given")
      for (const [entry, topic, revision] of c)
        at.run("INSERT OR IGNORE INTO given VALUES(?,?,?,?,?)", entry, a, topic, revision, b);
    else if (kind === "watch") at.run("INSERT INTO watched VALUES(?,?,?,?)", a, b, c, d);
    else if (kind === "dealt")
      at.run("INSERT INTO dealt VALUES(?,?,?,?,?)", a, b, c.agent, c.client, c.at);
    else
      for (const [i, [item, event]] of c.entries()) {
        // Only the last one of several was kept under the request itself.
        const request = i === c.length - 1 ? a : crypto.randomUUID();
        at.run(
          "INSERT INTO dealt_alert VALUES(?,?,?,?,?,?)",
          request,
          item,
          event,
          b.agent,
          b.client,
          b.at,
        );
      }
  }
}
