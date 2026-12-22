import { lstatSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type GithubKey,
  type GithubKeyFile,
  type GithubStop,
  githubKeyFile,
  pullLimits,
} from "../../packages/contracts/pulls";
import type { KeyNews } from "../../packages/platform/pulls";

/** Seals text for this user of this computer: DPAPI on Windows, the login Keychain on macOS. */
export type KeyVault = {
  encrypt(plain: string): Promise<Buffer>;
  decrypt(bytes: Buffer): Promise<string>;
};
export type GithubKeysOptions = {
  profile: string;
  /** Undefined where this computer can't seal, and then no key is saved. */
  vault(): KeyVault | undefined;
  clipboard: { read(): Promise<string>; clear(): Promise<void> };
  now?: () => number;
  /** Smoke runs find no key and save none. */
  readOnly?: boolean;
};

/** Writes a file of the profile whole beside itself, readable by the owner alone, then puts it in place. */
export function writePrivate(path: string, text: string) {
  const part = `${path}.tmp`;
  try {
    rmSync(part, { force: true });
    writeFileSync(part, text, { flag: "wx", mode: 0o600 });
    renameSync(part, path);
  } catch (error) {
    rmSync(part, { force: true, recursive: true });
    throw error;
  }
}

/** GitHub's fine-grained keys, whose rights the owner chooses one by one. */
const fine = /^github_pat_[A-Za-z0-9_]{20,244}$/;
/** GitHub's other kinds of token. All of them can write, or belong to an app. */
const other = /^(?:gh[a-z]_[A-Za-z0-9_]+|[a-f0-9]{40})$/;
const fileName = (account: string) => `github-${account}.sealed.json`;
const fileNames = /^github-([a-z0-9][a-z0-9-]{0,38})\.sealed\.json(\.tmp)?$/;
/** The same saved key. Some computers seal the same text to the same bytes, so its time counts too. */
export const sameKey = (a: GithubKeyFile, b: GithubKeyFile | undefined) =>
  a.sealed === b?.sealed && a.savedAt === b.savedAt;

/**
 * The owner's GitHub keys, one for each account, each in its own sealed file of
 * the profile (B67). Only `open` gives a key out, to the reader of pull requests
 * in this process. Nothing here puts one in an error or a result.
 */
export function githubKeys(o: GithubKeysOptions) {
  const now = o.now ?? Date.now;
  const pathOf = (account: string) => join(o.profile, fileName(account));
  /** Keys removed whose file could not be deleted yet. They are refused, and tried again on each use. */
  const removed = new Map<string, GithubKeyFile | undefined>();
  /** What GitHub said of a key when it could not be written down: above all, that it refused it. */
  const unwritten = new Map<string, GithubKeyFile>();

  /** The saved file of an account. One that does not read in full is no key. */
  function read(account: string): GithubKeyFile | undefined {
    if (o.readOnly) return undefined;
    try {
      const path = pathOf(account);
      const info = lstatSync(path);
      if (!info.isFile() || info.size > 32768) return undefined;
      const file = githubKeyFile.parse(JSON.parse(readFileSync(path, "utf8")));
      return file.account === account ? file : undefined;
    } catch {
      return undefined;
    }
  }
  /** Deletes an account's key and what a crash left beside it. Remembers it when it can't. */
  function erase(account: string, file: GithubKeyFile | undefined) {
    removed.set(account, file);
    try {
      for (const path of [`${pathOf(account)}.tmp`, pathOf(account)])
        rmSync(path, { force: true, recursive: true });
      removed.delete(account);
    } catch {
      // In use, as by an antivirus or a sync. The next use tries again.
    }
  }
  /** An account's key as Hub may use it, with what GitHub last said of it. */
  function held(account: string) {
    const file = read(account);
    if (removed.has(account)) {
      const gone = removed.get(account);
      if (!file || !gone || sameKey(file, gone)) {
        erase(account, gone);
        return undefined;
      }
      removed.delete(account);
    }
    const said = unwritten.get(account);
    return file && said && sameKey(file, said) ? said : file;
  }
  function state(account: string): GithubKey {
    const file = held(account);
    if (!file) return { account, state: "missing" };
    const { endsAt, refusedAt } = file;
    const left = endsAt === undefined ? Number.POSITIVE_INFINITY : endsAt - now();
    const said =
      refusedAt !== undefined
        ? "refused"
        : left <= 0
          ? "ended"
          : left <= pullLimits.soonMs
            ? "soon"
            : "saved";
    return { account, state: said, ...(endsAt === undefined ? {} : { endsAt }) };
  }
  /** Tries again to delete what was removed. */
  function finish() {
    for (const account of [...removed.keys()]) held(account);
  }
  function list() {
    if (o.readOnly) return [];
    finish();
    const names = readdirSync(o.profile).flatMap((name) => fileNames.exec(name)?.[1] ?? []);
    // One that can't be read is listed too, so the owner can remove it.
    return [...new Set(names)]
      .sort()
      .map(state)
      .filter(({ account }) => !removed.has(account));
  }
  /**
   * Takes the key from the clipboard, seals it, and once it is saved clears it
   * there. `still` throws once the window has closed. Why nothing was saved, or
   * that the clipboard would not clear, or undefined.
   */
  async function take(account: string, still: () => void): Promise<GithubStop | undefined> {
    const vault = o.readOnly ? undefined : o.vault();
    if (!vault) return "unsealed";
    const text = (await o.clipboard.read()).trim();
    still();
    if (!fine.test(text)) return other.test(text) ? "older" : "nokey";
    const sealed = await seal(vault, text);
    still();
    if (!sealed) return "unsaved";
    const file = { version: 1, account, sealed, savedAt: Math.round(now()) };
    try {
      writePrivate(pathOf(account), JSON.stringify(githubKeyFile.parse(file)));
    } catch {
      return "unsaved";
    }
    removed.delete(account);
    unwritten.delete(account);
    try {
      // Something else copied meanwhile is not Hub's to clear.
      if ((await o.clipboard.read()).trim() === text) await o.clipboard.clear();
    } catch {
      return "uncleared";
    }
    return undefined;
  }
  /** Sealed and opened again, or undefined: a key that does not come back, or shows, is not kept. */
  async function seal(vault: KeyVault, text: string) {
    try {
      const bytes = await vault.encrypt(text);
      if (bytes.includes(text) || (await vault.decrypt(bytes)) !== text) return undefined;
      return bytes.toString("base64");
    } catch {
      return undefined;
    }
  }
  /** Unseals a key for one read, or undefined when this computer can't. */
  async function open(file: GithubKeyFile) {
    try {
      const text = await o.vault()?.decrypt(Buffer.from(file.sealed, "base64"));
      return text && fine.test(text) ? text : undefined;
    } catch {
      return undefined;
    }
  }
  /** Keeps what GitHub said of a key, unless it has been replaced or removed since. */
  function note(used: GithubKeyFile, news: KeyNews | undefined) {
    const file = held(used.account);
    if (!file || !sameKey(file, used)) return;
    const { endsAt, refusedAt: before, ...rest } = file;
    const end = news?.endsAt ?? endsAt;
    // A read that never got an answer says nothing about a key refused before.
    const refusedAt = news?.refused ? Math.round(now()) : news?.taken ? undefined : before;
    const next = {
      ...rest,
      ...(end === undefined ? {} : { endsAt: end }),
      ...(refusedAt === undefined ? {} : { refusedAt }),
    };
    if (JSON.stringify(next) === JSON.stringify(file)) return;
    try {
      writePrivate(pathOf(used.account), JSON.stringify(next));
      unwritten.delete(used.account);
    } catch {
      // Remembered for this session, so a refused key is not tried again and again.
      unwritten.set(used.account, next);
    }
  }
  return {
    /** This computer can seal a key. */
    secure: () => !o.readOnly && !!o.vault(),
    held,
    state,
    list,
    take,
    open,
    note,
    /** Whether there is anything to remove: a key, a damaged file or what a crash left. */
    exists: (account: string) =>
      !o.readOnly &&
      !removed.has(account) &&
      [pathOf(account), `${pathOf(account)}.tmp`].some((path) =>
        lstatSync(path, { throwIfNoEntry: false }),
      ),
    /** Never throws. From here on the key is not used, even while its file can't be deleted. */
    remove(account: string) {
      if (o.readOnly) return;
      erase(account, read(account));
    },
    /** A removed key's file is still there. */
    clearing: () => removed.size > 0,
    /** Tries again to delete what was removed, and deletes what a crash left beside a key. */
    tidy() {
      if (o.readOnly) return;
      finish();
      for (const name of readdirSync(o.profile))
        if (fileNames.exec(name)?.[2])
          try {
            rmSync(join(o.profile, name), { force: true, recursive: true });
          } catch {
            // In use. It is sealed, and the next start tries again.
          }
    },
  };
}
export type GithubKeys = ReturnType<typeof githubKeys>;
