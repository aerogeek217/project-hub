import type { Location } from "../../packages/contracts/locations";
import { arriving, type Got } from "../../packages/core/arriving";
import { clockOff } from "../../packages/core/computers";
import { writtenText } from "../../packages/core/synced";
import type { Trusted } from "../../packages/core/trust";
import {
  type ComputerKey,
  chained,
  newComputerKey,
  signedIt,
  signText,
} from "../../packages/platform/signing";
import { openCatalog } from "../../packages/sqlite";
import type { Draft, Signs } from "../../packages/sqlite/synced";
import { computer, hub } from "../server/fixtures/computer";

/*
 * Computers with projects that sync, and no server (B106): a test hands what one has to another, as
 * a server would give it. All of it is made up.
 */
export { hub };
export const uuid = () => crypto.randomUUID();
/** The folder of whoever uses the made-up computer, put together so that no text here has it. */
export const home = ["C:", "Users", "Pat Example"].join("\\");
const folderOf = (title: string, fileId: string): Location => ({
  ...{ id: uuid(), kind: "folder", path: `${home}\\${title}`, platform: "win32", fileId },
  ...{ rootDevice: "77001", device: "77001" },
});
/** Links another project to that folder, so that Hub knows it as one of this computer from now on. */
export const linked = (
  store: Pick<Awaited<ReturnType<typeof openCatalog>>, "save">,
  path: string,
) =>
  store.save(
    { version: 2, requestId: uuid(), expectedRevision: 0, fields: { title: "Shed", key: "SH" } },
    ...[undefined, undefined],
    { ...folderOf("Shed", "5"), path, platform: "linux" },
  );
/** The ID of an agent's access as Hub makes it, the same one each time for that name. */
export const accessOf = (name: string) =>
  `${Buffer.from(name.padEnd(4, "x")).toString("hex").slice(0, 8)}-1111-4222-8333-444455556666`;
const everybody = { to: null, audience: "project" };

/** Every catalog that was opened here, so that a file of tests can close them before it cleans up. */
export const openStores: { close: () => void }[] = [];
export async function computerAt(path: string, me: ComputerKey = newComputerKey()) {
  const store = await openCatalog(path, "linux", undefined, undefined, undefined, () => [home]);
  openStores.push(store);
  const { sync } = store;
  const get = (id: string) => {
    const p = store.get(id);
    if (!p) throw Error("The project isn't there");
    return p;
  };
  function work(id: string, action: object, agent?: string, requestId: string = uuid()) {
    const cmd = { projectId: id, requestId, expectedRevision: get(id).revision, action };
    store.work(cmd, agent ? `${accessOf(agent)}/session-1` : "desktop-owner", agent);
    return requestId;
  }
  function says(
    projectId: string,
    discussion: string | null,
    action: object,
    agent?: string,
    requestId: string = uuid(),
  ) {
    const input = { requestId, projectId, discussion, action: { ...everybody, ...action } };
    const grant = agent ? accessOf(agent) : "";
    if (agent) store.discuss(input, `${grant}/session-1`, { kind: "Agent", name: agent, grant });
    else store.discuss(input, "desktop-owner", { kind: "Owner" });
    return requestId;
  }
  const signs =
    (id: string): Signs =>
    (of, from, to, format) => ({
      key: me.key,
      signature: signText(me, writtenText(of, id, from, to, format)),
    });
  const by = computer(me, hub);
  const all = (id: string, kind: "entry" | "message") => sync.textsOf(id, kind, 0, 1e9);
  const holds = (draft: Draft) => {
    const { id, of, from, to, format } = draft;
    sync.hold(draft, signs(id)(of, from, to, format));
  };
  return {
    ...{ store, sync, me, path, get, work, says, signs, holds },
    /** A project with a folder, work that Builder handed in for a check, and a topic. */
    project(title: string, key: string) {
      const fields = { title, key, brief: "Made up" };
      const { id } = store.save(
        { version: 2, requestId: uuid(), expectedRevision: 0, fields },
        ...[undefined, undefined, folderOf(title, `88${title.length}${key.charCodeAt(0)}`)],
      );
      const issue = { kind: "Issue", title: `The hinge of ${title}` };
      const item = work(id, { type: "create", fields: issue });
      const worker = { kind: "Agent", name: "Builder" };
      work(id, { type: "claim", id: item, note: "On it", worker }, "Builder");
      const candidate = `${home}\\${title}\\hinge.png`;
      const done = { type: "review", id: item, note: "Done", release: true, candidate };
      const check = work(id, done, "Builder");
      const start = { type: "start", kind: "update", subject: "Oil", body: "Which one?" };
      const topic = says(id, null, start, "Builder");
      says(id, topic, { type: "reply", body: "The thin one" });
      return { id, item, check, topic };
    },
    /** The project is on the server from now on, as it is here. */
    syncs(id: string, copy: string = uuid(), n = 1) {
      sync.begin(id, { address: hub, id: copy, n });
      while (sync.extend(id, signs(id)));
      const now = sync.syncedAt(id);
      if (!now) throw Error("It doesn't sync");
      const texts = [all(id, "entry"), all(id, "message")] as const;
      const { signature, to } = by.ends(id, ...texts, [], now.of);
      sync.stands(id, { mode: "on", copied: { of: now.of, to, key: me.key, signature } });
    },
    /** Does something as Hub would with a server that takes everything. */
    through<T>(run: () => T): { result: T; sent: Draft[] } {
      const sent: Draft[] = [];
      for (;;) {
        const { result, draft } = sync.attempt(run);
        if (draft) {
          sent.push(draft);
          holds(draft);
          sync.settle(draft.id);
        }
        if (!draft || draft.whole) return { result, sent };
      }
    },
    /** What a server has of a project that this computer brought it, after some of it. */
    gives(id: string, after = { revision: 0, said: 0 }): Got {
      const now = sync.syncedAt(id);
      if (!now?.copied) throw Error("It isn't on the server");
      const later = ({ to }: { to: readonly [number, number] }) =>
        to[0] > after.revision || to[1] > after.said;
      return {
        ...{ copy: now.copied, at: now.at, written: sync.ranges(id, now.of).filter(later) },
        entries: sync.textsOf(id, "entry", after.revision, now.at.revision),
        messages: sync.textsOf(id, "message", after.said, now.at.said),
      };
    },
    /** Takes that in, after the checks that everything from a server goes through. */
    takes(id: string, got: Got, trusted: readonly ComputerKey[] = [], format = 49) {
      const counts = new Map<string, Trusted>([me, ...trusted].map(({ key }) => [key, {}]));
      const latest = Date.now() + clockOff;
      const judges = { chained, signed: signedIt, trusted: counts, format, latest };
      const arrived = arriving({ ...sync.here(id), address: hub }, got, judges);
      return sync.arrive(id, { ...got, mode: "on" }, arrived);
    },
    at: (id: string) => sync.syncedAt(id)?.at ?? { revision: 0, said: 0 },
  };
}
export type Computer = Awaited<ReturnType<typeof computerAt>>;
