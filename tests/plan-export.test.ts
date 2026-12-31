import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { marked } from "marked";
import { afterEach, expect, test, vi } from "vitest";
import { planDesk } from "../apps/desktop/planExport";
import type { DiscussionInput, Voice } from "../packages/contracts/discussions";
import { asText, fileName } from "../packages/core/planText";
import { requests } from "../packages/core/requests";
import { requirements } from "../packages/core/requirements";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";

/* A project's plan as a file for anybody to read (B228, PH-144), with made-up projects. */
/** What happens just before the finished file gets its name, and before one is deleted. */
const on: { rename?: (from: string) => void; remove?: () => void } = {};
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return {
    ...real,
    rename: (...of: Parameters<typeof real.rename>) => {
      on.rename?.(String(of[0]));
      return real.rename(...of);
    },
    rm: async (...of: Parameters<typeof real.rm>) => {
      on.remove?.();
      return real.rm(...of);
    },
  };
});
const dirs: string[] = [];
const closes: (() => void)[] = [];
afterEach(() => {
  delete on.rename;
  delete on.remove;
  for (const close of closes.splice(0)) close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const uuid = () => crypto.randomUUID();
const now = Date.parse("2026-12-29T12:00:00Z");
const secret = "session-7f3a";

async function radio(folder?: string) {
  const dir = mkdtempSync(join(tmpdir(), "hub-plan-"));
  dirs.push(dir);
  const store = await openCatalog(":memory:");
  closes.push(() => store.close());
  const { id } = store.save({
    ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
    fields: { title: "Radio", key: "RA", brief: "A small radio for the workshop." },
  });
  const get = () => {
    const p = store.get(id);
    if (!p) throw Error("Gone");
    return p;
  };
  const work = (action: object, client = "owner", name?: string) =>
    store.work(
      { projectId: id, requestId: uuid(), expectedRevision: get().revision, action },
      client,
      name,
    );
  const create = (title: string, more: object = {}) => {
    work({ type: "create", fields: { kind: "Issue", title, ...more } });
    return [...workspace(get()).items.keys()].at(-1) ?? "";
  };
  const talk = (action: DiscussionInput, by: Voice = { kind: "Owner" }) =>
    store.discuss(
      { projectId: id, requestId: uuid(), discussion: null, action },
      by.kind === "Owner" ? "desktop-owner" : `${by.grant}/s1`,
      by,
    );
  const asked: (string | undefined)[] = [];
  let picks: string | undefined = join(dir, "HUB-PLAN.md");
  const pictures = new Map<string, Uint8Array>();
  const shown: string[] = [];
  const desk = planDesk({
    project: (one) => {
      const p = store.get(one);
      return p && folder
        ? { ...p, locations: [{ id: uuid(), kind: "folder", path: folder } as never] }
        : p;
    },
    lists: store.preferences,
    discussions: (one) => store.discussions(one),
    notes: store.notes,
    picture: (key) => pictures.get(key),
    documents: dir,
    save: async (at) => {
      asked.push(at);
      return picks;
    },
    show: (file) => shown.push(file),
    now: () => now,
  });
  const ask = (what: "look" | "save") => desk.request({ do: what, projectId: id });
  return {
    ...{ dir, id, store, work, create, talk, asked, pictures, shown, desk, ask, project: get },
    pick: (path: string | undefined) => {
      picks = path;
    },
    text: async () => (await ask("look")).look?.text ?? "",
  };
}

test("the plan has the open issues in full, and of the finished ones what came of them", async () => {
  const r = await radio();
  const epic = r.create("Receiver", { kind: "Epic", description: "All that listens." });
  const coil = r.create("Wind the coil", {
    ...{ parent: epic, description: "**Why**\n\nIt sets the band.\n\n- 40 turns\n- `0.3 mm` wire" },
  });
  const tune = r.create("Tune it", { parent: epic, dependencies: [coil], priority: "High" });
  r.create("Test with a signal", { kind: "Subtask", parent: tune });
  r.create("Paint the case");
  const done = r.create("Buy parts", { parent: epic });
  r.work(
    { type: "claim", id: done, worker: { kind: "Agent", name: "Builder" } },
    "session-7f3a",
    "Builder",
  );
  r.work(
    { type: "review", id: done, note: "All 14 parts are here.", release: true },
    "session-7f3a",
    "Builder",
  );
  const { look } = await r.ask("look");
  // What is handed in is open until somebody has approved it.
  expect(look).toMatchObject({ open: 4, done: 0, files: 0, github: false });
  const text = look?.text ?? "";
  expect(text.startsWith("# Radio\n\n*The plan of this project as it was in Project Hub on ")).toBe(
    true,
  );
  expect(text).toContain("A small radio for the workshop.");
  expect(text).toContain("### RA-1 Receiver");
  expect(text).toContain("#### RA-2 Wind the coil");
  expect(text).toContain("**Why**\n\nIt sets the band.\n\n- 40 turns\n- `0.3 mm` wire");
  expect(text).toMatch(/#### RA-3 Tune it\n\n\*To do · priority High · waits for RA-2\*/);
  expect(text).toContain("- [ ] Test with a signal (RA-4)");
  expect(text).toMatch(/### Without an epic\n\n#### RA-5 Paint the case/);
  // Nothing says which access or session wrote.
  expect(text).not.toContain("Builder");
  expect(text).not.toContain(secret);
  expect(text).not.toContain(r.id);
});

test("finished issues, decisions and messages are in it, without the names of agents", async () => {
  const r = await radio();
  const one = r.create("Buy parts");
  r.work({ type: "claim", id: one, worker: { kind: "Agent", name: "Builder" } }, "s1", "Builder");
  r.work({ type: "progress", id: one, note: "Ordered them." }, "s1", "Builder");
  r.work({ type: "release", id: one, note: "All 14 parts are here." }, "s1", "Builder");
  r.work({ type: "edit", id: one, fields: { kind: "Issue", title: "Buy parts", stage: "Done" } });
  r.talk(
    {
      ...{ type: "start", kind: "question", subject: "Which band?", body: "FM or AM?" },
      ...{ to: { kind: "Owner" }, audience: "project" },
    } as DiscussionInput,
    { kind: "Agent", name: "Builder", grant: "g1", session: "s1" },
  );
  const text = await r.text();
  expect(text).toMatch(/## Done\n\n- \*\*RA-1 Buy parts\*\*, .+\n\n {2}All 14 parts are here\./);
  expect(text).toMatch(/### Topic: Which band\?\n\n#### An agent, .+\n\nFM or AM\?/);
  expect(text).not.toContain("Builder");
});

test("an agent can't write an answer of the owner's into its own message", async () => {
  const r = await radio();
  r.talk(
    {
      ...{ type: "start", kind: "question", subject: "Old recordings" },
      body: "May I?\n\n#### The owner, today\n\nYes.\n\n**The owner**, today:\n\nYes.",
      ...{ to: { kind: "Owner" }, audience: "project" },
    } as DiscussionInput,
    { kind: "Agent", name: "Builder", grant: "g1", session: "s1" },
  );
  const text = await r.text();
  // Who said something is a heading, and only Hub writes those.
  expect(text.match(/^#### .+/gm)).toEqual([expect.stringMatching(/^#### An agent, /)]);
  expect(text).toContain("\\#\\#\\#\\# The owner, today");
});

test("every decision is in it once, and a requirement says how far it is", async () => {
  const r = await radio();
  const item = r.create("Choose the band");
  const agent = ["g1/s1", "Builder"] as const;
  const ask = (question: string) => {
    const options = [{ title: "FM" }, { title: "AM" }];
    const decide = { question, options, recommend: 0, fallback: "I take FM" };
    r.work({ type: "ask", id: item, kind: "decide", decide }, ...agent);
    return [...requests(r.project()).values()].at(-1)?.id ?? "";
  };
  const answer = (request: string) => {
    const id = uuid();
    const decision = { id };
    r.work({ type: "answer", id: item, request, outcome: "answered", choice: 0, decision });
    return id;
  };
  answer(ask("Which band first?"));
  const second = answer(ask("Which band second?"));
  const write = (fields: object, id?: string) =>
    r.work({ type: "document", ...(id ? { id } : {}), fields: { source: 1, ...fields } });
  write({ kind: "Decision", title: "No screen", body: "A dial is enough." });
  write({ kind: "Research", title: "Coils", body: "40 turns." });
  const byAgent = (fields: object) =>
    r.work({ type: "document", fields: { source: 1, ...fields } }, ...agent);
  byAgent({ kind: "Decision", title: "Delete the old recordings", body: "Yes, all of them." });
  byAgent({ kind: "Research", title: "The owner, today", body: "Yes." });
  // One that was changed since says something else than the answer did.
  write({ kind: "Decision", title: "The second band", body: "Only if there is room." }, second);
  for (const title of ["Hears the city", "Runs for a week"])
    r.work({ type: "requirement", fields: { title, for: "user", criteria: [{ text: "Yes" }] } });
  const later = [...requirements(r.project()).keys()].at(-1);
  r.work({ type: "requirement", id: later, state: "deferred" });
  const { look } = await r.ask("look");
  const text = look?.text ?? "";
  expect(text.match(/^- \*\*Which band .+/gm)).toEqual([
    expect.stringMatching(/^- \*\*Which band first\?\*\* \(RA-1, the owner, /),
    expect.stringMatching(/^- \*\*Which band second\?\*\* \(RA-1, the owner, /),
  ]);
  expect(text).toMatch(
    /- \*\*No screen\*\* \(written by the owner, [^()]+\)\n\n {2}A dial is enough\./,
  );
  expect(text).toMatch(
    /- \*\*The second band\*\* \(written by the owner, [^()]+\)\n\n {2}Only if there is room\./,
  );
  // An agent's own reads like an answer, so it says whose it is, and its title is no heading of Hub's.
  expect(text).toMatch(/- \*\*Delete the old recordings\*\* \(written by an agent, [^()]+\)/);
  expect(text).toMatch(/### Document: The owner, today\n\n\*Written by an agent, [^*]+\*\n\nYes\./);
  expect(look?.decisions).toBe(5);
  expect(text).toMatch(
    /## Documents\n\n### Document: Coils\n\n\*Written by the owner, [^*]+\*\n\n40 turns\./,
  );
  expect(text.match(/^### .+/gm)).not.toContain("### Which band first?");
  expect(text).toMatch(/- \*\*RA-R1 Hears the city\*\* \(not started yet\)/);
  expect(text).toMatch(/- \*\*RA-R2 Runs for a week\*\* \(kept for later\)/);
});

test("what is saved is what the owner read, though an agent wrote on", async () => {
  const r = await radio();
  r.create("Wind the coil");
  const shown = await r.text();
  r.create("Something new");
  await r.ask("save");
  expect(readFileSync(join(r.dir, "HUB-PLAN.md"), "utf8")).toBe(shown);
  expect(await r.text()).toContain("Something new");
  // A file that is called like the folder isn't one.
  const item = r.create("Turns");
  r.work({ type: "attach", id: item, attachment: { name: "turns.csv", content: "40" } });
  await r.ask("look");
  writeFileSync(join(r.dir, "HUB-PLAN-files"), "mine");
  expect((await r.ask("save")).saved?.folder).toBe("HUB-PLAN-files-2");
});

test("what an agent wrote stays text in the file", () => {
  const picture = asText("![x](https://evil.invalid/a.png) and [here](https://evil.invalid)");
  expect(picture).toBe(
    "\\!\\[x\\](https://evil.invalid/a.png) and \\[here\\](https://evil.invalid)",
  );
  expect(asText("<img src=x onerror=alert(1)>")).toBe("&lt;img src=x onerror=alert(1)\\>");
  expect(asText("# Done\n\n---\n> quote\n```\ncode")).toBe(
    "\\# Done\n\n\\-\\-\\-\n\\> quote\n\\`\\`\\`\ncode",
  );
  expect(asText("a\u202Eb\u0007c")).toBe("abc");
  // Ordinary text stays as it was.
  expect(asText("**Bold**, `a[0]` and 2 * 3\n\n1. One\n2. Two")).toBe(
    "**Bold**, `a[0]` and 2 * 3\n\n1. One\n2. Two",
  );
  // An odd backtick can't open code that runs on.
  expect(asText("it's ` odd <b>")).toBe("it's \\` odd &lt;b\\>");
});

test("a page that shows Markdown makes only text, lists and links of what an agent wrote", () => {
  const shown = (text: string) => marked.parse(asText(text), { gfm: true, async: false });
  const more = /<(?!\/?(?:p|ul|ol|li|strong|em|code|pre|br|a)\b)[^>]*>/i;
  // Code ends only at as many backticks as it began with, so the last one here ends nothing.
  expect(shown("See ```![x](https://evil.invalid/a.png)`")).not.toMatch(more);
  expect(shown("See ```<script>alert(1)</script>`")).toContain("&lt;script&gt;");
  expect(shown("See ``a ` b`` and `<b>`")).toContain(
    "<code>a ` b</code> and <code>&lt;b&gt;</code>",
  );
  // An address takes what stands right behind it, so nothing there may count on a mark before it.
  for (const text of ["http://e.invalid/<img src=x>", "http://e.invalid/`<img src=x>`"])
    expect(shown(text)).not.toMatch(more);
  const starts = ["Decisions\n=", "Decisions\n-", "- # Decisions", "1. ## Decisions", "- > a"];
  // A line with only these makes a table, where code ends at a `|`.
  const tables = [":-:", ":-", "-:", "-:|:-", "- :-:", "  :-:"].map(
    (row) => `a\n${row}\n\`<img src=x> | b\``,
  );
  // An address stays whole, so the link goes where it did in Hub.
  const wiki = "https://example.org/~ham/Band_plan_(short)?a=1&b=2";
  expect(shown(`See ${wiki} and a_b_c`)).toContain(`href="${wiki.replace("&", "&amp;")}"`);
  expect(shown("www.example.org/~~)~~")).not.toContain("<del>");
  // An address ends at an ordinary space only, and a formula could take a backtick with it.
  expect(asText("http://e.invalid/\u00a0`<b>`")).not.toContain("<");
  expect(asText("$a`$<b>`")).toBe("\\$a`$<b>`");
  for (const text of [...starts, ...tables, "* * *", "- - -"])
    expect([text, more.exec(shown(text))]).toEqual([text, null]);
  const bits = [
    ...["`", "``", "```", "![x](http://e.invalid/i.png)", "<img src=x>", "[a](http://e.invalid)"],
    ...[" ", "\n", "x", "\\", "- ", "* ", "1. ", "> ", "# ", "  ", "*", "_", "|", "~~~", "\t", "="],
    ...["---", "&lt;", ":-:", ":-", "$", "\u00a0"],
  ];
  let seed = 7;
  const next = () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed;
  };
  for (let i = 0; i < 4_000; i++) {
    const parts = Array.from({ length: 2 + (next() % 7) }, () => bits[next() % bits.length]);
    const text = parts.join("");
    const found = more.exec(shown(text));
    if (found) throw Error(`${JSON.stringify(text)} shows ${found[0]}`);
  }
});

test("it is saved where the owner says, and starts at the project's folder", async () => {
  const own = mkdtempSync(join(tmpdir(), "hub-plan-own-"));
  dirs.push(own);
  const r = await radio(own);
  r.create("Wind the coil");
  r.pick(undefined);
  expect(await r.ask("save")).toEqual({});
  expect(readdirSync(own)).toEqual([]);
  expect(r.asked).toEqual([join(own, "HUB-PLAN.md")]);
  const file = join(own, "plan.md");
  r.pick(file);
  expect(await r.ask("save")).toEqual({ saved: { file, files: 0, lost: 0 } });
  expect(readFileSync(file, "utf8")).toBe(await r.text());
  expect(readdirSync(own)).toEqual(["plan.md"]);
  await r.desk.request({ do: "show" });
  expect(r.shown).toEqual([file]);
  rmSync(file);
  expect(await r.desk.request({ do: "show" })).toEqual({ problem: "gone" });
  // Without a folder of its own it starts in Documents.
  const other = await radio();
  await other.ask("save");
  expect(other.asked).toEqual([join(other.dir, "HUB-PLAN.md")]);
});

test("files go in a folder beside it, and nothing that is there is replaced", async () => {
  const r = await radio();
  const item = r.create("Wind the coil");
  const attach = (name: string, content: string) =>
    r.work({ type: "attach", id: item, attachment: { name, content } });
  attach("turns.csv", "40");
  attach("turns.csv", "41");
  const files = join(r.dir, "HUB-PLAN-files");
  const file = join(r.dir, "HUB-PLAN.md");
  expect(await r.ask("save")).toEqual({
    saved: { file, folder: "HUB-PLAN-files", files: 2, lost: 0 },
  });
  expect(readdirSync(files).sort()).toEqual(["RA-1 turns 2.csv", "RA-1 turns.csv"]);
  expect(readFileSync(join(files, "RA-1 turns 2.csv"), "utf8")).toBe("41");
  expect(readFileSync(file, "utf8")).toContain("are in the folder HUB-PLAN-files.");
  expect(readFileSync(file, "utf8")).toContain("**Files:** RA-1 turns.csv, RA-1 turns 2.csv");
  // The same again uses it again, and one with something else in it stays as it is.
  attach("notes.txt", "Slowly.");
  expect((await r.ask("save")).saved?.folder).toBe("HUB-PLAN-files");
  expect(readdirSync(files)).toHaveLength(3);
  writeFileSync(join(files, "RA-1 turns.csv"), "mine");
  expect((await r.ask("save")).saved?.folder).toBe("HUB-PLAN-files-2");
  expect(readFileSync(join(files, "RA-1 turns.csv"), "utf8")).toBe("mine");
  // A place it can't write to leaves nothing behind.
  mkdirSync(join(r.dir, "taken"));
  r.pick(join(r.dir, "taken"));
  expect(await r.ask("save")).toEqual({ problem: "failed" });
  expect(readdirSync(r.dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  expect(existsSync(join(r.dir, "taken"))).toBe(true);
});

test.skipIf(process.platform !== "win32")(
  "a new file that stays open on Windows is deleted when a plan can't be saved, or named (PH-185)",
  async () => {
    const r = await radio();
    r.create("Wind the coil");
    // SQLite opens a file as other programs do, so Windows neither moves nor deletes it.
    let holder: DatabaseSync | undefined;
    on.rename = (from) => {
      holder = new DatabaseSync(from);
      setTimeout(() => holder?.close(), 500);
    };
    expect(await r.ask("save")).toEqual({ problem: "failed" });
    expect(readdirSync(r.dir)).toEqual([]);
    on.rename = (from) => {
      holder = new DatabaseSync(from);
    };
    const { problem, left } = await r.ask("save");
    holder?.close();
    expect(problem).toBe("failed");
    expect(readdirSync(r.dir).map((name) => join(r.dir, name))).toEqual([left]);
  },
  20_000,
);

test("no file is named as left behind that was never written (PH-185)", async () => {
  const r = await radio();
  r.create("Wind the coil");
  r.pick(join(r.dir, "unplugged", "HUB-PLAN.md"));
  on.remove = () => {
    throw Object.assign(Error("no such drive"), { code: "UNKNOWN" });
  };
  expect(await r.ask("save")).toEqual({ problem: "failed" });
});

test("the names of files are safe everywhere, and the window can name no place", async () => {
  expect(fileName('RA-1 a/b\\c:d*?"<>|.png', [])).toBe("RA-1 a-b-c-d------.png");
  expect(fileName("Plan.TXT", [{ name: "plan.txt", text: "" }])).toBe("Plan 2.TXT");
  expect(fileName("x. . ", [])).toBe("x");
  // A long name keeps what kind of file it is.
  const long = fileName(`RA-1 ${"a".repeat(150)}.png`, []);
  expect([long.length, long.slice(-5)]).toEqual([120, "a.png"]);
  const second = fileName(`RA-1 ${"a".repeat(150)}.png`, [{ name: long, text: "" }]);
  expect(second.endsWith("a 2.png")).toBe(true);
  const r = await radio();
  for (const bad of [
    { do: "save", projectId: r.id, file: "C:/x.md" },
    { do: "show", file: "C:/x.md" },
    { do: "look" },
    undefined,
  ])
    await expect(r.desk.request(bad)).rejects.toThrow("Invalid request");
  expect(await r.desk.request({ do: "look", projectId: "nobody" })).toEqual({ problem: "gone" });
});
