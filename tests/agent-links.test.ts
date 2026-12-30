import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, parse } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  type AgentLinksOptions,
  agentLinks,
  askedMost,
  repositoryAt,
} from "../apps/desktop/agentLinks";
import { type Caller, Sessions } from "../apps/desktop/agents";
import { manageLocation } from "../apps/desktop/locations";
import { saveReply } from "../apps/desktop/projects";
import { pullsSource } from "../apps/desktop/pulls";
import type { Project } from "../packages/contracts";
import { locationAction } from "../packages/contracts/locations";
import { linkWords } from "../packages/core/agentLinks";
import { list } from "../packages/core/index";
import { linkedRepo } from "../packages/core/pulls";
import { callOwner } from "../packages/platform/channel";
import { repositoryOf } from "../packages/platform/git";
import { inspectLocation, ownPlace, plainPath } from "../packages/platform/locations";
import { openCatalog } from "../packages/sqlite";
import { fakeGitHub, fakeKey } from "./fixtures/github";
import { hour, noon, pocket } from "./fixtures/pulls";

/* PH-186: an agent links its own project's folder and GitHub repository. Made-up folders with only
   what Git leaves in them, a fake GitHub, and no real key. */
beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw Error("A test reached for the network");
  });
});
const folders: string[] = [];
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true });
});
function temp() {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "hub-links-")));
  folders.push(folder);
  return folder;
}
const remote = (url: string, name = "origin") => `[remote "${name}"]\n\turl = ${url}\n`;
/** What makes a folder the main one of a Git repository. */
function git(path: string, config = "") {
  const meta = join(path, ".git");
  for (const dir of ["objects", "refs"]) mkdirSync(join(meta, dir), { recursive: true });
  writeFileSync(join(meta, "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(meta, "config"), config);
  return path;
}
function print(path: string): string {
  const all = createHash("sha256");
  for (const one of readdirSync(path, { withFileTypes: true })) {
    const file = join(path, one.name);
    all.update(one.name).update(one.isDirectory() ? print(file) : readFileSync(file));
  }
  return all.digest("hex");
}
const secret = fakeKey();

async function desk(more: Partial<AgentLinksOptions> = {}) {
  const root = temp();
  const [home, profile, work] = ["home", "profile", "work"].map((name) => join(root, name)) as [
    string,
    string,
    string,
  ];
  const hub = join(home, "Project Hub");
  for (const path of [join(hub, "_hub"), profile, work]) mkdirSync(path, { recursive: true });
  const file = join(profile, "catalog.sqlite");
  const store = await openCatalog(file);
  closers.push(() => store.close());
  const clock = { now: noon };
  const { held, keys } = pocket(profile, () => clock.now);
  /** What was asked of GitHub: the repository, and whether a key went along. */
  const sent: string[] = [];
  /** The answer for a repository without a key: public facts, or a status. */
  const open = new Map<string, object | number | "offline" | "renamed">();
  const hidden = new Map<string, ReturnType<typeof fakeGitHub>>();
  const request = (async (input, init) => {
    const repo = String(input).slice("https://api.github.com/repos/".length);
    const key = new Headers(init?.headers).has("authorization");
    sent.push(`${repo}${key ? " with a key" : ""}`);
    const one = hidden.get(repo);
    if (key && one) return one.request(input, init);
    if (key) throw Error("The key went to another repository");
    const said = open.get(repo) ?? 404;
    if (said === "offline") throw new TypeError("fetch failed");
    // As Node's fetch refuses GitHub's 301 for a renamed one.
    if (said === "renamed")
      throw new TypeError("fetch failed", { cause: Error("unexpected redirect") });
    if (typeof said === "number") return new Response("{}", { status: said });
    return Response.json({
      ...{ full_name: repo, private: false, default_branch: "main" },
      ...{ open_issues_count: 3, stargazers_count: 1, ...said },
    });
  }) as typeof fetch;
  const pulls = pullsSource({
    ...{ profile, keys, request, now: () => clock.now },
    project: store.get,
    projects: () => list(store).projects,
    record: store.recordRemote,
  });
  const linked: string[] = [];
  const links = agentLinks({
    ...{ store, request, now: () => clock.now, repository: repositoryOf },
    places: async () => ({ home, hub: [profile, hub, join(hub, "_hub")] }),
    withKey: pulls.linkFor,
    linked: (p) => linked.push(p.id),
    ...more,
  });
  const asked: string[] = [];
  let answer: () => boolean = () => false;
  const confirm = async (title: string, detail: string) => {
    asked.push(`${title}\n${detail}`);
    return answer();
  };
  const caller = (name = "Builder"): Caller => ({ authorize() {}, client: "g", name });
  const add = (title: string) =>
    store.save({
      ...{ version: 2, requestId: crypto.randomUUID(), expectedRevision: 0 },
      fields: { title },
    }).id;
  const now = (id: string) => store.get(id) as Project;
  const at = (id: string) => ({ projectId: id, expectedRevision: now(id).revision });
  const attach = (id: string, path: string, extra: object = {}, by = caller()) =>
    links.run(by, { action: "attach", kind: "git", path, ...at(id), ...extra }, confirm);
  const github = (id: string, by = caller()) =>
    links.run(by, { action: "github", ...at(id) }, confirm);
  /** The owner's own way, in Hub's window. */
  const own = (input: object, path?: string) =>
    manageLocation(store, input, {
      choose: async () => path,
      confirm: async (title, detail) => {
        asked.push(`${title}\n${detail}`);
        return true;
      },
    });
  const repo = (name: string, config = "") => {
    mkdirSync(join(work, name), { recursive: true });
    return git(join(work, name), config);
  };
  const saveKey = async () => {
    held.text = secret;
    await pulls.keys({ type: "save", account: "demo" }, async () => true);
  };
  return {
    ...{ root, home, hub, profile, work, file, store, clock, sent, open, hidden, pulls, linked },
    ...{ links, asked, caller, add, now, at, attach, github, own, repo, saveKey, confirm },
    answers: (say: () => boolean) => {
      answer = say;
    },
  };
}

test("an agent links its project's repository by its path, without a window or a question", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const path = d.repo("synth", remote("https://github.com/demo/synth.git"));
  const before = print(path);
  const said = await d.attach(id, `${path.replaceAll("\\", "/")}/`);
  expect(said).toMatchObject({ ok: true, says: expect.stringContaining("demo/synth on GitHub") });
  const p = d.now(id);
  expect(p.locations).toMatchObject([{ kind: "git", path }]);
  expect(p.history.at(-1)).toMatchObject({
    ...{ actor: "Agent", agent: "Builder" },
    location: { before: null, after: { path, kind: "git" } },
  });
  expect(d.asked).toEqual([]);
  // Nothing in the folder changes, and nothing is asked of GitHub.
  expect(print(path)).toBe(before);
  expect(d.sent).toEqual([]);
  // The same again finds it linked, and writes nothing.
  expect(await d.attach(id, path)).toMatchObject({ ok: true, says: /already/ });
  expect(d.now(id).revision).toBe(p.revision);
});

test("the path of an agent's link is in no entry that can leave the computer", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const path = d.repo("UNIQUE-FOLDER");
  expect(await d.attach(id, path)).toMatchObject({ ok: true });
  const db = new DatabaseSync(d.file, { readOnly: true });
  const rows = db.prepare("SELECT record FROM history").all();
  db.close();
  const last = JSON.parse(String(rows.at(-1)?.record));
  expect(last).toMatchObject({ actor: "Agent", agent: "Builder", computer: "location" });
  expect(JSON.stringify(rows)).not.toContain("UNIQUE-FOLDER");
});

test("a drive, the owner's home folder and Hub's own folders are refused, however they are written", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const inside = join(d.profile, "agents", "repo");
  mkdirSync(inside, { recursive: true });
  // Each is the main folder of a repository, so that only its place can be the reason.
  for (const path of [d.root, d.home, d.profile, d.hub, join(d.hub, "_hub"), inside]) git(path);
  const upper = process.platform === "win32" ? [d.home.toUpperCase()] : [];
  for (const [path, why] of [
    [d.home, linkWords.home],
    ...upper.map((path) => [path, linkWords.home] as const),
    [d.root, linkWords.home],
    [d.profile, linkWords.hub],
    [d.hub, linkWords.hub],
    [join(d.hub, "_hub"), linkWords.hub],
    [inside, linkWords.hub],
  ] as const)
    expect(await d.attach(id, path), path).toEqual({ ok: false, reason: "unsafe", why });
  const drive = await d.attach(id, parse(d.root).root);
  expect(drive).toMatchObject({ ok: false });
  expect(d.now(id).revision).toBe(1);
  expect(d.asked).toEqual([]);
});

test("a drive counts as one, and Hub's own folders are known behind another path", async () => {
  const d = await desk();
  const places = { home: d.home, hub: [] };
  expect(await ownPlace({ path: parse(d.root).root }, places)).toBe("drive");
  // Hub's folder is reached through a link, as when the owner moved it to another disk.
  symlinkSync(d.work, join(d.root, "behind"), "junction");
  const hub = [join(d.root, "behind")];
  expect(await ownPlace({ path: d.repo("inside") }, { home: d.home, hub })).toBe("hub");
  expect(await ownPlace({ path: d.work }, { home: d.home, hub })).toBe("hub");
  expect(await ownPlace({ path: d.profile }, { home: d.home, hub })).toBeUndefined();
});

test("when Hub can't tell where its own folders are, it links nothing and says so", async () => {
  const d = await desk({ places: async () => ({ home: "\0", hub: [] }) });
  const id = d.add("Synth");
  expect(await d.attach(id, d.repo("synth"))).toMatchObject({
    ...{ ok: false, reason: "inaccessible", why: linkWords.unsure },
  });
  expect(d.now(id).revision).toBe(1);
});

test("a folder above Hub's data is refused too, and one beside it isn't", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const other = join(d.root, "elsewhere");
  mkdirSync(join(other, "home"), { recursive: true });
  const links = agentLinks({
    ...{ store: d.store, request: fetch, repository: repositoryOf, withKey: d.pulls.linkFor },
    places: async () => ({
      home: join(other, "home"),
      hub: [join(d.work, "data"), join(d.root, "not there")],
    }),
  });
  mkdirSync(join(d.work, "data"));
  git(d.work);
  const send = (path: string) =>
    links.run(d.caller(), { action: "attach", kind: "git", path, ...d.at(id) }, d.confirm);
  expect(await send(d.work)).toMatchObject({ ok: false, why: linkWords.hub });
  expect(await send(d.repo("beside"))).toMatchObject({ ok: true });
});

test("what isn't the main folder of a repository on this computer is refused, and Hub says why", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const plain = join(d.work, "plain");
  const tree = join(d.work, "tree");
  for (const path of [plain, tree]) mkdirSync(path);
  writeFileSync(join(tree, ".git"), "gitdir: ../main/.git/worktrees/tree");
  const main = d.repo("main");
  mkdirSync(join(main, "src"));
  symlinkSync(main, join(d.work, "link"), "junction");
  writeFileSync(join(d.work, "file"), "text");
  for (const [path, reason, why] of [
    [plain, "invalid-git", /with a \.git folder of its own/],
    [join(main, "src"), "invalid-git", /isn't the main folder/],
    [tree, "invalid-git", /worktree or a submodule/],
    [join(d.work, "gone"), "missing", /no folder at this path/],
    [join(d.work, "file"), "changed", /isn't a folder/],
    [join(d.work, "link"), "unsafe", /symbolic links, junctions/],
    ["main", "unsafe", /full path/],
    ["\\\\server\\share\\main", "unsafe", /network shares/],
  ] as const) {
    const said = await d.attach(id, path);
    expect(said, path).toMatchObject({ ok: false, reason, why: expect.stringMatching(why) });
    expect(said, path).toMatchObject({ why: expect.stringContaining("Nothing was linked.") });
  }
  // Only a repository goes by its path. For any other folder the owner chooses.
  expect(await d.attach(id, plain, { kind: "folder" })).toMatchObject({ why: linkWords.kind });
  expect(await d.attach(id, main, { kind: "folder" })).toMatchObject({ why: linkWords.kind });
  expect(d.now(id).revision).toBe(1);
  expect(d.asked).toEqual([]);
});

test("a folder that another project has is refused, also when it got it a moment ago", async () => {
  const d = await desk();
  const [mine, other] = [d.add("Synth"), d.add("Drum machine")];
  const path = d.repo("shared");
  expect(await d.attach(other, path)).toMatchObject({ ok: true });
  expect(await d.attach(mine, path)).toMatchObject({
    ...{ ok: false, reason: "duplicate" },
    why: expect.stringContaining("“Drum machine” in Hub has this folder already"),
  });
  // Another project takes it while Hub still looks at this one.
  const late = d.repo("late");
  const links = agentLinks({
    ...{ store: d.store, request: fetch, repository: repositoryOf, withKey: d.pulls.linkFor },
    places: async () => ({ home: d.home, hub: [d.profile] }),
    through: async (write) => {
      await d.attach(other, late);
      return write();
    },
  });
  const input = { action: "attach", kind: "git", path: late, ...d.at(mine) };
  expect(await links.run(d.caller(), input, d.confirm)).toMatchObject({ reason: "duplicate" });
  expect(d.now(mine).locations).toEqual([]);
});

test("a plain folder becomes the repository it is, for an agent and for the owner", async () => {
  const d = await desk();
  for (const by of ["agent", "owner"] as const) {
    const id = d.add(`For the ${by}`);
    const path = d.repo(by);
    await d.own({ action: "attach", kind: "folder", ...d.at(id) }, path);
    const [had] = d.now(id).locations;
    d.asked.length = 0;
    if (by === "agent") expect(await d.attach(id, path)).toMatchObject({ ok: true });
    else await d.own({ action: "attach", kind: "git", ...d.at(id) }, path);
    expect(d.now(id).locations).toMatchObject([{ id: had?.id, kind: "git", path }]);
    expect(d.now(id).history.at(-1)).toMatchObject({
      ...{ actor: by === "agent" ? "Agent" : "Owner" },
      location: { before: { kind: "folder" }, after: { kind: "git" } },
    });
    if (by === "agent") expect(d.asked).toEqual([]);
    else expect(d.asked).toEqual([expect.stringContaining("linked as a plain folder now")]);
    // It doesn't go the other way, and the same twice is refused as before.
    expect(await d.own({ action: "attach", kind: "folder", ...d.at(id) }, path)).toMatchObject({
      reason: "duplicate",
    });
  }
});

test("a folder that moved or was replaced needs the owner, who then chooses it", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const path = d.repo("synth");
  await d.attach(id, path);
  const moved = join(d.work, "moved");
  renameSync(path, moved);
  expect(await d.attach(id, moved)).toMatchObject({ reason: "changed", why: linkWords.moved });
  d.repo("synth");
  expect(await d.attach(id, path)).toMatchObject({ reason: "changed", why: linkWords.moved });
  expect(d.now(id).locations).toHaveLength(1);
});

test("what the owner unlinked waits for their yes before an agent links it again", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const path = d.repo("synth");
  await d.attach(id, path);
  const locationId = d.now(id).locations[0]?.id;
  await d.own({ action: "detach", locationId, ...d.at(id) });
  d.asked.length = 0;
  expect(await d.attach(id, path)).toEqual({ ok: false, reason: "cancelled" });
  expect(d.asked).toEqual([expect.stringMatching(/again\?[\s\S]*You unlinked this folder before/)]);
  expect(d.now(id).locations).toEqual([]);
  d.answers(() => true);
  expect(await d.attach(id, path)).toMatchObject({ ok: true });
  // One that the owner never unlinked doesn't ask.
  d.asked.length = 0;
  expect(await d.attach(id, d.repo("second"))).toMatchObject({ ok: true });
  expect(d.asked).toEqual([]);
});

test("a folder of a project that the owner removed from Hub waits for their yes as well", async () => {
  const d = await desk();
  const [old, id] = [d.add("Old synth"), d.add("Synth")];
  const path = d.repo("synth");
  await d.attach(old, path);
  d.store.remove(old);
  expect(await d.attach(id, path)).toMatchObject({ reason: "cancelled" });
  const [question] = d.asked;
  expect(question).toContain("Link this Git repository to “Synth”?");
  expect(question).toContain("You removed “Old synth” from Hub, but it's still linked to this");
  expect(question).not.toMatch(/again\?|new project/);
  // And nothing is linked to the removed one.
  const gone = { projectId: old, expectedRevision: 2 };
  const input = { action: "attach", kind: "git", path: d.repo("other"), ...gone };
  expect(await d.links.run(d.caller(), input, d.confirm)).toMatchObject({ reason: "conflict" });
});

test("changing or removing a link, and choosing a folder, stay with the owner", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const path = d.repo("synth");
  await d.attach(id, path);
  const locationId = d.now(id).locations[0]?.id;
  for (const input of [
    { action: "relink", locationId, ...d.at(id) },
    { action: "detach", locationId, ...d.at(id) },
    { action: "attach", kind: "git", ...d.at(id) },
  ]) {
    expect(d.links.takes(input), input.action).toBe(false);
    // Should one get there all the same, it does nothing.
    const { run } = d.links;
    if (input.action !== "attach")
      expect(await run(d.caller(), input, d.confirm)).toMatchObject({ reason: "invalid" });
  }
  // No path or new address goes along with those, and the window can't send one at all.
  for (const extra of [{ path }, { repo: "demo/other" }])
    for (const action of ["relink", "detach", "github"])
      expect(d.links.takes({ action, locationId, ...extra, ...d.at(id) })).toBe(false);
  expect(
    locationAction.safeParse({ action: "attach", kind: "git", path, ...d.at(id) }).success,
  ).toBe(false);
  expect(locationAction.safeParse({ action: "github", ...d.at(id) }).success).toBe(false);
  const window = { ...d.caller(), client: undefined };
  expect(await d.attach(id, path, {}, window)).toEqual({ ok: false, reason: "invalid" });
});

test("a link that somebody changed meanwhile is a conflict, and work on issues isn't", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const old = d.at(id);
  const action = { type: "create", fields: { kind: "Issue", title: "Find items" } };
  d.store.work({ requestId: crypto.randomUUID(), action, ...old }, "owner");
  expect(await d.attach(id, d.repo("one"), old)).toMatchObject({ ok: true });
  expect(await d.attach(id, d.repo("two"), old)).toMatchObject({
    ...{ reason: "conflict", why: linkWords.changed },
  });
});

test("what changes while the owner is asked counts, and an access that ended links nothing", async () => {
  const d = await desk();
  const unlinked = async (name: string) => {
    const [id, path] = [d.add(name), d.repo(name)];
    await d.attach(id, path);
    await d.own({ action: "detach", locationId: d.now(id).locations[0]?.id, ...d.at(id) });
    return { id, path };
  };
  const during = async (name: string, act: (id: string, path: string) => void, by = d.caller()) => {
    const { id, path } = await unlinked(name);
    d.answers(() => {
      act(id, path);
      return true;
    });
    const said = await d.attach(id, path, {}, by);
    return { said, locations: d.now(id).locations };
  };
  const rename = (id: string) =>
    d.store.save({
      ...{ version: 2, requestId: crypto.randomUUID(), id },
      ...{ expectedRevision: d.now(id).revision, fields: { title: "Another" } },
    });
  expect(await during("renamed", rename)).toMatchObject({
    ...{ said: { reason: "conflict" }, locations: [] },
  });
  const gone = await during("gone", (_, path) => rmSync(path, { recursive: true }));
  expect(gone).toMatchObject({ said: { reason: "missing" }, locations: [] });
  let live = true;
  const caller = {
    ...d.caller(),
    authorize() {
      if (!live) throw Error("Revoked");
    },
  };
  const end = () => {
    live = false;
  };
  expect(await during("revoked", end, caller)).toMatchObject({
    said: { ok: false },
    locations: [],
  });
});

test("a plain folder becomes a repository without a question, and keeps how its path is written", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const path = d.repo("synth");
  const plain = { action: "attach", kind: "folder" };
  // The owner unlinked it once and linked it again, so it's theirs now.
  await d.own({ ...plain, ...d.at(id) }, path);
  await d.own({ action: "detach", locationId: d.now(id).locations[0]?.id, ...d.at(id) });
  await d.own({ ...plain, ...d.at(id) }, path);
  d.asked.length = 0;
  const written = process.platform === "win32" ? path.toLowerCase() : path;
  expect(await d.attach(id, written)).toMatchObject({ ok: true });
  expect(d.asked).toEqual([]);
  expect(d.now(id).locations).toMatchObject([{ kind: "git", path }]);
});

/* The repository on GitHub */

test("an agent links the GitHub repository that the folder belongs to, and can't name another", async () => {
  const d = await desk();
  const id = d.add("Synth");
  await d.attach(id, d.repo("synth", remote("git@github.com:demo/synth.git")));
  d.open.set("demo/synth", {});
  expect(await d.github(id)).toMatchObject({ ok: true, says: /demo\/synth is linked/ });
  expect(d.now(id).history.at(-1)).toMatchObject({
    ...{ actor: "Agent", agent: "Builder" },
    github: { repo: "demo/synth", branch: "main", issues: 3, stars: 1 },
  });
  expect(d.linked).toEqual([id]);
  expect([d.asked, d.sent]).toEqual([[], ["demo/synth"]]);
  // The same again asks GitHub nothing.
  expect(await d.github(id)).toMatchObject({ ok: true, says: /already/ });
  expect(d.sent).toHaveLength(1);
  expect(d.links.takes({ action: "github", repo: "demo/other", ...d.at(id) })).toBe(false);
  // Its pull requests still need the owner's own yes.
  const { access } = await d.pulls.request({ type: "status", projectId: id }, async () => false);
  expect(access).toBe("off");
});

test("a project that is linked to another repository, or was unlinked, needs the owner", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const path = d.repo("synth", remote("https://github.com/demo/synth"));
  await d.attach(id, path);
  d.open.set("demo/synth", {});
  await d.github(id);
  writeFileSync(join(path, ".git", "config"), remote("https://github.com/demo/other"));
  expect(await d.github(id)).toMatchObject({
    ...{ ok: false, reason: "duplicate" },
    why: expect.stringContaining("linked to demo/synth on GitHub, and only the owner changes that"),
  });
  d.store.recordRemote(id, d.now(id).revision, null);
  writeFileSync(join(path, ".git", "config"), remote("https://github.com/demo/synth"));
  d.sent.length = 0;
  expect(await d.attach(id, path)).toMatchObject({ says: /only if they ask you to/ });
  expect(await d.github(id)).toEqual({ ok: false, reason: "cancelled" });
  expect(d.asked).toEqual([expect.stringContaining("You unlinked this project from GitHub")]);
  expect(d.sent).toEqual([]);
  d.answers(() => true);
  expect(await d.github(id)).toMatchObject({ ok: true });
  expect(linkedRepo(d.now(id))).toBe("demo/synth");
});

test("without one clear repository on GitHub nothing is asked, and Hub says why", async () => {
  const d = await desk();
  const id = d.add("Synth");
  expect(await d.github(id)).toMatchObject({ reason: "missing", why: linkWords.noFolder });
  const path = d.repo("synth", remote("https://example.com/demo/synth"));
  await d.attach(id, path);
  expect(await d.github(id)).toMatchObject({ reason: "missing", why: linkWords.noGithub });
  writeFileSync(join(path, ".git", "config"), remote("https://github.com/demo/synth"));
  await d.attach(id, d.repo("second", remote("https://github.com/demo/second")));
  expect(await d.github(id)).toMatchObject({
    why: expect.stringContaining("more than one repository on GitHub: demo/synth and demo/second"),
  });
  // What Hub said on linking the second folder doesn't send the agent there for nothing.
  expect(await d.attach(id, join(d.work, "second"))).toMatchObject({
    says: expect.stringMatching(/belong to more than one repository.*The owner chooses/),
  });
  // One of them can't be read, and it could be another repository.
  rmSync(join(d.work, "second"), { recursive: true });
  expect(await d.github(id)).toMatchObject({ reason: "inaccessible", why: linkWords.unread });
  expect(await d.attach(id, path)).toMatchObject({ says: /leave its GitHub repository to the/ });
  expect(d.sent).toEqual([]);
});

test("the repository of a folder is its origin, and only one at github.com counts", async () => {
  const d = await desk();
  const path = d.repo("synth");
  const at = await inspectLocation(path, "git");
  const upstream = remote("https://github.com/maker/synth.git", "upstream");
  for (const [config, repo] of [
    [upstream + remote("https://github.com/demo/synth.git"), "demo/synth"],
    [upstream, "maker/synth"],
    [remote("ssh://git@github.com/demo/synth"), "demo/synth"],
    [remote("https://user:UNIQUE@github.com/demo/synth"), undefined],
    [remote("https://github.com.example.com/demo/synth"), undefined],
    [remote("C:/elsewhere"), undefined],
    ["", undefined],
  ] as const) {
    writeFileSync(join(path, ".git", "config"), config);
    expect(await repositoryOf(at), config).toBe(repo);
  }
  await expect(repositoryOf({ ...at, kind: "folder" })).rejects.toThrow();
});

test("Hub reads the repository of a folder in a thread of its own, as the app does", async () => {
  const d = await desk();
  const script = join(d.root, "inspection.cjs");
  await build({
    ...{ entryPoints: ["apps/desktop/inspection.ts"], outfile: script, logLevel: "error" },
    ...{ bundle: true, platform: "node", target: "node24" },
  });
  const path = d.repo("synth", remote("https://github.com/demo/synth"));
  const at = await inspectLocation(path, "git");
  expect(await repositoryAt(at, script)).toBe("demo/synth");
  writeFileSync(join(path, ".git", "config"), "");
  expect(await repositoryAt(at, script)).toBeUndefined();
  rmSync(path, { recursive: true });
  await expect(repositoryAt(at, script)).rejects.toThrow();
});

test("a private repository needs the owner's saved key, which goes to that one alone", async () => {
  const d = await desk();
  const id = d.add("Synth");
  await d.attach(id, d.repo("synth", remote("https://github.com/demo/synth")));
  const hub = fakeGitHub("demo/synth", secret);
  hub.left = 5000;
  d.hidden.set("demo/synth", hub);
  const without = await d.github(id);
  expect(without).toMatchObject({
    ...{ ok: false, reason: "missing" },
    why: expect.stringMatching(
      /private, or it was renamed or deleted, and Hub has no key for demo/,
    ),
  });
  expect(d.sent).toEqual(["demo/synth"]);
  await d.saveKey();
  const said = await d.github(id);
  expect(said).toMatchObject({ ok: true, says: /is linked/ });
  expect(d.sent.slice(1)).toEqual(["demo/synth", "demo/synth with a key"]);
  expect(d.now(id).history.at(-1)).toMatchObject({
    ...{ actor: "Agent", agent: "Builder", github: { repo: "demo/synth" } },
  });
  expect(JSON.stringify([said, d.now(id)])).not.toContain(secret);
  // Hub knows that it is private, and the owner still has to allow its pull requests.
  const { access, key } = await d.pulls.request(
    { type: "status", projectId: id },
    async () => false,
  );
  expect({ access, key }).toMatchObject({ access: "off", key: { account: "demo" } });
  expect(d.asked).toEqual([]);
});

test("a key that can't read the repository, or an access that ended, links nothing", async () => {
  const d = await desk();
  const id = d.add("Synth");
  await d.attach(id, d.repo("synth", remote("https://github.com/demo/synth")));
  const hub = fakeGitHub("demo/synth", secret);
  hub.left = 5000;
  d.hidden.set("demo/synth", hub);
  await d.saveKey();
  hub.trouble.set("", { status: 404 });
  expect(await d.github(id)).toMatchObject({
    ...{ ok: false, reason: "inaccessible" },
    why: expect.stringContaining("didn't find this repository with your key"),
  });
  hub.trouble.clear();
  // The owner revokes the access or pauses agents while GitHub answers.
  let live = true;
  const real = hub.request;
  hub.request = async (input, init) => {
    live = false;
    return real(input, init);
  };
  const { revision } = d.now(id);
  expect(await d.github(id, { ...d.caller(), live: () => live })).toMatchObject({ ok: false });
  expect(d.now(id).revision).toBe(revision);
});

test("a folder that the owner unlinks while GitHub is asked no longer names the repository", async () => {
  for (const way of ["public", "private", "asked"] as const) {
    const d = await desk();
    const id = d.add("Synth");
    await d.attach(id, d.repo("synth", remote("https://github.com/demo/synth")));
    const unlink = () => {
      const locationId = d.now(id).locations[0]?.id;
      d.store.setLocation({ action: "detach", locationId, ...d.at(id) }, null);
    };
    if (way === "asked") {
      d.open.set("demo/synth", {});
      await d.github(id);
      d.store.recordRemote(id, d.now(id).revision, null);
      d.sent.length = 0;
      d.answers(() => {
        unlink();
        return true;
      });
    } else if (way === "private") {
      const hub = fakeGitHub("demo/synth", secret);
      hub.left = 5000;
      const real = hub.request;
      hub.request = async (input, init) => {
        unlink();
        return real(input, init);
      };
      d.hidden.set("demo/synth", hub);
      await d.saveKey();
    } else {
      const facts = {
        // Read as the answer is made, which is while Hub waits for it.
        get stargazers_count() {
          unlink();
          return 1;
        },
      };
      d.open.set("demo/synth", facts);
    }
    expect(await d.github(id), way).toMatchObject({ ok: false, reason: "conflict" });
    expect(linkedRepo(d.now(id)), way).toBeUndefined();
    if (way === "asked") expect(d.sent).toEqual([]);
  }
});

test("an access that ends while GitHub answers links no public repository either", async () => {
  const d = await desk();
  const id = d.add("Synth");
  await d.attach(id, d.repo("synth", remote("https://github.com/demo/synth")));
  d.open.set("demo/synth", {});
  const authorize = () => {
    throw Error("Revoked");
  };
  expect(await d.github(id, { ...d.caller(), authorize })).toMatchObject({ ok: false });
  expect(linkedRepo(d.now(id))).toBeUndefined();
});

test("a repository that was renamed at GitHub isn't said to be out of reach", async () => {
  const d = await desk();
  const id = d.add("Synth");
  await d.attach(id, d.repo("synth", remote("https://github.com/demo/synth")));
  d.open.set("demo/synth", "renamed");
  expect(await d.github(id)).toMatchObject({
    ...{ ok: false, reason: "missing", why: expect.stringContaining("it was renamed or deleted") },
  });
});

test("when GitHub can't answer, Hub says so and links nothing", async () => {
  const d = await desk();
  const id = d.add("Synth");
  await d.attach(id, d.repo("synth", remote("https://github.com/demo/synth")));
  for (const [answer, reason, why] of [
    ["offline", "offline", /Couldn't reach GitHub/],
    [429, "limit", /hourly limit/],
  ] as const) {
    d.open.set("demo/synth", answer);
    const said = await d.github(id);
    expect(said).toMatchObject({ ok: false, reason, why: expect.stringMatching(why) });
  }
  expect(linkedRepo(d.now(id))).toBeUndefined();
});

test("agents can't use up what GitHub answers in an hour", async () => {
  const d = await desk();
  const id = d.add("Synth");
  await d.attach(id, d.repo("synth", remote("https://github.com/demo/synth")));
  for (let i = 0; i < askedMost; i++) await d.github(id);
  expect(d.sent).toHaveLength(askedMost);
  expect(await d.github(id)).toMatchObject({ reason: "limit", why: linkWords.often });
  expect(d.sent).toHaveLength(askedMost);
  d.clock.now += hour;
  d.open.set("demo/synth", {});
  expect(await d.github(id)).toMatchObject({ ok: true });
});

/* From an agent's call to its reply */

test("only full access reaches this, a pause stops it, and the list of calls has no path", async () => {
  const d = await desk();
  const id = d.add("Synth");
  const path = d.repo("UNIQUE-FOLDER", remote("https://github.com/demo/synth"));
  const sessions = new Sessions(d.store, (caller, method, input) => {
    if (method !== "manageLocation" || !d.links.takes(input)) throw Error("Another way");
    return d.links.run(caller, input, d.confirm);
  });
  try {
    const { secret: full } = await sessions.open({ type: "session", name: "Builder" });
    const { secret: one } = await sessions.open({
      ...{ type: "grant", name: "Helper", projectId: id, access: "write", minutes: 60 },
    } as never);
    const call = (grant: string, operation: string, payload: object) =>
      callOwner(grant, {
        ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
      }) as Promise<Record<string, unknown>>;
    const input = { action: "attach", kind: "git", path, ...d.at(id) };
    const link = { method: "manageLocation", input };
    expect(await call(one, "desktop", link)).toMatchObject({ ok: false });
    sessions.pause(true);
    expect(await call(full, "desktop", link)).toMatchObject({ ok: false, reason: "paused" });
    sessions.pause(false);
    expect(d.now(id).revision).toBe(1);
    const said = await call(full, "desktop", link);
    expect(said).toMatchObject({
      ...{ ok: true, result: { ok: true, project: { id, revision: 2 } } },
    });
    expect((said.result as { says: string }).says).toContain("action github");
    d.open.set("demo/synth", {});
    const github = { action: "github", ...d.at(id) };
    expect(await call(full, "desktop", { method: "manageLocation", input: github })).toMatchObject({
      ok: true,
      result: { says: /is linked/ },
    });
    const wrong = { ...github, repo: "demo/other" };
    expect(await call(full, "desktop", { method: "manageLocation", input: wrong })).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    expect(JSON.stringify(sessions.status())).not.toContain("UNIQUE-FOLDER");
    const { schema } = await call(full, "schema", { method: "manageLocation" });
    expect(JSON.stringify(schema)).toMatch(/Full path of the main folder.*"const":"github"/);
  } finally {
    sessions.close();
  }
});

test("an agent that adds a project hears how to link its folder, and nobody else does", async () => {
  const d = await desk();
  const save = (agent?: string, fields: object = { title: "Synth" }, more: object = {}) =>
    saveReply(
      () =>
        d.store.save(
          { version: 2, requestId: crypto.randomUUID(), expectedRevision: 0, fields, ...more },
          undefined,
          agent,
        ),
      agent,
    );
  const said = save("Builder");
  expect(said).toMatchObject({ ok: true, says: expect.stringContaining("manageLocation") });
  if (!said.ok) throw Error();
  expect(save()).not.toHaveProperty("says");
  const { id } = said.project;
  expect(save("Builder", { title: "Synth 2" }, { id, expectedRevision: 1 })).not.toHaveProperty(
    "says",
  );
});

test("a path as an agent writes it becomes the one that Hub keeps", () => {
  const here = dirname(tmpdir());
  expect(plainPath(`${here}/`)).toBe(here);
  expect(plainPath(parse(here).root)).toBe(parse(here).root);
  if (process.platform === "win32") expect(plainPath("C:/code/synth/")).toBe("C:\\code\\synth");
});
