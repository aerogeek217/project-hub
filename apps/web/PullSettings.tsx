import { type RefObject, useEffect, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { GithubKey, GithubKeysResult, PullsResult } from "../../packages/contracts/pulls";
import {
  accountOf,
  keyAddress,
  keyClearing,
  keyNotes,
  keyState,
  keySteps,
  pullsNotice,
  setupStep,
  setupWords,
} from "../../packages/core/githubKey";
import { pullWords, repositoryNamed } from "../../packages/core/pulls";
import { demo, githubKeys, load, pullsReady, readPulls } from "./catalog";
import { CopyText } from "./Requests";

const failed = "Hub couldn't finish that. Try again.";
const askingGitHub = "Asking GitHub…";
/** The states of a key GitHub can still be asked with. */
const saved = new Set<GithubKey["state"]>(["saved", "soon"]);

/**
 * How a project's repository, permission and key stand, and the owner's ways to
 * change them (B67). Each one that needs a yes asks in a native prompt. Undefined
 * in the demo and on a desktop without them.
 */
export function useGitHub(project: Project, update: (p: Project) => void) {
  const ready = !demo && pullsReady() && !!window.portfolio?.githubKeys;
  const [result, setResult] = useState<PullsResult>();
  const [keys, setKeys] = useState<GithubKeysResult>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  /** One at a time. Undefined when Hub could not do it. */
  async function run<T>(work: () => Promise<T>) {
    if (running.current) return undefined;
    running.current = true;
    setBusy(true);
    try {
      return await work();
    } catch {
      return undefined;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  async function status() {
    const [now, list] = await Promise.all([
      readPulls({ type: "status", projectId: project.id }),
      githubKeys({ type: "list" }),
    ]);
    setResult(now);
    setKeys(list);
  }
  // Asked again when the project changes.
  useEffect(() => {
    if (ready) void status().catch(() => {});
  }, [ready, project.id, project.revision]);
  /** After a key changed, the project's standing may have too. */
  const key = (type: "save" | "remove", account: string) =>
    run(async () => {
      const now = await githubKeys({ type, account });
      setKeys(now);
      await status().catch(() => {});
      return now;
    });
  return !ready
    ? undefined
    : {
        result,
        keys,
        busy,
        allow: () =>
          run(async () => {
            const now = await readPulls({ type: "allow", projectId: project.id });
            setResult(now);
            return now;
          }),
        forget: () =>
          run(async () => {
            const now = await readPulls({ type: "forget", projectId: project.id });
            setResult(now);
            return now;
          }),
        saveKey: (account: string) => key("save", account),
        removeKey: (account: string) => key("remove", account),
        /** Links a private repository, or reads it again, with its account's key. */
        link: (repo: string) =>
          run(async () => {
            const { id: projectId, revision } = project;
            const now = await readPulls({ type: "link", projectId, revision, repo });
            // Linking wrote the project, and a refusal can mean that it had changed.
            const after = (await load().catch(() => [])).find((p) => p.id === projectId);
            if (after) update(after);
            await status().catch(() => {});
            return now;
          }),
      };
}
export type GitHub = NonNullable<ReturnType<typeof useGitHub>>;

/**
 * Moves the focus to the first of some named controls that is drawn, so pressing
 * a button that then goes away leaves it somewhere useful. Not once the owner
 * has moved on.
 */
function useNextFocus(root: RefObject<HTMLElement | null>) {
  const want = useRef<string[]>(undefined);
  const [, draw] = useState(0);
  useEffect(() => {
    if (!want.current) return;
    const at = document.activeElement;
    const named = (name: string) =>
      root.current?.querySelector<HTMLElement>(`[data-focus="${name}"]`);
    const found = want.current.map(named).find((one) => !!one);
    if (at !== document.body && !root.current?.contains(at)) want.current = undefined;
    else if (found) {
      want.current = undefined;
      found.focus();
    }
  });
  return (...names: string[]) => {
    want.current = names;
    draw((n) => n + 1);
  };
}

/**
 * Pull requests in a project's Git and GitHub: on or off for its repository, a
 * way to use a private one, and the keys Hub holds.
 */
export function PullSettings({
  github,
  start,
  linkPublic,
}: {
  github: GitHub;
  /** Opened for the key or a private repository, as the line above a pull request offers. */
  start?: boolean;
  /** Links a repository without a key, for one that turned out to be public. Says why it could not. */
  linkPublic: (repo: string) => Promise<string | undefined>;
}) {
  const id = useId();
  const root = useRef<HTMLElement>(null);
  const focus = useNextFocus(root);
  const { result, keys, busy } = github;
  /** What is being set up: a new key for an account, or a private repository. */
  const [open, setOpen] = useState<{ account: string } | { repo: string }>();
  const [message, say] = useState("");
  const started = useRef(false);
  const about = (r: PullsResult) =>
    r.key ? { account: r.key.account } : { repo: r.access === "unlinked" ? "" : (r.repo ?? "") };
  useEffect(() => {
    if (!start || !result || started.current) return;
    started.current = true;
    setOpen(about(result));
  });
  // The same line a check shows, whether or not an agent has linked anything here.
  const notice = result && result.access !== "unlinked" && pullsNotice({ ...result, linked: true });

  function begin(what: { account: string } | { repo: string }) {
    say("");
    setOpen(what);
    focus("setup");
  }
  function close(words: string, then: string) {
    setOpen(undefined);
    focus(then, "key", "private");
    say(words);
  }
  async function allow() {
    if (busy) return;
    say("");
    const now = await github.allow();
    if (!now) return say(failed);
    if (now.access !== "on") return say(setupWords(now.stopped ?? "cancelled"));
    focus("off");
    say("This is on now. Open a review or an issue to see its pull requests.");
  }
  async function turnOff() {
    if (busy) return;
    const now = await github.forget();
    if (!now) return say(failed);
    // A key that has ended leaves only a new one to save.
    focus("allow", "key", "private");
    say(
      now.clearing
        ? pullWords.clearing
        : "This is off now, and what Hub read from GitHub is deleted.",
    );
  }
  async function removeKey(account: string) {
    if (busy) return;
    say("");
    const now = await github.removeKey(account);
    if (!now) return say(failed);
    if (now.stopped) return say(setupWords(now.stopped));
    // Something being set up stays open, and goes on.
    focus("private", "setup");
    say(
      now.clearing
        ? keyClearing
        : "The key is gone from Hub. Delete it on GitHub too, since it still works there.",
    );
  }
  return (
    <section className="pull-settings" aria-labelledby={id} ref={root}>
      <h3 id={id} tabIndex={-1} data-initial-focus={start || undefined}>
        Pull requests
      </h3>
      {result?.access === "unlinked" && (
        <p>Link a repository first: a public one above, or a private one here.</p>
      )}
      {result?.access === "off" && (
        <p>
          Hub can show the pull requests of <bdi>{result.repo}</bdi> and whether their checks
          passed. It never changes anything on GitHub.
        </p>
      )}
      {result?.access === "on" && (
        <p>
          Hub shows the pull requests of <bdi>{result.repo}</bdi>. It asks GitHub when you open a
          review or an issue, or press Refresh.
        </p>
      )}
      {notice ? notice.text && <p className="pulls-notice">{notice.text}</p> : null}
      {result?.clearing && message !== pullWords.clearing && (
        <p className="pulls-notice">{pullWords.clearing}</p>
      )}
      {keys?.clearing && message !== keyClearing && <p className="pulls-notice">{keyClearing}</p>}
      {!open && result && (
        <div className="actions">
          {notice && notice.next === "allow" && (
            <button
              type="button"
              className="primary"
              data-focus="allow"
              aria-disabled={busy}
              onClick={allow}
            >
              Show pull requests from GitHub
            </button>
          )}
          {notice && ["key", "renew", "private"].includes(notice.next ?? "") && (
            <button type="button" data-focus="key" onClick={() => begin(about(result))}>
              {result.key ? "Save a new key" : "It's private, so use a key"}
            </button>
          )}
          {result.access === "on" && (
            <button type="button" data-focus="off" aria-disabled={busy} onClick={turnOff}>
              Turn off
            </button>
          )}
          <button type="button" data-focus="private" onClick={() => begin({ repo: "" })}>
            Use a private repository…
          </button>
        </div>
      )}
      {open && "account" in open && (
        <div className="pull-setup">
          <h4 tabIndex={-1} data-focus="setup">
            A new key for {open.account}
          </h4>
          <KeySteps
            account={open.account}
            github={github}
            say={say}
            saved={() =>
              result?.access === "off" && result.key?.account === open.account
                ? close("The key is saved. One more step: let Hub show the pull requests.", "allow")
                : close("The key is saved.", result?.access === "on" ? "off" : "private")
            }
            cancel={() => close("", "private")}
          />
        </div>
      )}
      {open && "repo" in open && (
        <PrivateRepository
          first={open.repo}
          github={github}
          linkPublic={linkPublic}
          focus={focus}
          say={say}
          close={close}
        />
      )}
      <p role="status">{message}</p>
      {!!keys?.keys.length && (
        <>
          <h4>Your GitHub keys</h4>
          <ul className="pull-keys">
            {keys.keys.map((k) => (
              <li key={k.account}>
                <span>
                  <b>{k.account}</b>: {keyState(k)}
                </span>
                <span className="actions">
                  <button
                    type="button"
                    aria-label={`Replace the key for ${k.account}`}
                    onClick={() => begin({ account: k.account })}
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove the key for ${k.account}`}
                    aria-disabled={busy}
                    onClick={() => void removeKey(k.account)}
                  >
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** How to make a key on GitHub, and the button that saves it from the clipboard. */
function KeySteps({
  account,
  github: { keys, busy, saveKey },
  say,
  saved,
  cancel,
}: {
  account: string;
  github: GitHub;
  say: (words: string) => void;
  saved: () => void;
  cancel: () => void;
}) {
  const leave = (
    <button type="button" onClick={cancel}>
      Cancel
    </button>
  );
  if (keys && !keys.secure)
    return (
      <>
        <p className="pulls-notice">{setupWords("unsealed")}</p>
        <div className="actions">{leave}</div>
      </>
    );
  async function save() {
    if (busy) return;
    say("");
    const now = await saveKey(account);
    if (!now) return say(failed);
    // Saved all the same, though the clipboard would not clear.
    const kept = !now.stopped || now.stopped === "uncleared";
    if (kept) saved();
    if (now.stopped) say(setupWords(now.stopped));
  }
  return (
    <>
      <p>Hub needs a key from GitHub that can only read. This is how to make one:</p>
      <ol>
        {keySteps(account).map((step, i) => (
          <li key={step}>
            {step}
            {i === 0 && <CopyText text={keyAddress(account, new Date())} label="the address" />}
          </li>
        ))}
      </ol>
      {keyNotes.map((note) => (
        <p className="pull-note" key={note}>
          {note}
        </p>
      ))}
      <div className="actions">
        <button
          type="button"
          className="primary"
          data-focus="save"
          aria-disabled={busy}
          onClick={() => void save()}
        >
          Save key from clipboard
        </button>
        {leave}
      </div>
    </>
  );
}

/**
 * Linking a private repository: which one, then a key that covers it, then the
 * link. It shows one next step at a time, and a stop says in one line what to do.
 */
function PrivateRepository({
  first,
  github,
  linkPublic,
  focus,
  say,
  close,
}: {
  first: string;
  github: GitHub;
  linkPublic: (repo: string) => Promise<string | undefined>;
  focus: (name: string) => void;
  say: (words: string) => void;
  close: (words: string, then: string) => void;
}) {
  const [text, setText] = useState(first);
  /** The owner wants another key than the saved one, or GitHub refused that one. */
  const [again, setAgain] = useState(false);
  /** GitHub says this one is public. */
  const [open, setOpen] = useState<string>();
  const { keys, link } = github;
  /** Linking without a key goes another way, so that has its own turn. */
  const [asking, setAsking] = useState(false);
  const turn = useRef(false);
  const busy = github.busy || asking;
  const hint = useId();
  const repo = repositoryNamed(text) ?? "";
  const valid = !!repo;
  const account = accountOf(repo);
  const ready = !again && !!keys?.keys.some((k) => k.account === account && saved.has(k.state));
  const nowPublic = open !== undefined && open === repo;

  async function submit() {
    if (busy) return;
    say("");
    if (!valid) {
      focus("repo");
      return say("Enter the repository as owner/name.");
    }
    if (!ready) {
      focus("save");
      return say(setupWords("missing"));
    }
    say(askingGitHub);
    const now = await link(repo);
    if (!now) return say(failed);
    if (!now.stopped)
      return now.access === "on"
        ? close("The repository is linked.", "off")
        : close(
            "The repository is linked. One more step: let Hub show its pull requests.",
            "allow",
          );
    const step = setupStep(now.stopped);
    if (step === "key") {
      setAgain(true);
      focus("save");
    } else if (step === "public") {
      setOpen(repo);
      focus("public");
    }
    say(setupWords(now.stopped));
  }
  const cancel = () => close("", "private");
  async function withoutKey() {
    if (busy || turn.current) return;
    turn.current = true;
    setAsking(true);
    say(askingGitHub);
    const wrong = await linkPublic(repo);
    turn.current = false;
    setAsking(false);
    if (wrong) say(wrong);
    else close("The repository is linked. One more step: let Hub show its pull requests.", "allow");
  }
  return (
    <form
      className="pull-setup"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h4 tabIndex={-1} data-focus="setup">
        Use a private repository
      </h4>
      <label>
        Private GitHub repository
        <input
          data-focus="repo"
          placeholder="owner/name"
          aria-describedby={hint}
          maxLength={300}
          // What GitHub answers is about the name it was asked for.
          readOnly={busy}
          value={text}
          onChange={(e) => {
            // What was said of the name before no longer fits what is typed.
            say("");
            setText(e.target.value);
            setAgain(false);
          }}
        />
      </label>
      <small id={hint}>As owner/name, such as acme/radio. Its address on GitHub works too.</small>
      {valid && ready && (
        <p>
          Your GitHub key for <b>{account}</b> is saved.
        </p>
      )}
      {valid && !ready ? (
        <KeySteps
          key={account}
          account={account}
          github={github}
          say={say}
          saved={() => {
            setAgain(false);
            focus("link");
            say("The key is saved. Now link the repository.");
          }}
          cancel={cancel}
        />
      ) : (
        <div className="actions">
          {nowPublic ? (
            <button
              type="button"
              className="primary"
              data-focus="public"
              aria-disabled={busy}
              onClick={() => void withoutKey()}
            >
              Link it without a key
            </button>
          ) : (
            ready && (
              <>
                <button type="submit" className="primary" data-focus="link" aria-disabled={busy}>
                  Link repository
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAgain(true);
                    focus("setup");
                  }}
                >
                  Use another key
                </button>
              </>
            )
          )}
          {!valid && (
            <button type="submit" className="primary">
              Continue
            </button>
          )}
          <button type="button" onClick={cancel}>
            Cancel
          </button>
        </div>
      )}
    </form>
  );
}
