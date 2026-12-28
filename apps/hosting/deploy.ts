import { spawnSync } from "node:child_process";
import type { Build, Stage } from "./stage";
import { stage, type Where, wranglerIn } from "./stage";
import { Refused, sameAsTag, samePackages, type Tagged, tagged } from "./tag";

/*
 * Puts the light server on Cloudflare, by hand and from a tag (B107, S09). Without `--deploy` it only
 * shows what would go there, and asks nobody. It knows no key: the owner signs in to wrangler, and
 * wrangler keeps that for itself.
 */
export type Around = {
  root: string;
  say(line: string): void;
  /** Whether a person sits in front of it, and not another program. */
  person: boolean;
  /** Starts wrangler, with the screen and the keyboard, and gives how it ended. */
  start(command: string, args: string[], dir: string): number | Promise<number>;
  build?: Build;
};
export const start: Around["start"] = (command, args, cwd) =>
  spawnSync(command, args, { cwd, stdio: "inherit" }).status ?? 1;

export const usage = `node apps/hosting/hub.mjs deploy <tag> [--trial | --workers-dev | --domain <address>] [--deploy]

  <tag>            A tag such as server-1, which this folder has to be a clean checkout of.
  --trial          A second server for made-up data, "project-hub-trial", at Cloudflare's address.
  --workers-dev    The real server, at the address that Cloudflare gives it.
  --domain <name>  The real server, at a name of your own that is on Cloudflare, and only there.
  --deploy         Do it. Without this, it only shows what would go up.`;

type Asked = { tag: string; go: boolean; where: Where | undefined };
export function read(args: readonly string[]): Asked {
  const [tags, flags]: [string[], Set<string>] = [[], new Set()];
  let domain: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--domain") {
      domain = args[++i] ?? "";
      if (!/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(domain))
        throw new Refused("An address looks like hub.example.com, without https:// before it.");
      if (/\.workers\.dev$/.test(domain))
        throw new Refused("That one is Cloudflare's own address. Use --workers-dev for it.");
    } else if (/^--(trial|workers-dev|deploy)$/.test(arg)) flags.add(arg);
    else if (arg.startsWith("-")) throw new Refused(`Nothing here is called ${arg}.\n\n${usage}`);
    else tags.push(arg);
  }
  const [tag, ...more] = tags;
  if (!tag || more.length) throw new Refused(usage);
  const places = [flags.has("--trial"), flags.has("--workers-dev"), domain !== undefined];
  if (places.filter(Boolean).length > 1)
    throw new Refused("Say one of --trial, --workers-dev and --domain.");
  const where = places.some(Boolean) ? { trial: flags.has("--trial"), domain } : undefined;
  return { tag, where, go: flags.has("--deploy") };
}
/** Builds the tag once this folder is known to be the tag, and checks each file that went in. */
export async function ready(
  { root, build }: Pick<Around, "root" | "build">,
  tag: string,
  where: Where,
  back = false,
): Promise<{ of: Tagged; to: Stage }> {
  const of = tagged(root, tag);
  samePackages(root);
  const to = await stage(root, where, { back, ...(build ? { build } : {}) });
  sameAsTag(root, of, to.files);
  return { of, to };
}
/** Nobody but a person deploys, so neither a merge nor an agent does it by itself. */
export function mayGo({ root, person }: Pick<Around, "root" | "person">) {
  if (!person)
    throw new Refused(
      "Only a person deploys, in a terminal. This is another program, so nothing was sent.",
    );
  const wrangler = wranglerIn(root);
  if (!wrangler)
    throw new Refused(
      "Wrangler isn't installed here, and nothing was sent. docs/b107-hosting-2026-12-27.md says which one and why.",
    );
  return wrangler;
}
/**
 * What wrangler is told. An address of the owner's own is asked for as a route too: another Worker
 * with a route for all names of that domain, such as a website, would otherwise get its requests.
 */
export const orders = ({ config }: Stage, { tag, commit }: Tagged, { domain }: Where) => [
  ...["deploy", "--config", config, "--tag", tag, "--message", `${tag} ${commit}`],
  ...(domain === undefined ? [] : ["--domain", domain, "--route", `${domain}/*`]),
];
const kb = (bytes: number) => `${Math.round(bytes / 1000).toLocaleString("en-US")} kB`;
export function shown({ of, to }: { of: Tagged; to: Stage }, where: Where): string[] {
  const { settings } = to;
  const address = where.domain ?? `${settings.name}.<your name there>.workers.dev`;
  return [
    `Tag        ${of.tag}, commit ${of.commit}`,
    `           ${of.date}  ${of.subject}`,
    `On main    ${of.inMain ? "yes" : "no, or this computer hasn't fetched it"}`,
    `Server     ${settings.name}, at https://${address}`,
    `Program    ${kb(to.size)}, ${kb(to.packed)} packed, from ${to.files.length} files and ${to.packages.join(", ")}`,
    `SHA-256    ${to.hash}`,
    `Stores     ${Object.keys(settings.exports).join(", ")}`,
    `Runs as    ${settings.compatibility_date}, ${settings.compatibility_flags.join(", ")}`,
    `Folder     ${to.dir}`,
  ];
}

export async function deploy(args: readonly string[], around: Around): Promise<number> {
  const { root, say } = around;
  const { tag, go, where } = read(args);
  if (go && !where)
    throw new Refused("Say where: --trial, --workers-dev or --domain <address>. Nothing was sent.");
  const wrangler = go ? mayGo(around) : wranglerIn(root);
  const to = where ?? { trial: false };
  const made = await ready(around, tag, to);
  for (const line of shown(made, to)) say(line);
  const order = orders(made.to, made.of, to);
  if (!wrangler) {
    say(`\nNothing was sent, and wrangler isn't installed here yet. It would run:`);
    say(`wrangler ${order.join(" ")}`);
    return 0;
  }
  if (!go) {
    say(`\nWrangler ${wrangler.version} looks at it, and sends nothing without --deploy.`);
    return around.start(process.execPath, [wrangler.run, ...order, "--dry-run"], made.to.dir);
  }
  say(`\nWrangler ${wrangler.version} sends it now.`);
  const ended = await around.start(process.execPath, [wrangler.run, ...order], made.to.dir);
  say(
    ended
      ? "\nWrangler stopped with an error. What ran before goes on, unless it says otherwise above."
      : `\n${tag} is there. To go back, deploy the tag from before in the same way.`,
  );
  return ended;
}
