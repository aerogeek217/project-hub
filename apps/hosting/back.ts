import { createHash, randomBytes } from "node:crypto";
import { type Around, mayGo, orders, read, ready, shown } from "./deploy";
import { Refused } from "./tag";

/*
 * Puts one project on the server back to an earlier point, which Cloudflare offers for 30 days (B107,
 * S09). It deploys goes-back.mjs in front of the tag's own server, asks that, and says what to run to
 * open the server again. Cloudflare itself has never run this: see docs/b107-hosting-2026-12-27.md.
 */
export const usage = `node apps/hosting/hub.mjs back <tag> (--trial | --workers-dev | --domain <address>)
    --project <ID> [--to <time or bookmark>] [--at <https address>] [--deploy]

  --to       A time such as 2026-12-28T10:00:00Z, or a bookmark that this gave before.
             Without it, it only says how far the project is, and the bookmark of now.
  --at       Where the server is. --domain says that already.
  --deploy   Do it. The server is closed for everybody until you deploy it again.`;

type Point = { revision: number; chain: string; said: number; saidChain: string };
type Said = {
  ok: boolean;
  at?: Point;
  had?: Point;
  reason?: string;
  why?: string;
  bookmark?: string;
  undo?: string;
};
export function readBack(args: readonly string[]) {
  const mine: Record<string, string> = {};
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const [, name] = /^--(project|to|at)$/.exec(args[i] ?? "") ?? [];
    if (name) mine[name] = args[++i] ?? "";
    else rest.push(args[i] ?? "");
  }
  const { tag, go, where } = read(rest);
  const { project = "", to } = mine;
  if (!where || !/^[A-Za-z0-9_-]{1,200}$/.test(project)) throw new Refused(usage);
  const isTime = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z$/.test(to ?? "");
  if (to !== undefined && !(isTime && Date.parse(to)) && !/^[0-9a-f]{8}(-[0-9a-z]+){2,}$/.test(to))
    throw new Refused("--to is a time in UTC such as 2026-12-28T10:00:00Z, or a bookmark.");
  const at = where.domain ? `https://${where.domain}` : (mine.at ?? "").replace(/\/$/, "");
  if (!/^(https:\/\/[^/?#@]+|http:\/\/127\.0\.0\.1:\d+)$/.test(at))
    throw new Refused("Say with --at where the server is, as https:// and its name.");
  return { tag, go, where, project, to, at };
}
const told = ({ revision, chain, said, saidChain }: Point) =>
  `${revision} entries (${chain}), ${said} messages (${saidChain || "none"})`;

export async function back(
  args: readonly string[],
  around: Around & { patience?: number; pause?: number },
): Promise<number> {
  const { say, patience = 120_000, pause = 2_000 } = around;
  const { tag, go, where, project, to, at } = readBack(args);
  const wrangler = go ? mayGo(around) : undefined;
  const made = await ready(around, tag, where, true);
  for (const line of shown(made, where)) say(line);
  say(to ? `Puts back  ${project} to ${to}` : `Looks at   ${project}`);
  // Only its hash goes to Cloudflare, and nothing writes it down.
  const code = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(code).digest("hex");
  const order = [...orders(made.to, made.of, where), "--var", `HUB_BACK:${hash}`];
  if (!wrangler) {
    say(`\nNothing was sent. With --deploy it would run:\nwrangler ${order.join(" ")}`);
    return 0;
  }
  const { trial, domain } = where;
  const place = trial ? "--trial" : domain ? `--domain ${domain}` : "--workers-dev";
  const opens = `The server is closed until you run this:\nnode apps/hosting/hub.mjs deploy ${tag} ${place} --deploy`;
  const ended = await around.start(process.execPath, [wrangler.run, ...order], made.to.dir);
  if (ended) {
    say("\nWrangler stopped with an error, so nothing was put back.");
    return ended;
  }
  const headers = {
    authorization: `Bearer ${code}`,
    "content-type": "application/json",
    // Cloudflare turns some programs away that don't say what they are.
    "user-agent": "Project-Hub",
  };
  /** What goes-back.mjs says, or nothing when it was something else that answered. */
  async function ask(more: { to?: string } = {}): Promise<Said | undefined> {
    const body = JSON.stringify({ project, ...more });
    const reply = await fetch(`${at}/back`, {
      ...{ method: "POST", headers, body, redirect: "error" as const },
    }).catch(() => undefined);
    const said = (await reply?.json().catch(() => undefined)) as Said | undefined;
    return reply?.status === 200 || said?.reason === "host" ? said : undefined;
  }
  /**
   * It takes a moment until every place has the new program and the project has started anew, and
   * looking twice changes nothing.
   */
  async function looks(): Promise<Said> {
    const until = Date.now() + patience;
    for (;;) {
      const said = await ask();
      if (said && said.reason !== "host") return said;
      const why = said?.why ? ` The last it said was: ${said.why}` : "";
      if (Date.now() > until)
        throw new Refused(`\nThe server didn't answer in time.${why}\n${opens}`);
      await new Promise((go) => setTimeout(go, pause));
    }
  }
  const before = await looks();
  if (!before.ok || !before.at) {
    say(`\nIt couldn't look at the project: ${before.why}\n${opens}`);
    return 1;
  }
  say(`\nIt is at   ${told(before.at)}\nBookmark   ${before.bookmark}`);
  if (to) {
    // Once and never again by itself: a second time would lose the way back to what is there now.
    const done = await ask({ to });
    if (!done)
      throw new Refused(
        `\nNobody knows whether it was put back. Look without --to first. The bookmark above is the way back.\n${opens}`,
      );
    if (!done.ok) {
      say(`\nIt wasn't put back: ${done.why}\n${opens}`);
      return 1;
    }
    say(`To undo    --to ${done.undo}`);
    // It starts anew right after the answer.
    await new Promise((go) => setTimeout(go, 2 * pause));
    const after = await looks();
    say(after.at ? `Now it is at ${told(after.at)}` : `Nobody can say where it is: ${after.why}`);
  }
  say(`\n${opens}`);
  return 0;
}
