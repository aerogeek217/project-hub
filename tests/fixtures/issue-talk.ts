import { expect } from "vitest";
import { discussionDesk, waitingForOwner } from "../../packages/core/discussionDesk";
import { bench, type Reply, uuid } from "../timed";

/* A made-up project whose agents and owner write on its issues and move topics there (B150). */
export async function talk(path?: string) {
  const b = await bench(path);
  const { p, ask, store } = b;
  const say = (who: string, action: object, discussion?: string, more: object = {}) =>
    ask(p, who, "discuss", { ...(discussion ? { discussion } : {}), action }, more);
  const feed = (who: string) => ask(p, who, "feed", { mine: true }).discussions as Reply[];
  const command = (action: object, discussion: string | null = null) => {
    const one = { requestId: uuid(), projectId: p, discussion, action };
    return {
      id: one.requestId,
      ...discussionDesk(store as never)({ type: "write", command: one }),
    };
  };
  /** The owner writes in the window. */
  const mine = (action: object, discussion: string | null = null) => {
    const { id, ok } = command(action, discussion);
    expect(ok).toBe(true);
    return id;
  };
  const progress = (who: string, id: string, more: object = {}) =>
    ask(p, who, "progress", { id, note: "On" }, more);
  const project = (title: string, key: string) =>
    store.save({
      ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
      fields: { title, key },
    }).id;
  const waits = () =>
    waitingForOwner(store as never, store.discussedProjects()).map((w) => [w.line, w.item]);
  return { ...b, say, feed, mine, command, progress, project, waits };
}
export const asks = (item: string | null, body: string, more: object = {}) => ({
  ...{ type: "start", kind: "question", body },
  ...(item ? { item } : { subject: body, to: null, audience: "project" }),
  ...more,
});
export const remark = (item: string, body: string, more: object = {}) => ({
  ...{ type: "start", item, body },
  ...more,
});
export const topic = (body: string, more: object = {}) => ({
  ...{ type: "start", kind: "update", subject: body, body, to: null, audience: "project" },
  ...more,
});
export const reply = (body: string, more: object = {}) => ({
  type: "reply",
  to: null,
  body,
  ...more,
});
export const [owner, agent] = [{ kind: "Owner" }, (name: string) => ({ kind: "Agent", name })];
export const move = (item: string | null) => ({ type: "move", item });
/** All that some rows say, one after the other. */
export const words = (rows: Reply[] = []) =>
  rows.flatMap((r) => [
    ...(r.body === undefined ? [] : [r.body]),
    ...(r.also ?? []).map((one: Reply) => one.body),
  ]);
export const heard = (r: Reply) => words(r.said);
