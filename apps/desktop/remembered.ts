import { randomBytes, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { grantFileName } from "../../packages/core/connect";
import type { Kept } from "./agents";

/**
 * Remembered desktop apps (ADR 0038): full-access grants Hub reopens at every
 * start until the owner revokes them. Each app's grant is in its own file that
 * only the owner's account can read; its client reads it with --grant-file.
 * The list holds the same secrets, so it is kept the same way.
 */
const entry = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(50),
  secret: z.string().regex(/^[a-f0-9]{64}$/),
  file: z.string().regex(/^[a-z0-9-]{1,40}-[a-f0-9]{8}\.grant$/),
  created: z.number().int().nonnegative(),
});
export type Remembered = z.infer<typeof entry>;
const listFile = "remembered-v1.json";

function writePrivate(path: string, text: string) {
  const temp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temp, text, { mode: 0o600, flag: "wx" });
  try {
    chmodSync(temp, 0o600);
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

export function rememberedApps(profile: string, now = Date.now) {
  const dir = join(profile, "agents");
  const ready = () => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!lstatSync(dir).isDirectory()) throw Error("Not a folder");
    chmodSync(dir, 0o700);
  };
  function load(): Remembered[] {
    try {
      const raw = JSON.parse(readFileSync(join(dir, listFile), "utf8"));
      return z.array(entry).max(50).parse(raw);
    } catch {
      return [];
    }
  }
  function save(list: Remembered[]) {
    ready();
    writePrivate(join(dir, listFile), `${JSON.stringify(list, null, 2)}\n`);
  }
  const kept = (r: Remembered): Kept => ({
    id: r.id,
    secret: r.secret,
    grantFile: join(dir, r.file),
    created: r.created,
  });
  return {
    dir,
    list: load,
    kept,
    /** Make a new app's grant and its file. */
    add(name: string): Remembered {
      const list = load();
      if (list.some((r) => r.name.toLowerCase() === name.toLowerCase()))
        throw Error("Use a different agent name");
      const id = randomUUID();
      const r = {
        id,
        name,
        secret: randomBytes(32).toString("hex"),
        file: grantFileName(name, id),
        created: now(),
      };
      save([...list, r]);
      writePrivate(join(dir, r.file), `${r.secret}\n`);
      return r;
    },
    /** Write each app's grant file again, as Hub starts, in case one was removed. */
    restore() {
      const list = load();
      if (list.length) ready();
      for (const r of list) writePrivate(join(dir, r.file), `${r.secret}\n`);
      return list;
    },
    /** Forget apps for good: their grant files go, and their old grants stop working. */
    forget(ids?: string[]) {
      const list = load();
      const gone = list.filter((r) => !ids || ids.includes(r.id));
      if (!gone.length) return [];
      save(list.filter((r) => !gone.includes(r)));
      for (const r of gone) rmSync(join(dir, r.file), { force: true });
      return gone.map((r) => r.id);
    },
    has: (id: string) => existsSync(dir) && load().some((r) => r.id === id),
  };
}
