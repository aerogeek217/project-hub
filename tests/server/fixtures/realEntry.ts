import type { DurableObjectNamespace } from "cloudflare:workers";
import type { z } from "zod";
import { AccessStore, type newKey } from "../../../apps/server/access";
import {
  HubAccess as Access,
  type Env,
  HubProject,
  hostOf,
  storageOf,
} from "../../../apps/server/cloudflare";
import { serve } from "../../../apps/server/serve";

/**
 * The server as it is, but every request counts as one from a joined computer, since none can join
 * before B103, and one more address makes an agent's key, since none does before B105.
 */
export { HubProject };
export class HubAccess extends Access {
  makeKey(input: z.input<typeof newKey>) {
    return new AccessStore(storageOf(this.ctx.storage)).makeKey(input, Date.now());
  }
}
export default {
  async fetch(request: Request, env: Env) {
    if (new URL(request.url).pathname !== "/test/key")
      return serve(request, { ...hostOf(env), computer: async () => ({ id: "desk" }) });
    const objects = env.ACCESS as unknown as DurableObjectNamespace<HubAccess>;
    const access = objects.get(objects.idFromName("access"));
    return Response.json(await access.makeKey((await request.json()) as z.input<typeof newKey>));
  },
};
