import type { DurableObjectNamespace } from "cloudflare:workers";
import type { z } from "zod";
import { AccessStore, type newKey } from "../../../apps/server/access";
import worker, {
  HubAccess as Access,
  HubProject,
  storageOf,
} from "../../../apps/server/cloudflare";

/** The server as it is, and one more address that makes an agent's key, since none does before B105. */
export { HubProject };
export class HubAccess extends Access {
  makeKey(input: z.input<typeof newKey>) {
    return new AccessStore(storageOf(this.ctx.storage)).makeKey(input, Date.now());
  }
}
type Env = Parameters<typeof worker.fetch>[1];
export default {
  async fetch(request: Request, env: Env) {
    if (new URL(request.url).pathname !== "/test/key") return worker.fetch(request, env);
    const objects = env.ACCESS as unknown as DurableObjectNamespace<HubAccess>;
    const access = objects.get(objects.idFromName("access"));
    return Response.json(await access.makeKey((await request.json()) as z.input<typeof newKey>));
  },
};
