import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import type { Project } from "../packages/contracts";
import { workspace } from "../packages/core/work";
import { restoreBackup } from "../packages/sqlite/recovery";
import { bench as catalog } from "./timed";
import { bench, hour, minute, newsIn, placeIn, wait } from "./waitBench";

/*
 * Work that waits, in a running Hub (B182): the command that waits for news tells whoever has to wake
 * an agent, and a pause, access that is gone and a restart count at once. Older data stays as it is.
 * Made-up catalog, temporary profile and a real connection.
 */
const runs = "SECRET endurance run";
async function desk() {
  vi.useFakeTimers({ toFake: ["Date"] });
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  const other = (await b.app("Antigravity")).grantFile;
  await b.app("Codex");
  b.owner({ type: "level", level: "delegated", coordinator: "Claude" });
  await b.call("Claude", "waits", "queue");
  const place = async (grant = file, session = "waits") =>
    placeIn((await wait(b, grant, { minutes: 1, session })).text);
  const since = async (at: object, grant = file, session = "waits") => {
    const out = await wait(b, grant, { ...at, session, minutes: 1 });
    return newsIn(out.lines).map((line) => line.slice(2));
  };
  const id = b.issue("Pump housing");
  const item = () => workspace(b.store.get(b.project) as Project).items.get(id);
  const letGo = async (more: object = {}) => {
    await b.call("Antigravity", "a1", "claim", { id });
    await b.call("Antigravity", "a1", "release", { id, wait: { for: runs, ...more } });
  };
  const keep = async (minutes = 240) => {
    await b.call("Antigravity", "a1", "claim", { id });
    await b.call("Antigravity", "a1", "progress", { id, note: "x", wait: { for: runs, minutes } });
  };
  const goBy = (ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      vi.setSystemTime(Date.now() + minute);
      b.hub().tick();
    }
  };
  return { b, id, file, other, place, since, item, letGo, keep, goBy };
}

test("the command wakes the coordinator when it's named, when it's time to look and when the wait is over (B182)", async () => {
  const { b, id, place, since, letGo, goBy } = await desk();
  const at = await place();
  await letGo({ minutes: 60 });
  // Once, and never with a word that an agent wrote.
  expect(await since(at)).toEqual([
    "DE-1: released to wait for something, after which you have to wake an agent, by Antigravity (agent, a1)",
  ]);
  const told = await place();
  expect(await since(told)).toEqual([]);
  goBy(59 * minute);
  expect(await since(told)).toEqual([]);
  goBy(2 * minute);
  expect(await since(told)).toEqual([
    "DE-1: time to look whether it can continue. Antigravity (agent, a1) let go of it",
  ]);
  const looked = await place();
  expect(await since(looked)).toEqual([]);
  await b.call("Codex", "c1", "endWait", { id, note: "SECRET all passed" });
  expect(await since(looked)).toEqual([
    "DE-1: it can continue, and nobody has worked on it since Antigravity (agent, a1) let go, by Codex (agent, c1)",
  ]);
  expect(await since(await place())).toEqual([]);
});

test("the agent that stopped working on this hears that too, in the session that did (B182)", async () => {
  const { b, id, other: mine, place, since, letGo } = await desk();
  await letGo();
  const [first, second] = [await place(mine, "a1"), await place(mine, "a2")];
  await b.call("Codex", "c1", "endWait", { id, note: "Passed" });
  const line =
    "DE-1: it can continue, and nobody has worked on it since Antigravity (agent, a1) let go, by Codex (agent, c1)";
  expect(await since(first, mine, "a1")).toEqual([line]);
  expect(await since(second, mine, "a2")).toEqual([]);
});

test("a pause for all agents ends at once what one keeps its work for (B182)", async () => {
  const { b, item, keep, goBy } = await desk();
  await keep();
  const until = () => Date.parse(item()?.lease?.until ?? "") - Date.now();
  expect(until()).toBe(4 * hour);
  goBy(10 * minute);
  b.hub().pause(true);
  expect(until()).toBe(20 * minute);
  expect(item()).not.toHaveProperty("wait");
  b.hub().pause(false);
  goBy(21 * minute);
  await b.call("Codex", "c1", "claim", { id: item()?.id });
});

test("so does access that the owner takes away, and only for what that agent has (B182)", async () => {
  const { b, item, keep } = await desk();
  await keep();
  const { grants } = b.hub().status();
  const grantOf = (name: string) => grants.find((g) => g.name === name)?.id;
  b.hub().close(grantOf("Codex"));
  expect(item()?.wait).toBeDefined();
  b.hub().close(grantOf("Antigravity"));
  expect(item()).not.toHaveProperty("wait");
});

test("over a restart of Hub a remembered agent keeps its work, and any other doesn't (B182)", async () => {
  const { b, item, keep } = await desk();
  await keep();
  b.restart.stop();
  expect(item()?.wait).toBeDefined();
  await b.restart.start();
  b.hub().endWaits();
  expect(item()?.wait).toBeDefined();
  b.restart.stop();
  b.forget("Antigravity");
  await b.restart.start(["Claude", "Codex"]);
  b.hub().endWaits();
  expect(item()).not.toHaveProperty("wait");
});

const version = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  const found = db.prepare("PRAGMA user_version").get()?.user_version;
  db.close();
  return found;
};
for (const old of [40, 42])
  test(`a schema ${old} catalog upgrades after a checked backup, and goes back to it (B182)`, async () => {
    vi.useRealTimers();
    const dir = mkdtempSync(join(tmpdir(), "wakes-"));
    const path = join(dir, "catalog.sqlite");
    try {
      const { store, p, ask, issue, get } = await catalog(path);
      const id = issue("Pump housing");
      ask(p, "Builder/one", "claim", { id });
      ask(p, "Builder/one", "release", { id, note: "Halfway" });
      const before = get(p);
      store.close();
      const db = new DatabaseSync(path);
      db.exec(`PRAGMA user_version=${old}`);
      db.close();
      const next = await catalog(path);
      expect(version(path)).toBe(49);
      // Nothing that was there changes, and what was let go of before waits for nobody.
      expect(next.get(p)).toEqual(before);
      expect(next.ask(p, "Nav/one", "inspect", { id })).not.toHaveProperty("wait");
      next.ask(p, "Builder/one", "claim", { id });
      expect(next.ask(p, "Builder/one", "release", { id, wait: { for: "x" } }).ok).toBe(true);
      next.store.close();
      const again = await catalog(path);
      expect(again.item(id)?.wait).toMatchObject({ kind: "wake", for: "x" });
      again.store.close();
      const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
      expect(backups).toHaveLength(1);
      const back = join(dir, "back");
      restoreBackup(join(`${path}.backups`, backups[0] as string), back);
      expect(version(join(back, "catalog.sqlite"))).toBe(old);
      const from = await catalog(join(back, "catalog.sqlite"));
      expect(from.get(p)).toEqual(before);
      from.store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

/** The histories of an older catalog, letter for letter, with what the computer keeps of them. */
const kept = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  const all = ["history", "computer_entry", "state", "state_block"].map((name) => {
    const there = db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(name);
    return there && db.prepare(`SELECT * FROM ${name} ORDER BY 1,2`).all();
  });
  db.close();
  return all;
};
for (const old of [40, 42, 43, 46, 47])
  test(`a format ${old} catalog takes how a wait came out after a checked backup, and goes back (B186)`, async () => {
    vi.useRealTimers();
    const dir = mkdtempSync(join(tmpdir(), "outcomes-"));
    const path = join(dir, "catalog.sqlite");
    try {
      copyFileSync(join(__dirname, `fixtures/format-${old}.sqlite`), path);
      const before = kept(path);
      expect(version(path)).toBe(old);
      const { store, p, ask, issue, item, get } = await catalog(path);
      expect(version(path)).toBe(49);
      // From 46 on nothing changes in it but the number.
      if (old >= 46) expect(kept(path)).toEqual(before);
      const was = get(p).history;
      // What waited before then has no outcome, and what was said of it neither.
      const ends = was.flatMap(({ work }) => (work?.type === "endWait" ? [work.item.wait] : []));
      expect(ends.length > 0).toBe(old > 42);
      for (const wait of ends) expect(wait).not.toHaveProperty("over.outcome");
      const id = issue("Pump housing");
      ask(p, "Builder/one", "claim", { id });
      const { since } = ask(p, "Builder/one", "release", { id, wait: { for: "x" } }).wait;
      const said = { id, note: "Out of memory", outcome: "no-result", since };
      expect(ask(p, "Nav/one", "endWait", said, { command: true }).ok).toBe(true);
      const over = { outcome: "no-result", command: true, note: "Out of memory" };
      expect(item(id)?.wait).toMatchObject({ over });
      const now = get(p);
      store.close();
      // The saved state and the history give the same after a restart.
      const again = await catalog(path);
      expect(again.store.differs()).toEqual([]);
      expect(again.get(p)).toEqual(now);
      expect(again.get(p).history.slice(0, was.length)).toEqual(was);
      expect(again.store.rebuildState(p)).toBe(true);
      expect(again.item(id)?.wait).toMatchObject({ over });
      again.store.close();
      const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
      expect(backups).toHaveLength(1);
      const back = join(dir, "back");
      restoreBackup(join(`${path}.backups`, String(backups[0])), back);
      const restored = join(back, "catalog.sqlite");
      expect([version(restored), kept(restored)]).toEqual([old, before]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
