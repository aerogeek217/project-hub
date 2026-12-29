import { createHash } from "node:crypto";
import { HubAccess, HubPictures, HubProject as Project } from "./cloudflare.mjs";

/*
 * Puts one project back to an earlier point (B107, S09). Cloudflare offers that only from inside the
 * object that has the project, and not on its pages. So `hub.mjs back` puts this in front of the server
 * for a few minutes. Meanwhile nobody else gets in, or something could be written that is then lost.
 *
 * It knows only the hash of a code that is made for this one time (HUB_BACK).
 */
export { HubAccess, HubPictures };

export class HubProject extends Project {
  /** How far the project is, and the bookmark of this moment. */
  async where(id) {
    const said = this.stands(id);
    return { ...said, bookmark: await this.ctx.storage.getCurrentBookmark() };
  }
  /** `to` is a time or a bookmark. `undo` is the bookmark that brings back what is there now. */
  async goesBack(id, to) {
    const had = this.stands(id);
    if (!had.ok) return had;
    const { storage } = this.ctx;
    const isTime = /^\d{4}-\d\d-\d\dT/.test(to);
    const bookmark = isTime ? await storage.getBookmarkForTime(new Date(to)) : to;
    const undo = await storage.onNextSessionRestoreBookmark(bookmark);
    // It happens as the object starts anew. The answer goes first, since it has the way back in it.
    setTimeout(() => this.ctx.abort("The project goes back to an earlier point."), 200);
    return { ok: true, had: had.at, bookmark, undo };
  }
}

const json = (status, value) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", "retry-after": "300" },
  });
const closed = {
  ok: false,
  reason: "internal",
  why: "The owner is putting a project back to an earlier point. Try again in a few minutes.",
};
export default {
  async fetch(request, env) {
    const { protocol, hostname, pathname } = new URL(request.url);
    if (protocol !== "https:" && hostname !== "127.0.0.1") return json(403, { ok: false });
    if (pathname !== "/back" || request.method !== "POST") return json(503, closed);
    const [, code = ""] = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "") ?? [];
    const hash = createHash("sha256").update(code).digest("hex");
    if (!env.HUB_BACK || hash !== env.HUB_BACK) return json(401, { ok: false });
    const { project, to } = await request.json();
    const object = env.PROJECT.get(env.PROJECT.idFromName(project));
    try {
      return json(200, await (to ? object.goesBack(project, to) : object.where(project)));
    } catch (error) {
      return json(500, { ok: false, reason: "host", why: String(error?.message ?? error) });
    }
  },
};
