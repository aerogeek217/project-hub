import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { z } from "zod";
import {
  type Confirm,
  fileBytes,
  intoFileName,
  pauseMs,
  pullsFileName,
  pullsSource,
  refreshMs,
} from "../apps/desktop/pulls";
import { pullLimits, type pullsFile, type SavedPull } from "../packages/contracts/pulls";
import { mostRequests } from "../packages/platform/pulls";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { saveBackup } from "../packages/sqlite/recovery";
import { apiPull, fakeGitHub, run, shaOf } from "./fixtures/github";
import { bench, hour, link, minute, noon, pocket, repo } from "./fixtures/pulls";

/* B67, step 3: the permission, its file and when Hub reads. Synthetic projects, a fake GitHub and
   temporary profiles only. A call to the real fetch fails its test. */
beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw Error("A test reached for the network");
  });
});
const folders: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true });
});
function temp() {
  const folder = mkdtempSync(join(tmpdir(), "hub-pulls-"));
  folders.push(folder);
  return folder;
}
type Bench = ReturnType<typeof bench>;
/** With no key saved a public repository is all there is to read. */
const publicOnly = (profile: string) => ({
  keys: pocket(profile).keys,
  /** Asked only about private repositories, and there are none. */
  projects: () => [],
  record: () => {
    throw Error("Nothing links here");
  },
});
const reserve = mostRequests(false);
const yes = async () => true;
const no = async () => false;

/** A source over synthetic projects that share a clock, with one fake GitHub. */
function desk(projects: Bench[] = [bench()], profile = temp()) {
  const [first] = projects;
  if (!first) throw Error("No project");
  const clock = first.state;
  const hub = fakeGitHub();
  hub.resetsAt = noon + hour;
  hub.pulls = [apiPull(41, { title: "PS-1: find items" })];
  hub.runs.set(shaOf(41), [run("verify")]);
  const at = { request: hub.request };
  const start = (more: object = {}) =>
    pullsSource({
      profile,
      ...publicOnly(profile),
      project: (id) => projects.find((p) => p.state.p.id === id)?.state.p,
      request: (input, init) => at.request(input, init),
      now: () => clock.now,
      ...more,
    });
  const source = start();
  const file = join(profile, pullsFileName);
  const saved = () => JSON.parse(readFileSync(file, "utf8")) as z.infer<typeof pullsFile>;
  /** Moves the clock, and GitHub's hour with it. */
  const pass = (ms: number) => {
    clock.now += ms;
    hub.resetsAt = clock.now + hour;
  };
  /** Sends a request and gives its reply with the paths it made Hub ask for. */
  const asker =
    (from: ReturnType<typeof start>) =>
    async (input: object, confirm: Confirm = no) => {
      hub.calls.length = 0;
      const reply = await from.request(input, confirm);
      return { ...reply, calls: [...hub.calls] };
    };
  return { source, ask: asker(source), asker, start, hub, at, clock, pass, profile, file, saved };
}
/** The first project of a desk with one issue, allowed and ready to read. */
async function allowed(projects?: Bench[]) {
  const one = projects?.[0] ?? bench();
  const itemIds = [one.file()];
  const d = desk(projects ?? [one]);
  const projectId = one.state.p.id;
  expect(await d.ask({ type: "allow", projectId }, yes)).toMatchObject({ access: "on", calls: [] });
  const check = (more: object = {}) => d.ask({ type: "check", projectId, itemIds, ...more });
  const status = () => d.ask({ type: "status", projectId, itemIds });
  const forget = () => d.ask({ type: "forget", projectId });
  return { ...d, one, projectId, itemIds, check, status, forget };
}
const every = [
  "/pulls?state=all&sort=updated&direction=desc&per_page=30",
  `/commits/${shaOf(41)}/check-runs?per_page=100`,
  `/commits/${shaOf(41)}/status?per_page=100`,
];

/* Permission */

test("nothing is sent before the owner says yes, and malformed requests are refused", async () => {
  const one = bench();
  const itemIds = [one.file()];
  one.deliver(itemIds[0] as string, link(41));
  const { ask, source, file, hub } = desk([one]);
  const projectId = one.state.p.id;
  for (const bad of [
    undefined,
    null,
    "check",
    {},
    { type: "check" },
    { type: "check", projectId, itemIds, repo },
    { type: "check", projectId, itemIds, url: link(41) },
    { type: "check", projectId, itemIds: ["PS-1"] },
    { type: "status", projectId, itemIds: [] },
    { type: "allow", projectId, repo: "demo/other" },
    { type: "read", projectId, itemIds },
  ])
    await expect(source.request(bad, yes), JSON.stringify(bad)).rejects.toThrow("Invalid request");
  await expect(source.request({ type: "check", projectId: "nope", itemIds }, yes)).rejects.toThrow(
    "Unknown project",
  );
  const other = { type: "check", projectId, itemIds: [crypto.randomUUID()] };
  await expect(source.request(other, yes)).rejects.toThrow("Unknown item");
  const off = { access: "off", repo, rows: [], more: 0, linked: true };
  expect(await ask({ type: "status", projectId, itemIds })).toEqual({ ...off, calls: [] });
  expect(await ask({ type: "check", projectId, itemIds })).toEqual({ ...off, calls: [] });
  const again = await ask({ type: "check", projectId, itemIds, refresh: true });
  expect(again).toEqual({ ...off, calls: [] });
  expect(hub.calls).toEqual([]);
  expect(existsSync(file)).toBe(false);
});

test("the owner is asked once, in words that name the repository and what GitHub learns", async () => {
  const one = bench();
  const itemIds = [one.file()];
  const projectId = one.state.p.id;
  const d = desk([one]);
  const asked: [string, string][] = [];
  const prompt =
    (answer: boolean): Confirm =>
    async ({ message, detail }) => {
      asked.push([message, detail]);
      return answer;
    };
  expect(await d.ask({ type: "allow", projectId }, prompt(false))).toMatchObject({ access: "off" });
  expect(existsSync(d.file)).toBe(false);
  expect(await d.ask({ type: "check", projectId, itemIds })).toMatchObject({ calls: [] });
  expect(await d.ask({ type: "allow", projectId }, prompt(true))).toEqual({
    access: "on",
    repo,
    rows: [],
    more: 0,
    calls: [],
  });
  const [message, detail] = asked[1] ?? [];
  expect(message).toContain(repo);
  for (const said of [/“Presets”/, /never changes anything/, /internet address/, /Project Hub/])
    expect(detail).toMatch(said);
  // Once: it is not asked again, now or after a restart.
  expect(await d.ask({ type: "allow", projectId }, prompt(false))).toMatchObject({ access: "on" });
  expect(await d.ask({ type: "check", projectId, itemIds })).toMatchObject({
    access: "on",
    at: noon,
    rows: [{ number: 41, pull: { checks: { passed: 1 } } }],
    calls: every,
  });
  const later = d.asker(d.start());
  expect(await later({ type: "allow", projectId }, prompt(false))).toMatchObject({ access: "on" });
  expect(await later({ type: "status", projectId, itemIds })).toMatchObject({
    rows: [{ number: 41 }],
    calls: [],
  });
  expect(asked).toHaveLength(2);
  // Only a plain yes counts.
  const other = desk([bench()]);
  const id = { type: "allow", projectId: "x" };
  await expect(other.source.request(id, yes)).rejects.toThrow("Unknown project");
});

test("the file is the owner's alone, holds no text it should not, and is written whole", async () => {
  const { file, check, profile, saved, projectId } = await allowed();
  await check();
  if (process.platform !== "win32")
    for (const name of [pullsFileName, intoFileName])
      expect(statSync(join(profile, name)).mode & 0o777).toBe(0o600);
  expect(readdirSync(profile).sort()).toEqual([intoFileName, pullsFileName].sort());
  expect(saved().projects[projectId]).toEqual({
    ...{ repo, link: 2, linkedAt: noon, allowedAt: noon },
    saved: expect.anything(),
  });
  const text = readFileSync(file, "utf8");
  for (const gone of ["UNIQUE-BODY-TEXT", "UNIQUE-OUTPUT-TEXT", "http", "example.invalid"])
    expect(text).not.toContain(gone);
  // What a crash left half written is replaced, and never read.
  writeFileSync(`${file}.tmp`, "half");
  rmSync(file);
  expect(await check()).toMatchObject({ access: "off", calls: [] });
});

test("unlinking or linking another repository ends the permission for good", async () => {
  for (const [away, access] of [
    [null, "unlinked"],
    ["demo/other", "off"],
  ] as const) {
    const { one, check, status, saved, file, source, projectId } = await allowed();
    // Reading the repository's facts again keeps the link, whatever the case of its name.
    one.relink("Demo/Sample");
    expect(await status()).toMatchObject({ access: "on", repo: "Demo/Sample" });
    one.relink(repo);
    expect(await check()).toMatchObject({ access: "on", rows: [{ number: 41 }] });
    one.relink(away);
    expect(await check({ refresh: true })).toMatchObject({ access, rows: [], calls: [] });
    // What was read went with it, and linking the same one again needs a new yes.
    expect(existsSync(file)).toBe(false);
    one.relink(repo);
    expect(await check({ refresh: true })).toMatchObject({ access: "off", calls: [] });
    // Main says so at once when a link changes, without waiting for a request.
    await source.request({ type: "allow", projectId }, yes);
    expect(saved().projects).toHaveProperty([projectId]);
    source.tidy();
    expect(saved().projects).toHaveProperty([projectId]);
    one.relink(away);
    source.tidy();
    expect(existsSync(file)).toBe(false);
  }
});

test("a removed project keeps its permission for when it's put back, and reads nothing until then (B145)", async () => {
  const [one, two] = [bench(), bench()];
  const d = desk([one, two]);
  const [away, here] = [one.state.p, two.state.p];
  const removed = new Set<string>();
  const source = d.start({
    project: (id: string) =>
      removed.has(id) ? undefined : [one, two].find(({ state }) => state.p.id === id)?.state.p,
    projects: () => [one.state.p, two.state.p].filter((p) => !removed.has(p.id)),
    removed: (id: string) => removed.has(id),
  });
  const ask = d.asker(source);
  const itemIds = [one.file()];
  for (const { id } of [away, here])
    expect(await ask({ type: "allow", projectId: id }, yes)).toMatchObject({ access: "on" });
  await ask({ type: "check", projectId: away.id, itemIds });
  const before = d.saved().projects[away.id];
  expect(before).toBeTruthy();
  removed.add(away.id);
  source.tidy();
  // A write for another project looks at all of them, and leaves this one alone.
  await ask({ type: "check", projectId: here.id, itemIds: [two.file()], refresh: true });
  expect(d.saved().projects[away.id]).toEqual(before);
  await expect(
    ask({ type: "check", projectId: away.id, itemIds, refresh: true }),
  ).rejects.toThrow();
  expect(d.hub.calls).toEqual([]);
  removed.clear();
  expect(await ask({ type: "status", projectId: away.id, itemIds })).toMatchObject({
    access: "on",
    rows: [{ number: 41 }],
  });
});

test("a link that went and came back unseen is a new link", async () => {
  for (const away of [null, "demo/other"]) {
    const { one, status } = await allowed();
    one.relink(away);
    one.relink(repo);
    expect(await status()).toMatchObject({ access: "off", repo });
  }
});

test("the owner's yes counts only for the repository they were shown", async () => {
  const one = bench();
  const itemIds = [one.file()];
  const projectId = one.state.p.id;
  const { source, ask, file } = desk([one, bench()]);
  for (const change of [
    () => one.relink("demo/other"),
    () => one.relink(null),
    () => {
      one.relink(repo);
      one.relink(null);
      one.relink(repo);
    },
  ]) {
    one.relink(repo);
    const reply = await ask({ type: "allow", projectId }, async () => {
      change();
      return true;
    });
    expect(reply.access).not.toBe("on");
    expect(existsSync(file)).toBe(false);
  }
  // One prompt at a time, and none without a linked repository.
  let answer = (_: boolean) => {};
  const slow = source.request(
    { type: "allow", projectId },
    () => new Promise<boolean>((resolve) => (answer = resolve)),
  );
  await expect(source.request({ type: "allow", projectId }, yes)).rejects.toThrow("Unavailable");
  answer(true);
  expect(await slow).toMatchObject({ access: "on" });
  one.relink(null);
  const asked = vi.fn(yes);
  expect(await ask({ type: "allow", projectId }, asked)).toMatchObject({ access: "unlinked" });
  expect(asked).not.toHaveBeenCalled();
  expect(await ask({ type: "status", projectId, itemIds })).toMatchObject({ access: "unlinked" });
});

test("turning it off deletes what was read and stops a read under way", async () => {
  const { check, forget, hub, file, source, profile, projectId, itemIds } = await allowed();
  await check();
  expect(await forget()).toMatchObject({ access: "off", rows: [] });
  expect(readdirSync(profile)).toEqual([]);
  await source.request({ type: "allow", projectId }, yes);
  hub.trouble.set("/check-runs", "slow");
  hub.calls.length = 0;
  const reading = source.request({ type: "check", projectId, itemIds }, no);
  await vi.waitFor(() => expect(hub.calls).toHaveLength(2));
  await source.request({ type: "forget", projectId }, no);
  // Allowed again meanwhile: the old read's result still counts for nothing.
  await source.request({ type: "allow", projectId }, yes);
  expect(await reading).toMatchObject({ access: "on", rows: [] });
  expect(hub.calls).toHaveLength(2);
  expect(readFileSync(file, "utf8")).not.toContain("saved");
});

test("turning it off ends the permission even when the file can't be written", async () => {
  const [one, two] = [bench(), bench()];
  const d = await allowed([one, two]);
  const { ask, check, forget, file, start, asker, projectId, itemIds } = d;
  await check();
  // Another project's permission is still to be written, so the file can't just go.
  await ask({ type: "allow", projectId: two.state.p.id }, yes);
  // A folder where the new file is first written makes every write fail.
  mkdirSync(`${file}.tmp`);
  expect(await forget()).toMatchObject({ access: "off", rows: [] });
  expect(existsSync(file)).toBe(false);
  expect(await asker(start())({ type: "check", projectId, itemIds })).toMatchObject({
    access: "off",
    calls: [],
  });
  // A yes that can't be saved is no permission.
  mkdirSync(`${file}.tmp`);
  await expect(asker(start())({ type: "allow", projectId }, yes)).rejects.toThrow();
  expect(await check()).toMatchObject({ access: "off", calls: [] });
});

test("deleting the file ends the permission, even with a read under way", async () => {
  const { check, status, hub, at, file, source, clock, projectId } = await allowed();
  const meanwhile = (act: () => Promise<unknown>) => {
    at.request = async (input, init) => {
      const response = await hub.request(input, init);
      if (String(input).includes("/status?")) await act();
      return response;
    };
  };
  // The read is not what brings it back.
  meanwhile(async () => rmSync(file));
  expect(await check()).toMatchObject({ access: "off", rows: [], calls: every });
  expect(existsSync(file)).toBe(false);
  await source.request({ type: "allow", projectId }, yes);
  // Nor does an old read count under a new yes.
  meanwhile(async () => {
    rmSync(file);
    clock.now += 1;
    await source.request({ type: "allow", projectId }, yes);
  });
  expect(await check()).toMatchObject({ access: "on", rows: [], calls: every });
  expect(await status()).not.toHaveProperty("at");
});

test("a link that changes during a read ends it before the next request", async () => {
  const { one, check, hub, at, file } = await allowed();
  at.request = async (input, init) => {
    const response = await hub.request(input, init);
    one.relink(null);
    return response;
  };
  expect(await check()).toMatchObject({ access: "unlinked", rows: [], calls: every.slice(0, 1) });
  expect(existsSync(file) ? readFileSync(file, "utf8") : "").not.toContain("saved");
  // After the last answer nothing more is sent, and the result is still dropped.
  one.relink(repo);
  const again = await allowed();
  again.at.request = async (input, init) => {
    const response = await again.hub.request(input, init);
    if (String(input).includes("/status?")) again.one.relink("demo/other");
    return response;
  };
  expect(await again.check()).toMatchObject({ access: "off", rows: [], calls: every });
  expect(existsSync(again.file) ? readFileSync(again.file, "utf8") : "").not.toContain("saved");
});

test("a damaged, oversized or unknown file reads as permission off", async () => {
  const { check, status, file, saved, one, projectId } = await allowed();
  await check();
  const good = saved();
  const entry = good.projects[projectId] as z.infer<typeof pullsFile>["projects"][string];
  const holds = (value: unknown) => writeFileSync(file, JSON.stringify(value));
  for (const [why, write] of [
    ["not JSON", () => writeFileSync(file, "{")],
    ["empty", () => writeFileSync(file, "")],
    ["another version", () => holds({ ...good, version: 2 })],
    [
      "an unknown field",
      () => holds({ ...good, projects: { [projectId]: { ...entry, all: true } } }),
    ],
    ["no repository", () => holds({ ...good, projects: { [projectId]: { ...entry, repo: "x" } } })],
    [
      "another repository",
      () => holds({ ...good, projects: { [projectId]: { ...entry, repo: "demo/other" } } }),
    ],
    ["another link", () => holds({ ...good, projects: { [projectId]: { ...entry, link: 1 } } })],
    [
      "a link of another time",
      () => holds({ ...good, projects: { [projectId]: { ...entry, linkedAt: noon - 1 } } }),
    ],
    ["another project", () => holds({ ...good, projects: { other: entry } })],
    ["a damaged neighbour", () => holds({ ...good, projects: { ...good.projects, other: 1 } })],
    ["too large", () => writeFileSync(file, JSON.stringify(good) + " ".repeat(fileBytes))],
    ["a list", () => holds([])],
    [
      "a prototype",
      () => writeFileSync(file, `{"version":1,"projects":{"__proto__":${JSON.stringify(entry)}}}`),
    ],
  ] as const) {
    write();
    expect(await status(), why).toMatchObject({ access: "off", rows: [], calls: [] });
    write();
    expect(await check({ refresh: true }), why).toMatchObject({ access: "off", calls: [] });
  }
  rmSync(file, { force: true });
  mkdirSync(file);
  expect(await check({ refresh: true })).toMatchObject({ access: "off", calls: [] });
  rmSync(file, { recursive: true });
  if (process.platform !== "win32") {
    const elsewhere = join(temp(), "copy.json");
    writeFileSync(elsewhere, JSON.stringify(good));
    symlinkSync(elsewhere, file);
    expect(await check({ refresh: true })).toMatchObject({ access: "off", calls: [] });
    rmSync(file);
  }
  holds(good);
  expect(await status()).toMatchObject({ access: "on", rows: [{ number: 41 }], calls: [] });
  expect(one.state.p.id).toBe(projectId);
});

test("a project named like a built-in finds no permission", async () => {
  for (const id of ["constructor", "__proto__", "toString"]) {
    const one = bench(repo, id);
    const itemIds = [one.file()];
    const { ask, file } = desk([one]);
    writeFileSync(file, JSON.stringify({ version: 1, projects: {} }));
    expect(await ask({ type: "check", projectId: id, itemIds })).toMatchObject({
      access: "off",
      calls: [],
    });
  }
});

test("saved results of another repository are dropped, and the permission stays", async () => {
  const { check, status, file, saved, projectId } = await allowed();
  await check();
  const data = saved();
  const entry = data.projects[projectId];
  if (!entry?.saved) throw Error("Nothing saved");
  entry.saved.repo = "demo/other";
  writeFileSync(file, JSON.stringify(data));
  const reply = await status();
  expect(reply).toMatchObject({ access: "on", rows: [] });
  expect(reply).not.toHaveProperty("at");
  expect((await check()).calls).toEqual(every);
});

/* When it reads */

test("nothing is sent at start or on a timer, nor once the window has closed", async () => {
  const { start, hub, itemIds, projectId, pass } = await allowed();
  vi.useFakeTimers();
  const source = start();
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(3 * hour);
  expect(hub.calls).toEqual([]);
  vi.useRealTimers();
  source.stop();
  pass(hour);
  for (const type of ["status", "check"])
    await expect(source.request({ type, projectId, itemIds }, yes)).rejects.toThrow("closed");
  for (const type of ["allow", "forget"])
    await expect(source.request({ type, projectId }, yes)).rejects.toThrow("closed");
  expect(hub.calls).toEqual([]);
});

test("closing the window stops a read and those behind it, and keeps nothing of them", async () => {
  const { source, hub, itemIds, projectId, file } = await allowed();
  hub.trouble.set("/check-runs", "slow");
  const request = { type: "check", projectId, itemIds };
  const reads = [source.request(request, no), source.request({ ...request, refresh: true }, no)];
  const ended = Promise.allSettled(reads);
  await vi.waitFor(() => expect(hub.calls).toHaveLength(2));
  source.stop();
  expect((await ended).map((r) => r.status)).toEqual(["rejected", "rejected"]);
  expect(hub.calls).toHaveLength(2);
  expect(readFileSync(file, "utf8")).not.toContain("saved");
  // A yes given after the window closed is not kept either.
  const d = desk();
  let answer = (_: boolean) => {};
  const one = bench();
  const late = desk([one], d.profile);
  const prompt = late.source.request(
    { type: "allow", projectId: one.state.p.id },
    () => new Promise<boolean>((resolve) => (answer = resolve)),
  );
  late.source.stop();
  answer(true);
  await expect(prompt).rejects.toThrow("closed");
  expect(existsSync(late.file)).toBe(false);
});

test("a crashed page stops its read, and the next one starts afresh", async () => {
  const { source, hub, itemIds, projectId, check } = await allowed();
  hub.trouble.set("/check-runs", "slow");
  const read = source.request({ type: "check", projectId, itemIds }, no);
  await vi.waitFor(() => expect(hub.calls).toHaveLength(2));
  source.cancel();
  expect(await read).toMatchObject({ access: "on", rows: [] });
  hub.trouble.clear();
  expect((await check()).calls).toEqual(every);
});

test("two that open together share one read", async () => {
  const { source, hub, itemIds, projectId, one } = await allowed();
  const other = one.file("Another");
  const request = { type: "check", projectId, itemIds };
  const replies = await Promise.all([
    source.request(request, no),
    source.request(request, no),
    source.request({ ...request, itemIds: [other] }, no),
    source.request({ ...request, refresh: true }, no),
    source.request({ ...request, refresh: true }, no),
  ]);
  for (const i of [0, 1, 3, 4]) expect(replies[i]).toMatchObject({ rows: [{ number: 41 }] });
  // One for the first three, and one for the two Refreshes.
  expect(hub.calls).toEqual([...every, ...every]);
  expect(hub.together).toBe(1);
});

test("Refresh reads again at most every ten seconds", async () => {
  const { check, clock } = await allowed();
  expect((await check({ refresh: true })).calls).toEqual(every);
  clock.now += refreshMs - 1;
  expect((await check({ refresh: true })).calls).toEqual([]);
  clock.now += 1;
  expect((await check({ refresh: true })).calls).toEqual(every);
  // A clock set back does not hold it.
  clock.now -= hour;
  expect((await check({ refresh: true })).calls).toEqual(every);
});

test("after a failure Hub waits five minutes by itself, but not for Refresh", async () => {
  const { check, hub, pass, status, start, asker, projectId, itemIds } = await allowed();
  hub.trouble.set("", "offline");
  const failed = await check();
  expect(failed).toMatchObject({ problem: { reason: "offline", at: noon }, rows: [] });
  expect(failed.calls).toHaveLength(1);
  hub.trouble.clear();
  pass(pauseMs - 1);
  expect(await check()).toMatchObject({ problem: { reason: "offline" }, calls: [] });
  // Nor after a restart.
  const later = asker(start());
  expect((await later({ type: "check", projectId, itemIds })).calls).toEqual([]);
  pass(1);
  const good = await check();
  expect(good.calls).toEqual(every);
  expect(good).not.toHaveProperty("problem");
  pass(3 * minute);
  hub.trouble.set("", "offline");
  // The dated result stays beside the problem.
  expect(await check()).toMatchObject({
    problem: { reason: "offline" },
    rows: [{ number: 41, pull: { at: noon + pauseMs } }],
  });
  hub.trouble.clear();
  expect((await check({ refresh: true })).calls).toEqual(every);
  expect(await status()).not.toHaveProperty("problem");
});

test("GitHub's limit holds every project back, Refresh too, until its time", async () => {
  const [one, two] = [bench(), bench()];
  const d = await allowed([one, two]);
  const { check, forget, ask, asker, start, hub, clock, projectId } = d;
  const other = { type: "check", projectId: two.state.p.id, itemIds: [two.file()] };
  await ask({ type: "allow", projectId: two.state.p.id }, yes);
  const limited = { status: 429, headers: { "retry-after": "1200" } };
  hub.trouble.set("", limited);
  const until = noon + 20 * minute;
  expect(await check()).toMatchObject({ problem: { reason: "limited", until } });
  hub.trouble.clear();
  clock.now += 19 * minute;
  const held = { problem: { reason: "limited", until }, calls: [] };
  expect(await check({ refresh: true })).toMatchObject(held);
  expect(await ask(other)).toMatchObject(held);
  expect(await ask({ ...other, refresh: true })).toMatchObject(held);
  // A restart finds it in the file.
  expect(await asker(start())({ ...other, refresh: true })).toMatchObject(held);
  // Turning the project off and on is no way round it.
  await forget();
  await ask({ type: "allow", projectId }, yes);
  expect(await check({ refresh: true })).toMatchObject(held);
  expect(await ask({ ...other, refresh: true })).toMatchObject(held);
  clock.now = until;
  expect((await ask({ ...other, refresh: true })).calls).toEqual(every);
  expect((await check()).calls).toEqual(every);
});

test("a wait in the file ends within an hour, whatever the file or the clock says", async () => {
  const { check, start, asker, file, saved, clock, projectId, itemIds } = await allowed();
  await check();
  const data = saved();
  const entry = data.projects[projectId];
  if (!entry?.saved) throw Error("Nothing saved");
  const read = async (at: number, until: number, now: number) => {
    const problem = { reason: "limited" as const, at, until };
    const next = { ...entry, saved: { ...entry.saved, problem } };
    writeFileSync(file, JSON.stringify({ version: 1, projects: { [projectId]: next } }));
    clock.now = now;
    const input = { type: "check", projectId, itemIds, refresh: true };
    return (await asker(start())(input)).calls.length;
  };
  const never = 8.64e15;
  expect(await read(noon, never, noon + pullLimits.maxWaitMs - 1)).toBe(0);
  expect(await read(noon, never, noon + pullLimits.maxWaitMs)).toBe(3);
  // Written by a clock since set back.
  expect(await read(noon + 9 * hour, noon + 10 * hour, noon)).toBe(3);
});

test("below ten requests left Hub reads only on Refresh, and at none it waits", async () => {
  const { check, hub, clock } = await allowed();
  hub.left = reserve + 2;
  expect((await check()).calls).toEqual(every);
  clock.now += 3 * minute;
  // Nine left.
  expect(await check()).toMatchObject({ rows: [{ number: 41 }], calls: [] });
  expect((await check({ refresh: true })).calls).toEqual(every);
  clock.now += minute;
  hub.left = 3;
  expect((await check({ refresh: true })).calls).toEqual(every);
  clock.now += minute;
  expect(await check({ refresh: true })).toMatchObject({
    problem: { reason: "limited", until: noon + hour },
    calls: [],
  });
  clock.now = noon + hour;
  hub.left = 60;
  hub.resetsAt = noon + 2 * hour;
  expect((await check()).calls).toEqual(every);
});

/* The file's size, and where it never goes */

test("the file stays within a megabyte, dropping the oldest results and no permission", async () => {
  const { check, hub, file, saved, projectId } = await allowed();
  const wide = "\u6f22";
  const pull = (number: number): SavedPull => ({
    number,
    title: wide.repeat(pullLimits.title),
    author: wide.repeat(pullLimits.author),
    branch: wide.repeat(pullLimits.branch),
    state: "open",
    sha: shaOf(number),
    items: [],
    at: noon,
  });
  const data = saved();
  const size = () => Buffer.byteLength(JSON.stringify(data));
  // Other projects fill the file, the first one longest ago, until one more line is too much.
  for (let i = 0; size() < fileBytes; i++) {
    const results = { repo, at: noon + i, pulls: [] as SavedPull[], missing: [] };
    data.projects[`other-${i}`] = {
      repo,
      link: 2,
      linkedAt: noon,
      allowedAt: noon,
      saved: results,
    };
    for (let n = 1; n <= pullLimits.kept && size() < fileBytes; n++) results.pulls.push(pull(n));
    if (size() >= fileBytes) results.pulls.pop();
    if (results.pulls.length < pullLimits.kept) break;
  }
  expect(size()).toBeLessThanOrEqual(fileBytes);
  writeFileSync(file, JSON.stringify(data));
  const names = Object.keys(data.projects);
  expect(names.length).toBeGreaterThan(5);
  // This read brings thirty wide lines of its own.
  hub.pulls = [41, ...Array.from({ length: 29 }, (_, i) => 100 + i)].map((n) =>
    apiPull(n, {
      title: `${n === 41 ? "PS-1 " : ""}${wide.repeat(400)}`,
      branch: wide.repeat(400),
    }),
  );
  expect(await check()).toMatchObject({ rows: [{ number: 41 }], calls: every });
  expect(statSync(file).size).toBeLessThanOrEqual(fileBytes);
  const after = saved().projects;
  expect(Object.keys(after)).toEqual(names);
  expect(after[projectId]?.saved?.pulls).toHaveLength(30);
  expect(names.filter((name) => !after[name]?.saved)).toEqual(["other-0"]);
});

test("the permission and what was read stay out of the catalog, backups and exports", async () => {
  const profile = temp();
  const path = join(profile, "catalog.sqlite");
  const store = await openCatalog(path);
  try {
    const p = store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Presets", key: "PS" },
    });
    const at = new Date(noon).toISOString();
    store.recordRemote(p.id, 1, { repo, branch: "main", stars: 0, issues: 0, at });
    const fields = { kind: "Issue" as const, title: "Find items" };
    const action = { type: "create" as const, fields };
    store.work(
      { projectId: p.id, requestId: crypto.randomUUID(), expectedRevision: 2, action },
      "owner",
    );
    const itemIds = store
      .get(p.id)
      ?.history.flatMap(({ work }) => (work?.type === "create" ? [work.item.id] : []));
    const hub = fakeGitHub();
    hub.resetsAt = noon + hour;
    hub.pulls = [apiPull(41, { title: "PS-1 UNIQUE-TITLE" })];
    const source = pullsSource({
      profile,
      ...publicOnly(profile),
      project: store.get,
      request: hub.request,
      now: () => noon,
    });
    await source.request({ type: "allow", projectId: p.id }, yes);
    const reply = await source.request({ type: "check", projectId: p.id, itemIds }, no);
    expect(reply.rows).toMatchObject([{ number: 41 }]);
    expect(readFileSync(join(profile, pullsFileName), "utf8")).toContain("UNIQUE-TITLE");
    expect(store.get(p.id)?.revision).toBe(3);
    const backup = await saveBackup(path);
    const out = join(temp(), "export");
    await exportCatalog(profile, out);
    for (const folder of [backup, out])
      for (const name of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
        expect(name).not.toContain("pulls-v1");
        const one = join(folder, name);
        if (statSync(one).isFile())
          expect(readFileSync(one, "latin1")).not.toContain("UNIQUE-TITLE");
      }
  } finally {
    store.close();
  }
});

test("a smoke run reads and writes no file, and gets no permission", async () => {
  const { start, file, projectId, itemIds, hub, saved, clock } = await allowed();
  const before = JSON.stringify(saved());
  clock.now += minute;
  const smoke = start({ readOnly: true });
  hub.calls.length = 0;
  for (const input of [
    { type: "allow", projectId },
    { type: "check", projectId, itemIds, refresh: true },
    { type: "forget", projectId },
  ])
    expect(await smoke.request(input, yes)).toMatchObject({ access: "off", repo, rows: [] });
  expect(hub.calls).toEqual([]);
  expect(JSON.stringify(JSON.parse(readFileSync(file, "utf8")))).toBe(before);
});

test("an older build finds every permission, and one taken away in either stays away (B164)", async () => {
  const [one, two] = [bench(), bench("demo/lamp", "lamp")];
  const itemIds = [one.file()];
  const { ask, start, profile, file, hub, pass, saved } = desk([one, two]);
  const [mine, other] = [one.state.p, two.state.p];
  hub.pulls = [apiPull(41, { title: "PS-1: find items", state: "merged" })];
  for (const { id: projectId } of [mine, other]) await ask({ type: "allow", projectId }, yes);
  const check = { type: "check", projectId: mine.id, itemIds };
  await ask(check);
  const told = (p: typeof mine) => start().told(p);
  expect(told(mine)).toEqual([{ id: shaOf(41), merged: true, into: "main" }]);
  // The build before this one knows no such field, and takes a file with one for damaged.
  const text = readFileSync(file, "utf8");
  expect(text).toContain(shaOf(41));
  expect(text).not.toContain("into");
  expect(Object.keys(saved().projects).sort()).toEqual([mine.id, other.id].sort());
  // What that build read later has no branch, also when the same pull request was turned to another.
  const later = saved();
  for (const pull of later.projects[mine.id]?.saved?.pulls ?? []) pull.at += 1;
  writeFileSync(file, JSON.stringify(later));
  expect(told(mine)).toEqual([{ id: shaOf(41), merged: true }]);
  // A permission taken away there is away here, and the other way round.
  pass(minute);
  await ask({ ...check, refresh: true });
  const without = saved();
  delete without.projects[mine.id];
  writeFileSync(file, JSON.stringify(without));
  expect(told(mine)).toEqual([]);
  expect(await ask({ type: "status", projectId: mine.id, itemIds })).toMatchObject({
    access: "off",
  });
  await ask({ type: "forget", projectId: other.id });
  expect(readdirSync(profile)).toEqual([]);
  // Whatever stands in the second file, it allows nothing and proves nothing.
  await ask({ type: "allow", projectId: mine.id }, yes);
  await ask(check);
  for (const bad of [
    "",
    "{}",
    "x",
    JSON.stringify({ version: 1, projects: { [mine.id]: [{}] } }),
  ]) {
    writeFileSync(join(profile, intoFileName), bad);
    expect(told(mine)).toEqual([{ id: shaOf(41), merged: true }]);
  }
  rmSync(file);
  expect(told(mine)).toEqual([]);
});
