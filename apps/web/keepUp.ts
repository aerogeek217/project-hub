import { useCallback, useEffect, useRef, useState } from "react";
import { changedEvent } from "../../packages/contracts";

/* The display keeps up with what is saved, whoever saves it (B141, W21). */

/** Calls `run` as the owner comes back to the window, whose clocks went slowly while it was hidden. */
export function onReturn(run: () => void) {
  const seen = () => {
    if (document.visibilityState === "visible") run();
  };
  window.addEventListener("focus", run);
  document.addEventListener("visibilitychange", seen);
  return () => {
    window.removeEventListener("focus", run);
    document.removeEventListener("visibilitychange", seen);
  };
}
/** Calls `run` when Hub says that something was saved, and when the owner comes back. */
export function onNews(run: () => void) {
  // The demo is alone with its projects.
  if (!window.portfolio) return () => {};
  const off = onReturn(run);
  window.addEventListener(changedEvent, run);
  return () => {
    off();
    window.removeEventListener(changedEvent, run);
  };
}

type Read = (heard: () => void) => Promise<() => void>;
const [least, most] = [100, 1000];
/** For what a page shows beside the projects: a few reads a second, however much is written. */
export const besideMs = 250;
/** After a read that failed, before Hub tries again by itself. */
const retryMs = 2000;
/** A project that couldn't be read, and whether it shows as it was. */
export type Unread = { title: string; shows: boolean };
/** How often Hub tries to read a project again that it couldn't read. */
const unreadMs = 5000;
/** What shows is said to be old after so many seconds without an answer. */
export const silentFor = 10;
export type Kept = {
  /** Nothing could be read since Hub started, so there is nothing to show. */
  failed: boolean;
  /** Since when what shows can be old. */
  old?: number | undefined;
};

/**
 * Reads again whenever something may have changed: one read at a time, each shown when it is ready,
 * and one more if anything came meanwhile. After each it rests for as long as that took, so that
 * many writes in a row never keep Hub busy with reading.
 */
export class CatchUp {
  /** Which read counts. One that got stuck no longer does once another has begun. */
  private turn = 0;
  private reading = false;
  private rest: ReturnType<typeof setTimeout> | undefined;
  private more = false;
  private failed = false;
  /** Seconds without an answer, by a clock that stands still while the computer sleeps. */
  private silent = 0;
  /** When what shows was as it is in Hub. */
  private at: number | undefined;
  private readonly watch: ReturnType<typeof setInterval>;
  constructor(
    private readonly desk: {
      /** Reads everything, and gives back what shows it. `heard` says that a part of it came. */
      read: Read;
      tell: (kept: Kept) => void;
      /** The shortest rest after a read. */
      rest?: number;
    },
  ) {
    this.watch = setInterval(() => {
      if (!this.reading && !this.failed) this.silent = 0;
      else if (++this.silent === silentFor) this.tell();
    }, 1000);
  }
  look() {
    if (this.reading || this.rest) this.more = true;
    else void this.read();
  }
  /** At once, whatever became of the read before. */
  again() {
    clearTimeout(this.rest);
    this.rest = undefined;
    return this.read();
  }
  /** Hub answered, and nothing was saved since the last read. */
  same(at: number) {
    if (!this.reading && !this.failed && this.at !== undefined) this.at = at;
  }
  stop() {
    this.turn = -1;
    clearInterval(this.watch);
    clearTimeout(this.rest);
  }
  /** A part of a big catalog came, so Hub does answer. */
  private heard() {
    const said = this.silent >= silentFor;
    this.silent = 0;
    if (said) this.tell();
  }
  private tell() {
    const old = this.silent >= silentFor;
    const none = this.at === undefined;
    this.desk.tell({ failed: none && (this.failed || old), old: old ? this.at : undefined });
  }
  private async read() {
    if (this.turn < 0) return;
    const turn = ++this.turn;
    const at = Date.now();
    this.reading = true;
    this.more = false;
    let failed = false;
    try {
      const show = await this.desk.read(() => turn === this.turn && this.heard());
      if (turn !== this.turn) return;
      show();
      // Drawing it is a part of what it takes.
      await new Promise((done) => setTimeout(done));
    } catch {
      failed = true;
    }
    if (turn !== this.turn) return;
    this.reading = false;
    this.failed = failed;
    if (failed) this.more = true;
    else {
      this.at = at;
      this.silent = 0;
    }
    this.tell();
    const took = Math.min(most, Math.max(this.desk.rest ?? least, Date.now() - at));
    this.rest = setTimeout(
      () => {
        this.rest = undefined;
        if (this.more) void this.read();
      },
      failed ? retryMs : took,
    );
  }
}

/** What shows stays the same object while it says the same. */
const asIs =
  <T>(now: T) =>
  (had: T) =>
    JSON.stringify(had) === JSON.stringify(now) ? had : now;
/**
 * Keeps what `read` reads up to date. Hub's word that something was saved is what counts. Below it
 * is the question Hub is asked every second: `saved` moves with each write, `at` is when Hub
 * answered last, and `asked` since when it hasn't.
 */
export function useKeepUp(
  read: Read,
  { saved, at, asked }: { saved: number; at: number | null; asked: number | null },
  unreadNow: () => Unread[],
  /** Those whose saved state isn't what their history gives (B160). */
  differsNow: () => { id: string; title: string }[],
) {
  const [kept, tell] = useState<Kept>({ failed: false });
  const [unread, setUnread] = useState<Unread[]>([]);
  const [differs, setDiffers] = useState<{ id: string; title: string }[]>([]);
  const latest = useRef(read);
  latest.current = read;
  const catchUp = useRef<CatchUp>(undefined);
  useEffect(() => {
    const one = new CatchUp({
      read: (heard) => latest.current(heard),
      tell: (next) => {
        tell((had) => (had.failed === next.failed && had.old === next.old ? had : next));
        setUnread(asIs(unreadNow()));
        setDiffers(asIs(differsNow()));
      },
    });
    catchUp.current = one;
    one.look();
    const off = onNews(() => one.look());
    return () => {
      off();
      one.stop();
    };
  }, []);
  const seen = useRef(saved);
  useEffect(() => {
    if (seen.current !== saved) catchUp.current?.look();
    else if (at !== null) catchUp.current?.same(at);
    seen.current = saved;
  }, [saved, at]);
  useEffect(() => {
    if (asked === null) return;
    const timer = setInterval(() => catchUp.current?.look(), retryMs);
    return () => clearInterval(timer);
  }, [asked]);
  const some = unread.length > 0;
  useEffect(() => {
    if (!some) return;
    const timer = setInterval(() => catchUp.current?.look(), unreadMs);
    return () => clearInterval(timer);
  }, [some]);
  return { ...kept, unread, differs, again: useCallback(async () => catchUp.current?.again(), []) };
}
