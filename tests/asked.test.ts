import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { type Caller, Sessions } from "../apps/desktop/agents";
import { askedBy, discoverAsked, inTurn, shortcutAsked, type Windows } from "../apps/desktop/asked";
import { discoverySession } from "../apps/desktop/discovery";
import { manageLocation } from "../apps/desktop/locations";
import type { Question } from "../packages/core/question";
import { shortcutSession } from "../packages/platform/shortcuts";
import { openCatalog } from "../packages/sqlite";
import { asker, type Reply } from "./fixtures/agentCalls";

/*
 * What an agent needs the owner to choose waits in the Inbox, and opens one window at a time (PH-183,
 * ADR 0208). Made-up projects in temporary folders, and stand-ins for the windows.
 */
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0).reverse()) close();
});
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Long enough that a window which shouldn't open would have. */
const settled = () => pause(60);
/** Waits for it however busy the computer is, and the test's own time ends it. */
const until = async (so: () => unknown) => {
  while (!so()) await pause(5);
};

/** Hub with stand-ins for its windows, which stay open until the test answers them. */
async function desk() {
  const root = mkdtempSync(join(tmpdir(), "hub-asked-"));
  closers.push(() => rmSync(root, { recursive: true, force: true }));
  const store = await openCatalog(":memory:");
  closers.push(() => store.close());
  /** The windows that are open now, and the titles of all that ever were. */
  const open: { title: string; answer: (said: unknown) => void }[] = [];
  const opened: string[] = [];
  const turn = inTurn();
  const shows = <T>(title: () => string) =>
    turn(
      () =>
        new Promise<T>((done) => {
          const one = {
            title: title(),
            answer: (said: unknown) => {
              open.splice(open.indexOf(one), 1);
              done(said as T);
            },
          };
          open.push(one);
          opened.push(one.title);
          expect(open).toHaveLength(1);
        }),
    );
  const windows: Windows = {
    pick: (_what, title) => shows<string | undefined>(title),
    ask: (question: () => Question) => shows<number>(() => question().message),
  };
  const clock = { now: Date.now() };
  const sessions: Sessions = new Sessions(
    store,
    (caller, method, ...args) => methods(caller, method, args[0]),
    () => clock.now,
  );
  closers.push(() => sessions.close());
  const { gate } = sessions;
  const scans = discoverAsked({
    ...{ gate, windows },
    scanner: () => discoverySession(store, async () => ({ items: [], skipped: 0, limited: false })),
  });
  const shortcuts = shortcutAsked({
    ...{ gate, windows },
    shortcuts: shortcutSession(root, store.get, async () => {}, "win32"),
  });
  const methods = async (caller: Caller, method: string, input: unknown) => {
    if (method === "discover") return scans.run(caller, input);
    if (method === "shortcut") return shortcuts(caller, input);
    const prompts = { authorize: caller.authorize, ...askedBy(caller, gate, windows) };
    return manageLocation(store, input, prompts);
  };
  const add = (title: string) =>
    store.save({
      ...{ version: 2, requestId: crypto.randomUUID(), expectedRevision: 0 },
      fields: { title },
    }).id;
  const git = (name: string) => {
    const path = join(root, name);
    for (const dir of ["objects", "refs"]) mkdirSync(join(path, ".git", dir), { recursive: true });
    writeFileSync(join(path, ".git", "HEAD"), "ref: refs/heads/main\n");
    return path;
  };
  const links = (id: string) => store.get(id)?.locations.map(({ path }) => path);
  const attach = (id: string, kind = "git") => ({
    ...{ action: "attach", kind, projectId: id },
    expectedRevision: store.get(id)?.revision,
  });
  /** An agent with full access. Its calls stay open until the owner has decided. */
  const agent = async (name: string) => {
    const { id, secret } = await sessions.open({ type: "session", name });
    const call = asker(secret, name.toLowerCase());
    const send = (method: string, input: unknown): Promise<Reply> =>
      call("desktop", { method, input });
    return { id, send };
  };
  const owner: Caller = { authorize() {} };
  const window = (input: unknown, method = "manageLocation") => methods(owner, method, input);
  const waits = () => gate.list().map(({ project, message }) => [project, message]);
  const request = (project: string | null) =>
    gate.list().find((one) => one.project === project)?.id ?? "";
  /** Waits until so many requests are in the Inbox. */
  const inbox = (count: number) => until(() => gate.list().length === count);
  /** Presses the button in the Inbox, and waits for the window. */
  const allow = async (project: string | null) => {
    await until(() => request(project));
    const said = gate.approve(request(project));
    await until(() => open.length);
    return { said };
  };
  /** What the owner answers in the window that is open, once it is. */
  const answer = async (said: unknown) => {
    await until(() => open.length);
    open[0]?.answer(said);
  };
  return {
    ...{ root, store, sessions, gate, clock, open, opened, add, git, links, attach, agent },
    ...{ window, waits, request, inbox, allow, answer },
  };
}

test("two agents that need a repository wait in the Inbox, each with its project's name", async () => {
  const d = await desk();
  const [synth, shelf] = [d.add("Synth"), d.add("Shelf")];
  const path = d.git("synth");
  const files = readdirSync(path);
  const [one, two] = [await d.agent("Builder"), await d.agent("Fixer")];
  const first = one.send("manageLocation", d.attach(synth));
  const second = two.send("manageLocation", d.attach(shelf));
  await d.inbox(2);
  await settled();
  // No window opens by itself.
  expect(d.opened).toEqual([]);
  expect(d.waits().sort()).toEqual([
    ["Shelf", "Choose a Git repository for “Shelf”"],
    ["Synth", "Choose a Git repository for “Synth”"],
  ]);
  expect(d.gate.list().map(({ choose }) => choose)).toEqual([true, true]);

  // A yes to one opens one window, which says for which project.
  const { said: yes } = await d.allow("Synth");
  expect(d.opened).toEqual(["“Builder” asks: Choose a Git repository for “Synth”"]);
  await d.answer(path);
  expect(await yes).toBe("approved");
  // Then Hub shows what they chose, without another round through the Inbox.
  await until(() => d.open.length);
  expect(d.open.map(({ title }) => title)).toEqual([
    "“Builder” asks: Link this Git repository to “Synth”?",
  ]);
  expect(d.waits()).toEqual([["Shelf", "Choose a Git repository for “Shelf”"]]);
  expect(d.links(synth)).toEqual([]);
  await d.answer(1);
  expect(await first).toMatchObject({ ok: true });
  expect(d.links(synth)).toEqual([path]);
  expect(readdirSync(path)).toEqual(files);

  // A no to the other opens none, and the agent hears it.
  expect(d.gate.deny(d.request("Shelf"), "It has none")).toBe("denied");
  expect(await second).toMatchObject({ ok: false, reason: "denied", comment: "It has none" });
  expect(d.opened).toHaveLength(2);
  expect(d.links(shelf)).toEqual([]);
});

test("when the owner adds one themselves, the window opens at once", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const path = d.git("synth");
  const done = d.window(d.attach(id));
  await until(() => d.open.length);
  expect(d.waits()).toEqual([]);
  expect(d.opened).toEqual(["Choose a Git repository for “Synth”"]);
  await d.answer(path);
  await until(() => d.open.length);
  expect(d.open.map(({ title }) => title)).toEqual(["Link this Git repository to “Synth”?"]);
  await d.answer(1);
  expect(await done).toMatchObject({ ok: true });
  // Another folder for it says so.
  const { id: locationId = "" } = d.store.get(id)?.locations[0] ?? {};
  const at = { projectId: id, expectedRevision: d.store.get(id)?.revision };
  const again = d.window({ action: "relink", ...at, locationId });
  await until(() => d.open.length);
  expect(d.open.map(({ title }) => title)).toEqual(["Choose another Git repository for “Synth”"]);
  await d.answer(undefined);
  expect(await again).toMatchObject({ ok: false, reason: "cancelled" });
});

test("a window that they close leaves the request in the Inbox, and it says what is linked now", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const [old, other] = [d.git("old"), d.git("other")];
  const own = d.window(d.attach(id));
  await d.answer(old);
  await d.answer(1);
  await own;
  const { id: locationId = "" } = d.store.get(id)?.locations[0] ?? {};
  const agent = await d.agent("Builder");
  const at = { projectId: id, expectedRevision: d.store.get(id)?.revision };
  const reply = agent.send("manageLocation", { action: "relink", ...at, locationId });
  await d.inbox(1);
  expect(d.gate.list()[0]?.detail).toContain(`Linked now\n${old}\n`);
  const { said: closed } = await d.allow("Synth");
  await d.answer(undefined);
  expect(await closed).toBe("cancelled");
  expect(d.waits()).toEqual([["Synth", "Choose another Git repository for “Synth”"]]);
  // The second time they choose one, and then say no to what Hub shows.
  const { said } = await d.allow("Synth");
  await d.answer(other);
  expect(await said).toBe("approved");
  await d.answer(0);
  expect(await reply).toMatchObject({ ok: false, reason: "cancelled" });
  expect(d.waits()).toEqual([]);
  expect(d.links(id)).toEqual([old]);
});

test("nothing opens for an agent that was paused or lost its access, or once the time is over", async () => {
  const d = await desk();
  const [synth, shelf, lamp] = [d.add("Synth"), d.add("Shelf"), d.add("Lamp")];
  const agent = await d.agent("Builder");
  const late = agent.send("manageLocation", d.attach(synth));
  await d.inbox(1);
  const id = d.request("Synth");
  d.clock.now += 11 * 60_000;
  expect(await d.gate.approve(id)).toBe("gone");
  expect(await late).toMatchObject({ ok: false, reason: "expired" });

  // Paused while the window is open: what they chose is not used.
  const paused = agent.send("manageLocation", d.attach(shelf));
  const { said } = await d.allow("Shelf");
  d.sessions.pause(true);
  await d.answer(d.git("shelf"));
  expect(await said).toBe("gone");
  expect(await paused).toMatchObject({ ok: false, reason: "paused" });
  d.sessions.pause(false);

  // Paused after it, before Hub asks whether that is the right one.
  const between = agent.send("manageLocation", d.attach(lamp));
  const { said: chosen } = await d.allow("Lamp");
  const path = d.git("lamp");
  await d.answer(path);
  await chosen;
  d.sessions.pause(true);
  await settled();
  expect(d.open).toEqual([]);
  expect(await between).toMatchObject({ ok: false, reason: "paused" });
  d.sessions.pause(false);

  // Its access has ended.
  void agent.send("manageLocation", d.attach(synth)).catch(() => {});
  await d.inbox(1);
  const revoked = d.request("Synth");
  d.sessions.close(agent.id);
  expect(await d.gate.approve(revoked)).toBe("gone");
  expect(d.open).toEqual([]);
  for (const one of [synth, shelf, lamp]) expect(d.links(one)).toEqual([]);
});

test("what changed while the request waited isn't linked twice, and Hub doesn't ask about it", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const path = d.git("synth");
  const agent = await d.agent("Builder");
  const reply = agent.send("manageLocation", d.attach(id));
  await d.inbox(1);
  // The owner links it themselves in the meantime.
  const own = d.window(d.attach(id));
  await d.answer(path);
  await d.answer(1);
  await own;
  const { said } = await d.allow("Synth");
  await d.answer(path);
  expect(await said).toBe("approved");
  expect(await reply).toMatchObject({ ok: false, reason: "conflict" });
  expect(d.open).toEqual([]);
  expect(d.links(id)).toEqual([path]);
});

test("an agent's scan waits in the Inbox and holds up nobody else's", async () => {
  const d = await desk();
  const [one, two] = [await d.agent("Builder"), await d.agent("Fixer")];
  const first = one.send("discover", { action: "scan" });
  const second = two.send("discover", { action: "scan" });
  await d.inbox(2);
  await settled();
  expect(d.opened).toEqual([]);
  const title = "Choose a folder to scan, up to ten levels deep";
  expect(d.waits()).toEqual([
    [null, title],
    [null, title],
  ]);
  // The owner's own opens at once, although two wait.
  const own = d.window({ action: "scan" }, "discover");
  await until(() => d.open.length);
  expect(d.opened).toEqual([title]);
  await d.answer(d.root);
  expect(await own).toMatchObject({ kind: "scan" });
  const [a, b] = d.gate.list();
  const said = d.gate.approve(a?.id ?? "");
  await until(() => d.open.length);
  expect(d.open.map((window) => window.title)).toEqual([`“Builder” asks: ${title}`]);
  await d.answer(d.root);
  expect(await said).toBe("approved");
  expect(await first).toMatchObject({ ok: true, result: { kind: "scan" } });
  d.gate.deny(b?.id ?? "");
  expect(await second).toMatchObject({ ok: false, reason: "denied" });
  expect(d.opened).toHaveLength(2);
});

test("a program for a shortcut waits in the Inbox too, and the owner's list goes on", async () => {
  const d = await desk();
  const path = join(d.root, "Tool.exe");
  writeFileSync(path, "mock");
  const agent = await d.agent("Builder");
  const reply = agent.send("shortcut", { type: "add" });
  await d.inbox(1);
  await settled();
  expect(d.opened).toEqual([]);
  expect(d.waits()).toEqual([[null, "Choose a program you trust"]]);
  expect(await d.window({ type: "list" }, "shortcut")).toEqual({ status: "ok", items: [] });
  const { said } = await d.allow(null);
  await d.answer(path);
  expect(await said).toBe("approved");
  await until(() => d.open.length);
  expect(d.opened).toEqual([
    "“Builder” asks: Choose a program you trust",
    "“Builder” asks: Keep this program as a shortcut?",
  ]);
  await d.answer(1);
  expect(await reply).toMatchObject({ ok: true, result: { status: "ok" } });
  // Opening it still asks in the Inbox, each time.
  const { items } = (await d.window({ type: "list" }, "shortcut")) as { items: { id: string }[] };
  const id = d.add("Synth");
  const opens = agent.send("shortcut", {
    ...{ type: "open", id: items[0]?.id, projectId: id },
    revision: d.store.get(id)?.revision,
  });
  await d.inbox(1);
  expect(d.waits()).toEqual([["Synth", "Open this program now?"]]);
  d.gate.deny(d.request("Synth"));
  expect(await opens).toMatchObject({ ok: false, reason: "denied" });
});

test("windows open one at a time, also after one that failed", async () => {
  const turn = inTurn();
  const seen: string[] = [];
  let close = () => {};
  const first = turn(
    () =>
      new Promise<void>((done) => {
        seen.push("first");
        close = done;
      }),
  );
  const second = turn(async () => {
    seen.push("second");
    throw Error("It didn't open");
  });
  const third = turn(async () => seen.push("third"));
  await settled();
  expect(seen).toEqual(["first"]);
  close();
  await first;
  await expect(second).rejects.toThrow("It didn't open");
  await third;
  expect(seen).toEqual(["first", "second", "third"]);
});
