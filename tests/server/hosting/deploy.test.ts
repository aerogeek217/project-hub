import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { settingsIn, settingsOf } from "../../../apps/hosting/config";
import { deploy, read } from "../../../apps/hosting/deploy";
import { stage } from "../../../apps/hosting/stage";
import { Refused, sameAsTag, tagged } from "../../../apps/hosting/tag";
import { runtimeDate } from "./host";
import { checkout } from "./repo";

const root = resolve(import.meta.dirname, "../../..");
const text = readFileSync(join(root, "apps/hosting/wrangler.jsonc"), "utf8");

describe("a tag", () => {
  let repo: ReturnType<typeof checkout>;
  let started: string[][];
  let said: string[];
  const run = (args: string[], person = true) =>
    deploy(args, {
      ...{ root: repo.root, build: repo.build, person },
      say: (line) => said.push(line),
      start: (_command, order) => {
        started.push(order);
        return 0;
      },
    });
  beforeEach(() => {
    repo = checkout("server-1");
    [started, said] = [[], []];
  });
  afterEach(() => repo.close());

  test("only shows what would go up, without the flag", async () => {
    expect(await run(["server-1"])).toBe(0);
    expect(started).toEqual([]);
    const all = said.join("\n");
    expect(all).toContain(repo.git("rev-parse", "HEAD"));
    expect(all).toContain("The first server");
    expect(all).toContain("Nothing was sent");
    expect(all).toContain("On main    no");
    expect(readdirSync(join(repo.root, "dist-server/deploy")).sort()).toEqual([
      ...["cloudflare.mjs", "wrangler.json"],
    ]);
  });
  test("wrangler looks at it without the flag, once it is there", async () => {
    repo.wrangler();
    await run(["server-1"]);
    expect(started.map((order) => order.at(-1))).toEqual(["--dry-run"]);
  });
  test("goes up with the flag, to the place that was named", async () => {
    repo.wrangler();
    await expect(run(["server-1", "--deploy"])).rejects.toThrow("Say where");
    expect(await run(["server-1", "--trial", "--deploy"])).toBe(0);
    const config = join(repo.root, "dist-server/deploy/wrangler.json");
    const commit = repo.git("rev-parse", "HEAD");
    expect(started).toEqual([
      [
        expect.stringContaining("wrangler.js"),
        ...["deploy", "--config", config, "--tag", "server-1", "--message", `server-1 ${commit}`],
      ],
    ]);
    const sent = () => JSON.parse(readFileSync(config, "utf8"));
    expect(sent()).toMatchObject({ name: "project-hub-trial", workers_dev: true });
    await run(["server-1", "--domain", "hub.example.com", "--deploy"]);
    // At an address of the owner's own, Cloudflare's address leads nowhere.
    expect(sent()).toMatchObject({ name: "project-hub", workers_dev: false });
    // The route wins over another Worker's one for all names of the domain.
    const place = ["--domain", "hub.example.com", "--route", "hub.example.com/*"];
    expect(started[1]?.slice(-4)).toEqual(place);
  });
  test("no other program deploys, and nobody without wrangler", async () => {
    await expect(run(["server-1", "--trial", "--deploy"])).rejects.toThrow("Wrangler isn't");
    repo.wrangler();
    await expect(run(["server-1", "--trial", "--deploy"], false)).rejects.toThrow("Only a person");
    expect(started).toEqual([]);
  });
  test("a folder that isn't the tag is refused", async () => {
    await expect(run(["server-2"])).rejects.toThrow("no tag server-2");
    repo.write("new.txt", "new\n");
    await expect(run(["server-1"])).rejects.toThrow("new.txt");
    rmSync(join(repo.root, "new.txt"));
    repo.write("package.json", "{}\n");
    await expect(run(["server-1"])).rejects.toThrow("package.json");
    repo.git("commit", "--quiet", "-am", "Another");
    await expect(run(["server-1"])).rejects.toThrow("git switch --detach server-1");
  });
  test("a branch with the name of a tag isn't one", () => {
    repo.git("branch", "server-3");
    expect(() => tagged(repo.root, "server-3")).toThrow("no tag server-3");
  });
  test("a tag with a note of its own is the commit that it's on", () => {
    repo.git("tag", "-a", "server-4", "-m", "Notes");
    expect(tagged(repo.root, "server-4").commit).toBe(repo.git("rev-parse", "HEAD"));
  });
  test("a change that git was told not to mention is found", async () => {
    repo.git("update-index", "--assume-unchanged", "apps/server/cloudflare.ts");
    repo.write("apps/server/cloudflare.ts", "export const other = 1;\n");
    expect(repo.git("status", "--porcelain")).toBe("");
    await expect(run(["server-1"])).rejects.toThrow("apps/server/cloudflare.ts");
  });
  test("so is a file that git ignores and the program has in it", async () => {
    repo.write("secret.ts", "export {};\n");
    repo.more.push("secret.ts");
    expect(repo.git("status", "--porcelain")).toBe("");
    await expect(run(["server-1"])).rejects.toThrow("secret.ts");
  });
  test.skipIf(process.platform !== "win32")("Git never comes out of that folder", () => {
    const System32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
    copyFileSync(join(System32, "whoami.exe"), join(repo.root, "git.exe"));
    repo.git("add", ".");
    repo.git("commit", "--quiet", "-m", "With a program in it");
    repo.git("tag", "server-5");
    const commit = repo.git("rev-parse", "HEAD");
    const [before, path] = [process.cwd(), process.env.PATH];
    // This one makes Windows leave the folder out by itself.
    vi.stubEnv("NoDefaultCurrentDirectoryInExePath", undefined);
    process.chdir(repo.root);
    try {
      expect(tagged(repo.root, "server-5").commit).toBe(commit);
      vi.stubEnv("PATH", `.;;${repo.root};${path}`);
      expect(tagged(repo.root, "server-5").commit).toBe(commit);
      vi.stubEnv("PATH", `.;${repo.root}`);
      expect(() => tagged(repo.root, "server-5")).toThrow("so it isn't started. Install Git");
      vi.stubEnv("PATH", ".");
      expect(() => tagged(repo.root, "server-5")).toThrow("git isn't in any folder on your PATH");
    } finally {
      process.chdir(before);
      vi.unstubAllEnvs();
    }
  });
  test("Git starts nothing that its settings name", () => {
    const ran = join(repo.root, "dist-server", "ran.txt");
    const says = (what: string, then: string) =>
      `sh -c 'echo ${what} >> "${ran.replaceAll("\\", "/")}"${then}'`;
    mkdirSync(join(repo.root, "dist-server"), { recursive: true });
    // A commit that says it is signed, since Git asks another program about those alone.
    const text = `${repo.git("cat-file", "commit", "HEAD")}\n`;
    const signature = "-----BEGIN PGP SIGNATURE-----\n \n made up\n -----END PGP SIGNATURE-----";
    writeFileSync(
      join(repo.root, "dist-server", "commit"),
      text.replace("\n\n", `\ngpgsig ${signature}\n\n`),
    );
    const file = join("dist-server", "commit");
    repo.git("update-ref", "HEAD", repo.git("hash-object", "-t", "commit", "-w", file));
    repo.git("tag", "server-6");
    repo.git("config", "log.showSignature", "true");
    const gpg = join(repo.root, "dist-server", "gpg");
    writeFileSync(gpg, `#!/bin/sh\necho gpg >> "${ran.replaceAll("\\", "/")}"\n`, { mode: 0o755 });
    repo.git("config", "gpg.program", gpg);
    repo.git("config", "hook.mine.event", "post-index-change");
    repo.git("config", "hook.mine.command", says("hook", ""));
    repo.git("config", "core.fsmonitor", says("watcher", ""));
    repo.git("config", "filter.x.clean", says("filter", "; cat"));
    repo.write(".git/info/attributes", "* filter=x\n");
    const name = join(repo.root, "apps/server/cloudflare.ts");
    const now = new Date(Date.now() + 5000);
    utimesSync(name, now, now);
    const tag = tagged(repo.root, "server-6");
    expect(tag).toMatchObject({ subject: "The first server", inMain: false });
    sameAsTag(repo.root, tag, [name]);
    expect(existsSync(ran)).toBe(false);
    repo.git("config", "includeIf.onbranch:x.path", "more");
    expect(() => tagged(repo.root, "server-6")).toThrow("has an includeIf");
  });
  describe("nothing stands in for what the tag has", () => {
    const name = "apps/server/cloudflare.ts";
    /** The tree of the tag with something else in that file. */
    const other = (hash: string) => {
      const index = { env: { ...process.env, GIT_INDEX_FILE: join(repo.root, ".git", "other") } };
      const run = (...args: string[]) =>
        spawnSync("git", ["-C", repo.root, ...args], { encoding: "utf8", ...index }).stdout.trim();
      run("read-tree", "HEAD");
      run("update-index", "--cacheinfo", `100644,${hash},${name}`);
      return run("write-tree");
    };
    const ways: Record<string, (hash: string) => void> = {
      "a file": (hash) => repo.git("replace", `HEAD:${name}`, hash),
      "a tree": (hash) => repo.git("replace", "HEAD^{tree}", other(hash)),
      "a commit": (hash) =>
        repo.git("replace", "HEAD", repo.git("commit-tree", other(hash), "-m", "Made up")),
    };
    test.each(Object.keys(ways))("%s", (way) => {
      repo.git("tag", "server-7");
      const honest = tagged(repo.root, "server-7");
      const file = join(repo.root, name);
      sameAsTag(repo.root, honest, [file]);
      writeFileSync(join(repo.root, "dist-server-other"), "// Something else\n");
      const hash = repo.git("hash-object", "-w", "dist-server-other");
      rmSync(join(repo.root, "dist-server-other"));
      ways[way]?.(hash);
      // As somebody does who gets the tag. For Git, all is as it should be.
      rmSync(file);
      repo.git("checkout", "--quiet", "--force", "--detach", "server-7");
      repo.git("reset", "--quiet", "--hard", "server-7");
      expect(readFileSync(file, "utf8")).toContain("// Something else");
      const all = () => sameAsTag(repo.root, tagged(repo.root, "server-7"), [file]);
      expect(all).toThrow(Refused);
      expect(() => sameAsTag(repo.root, honest, [file])).toThrow(
        `These files aren't the ones in server-7: ${name}`,
      );
      // A file on its own shows only by what is in it, as Git goes by its size and time.
      if (way !== "a file")
        expect(() => tagged(repo.root, "server-7")).toThrow("isn't as it is in server-7");
    });
  });
  test("other packages than the tag's are refused", async () => {
    repo.write("node_modules/.pnpm/lock.yaml", "packages: { other: 1 }\n");
    await expect(run(["server-1"])).rejects.toThrow("pnpm install --frozen-lockfile");
  });
});

test("only what it knows is taken", () => {
  const where = { trial: false, domain: "hub.example.com" };
  expect(read(["server-1", "--domain", "hub.example.com"])).toEqual({
    ...{ tag: "server-1", go: false, where },
  });
  for (const args of [
    ...[[], ["server-1", "server-2"], ["server-1", "--force"], ["server-1", "--token", "x"]],
    ...[
      ["server-1", "--trial", "--workers-dev"],
      ["server-1", "--domain"],
    ],
    ["server-1", "--domain", "https://hub.example.com"],
    ["server-1", "--domain", "project-hub.example.workers.dev"],
  ])
    expect(() => read(args)).toThrow();
  // A tag of the app builds and publishes a release, so none of the server looks like one.
  for (const tag of ["v1.0.0", "main", "server-0", "server-1;ls", "--help", "refs/tags/server-1"])
    expect(() => tagged(root, tag)).toThrow("looks like server-1");
});

describe("the settings", () => {
  test("are for the program that the tests run, and for its classes", async () => {
    const settings = settingsOf(root);
    expect(settings.compatibility_date).toBe(runtimeDate);
    const made = await stage(root, { trial: true });
    expect(Object.keys(settings.exports).sort()).toEqual([
      "HubAccess",
      "HubPictures",
      "HubProject",
    ]);
    expect(made.packages.every((name) => /^(zod|minisearch)@/.test(name))).toBe(true);
    expect(made.size).toBeLessThan(3_000_000);
    expect(readdirSync(made.dir).sort()).toEqual(["cloudflare.mjs", "wrangler.json"]);
    // Nothing of this computer is in what goes up.
    for (const name of readdirSync(made.dir))
      expect(readFileSync(join(made.dir, name), "utf8")).not.toContain(root);
  }, 30_000);
  test("have no account, address or secret, and take none", () => {
    expect(text).not.toMatch(/[0-9a-f]{32}|account_id|https?:|HUB_SETUP_CODE/);
    const with_ = (line: string) => text.replace('"main"', `${line},\n  "main"`);
    expect(() => settingsIn(with_('"send_nothing": true'))).toThrow();
    expect(() => settingsIn(with_('"account_id": "0"'))).toThrow();
    expect(() => settingsIn(with_('"vars": { "HUB_SETUP_CODE": "A" }'))).toThrow();
    expect(() => settingsIn(with_('"routes": ["hub.example.com"]'))).toThrow();
  });
});

test("nothing on GitHub deploys the server", () => {
  const dir = join(root, ".github/workflows");
  for (const name of readdirSync(dir))
    expect(readFileSync(join(dir, name), "utf8")).not.toMatch(/wrangler|cloudflare|apps\/hosting/i);
  const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  expect(JSON.stringify(scripts)).not.toMatch(/wrangler|--deploy/);
});

test("the launcher runs, and says no in words", () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [join(root, "apps/hosting/hub.mjs"), ...args], {
      encoding: "utf8",
    });
  expect(run("other").status).toBe(1);
  const no = run("deploy", "v1.0.0");
  expect([no.status, no.stderr]).toEqual([1, expect.stringContaining("looks like server-1")]);
  expect(run("drill", "limit", "--at", "https://hub.example.com").stderr).toContain("only runs on");
}, 60_000);
