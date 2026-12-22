import { CircleAlert, CircleCheck, CircleDashed, CircleMinus, CircleX } from "lucide-react";
import {
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import type { PullRow, PullsResult } from "../../packages/contracts/pulls";
import { fellShort, noPulls, type PullsNext, pullsNotice } from "../../packages/core/githubKey";
import {
  checkVerdict,
  checkWords,
  pullAddress,
  pullWords,
  stateWords,
} from "../../packages/core/pulls";
import { pullsReady, readPulls } from "./catalog";
import { copyText } from "./copy";
import { age, ago } from "./time";

/** Opens Git and GitHub in a project's Details: `key` goes straight to private repositories. */
export type OpenGitHub = (projectId: string, at: "open" | "key") => void;
export const GitHubPlace = createContext<OpenGitHub | undefined>(undefined);

/** Reading waits this long after opening, so moving through a list asks GitHub nothing. */
const settleMs = 400;
/** Names of failing checks beside the state. The rest are under More. */
const namesShown = 2;

const nextWords: Record<PullsNext, string> = {
  allow: "Show pull requests from GitHub",
  link: "Link GitHub in Details",
  key: "Fix the key in Details",
  private: "Set up a private repository",
};
const icons = {
  failed: CircleX,
  passed: CircleCheck,
  running: CircleDashed,
  partial: CircleAlert,
  unread: CircleMinus,
  idle: CircleMinus,
  none: CircleMinus,
};
const several = (r: PullsResult) => r.rows.length > 1;

type Props = {
  project: Project;
  /** The work it is about, by item ID. Several from B62 on. */
  items: string[];
  /** On a check Hub says when there is no pull request, and offers to set GitHub up. */
  check?: boolean;
  now: number;
};

/**
 * The pull requests of some work, with their state and checks (B67). It shows
 * what was last read at once, then reads what is not fresh, once per opening.
 * There is no timer. On an issue it draws nothing until there is one to show.
 */
export function Pulls(props: Props) {
  if (!pullsReady()) return null;
  // A pane that moves to other work starts over, so nothing of the last one stays.
  return <Block key={`${props.project.id}:${props.items.join()}`} {...props} />;
}

function Block({ project, items, check, now }: Props) {
  const [result, setResult] = useState<PullsResult>();
  const [busy, setBusy] = useState(false);
  /** A read has come back since this opened. */
  const [looked, setLooked] = useState(false);
  const [lost, setLost] = useState(false);
  const [said, say] = useState("");
  const section = useRef<HTMLElement>(null);
  const alive = useRef(true);
  /** Whether this opening has read already. */
  const read = useRef(false);
  const asking = useRef(false);
  const go = useContext(GitHubPlace);
  const about = { projectId: project.id, itemIds: items.slice(0, 50) };

  /** What Hub answered, or nothing when it could not or this has closed. */
  async function ask(input: Parameters<typeof readPulls>[0]) {
    try {
      const got = await readPulls(input);
      if (!alive.current) return undefined;
      setLost(false);
      return got;
    } catch {
      if (alive.current) setLost(true);
      return undefined;
    }
  }
  /** Reads what is not fresh. Only what the owner asked for is announced. */
  async function look(asked: boolean, before = result) {
    if (asking.current) return;
    asking.current = true;
    read.current = true;
    setBusy(true);
    if (asked) say("Reading pull requests…");
    const got = await ask({ type: "check", ...about, ...(asked ? { refresh: true } : {}) });
    asking.current = false;
    if (!alive.current) return;
    setBusy(false);
    setLooked(true);
    if (got) setResult(got);
    if (!asked) return;
    if (!got) say("Not updated. Hub couldn't read pull requests.");
    else if (fellShort(got)) say(`Not updated. ${pullsNotice(got)?.text ?? ""}`);
    else say(got.at === before?.at ? "Already up to date." : "Updated.");
  }
  async function allow() {
    if (asking.current) return;
    asking.current = true;
    const answer = await ask({ type: "allow", projectId: project.id });
    asking.current = false;
    if (!answer) return;
    if (answer.access === "on") {
      setResult(answer);
      section.current?.focus();
      return look(true);
    }
    // Said no, or something is missing: the button stays, with why where there is a reason.
    const still = await ask({ type: "status", ...about });
    if (still) setResult(answer.stopped ? { ...still, stopped: answer.stopped } : still);
  }

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // What was last read shows at once, and again when the project changes. Only opening reads.
  useEffect(() => {
    let timer: number | undefined;
    let current = true;
    void ask({ type: "status", ...about }).then((got) => {
      if (!got || !current) return;
      setResult(got);
      if (got.access === "on" && !read.current)
        timer = window.setTimeout(() => void look(false, got), settleMs);
    });
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [project.revision]);
  // Refresh moves between the row and the line below as rows come and go, and keeps the focus.
  const held = useRef(false);
  useEffect(() => {
    if (held.current && document.activeElement === document.body)
      section.current?.querySelector<HTMLElement>("[data-refresh]")?.focus();
    held.current = !!document.activeElement?.matches("[data-refresh]");
  });

  if (!result && !(lost && check)) return null;
  const rows = result?.rows ?? [];
  // An issue shows only what there is; it never asks the owner to set anything up.
  if (!check && !rows.length && !result?.stopped) return null;
  const notice = result && pullsNotice(result);
  const none = result && noPulls(result);
  const reading = none === pullWords.unread && !looked;
  if (result && result.access !== "on" && !notice && !lost) return null;
  const { next } = notice ?? {};
  const refresh = (result?.access === "on" || lost) && (
    <button
      type="button"
      className="text-link"
      data-refresh
      aria-disabled={busy}
      onClick={() => void look(true)}
    >
      {busy ? "Reading…" : "Refresh"}
    </button>
  );
  const others = rows.some((row) => row.pull?.checks?.actions);
  return (
    <section className="pulls" aria-label="Pull requests" tabIndex={-1} ref={section}>
      {(notice?.text || lost) && (
        <p className="pulls-notice">
          {lost ? "Hub couldn't read pull requests just now." : notice?.text}
        </p>
      )}
      {next && (next === "allow" || go) && (
        <button
          type="button"
          className="soft"
          data-nav={`github:${project.id}`}
          onClick={() =>
            next === "allow" ? void allow() : go?.(project.id, next === "link" ? "open" : "key")
          }
        >
          {nextWords[next]}
        </button>
      )}
      {rows.length > 0 && (
        <ul>
          {rows.map((row) => (
            <Row
              key={row.number}
              row={row}
              repo={result?.repo}
              now={now}
              refresh={result && !several(result) && refresh}
            />
          ))}
        </ul>
      )}
      {(none || reading || !!result?.more || (refresh && rows.length !== 1)) && (
        <p className="pulls-line">
          <Dots>
            {reading ? "Reading pull requests…" : none}
            {!!result?.more && `and ${result.more} more`}
            {!reading && rows.length !== 1 && refresh}
          </Dots>
        </p>
      )}
      {others && <p className="pulls-line">{pullWords.others}</p>}
      <p role="status" className="sr-only">
        {said}
      </p>
    </section>
  );
}

/** Facts in a row, with a dot between the ones there are. */
function Dots({ children }: { children: ReactNode[] }) {
  // Each keeps its place as its key, so a button stays itself, with the focus, as others come.
  return children
    .map((one, place) => ({ one, place }))
    .filter(({ one }) => !!one)
    .map(({ one, place }, i) => (
      <span key={place}>
        {i > 0 && " · "}
        {one}
      </span>
    ));
}

/**
 * One pull request in two lines: its state and checks, then what GitHub calls
 * it and what the owner can do. Every name from GitHub stands apart from Hub's
 * words, in its own direction and clipped to its line.
 */
function Row({
  row: { number, pull, missing, changed, linked },
  repo,
  now,
  refresh,
}: {
  row: PullRow;
  repo: string | undefined;
  now: number;
  refresh: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [said, say] = useState("");
  const name = `Pull request ${number}`;
  const address = repo && pullAddress(repo, number);
  const verdict = checkVerdict(pull?.checks);
  const { text, failing } = checkWords(pull?.checks);
  const Icon = icons[verdict];
  const names = (some: typeof failing) =>
    some.map((f, i) => (
      <Fragment key={i}>
        {i > 0 && " "}
        <span className="pull-said">
          <bdi className="pull-name">{f.name}</bdi>
          {f.how !== "failed" && ` ${f.how}`}
          {i < some.length - 1 && ","}
        </span>
      </Fragment>
    ));
  const unnamed = (shown: number) => {
    const rest = (pull?.checks?.failed ?? 0) - Math.min(failing.length, shown);
    return failing.length > 0 && rest > 0 ? ` and ${rest} more` : "";
  };
  return (
    <li>
      <p className="pull-state">
        <b>{name}</b>
        {" · "}
        {missing ? (
          pullWords.missing
        ) : !pull ? (
          pullWords.unread
        ) : (
          <>
            {stateWords[pull.state]}
            {" · "}
            <span className="pull-checks" data-verdict={verdict}>
              <Icon size={15} aria-hidden="true" /> {text}
            </span>
            {failing.length > 0 && <>: {names(failing.slice(0, namesShown))}</>}
            {unnamed(namesShown)}
            {changed && ` · ${pullWords.changed}`}
          </>
        )}
      </p>
      <p className="pull-more">
        <Dots>
          {pull && (
            <span className="pull-said">
              “<bdi className="pull-title">{pull.title}</bdi>”
            </span>
          )}
          {pull?.author && (
            <span className="pull-said">
              by <bdi className="pull-name">{pull.author}</bdi>
            </span>
          )}
          {pull?.fork && pullWords.fork}
          {pull && `checked ${ago(age(pull.at, now))}`}
          {refresh}
          {address && (
            <button
              type="button"
              className="text-link"
              aria-label={`Copy address of pull request ${number}`}
              onClick={() => {
                const ok = copyText(address);
                say(ok ? "Copied" : "Couldn't copy. Select the address instead.");
                if (!ok) setOpen(true);
              }}
            >
              Copy address
            </button>
          )}
          {pull && (
            <button
              type="button"
              className="text-link"
              aria-label={`More about pull request ${number}`}
              aria-expanded={open}
              aria-controls={id}
              onClick={() => setOpen(!open)}
            >
              More
            </button>
          )}
        </Dots>
        <small role="status">{said}</small>
      </p>
      <dl id={id} hidden={!open}>
        {failing.length > namesShown && (
          <>
            <dt>Not passed</dt>
            <dd>
              {names(failing)}
              {unnamed(failing.length)}
            </dd>
          </>
        )}
        {pull && (
          <>
            <dt>Branch</dt>
            <dd>
              <bdi className="pull-name">{pull.branch}</bdi>
            </dd>
            <dt>Commit</dt>
            <dd>
              <code>{pull.sha.slice(0, 12)}</code>
            </dd>
          </>
        )}
        {linked && (
          <>
            <dt>Linked by</dt>
            <dd>
              <bdi className="pull-name">{linked.by ?? "The last review"}</bdi>
            </dd>
          </>
        )}
        {address && (
          <>
            <dt>Address</dt>
            <dd>
              <code>{address}</code>
            </dd>
          </>
        )}
      </dl>
    </li>
  );
}
