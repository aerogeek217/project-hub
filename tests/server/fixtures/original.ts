import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";
import { chained } from "../../../packages/platform/signing";
import { openCatalog } from "../../../packages/sqlite/index";
import { wouldSend } from "../../../packages/sqlite/send";
import { keepsHere } from "../../fixtures/keeps";

/** A computer's catalog with one made-up project, and what that computer would send of it. */
export async function original() {
  const dir = mkdtempSync(join(tmpdir(), "hub-server-"));
  const path = join(dir, "catalog.sqlite");
  const store = await openCatalog(path);
  const fields = { title: "Garden shed", key: "GS", brief: "Rebuild it before spring." };
  const { id } = store.save({
    ...{ version: 2 as const, requestId: crypto.randomUUID(), expectedRevision: 0 },
    fields: fields as never,
  });
  const at = () => store.get(id)?.revision ?? 0;
  const work = (action: object, client = "desktop-owner", agent?: string, full = false) =>
    store.work(
      { projectId: id, requestId: crypto.randomUUID(), expectedRevision: at(), action },
      client,
      agent,
      undefined,
      undefined,
      full,
    );
  /** Files an issue as the owner, and gives its ID. */
  const issue = (title: string, more: object = {}) => {
    const { history } = work({ type: "create", fields: { kind: "Issue", title, ...more } });
    const made = history.at(-1)?.work;
    return made && "item" in made ? made.item.id : "";
  };
  return {
    ...{ id, path, store, work, issue },
    texts: () => {
      const db = new DatabaseSync(path);
      try {
        // Its accesses go as they are, so that a test finds them again.
        return wouldSend(db, id, { ...keepsHere(), alias: (access) => access })?.entries ?? [];
      } finally {
        db.close();
      }
    },
    close: () => {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
export type Original = Awaited<ReturnType<typeof original>>;
/** A computer's project that every tool has something to do in. */
export async function busy() {
  const from = await original();
  for (const title of ["Hang the door", "Fix the roof", "Paint the walls"])
    from.issue(title, { stage: "To do" });
  from.work({ type: "level", level: "delegated" });
  const length = { type: "minutes", minutes: 60 };
  const more = { objectives: ["Water"], coordinator: null, timeZone: "UTC", length };
  const { history } = from.work({ type: "session", action: { type: "start", ...more } });
  const made = history.at(-1)?.work;
  const id = made && "session" in made ? made.session.id : "";
  from.work({ type: "session", action: { type: "finish", id } });
  return from;
}
export const packed = (texts: readonly string[]) => gzipSync(`${texts.join("\n")}\n`);
export const chainOf = (texts: readonly string[]) => texts.reduce(chained, "");
