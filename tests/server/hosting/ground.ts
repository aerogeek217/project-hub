import { hashOf } from "../../../packages/platform/agentKeys";
import { type ComputerKey, codeFor, newComputerKey } from "../../../packages/platform/signing";
import { type Agent, good, type Reply, talking } from "../fixtures/cloud";
import { chainOf } from "../fixtures/original";

/*
 * What the drills of B107 share: where the server is, a made-up computer and made-up agents, and what
 * has to be true of a project after whatever happened to the server.
 */

/** A server, here or on Cloudflare, and what is done to it from outside. */
export type Site = {
  url: string;
  /** Puts the code of the first computer in the server's settings. */
  admits(code: string): Promise<void>;
  /** Puts another version in place while calls go on. */
  deploys(): Promise<void>;
  /** The server and all that it stored are gone, and an empty one is there. */
  loses(): Promise<void>;
};
/** The titles of all projects that the drills make (fixtures/original.ts, long-log.ts). */
const madeUp = new Set(["Garden shed", "Long log"]);
export const pause = (ms: number) => new Promise((go) => setTimeout(go, ms));
/** Again until it works, as a computer does while the server starts anew. */
export async function again<T>(run: () => Promise<T>, tries = 200): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await run();
    } catch (error) {
      if (n >= tries) throw error;
      await pause(Math.min(50 * n, 2_000));
    }
  }
}
export type Ground = Awaited<ReturnType<typeof ground>>;
/** A made-up computer that joined a server, on which nothing may be but what drills made. */
export async function ground(site: Site, desk: ComputerKey = newComputerKey()) {
  const at = async (id: string) =>
    good(await again(async () => sure(await talk.signed("GET", `/v1/projects/${id}`)))).at;
  const talk = talking({
    ...{ address: site.url, desk },
    ask(request) {
      // Cloudflare turns some programs away that don't say what they are.
      request.headers.set("user-agent", "Project-Hub");
      return fetch(request);
    },
    revision: async (id) => (await at(id)).revision,
  });
  /** Joins with the code in the settings, also on a server that forgot this computer. */
  async function enters() {
    await site.admits(codeFor(desk.key));
    const { waiting } = good(await again(() => talk.joins(desk, "Drill computer")));
    if (waiting) throw Error("The server doesn't have this code in its settings, or not yet.");
    const { projects } = good(await talk.signed("POST", "/v1/news", {}));
    if (projects.some(({ title }: { title: string }) => !madeUp.has(title)))
      throw Error(
        "There are projects of somebody's on this server. A drill never runs on that one.",
      );
  }
  await enters();
  /** Drills can follow each other on one server, where a name is taken only once. */
  const agent = ({ name, projects }: { name: string; projects: string[] }) =>
    talk.agent({ projects, name: `${name} ${crypto.randomUUID().slice(0, 4)}` });
  return { ...talk, site, at, enters, agent };
}
/** What the server said, when it's clear whether it did it. */
function sure(reply: Reply): Reply {
  if (reply.ok || (reply.reason && reply.reason !== "internal")) return reply;
  throw Error(`Nobody knows: ${JSON.stringify(reply)}`);
}
export type Wrote = { revision: number; note: string };
export type Counts = { unclear: number; conflicts: number; early: number };
export const none = (): Counts => ({ unclear: 0, conflicts: 0, early: 0 });
/**
 * One write of an agent that has to go through in the end. When nobody knows whether it counted, it's
 * sent again with the same `requestId`, as the server asks. When somebody else wrote first, it is a
 * new one.
 */
export async function writes(
  { at }: Pick<Ground, "at">,
  agent: Agent,
  name: "claim" | "progress" | "release",
  args: { id: string; note: string },
  counts: Counts,
): Promise<Wrote> {
  const project = agent.sent.projects[0] ?? "";
  for (;;) {
    const { revision: expectedRevision } = await at(project);
    const sent = { ...args, expectedRevision, requestId: crypto.randomUUID() };
    const said = await again(async () => {
      try {
        return sure(await agent(name, sent));
      } catch (error) {
        // A key has so many calls in a minute, and one more is turned away before anything runs.
        if (/"status":429/.test(String(error))) counts.early++;
        else counts.unclear++;
        throw error;
      }
    });
    if (said.ok) return { revision: said.revision, note: args.note };
    if (said.reason === "limited") await pause(5_000);
    else if (said.reason === "conflict") counts.conflicts++;
    else throw Error(`${name} was refused: ${JSON.stringify(said)}`);
  }
}
/** The hash of all lines, by which two copies are compared besides their chains. */
export const allOf = (lines: readonly string[]) => hashOf(lines.join("\n"));
/**
 * Reads the whole project and checks that nothing is missing, doubled or changed: what was there
 * before is as it was, each write that was accepted is where the server said, and there's no other.
 */
export async function intact(
  { reads, desk }: Pick<Ground, "reads" | "desk">,
  id: string,
  before: readonly string[],
  wrote: readonly Wrote[],
) {
  const { at, entries, messages } = await again(() => reads(id, desk));
  const wrong: string[] = [];
  const holds = (ok: boolean, what: string) => ok || wrong.push(what);
  holds(entries.length === at.revision, "The number of entries isn't what the server says");
  holds(chainOf(entries) === at.chain, "The entries don't have the server's hash");
  holds(messages.length === at.said, "The number of messages isn't what the server says");
  holds(chainOf(messages) === at.saidChain, "The messages don't have the server's hash");
  holds(
    before.every((text, i) => entries[i] === text),
    "An entry from before has changed",
  );
  holds(
    entries.length === before.length + wrote.length,
    `${wrote.length} writes were accepted, and there are ${entries.length - before.length} new entries`,
  );
  const holders = new Map<string, string>();
  const notes = new Map<string, number>();
  for (const text of entries.slice(before.length)) {
    const { work, revision } = JSON.parse(text);
    notes.set(work.note, revision);
    // Each note begins with who wrote it, and only one can have an issue at a time.
    const [who = ""] = String(work.note).split(" ");
    const had = holders.get(work.item.id);
    if (work.type === "claim") holds(!had, `${who} claimed what ${had} had`);
    else holds(had === who, `${who} wrote on what ${had ?? "nobody"} had`);
    if (work.type === "release") holders.delete(work.item.id);
    else holders.set(work.item.id, who);
  }
  for (const { revision, note } of wrote)
    holds(notes.get(note) === revision, `“${note}” isn't at ${revision}, where it was accepted`);
  if (wrong.length) throw Error(wrong.slice(0, 5).join("\n"));
  return { at, entries, messages };
}
