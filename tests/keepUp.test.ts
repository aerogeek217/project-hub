import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { newsEveryMs, newsTo } from "../apps/desktop/news";
import { workflowStore } from "../apps/desktop/workflow";
import { CatchUp, type Kept, silentFor } from "../apps/web/keepUp";
import { catalogNews, changedEvent, type Project } from "../packages/contracts";
import { waitingForOwner } from "../packages/core/discussionDesk";
import { joined, listSince, revisionsOf } from "../packages/core/since";
import { openCatalog } from "../packages/sqlite";

/* The display keeps up with what is saved (B141, W21). Its browser tests are in keep-up.spec.ts. */

const uuid = () => crypto.randomUUID();
type Store = Awaited<ReturnType<typeof openCatalog>>;
const made = (store: Store, title: string, key: string) =>
  store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title, key } }).id;
function issue(store: Store, projectId: string, title: string, requestId = uuid()) {
  const expectedRevision = store.get(projectId)?.revision;
  const action = { type: "create", fields: { kind: "Issue", title, stage: "To do" } };
  return { requestId, projectId, expectedRevision, action };
}
const all = (store: Store) => listSince(store, {}).projects;

describe("what is read", () => {
  test("only the projects that changed come, each with the entries that are new", async () => {
    const store = await openCatalog(":memory:");
    const [radio, synth] = [made(store, "Radio", "RA"), made(store, "Synth", "SY")];
    for (const n of [1, 2, 3]) store.work(issue(store, radio, `Part ${n}`), "desktop-owner");
    const had = all(store);
    expect(had.map((p) => p.title)).toEqual(["Radio", "Synth"]);
    expect(listSince(store, revisionsOf(had))).toEqual({
      version: 2,
      projects: [],
      order: [radio, synth],
    });
    store.work(issue(store, radio, "Part 4"), "desktop-owner");
    const cockpit = made(store, "Cockpit", "CO");
    const news = listSince(store, revisionsOf(had));
    expect(news.order).toEqual([cockpit, radio, synth]);
    expect(news.projects.map((p) => [p.id, p.history.length]).sort()).toEqual(
      [
        [cockpit, 1],
        [radio, 1],
      ].sort(),
    );
    const now = joined(news, had);
    expect(now).toEqual(all(store));
    // One that didn't change is the same as before, and nothing is worked out for it again.
    expect(now?.[2]).toBe(had[1]);
    store.close();
  });

  test("what doesn't fit together is read whole", async () => {
    const store = await openCatalog(":memory:");
    const radio = made(store, "Radio", "RA");
    const old = all(store);
    for (const n of [1, 2]) store.work(issue(store, radio, `Part ${n}`), "desktop-owner");
    const had = all(store);
    store.work(issue(store, radio, "Part 3"), "desktop-owner");
    const news = listSince(store, revisionsOf(had));
    // The window has less than it said, or nothing of a project that is said to be there.
    expect(joined(news, old)).toBeUndefined();
    expect(joined({ ...news, projects: [] }, [])).toBeUndefined();
    const [p] = news.projects as [Project];
    expect(joined({ ...news, projects: [{ ...p, revision: 9 }] }, had)).toBeUndefined();
    // A window that has more than there is, as after an older copy was brought back, gets it whole.
    expect(joined(listSince(store, { [radio]: 99 }), had)).toEqual(all(store));
    // Without an order it is all there is, as an older Hub answers.
    expect(joined({ version: 2, projects: old }, had)).toBe(old);
    store.close();
  });

  test("a big catalog comes in parts, whole in the end and with what changed meanwhile", async () => {
    const store = await openCatalog(":memory:");
    const ids = ["Radio", "Synth", "Cockpit"].map((title) => made(store, title, title.slice(0, 2)));
    const [radio = "", synth = ""] = ids;
    for (const id of [radio, synth])
      for (let n = 0; n < 60; n++) store.work(issue(store, id, `Part ${n}`), "desktop-owner");
    /** An answer that has room for 50 entries, and says what else there is. */
    const answer = (had: Project[]) => catalogNews.parse(listSince(store, revisionsOf(had), 50));
    const first = answer([]);
    expect(first.more).toBe(true);
    const some = joined(first, []) ?? [];
    expect(some.map((p) => [p.title, p.history.length])).toEqual([
      ["Cockpit", 1],
      ["Radio", 61],
    ]);
    store.work(issue(store, radio, "Meanwhile"), "desktop-owner");
    const rest = answer(some);
    expect(rest.more).toBeUndefined();
    expect(joined(rest, some)).toEqual(all(store));
    expect(joined(rest, some)?.[0]).toBe(some[0]);
    store.close();
  });

  test("one project that can't be read is named, and the others go on", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hub-unread-"));
    const path = join(dir, "catalog.sqlite");
    const store = await openCatalog(path);
    const [air, radio] = [made(store, "Air data", "AD"), made(store, "Radio", "RA")];
    const had = all(store);
    // As a newer Hub would write it, which this one doesn't know.
    const other = new DatabaseSync(path);
    const entry = JSON.stringify({ revision: 2, newer: true });
    other.prepare("INSERT INTO history VALUES(?,2,?,NULL,NULL)").run(air, entry);
    other.prepare("UPDATE project SET revision=2 WHERE id=?").run(air);
    store.work(issue(store, radio, "Filter sweep"), "desktop-owner");
    const unread = [{ id: air, title: "Air data" }];
    // The second time it isn't worked through again.
    for (let n = 0; n < 2; n++) {
      const news = catalogNews.parse(listSince(store, revisionsOf(had)));
      expect(news).toMatchObject({ unread, order: [air, radio] });
      const now = joined(news, had);
      expect(now?.[0]).toBe(had[0]);
      expect(now?.[1]?.history).toHaveLength(2);
    }
    // For a window that starts now it isn't there at all.
    const fresh = listSince(store, {});
    expect(joined(fresh, [])?.map((p) => p.title)).toEqual(["Radio"]);
    // Once it can be read again it comes by itself.
    other.prepare("DELETE FROM history WHERE projectId=? AND revision=2").run(air);
    other.prepare("UPDATE project SET revision=1 WHERE id=?").run(air);
    other.close();
    const again = listSince(store, revisionsOf(joined(fresh, []) ?? []));
    expect(again.unread).toBeUndefined();
    expect(joined(again, had)?.map((p) => p.title)).toEqual(["Air data", "Radio"]);
    store.close();
    rmSync(dir, { recursive: true });
  });

  test("what waits in messages is read again only where something was said", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hub-talks-"));
    const path = join(dir, "catalog.sqlite");
    const [store, other] = [await openCatalog(path), await openCatalog(path)];
    const [air, radio] = [made(store, "Air data", "AD"), made(store, "Radio", "RA")];
    const reads: string[] = [];
    const counted = {
      ...store,
      discussions: (id: string, only?: string) => {
        reads.push(id);
        return store.discussions(id, only);
      },
    };
    const says = (from: typeof store, projectId: string, action: object, discussion?: string) => {
      const requestId = uuid();
      const by = { kind: "Agent" as const, name: "App", grant: "g-App" };
      const command = { requestId, projectId, discussion: discussion ?? null, action };
      from.discuss(command, "g-App/s1", by);
      return requestId;
    };
    const asks = (subject: string) => ({
      ...{ type: "start", kind: "question", subject, body: "Which?", audience: "project" },
      to: { kind: "Owner" },
    });
    const bus = says(store, air, asks("Which bus?"));
    says(store, radio, asks("Which knob?"));
    const waits = () => {
      reads.length = 0;
      const now = waitingForOwner(counted, [air, radio]);
      // Whatever was kept, it is what a Hub that starts now would say.
      const read = [...reads];
      expect(now).toEqual(waitingForOwner({ ...store }, [air, radio]));
      return [read, now.map((one) => one.subject)];
    };
    const both = ["Which bus?", "Which knob?"];
    expect(waits()).toEqual([[air, radio], both]);
    expect(waits()).toEqual([[], both]);
    store.work(issue(store, radio, "Filter sweep"), "desktop-owner");
    expect(waits()).toEqual([[], both]);
    says(store, radio, asks("Which cap?"));
    expect(waits()).toEqual([[radio], [...both, "Which cap?"]]);
    const answer = { type: "reply", to: null, body: "CAN", answer: true, seen: 1 };
    store.discuss(
      { requestId: uuid(), projectId: air, discussion: bus, action: answer },
      "desktop-owner",
      { kind: "Owner" },
    );
    expect(waits()).toEqual([[air], ["Which knob?", "Which cap?"]]);
    // What another program wrote in the file can be about any of them.
    says(other, radio, asks("Which case?"));
    expect(waits()).toEqual([
      [air, radio],
      ["Which knob?", "Which cap?", "Which case?"],
    ]);
    expect(waits()[0]).toEqual([]);
    // The window goes by a count for each, and by one for whatever came from elsewhere.
    const { [radio]: last = 0, "": elsewhere = 0, [air]: first = 0 } = store.talks();
    expect(elsewhere).toBeGreaterThan(Math.max(first, last));
    other.close();
    store.close();
    rmSync(dir, { recursive: true });
  });

  test("a long history is read once, and is right whatever becomes of a write", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hub-kept-"));
    const path = join(dir, "catalog.sqlite");
    const [store, other] = [await openCatalog(path), await openCatalog(path)];
    try {
      const ids = ["RA", "SY", "CO", "BE", "DR", "PI"].map((key) => made(store, key, key));
      const [radio = ""] = ids;
      const fresh = async (id: string) => {
        const once = await openCatalog(path);
        const p = once.get(id);
        once.close();
        return p;
      };
      for (const id of ids) {
        store.work(issue(store, id, "Part 1"), "desktop-owner");
        expect(store.get(id)).toEqual(await fresh(id));
      }
      // Who changes what they were given changes nothing for the next.
      store.get(radio)?.history.pop();
      expect(store.get(radio)).toEqual(await fresh(radio));
      // A write that is refused adds nothing.
      const before = store.get(radio);
      const twice = issue(store, radio, "Part 2");
      expect(() =>
        store.work(twice, "desktop-owner", undefined, () => {
          throw Error("Not now");
        }),
      ).toThrow("Not now");
      expect(store.get(radio)).toEqual(before);
      // Another program that has the file open writes as well.
      other.work(issue(other, radio, "Part 2, by another"), "desktop-owner");
      expect(store.get(radio)).toEqual(await fresh(radio));
      store.work(issue(store, radio, "Part 3"), "desktop-owner");
      expect(store.get(radio)).toEqual(await fresh(radio));
      expect(store.get(radio)?.history.map((e) => e.revision)).toEqual([1, 2, 3, 4]);
      expect(store.get("nothing")).toBeUndefined();
    } finally {
      store.close();
      other.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a window can ask for nothing but what it has", async () => {
    const store = await openCatalog(":memory:");
    for (const input of [null, "all", [1], { a: "1" }, { a: -1 }, { a: 1.5 }, { "": 1 }])
      expect(() => listSince(store, input)).toThrow();
    // A name every object has is none of a project.
    expect(listSince(store, { constructor: 1 }).projects).toEqual([]);
    store.close();
  });
});

describe("what is told", () => {
  test("each write that is saved is told once, and nothing else is", async () => {
    const store = await openCatalog(":memory:");
    const told = vi.fn();
    store.onSaved(told);
    const before = store.saved();
    const radio = made(store, "Radio", "RA");
    expect([told.mock.calls.length, store.saved()]).toEqual([1, before + 1]);
    const first = issue(store, radio, "Part 1");
    store.work(first, "desktop-owner");
    expect(told).toHaveBeenCalledTimes(2);
    // The same request again saves nothing, and neither does one that is refused.
    store.work(first, "desktop-owner");
    expect(() =>
      store.work({ ...issue(store, radio, "Part 2"), expectedRevision: 1 }, "desktop-owner"),
    ).toThrow();
    store.get(radio);
    listSince(store, {});
    expect([told.mock.calls.length, store.saved()]).toEqual([2, before + 2]);
    store.close();
  });

  test("what another program saves in the catalog shows in the count", async () => {
    const folder = mkdtempSync(join(tmpdir(), "hub-keep-up-"));
    try {
      const path = join(folder, "catalog.sqlite");
      const store = await openCatalog(path);
      const radio = made(store, "Radio", "RA");
      const before = store.saved();
      expect(store.saved()).toBe(before);
      const other = new DatabaseSync(path);
      other.prepare("UPDATE project SET title='Tuner' WHERE id=?").run(radio);
      other.close();
      expect(store.saved()).toBe(before + 1);
      expect(store.saved()).toBe(before + 1);
      store.close();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("what agents say of their runs and themselves is told when it is saved", () => {
    const profile = mkdtempSync(join(tmpdir(), "hub-keep-up-"));
    try {
      const saved = vi.fn();
      const flow = workflowStore({ profile, saved });
      flow.report({ run: "r1", state: "working" } as never, "Scout");
      expect(saved).toHaveBeenCalledTimes(1);
      // A sign of life is only in memory.
      flow.report({ run: "r1", state: "working" } as never, "Scout");
      expect(saved).toHaveBeenCalledTimes(1);
      flow.change({ stayOpen: true });
      expect(saved).toHaveBeenCalledTimes(2);
    } finally {
      rmSync(profile, { recursive: true, force: true });
    }
  });

  test("the page hears at once, then of many together, and never what it was", () => {
    vi.useFakeTimers();
    const page = { send: vi.fn(), isDestroyed: vi.fn(() => false) };
    const tell = newsTo(page);
    for (let n = 0; n < 50; n++) tell();
    expect(page.send.mock.calls).toEqual([[changedEvent]]);
    vi.advanceTimersByTime(newsEveryMs);
    expect(page.send).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(newsEveryMs * 5);
    expect(page.send).toHaveBeenCalledTimes(2);
    page.isDestroyed.mockReturnValue(true);
    tell();
    expect(page.send).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});

describe("when it is read", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  /** A Hub that takes `takes` for a read, and what the page shows of it. */
  function desk(takes = 0) {
    const hub = { saved: 0, takes, down: false, stuck: false, reads: 0, at: 0, most: 0 };
    const page = { shows: [] as number[], kept: { failed: false } as Kept };
    const catchUp = new CatchUp({
      read: async () => {
        hub.reads++;
        hub.most = Math.max(hub.most, ++hub.at);
        const saved = hub.saved;
        if (hub.stuck) await new Promise(() => {});
        await new Promise((done) => setTimeout(done, hub.takes));
        hub.at--;
        if (hub.down) throw Error("Down");
        return () => void page.shows.push(saved);
      },
      tell: (kept) => {
        page.kept = kept;
      },
    });
    return { hub, page, catchUp };
  }
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  test("a read that is under way is shown, and one more follows for all that came meanwhile", async () => {
    const { hub, page, catchUp } = desk(400);
    catchUp.look();
    await pass(100);
    for (hub.saved = 1; hub.saved < 20; hub.saved++) catchUp.look();
    await pass(400);
    expect(page.shows).toEqual([0]);
    await pass(2000);
    expect(page.shows).toEqual([0, 20]);
    expect([hub.reads, hub.most]).toEqual([2, 1]);
    catchUp.stop();
  });

  test("writes that never stop show all the time, and Hub reads no more than half of it", async () => {
    const { hub, page, catchUp } = desk(800);
    const writes = setInterval(() => {
      hub.saved++;
      catchUp.look();
    }, 50);
    await pass(16_000);
    expect(page.shows.length).toBeGreaterThanOrEqual(9);
    expect(hub.reads).toBeLessThanOrEqual(11);
    clearInterval(writes);
    await pass(3000);
    expect(page.shows.at(-1)).toBe(hub.saved);
    catchUp.stop();
  });

  test("a read that fails is tried again, and only ten seconds of it are said", async () => {
    const { hub, page, catchUp } = desk();
    catchUp.look();
    await pass(200);
    const at = Date.now();
    catchUp.same(at);
    hub.down = true;
    hub.saved = 1;
    catchUp.look();
    await pass((silentFor - 1) * 1000);
    expect(hub.reads).toBeGreaterThan(3);
    expect(page.kept).toEqual({ failed: false, old: undefined });
    await pass(2000);
    expect(page.kept).toEqual({ failed: false, old: at });
    hub.down = false;
    await pass(3000);
    expect(page.kept).toEqual({ failed: false, old: undefined });
    expect(page.shows).toEqual([0, 1]);
    catchUp.stop();
  });

  test("a read that never answers is given up when the owner tries again", async () => {
    const { hub, page, catchUp } = desk(100);
    catchUp.look();
    await pass(1000);
    hub.stuck = true;
    hub.saved = 1;
    catchUp.look();
    await pass(silentFor * 1000 + 1000);
    expect(page.kept.old).toBeDefined();
    hub.stuck = false;
    const done = catchUp.again();
    await pass(200);
    await done;
    expect(page.kept.old).toBeUndefined();
    expect(page.shows).toEqual([0, 1]);
    catchUp.stop();
  });

  test("a big catalog that comes in parts isn't old while they come", async () => {
    const { hub, page, catchUp } = desk();
    let heard = () => {};
    const parts = new CatchUp({
      read: async (part) => {
        heard = part;
        await new Promise((done) => setTimeout(done, 30_000));
        return () => void page.shows.push(1);
      },
      tell: (kept) => {
        page.kept = kept;
      },
    });
    parts.look();
    for (let n = 0; n < 4; n++) {
      await pass(6000);
      heard();
      expect(page.kept).toEqual({ failed: false });
    }
    await pass(7000);
    expect([page.shows, page.kept]).toEqual([[1], { failed: false, old: undefined }]);
    expect(hub.reads).toBe(0);
    parts.stop();
    catchUp.stop();
  });

  test("before anything was read there is nothing that could be old", async () => {
    const { hub, page, catchUp } = desk();
    hub.down = true;
    catchUp.look();
    await pass(100);
    expect(page.kept).toEqual({ failed: true, old: undefined });
    hub.down = false;
    await pass(3000);
    expect(page.kept.failed).toBe(false);
    catchUp.stop();
    catchUp.look();
    await pass(3000);
    expect(hub.reads).toBe(2);
  });
});
