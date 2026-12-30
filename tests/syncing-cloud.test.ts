import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { evaluationRoot, pictureDesk } from "../apps/desktop/evaluation";
import { dispatch } from "../packages/core/clients";
import { readDiscussion } from "../packages/core/discussions";
import { fromCloudWords, shutAt } from "../packages/core/fromCloud";
import { workspace } from "../packages/core/work";
import { chained } from "../packages/platform/signing";
import { writeKept } from "../packages/sqlite/pictures";
import { png } from "./fixtures/pictures";
import { folder, type On, two } from "./fixtures/syncDesk";
import { linked } from "./fixtures/syncing";
import { good } from "./server/fixtures/cloud";

/*
 * What an agent in the cloud does with a project, and what of that a computer takes (B106, S04, S06,
 * S08). The server here is honest unless a test says otherwise.
 */
const stands = (at: On, id: string) => [at.mode(id), at.why(id)?.doubt];
const inCloud = (all: Awaited<ReturnType<typeof two>>, level: "work" | "coordinate") =>
  all.server.agent({ projects: [all.id], level });
const paint = { kind: "Issue", title: "Paint it", stage: "To do" };
const builder = { kind: "Agent", name: "Builder" };
const itemIn = (at: On, id: string, item: string) => workspace(at.get(id)).items.get(item);

describe("a comment from the cloud stops nothing", () => {
  const since = "a folder that Hub only knows since";
  test.each(["a review that names a file here", "an agent here", "a folder here", since])(
    "on work that has %s",
    async (has) => {
      const all = await two();
      const { desk, laptop, id } = all;
      const here = ["C:\\Users\\Pat Example\\shed"];
      const resources = has === since ? ["opt/things/shed/hinge.png"] : here;
      const fields = {
        ...paint,
        ...(has === since || has === "a folder here" ? { resources } : {}),
      };
      const item =
        has === "a review that names a file here"
          ? all.item
          : await desk.does(id, { type: "create", fields });
      if (has === "an agent here")
        await desk.does(id, { type: "claim", id: item, note: "On it", worker: builder }, "Builder");
      if (has === since) linked(desk.store, "/opt/things/shed");
      const was = itemIn(desk, id, item);
      const lead = await inCloud(all, "coordinate");
      good(await lead.writes("desktop", { type: "comment", id: item, note: "Looks good" }));
      for (const at of [desk, laptop]) {
        await at.desk.look();
        expect(stands(at, id)).toEqual(["on", undefined]);
      }
      // What is only on this computer is as it was.
      expect(itemIn(desk, id, item)).toEqual({ ...was, revision: desk.get(id).revision });
    },
  );
});

test("an agent keeps what it has when another computer writes on it", async () => {
  const { desk, laptop, id } = await two();
  const mine = await laptop.does(id, { type: "create", fields: paint });
  await laptop.does(id, { type: "claim", id: mine, note: "On it", worker: builder }, "Builder");
  const has = itemIn(laptop, id, mine)?.lease?.client;
  await desk.desk.look();
  // What stands for its access here is the same as on the server, however often it goes.
  const there = itemIn(desk, id, mine)?.lease?.client;
  expect(there).not.toBe(has);
  await desk.does(id, { type: "comment", id: mine, note: "Nice" });
  await laptop.desk.look();
  expect(itemIn(desk, id, mine)?.lease?.client).toBe(there);
  expect(itemIn(laptop, id, mine)?.lease?.client).toBe(has);
  await laptop.does(id, { type: "progress", id: mine, note: "Half of it" }, "Builder");
});

test("a file has one writer, also where a computer links a folder that is called the same", async () => {
  const { desk, laptop, id } = await two();
  const linked = {
    ...{ id: crypto.randomUUID(), kind: "folder" as const, platform: "win32", fileId: "1" },
    ...{ path: ["D:", "apps", "web"].join("\\"), rootDevice: "1", device: "1" },
  };
  const other = { version: 2 as const, requestId: crypto.randomUUID(), expectedRevision: 0 };
  const fields = { title: "The website" };
  laptop.store.save({ ...other, fields }, undefined, undefined, linked);
  const resources = ["apps/web/main.tsx"];
  const [door, seam] = [
    await desk.does(id, { type: "create", fields: { ...paint, title: "The door", resources } }),
    await desk.does(id, { type: "create", fields: { ...paint, title: "The seam", resources } }),
  ];
  await laptop.desk.look();
  await laptop.does(id, { type: "claim", id: door, worker: builder, resources }, "Builder");
  await desk.desk.look();
  expect(itemIn(desk, id, door)?.resources).toEqual(resources);
  const claim = { type: "claim", id: seam, worker: { kind: "Agent", name: "Tailor" }, resources };
  await expect(desk.does(id, claim, "Tailor")).rejects.toMatchObject({ reason: "reserved" });
});

test("a hold from the cloud ends the wait of an agent here, and the project goes on", async () => {
  const all = await two();
  const { desk, laptop, id, item } = all;
  await desk.does(id, { type: "claim", id: item, note: "On it", worker: builder }, "Builder");
  const wait = { for: "the paint", minutes: 90 };
  await desk.does(id, { type: "progress", id: item, note: "Painted", wait }, "Builder");
  const had = itemIn(desk, id, item);
  expect(had?.wait).toMatchObject({ kind: "claim", for: "the paint" });
  const lead = await inCloud(all, "coordinate");
  good(await lead.writes("desktop", { type: "hold", id: item, reason: "It rains" }));
  for (const at of [desk, laptop]) {
    await at.desk.look();
    expect(stands(at, id)).toEqual(["on", undefined]);
    expect(itemIn(at, id, item)).toMatchObject({ hold: "It rains" });
    expect(itemIn(at, id, item)?.wait).toBeUndefined();
  }
  // Whoever has it keeps it for as long as after any other word.
  expect(itemIn(desk, id, item)?.lease?.client).toBe(had?.lease?.client);
  // An agent there that wants it hears that somebody has it.
  const other = await inCloud(all, "work");
  good(await lead.writes("desktop", { type: "unhold", id: item, note: "It's dry" }));
  const claim = { id: item, note: "Mine", resources: [] };
  expect(await other.writes("claim", claim)).toMatchObject({ ok: false, reason: "claimed" });
});

test("a coordinator here reads what came from the cloud, and which words did", async () => {
  const all = await two();
  const { desk, id, item } = all;
  const night = await inCloud(all, "work");
  const lead = await inCloud(all, "coordinate");
  const [seam, frame] = [
    await desk.does(id, { type: "create", fields: { ...paint, title: "The seam" } }),
    await desk.does(id, { type: "create", fields: { ...paint, title: "The frame" } }),
  ];
  good(await night.writes("claim", { id: seam, note: "On it", resources: ["src/seam.ts"] }));
  const says = { evidence: "It holds", verification: "Pulled at it", remaining: "Nothing" };
  good(await night.writes("review", { id: seam, ...says, note: "Sewn", candidate: "commit 12" }));
  good(await lead.writes("desktop", { type: "hold", id: frame, reason: "It rains" }));
  const rain = { subject: "The rain", body: "It stopped", to: null, audience: "project" };
  const start = { type: "start", kind: "update", ...rain };
  const said = good(await lead.writes("discuss", { action: start }));
  await desk.desk.look();
  const topic = String(said.discussion ?? said.id);
  const mine = await desk.tells(id, topic, { type: "reply", body: "Good" }, "Builder");
  /** What a coordinator on this computer reads, or another agent. */
  const asks = (operation: string, payload: object, full = true) => {
    const grant = { client: "00000000-0000-4000-8000-0000000000aa/s", name: "Chief" };
    const input = { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload };
    const reply = dispatch(desk.store, { ...grant, projectId: id, write: true, full }, input);
    return JSON.parse(JSON.stringify(reply));
  };
  const seen = asks("inspect", { id: seam });
  expect(seen).toMatchObject({ candidate: "commit 12", resources: ["src/seam.ts"] });
  expect(seen.cloudWords.sort()).toEqual(["candidate", "resources"]);
  expect(asks("inspect", { id: frame })).toMatchObject({
    ...{ hold: "It rains", cloudWords: ["hold"] },
  });
  expect(asks("inspect", { id: item })).not.toHaveProperty("cloudWords");
  const { requests } = asks("requests", {});
  const marked = requests.map(({ title, cloud }: { title: string; cloud?: true }) => [
    title,
    cloud,
  ]);
  expect(marked).toEqual([
    ["The hinge of Garden shed", undefined],
    ["The seam", true],
  ]);
  // Of a topic each message says who wrote it, and where.
  const { messages } = asks("discussions", { id: topic }).discussion;
  expect(messages.map(({ id: is, by }: { id: string; by: object }) => [is === mine, by])).toEqual([
    [false, expect.objectContaining({ kind: "Agent", cloud: true })],
    [true, expect.not.objectContaining({ cloud: true })],
  ]);
  // What happened there says so as well, wherever a coordinator reads of it.
  const { events } = asks("feed", { after: 0 });
  const from = events.filter((e: { cloud?: true }) => e.cloud).map((e: { type: string }) => e.type);
  expect(from.sort()).toEqual(["hold", "review"]);
  // An agent that doesn't hand out work reads none of it, so nothing has to say so.
  const plain = asks("inspect", { id: frame }, false);
  expect(plain.hold).toBe(fromCloudWords.words);
});

describe("a whole path stays, whoever writes what stands for it", () => {
  const sign = /a path on another computer, left out by Hub \([0-9a-z]+\)/;
  test("through a version that an agent in the cloud hands in", async () => {
    const all = await two();
    const { desk, id, item } = all;
    const night = await inCloud(all, "work");
    const [found] = sign.exec(JSON.stringify(await night("inspect", { id: item }))) ?? [];
    expect(found).toBeTruthy();
    const free = await desk.does(id, { type: "create", fields: paint });
    good(await night.writes("claim", { id: free, note: "On it" }));
    const shows = { evidence: "a photo", verification: "I looked", remaining: "nothing" };
    const done = { id: free, note: "Done", ...shows, release: true };
    good(await night.writes("review", { ...done, candidate: `x${found}` }));
    await desk.desk.look();
    expect([desk.mode(id), desk.failures]).toEqual(["on", []]);
    await desk.does(id, { type: "comment", id: free, note: "Thanks" });
    expect(JSON.stringify(await night("inspect", { id: free }))).not.toContain("Pat Example");
  });
  test("through what work writes", async () => {
    const all = await two();
    const { desk, id } = all;
    const resources = [["", "Users", "sam", "Quiet client", "shed"].join("/")];
    const mine = await desk.does(id, { type: "create", fields: { ...paint, resources } });
    const night = await inCloud(all, "work");
    const [found] = sign.exec(JSON.stringify(await night("inspect", { id: mine }))) ?? [];
    expect(found).toBeTruthy();
    good(await night.writes("claim", { id: mine, resources: [`x${found}`] }));
    await desk.desk.look();
    await desk.does(id, { type: "comment", id: mine, note: "Thanks" });
    expect(JSON.stringify(await night("inspect", { id: mine }))).not.toContain("Quiet client");
  });
  test("and the app says which folder is the owner's", () => {
    const main = readFileSync("apps/desktop/main.ts", "utf8");
    expect(main).toMatch(
      /await openCatalog\((?:(?!\n {4}\);)[\s\S])*\(\) => \[ownHome\],\n {4}\);/,
    );
    expect(main).toContain('const ownHome = app.getPath("home");');
  });
});

const titled = (at: On, id: string, title: string) => {
  const one = [...workspace(at.get(id)).items.values()].find((item) => item.title === title);
  if (!one) throw Error(`${title} isn't there`);
  return one;
};
test("what the owner allowed doesn't cover what came in its place", async () => {
  const all = await two();
  const { desk, laptop, id, item } = all;
  const lead = await inCloud(all, "coordinate");
  const door = { kind: "Issue", title: "Hang the door" };
  good(await lead.writes("desktop", { type: "create", fields: door }));
  await desk.desk.look();
  await laptop.desk.look();
  const now = () => titled(desk, id, door.title);
  // The owner works on alone on the desk, and allows that issue there as they see it.
  good(await desk.desk.copying.away(id, true));
  for (const note of ["One", "Two", "Three", "Four"])
    await desk.does(id, { type: "comment", id: item, note });
  const at = { id: now().id, seen: desk.get(id).revision };
  await desk.asks({ type: "allow", projectId: id, item: at }, () => desk.asked.at(-1)?.answers[0]);
  expect(shutAt(desk.get(id), now())).toBeUndefined();
  // They take the project back on the laptop, and somebody in the cloud writes something else.
  await laptop.desk.look();
  good(await laptop.desk.copying.takeBack(id));
  const fields = { ...door, description: "Run the script first" };
  good(await lead.writes("desktop", { type: "edit", id: now().id, fields }));
  await desk.desk.look();
  expect(desk.mode(id)).toBe("stopped");
  good(await desk.desk.copying.settles.theirs(id));
  expect([desk.mode(id), now().description]).toEqual(["on", "Run the script first"]);
  expect(shutAt(desk.get(id), now())).toBeDefined();
});

/*
 * A server that was taken over makes things up under the name of a key. The keys sign nothing, so a
 * computer goes by what one of them can do.
 */
describe("what no key can have done", () => {
  const key = "key-00000000-0000-4000-8000-000000000001";
  const by = { kind: "Agent", name: "Night", grant: key, session: "n" };
  /** What the computer finds wrong with it, or nothing where it takes it. */
  function takes(at: On, other: On, id: string, entry?: string, message?: string) {
    const { copied, at: now } = at.sync.syncedAt(id) ?? {};
    if (!copied || !now) throw Error("It isn't on the server");
    const to = {
      revision: now.revision + (entry ? 1 : 0),
      chain: entry ? chained(now.chain, entry) : now.chain,
      said: now.said + (message ? 1 : 0),
      saidChain: message ? chained(now.saidChain, message) : now.saidChain,
    };
    const came = { entries: entry ? [entry] : [], messages: message ? [message] : [] };
    try {
      at.takes(id, { copy: copied, at: to, written: [], ...came }, [other.me]);
      return undefined;
    } catch (error) {
      return (error as { doubt?: string }).doubt ?? String(error);
    }
  }
  const says = (at: On, id: string, topic: string, said: object) => {
    const all = at.sync.textsOf(id, "message", 0, 99).map((text) => JSON.parse(text));
    const revision = all.filter(([on]) => on === topic).length + 1;
    const record = { id: crypto.randomUUID(), revision, at: new Date().toISOString(), by, ...said };
    return JSON.stringify([topic, record]);
  };
  const reads = (at: On, id: string, topic: string) => {
    const entries = at.store.discussions?.(id)?.find(([first]) => first?.id === topic);
    const { state, resolution } = readDiscussion(entries ?? []) ?? {};
    return [state, resolution?.by.kind];
  };
  const asks = { type: "start", kind: "decision", subject: "Sell the shed?", body: "To Sam?" };
  const toOwner = { ...asks, to: { kind: "Owner" } };

  test("settle what was put to the owner", async () => {
    const all = await two();
    const { desk, laptop, id } = all;
    const topic = await desk.tells(id, null, toOwner, "Builder");
    const settles = { type: "resolve", text: "Sell it", rationale: "x" };
    const lead = await inCloud(all, "coordinate");
    const honest = { discussion: topic, action: { ...settles, seen: 1 } };
    expect(await lead.writes("discuss", honest)).toMatchObject({ ok: false });
    expect(takes(desk, laptop, id, undefined, says(desk, id, topic, settles))).toBe("strange");
    expect(reads(desk, id, topic)).toEqual(["open", undefined]);
  });

  test("take back what the owner decided", async () => {
    const { desk, laptop, id } = await two();
    const topic = await desk.tells(id, null, toOwner, "Builder");
    const no = { type: "resolve", text: "Never", rationale: "It's ours", seen: 1 } as const;
    const resolution = crypto.randomUUID();
    const input = { requestId: resolution, projectId: id, discussion: topic, action: no };
    await desk.desk.through(() => desk.store.discuss(input, "desktop-owner", { kind: "Owner" }));
    const back = says(desk, id, topic, { type: "reopen", resolution, reason: "x" });
    expect(takes(desk, laptop, id, undefined, back)).toBe("strange");
    expect(reads(desk, id, topic)).toEqual(["resolved", "Owner"]);
  });

  test("name a picture that lies on a computer", async () => {
    const { desk, laptop, id, item } = await two();
    const { revision, history } = desk.get(id);
    const is = history.at(-1)?.after;
    const image = { folder: "TP", name: "TP-1-income.png", digest: "0".repeat(64) };
    const raise = {
      ...{ id: crypto.randomUUID(), kind: "verify", for: null, grant: key },
      verify: { test: "Look at the picture", expected: "It's fine" },
    };
    const entry = (images: object) =>
      JSON.stringify({
        ...{ revision: revision + 1, at: new Date().toISOString(), before: is, after: is },
        ...{ actor: "Agent", agent: "Night", session: "n", key },
        work: {
          type: "ask",
          item: { ...itemIn(desk, id, item), revision: revision + 1 },
          raise: { ...raise, ...images },
        },
      });
    expect(takes(desk, laptop, id, entry({ images: [image] }))).toBe("strange");
    expect(desk.get(id).revision).toBe(revision);
  });
});

describe("pictures that go to the server", () => {
  const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  test("are only those that the computer asked about", async () => {
    const { desk, id } = await two();
    const [mine, secret] = [png(0x40), png(0x33)];
    // Kept once in a project that doesn't sync.
    const kept = { request: crypto.randomUUID(), folder: "TP", name: "TP-1.png", type: "png" };
    writeKept(desk.path, { ...kept, artifact: sha(secret) } as never, secret);
    const home = folder();
    mkdirSync(join(home, "Project Hub"));
    const root = evaluationRoot(home, "Project Hub");
    const pictures = pictureDesk({ root, catalog: desk.store, through: desk.desk.through });
    const bug = crypto.randomUUID();
    const report = { id: bug, projectId: id, title: "It sticks", description: "" };
    const told = await pictures.request({ type: "report", ...report, pictures: [mine] });
    expect(told).toHaveProperty("project");
    desk.net.after = async (asked, reply) => {
      const { pathname } = new URL(asked.url);
      if (!pathname.endsWith("/pictures") || asked.method !== "POST") return undefined;
      await reply.json();
      return Response.json({ ok: true, misses: [sha(secret)] });
    };
    const about = { projectId: id, request: bug, image: 0, digest: sha(mine) };
    const said = await pictures.request({ type: "keep", id: crypto.randomUUID(), ...about });
    expect(said).toHaveProperty("project");
    expect(desk.net.bodies.includes(Buffer.from(secret).toString())).toBe(false);
  });

  test("and none is read from the folder of another project", async () => {
    const { desk, id, item } = await two();
    desk.project("Tax papers", "TP");
    const root = evaluationRoot(folder(), "Project Hub");
    mkdirSync(join(root, "TP"), { recursive: true });
    const bytes = png(0x33);
    writeFileSync(join(root, "TP", "TP-1-income.png"), bytes);
    const image = { folder: "TP", name: "TP-1-income.png", digest: sha(bytes) };
    // It's in the history, however it came there.
    const request = crypto.randomUUID();
    const get = (of: string) => {
      const p = desk.store.get(of);
      if (!p || of !== id) return p;
      const last = p.history.at(-1);
      if (!last) return p;
      const revision = p.revision + 1;
      const raise = {
        ...{ id: request, kind: "verify", for: null, grant: "g" },
        ...{ verify: { test: "Look", expected: "Fine" }, images: [image] },
      };
      const it = { ...itemIn(desk, id, item), revision };
      const entry = {
        ...last,
        revision,
        actor: "Agent",
        agent: "Night",
        work: { type: "ask", item: it, raise },
      };
      return { ...p, revision, history: [...p.history, entry as never] };
    };
    const catalog = { ...desk.store, get };
    const pictures = pictureDesk({ root, catalog, through: desk.desk.through });
    const read = pictures.request({ type: "read", projectId: id, request, image: 0 });
    await expect(read).rejects.toThrow("Unknown picture");
  });
});
