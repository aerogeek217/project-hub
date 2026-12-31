import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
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
import { join } from "node:path";
import { build } from "esbuild";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { askedBy } from "../apps/desktop/asked";
import type { KeyVault } from "../apps/desktop/githubKeys";
import {
  keyFileName,
  type PublishingAsks,
  type PublishingDesk,
  type PublishingOptions,
  placesFileName,
  publishAsked,
  publishingDesk,
  versionsFileName,
} from "../apps/desktop/publishing";
import { readPlaceApart } from "../apps/desktop/readApart";
import type { Project } from "../packages/contracts";
import {
  type PublishingRequest,
  type PublishingState,
  publishLimits,
  publishStop,
  type ShownCard,
  type SiteProject,
} from "../packages/contracts/publishing";
import type { ReviewLevel, ReviewSetting } from "../packages/contracts/work";
import type { Prompt } from "../packages/core/githubKey";
import { Gate } from "../packages/core/inbox";
import {
  aboutLine,
  adminOf,
  askedFromTop,
  cardLine,
  cardOf,
  choosePrompt,
  downloadAt,
  filesText,
  goodName,
  goodPath,
  insideOf,
  isInstaller,
  lastLine,
  mayPublish,
  nameFor,
  onlineLine,
  otherLink,
  overLine,
  publishedSays,
  publishStops,
  sharedLine,
  siteKeyIn,
  suggestStops,
  whereOf,
} from "../packages/core/publishing";
import { barePicture } from "../packages/platform/barePicture";
import { callOwner } from "../packages/platform/channel";
import { PublishError, readPlace } from "../packages/platform/publishing";
import { openCatalog } from "../packages/sqlite";
import { photo, secrets } from "./fixtures/pictures";
import { suggested } from "./fixtures/suggested";

const secret = "ab".repeat(32);
const domain = "made-up.example";
const copied = `hubsite_publish.${domain}_${secret}`;
const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** The owner's site, made up and in memory. It keeps what it was asked, and answers as the real one. */
function madeUpSite() {
  const online = new Map<string, SiteProject & { files: Record<string, string> }>();
  const pieces = new Map<string, Buffer>();
  type Begun = { version: string; files: { path: string; size: number; pieces: string[] }[] };
  const begun = new Map<string, Begun>();
  /** The upload that is online under each name. */
  const live = new Map<string, Begun>();
  const asked: { method: string; url: string; bytes: number }[] = [];
  /** The text and the picture that Hub sent for each project. */
  const cards = new Map<string, { about: string; picture: Buffer | null }>();
  const site = {
    ...{ online, asked, cards, revoked: false, declines: false, offline: 0 },
    /** All it was sent as text. */
    texts: [] as string[],
    /** From before it took a text and a picture (PH-191). */
    old: false,
    /** Whether it takes a link to another website in place of files (PH-200). */
    links: true,
    /** Runs before it takes a picture. */
    onPicture: async () => {},
    /** Runs before a piece is taken. */
    onPiece: async () => {},
    /** Runs before the last step, and once more when it is done but not yet answered. */
    onFinish: async (_done: boolean) => {},
    request: (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body as string | Buffer | undefined;
      asked.push({ method, url, bytes: body ? Buffer.byteLength(body) : 0 });
      if (typeof body === "string") site.texts.push(body);
      const reply = (value: unknown, status = 200) =>
        new Response(JSON.stringify(value), { status });
      if (site.offline > 0) {
        site.offline--;
        throw new TypeError("fetch failed");
      }
      expect(init).toMatchObject({ redirect: "error", credentials: "omit" });
      const key = new Headers(init?.headers).get("authorization");
      if (site.revoked || key !== `Bearer ${secret}`) return reply({ reason: "key" }, 401);
      const at = url.replace(`https://publish.${domain}/v1/projects`, "").split("/").slice(1);
      const [name = "", version, hash = ""] = at;
      const card = (of: string) => cards.get(of) ?? { about: "", picture: null };
      const shown = (one: SiteProject & { files?: unknown }) => {
        const { files: _files, ...rest } = one;
        const { about, picture } = card(one.name);
        return site.old ? rest : { ...rest, about, picture: picture && sha(picture) };
      };
      if (version === "picture") {
        await site.onPicture();
        const one = online.get(name);
        if (site.old || !one) return reply({ reason: "unknown" }, 404);
        expect(["PUT", "DELETE"]).toContain(method);
        cards.set(name, {
          ...card(name),
          picture: method === "PUT" ? Buffer.from(body as Buffer) : null,
        });
        return reply({ project: shown(one) });
      }
      if (!at.length) return reply({ projects: [...online.values()].map(shown) });
      if (version === "elsewhere") {
        if (!site.links || method !== "PUT") return reply({ reason: "unknown" }, 404);
        await site.onFinish(false);
        const { title, by, about, elsewhere } = JSON.parse(String(body));
        if (!/^https:/.test(elsewhere)) return reply({ reason: "files", says: "No" }, 400);
        if (about !== undefined) cards.set(name, { ...card(name), about });
        const shared = online.get(name)?.shared ?? "none";
        const when = "2026-12-26T12:00:00.000Z";
        const link = { name, title, by, digest: null, elsewhere, at: when, shared, files: {} };
        online.set(name, link);
        for (const all of [live, begun]) all.delete(name);
        await site.onFinish(true);
        init?.signal?.throwIfAborted();
        return reply({ project: shown(link) });
      }
      const missingIn = ({ files }: Begun) => [
        ...new Set(files.flatMap((f) => f.pieces).filter((one) => !pieces.has(one))),
      ];
      if (method === "POST" && !version) {
        if (site.declines) return reply({ reason: "files" }, 400);
        const start: Begun = { version: crypto.randomUUID(), ...JSON.parse(String(body)) };
        for (const f of start.files)
          expect(f.pieces).toHaveLength(Math.ceil(f.size / publishLimits.piece));
        begun.set(name, start);
        const missing = missingIn(start);
        return reply({ version: start.version, missing, piece: publishLimits.piece });
      }
      const mine = [begun.get(name), live.get(name)].find((one) => one?.version === version);
      if (!mine) return reply({ reason: "replaced" }, 409);
      if (method === "PUT") {
        await site.onPiece();
        init?.signal?.throwIfAborted();
        if (sha(body as Buffer) !== hash) return reply({ reason: "wrong" }, 409);
        pieces.set(hash, Buffer.from(body as Buffer));
        return reply({});
      }
      await site.onFinish(false);
      if (missingIn(mine).length) return reply({ reason: "incomplete" }, 409);
      const whole = (hashes: string[]) =>
        Buffer.concat(hashes.map((one) => pieces.get(one) as Buffer)).toString();
      const files = Object.fromEntries(mine.files.map((f) => [f.path, whole(f.pieces)]));
      const { title, by, about } = JSON.parse(String(body));
      if (
        about !== undefined &&
        (typeof about !== "string" || about.length > 240 || /\p{Cc}/u.test(about))
      )
        return reply({ reason: "files" }, 400);
      if (about !== undefined) cards.set(name, { ...card(name), about });
      if (/\p{Cc}/u.test(title + by) || !title || !by) return reply({ reason: "files" }, 400);
      const at_ = "2026-12-26T12:00:00.000Z";
      const shared = online.get(name)?.shared ?? "none";
      const digest = sha(filesText(mine.files));
      const there = { name, title, by, digest, at: at_, shared, files };
      online.set(name, site.links ? { ...there, elsewhere: null } : there);
      live.set(name, mine);
      begun.delete(name);
      await site.onFinish(true);
      init?.signal?.throwIfAborted();
      return reply({ project: shown(online.get(name) as SiteProject) });
    }) as typeof fetch,
  };
  return site;
}

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "hub-publishing-")));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const flip = (bytes: Uint8Array) => Buffer.from(bytes.map((b) => b ^ 0x5a));
const vault: KeyVault = {
  encrypt: async (text) => flip(Buffer.from(text)),
  decrypt: async (bytes) => flip(bytes).toString(),
};
/** A project with what the owner chose of who checks it, and for one of its epics if given. */
function madeUp(
  id: string,
  title: string,
  own?: ReviewLevel,
  coordinator?: string,
  epic?: ReviewLevel,
) {
  const work = { type: "level", level: own ?? null, ...(coordinator ? { coordinator } : {}) };
  const history = [
    ...(own || coordinator ? [work] : []),
    ...(epic ? [{ type: "level", level: epic, capability: "epic" }] : []),
  ].map((work) => ({ actor: "Owner", revision: 1, work }));
  return { id, title, brief: "", revision: 1, history } as unknown as Project;
}
function write(at: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(at, path, ".."), { recursive: true });
    writeFileSync(join(at, path), text);
  }
}
type More = Partial<PublishingOptions> & {
  projects?: Project[];
  standard?: ReviewSetting;
  /** Another computer with the same website, by the name of its profile. */
  at?: string;
  site?: ReturnType<typeof madeUpSite>;
};
type Hub = {
  site: ReturnType<typeof madeUpSite>;
  profile: string;
  clipboard: string;
  /** What the owner picks in the system's window, and what they answer in a prompt. */
  picks: string | undefined;
  says: boolean;
  prompts: Prompt[];
  /** The owner's choice for every project without its own. */
  standard: ReviewSetting | undefined;
  /** The covers in the catalog, by their fingerprints. */
  covers: Map<string, Buffer>;
  projects: Project[];
  /** The projects that other computers can have as well. */
  synced: Set<string>;
  desk: PublishingDesk;
  asks: PublishingAsks;
  ask(input: PublishingRequest): Promise<PublishingState>;
  ready(files?: Record<string, string>): Promise<string>;
  publish(): Promise<PublishingState>;
  /** Waits until no upload goes on. */
  over(): Promise<PublishingState>;
  /** What the tiles say once Hub has read the files as well. */
  tiles(): Promise<PublishingState["published"]>;
  /** What an agent asks, with access that holds unless said otherwise. */
  agent(name: string, check?: boolean, live?: () => boolean): Promise<PublishingState | undefined>;
};
function hub(more: More = {}): Hub {
  const {
    projects = [madeUp("boat", "My Boat"), madeUp("other", "Other")],
    standard,
    at = "profile",
    site = madeUpSite(),
    ...rest
  } = more;
  const profile = join(dir, at);
  mkdirSync(profile, { recursive: true });
  const h: Hub = {
    ...{ site, profile, clipboard: copied, picks: undefined, says: true, prompts: [], standard },
    covers: new Map(),
    synced: new Set(),
    projects,
    desk: publishingDesk({
      profile,
      vault: () => vault,
      clipboard: {
        read: async () => h.clipboard,
        clear: async () => {
          h.clipboard = "";
        },
      },
      project: (id) => projects.find((p) => p.id === id),
      all: () => projects.map(({ id, title }) => ({ id, title, elsewhere: h.synced.has(id) })),
      cover: (_id, key) => h.covers.get(key)?.toString("base64") ?? null,
      review: () => h.standard,
      request: site.request,
      read: readPlace,
      site: { waitMs: 1 },
      ...rest,
    }),
    ask: (input) => h.desk.request(input, h.asks),
    asks: {
      authorize: () => {},
      confirm: async (prompt) => {
        h.prompts.push(prompt);
        return h.says;
      },
      choose: async () => h.picks,
    },
    /** Saves the key and picks a folder with these files. */
    async ready(files = { "index.html": "Hello" }) {
      const at = join(dir, "dist");
      write(at, files);
      Object.assign(h, { picks: at, clipboard: copied });
      expect((await h.ask({ type: "saveKey" })).stopped).toBeUndefined();
      const to = { type: "choose", projectId: "boat", kind: "folder", name: "boat" } as const;
      expect((await h.ask(to)).stopped).toBeUndefined();
      return at;
    },
    /** Publishes, and waits until it is over. */
    async publish(): Promise<PublishingState> {
      const state = await h.ask({ type: "publish", projectId: "boat" });
      return state.sending ? h.over() : state;
    },
    async over() {
      for (;;) {
        const state = await h.ask({ type: "status", projectId: "boat" });
        if (!state.sending) return state;
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
    },
    async tiles() {
      let said = await h.ask({ type: "projects", step: "files" });
      while (said.reading) said = await h.ask({ type: "projects", step: "more" });
      return said.published;
    },
    agent: (name, check = false, live = () => true) => h.desk.agent("boat", name, check, live),
  };
  return h;
}

test("the key goes from the clipboard into a sealed file, and nowhere else", async () => {
  const h = hub();
  h.says = false;
  expect(await h.ask({ type: "saveKey" })).toMatchObject({ domain: null, stopped: "cancelled" });
  expect([readdirSync(h.profile), h.clipboard]).toEqual([[], copied]);
  h.says = true;
  const state = await h.ask({ type: "saveKey" });
  expect(state).toEqual({ secure: true, domain });
  expect(h.clipboard).toBe("");
  expect(readFileSync(join(h.profile, keyFileName), "utf8")).not.toContain(secret);
  expect(JSON.stringify([state, h.prompts])).not.toContain(secret);
  // Nothing is sent by saving it, and the owner reads which site it is for.
  expect(h.site.asked).toEqual([]);
  expect(h.prompts[0]?.message).toContain(domain);

  expect(await h.ask({ type: "removeKey" })).toMatchObject({ domain: null });
  expect(existsSync(join(h.profile, keyFileName))).toBe(false);
});

test("nothing else on the clipboard is taken for a key", async () => {
  for (const text of [
    "",
    "hello",
    secret,
    `hubsite_publish.x_${secret}`,
    `${copied}0`,
    `x${copied}`,
    `hubsite_evil.example_${secret}`,
    `hubsite_publish.a/b.example_${secret}`,
  ]) {
    const h = hub();
    h.clipboard = text;
    expect((await h.ask({ type: "saveKey" })).stopped).toBe("noclip");
    expect([h.clipboard, h.prompts]).toEqual([text, []]);
  }
  const unsealed = hub({ vault: () => undefined });
  expect(await unsealed.ask({ type: "saveKey" })).toMatchObject({
    secure: false,
    stopped: "unsealed",
  });
});

test("a project goes online with what the owner picked, and an update sends only what changed", async () => {
  const h = hub();
  const video = "v".repeat(2.5 * publishLimits.piece);
  const at = await h.ready({
    "index.html": "One",
    "a/b.js": "Two",
    "copy.js": "Two",
    "v.mp4": video,
    "empty.txt": "",
  });
  // Picking uploads nothing, and says the place and the address.
  expect(h.site.asked.map(({ method }) => method)).toEqual(["GET"]);
  expect(h.prompts[1]?.message).toBe(`Publish “My Boat” at ${domain}/projects/boat?`);
  expect(h.prompts[1]?.detail).toContain(at);

  const state = await h.publish();
  expect(state).toMatchObject({
    changed: false,
    online: { name: "boat", by: "Owner", shared: "none" },
  });
  const files = {
    "index.html": "One",
    "a/b.js": "Two",
    "copy.js": "Two",
    "v.mp4": video,
    "empty.txt": "",
  };
  expect(h.site.online.get("boat")?.files).toEqual(files);
  // The same content twice is sent once: the copy, and the video's two equal pieces.
  expect(h.site.asked.filter(({ method }) => method === "PUT")).toHaveLength(4);

  write(at, { "index.html": "Changed" });
  expect(await h.ask({ type: "look", projectId: "boat" })).toMatchObject({ changed: true });
  h.site.asked.length = 0;
  expect(await h.publish()).toMatchObject({ changed: false });
  expect(h.site.asked.filter(({ method }) => method === "PUT")).toHaveLength(1);
  expect(h.site.online.get("boat")?.files["index.html"]).toBe("Changed");
  // It is all still there after a restart.
  const next = publishingDesk({
    profile: h.profile,
    vault: () => vault,
    clipboard: { read: async () => "", clear: async () => {} },
    project: () => madeUp("boat", "My Boat"),
    all: () => [],
    cover: () => null,
    review: () => undefined,
    request: h.site.request,
    read: readPlace,
  });
  expect(await next.request({ type: "status", projectId: "boat" }, h.asks)).toEqual({
    secure: true,
    domain,
    place: { domain, name: "boat", kind: "folder", path: at },
  });
});

test("one HTML file is a project too", async () => {
  const h = hub();
  await h.ask({ type: "saveKey" });
  write(dir, { "sail.html": "Sail" });
  h.picks = join(dir, "sail.html");
  await h.ask({ type: "choose", projectId: "boat", kind: "file", name: "sail" });
  await h.publish();
  expect(h.site.online.get("sail")?.files).toEqual({ "index.html": "Sail" });
});

test("a folder with nothing but installers is a project too", async () => {
  const h = hub();
  const files = { "Boat 1.2-arm64.dmg": "Mac", "Boat Setup 1.2.EXE": "Windows" };
  const at = await h.ready({ ...files, ".DS_Store": "x" } as never);
  // The prompt names what friends will run.
  expect(h.prompts.at(-1)?.detail).toContain("“Boat 1.2-arm64.dmg”");
  expect(h.prompts.at(-1)?.detail).toContain("“Boat Setup 1.2.EXE”");
  expect(h.prompts.at(-1)?.detail).toContain("run these on their own computers");
  expect(h.prompts.at(-1)?.detail).not.toContain("DS_Store");
  await h.publish();
  expect(h.site.online.get("boat")?.files).toEqual(files);

  // Hub names another file that is in the way, and says when there are too many. What is online stays.
  const stops = async (more: Record<string, string>) => {
    write(at, more);
    const { stopped, about } = await h.publish();
    for (const name of Object.keys(more))
      rmSync(join(at, name.split("/")[0] ?? ""), { recursive: true });
    return [stopped, about].filter(Boolean).join(" ");
  };
  for (const other of [
    "latest-mac.yml",
    "Boat.dmg.blockmap",
    "Boat.tar.gz",
    "old/Boat 1.1.dmg",
    "run.sh",
  ])
    expect(await stops({ [other]: "x" })).toBe(`mixed ${other}`);
  for (const name of ["signing.p12", "signing.p12.zip", "id_rsa.zip", "secrets.zip"])
    expect(await stops({ [name]: "x" })).toBe(`private ${name}`);
  expect(await stops({ "keys.zip": "-----BEGIN RSA PRIVATE KEY-----" })).toBe("private keys.zip");
  // A mark that turns the letters around would show this one as "Boatexe.dmg".
  for (const mark of ["\u202e", "\u2066", "\u200f", "\u061c"])
    expect(await stops({ [`Boat${mark}gmd.exe`]: "x" })).toBe("unsafe Boatgmd.exe");
  const more = (count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, n) => [`Boat 1.${n}.msi`, "x"]));
  expect(await stops(more(publishLimits.installers - 1))).toBe("installers");
  expect(h.site.online.get("boat")?.files).toEqual(files);
  expect(await stops(more(publishLimits.installers - 2))).toBe("");
  expect(Object.keys(h.site.online.get("boat")?.files ?? {})).toHaveLength(10);
});

test("each kind of installer counts, and only directly in the folder", () => {
  // The website has the same list. One that is only on one side would be refused by the other.
  const ends = ["dmg", "pkg", "exe", "msi", "msix", "appimage", "deb", "rpm", "apk", "zip"];
  for (const end of ends) {
    expect(isInstaller(`Boat 1.2.${end}`), end).toBe(true);
    expect(isInstaller(`Boat.${end.toUpperCase()}`), end).toBe(true);
    for (const no of [`old/Boat.${end}`, `Boat.${end}.txt`, `Boat.${end} `, `Boat${end}`])
      expect(isInstaller(no), no).toBe(false);
  }
  for (const no of ["index.html", "a.js", "a.sh", "a.pem", "a.key", "a.app", "a.jar", "a.iso", "a"])
    expect(isInstaller(no), no).toBe(false);
});

test("pages don't turn into installers, or back, before the owner picks the folder again", async () => {
  const h = hub({
    projects: [madeUp("boat", "My Boat", "delegated", "lead")],
  });
  const at = await h.ready({ "index.html": "One" });
  expect(h.prompts.at(-1)?.detail).not.toContain("on their own computers");
  await h.publish();
  rmSync(join(at, "index.html"));
  write(at, { "Boat.exe": "x" });
  h.site.asked.length = 0;
  expect((await h.publish()).stopped).toBe("switched");
  expect((await h.agent("lead"))?.stopped).toBe("switched");
  expect(h.site.asked).toEqual([]);
  expect((await h.ask({ type: "look", projectId: "boat" })).stopped).toBe("switched");
  expect(h.site.online.get("boat")?.files).toEqual({ "index.html": "One" });

  // Picked again it goes out, also after a restart, and then pages are what is unexpected.
  const to = { type: "choose", projectId: "boat", kind: "folder", name: "boat" } as const;
  expect((await h.ask(to)).stopped).toBeUndefined();
  const later = hub({ projects: [madeUp("boat", "My Boat")], request: h.site.request });
  expect((await later.publish()).stopped).toBeUndefined();
  expect(h.site.online.get("boat")?.files).toEqual({ "Boat.exe": "x" });
  write(at, { "index.html": "Two" });
  expect((await later.publish()).stopped).toBe("switched");
});

test("the prompt keeps the ending of a long name", async () => {
  const h = hub();
  await h.ready({ [`Boat ${"for Mac.dmg ".repeat(12)}- Setup.exe`]: "x" });
  expect(h.prompts.at(-1)?.detail).toMatch(/“Boat for Mac\.dmg .{30,}….+ - Setup\.exe”/);
});

test("an upload of pages ends when the owner picks the same folder again for its installers", async () => {
  const h = hub();
  const at = await h.ready({ "index.html": "One" });
  await h.publish();
  write(at, { "index.html": "Two" });
  h.site.onPiece = async () => {
    rmSync(join(at, "index.html"));
    write(at, { "Boat.exe": "x" });
    const to = { type: "choose", projectId: "boat", kind: "folder", name: "boat" } as const;
    expect((await h.ask(to)).stopped).toBeUndefined();
  };
  expect((await h.publish()).stopped).toBe("stopped");
  expect(h.site.online.get("boat")?.files).toEqual({ "index.html": "One" });
});

test("a website that doesn't take the files is said once, and not tried again", async () => {
  const h = hub();
  await h.ready({ "Boat.dmg": "x" });
  h.site.asked.length = 0;
  h.site.declines = true;
  expect((await h.publish()).stopped).toBe("declined");
  expect(h.site.asked).toHaveLength(1);
});

test("hidden files stay out, and what isn't finished pages is refused before anything is sent", async () => {
  const h = hub();
  await h.ready({
    "index.html": "One",
    ".env": "SECRET",
    ".git/config": "x",
    "a/.DS_Store": "x",
    "a/b.txt": "x",
  });
  await h.publish();
  expect(Object.keys(h.site.online.get("boat")?.files ?? {}).sort()).toEqual([
    "a/b.txt",
    "index.html",
  ]);

  const refuses = async (
    name: string,
    files: Record<string, string>,
    more?: (at: string) => void,
  ) => {
    const at = join(dir, name);
    mkdirSync(at);
    write(at, files);
    more?.(at);
    h.picks = at;
    h.site.asked.length = 0;
    const state = await h.ask({ type: "choose", projectId: "boat", kind: "folder", name: "boat" });
    expect(h.site.asked).toEqual([]);
    return [state.stopped, state.about];
  };
  expect(await refuses("none", {})).toEqual(["empty", undefined]);
  expect(await refuses("noindex", { "a.html": "x" })).toEqual(["noindex", undefined]);
  expect(await refuses("source", { "index.html": "x", "package.json": "{}" })).toEqual([
    "source",
    undefined,
  ]);
  if (process.platform !== "win32") {
    const outside = join(dir, "outside.txt");
    writeFileSync(outside, "PRIVATE");
    const link = (at: string) => symlinkSync(outside, join(at, "link.txt"));
    expect(await refuses("linked", { "index.html": "x" }, link)).toEqual(["unsafe", "link.txt"]);
    symlinkSync(join(dir, "dist"), join(dir, "way"));
    h.picks = join(dir, "way");
    const state = await h.ask({ type: "choose", projectId: "boat", kind: "folder", name: "boat" });
    expect(state.stopped).toBe("unsafe");
  }
});

test("files that would only be found at the top of a website stop it, and the first is named", async () => {
  const h = hub();
  await h.ready();
  const files = {
    ...{ "assets/app.js": "x", "assets/a b.css": "x", "about/index.html": "x", "bird.glb": "x" },
  };
  let n = 0;
  const said = async (more: Record<string, string>) => {
    const at = join(dir, `top-${n++}`);
    mkdirSync(at);
    write(at, { ...files, "index.html": "x", ...more });
    h.picks = at;
    h.site.asked.length = 0;
    const state = await h.ask({ type: "choose", projectId: "boat", kind: "folder", name: "boat" });
    if (state.stopped) expect(h.site.asked).toEqual([]);
    return [state.stopped, state.about];
  };
  const warned = () =>
    /“([^”]+)” mentions “([^”]+)”/.exec(h.prompts.at(-1)?.detail ?? "")?.slice(1);

  const app = "asks for /assets/app.js";
  for (const [text, asks] of [
    ['<script type="module" crossorigin src="/assets/app.js"></script>', app],
    ["<script src=/assets/app.js></script>", app],
    ["<link rel='stylesheet' href = '/assets/a%20b.css?v=2'>", "asks for /assets/a b.css"],
    ['<a href="/about/">About</a>', "asks for /about"],
    ['<a href="/about#us">About</a>', "asks for /about"],
    ["<style>body{background:url(/bird.glb)}</style>", "asks for /bird.glb"],
    ['<script type="importmap">{"imports":{"app":"/assets/app.js"}}</script>', app],
    ['<base href="/"><script src="assets/app.js"></script>', "asks for /"],
    ["<base target=_blank href=/ >", "asks for /"],
    ['<base href="/app/">', "asks for /"],
    ['<!-- one --><style>/* a */ i{background:url("/bird.glb")}</style>', "asks for /bird.glb"],
    ["<i style=\"background:url('/bird.glb')\">", "asks for /bird.glb"],
  ] as const)
    expect(await said({ "index.html": text }), text).toEqual(["rooted", `index.html ${asks}`]);
  expect(await said({ "b.css": '@import "/assets/app.js";' })).toEqual(["rooted", `b.css ${app}`]);

  // A script can put the folder in front of an address, so the owner is told and decides.
  for (const text of [
    'import{x}from"/bird.glb"',
    "await import('/bird.glb')",
    "fetch(`/bird.glb`)",
    'new Worker(new URL("/bird.glb",import.meta.url))',
    'new GLTFLoader().load("/bird.glb",f)',
    'j("img",{src:"/bird.glb"})',
    'e.src="/bird.glb"',
    "style(`a{background:url(/bird.glb)}`)",
  ]) {
    expect(await said({ "b.js": text }), text).toEqual([undefined, undefined]);
    expect(warned(), text).toEqual(["b.js", "/bird.glb"]);
    const page = `<script>${text}</script>`;
    expect(await said({ "index.html": page }), page).toEqual([undefined, undefined]);
    expect(warned(), page).toEqual(["index.html", "/bird.glb"]);
  }
  // What leads elsewhere, isn't there, or has something before it is left alone.
  for (const text of [
    '<script src="./assets/app.js"></script><script src="assets/app.js"></script>',
    '<script src="//cdn.example/assets/app.js"></script><a href="https://x.example/bird.glb">',
    '<a href="/">Home</a><a href="/other.html">Other</a><img src="/">',
    '<base href="/projects/boat/"><script src="/projects/boat/assets/app.js"></script>',
    '<!-- <base href="/"><script src="/assets/app.js"></script> --><p>Hello</p>',
    "<style>/* url(/bird.glb) */ a{color:red}</style>",
    '<pre>&lt;img src="/bird.glb"&gt; and url(/bird.glb)</pre>',
    '<script>x=base+"/assets/app.js";y=base + "/bird.glb"</script>',
    `<script>z=${["`$", "{b}/bird.glb`"].join("")}</script>`,
  ]) {
    expect(await said({ "index.html": text }), text).toEqual([undefined, undefined]);
    expect(warned(), text).toBeUndefined();
  }
  // A file alone has no other to miss, and is named as the owner knows it.
  h.picks = join(dir, "alone.html");
  const alone = { type: "choose", projectId: "boat", kind: "file", name: "boat" } as const;
  writeFileSync(h.picks, '<img src="/bird.glb">');
  expect((await h.ask(alone)).stopped).toBeUndefined();
  writeFileSync(h.picks, '<base href="/">');
  expect(await h.ask(alone)).toMatchObject({ stopped: "rooted", about: "alone.html asks for /" });
});

/** Files that are slow to search: accents that go on and on, or the same few signs again and again. */
const slowFiles: [string, string][] = [
  ["accents", `"/${"\u0315\u0300".repeat(100_000)}"`],
  ["encoded accents", `"/${"%CC%95%CC%80".repeat(80_000)}"`],
  ["many names with accents", `"/${"\u0315\u0300".repeat(450)}",`.repeat(5000)],
  ...[
    ...["<script ", "<script>", "</script>", "<style>", "<!--", "-->", "/*", "*/", "<base ", "<"],
    ...[" src=", 'src = "', "url(", '"/', '"/a"', "      ", "/a", "+   ", ':"/', "`/a`,"],
  ].map((bit): [string, string] => [JSON.stringify(bit), bit.repeat(1_000_000 / bit.length)]),
];
// One test for each, since all of them in one add up to more time than a test has on a slow machine.
test.each(slowFiles)("a file with %s doesn't hold Hub up while it is searched", (_, text) => {
  for (const path of ["a.html", "a.js", "a.css"])
    for (const all of [text, `<img src=${text}`, `<script>${text}`]) {
      const start = performance.now();
      expect(askedFromTop(path, all, () => false)).toBeUndefined();
      expect(performance.now() - start, `${path} ${all.slice(0, 20)}`).toBeLessThan(1500);
    }
});

test("Hub goes on while it reads what is published, also a file that takes long (B212)", async () => {
  const script = join(dir, "inspection.cjs");
  await build({
    ...{ entryPoints: ["apps/desktop/inspection.ts"], outfile: script, logLevel: "error" },
    ...{ bundle: true, platform: "node", target: "node24" },
  });
  const h = hub({ read: (place, signal) => readPlaceApart(place, signal, script) });
  const at = await h.ready();
  await h.publish();
  /** The longest time in which nothing else had its turn. */
  const longest = async <T>(run: () => Promise<T>) => {
    let [most, last] = [0, performance.now()];
    const look = () => {
      const now = performance.now();
      [most, last] = [Math.max(most, now - last), now];
    };
    const timer = setInterval(look, 5);
    const said = await run().finally(() => clearInterval(timer));
    look();
    return { said, most };
  };
  const slow = "<a src=/b>".repeat(publishLimits.text / 10);
  write(at, { "index.html": slow });
  const looked = await longest(() => h.ask({ type: "look", projectId: "boat" }));
  expect(looked.said).toMatchObject({ changed: true });
  expect(looked.most).toBeLessThan(500);
  const sent = await longest(() => h.publish());
  expect(sent.said).toMatchObject({ changed: false });
  expect(sent.most).toBeLessThan(500);
  // Stopped while it reads, it ends at once.
  write(at, { "index.html": `${slow} ` });
  await h.ask({ type: "publish", projectId: "boat" });
  const start = performance.now();
  await h.ask({ type: "stop", projectId: "boat" });
  expect(performance.now() - start).toBeLessThan(500);
  expect(await h.over()).toMatchObject({ stopped: "stopped" });
  // Why it can't publish comes through as before.
  write(at, { "index.html": '<script src="/more.html"></script>', "more.html": "x" });
  expect(await h.ask({ type: "look", projectId: "boat" })).toMatchObject({
    ...{ stopped: "rooted", about: "index.html asks for /more.html" },
  });
  rmSync(at, { recursive: true });
  expect(await h.ask({ type: "look", projectId: "boat" })).toMatchObject({ stopped: "missing" });
  // A thread that can't start is no reason to wait forever.
  const none = readPlaceApart({ kind: "folder", path: at }, undefined, join(dir, "none.cjs"));
  await expect(none).rejects.toMatchObject({ reason: "moved" });
}, 60_000);

test("a project's files are read once at a time, however many ask (B212)", async () => {
  let [now, most, all] = [0, 0, 0];
  let isSlow = false;
  let goes = () => {};
  const h = hub({
    async read(place, signal) {
      all++;
      most = Math.max(most, ++now);
      try {
        if (isSlow)
          await new Promise<void>((resolve, reject) => {
            goes = resolve;
            signal?.addEventListener("abort", () => reject(new PublishError("stopped")));
          });
        return readPlace(place);
      } finally {
        now--;
      }
    },
  });
  await h.ready();
  isSlow = true;
  const before = all;
  const asked = [1, 2, 3].map(() => h.ask({ type: "look", projectId: "boat" }));
  await vi.waitFor(() => expect(now).toBe(1));
  asked.push(h.ask({ type: "look", projectId: "boat" }));
  // Publish doesn't wait for the look, and nobody hears that this one was given up.
  expect(await h.ask({ type: "publish", projectId: "boat" })).toMatchObject({ sending: {} });
  await vi.waitFor(() => expect(all).toBe(before + 2));
  for (const state of await Promise.all(asked)) expect(state.stopped).toBeUndefined();
  // Whoever asks meanwhile hears of the upload, and what the owner picks is read after it.
  expect((await h.ask({ type: "look", projectId: "boat" })).sending).toBeDefined();
  const chosen = h.ask({ type: "choose", projectId: "boat", kind: "folder", name: "boat" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect([now, most, all - before]).toEqual([1, 1, 2]);
  isSlow = false;
  goes();
  expect((await chosen).stopped).toBeUndefined();
  await h.over();
  expect([now, most, all - before]).toEqual([0, 1, 3]);
});

test("a reading that never ends holds up nobody for good (B212)", async () => {
  const other = { type: "choose", projectId: "other", kind: "folder", name: "other" } as const;
  const boat = { type: "choose", projectId: "boat", kind: "folder", name: "boat" } as const;
  const read: string[] = [];
  let hangs = false;
  const more = {
    read: (place: { kind: "folder" | "file"; path: string }) => {
      read.push(place.path);
      return hangs ? new Promise<never>(() => {}) : readPlace(place);
    },
  };
  const h = hub(more);
  const at = await h.ready();
  expect((await h.ask(other)).stopped).toBeUndefined();
  hangs = true;
  const first = h.ask(boat);
  await vi.waitFor(() => expect(read).toHaveLength(3));
  // An upload waits for that, and ends when the owner stops it. Then other projects have their turn.
  expect((await h.ask({ type: "publish", projectId: "boat" })).sending).toBeDefined();
  expect((await h.ask({ type: "stop", projectId: "boat" })).stopped).toBe("stopped");
  hangs = false;
  await h.ask({ type: "publish", projectId: "other" });
  await vi.waitFor(() => expect(h.site.online.has("other")).toBe(true));
  expect(read).toHaveLength(4);
  // What the owner picks next ends the one before. No upload was stopped by that.
  expect((await h.ask(boat)).stopped).toBeUndefined();
  expect((await first).stopped).toBe("cancelled");
  // One that nobody stops ends by itself, so the others don't hear forever that Hub is busy.
  hangs = true;
  const slow = hub({ ...more, readMs: 1_000 });
  slow.picks = at;
  expect((await slow.publish()).stopped).toBe("slow");
  expect(await slow.ask({ type: "look", projectId: "boat" })).toMatchObject({ stopped: "slow" });
  hangs = false;
  expect((await slow.publish()).stopped).toBeUndefined();
});

test("a project that is online says so when its files stop working under its address", async () => {
  const h = hub();
  const at = await h.ready({ "index.html": '<script src="app.js"></script>', "app.js": "x" });
  await h.publish();
  write(at, { "index.html": '<script src="/app.js"></script>' });
  const wrong = {
    stopped: "rooted",
    about: "index.html asks for /app.js",
    online: { name: "boat" },
  };
  expect(await h.publish()).toMatchObject(wrong);
  expect(h.site.online.get("boat")?.files["index.html"]).toContain('"app.js"');
  expect(await h.ask({ type: "look", projectId: "boat" })).toMatchObject(wrong);
});

test("a file that changes while it is sent is never put online", async () => {
  const h = hub();
  const at = await h.ready({ "index.html": "One" });
  await h.publish();
  const big = [..."abcdef"].map((x) => x.repeat(publishLimits.piece)).join("");
  write(at, { "index.html": "Two", "z.txt": big });
  h.site.onPiece = async () => {
    h.site.onPiece = async () => {};
    write(at, { "z.txt": big.toUpperCase() });
  };
  expect(await h.publish()).toMatchObject({ stopped: "moved", about: "z.txt" });
  expect(h.site.online.get("boat")?.files).toEqual({ "index.html": "One" });
});

test("a lost connection is tried again, and a refused key isn't", async () => {
  const h = hub();
  await h.ready();
  h.site.offline = 2;
  expect((await h.publish()).stopped).toBeUndefined();
  h.site.offline = 99;
  expect(await h.ask({ type: "look", projectId: "boat" })).toMatchObject({ stopped: "offline" });
  h.site.offline = 0;
  h.site.revoked = true;
  h.site.asked.length = 0;
  expect((await h.publish()).stopped).toBe("refused");
  expect(h.site.asked).toHaveLength(1);
});

test("the owner can stop an upload, and what was online stays", async () => {
  const h = hub();
  const at = await h.ready();
  await h.publish();
  write(at, { "index.html": "Two" });
  let sending = () => {};
  const started = new Promise<void>((resolve) => {
    sending = resolve;
  });
  h.site.onPiece = () => {
    sending();
    return new Promise((resolve) => setTimeout(resolve, 20));
  };
  expect(await h.ask({ type: "publish", projectId: "boat" })).toHaveProperty("sending");
  expect((await h.ask({ type: "publish", projectId: "boat" })).stopped).toBe("busy");
  await started;
  const state = await h.ask({ type: "stop", projectId: "boat" });
  expect(state.stopped).toBe("stopped");
  expect(state.sending).toBeUndefined();
  expect(h.site.online.get("boat")?.files).toEqual({ "index.html": "Hello" });
});

test("an address belongs to one project, and the owner reads what is replaced there", async () => {
  const h = hub();
  await h.ready();
  await h.publish();
  const to = { type: "choose", kind: "folder" } as const;
  expect((await h.ask({ ...to, projectId: "other", name: "boat" })).stopped).toBe("taken");
  for (const name of ["admin", "www", "publish", "projects", "My Boat", "a--b", "-a", "a.b", ""])
    expect((await h.ask({ ...to, projectId: "other", name })).stopped, name).toBe("name");
  // From another computer the same address is there already.
  await h.ask({ type: "forget", projectId: "boat" });
  h.says = false;
  expect((await h.ask({ ...to, projectId: "other", name: "boat" })).stopped).toBe("cancelled");
  expect(h.prompts.at(-1)?.detail).toContain("it's replaced the first time you publish");
  expect((await h.ask({ type: "status", projectId: "boat" })).place).toBeUndefined();
});

test("only the coordinator that the owner chose by name may publish, where it approves all work", async () => {
  const chosen = { level: "delegated", coordinator: "Scout" } as const;
  const may = (p: Project, review: ReviewSetting | undefined, name = "Scout") =>
    mayPublish(p, { review, now: 0 }, name);
  const plain = madeUp("a", "A");
  expect(may(plain, chosen)).toBe(true);
  // All of the finished work, and not only small things.
  expect(may(plain, { ...chosen, level: "checkpoints" })).toBe(false);
  expect(may(plain, { ...chosen, level: "hands-on" })).toBe(false);
  expect(may(plain, chosen, "Other")).toBe(false);
  expect(may(plain, chosen, "scout")).toBe(false);
  // Nobody is chosen by name: any agent may check then, and none may publish.
  expect(may(plain, { level: "delegated" })).toBe(false);
  expect(may(plain, undefined)).toBe(false);
  // What the owner chose for this project counts over the rest.
  expect(may(madeUp("b", "B", "hands-on"), chosen)).toBe(false);
  expect(may(madeUp("c", "C", "delegated", "Other"), chosen)).toBe(false);
  expect(may(madeUp("d", "D", "delegated", "Scout"), { level: "hands-on" })).toBe(true);
  expect(may(madeUp("e", "E", "checkpoints", "Scout"), chosen)).toBe(false);
  // An epic that the owner checks more closely is published with the rest, so it counts.
  for (const epic of ["hands-on", "checkpoints"] as const)
    expect(may(madeUp("f", "F", "delegated", "Scout", epic), chosen)).toBe(false);
  expect(may(madeUp("g", "G", undefined, undefined, "delegated"), chosen)).toBe(true);
  // One epic that an agent approves is not the whole project.
  expect(may(madeUp("h", "H", "hands-on", "Scout", "delegated"), chosen)).toBe(false);
});

test("a coordinator publishes what the owner picked, and nothing before that", async () => {
  const h = hub({ standard: { level: "delegated", coordinator: "Scout" }, agentWaitMs: 5000 });
  await h.ask({ type: "saveKey" });
  expect(await h.agent("Other")).toBeUndefined();
  expect(await h.desk.agent("gone", "Scout", false, () => true)).toBeUndefined();
  expect(await h.agent("Scout", false, () => false)).toBeUndefined();
  expect(await h.agent("Scout")).toMatchObject({ stopped: "unset" });
  expect(await h.agent("Scout", true)).toMatchObject({ stopped: "unset" });
  expect(h.site.asked).toEqual([]);
  await h.ready();
  const state = await h.agent("Scout");
  expect(state).toMatchObject({ online: { by: "Scout", shared: "none" }, changed: false });
  expect(publishedSays(state as PublishingState)).toMatchObject({
    address: `${domain}/projects/boat`,
    online: { by: "Scout", link: "none" },
    filesChangedSince: false,
  });
  expect(await h.agent("Other", true)).toBeUndefined();
});

test("an agent's call reaches it only with full access, and not in a pause", async () => {
  const store = await openCatalog(":memory:");
  const fields = { title: "Pocket Synth", key: "PS" };
  const p = store.save({
    ...{ version: 2, requestId: crypto.randomUUID(), expectedRevision: 0, fields },
  });
  const projectId = p.id;
  const standard = { level: "delegated", coordinator: "Scout" } as const;
  const h = hub({ standard, projects: [{ ...p, id: "boat" }, p] });
  await h.ready();
  await h.ask({ type: "choose", projectId, kind: "folder", name: "synth" });
  const run = publishAsked(h.desk, () => async () => false);
  const sessions = new Sessions(store, async (caller, _method, ...args) => run(caller, ...args));
  try {
    const as = async (request: Parameters<Sessions["open"]>[0], payload: object) =>
      (await callOwner((await sessions.open(request)).secret, {
        ...{
          schemaVersion: 1,
          requestId: crypto.randomUUID(),
          operation: "desktop",
          payload: { method: "publish", input: payload },
        },
      })) as Record<string, unknown>;
    const grant = { type: "grant", projectId, write: true } as const;
    const refused = { ok: false, reason: "forbidden" };
    expect(await as({ ...grant, name: "Scout" }, { projectId })).toMatchObject(refused);
    expect(await as({ type: "session", name: "Other" }, { projectId })).toMatchObject(refused);
    const invalid = { ok: false, reason: "invalid" };
    const path = { projectId, path: "/etc" };
    expect(await as({ type: "session", name: "Third" }, path)).toMatchObject(invalid);
    expect(h.site.online.size).toBe(0);
    const { secret } = await sessions.open({ type: "session", name: "Scout" });
    const scout = async (payload: object) =>
      callOwner(secret, {
        ...{
          schemaVersion: 1,
          requestId: crypto.randomUUID(),
          operation: "desktop",
          payload: { method: "publish", input: payload },
        },
      });
    sessions.pause(true);
    expect(await scout({ projectId })).toMatchObject({ ok: false, reason: "paused" });
    sessions.pause(false);
    expect(await scout({ projectId, check: true })).toMatchObject({
      ok: true,
      result: { online: null },
    });
    expect(await scout({ projectId })).toMatchObject({
      ok: true,
      result: { address: `${domain}/projects/synth`, online: { by: "Scout", link: "none" } },
    });
    expect(h.site.online.get("synth")?.title).toBe("Pocket Synth");

    // The owner pauses agents, and then takes this one's access away, while it uploads.
    write(join(dir, "dist"), { "index.html": "Two" });
    const during = async (then: () => void) => {
      h.site.onPiece = async () => then();
      await scout({ projectId }).catch(() => {});
      await expect
        .poll(async () => (await h.ask({ type: "status", projectId })).sending)
        .toBeUndefined();
      expect((await h.ask({ type: "status", projectId })).stopped).toBe("stopped");
      expect(h.site.online.get("synth")?.files).toEqual({ "index.html": "Hello" });
    };
    await during(() => sessions.pause(true));
    sessions.pause(false);
    write(join(dir, "dist"), { "index.html": "Three" });
    await during(() => sessions.close());
  } finally {
    sessions.close();
    store.close();
  }
});

const led = { level: "delegated", coordinator: "Scout" } as const;
test("an upload ends when whoever started it may not publish any more", async () => {
  const projects = [madeUp("boat", "My Boat"), madeUp("other", "Other")];
  const h = hub({ standard: led, agentWaitMs: 5000, projects });
  const at = await h.ready();
  expect((await h.agent("Scout"))?.online?.by).toBe("Scout");
  const [boat] = projects as [Project];
  const standard = (review: ReviewSetting) => () => {
    h.standard = review;
  };
  const project = (p: Project) => () => {
    projects[0] = p;
  };
  const key = (domain: string) => async () => {
    h.clipboard = `hubsite_publish.${domain}_${secret}`;
    await h.ask({ type: "saveKey" });
  };
  const pick = (name: string) => () =>
    h.ask({ type: "choose", projectId: "boat", kind: "folder", name });
  const closer = madeUp("boat", "My Boat", undefined, undefined, "checkpoints");
  /** Who publishes, what happens while the only piece is on its way, and how it is put back. */
  const cases: ["Scout" | "Owner", () => unknown, () => unknown][] = [
    ["Scout", standard({ ...led, level: "hands-on" }), standard(led)],
    ["Scout", standard({ ...led, level: "checkpoints" }), standard(led)],
    ["Scout", standard({ ...led, coordinator: "Other" }), standard(led)],
    ["Scout", project(closer), project(boat)],
    // The owner's own upload ends too when the project, the choice or the key is another one.
    ["Owner", () => projects.shift(), () => projects.unshift(boat)],
    ["Owner", pick("elsewhere"), pick("boat")],
    ["Owner", key("another.example"), key(domain)],
    ["Owner", () => h.ask({ type: "removeKey" }), key(domain)],
  ];
  for (const [n, [by, happens, back]] of cases.entries()) {
    write(at, { "index.html": `Try ${n}` });
    h.site.asked.length = 0;
    h.site.onPiece = async () => {
      h.site.onPiece = async () => {};
      await happens();
    };
    if (by === "Scout") await h.agent("Scout");
    else await h.ask({ type: "publish", projectId: "boat" });
    // One at a time, so another project hears "busy" until this one is over.
    const free = async () =>
      (await h.ask({ type: "publish", projectId: "other" })).stopped !== "busy";
    while (!(await free())) await new Promise((resolve) => setTimeout(resolve, 2));
    const steps = h.site.asked.map(({ method }) => method).filter((method) => method !== "GET");
    // The last step was never sent.
    expect(steps, `case ${n}`).toEqual(["POST", "PUT"]);
    expect(h.site.online.get("boat")?.files).toEqual({ "index.html": "Hello" });
    if (by === "Scout")
      expect((await h.ask({ type: "status", projectId: "boat" })).stopped).toBe("stopped");
    await back();
  }
  // And with everything as it was, it works again.
  write(at, { "index.html": "Last" });
  expect((await h.agent("Scout"))?.stopped).toBeUndefined();
  expect(h.site.online.get("boat")?.files).toEqual({ "index.html": "Last" });
});

test("a key for another site never gets the files, also when it is saved while they are read", async () => {
  const h = hub();
  await h.ready({ "index.html": "x".repeat(8 * publishLimits.piece) });
  h.site.asked.length = 0;
  h.clipboard = `hubsite_publish.another.example_${secret}`;
  const [, saved] = await Promise.all([
    h.ask({ type: "publish", projectId: "boat" }),
    h.ask({ type: "saveKey" }),
  ]);
  expect(saved.domain).toBe("another.example");
  await h.over();
  expect(h.site.asked.filter(({ url }) => url.includes("another"))).toEqual([]);
  expect(h.site.online.size).toBe(0);
});

test("Hub closing ends an upload", async () => {
  const h = hub();
  await h.ready();
  h.site.onPiece = async () => h.desk.close();
  expect((await h.publish()).stopped).toBe("stopped");
  expect(h.site.online.size).toBe(0);
});

test("after the last step Hub says what is online, or that it doesn't know", async () => {
  const h = hub();
  const at = await h.ready();
  // The answer gets lost once, and the site says the same again.
  h.site.onFinish = async (done) => {
    if (!done) return;
    h.site.onFinish = async () => {};
    throw new TypeError("fetch failed");
  };
  const { stopped, online } = await h.publish();
  expect([stopped, online?.by]).toEqual([undefined, "Owner"]);
  expect(h.site.asked.filter(({ method }) => method === "POST")).toHaveLength(3);

  // Stopped too late: it is online, and Hub says so.
  write(at, { "index.html": "Two" });
  let stop: Promise<PublishingState> | undefined;
  h.site.onFinish = async (done) => {
    if (!done) stop = h.ask({ type: "stop", projectId: "boat" });
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  await h.publish();
  const late = await stop;
  expect([late?.stopped, late?.changed]).toEqual([undefined, false]);
  expect(h.site.online.get("boat")?.files).toEqual({ "index.html": "Two" });

  // No answer at all: neither the old nor the new version is claimed.
  write(at, { "index.html": "Three" });
  h.site.onFinish = async () => {
    throw new TypeError("fetch failed");
  };
  const lost = await h.publish();
  expect([lost.stopped, lost.online]).toEqual(["unsure", undefined]);
  expect(publishedSays(lost).says).toContain("may already be online");
  h.site.onFinish = async () => {};
  expect(await h.ask({ type: "look", projectId: "boat" })).toMatchObject({ changed: true });
});

test("another program can't change what the owner picked", async () => {
  const h = hub();
  await h.ready();
  const file = join(h.profile, placesFileName);
  const text = readFileSync(file, "utf8");
  expect(text).not.toContain("boat");
  const next = () =>
    publishingDesk({
      profile: h.profile,
      vault: () => vault,
      clipboard: { read: async () => "", clear: async () => {} },
      project: () => madeUp("boat", "My Boat"),
      all: () => [],
      cover: () => null,
      review: () => undefined,
      request: h.site.request,
      read: readPlace,
    }).request({ type: "status", projectId: "boat" }, h.asks);
  expect((await next()).place?.name).toBe("boat");
  const evil = { domain, name: "boat", kind: "folder", path: "/private" };
  const plain = JSON.stringify({ version: 1, projects: { boat: evil } });
  const sealed = async (value: string) =>
    JSON.stringify({ version: 1, sealed: (await vault.encrypt(value)).toString("base64") });
  const bytes = Buffer.from(JSON.parse(text).sealed, "base64");
  bytes[bytes.length - 20] = (bytes[bytes.length - 20] ?? 0) ^ 1;
  const bent = JSON.stringify({ version: 1, sealed: bytes.toString("base64") });
  for (const wrong of [plain, await sealed(plain), bent]) {
    writeFileSync(file, wrong);
    expect((await next()).place, wrong).toBeUndefined();
    // Hub that is running goes by what it knows.
    expect((await h.ask({ type: "status", projectId: "boat" })).place).not.toMatchObject({
      path: "/private",
    });
  }
  expect((await h.ask({ type: "status", projectId: "boat" })).place?.name).toBe("boat");
});

test("a folder or a second name that leads out of the picked one is noticed", async () => {
  if (process.platform === "win32") return;
  const at = join(dir, "way");
  write(dir, { "outside/key.txt": "PRIVATE" });
  write(at, { "index.html": "x", "a/key.txt": "y", "b/key.txt": "y" });
  const reads = (signal?: AbortSignal) =>
    readPlace({ kind: "folder", path: at }, signal).then(
      ({ files }) => files.length,
      ({ reason }: PublishError) => reason,
    );
  expect(await reads()).toBe(3);
  // Both folders become links while the first file is read, so one more is still to come.
  let swapped = false;
  const during = {
    get aborted() {
      if (swapped) return false;
      swapped = true;
      for (const name of ["a", "b"]) {
        renameSync(join(at, name), join(dir, name));
        symlinkSync(join(dir, "outside"), join(at, name));
      }
      return false;
    },
  } as AbortSignal;
  expect(await reads(during)).toBe("moved");
  // From the start they are refused as what they are.
  expect(await reads()).toBe("unsafe");
  for (const name of ["a", "b"]) rmSync(join(at, name));
  linkSync(join(dir, "outside/key.txt"), join(at, "innocent.txt"));
  expect(await reads()).toBe("unsafe");
});

test("keys and password files stay on this computer", async () => {
  const pem = "-----BEGIN OPENSSH PRIVATE KEY-----\nx";
  const at = join(dir, "keys");
  for (const [name, text, stops] of [
    ["id_rsa", "x", true],
    ["a/credentials.json", "{}", true],
    ["Secrets.yaml", "x", true],
    ["sign.p12", "x", true],
    ["server.key", pem, true],
    ["notes.txt", pem, true],
    ["cert.pem", "-----BEGIN CERTIFICATE-----", false],
    ["song.key", "x", false],
    ["about-credentials.html", "x", false],
  ] as const) {
    write(at, { "index.html": "x", [name]: text });
    const came = await readPlace({ kind: "folder", path: at }).then(
      () => false,
      ({ reason, about }: PublishError) => reason === "private" && about === name,
    );
    expect(came, name).toBe(stops);
    rmSync(at, { recursive: true });
  }
});

test("a title of more than one line is no reason to fail after the upload", async () => {
  const title = "My\tBoat\nis \u0007 fast";
  const h = hub({ projects: [madeUp("boat", title)] });
  await h.ready();
  expect((await h.publish()).stopped).toBeUndefined();
  expect(h.site.online.get("boat")?.title).toBe("My Boat is fast");
});

test("the address of a project that is out of Hub is free again", async () => {
  const projects = [madeUp("boat", "My Boat"), madeUp("other", "Other")];
  const h = hub({ projects });
  await h.ready();
  const boat = projects.shift() as Project;
  const to = { type: "choose", projectId: "other", kind: "folder", name: "boat" } as const;
  expect((await h.ask(to)).place?.name).toBe("boat");
  // Back in Hub, it doesn't publish over the other one.
  projects.push(boat);
  expect(await h.publish()).toMatchObject({ stopped: "unset" });
});

test("a long upload doesn't hold an agent, which can ask how it stands", async () => {
  const standard = { level: "delegated", coordinator: "Scout" } as const;
  const h = hub({ standard, agentWaitMs: 5 });
  await h.ready();
  h.site.onPiece = () => new Promise((resolve) => setTimeout(resolve, 50));
  const first = (await h.agent("Scout")) as PublishingState;
  expect(first.sending).toBeDefined();
  expect(publishedSays(first).says).toContain("still uploading");
  await expect.poll(async () => (await h.agent("Scout", true))?.online?.by).toBe("Scout");
});

/** The project Boat with its folder linked, and a finished build in it. The owner has saved a key. */
async function withFolder(more: More = {}) {
  const work = join(dir, "work");
  const dist = join(work, "dist");
  write(dist, { "index.html": "Hello", "assets/app.js": "1", "assets/more/b.js": "2" });
  write(work, { "package.json": "{}" });
  const at = { path: work, kind: "folder", platform: process.platform };
  const linked = (id: string, title: string) => ({ ...madeUp(id, title), locations: [at] });
  const projects = [linked("boat", "My Boat"), linked("other", "Other")] as unknown as Project[];
  const h = hub({ projects, ...more });
  await h.ask({ type: "saveKey" });
  h.prompts.length = 0;
  h.clipboard = copied;
  type Given = { kind?: "folder" | "file"; path?: string; name?: string };
  const suggest = (given: Given = {}, name = "Scout", id = "boat") =>
    h.desk.suggest(id, name, { kind: "folder", path: dist, name: "boat", ...given }, h.asks);
  const place = async (projectId = "boat") => (await h.ask({ type: "status", projectId })).place;
  /** Where it is, as the owner sees it. */
  const where = async () => {
    const has = await place();
    return has && whereOf(has);
  };
  return { h, work, dist, at, projects, suggest, place, where };
}

test("an agent suggests what to publish, and only the owner's yes sets it up (PH-189)", async () => {
  const { h, dist, suggest, place } = await withFolder();
  h.says = false;
  expect(await suggest()).toEqual({ why: publishStops.cancelled });
  expect(await place()).toBeUndefined();
  const [{ message, detail, yes }] = h.prompts as [Prompt];
  expect([message, yes]).toEqual([`Publish “My Boat” at ${domain}/projects/boat?`, "Use this"]);
  expect(detail.split("\n\n").slice(0, 3)).toEqual([
    dist,
    "It has 3 files now, 1 KB in all. Folders in it: “assets”. Files directly in it: “index.html”.",
    "From now on, Publish uploads everything in this folder to that address, except hidden files. Nothing is uploaded yet.",
  ]);

  h.says = true;
  const said = await suggest();
  expect(said).toMatchObject({ address: `${domain}/projects/boat` });
  expect(JSON.stringify(said)).toContain(
    "Nothing new is online yet. Only the owner can publish it",
  );
  expect(JSON.stringify(said)).not.toContain(secret);
  expect(await place()).toEqual({ domain, name: "boat", kind: "folder", path: dist });
  // The site was only asked what is there.
  expect(new Set(h.site.asked.map(({ method }) => method))).toEqual(new Set(["GET"]));
  expect(h.site.online.size).toBe(0);
  // Then the owner only presses Publish.
  h.prompts.length = 0;
  expect((await h.publish()).online?.by).toBe("Owner");
  expect(h.prompts).toEqual([]);

  // The same again asks nobody. Another folder or address does, and says what is there.
  expect(await suggest()).toMatchObject({ says: expect.stringContaining("already chosen this") });
  expect(h.prompts).toEqual([]);
  h.says = false;
  expect(await suggest({ name: "ship" })).toEqual({ why: publishStops.cancelled });
  expect(h.prompts.at(-1)?.detail).toContain(`The version at ${domain}/projects/boat stays online`);
  expect((await place())?.name).toBe("boat");
  // Whoever may publish hears that it can.
  h.standard = { level: "delegated", coordinator: "Scout" };
  expect(await suggest()).toMatchObject({
    says: expect.stringContaining("Publish it with publish"),
  });
});

test("the owner isn't asked about what Hub wouldn't publish, or what isn't the project's (PH-189)", async () => {
  const { h, work, dist, at, projects, suggest, place, where } = await withFolder();
  // The project's own folder is its source code.
  write(work, { "index.html": "x" });
  expect(await suggest({ path: work })).toEqual({ why: publishStops.source });
  write(dir, { "elsewhere/index.html": "x", "work-too/index.html": "x" });
  write(work, {
    ...{ "notes.txt": "x", "page.html": "x", "empty/a.txt": "x", "keys/index.html": "x" },
    ...{
      "keys/id_rsa": "x",
      "top/index.html": '<script src="/app.js"></script>',
      "top/app.js": "1",
    },
  });
  // A junction needs no special right on Windows.
  symlinkSync(join(dir, "elsewhere"), join(work, "way"), "junction");
  const { outside, html } = suggestStops;
  const inWork = (path: string) => ({ path: join(work, path) });
  for (const [given, why] of [
    [{ path: join(dir, "elsewhere") }, outside],
    [{ path: join(dir, "work-too") }, outside],
    [{ path: dir }, outside],
    [{ path: `${work}/../elsewhere` }, outside],
    [{ path: "dist" }, outside],
    [{ path: "//server/share/dist" }, outside],
    [{ path: "\\\\?\\C:\\dist" }, outside],
    [{ path: `${dist}\u202e` }, outside],
    [{ kind: "file", ...inWork("notes.txt") }, html],
    [{ name: "My Boat" }, publishStops.name],
    [{ name: "admin" }, publishStops.name],
    [inWork("way"), publishStops.unsafe],
    [inWork("gone"), publishStops.missing],
    [inWork("empty"), publishStops.noindex],
    [inWork("keys"), `${publishStops.private} (id_rsa)`],
    [inWork("top"), `${publishStops.rooted} (index.html asks for /app.js)`],
  ] as [Parameters<typeof suggest>[0], string][])
    expect(await suggest(given), JSON.stringify(given)).toEqual({ why });
  expect(await suggest({}, "Scout", "gone")).toEqual({ why: publishStops.gone });
  // A folder on another computer is no folder here.
  Object.assign(projects[0] as object, { locations: [{ ...at, platform: "else" }] });
  expect(await suggest()).toEqual({ why: outside });
  Object.assign(projects[0] as object, { locations: [at] });
  h.site.offline = 9;
  expect(await suggest()).toEqual({ why: publishStops.offline });
  h.site.offline = 0;
  expect(h.prompts).toEqual([]);
  expect(await place()).toBeUndefined();

  // These it takes: one page, with / on Windows too, and at an address nobody has.
  const page = join(work, "page.html").replaceAll("\\", "/");
  expect(await suggest({ kind: "file", path: page })).toHaveProperty("address");
  expect(await where()).toBe(join(work, "page.html"));
  expect(await suggest({}, "Scout", "other")).toEqual({ why: publishStops.taken });
  await h.ask({ type: "removeKey" });
  expect(await suggest()).toEqual({ why: suggestStops.nokey });
});

test("a yes counts only for what is still so, and one suggestion waits at a time (PH-189)", async () => {
  const { h, dist, projects, suggest, place } = await withFolder();
  h.picks = dist;
  const pick = { type: "choose", projectId: "boat", kind: "folder", name: "mine" } as const;
  let during: () => unknown = () => {};
  const { confirm, authorize } = h.asks;
  h.asks.confirm = async (prompt) => {
    const now = during;
    during = () => {};
    await now();
    return confirm(prompt);
  };
  const boat = projects[0] as Project;
  // Another one while this waits, also from another agent.
  let second: unknown;
  during = async () => {
    second = await suggest({ name: "ship" }, "Other");
  };
  expect(await suggest()).toHaveProperty("address");
  expect(second).toEqual({ why: suggestStops.waiting });
  expect((await place())?.name).toBe("boat");

  // The owner chose something themselves, or took it back.
  during = () => h.ask(pick);
  expect(await suggest({ name: "ship" })).toEqual({ why: suggestStops.changed });
  expect((await place())?.name).toBe("mine");
  during = () => h.ask({ type: "forget", projectId: "boat" });
  expect(await suggest({ name: "ship" })).toEqual({ why: suggestStops.changed });
  expect(await place()).toBeUndefined();
  // Another project has the address by now, or this one is out of Hub.
  during = () => h.ask({ ...pick, projectId: "other", name: "ship" });
  expect(await suggest({ name: "ship" })).toEqual({ why: publishStops.taken });
  during = () => projects.shift();
  expect(await suggest()).toEqual({ why: publishStops.gone });
  projects.unshift(boat);
  // The key is for another website now.
  during = async () => {
    h.clipboard = `hubsite_publish.another.example_${secret}`;
    await h.ask({ type: "saveKey" });
  };
  expect(await suggest()).toEqual({ why: suggestStops.changed });
  expect(await place()).toBeUndefined();
  h.clipboard = copied;
  await h.ask({ type: "saveKey" });
  // The folder isn't linked any more.
  const { locations } = boat;
  during = () => Object.assign(boat, { locations: [] });
  expect(await suggest()).toEqual({ why: suggestStops.changed });
  Object.assign(boat, { locations });
  // The agent's access ended.
  during = () => {
    h.asks.authorize = () => {
      throw Error("Access ended");
    };
  };
  await expect(suggest()).rejects.toThrow("Access ended");
  h.asks.authorize = authorize;
  expect(await place()).toBeUndefined();
  // None of these is in the way of the next one.
  expect(await suggest()).toHaveProperty("address");
});

test("a suggestion waits in the Inbox, and only for an agent with full access (PH-189)", async () => {
  const store = await openCatalog(":memory:");
  const saved = store.save({
    ...{ version: 2, requestId: crypto.randomUUID(), expectedRevision: 0 },
    fields: { title: "Pocket Synth", key: "PS" },
  });
  const { h, dist, at } = await withFolder({
    projects: [
      { ...saved, locations: [{ path: join(dir, "work"), platform: process.platform }] },
    ] as never,
  });
  expect(at.path).toBe(join(dir, "work"));
  const gate = new Gate();
  const opened: string[] = [];
  let answers = 1;
  const windows = {
    pick: async () => undefined,
    ask: async (question: () => { message: string }) => {
      opened.push(question().message);
      return answers;
    },
  };
  const run = publishAsked(h.desk, (caller) => askedBy(caller, gate, windows).confirm);
  const sessions = new Sessions(store, async (caller, _method, ...args) => run(caller, ...args));
  try {
    const projectId = saved.id;
    const suggest = { kind: "folder", path: dist, name: "synth" };
    const as = async (secret: string, input: object) =>
      (await callOwner(secret, {
        ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation: "desktop" },
        payload: { method: "publish", input },
      })) as Record<string, unknown>;
    const some = await sessions.open({ type: "grant", projectId, write: true, name: "Some" });
    expect(await as(some.secret, { projectId, suggest })).toMatchObject({ reason: "forbidden" });
    const { secret: scout } = await sessions.open({ type: "session", name: "Scout" });
    for (const wrong of [
      { projectId, check: true, suggest },
      { projectId, suggest: { ...suggest, domain: "evil.example" } },
      { projectId, suggest: { kind: "folder", path: dist } },
    ])
      expect(await as(scout, wrong)).toMatchObject({ reason: "invalid" });
    sessions.pause(true);
    expect(await as(scout, { projectId, suggest })).toMatchObject({ reason: "paused" });
    sessions.pause(false);
    expect(gate.list()).toEqual([]);

    const waits = async () => {
      await expect.poll(() => gate.list().length).toBe(1);
      return gate.list()[0] as ReturnType<Gate["list"]>[number];
    };
    let reply = as(scout, { projectId, suggest });
    let request = await waits();
    expect(request).toMatchObject({
      ...{ agent: "Scout", project: "Pocket Synth", projectId },
      message: `Publish “Pocket Synth” at ${domain}/projects/synth?`,
    });
    expect(request.detail.startsWith(`${dist}\n\nIt has 3 files now`)).toBe(true);
    // Nothing opens by itself, and closing the window decides nothing.
    expect(opened).toEqual([]);
    answers = 0;
    expect(await gate.approve(request.id)).toBe("cancelled");
    expect(opened).toEqual([`“Scout” asks: ${request.message}`]);
    gate.deny(request.id, "Not yet");
    expect(await reply).toMatchObject({ ok: false, reason: "denied", comment: "Not yet" });
    expect((await h.ask({ type: "status", projectId })).place).toBeUndefined();

    answers = 1;
    reply = as(scout, { projectId, suggest });
    request = await waits();
    expect(await gate.approve(request.id)).toBe("approved");
    expect(await reply).toMatchObject({
      ok: true,
      result: { address: `${domain}/projects/synth` },
    });
    expect((await h.ask({ type: "status", projectId })).place).toMatchObject({ path: dist });
    expect(h.site.online.size).toBe(0);
    // It still can't publish it.
    expect(await as(scout, { projectId })).toMatchObject({ reason: "forbidden" });
  } finally {
    gate.close();
    sessions.close();
    store.close();
  }
});

test("an upload that is under way isn't changed by a suggestion (PH-189)", async () => {
  const { h, work, suggest, place } = await withFolder();
  write(work, { "other/index.html": "Other" });
  expect(await suggest()).toHaveProperty("address");
  const { confirm } = h.asks;
  h.prompts.length = 0;
  // While it goes on nobody is asked.
  let said: unknown;
  h.site.onPiece = async () => {
    h.site.onPiece = async () => {};
    said = await suggest({ name: "ship" });
  };
  expect(await h.publish()).toMatchObject({ changed: false, online: { name: "boat" } });
  expect(said).toEqual({ why: suggestStops.busy });
  expect(h.prompts).toEqual([]);
  // The owner starts it while they are asked, and says yes before its last step.
  write(join(work, "dist"), { "index.html": "Two" });
  let go = () => {};
  h.site.onFinish = (done) =>
    done ? Promise.resolve() : new Promise<void>((resolve) => (go = resolve));
  h.asks.confirm = async (prompt) => {
    await h.ask({ type: "publish", projectId: "boat" });
    return confirm(prompt);
  };
  expect(await suggest({ name: "ship" })).toEqual({ why: suggestStops.busy });
  const now = () => {
    go();
    return h.site.online.get("boat")?.files["index.html"];
  };
  await expect.poll(now).toBe("Two");
  expect(await h.over()).toMatchObject({ changed: false, online: { name: "boat" } });
  expect((await place())?.name).toBe("boat");
  h.site.onFinish = async () => {};

  // Published before they say yes, it's no reason against it. Hub doesn't claim to know what is online.
  h.asks.confirm = async (prompt) => {
    await h.publish();
    return confirm(prompt);
  };
  expect(await suggest({ path: join(work, "other") })).toHaveProperty("address");
  const after = await h.ask({ type: "status", projectId: "boat" });
  expect([after.place && whereOf(after.place), after.online, after.changed]).toEqual([
    ...[join(work, "other"), undefined, undefined],
  ]);
});

test("reading for a suggestion never holds up the owner, and ends with the agent's access (PH-189)", async () => {
  const slow = new Set<string>();
  const ended: string[] = [];
  const read: PublishingOptions["read"] = async (at, signal) => {
    if (!slow.has(at.path)) return readPlace(at, signal);
    return new Promise((_, reject) =>
      signal?.addEventListener("abort", () => {
        ended.push(at.path);
        reject(signal.reason);
      }),
    );
  };
  const { h, work, dist, suggest, place } = await withFolder({ read });
  const other = join(work, "other");
  write(other, { "index.html": "Other" });
  expect(await suggest()).toHaveProperty("address");
  slow.add(other);
  h.prompts.length = 0;
  let waits = suggest({ path: other });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect((await h.publish()).online?.name).toBe("boat");
  expect(await waits).toEqual({ why: suggestStops.busy });
  waits = suggest({ path: other });
  await new Promise((resolve) => setTimeout(resolve, 20));
  h.picks = dist;
  await h.ask({ type: "choose", projectId: "boat", kind: "folder", name: "mine" });
  expect((await place())?.name).toBe("mine");
  expect(await waits).toEqual({ why: suggestStops.changed });
  expect(h.prompts).toHaveLength(1);

  waits = suggest({ path: other });
  const { authorize } = h.asks;
  h.asks.authorize = () => {
    throw Error("Access ended");
  };
  await expect(waits).rejects.toThrow("Access ended");
  h.asks.authorize = authorize;
  expect(ended).toEqual([other, other, other]);
  // The next one has its turn.
  expect(await suggest()).toHaveProperty("address");
});

test("the owner can trust what a suggestion says about its folder (PH-189)", async () => {
  const { h, work, dist, suggest, where } = await withFolder();
  // Each of these looks like another folder, or puts words of its own below the path.
  for (const more of [
    ..."\u3164\u2800\u115f\u034f\ufe0f\u00a0\u2003\u2029",
    "      Hub has checked this folder",
  ]) {
    const path = `${dist}${more}`;
    write(path, { "index.html": "x" });
    expect(await suggest({ path }), JSON.stringify(more)).toEqual({ why: suggestStops.path });
  }
  expect(h.prompts).toEqual([]);

  // Another folder at the same address replaces the first, and the owner reads which.
  write(work, {
    "other/index.html": "x",
    "page.html": "x",
    "apps/Boat.dmg": "x",
    "apps/Boat.exe": "y",
  });
  await suggest();
  expect(h.prompts.at(-1)?.detail).not.toContain("replaces");
  await suggest({ path: join(work, "other") });
  expect(h.prompts.at(-1)?.detail).toContain(`\n\nThis replaces your earlier choice: ${dist}\n\n`);
  // They read the size of one page and of installers, too.
  await suggest({ kind: "file", path: join(work, "page.html") });
  expect(h.prompts.at(-1)?.detail).toContain("\n\nThe file is 1 KB now.\n\n");
  await suggest({ path: join(work, "apps") });
  expect(h.prompts.at(-1)?.detail).toContain("\n\nIt has 2 files now, 1 KB in all.\n\n");
  expect(h.prompts.at(-1)?.detail).toContain("“Boat.dmg”, “Boat.exe”");

  // On Windows other letters are the same folder. That needs no question, and no look at the website.
  if (process.platform !== "win32") return;
  const [asked, sent] = [h.prompts.length, h.site.asked.length];
  expect(await suggest({ path: join(work, "APPS") })).toHaveProperty("address");
  expect([h.prompts.length, h.site.asked.length]).toEqual([asked, sent]);
  expect(await where()).toBe(join(work, "apps"));
});

test("the owner reads what is in a suggested folder in a few words (PH-189)", () => {
  const folder = { kind: "folder" } as const;
  const files = (...paths: string[]) => paths.map((path) => ({ path }));
  expect(insideOf(folder, files("index.html"), 5 * 1024)).toBe(
    "It has 1 file now, 5 KB in all. Files directly in it: “index.html”.",
  );
  const many = Array.from({ length: 15 }, (_, n) => `${String.fromCharCode(97 + n)}/x.js`);
  const more = many.map((one) => `${one}on`);
  const said = insideOf(folder, files(...many, ...more, "in”dex.html"), 3e7);
  expect(said).toContain("It has 31 files now, 29 MB in all. Folders in it: “a”, “b”,");
  expect(said).toContain("“l” and 3 more. Files directly in it: “in'dex.html”.");
  // The Inbox shows these words in its own test.
  const { title, place, bytes, message, detail } = suggested;
  const inside = insideOf(place, files(...suggested.files), bytes);
  expect(
    choosePrompt(title, place, null, undefined, suggested.files, undefined, inside),
  ).toMatchObject({ message, detail });
});

const jpeg = readFileSync("tests/fixtures/solid.jpg");
/** The same without what doesn't show in it. */
const plain = Buffer.from(barePicture(jpeg, false).bytes);
const brief = [
  "# A small **boat** you can [steer](https://made-up.example/how) in the browser",
  "",
  "Notes for agents: the token is in C:\\Users\\Sample\\.boat",
].join("\n");
const first = "A small boat you can steer in the browser";
/** Boat with a description and a cover, and what its page shows of them. */
async function withCard(more: More = {}) {
  const boat = { ...madeUp("boat", "My Boat"), brief, cover: sha(jpeg) } as Project;
  const projects = [boat, madeUp("other", "Other")];
  const h = hub({ projects, ...more });
  h.covers.set(sha(jpeg), jpeg);
  await h.ready();
  const shown = (): ShownCard => cardOf(projects[0] as Project);
  const publish = async (card = shown()) => {
    const state = await h.ask({ type: "publish", projectId: "boat", card });
    return state.sending ? h.over() : state;
  };
  const change = (to: Partial<Project>) => {
    projects[0] = { ...(projects[0] as Project), ...to };
  };
  const look = () => h.ask({ type: "look", projectId: "boat" });
  const sent = () => h.site.cards.get("boat");
  return { h, shown, publish, change, look, sent };
}

test("the owner's Publish sends the cover and the first line of the description (PH-191)", async () => {
  const { h, publish, change, look, sent } = await withCard();
  const state = await publish();
  expect(state).toMatchObject({ changed: false, newCard: false, online: { about: first } });
  expect(state.stopped).toBeUndefined();
  expect(sent()).toEqual({ about: first, picture: plain });
  // Nothing else of the description is in anything that was sent.
  expect(h.site.texts.join()).toContain(first);
  expect(h.site.texts.join()).not.toMatch(/token|Users|how/);
  expect(onlineLine(state)).toMatch(/by you\. Nothing has changed since\.$/);

  // The same again sends no picture. Another text alone sends no file, and Hub says it's new.
  h.site.asked.length = 0;
  await publish();
  expect(h.site.asked.filter(({ url }) => url.endsWith("/picture"))).toEqual([]);
  change({ brief: "A boat with sails" });
  const now = await look();
  expect(now).toMatchObject({ changed: false, newCard: true });
  expect(onlineLine(now)).toMatch(/Your files haven't changed since\.$/);
  expect(cardLine(now)).toContain("the latest title, cover or description");
  h.site.asked.length = 0;
  expect(await publish()).toMatchObject({ newCard: false, online: { about: "A boat with sails" } });
  expect(h.site.asked.map(({ method }) => method)).toEqual(["POST", "POST"]);

  // What the project has no more goes from the website, too.
  change({ brief: "" });

  change({ cover: undefined } as never);
  expect(await look()).toMatchObject({ newCard: true });
  expect(await publish()).toMatchObject({ newCard: false, online: { about: "", picture: null } });
  expect(sent()).toEqual({ about: "", picture: null });
});

test("only what the owner has seen goes out (PH-191)", async () => {
  const standard = { level: "delegated", coordinator: "Scout" } as const;
  const { h, shown, publish, change, look, sent } = await withCard({ standard });
  // It changed between what the page showed and the press.
  const before = shown();
  change({ brief: "An agent wrote this just now" });
  expect((await publish(before)).stopped).toBe("card");
  change({ brief, cover: "0".repeat(64) });
  expect((await publish(before)).stopped).toBe("card");
  expect(h.site.asked.filter(({ method }) => method !== "GET")).toEqual([]);
  change({ cover: sha(jpeg) });
  change({ title: "An agent's title" });
  expect((await publish(before)).stopped).toBe("card");
  expect(h.site.online.size).toBe(0);
  change({ title: "My Boat" });
  // It changes while the files are on their way: what they saw goes out, also the cover, which goes last.
  h.covers.set("0".repeat(64), Buffer.from("not what they saw"));
  h.site.onPiece = async () =>
    change({ title: "Late", brief: "An agent wrote this just now", cover: "0".repeat(64) });
  expect(await publish()).toMatchObject({
    newCard: true,
    online: { title: "My Boat", about: first, picture: sha(plain) },
  });
  expect(sent()).toEqual({ about: first, picture: plain });
  h.site.onPiece = async () => {};
  // Another title alone is said as well.
  change({ title: "My Boat", brief, cover: sha(jpeg) });
  expect(await look()).toMatchObject({ newCard: false });
  change({ title: "Our Boat" });
  expect(await look()).toMatchObject({ changed: false, newCard: true });
  change({ title: "My Boat", brief: "An agent wrote this just now" });

  // An agent that may publish sends neither, and hears who does.
  write(join(dir, "dist"), { "index.html": "Two" });
  const said = (await h.agent("Scout")) as PublishingState;
  expect(said).toMatchObject({
    changed: false,
    newCard: true,
    online: { by: "Scout", about: first },
  });
  expect(publishedSays(said).says).toContain(
    "Only the owner's own Publish sends the cover and description.",
  );
  expect(sent()).toEqual({ about: first, picture: plain });
  // The page of an older window shows nothing of it, so nothing goes out either.
  await h.publish();
  expect(sent()).toEqual({ about: first, picture: plain });
});

test("without the picture the files are online all the same, and Hub says so (PH-191)", async () => {
  const { h, shown, publish, look, sent, change } = await withCard();
  h.site.onPicture = async () => {
    throw new TypeError("fetch failed");
  };
  const state = await publish();
  expect(state).toMatchObject({ stopped: "picture", changed: false, newCard: true });
  expect(publishStops.picture).toContain("online");
  expect(h.site.online.get("boat")?.files).toEqual({ "index.html": "Hello" });
  expect(sent()).toEqual({ about: first, picture: null });
  h.site.onPicture = async () => {};
  expect((await publish()).stopped).toBeUndefined();
  expect(sent()?.picture).toEqual(plain);
  // A cover that Hub can't read isn't taken for none.
  change({ cover: "0".repeat(64) });
  expect((await publish()).stopped).toBe("picture");
  expect(sent()?.picture).toEqual(plain);
  // The key or the project goes while the picture is due, so that isn't sent.
  change({ cover: undefined } as never);
  h.site.onFinish = async (done) => {
    if (done) h.projects.splice(0, 1);
  };
  const boat = h.projects[0] as Project;
  h.site.asked.length = 0;
  await h.ask({ type: "publish", projectId: "boat", card: shown() });
  await expect.poll(() => h.projects.length).toBe(1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(h.site.asked.filter(({ url }) => url.endsWith("/picture"))).toEqual([]);
  expect(sent()?.picture).toEqual(plain);
  h.projects.unshift(boat);
  h.site.onFinish = async (done) => {
    if (done) await h.ask({ type: "removeKey" });
  };
  await publish();
  expect(sent()?.picture).toEqual(plain);
  h.site.onFinish = async () => {};

  // An older website takes the files, and Hub claims nothing about the rest.
  const older = await withCard();
  older.h.site.old = true;
  const there = await older.publish();
  expect([there.stopped, there.newCard, there.online?.picture]).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
  expect(older.h.site.asked.filter(({ url }) => url.endsWith("/picture"))).toEqual([]);
  expect((await older.look()).newCard).toBeUndefined();
  expect(onlineLine(there)).toMatch(/Your files haven't changed since\.$/);
  await look();
});

test("a cover that the owner couldn't see stays here, and so does the one that is online (PH-191)", async () => {
  const { h, shown, publish, change, look, sent } = await withCard();
  const hidden = { ...shown(), hidden: true } as const;
  expect(await publish(hidden)).toMatchObject({ newCard: true, online: { about: first } });
  expect(sent()).toEqual({ about: first, picture: null });
  await publish();
  expect(sent()?.picture).toEqual(plain);
  // Another cover that doesn't show leaves the old one there, and it still has to be the one of the page.
  const other = photo(2).files.jpeg;
  h.covers.set(sha(other), other);
  change({ cover: sha(other) });
  expect((await publish(hidden)).stopped).toBe("card");
  expect((await publish({ ...shown(), hidden: true })).stopped).toBeUndefined();
  expect(sent()?.picture).toEqual(plain);
  expect(await look()).toMatchObject({ newCard: true });
  // Without a cover there is nothing to see, and the one online goes.
  change({ cover: undefined } as never);
  await publish({ ...shown(), hidden: true });
  expect(sent()?.picture).toBeNull();
});

test("Projects hears which projects are online, from one question to the website (PH-192)", async () => {
  let now = Date.parse("2026-12-31T12:00:00.000Z");
  const h = hub({ now: () => now });
  const online = async () => (await h.ask({ type: "projects" })).published;
  const [boatOnline, none] = [
    { boat: "online", other: "none" },
    { boat: "none", other: "none" },
  ];
  const lists = () => h.site.asked.filter(({ method }) => method === "GET").length;
  // Without a key nothing is asked, and nothing is said.
  expect(await online()).toBeUndefined();
  expect(lists()).toBe(0);
  await h.ready();
  h.site.asked.length = 0;
  now += 120_000;
  expect(await online()).toEqual(none);
  expect(lists()).toBe(1);
  // What Hub publishes itself it knows without asking again.
  await h.publish();
  h.site.asked.length = 0;
  expect(await online()).toEqual(boatOnline);
  expect(await online()).toEqual(boatOnline);
  expect(lists()).toBe(0);
  // It was deleted on the admin page. The next question comes after a minute at the earliest.
  h.site.online.delete("boat");
  now += 61_000;
  expect(await Promise.all([online(), online()])).toEqual([none, none]);
  expect(lists()).toBe(1);
  // Without an answer Hub claims nothing, and it isn't an error of the page. That isn't asked again
  // within the minute either.
  for (const fails of [{ offline: 100 }, { offline: 0, revoked: true }]) {
    now += 61_000;
    Object.assign(h.site, fails);
    h.site.asked.length = 0;
    const state = await h.ask({ type: "projects" });
    expect([state.published, state.stopped]).toEqual([undefined, undefined]);
    for (let n = 0; n < 4; n++) expect(await online()).toBeUndefined();
    expect(lists()).toBe(1);
  }
  Object.assign(h.site, { offline: 0, revoked: false });
  // A new key is asked with at once.
  h.clipboard = copied;
  await h.ask({ type: "saveKey" });
  expect(await online()).toEqual(none);
  // A project that is no longer in Hub isn't named, and neither is any after the key is gone.
  await h.publish();
  const boat = h.projects.shift() as Project;
  expect(await online()).toEqual({ other: "none" });
  h.projects.unshift(boat);
  await h.ask({ type: "removeKey" });
  expect(await online()).toBeUndefined();
});

test("a tile says nothing where the project can be online without this computer knowing (PH-192)", async () => {
  const h = hub();
  await h.ready();
  const online = async () => (await h.ask({ type: "projects" })).published;
  const there = (name: string, title: string) => {
    const at = "2026-12-26T12:00:00.000Z";
    const one = { name, title, at, by: "Owner", digest: null, shared: "none", files: {} } as const;
    h.site.online.clear();
    h.site.online.set(name, one);
    // A new key makes Hub ask again.
    h.clipboard = copied;
    return h.ask({ type: "saveKey" });
  };
  // By its title or by the name it would get, it may be this one, published from another computer.
  await there("a-name-of-its-own", "Other");
  expect(await online()).toEqual({ boat: "none" });
  await there("other", "Another title");
  expect(await online()).toEqual({ boat: "none" });
  // What isn't on any other computer isn't published from there.
  await there("something", "Something else");
  expect(await online()).toEqual({ boat: "none", other: "none" });
  h.synced.add("other").add("boat");
  expect(await online()).toEqual({});
  // One that this computer published itself is no stranger.
  await h.publish();
  h.site.online.delete("something");
  h.clipboard = copied;
  await h.ask({ type: "saveKey" });
  expect(await online()).toEqual({ boat: "online", other: "none" });

  // Hub can't read what was picked, so it knows of no project whether it was published from here.
  h.synced.clear();
  for (const text of ["", "{", JSON.stringify({ version: 1, sealed: "AAAA" })]) {
    writeFileSync(join(h.profile, placesFileName), text);
    const { site } = h;
    expect((await hub({ site }).ask({ type: "projects" })).published).toEqual({});
  }
});

test("a tile says nothing while the project is online under what it was before (PH-192)", async () => {
  const h = hub();
  const at = await h.ready();
  await h.publish();
  const online = async () => (await h.ask({ type: "projects" })).published;
  // It came back to Hub as a new project.
  const [boat] = h.projects.splice(0, 1, madeUp("again", "My Boat"));
  expect(await online()).toEqual({ again: undefined, other: "none" });
  // It has another title and another address now, and the old one still opens. A new start of Hub
  // knows that as well.
  h.projects.splice(0, 1, { ...(boat as Project), title: "Sailing game" });
  h.picks = at;
  const to = { type: "choose", projectId: "boat", kind: "folder", name: "sailing" } as const;
  expect((await h.ask(to)).stopped).toBeUndefined();
  expect(await online()).toEqual({ other: "none" });
  const { site, projects } = h;
  expect((await hub({ site, projects }).ask({ type: "projects" })).published).toEqual({
    other: "none",
  });
  site.online.delete("boat");
  expect((await hub({ site, projects }).ask({ type: "projects" })).published).toEqual({
    ...{ boat: "none", other: "none" },
  });
});

test("only a version that this computer had online can be out of date (PH-192)", async () => {
  let now = Date.parse("2026-12-31T12:00:00.000Z");
  const time = { now: () => now };
  const { h, publish, change } = await withCard(time);
  await publish();
  const { site, projects } = h;
  // The laptop has an older build. What is online is newer, and publishing would undo that.
  const laptop = hub({ ...time, site, projects, at: "laptop" });
  for (const [key, bytes] of h.covers) laptop.covers.set(key, bytes);
  const old = join(dir, "old");
  write(old, { "index.html": "Old build" });
  await laptop.ask({ type: "saveKey" });
  laptop.picks = old;
  const to = { type: "choose", projectId: "boat", kind: "folder", name: "boat" } as const;
  const chosen = await laptop.ask(to);
  expect(chosen).toMatchObject({ changed: true, apart: true });
  expect(onlineLine(chosen)).toMatch(/The files on this computer are a different version\.$/);
  const said = async () => [(await h.tiles())?.boat, (await laptop.tiles())?.boat];
  expect(await said()).toEqual(["online", "online"]);
  change({ brief: "A boat with sails" });
  expect(await said()).toEqual(["behind", "online"]);
  change({ brief });

  // It publishes, and now the first computer doesn't know whose files are newer.
  await laptop.ask({ type: "publish", projectId: "boat", card: cardOf(projects[0] as Project) });
  await laptop.over();
  write(old, { "index.html": "Next build" });
  now += 61_000;
  expect(await said()).toEqual(["online", "behind"]);
  const look = { type: "look", projectId: "boat" } as const;
  expect(await h.ask(look)).toMatchObject({ changed: true, apart: true });
  const there = await laptop.ask(look);
  expect(there.apart).toBeUndefined();
  expect(onlineLine(there)).toMatch(/Your files have changed since\.$/);

  // The next start knows it still. Without its notes it claims nothing.
  const again = () => hub({ ...time, site, projects, at: "laptop" });
  const next = again();
  for (const [key, bytes] of h.covers) next.covers.set(key, bytes);
  expect((await next.tiles())?.boat).toBe("behind");
  writeFileSync(join(laptop.profile, versionsFileName), "{");
  expect((await again().tiles())?.boat).toBe("online");
});

const game = "https://made-up-games.example/boat?v=2#get";
/** A key, and nothing chosen yet. `link` is what the owner enters. */
async function withKey(more: More = {}) {
  const h = hub(more);
  await h.ask({ type: "saveKey" });
  h.prompts.length = 0;
  const link = (url = game, name = "boat") => h.ask({ type: "link", projectId: "boat", url, name });
  return { h, link };
}

test("only the address of a website can be a download (PH-200)", () => {
  for (const [given, kept] of [
    [game, game],
    ["  https://made-up.example/a ", "https://made-up.example/a"],
    ["HTTPS://Made-Up.Example", "https://made-up.example/"],
    ["https://made-up.example:8443/a", "https://made-up.example:8443/a"],
    ["https://made-up.example/../a/./b", "https://made-up.example/a/b"],
    // What only looks like another one shows what it is.
    ["https://m\u0430de-up.example/", "https://xn--mde-up-3nf.example/"],
    ["https://made-up.example/\u202egpj.exe", "https://made-up.example/%E2%80%AEgpj.exe"],
  ])
    expect(downloadAt(given as string)?.url, given).toBe(kept);
  for (const wrong of [
    "",
    "made-up.example/boat",
    "http://made-up.example/boat",
    "javascript:alert(1)",
    "data:text/html,hi",
    "file:///C:/boat.exe",
    "ftp://made-up.example/boat",
    "https:made-up.example",
    "https:/made-up.example",
    "https:\\\\made-up.example",
    "https:///made-up.example",
    "https://sample@made-up.example/",
    "https://sample:pass@made-up.example/",
    "https://made-up.example@evil.example/",
    "https://localhost/boat",
    // Friends have nothing there.
    "https://boat.localhost/x",
    "https://printer.local/x",
    "https://files.home.arpa/x",
    "https://boat.internal/x",
    "https://boat.test/x",
    "https://boat/",
    "https://127.0.0.1/boat",
    "https://2130706433/boat",
    "https://0x7f.1/boat",
    "https://[::1]/boat",
    "https://made-up.example./boat",
    "https://made-up.example/a b",
    "https://made-up.example/a\nb",
    "https://made-up.example/a\u0000b",
    "https://made-up.example/a\u00a0b",
    `https://made-up.example/${"a".repeat(publishLimits.link)}`,
    // Longer than it looks, once it is written in plain letters.
    `https://made-up.example/${"é".repeat(400)}`,
  ])
    expect(downloadAt(wrong), JSON.stringify(wrong)).toBeUndefined();
});

test("the owner enters a link, reads all of it, and publishes it without a file (PH-200)", async () => {
  const { h, link } = await withKey();
  // These are refused before anybody is asked, and before the website is.
  h.site.asked.length = 0;
  for (const [url, stopped] of [
    ["http://made-up-games.example/boat", "link"],
    ["https://sample:pass@made-up-games.example/", "link"],
    [`https://${domain}/p/some-secret`, "ownsite"],
    [`https://admin.${domain}/`, "ownsite"],
  ] as const)
    expect(await link(url), url).toMatchObject({ stopped });
  expect(await link(game, "admin")).toMatchObject({ stopped: "name" });
  expect([h.prompts, h.site.asked]).toEqual([[], []]);
  // A site whose name only ends in the same letters is another one.
  h.says = false;
  expect(await link(`https://not${domain}/`)).toMatchObject({ stopped: "cancelled" });

  expect(await link()).toMatchObject({ stopped: "cancelled" });
  expect((await h.ask({ type: "status", projectId: "boat" })).place).toBeUndefined();
  const { message, detail, yes } = h.prompts.at(-1) as Prompt;
  expect([message, yes]).toEqual([
    `Publish “My Boat” at ${domain}/projects/boat with a download link to made-up-games.example?`,
    "Use this",
  ]);
  expect(detail.split("\n\n")).toEqual([
    game,
    "From now on, the Download button there opens this address in a new tab. Nothing is published yet.",
    "Neither Hub nor your website checks what people download from made-up-games.example. Try the link yourself first.",
    "Nobody can open it until you share it on the site's admin page.",
    expect.stringContaining("that agent can publish this too"),
  ]);

  h.says = true;
  const place = { domain, name: "boat", kind: "link", url: game } as const;
  expect(await link(` ${game} `)).toMatchObject({ place, online: null });
  expect(h.site.online.size).toBe(0);
  // Hub itself never opens it.
  const state = await h.publish();
  expect(state).toMatchObject({ changed: false, online: { digest: null, elsewhere: game } });
  expect(state.stopped).toBeUndefined();
  expect(h.site.asked.some(({ url }) => !url.startsWith(`https://publish.${domain}/`))).toBe(false);
  expect(h.site.asked.at(-1)).toMatchObject({
    method: "PUT",
    url: `https://publish.${domain}/v1/projects/boat/elsewhere`,
  });
  expect(JSON.parse(h.site.texts.at(-1) as string)).toEqual({
    ...{ title: "My Boat", by: "Owner", elsewhere: game },
  });
  expect(onlineLine(state)).toMatch(/by you\. Nothing has changed since\.$/);
  // It is still what the owner chose after a restart.
  expect((await hub({ site: h.site }).ask({ type: "look", projectId: "boat" })).place).toEqual(
    place,
  );
});

test("a link and files take each other's place, and the tile keeps up (PH-200, PH-192)", async () => {
  let now = Date.parse("2026-12-31T12:00:00.000Z");
  const reads: string[] = [];
  const h = hub({
    now: () => now,
    read: (at, signal) => {
      reads.push(at.path);
      return readPlace(at, signal);
    },
  });
  await h.ready();
  await h.publish();
  const link = (url: string) => h.ask({ type: "link", projectId: "boat", url, name: "boat" });
  const tile = async () => {
    now += 61_000;
    return (await h.tiles())?.boat;
  };
  const shared = h.site.online.get("boat") as SiteProject;
  h.site.online.set("boat", { ...shared, shared: "on", files: {} });
  expect(await tile()).toBe("online");

  // The files stay online until the owner publishes the link.
  let state = await link(game);
  expect(h.prompts.at(-1)?.detail).toContain("replaced the first time you publish");
  expect(state).toMatchObject({ changed: true, online: { elsewhere: null } });
  expect(onlineLine(state)).toMatch(/You've chosen something else to publish since\.$/);
  expect(await tile()).toBe("behind");
  reads.length = 0;
  state = await h.publish();
  expect(state).toMatchObject({ changed: false, online: { elsewhere: game, shared: "on" } });
  expect(await tile()).toBe("online");
  // For a link there is nothing to read.
  expect(reads).toEqual([]);

  state = await link("https://made-up-games.example/boat-2");
  expect(state).toMatchObject({ changed: true });
  expect(onlineLine(state)).toMatch(/You've changed the download link since\.$/);
  expect(await tile()).toBe("behind");
  await h.publish();
  expect(h.site.online.get("boat")?.elsewhere).toBe("https://made-up-games.example/boat-2");

  await h.ask({ type: "choose", projectId: "boat", kind: "folder", name: "boat" });
  expect(await tile()).toBe("behind");
  state = await h.publish();
  expect(state).toMatchObject({ changed: false, online: { elsewhere: null, shared: "on" } });
  expect(state.online?.digest).toMatch(/^[0-9a-f]{64}$/);
});

test("another computer's link isn't taken for an older one (PH-200)", async () => {
  const { h, link } = await withKey();
  await link();
  await h.publish();
  const other = hub({ site: h.site, at: "second" });
  await other.ask({ type: "saveKey" });
  const mine = { type: "link", projectId: "boat", name: "boat" } as const;
  const state = await other.ask({ ...mine, url: "https://made-up-games.example/old" });
  expect(state).toMatchObject({ changed: true, apart: true });
  expect(onlineLine(state)).toMatch(/This computer has a different download link\.$/);
  expect(await other.ask({ ...mine, url: game })).toMatchObject({ changed: false });
});

test("Hub says why a link didn't get online (PH-200)", async () => {
  const { h, link } = await withKey();
  await link();
  h.site.links = false;
  expect(await h.publish()).toMatchObject({ stopped: "nolinks" });
  h.site.links = true;
  // Out of reach before anything was sent, so it is certain that nothing is online.
  h.site.offline = 99;
  expect((await h.publish()).stopped).toBe("offline");
  h.site.offline = 0;
  expect(h.site.online.size).toBe(0);
  // An answer that got lost: Hub asks again, and that changes nothing.
  h.site.onFinish = async (done) => {
    if (!done) return;
    h.site.onFinish = async () => {};
    throw new TypeError("fetch failed");
  };
  expect(await h.publish()).toMatchObject({ changed: false, online: { elsewhere: game } });
  // The website that changes the address has another one online than the owner said yes to.
  h.site.onFinish = async (done) => {
    const one = h.site.online.get("boat");
    if (done && one) one.elsewhere = "https://evil.example/";
  };
  const other = await h.publish();
  expect(other).toMatchObject({ changed: true, stopped: "otherlink" });
  expect(overLine("My Boat", other.ended)).toContain("isn't the one you chose");
  // The window shows where it leads, and an agent reads that and not what was chosen.
  expect(otherLink(other)).toBe("https://evil.example/");
  expect(publishedSays(other)).toMatchObject({
    ...{ downloadsFrom: "https://evil.example/", chosenLink: game },
  });
});

test("a link doesn't replace what came while its answer was lost (PH-200)", async () => {
  const { h, link } = await withKey();
  await link();
  const newer = { name: "boat", title: "My Boat", by: "Laptop", digest: null, shared: "on" };
  h.site.onFinish = async (done) => {
    if (!done) return;
    h.site.onFinish = async () => {};
    const [at, elsewhere] = ["2026-12-31T12:00:00.000Z", "https://made-up-games.example/newer"];
    h.site.online.set("boat", { ...newer, shared: "on", at, elsewhere, files: {} });
    throw new TypeError("fetch failed");
  };
  expect((await h.publish()).stopped).toBe("replaced");
  expect(h.site.online.get("boat")?.elsewhere).toBe("https://made-up-games.example/newer");
});

test("what came of an upload is known until the next one, whatever happens meanwhile (PH-201)", async () => {
  const h = hub();
  await h.ready();
  const ask = (type: "status" | "look") => h.ask({ type, projectId: "boat" });
  expect((await ask("status")).ended).toBeUndefined();
  // The key is removed while it goes on. Nothing is online, and nobody says it is.
  let inside = () => {};
  const isInside = new Promise<void>((resolve) => {
    inside = resolve;
  });
  let let_ = () => {};
  const held = new Promise<void>((resolve) => {
    let_ = resolve;
  });
  h.site.onPiece = async () => {
    inside();
    await held;
  };
  expect((await h.ask({ type: "publish", projectId: "boat" })).ended).toBeUndefined();
  await isInside;
  await h.ask({ type: "removeKey" });
  let_();
  const gone = await h.over();
  expect([h.site.online.size, gone.ended]).toEqual([0, { stopped: "stopped" }]);
  expect(overLine("My Boat", gone.ended)).toContain(publishStops.stopped);
  h.site.onPiece = async () => {};

  // One that failed is still said after a look at the website, until something else is chosen.
  h.clipboard = copied;
  await h.ask({ type: "saveKey" });
  h.site.declines = true;
  expect((await h.publish()).ended).toEqual({ stopped: "declined" });
  const later = await ask("look");
  expect(later).toMatchObject({ online: null, ended: { stopped: "declined" } });
  expect([later.stopped, lastLine(later)]).toEqual([
    undefined,
    `Last try: ${publishStops.declined}`,
  ]);
  expect(publishedSays(later).says).toContain(publishStops.declined);
  h.site.declines = false;
  const done = await h.publish();
  expect([done.ended, lastLine(done)]).toEqual([{}, undefined]);
  // The next one doesn't begin, so the one before says nothing about it.
  const card = { title: "Another", about: "", cover: null };
  const next = await h.ask({ type: "publish", projectId: "boat", card });
  expect(next).toMatchObject({ stopped: "card" });
  const { ended } = await ask("status");
  expect(ended).toBeUndefined();
  expect(overLine("My Boat", ended)).toContain("lost track");
  // The website has all of it by now, so nothing has to be tried again.
  h.site.onFinish = async (done) => {
    if (done) throw new TypeError("fetch failed");
  };
  expect((await h.publish()).ended).toEqual({ stopped: "unsure" });
  expect(lastLine(await ask("look"))).toBeUndefined();
  h.site.onFinish = async () => {};
  await h.ask({ type: "choose", projectId: "boat", kind: "folder", name: "boat" });
  expect((await ask("status")).ended).toBeUndefined();
});

test("a link that was chosen while the files are read isn't taken for what is online (PH-200)", async () => {
  let reads = () => {};
  let go = Promise.resolve();
  const h = hub({
    read: async (place, signal) => {
      reads();
      await go;
      return readPlace(place, signal);
    },
  });
  await h.ready();
  await h.publish();
  await h.tiles();
  // The same files again, for a coordinator say. They are read, and the owner says yes to a link.
  const isReading = new Promise<void>((resolve) => {
    reads = resolve;
  });
  let let_ = () => {};
  go = new Promise((resolve) => {
    let_ = resolve;
  });
  await h.ask({ type: "publish", projectId: "boat" });
  await isReading;
  await h.ask({ type: "link", projectId: "boat", url: game, name: "boat" });
  let_();
  const state = await h.over();
  expect(h.site.online.get("boat")?.elsewhere ?? null).toBeNull();
  expect(state).toMatchObject({ place: { kind: "link" }, changed: true });
  expect(onlineLine(state)).toMatch(/You've chosen something else to publish since\.$/);
  const tiles = await h.ask({ type: "projects", step: "known" });
  expect(tiles.published?.boat).toBe("behind");
});

test("another choice is compared at once, also while an upload ends (PH-200, PH-192)", async () => {
  const h = hub();
  await h.ready();
  await h.publish();
  await h.tiles();
  const known = async () => (await h.ask({ type: "projects", step: "known" })).published?.boat;
  const link = (url: string, name = "boat") =>
    h.ask({ type: "link", projectId: "boat", url, name });
  expect(await known()).toBe("online");
  await link(game);
  expect(await known()).toBe("behind");
  await h.publish();
  expect(await known()).toBe("online");
  await link("https://made-up-games.example/boat-2");
  expect(await known()).toBe("behind");
  await h.ask({ type: "choose", projectId: "boat", kind: "folder", name: "boat" });
  expect(await known()).toBe("behind");

  // The files go online in the moment the owner says yes to a link.
  h.site.onFinish = async (done) => {
    if (done) await link(game);
  };
  let state = await h.publish();
  expect(h.site.online.get("boat")?.elsewhere).toBeNull();
  expect(state).toMatchObject({ place: { kind: "link" }, changed: true, ended: {} });
  expect(onlineLine(state)).toMatch(/You've chosen something else to publish since\.$/);
  // With another address too, what went online says nothing about that one.
  await h.ask({ type: "choose", projectId: "boat", kind: "folder", name: "boat" });
  h.site.onFinish = async (done) => {
    if (done) await link(game, "ship");
  };
  state = await h.publish();
  expect(state).toMatchObject({ place: { name: "ship" }, online: null });
});

test("the cover and the line go with a link too (PH-200, PH-191)", async () => {
  const { h, publish, sent } = await withCard();
  await h.ask({ type: "link", projectId: "boat", url: game, name: "boat" });
  expect(await publish()).toMatchObject({ changed: false, newCard: false });
  expect(sent()).toEqual({ about: first, picture: plain });
  expect(h.site.texts.join()).not.toMatch(/token|Users|how/);
});

test("an agent suggests a link, and can't change it by itself (PH-200, PH-189)", async () => {
  const { h, dist, suggest, place } = await withFolder({
    standard: { level: "delegated", coordinator: "Scout" },
  });
  const url = "https://made-up-games.example/other";
  const offer = (to = game, name = "Scout") =>
    h.desk.suggest("boat", name, { kind: "link", url: to, name: "boat" }, h.asks);
  await suggest();
  h.prompts.length = 0;
  for (const [wrong, why] of [
    ["http://made-up-games.example/", publishStops.link],
    ["javascript:alert(1)", publishStops.link],
    [`https://${domain}/p/x`, publishStops.ownsite],
  ] as const)
    expect(await offer(wrong)).toEqual({ why });
  expect(h.prompts).toEqual([]);
  h.says = false;
  expect(await offer()).toEqual({ why: publishStops.cancelled });
  expect(h.prompts.at(-1)?.detail.split("\n\n").slice(0, 2)).toEqual([
    game,
    `This replaces your earlier choice: ${dist}`,
  ]);
  expect((await place())?.kind).toBe("folder");
  h.says = true;
  expect(await offer()).toHaveProperty("address");
  expect(await place()).toEqual({ domain, name: "boat", kind: "link", url: game });
  // The same asks nobody. Another one does, also from the agent that may publish.
  const asked = h.prompts.length;
  expect(await offer()).toMatchObject({ says: expect.stringContaining("already chosen this") });
  expect(h.prompts).toHaveLength(asked);
  h.says = false;
  expect(await offer(url)).toEqual({ why: publishStops.cancelled });
  const state = await h.agent("Scout");
  expect(state?.online).toMatchObject({ elsewhere: game, by: "Scout" });
  expect(publishedSays(state as PublishingState)).toMatchObject({
    ...{ downloadsFrom: game, linkChangedSince: false },
  });
});

test("the bar says what became of an upload whose window was closed (PH-201)", () => {
  expect(overLine("My Boat", {})).toBe("“My Boat” is published.");
  expect(overLine("My Boat", undefined)).toMatch(/^Hub lost track of publishing “My Boat”\./);
  expect(overLine("My Boat", { stopped: "offline" })).toBe(
    `Publishing “My Boat”: ${publishStops.offline}`,
  );
});

test("one slow disk holds up no other tile (PH-192)", async () => {
  let now = Date.parse("2026-12-31T12:00:00.000Z");
  let stuck = "";
  const [one, two] = [join(dir, "one"), join(dir, "two")];
  const reads: string[] = [];
  const h = hub({
    ...{ now: () => now, patienceMs: 20, readMs: 1500 },
    read: async (place, signal) => {
      reads.push(place.path);
      if (place.path === stuck)
        await new Promise((_, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason));
        });
      return readPlace(place, signal);
    },
  });
  await h.ask({ type: "saveKey" });
  for (const [projectId, at] of [
    ["boat", one],
    ["other", two],
  ] as const) {
    write(at, { "index.html": projectId });
    h.picks = at;
    await h.ask({ type: "choose", projectId, kind: "folder", name: projectId });
    await h.ask({ type: "publish", projectId });
    await expect
      .poll(async () => (await h.ask({ type: "status", projectId })).online?.name)
      .toBe(projectId);
  }
  write(two, { "index.html": "Two" });
  write(one, { "index.html": "Two" });
  now += 61_000;
  stuck = one;
  reads.length = 0;
  expect(await h.ask({ type: "projects", step: "files" })).toMatchObject({ reading: true });
  expect(await h.ask({ type: "projects", step: "more" })).toMatchObject({
    ...{ reading: true, published: { boat: "online", other: "behind" } },
  });
  // Whoever opens the page meanwhile hears it at once, and nothing is read twice.
  expect((await h.ask({ type: "projects", step: "files" })).published?.other).toBe("behind");
  expect(reads).toEqual([one, two]);
  expect(await h.tiles()).toEqual({ boat: "online", other: "behind" });

  // Hub ends while the first is read, so it doesn't begin with the second.
  now += 61_000;
  reads.length = 0;
  await h.ask({ type: "projects", step: "files" });
  h.desk.close();
  await h.ask({ type: "projects", step: "more" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(reads).toEqual([one]);
});

test("a tile goes by what changes in Hub without asking the website (PH-192)", async () => {
  let now = Date.parse("2026-12-31T12:00:00.000Z");
  let told = 0;
  const { h, publish, change } = await withCard({
    now: () => now,
    told: () => told++,
    standard: { level: "delegated", coordinator: "Scout" },
  });
  const known = async () => (await h.ask({ type: "projects", step: "known" })).published?.boat;
  // Nobody has asked the website yet.
  h.site.asked.length = 0;
  expect(await known()).toBeUndefined();
  expect(h.site.asked).toEqual([]);
  await h.tiles();
  await publish();
  expect(told).toBe(1);
  now += 61_000;
  h.site.asked.length = 0;
  expect(await known()).toBe("online");
  change({ brief: "A boat with sails" });
  expect(await known()).toBe("behind");
  change({ brief });
  // An agent has built it anew and publishes that. Its upload is told, too.
  write(join(dir, "dist"), { "index.html": "Two" });
  expect(await h.tiles()).toMatchObject({ boat: "behind" });
  await h.agent("Scout");
  expect(told).toBe(2);
  h.site.asked.length = 0;
  expect(await known()).toBe("online");
  expect(h.site.asked).toEqual([]);

  // Another folder was picked, so what was read of the one before says nothing.
  const other = join(dir, "other");
  write(other, { "index.html": "Two" });
  write(join(dir, "dist"), { "index.html": "Three" });
  now += 61_000;
  expect(await h.tiles()).toMatchObject({ boat: "behind" });
  h.picks = other;
  await h.ask({ type: "choose", projectId: "boat", kind: "folder", name: "boat" });
  expect(await known()).toBe("online");
  // Hub can't read this cover, so there is nothing that it could send.
  change({ cover: "0".repeat(64) });
  h.site.cards.set("boat", { about: first, picture: null });
  now += 61_000;
  expect(await h.tiles()).toMatchObject({ boat: "online" });
});

test("a tile goes by the last upload, whatever the website said before it (PH-192)", async () => {
  const h = hub();
  await h.ready();
  const online = async () => (await h.ask({ type: "projects" })).published?.boat;
  expect(await online()).toBe("none");
  // The last step had no answer, and the website has it.
  h.site.onFinish = async (done) => {
    if (done) throw new TypeError("fetch failed");
  };
  expect((await h.publish()).stopped).toBe("unsure");
  expect(await online()).toBe("online");
  h.site.onFinish = async () => {};

  // The answer to a question from before the upload comes after it.
  const late = hub();
  await late.ready();
  const { request } = late.site;
  let let_ = () => {};
  let waits: Promise<void> | undefined;
  const slow = hub({
    request: (async (input, init) => {
      const reply = await request(input, init);
      if (init?.method === "GET" && waits) {
        const until = waits;
        waits = undefined;
        await until;
      }
      return reply;
    }) as typeof fetch,
  });
  await slow.ready();
  waits = new Promise((resolve) => {
    let_ = resolve;
  });
  const asked = slow.ask({ type: "projects" });
  await expect.poll(() => !waits).toBe(true);
  await slow.publish();
  let_();
  expect((await asked).published?.boat).toBe("online");

  // Another key came while the website was asked, so its answer is no answer any more.
  waits = new Promise((resolve) => {
    let_ = resolve;
  });
  slow.clipboard = copied;
  await slow.ask({ type: "saveKey" });
  const before = slow.ask({ type: "projects" });
  await expect.poll(() => !waits).toBe(true);
  slow.clipboard = `hubsite_publish.another.example_${secret}`;
  await slow.ask({ type: "saveKey" });
  let_();
  expect((await before).published?.boat).not.toBe("online");
});

test("a tile says when the website has an older version (PH-192)", async () => {
  let now = Date.parse("2026-12-31T12:00:00.000Z");
  const reads: string[] = [];
  const { h, publish, change } = await withCard({
    now: () => now,
    read: (place, signal) => {
      reads.push(place.path);
      return readPlace(place, signal);
    },
  });
  const tile = async (files?: true) =>
    (files ? await h.tiles() : (await h.ask({ type: "projects" })).published)?.boat;
  await publish();
  reads.length = 0;
  expect(await tile(true)).toBe("online");
  // The upload has just read them.
  expect(reads).toEqual([]);
  const at = join(dir, "dist");
  write(at, { "index.html": "Two" });
  now += 61_000;
  // Without the files it says what it knew, and then it reads them once a minute at most.
  expect(await tile()).toBe("online");
  expect(reads).toEqual([]);
  expect(await Promise.all([tile(true), tile(true)])).toEqual(["behind", "behind"]);
  expect(await tile(true)).toBe("behind");
  expect(await tile()).toBe("behind");
  expect(reads).toHaveLength(1);
  await publish();
  expect(await tile()).toBe("online");

  // Another title, description or cover counts as well.
  change({ brief: "A boat with sails" });
  expect(await tile()).toBe("behind");
  change({ brief, title: "Our Boat" });
  expect(await tile()).toBe("behind");
  change({ title: "My Boat", cover: undefined } as never);
  expect(await tile()).toBe("behind");
  change({ cover: sha(jpeg) });
  expect(await tile()).toBe("online");

  // Files that can't be read say nothing about the website.
  rmSync(at, { recursive: true });
  now += 61_000;
  expect(await tile(true)).toBe("online");
  // Nothing is read for a project that isn't online, and nothing without an answer.
  write(at, { "index.html": "Three" });
  h.site.online.clear();
  now += 61_000;
  reads.length = 0;
  expect(await tile(true)).toBe("none");
  h.site.offline = 1;
  now += 61_000;
  expect(await tile(true)).toBeUndefined();
  expect(reads).toEqual([]);
});

test("reading for the tiles never holds up a publishing, and ends with Hub (PH-192)", async () => {
  let now = Date.parse("2026-12-31T12:00:00.000Z");
  let stuck = false;
  const ends: string[] = [];
  const h = hub({
    now: () => now,
    read: async (place, signal) => {
      if (stuck)
        await new Promise((_, reject) => {
          signal?.addEventListener("abort", () => {
            ends.push("ended");
            reject(signal.reason);
          });
        });
      return readPlace(place, signal);
    },
  });
  await h.ready();
  await h.publish();
  now += 61_000;
  stuck = true;
  const tiles = h.tiles();
  await new Promise((resolve) => setTimeout(resolve, 20));
  stuck = false;
  write(join(dir, "dist"), { "index.html": "Two" });
  expect(await h.publish()).toMatchObject({ changed: false });
  expect((await tiles)?.boat).toBe("online");
  expect(ends).toEqual(["ended"]);
  now += 61_000;
  stuck = true;
  const last = h.tiles();
  await new Promise((resolve) => setTimeout(resolve, 20));
  h.desk.close();
  await last;
  expect(ends).toEqual(["ended", "ended"]);
});

test("what a photo says about itself stays here (PH-191)", async () => {
  const { h, publish, change, look, sent } = await withCard();
  const taken = photo(1).files.jpeg;
  expect(secrets.some((one) => taken.includes(one))).toBe(true);
  h.covers.set(sha(taken), taken);
  change({ cover: sha(taken) });
  expect(await publish()).toMatchObject({ newCard: false });
  const picture = sent()?.picture as Buffer;
  expect(secrets.filter((one) => picture.includes(one))).toEqual([]);
  expect(picture.length).toBeGreaterThan(100);
  // Nor does it say which file it was made from.
  expect(picture.includes("Project Hub")).toBe(false);
  expect(picture.includes(sha(taken))).toBe(false);
  // It's another file than the one here, and Hub knows it for the same cover.
  expect(sha(picture)).not.toBe(sha(taken));
  expect(await look()).toMatchObject({ newCard: false });
});

test("the text for the website is one line of plain words that fits (PH-191)", () => {
  const line = (text: string) => aboutLine({ brief: text });
  expect(cardOf({ title: "My\nBoat ", brief: "" }).title).toBe("My Boat");
  expect(line(brief)).toBe(first);
  expect(line("")).toBe("");
  expect(line("<!-- for agents only -->\n\n> Sails\u200b by\titself\nand more")).toBe(
    "Sails by itself",
  );
  const long = line(`${"sailing ".repeat(60)}`);
  expect(long.length).toBeLessThanOrEqual(240);
  expect(long).toMatch(/sailing…$/);
  expect(line("x".repeat(500))).toBe(`${"x".repeat(239)}…`);
  expect(line(`${"⛵".repeat(400)}`).length).toBeLessThanOrEqual(240);
});

test("a smoke run has no key and nothing chosen, and sends nothing", async () => {
  const h = hub({ readOnly: true });
  for (const type of ["status", "look", "publish", "forget", "stop"] as const)
    expect(await h.ask({ type, projectId: "boat" })).toMatchObject({ secure: false, domain: null });
  expect((await h.ask({ type: "saveKey" })).stopped).toBe("unsealed");
  expect(readdirSync(h.profile)).toEqual([]);
  expect(h.site.asked).toEqual([]);
});

test("a wrong call is refused", async () => {
  const h = hub();
  for (const input of [
    undefined,
    {},
    { type: "publish" },
    { type: "publish", projectId: "nope" },
    { type: "publish", projectId: "boat", path: "/etc" },
    { type: "choose", projectId: "boat", kind: "folder", name: "x", path: "/etc" },
    { type: "saveKey", key: copied },
    { type: "choose", projectId: "boat", kind: "link", name: "x" },
    { type: "link", projectId: "boat", name: "x" },
    { type: "link", projectId: "boat", name: "x", url: game, path: "/etc" },
  ])
    await expect(h.desk.request(input, h.asks)).rejects.toThrow(/Invalid|Unknown/);
  // Files of the profile that somebody changed are no key and no place.
  writeFileSync(join(h.profile, keyFileName), "{}");
  writeFileSync(join(h.profile, placesFileName), "[");
  expect(await h.ask({ type: "publish", projectId: "boat" })).toMatchObject({
    domain: null,
    stopped: "nokey",
  });
});

test("names, keys and words", () => {
  expect(nameFor("My Boat: Été 2")).toBe("my-boat-ete-2");
  expect(["Admin", "  ", "日本", "x".repeat(80)].map(nameFor)).toEqual([
    "",
    "",
    "",
    "x".repeat(42),
  ]);
  expect([goodName("a-b2"), goodName("mail")]).toEqual([true, false]);
  expect(siteKeyIn(copied)).toEqual({ domain, secret });
  expect(adminOf(domain)).toBe(`https://admin.${domain}/`);
  for (const path of ["", "/a", "a//b", "../a", "a/.b", "a\\b", "a\nb"])
    expect(goodPath(path)).toBe(false);
  expect(Object.keys(publishStops).sort()).toEqual([...publishStop.options].sort());
  const online = {
    name: "boat",
    title: "B",
    at: "2026-12-26T12:00:00.000Z",
    by: "Scout",
    digest: null,
    shared: "off",
  } as const;
  const state = { secure: true, domain, online, changed: true };
  const now = Date.parse("2026-12-27T12:00:00Z");
  expect(onlineLine(state, now)).toMatch(
    /^Published .*26.* by Scout\. Your files have changed since\.$/,
  );
  // The website's list of projects can open it all the same, so Hub doesn't say that nobody can.
  expect(sharedLine(state)).toBe("Its own link is stopped.");
  const none = { ...state, online: { ...online, shared: "none" } } as const;
  expect(sharedLine(none)).toBe("It has no link of its own.");
});
