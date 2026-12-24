import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WebContents } from "electron";
import { z } from "zod";
import { type LinksState, linkEvent, linksRequest } from "../../packages/contracts/links";
import { type LinkServer, listenForLinks } from "../../packages/platform/links";

const settings = z.strictObject({ on: z.boolean() });

/**
 * Links from a chat (B128, W24, ADR 0066): whether the owner wants them, in a file of this
 * device's profile, and the address they come to while they do. It is no client method, so no
 * agent can turn it on or off.
 */
export function linkDesk({
  profile,
  port,
  open,
  listen = listenForLinks,
}: {
  profile: string;
  /** Undefined in any copy of Hub but the everyday one. That never listens. */
  port: number | undefined;
  open: (key: string) => void;
  listen?: typeof listenForLinks;
}) {
  const file = join(profile, "links-v1.json");
  function read() {
    try {
      // On until the owner turns it off. A file that can't be read may have said that they did.
      return existsSync(file) ? settings.parse(JSON.parse(readFileSync(file, "utf8"))).on : true;
    } catch {
      return false;
    }
  }
  function write(value: z.infer<typeof settings>) {
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
      renameSync(temp, file);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
  }
  let on = port !== undefined && read();
  let server: LinkServer | undefined;
  let stopped = false;
  /** One change at a time, so that the address is free before it is taken again. */
  let turn: Promise<unknown> = Promise.resolve();
  const settle = () => {
    const next = turn.then(async () => {
      const wanted = on && !stopped;
      if (!wanted) {
        const had = server;
        server = undefined;
        await had?.close();
      } else if (!server && port !== undefined)
        // Another program may have the address. Hub goes on without links, and Settings says so.
        server = await listen({ port, open }).catch(() => undefined);
    });
    turn = next.catch(() => {});
    return next;
  };
  const state = (): LinksState => ({
    on,
    state: port === undefined ? "elsewhere" : !on ? "off" : server ? "listening" : "taken",
  });
  return {
    state,
    /** Whether a link that an agent writes now would open. */
    opens: () => !!server,
    /** Starts to listen, if the owner wants links. It never fails. */
    start: settle,
    async request(input: unknown): Promise<LinksState> {
      const parsed = linksRequest.safeParse(input);
      if (!parsed.success) throw Error("Invalid request");
      if (parsed.data.type === "open") {
        if (port === undefined) throw Error("Unavailable");
        write({ on: parsed.data.on });
        on = parsed.data.on;
      }
      // Also when the owner only looks: the other program may have gone.
      await settle();
      return state();
    },
    stop() {
      stopped = true;
      return settle();
    },
  };
}

/**
 * Hands the key to the page. One that comes while the page loads waits for it, and only the last.
 */
export function linksToPage(
  page: Pick<WebContents, "on" | "send" | "isLoading" | "isDestroyed">,
  /** Brings the window to the front, also when it is hidden or minimized. */
  front: () => void,
) {
  let loaded = false;
  let waiting: string | undefined;
  page.on("did-stop-loading", () => {
    loaded = true;
    const key = waiting;
    waiting = undefined;
    if (key) page.send(linkEvent, key);
  });
  page.on("render-process-gone", () => {
    loaded = false;
  });
  return (key: string) => {
    if (page.isDestroyed()) return;
    front();
    if (loaded && !page.isLoading()) page.send(linkEvent, key);
    else waiting = key;
  };
}
