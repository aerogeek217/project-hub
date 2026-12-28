import { createInterface } from "node:readline/promises";
import type { Around } from "../../../apps/hosting/deploy";
import { Refused } from "../../../apps/hosting/tag";
import { back, claim, limit, numbers, rebuild, strangers } from "./drills";
import { ground, type Site } from "./ground";
import { behind, counting, type Host, host, server } from "./host";

/*
 * Runs the drills of B107 for a person: `node apps/hosting/hub.mjs drill <name>`. Without `--at` all
 * of it is on this computer, in Cloudflare's own program and with made-up data. With `--at` the same
 * drill runs against a trial server, and says what to do on Cloudflare in between.
 */
export const usage = `node apps/hosting/hub.mjs drill <name> [--at <https address of the trial server>]

  claim      Another version goes in place while agents claim and report.
  rebuild    The server is lost, and a computer's copy brings it back.
  numbers    The same work each time, to compare with what Cloudflare's pages count.
  strangers  Requests without a key, and who turns them away.
  limit      The day's limits run out. Only on this computer.
  back       A project goes back to an earlier point. Only on this computer.
  all        All of them, one after the other, on this computer.`;
const names = ["claim", "rebuild", "limit", "back", "numbers", "strangers"] as const;
type Name = (typeof names)[number];

/** The server on this computer. Each deploy changes its program, as another version does. */
export function here(at: Host): Site {
  let n = 0;
  return {
    url: at.url,
    admits: (code) => at.sets({ HUB_SETUP_CODE: code }),
    loses: at.loses,
    async deploys() {
      const next = { ...(await server()) };
      next["cloudflare.mjs"] += `\n// Version ${++n}\n`;
      await at.runs(next);
    },
  };
}
const trial = "project-hub-trial";
/** A trial server on Cloudflare, where a person does what only they may. */
function there(url: string, asks: (line: string) => Promise<unknown>): Site {
  const deploy = "node apps/hosting/hub.mjs deploy <the tag> --trial --deploy";
  return {
    url,
    admits: (code) =>
      asks(
        `Put this code in the settings of ${trial}. Open a second terminal in this folder and run\n  node_modules/.bin/wrangler secret put HUB_SETUP_CODE --name ${trial}\nIt asks for a value. Paste this there:\n  ${code}\nWait until it says that it worked, and come back here.`,
      ) as Promise<void>,
    deploys: () =>
      asks(`Agents are working now. Deploy again in another window:\n  ${deploy}`) as Promise<void>,
    loses: () =>
      asks(
        `Delete the trial server and deploy an empty one. Look twice that it says ${trial}:\n  node_modules/.bin/wrangler delete --name ${trial}\n  ${deploy}\nIf your account protects all Workers, make this one public again.`,
      ) as Promise<void>,
  };
}
async function asked(line: string) {
  const reads = createInterface({ input: process.stdin, output: process.stdout });
  try {
    await reads.question(`\n${line}\nThen press Return. `);
  } finally {
    reads.close();
  }
}
/** What runs here, on a server of its own that is gone afterwards. */
async function local(name: Name) {
  const program = {
    limit: () => behind("tests/server/hosting/rows-out.mjs"),
    numbers: counting,
  };
  const at = await host(
    await (name in program ? program[name as keyof typeof program]() : server()),
  );
  try {
    if (name === "strangers") return await strangers(at.url);
    const site = await ground(here(at));
    if (name === "limit") return await limit(site, at);
    if (name === "back") return await back(site, at);
    if (name === "numbers") return await numbers(site, { counted: true });
    return await (name === "claim" ? claim(site) : rebuild(site));
  } finally {
    await at.close();
  }
}
async function remote(name: Name, url: string, asks: (line: string) => Promise<unknown>) {
  if (name === "strangers") return strangers(url);
  const site = await ground(there(url, asks));
  if (name === "claim") return claim(site, { deploys: 2, workers: 2, every: 1_500 });
  return name === "rebuild" ? rebuild(site) : numbers(site, {});
}

export async function drill(
  args: readonly string[],
  { say, person, asks = asked }: Pick<Around, "say" | "person"> & { asks?: typeof asked },
): Promise<number> {
  const [name = "", flag, address = "", ...more] = args;
  const known = (names as readonly string[]).includes(name) || (name === "all" && !flag);
  if (!known || more.length || (flag !== undefined && flag !== "--at")) throw new Refused(usage);
  const url = flag ? address.replace(/\/$/, "") : undefined;
  if (url !== undefined) {
    if (name === "limit" || name === "back")
      throw new Refused(`${name} only runs on this computer.`);
    if (!/^(https:\/\/[^/?#@]+|http:\/\/127\.0\.0\.1:\d+)$/.test(url)) throw new Refused(usage);
    if (!person) throw new Refused("A person has to be there for this one, in a terminal.");
  }
  let failed = 0;
  for (const one of name === "all" ? names : [name as Name]) {
    const from = Date.now();
    say(`\n${one}, ${url ? `at ${url}` : "on this computer, with made-up data"}`);
    try {
      const said = await (url ? remote(one, url, asks) : local(one));
      for (const [what, is] of Object.entries(said)) say(`  ${what}: ${is}`);
      say(`  Passed in ${Math.round((Date.now() - from) / 1000)} s`);
    } catch (error) {
      failed++;
      say(`  FAILED: ${error instanceof Error ? error.message : error}`);
    }
  }
  return failed ? 1 : 0;
}
