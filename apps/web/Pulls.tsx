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
import { type PullRow, type PullsResult, pullLimits } from "../../packages/contracts/pulls";
import { fellShort, noPulls, type PullsNext, pullsNotice } from "../../packages/core/githubKey";
import {
  checkVerdict,
  checkWords,
  openPulls,
  pullAddress,
  pullWords,
  quotable,
  readAt,
  stateWords,
} from "../../packages/core/pulls";
import { pullsReady, readPulls } from "./catalog";
import { copyText } from "./copy";
import { Fold } from "./Fold";
import { age, ago } from "./time";

/** Opens Git and GitHub in a project's Details: `key` goes straight to private repositories. */
export type OpenGitHub = (projectId: string, at: "open" | "key") => void;
export const GitHubPlace = createContext<OpenGitHub | undefined>(undefined);
/**
 * Whether the owner brought up what is around it: opened the page, picked it or
 * answered the one before. A page that shows something because an agent wrote it
 * says no here, and Hub then asks GitHub nothing until the owner does.
 */
export const OwnerOpened = createContext(true);
/** The work whose button led to Details, so that Back can return the focus to it. */
let leftFrom: string | undefined;

/** Reading waits this long after opening, so moving through a list asks GitHub nothing. */
const settleMs = 400;
/** Names of failing checks beside the state. The rest are under More. */
const namesShown = 2;

const nextWords: Record<PullsNext, string> = {
  allow: "Show pull requests from GitHub",
  link: "Link GitHub in Details",
  key: "Fix the key in Details",
  renew: "Renew the key in Details",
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
  /** In a fold that says how many there are, and only while there are any. */
  fold?: boolean;
  now: number;
};

/** Told whenever Hub has read pull requests, so that what is said of them elsewhere is as new. */
const heard = new Set<() => void>();
/**
 * How many pull requests of some work are open, by what Hub read last (B139). It never asks
 * GitHub, and is 0 where Hub doesn't know. Each work is asked for by itself, since an answer
 * lists only a few.
 */
export function useOpenPulls(project: Project, items: readonly string[]) {
  const [open, setOpen] = useState({ of: "", count: 0 });
  const { id, revision } = project;
  const asked = items.slice(0, 50).join();
  useEffect(() => {
    if (!pullsReady()) return;
    let current = true;
    const look = () =>
      void Promise.all(
        asked
          .split(",")
          .filter(Boolean)
          .map((item) => readPulls({ type: "status", projectId: id, itemIds: [item] })),
      ).then(
        (all) => {
          const count = new Set(all.flatMap(({ rows }) => openPulls(rows))).size;
          if (current) setOpen({ of: asked, count });
        },
        () => {},
      );
    look();
    heard.add(look);
    return () => {
      current = false;
      heard.delete(look);
    };
  }, [id, revision, asked]);
  // What was read for other work says nothing about this.
  return open.of === asked ? open.count : 0;
}

/**
 * The pull requests of some work, with their state and checks (B67). It shows
 * what was last read at once, then reads what is not fresh, once each time the
 * owner opens it. There is no timer. On an issue it draws nothing until there is
 * one to show.
 */
export function Pulls(props: Props) {
  if (!pullsReady()) return null;
  // A pane that moves to other work starts over, so nothing of the last one stays.
  return <Block key={`${props.project.id}:${props.items.join()}`} {...props} />;
}

function Block({ project, items, check, fold, now }: Props) {
  const [result, setResult] = useState<PullsResult>();
  const [busy, setBusy] = useState(false);
  const opened = useContext(OwnerOpened);
  /** The owner's opening still has its read to come. Nothing else reads by itself. */
  const due = useRef(false);
  const counted = useRef(false);
  const [coming, setComing] = useState(opened);
  const [lost, setLost] = useState(false);
  const [said, say] = useState("");
  const section = useRef<HTMLElement>(null);
  const alive = useRef(true);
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
    due.current = false;
    setBusy(true);
    if (asked) say("Reading pull requests…");
    const got = await ask({ type: "check", ...about, ...(asked ? { refresh: true } : {}) });
    asking.current = false;
    if (!alive.current) return;
    setBusy(false);
    setComing(false);
    if (got) {
      setResult(got);
      for (const look of heard) look();
    }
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
    if (opened && !counted.current) {
      counted.current = true;
      due.current = true;
      setComing(true);
    }
    void ask({ type: "status", ...about }).then((got) => {
      if (!current) return;
      if (got) setResult(got);
      if (!due.current) return;
      if (got?.access === "on") {
        timer = window.setTimeout(() => void look(false, got), settleMs);
        return;
      }
      due.current = false;
      setComing(false);
    });
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [project.revision, opened]);
  // Back from Details, the button that led there is drawn a moment after the page took the focus.
  const me = `${project.id}:${items.join()}`;
  useEffect(() => {
    if (!result || !leftFrom) return;
    const back = leftFrom === me && section.current?.querySelector<HTMLElement>("[data-leads]");
    leftFrom = undefined;
    if (back && document.activeElement?.matches("body, [data-page-focus], [data-initial-focus]"))
      back.focus();
  }, [result]);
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
  const listed = result?.at;
  // An old list says little of today, so Hub looks first when it is about to.
  const old = listed === undefined || now - listed > pullLimits.freshMs;
  const reading = coming && old && (none === pullWords.unread || none === pullWords.none);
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
  const found = (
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
          data-leads={next === "allow" ? undefined : ""}
          onClick={() => {
            if (next === "allow") return void allow();
            leftFrom = me;
            go?.(project.id, next === "link" ? "open" : "key");
          }}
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
              listed={listed}
              now={now}
              refresh={result && !several(result) && refresh}
            />
          ))}
        </ul>
      )}
      {(none || reading || !!result?.more || (refresh && rows.length !== 1)) && (
        <p className="pulls-line">
          <Facts>
            {reading ? "Reading pull requests…" : none}
            {!reading &&
              none === pullWords.none &&
              listed !== undefined &&
              `Checked ${ago(age(listed, now))}.`}
            {!!result?.more && `There are ${result.more} more.`}
          </Facts>
          {!reading && rows.length !== 1 && refresh}
        </p>
      )}
      {others && <p className="pulls-line">{pullWords.others}</p>}
      <p role="status" className="sr-only">
        {said}
      </p>
    </section>
  );
  return fold ? (
    <Fold name="Pull requests" note={rows.length ? `${rows.length}` : undefined}>
      {found}
    </Fold>
  ) : (
    found
  );
}

/** The facts there are, with `between` them. */
function Facts({ children, between = " " }: { children: ReactNode[]; between?: string }) {
  return children
    .map((one, place) => ({ one, place }))
    .filter(({ one }) => !!one)
    .map(({ one, place }, i) => (
      <span key={place}>
        {i > 0 && between}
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
  listed,
  now,
  refresh,
}: {
  row: PullRow;
  repo: string | undefined;
  /** When the list was read, and with it that GitHub has none with this number. */
  listed: number | undefined;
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
  const checked = pull ? readAt(pull) : missing ? listed : undefined;
  const unnamed = (shown: number) => {
    const rest = (pull?.checks?.failed ?? 0) - Math.min(failing.length, shown);
    return failing.length > 0 && rest > 0 ? ` and ${rest} more` : "";
  };
  return (
    <li>
      <p className="pull-state">
        <b>{name}</b>
        {": "}
        {missing ? (
          pullWords.missing
        ) : !pull ? (
          pullWords.unread
        ) : (
          <>
            {stateWords[pull.state].toLowerCase()}
            {". "}
            <span className="pull-checks" data-verdict={verdict}>
              <Icon size={15} aria-hidden="true" /> {text}
            </span>
            {failing.length > 0 && <>: {names(failing.slice(0, namesShown))}</>}
            {unnamed(namesShown)}
            {changed && `. ${pullWords.changed}.`}
          </>
        )}
      </p>
      <p className="pull-more">
        <Facts between=", ">
          {pull && (
            <span className="pull-said">
              “<bdi className="pull-title">{quotable(pull.title, pullLimits.title)}</bdi>”
            </span>
          )}
          {pull?.author && (
            <span className="pull-said">
              by <bdi className="pull-name">{pull.author}</bdi>
            </span>
          )}
          {pull?.fork && pullWords.fork}
          {checked !== undefined && `checked ${ago(age(checked, now))}`}
        </Facts>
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
        {(pull || address) && (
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
        <small role="status">{said}</small>
      </p>
      <dl id={id} hidden={!open}>
        {pull && (
          <>
            <dt>Title</dt>
            <dd className="pull-full">
              <bdi>{pull.title}</bdi>
            </dd>
          </>
        )}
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
