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
const fileNames = /^github-([a-z0-9][a-z0-9-]{0,38})\.sealed\.json$/;

/**
 * The owner's GitHub keys, one for each account, each in its own sealed file of
 * the profile (B67). Only `open` gives a key out, to the reader of pull requests
 * in this process. Nothing here puts one in an error or a result.
 */
export function githubKeys(o: GithubKeysOptions) {
  const now = o.now ?? Date.now;
  const pathOf = (account: string) => join(o.profile, fileName(account));

  /** The saved file of an account. One that does not read in full is no key. */
  function held(account: string): GithubKeyFile | undefined {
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
  function list() {
    if (o.readOnly) return [];
    return readdirSync(o.profile)
      .flatMap((name) => fileNames.exec(name)?.[1] ?? [])
      .filter(held)
      .sort()
      .map(state);
  }
  /**
   * Takes the key from the clipboard, clears it there and seals it. `still`
   * throws once the window has closed. Why nothing was saved, or undefined.
   */
  async function take(account: string, still: () => void): Promise<GithubStop | undefined> {
    const vault = o.readOnly ? undefined : o.vault();
    if (!vault) return "unsealed";
    const text = (await o.clipboard.read()).trim();
    still();
    if (!fine.test(text)) return other.test(text) ? "classic" : "nokey";
    await o.clipboard.clear();
    const sealed = await seal(vault, text);
    still();
    if (!sealed) return "unsealed";
    const file = { version: 1, account, sealed, savedAt: Math.round(now()) };
    try {
      writePrivate(pathOf(account), JSON.stringify(githubKeyFile.parse(file)));
    } catch {
      throw Error("The key was not saved");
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
    if (file?.sealed !== used.sealed) return;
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
    } catch {
      // Only the date is lost. The key and what it may do have not changed.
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
    remove(account: string) {
      if (o.readOnly) return;
      rmSync(pathOf(account), { force: true });
      rmSync(`${pathOf(account)}.tmp`, { force: true, recursive: true });
    },
  };
}
export type GithubKeys = ReturnType<typeof githubKeys>;
