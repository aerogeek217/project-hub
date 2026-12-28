import server, {
  HubAccess as Access,
  HubPictures as Pictures,
  HubProject as Project,
} from "./cloudflare.mjs";

/*
 * The server as if Cloudflare's rows for the day ran out, for the drill of B107. After so many written
 * rows each statement that writes fails, also in the middle of a change. With `closed` no object starts
 * any more either, as Cloudflare's docs of 23 December 2026 have it. Its real words aren't in the docs,
 * so nothing may go by the ones here. Only this computer runs it, and the server itself is unchanged.
 */
let left = Number.POSITIVE_INFINITY;
let closed = false;
let patched = false;
const out = () => Error("Exceeded allowed rows written in Durable Objects free tier.");
function counts(ctx) {
  if (closed) throw out();
  if (patched) return;
  patched = true;
  const sql = Object.getPrototypeOf(ctx.storage.sql);
  const { exec } = sql;
  sql.exec = function (query, ...values) {
    const writes = /^\s*(?:INSERT|UPDATE|DELETE|DROP)\b/i.test(query);
    if (writes && left <= 0) throw out();
    const cursor = exec.call(this, query, ...values);
    if (writes) left -= cursor.rowsWritten;
    return cursor;
  };
}
const limited = (Of) =>
  class extends Of {
    constructor(ctx, env) {
      counts(ctx);
      super(ctx, env);
    }
  };
export const HubAccess = limited(Access);
export const HubPictures = limited(Pictures);
export const HubProject = limited(Project);
export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== "/rows") return server.fetch(request, env);
    const said = await request.json();
    left = said.left ?? Number.POSITIVE_INFINITY;
    closed = said.closed ?? false;
    return new Response();
  },
};
