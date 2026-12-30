import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, vi } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { rememberedApps } from "../apps/desktop/remembered";
import { type Options, waiting } from "../apps/service/wait";
import type { Project } from "../packages/contracts";
import { usualKinds } from "../packages/contracts/news";
import { discussionDesk } from "../packages/core/discussionDesk";
import type { There } from "../packages/core/trail";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";

/* For the tests of an agent that waits for news (B180): made-up catalog, temporary profile, real connection. */
export const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0).reverse()) close();
  vi.useRealTimers();
});
const none = undefined;
export const uuid = () => crypto.randomUUID();
export const [minute, hour] = [60_000, 3_600_000];
export type Reply = Record<string, unknown> & { ok: boolean; reason?: string };

export async function bench() {
  const dir = mkdtempSync(join(tmpdir(), "hub-wait-"));
  closing.push(() => rmSync(dir, { recursive: true, force: true }));
  // Who is there, as the app tells it. Nobody is before Hub runs.
  let there: () => There = () => [];
  const store = await openCatalog(":memory:", none, none, none, () => there());
  closing.push(() => store.close());
  const apps = rememberedApps(join(dir, "profile"));
  const refuse = () => {
    throw Error("unexpected");
  };
  const client = { runtime: "/Hub App/hub", script: "/Hub App/client.cjs" };
  const fresh = () =>
    new Sessions(store, refuse, Date.now, none, none, none, none, none, none, none, client);
  let hub = fresh();
  there = () => hub.there();
  closing.push(() => hub.close());
  const known = new Map<string, ReturnType<typeof apps.add>>();
  /** A remembered app of that name, open in Hub as it runs now. */
  const app = async (name: string) => {
    const had = known.get(name) ?? apps.add(name);
    known.set(name, had);
    const kept = apps.kept(had);
    await hub.open({ type: "session", name }, kept);
    return kept;
  };
  const project = store.save({
    ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
    fields: { title: "Demo", key: "DE" },
  }).id;
  const revision = () => (store.get(project) as Project).revision;
  const issue = (title: string, fields: object = {}) => {
    const requestId = uuid();
    const action = { type: "create", fields: { kind: "Issue", title, ...fields } };
    store.work({ projectId: project, requestId, expectedRevision: revision(), action }, "owner");
    return requestId;
  };
  const owner = (action: object) =>
    store.work(
      { projectId: project, requestId: uuid(), expectedRevision: revision(), action },
      "owner",
    );
  /** One call of a tool, by a session of an app. */
  const call = async (name: string, session: string, operation: string, payload: object = {}) => {
    const secret = known.get(name)?.secret;
    const writes = ![
      "discuss",
      "queue",
      "feed",
      "standard",
      "discussions",
      "requests",
      "requirements",
    ].includes(operation);
    const reply = (await callOwner(secret, {
      ...{ schemaVersion: 1, requestId: uuid(), operation, session },
      payload: {
        projectId: project,
        ...(writes ? { expectedRevision: revision() } : {}),
        ...payload,
      },
    })) as Reply;
    expect(reply).toMatchObject({ ok: true });
    return reply;
  };
  const deliver = async (name: string, session: string, id: string) => {
    await call(name, session, "claim", { id });
    const said = { note: "SECRET WORDS", evidence: "x", verification: "x", remaining: "x" };
    await call(name, session, "review", { id, ...said, release: true });
  };
  const restart = {
    stop: () => hub.close(),
    /** Hub again, with the apps it remembers: all of them, or only these. */
    start: async (names: Iterable<string> = known.keys()) => {
      hub = fresh();
      for (const name of names) await app(name);
    },
  };
  const forget = (name: string) => apps.forget([known.get(name)?.id ?? ""]);
  return {
    ...{ store, project, app, issue, owner, call, deliver, restart, forget, revision },
    hub: () => hub,
  };
}
export type Bench = Awaited<ReturnType<typeof bench>>;
/**
 * The command on a clock of its own. `at` says what happens after so many milliseconds, and the
 * answer how long it waited, how often it asked and what it said.
 */
export async function wait(
  b: Bench,
  grantFile: string,
  o: Partial<Options> = {},
  at: Record<number, () => unknown> = {},
  more: { wanted?: () => boolean } = {},
) {
  const start = Date.now();
  let [now, asked] = [start, 0];
  const due = Object.entries(at)
    .map(([ms, run]) => ({ ms: Number(ms), run }))
    .sort((a, z) => a.ms - z.ms);
  const ending = await waiting(
    { project: b.project, kinds: usualKinds, minutes: 240, session: "waits", ...o },
    {
      grant: () => {
        try {
          return readFileSync(grantFile, "utf8").trim();
        } catch {
          return undefined;
        }
      },
      ask: (secret, call) => {
        asked++;
        return callOwner(secret, call, 5000);
      },
      now: () => now,
      sleep: async (ms) => {
        const until = now + ms;
        while (due[0] && start + due[0].ms <= until) {
          const next = due.shift();
          now = start + (next?.ms ?? 0);
          await next?.run();
        }
        now = Math.max(now, until);
      },
      wanted: more.wanted ?? (() => true),
    },
  );
  return { ...ending, waited: now - start, asked, lines: ending?.text.split("\n") ?? [] };
}
export const newsIn = (lines: string[]) => lines.filter((line) => line.startsWith("- "));
export const placeIn = (text = "") => {
  const looked = Number(/--looked (\S+)/.exec(text)?.[1] ?? 0);
  return {
    after: /--after (\S+)/.exec(text)?.[1] ?? "",
    message: /--message (\S+)/.exec(text)?.[1] ?? "",
    ...(looked ? { looked } : {}),
  };
};
/** Agents check each other's work here, so what one hands in waits for another. */
export const delegate = (b: Bench) => b.owner({ type: "level", level: "delegated" });
/** What the owner writes in a discussion, and the ID of that entry. */
export function say(b: Bench, action: object, discussion: string | null = null) {
  const requestId = uuid();
  const command = { requestId, projectId: b.project, discussion, action };
  const desk = discussionDesk(b.store as never) as (input: unknown) => Reply;
  expect(desk({ type: "write", command })).toMatchObject({ ok: true });
  return requestId;
}
