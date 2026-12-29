import { type ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { CommitRow, CommitsResult } from "../../packages/contracts/commits";
import type { Item } from "../../packages/contracts/work";
import { namedCommits, unclearCommit } from "../../packages/core/commitNames";
import { itemKeys } from "../../packages/core/keys";
import { rowKind } from "../../packages/core/merged";
import {
  commitWords,
  folderWords,
  groupWords,
  lookedWords,
  noRemote,
  ownWords,
  shortWords,
  sourceWords,
  type Telling,
  unclearWords,
} from "../../packages/core/mergedWords";
import { workspace } from "../../packages/core/work";
import { commitsReady, readCommits } from "./catalog";
import { Fold, useFold } from "./Fold";
import { OwnerOpened } from "./Pulls";
import { useStatusOf } from "./Settings";
import { agoFrom, dayOf, lasted } from "./time";

/** Reading waits this long after opening, so moving through a list reads nothing. */
const settleMs = 400;
/** What was read this long ago says so. */
const oldMs = 5 * 60_000;
const dayMs = 24 * 60 * 60_000;
/** Rows of the list at first, and more with each press. */
const shownAtOnce = 20;
export const commitsFold = "Finished work in Git";

const hasGit = (p: Project) => p.locations.some(({ kind }) => kind === "git");
/** How long ago, as a sentence has it: "3 days ago". */
const since = (now: number) => (from: number) => `${lasted(from, now)} ago`;
/** The names of a project's folders, with the one above it where two are called the same. */
function folderNames(p: Project) {
  const parts = p.locations.map(({ id, path }) => ({
    id,
    all: path.split(/[/\\]/).filter(Boolean),
  }));
  const named = parts.map(({ id, all }) => {
    const twice = parts.filter((one) => one.all.at(-1) === all.at(-1)).length > 1;
    return [
      id,
      all
        .slice(twice ? -2 : -1)
        .join("/")
        .replace(/[“”]/gu, "'"),
    ] as const;
  });
  const names = new Map(named);
  return (id: string) => names.get(id);
}
/** A branch's name is text from outside. It stands in these quotes, and keeps its direction there. */
const Words = ({ children }: { children: string }) =>
  children.split(/“([^”]*)”/u).map((part, i) => (i % 2 ? <bdi key={i}>“{part}”</bdi> : part));

/**
 * What Hub last read of a project's commits, for one issue or all of them (B164). It reads when the
 * owner opens it, and again when `key` changes. There is no timer.
 */
function useCommits(
  { projectId, item, key = "" }: { projectId: string; item?: string; key?: string },
  wanted: boolean,
  /** Takes what was read, and whether the owner asked for it: by opening this or by Refresh. */
  found: (got: CommitsResult, asked: boolean) => void,
) {
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState(false);
  const turn = useRef(0);
  const first = useRef(true);
  async function look(again: boolean) {
    const mine = ++turn.current;
    setBusy(true);
    const got = await readCommits({
      projectId,
      ...(item ? { item } : {}),
      ...(again ? { again: true as const } : {}),
    }).catch(() => undefined);
    if (mine !== turn.current) return;
    setBusy(false);
    // Its reader may also have stopped, and then what was there before says more.
    const failed = !got || got.why === "failed" || got.rows.some(({ why }) => why === "failed");
    setLost(failed);
    if (!failed) found(got, again || first.current);
    first.current = false;
  }
  useEffect(() => {
    if (!wanted) return;
    const timer = window.setTimeout(() => void look(false), settleMs);
    return () => {
      window.clearTimeout(timer);
      turn.current++;
      setBusy(false);
    };
  }, [projectId, item, key, wanted]);
  return { busy, lost, again: () => void (busy || look(true)) };
}

/** The same button all the time, so the focus stays on it while Hub reads and when it couldn't. */
const Refresh = ({ busy, again }: { busy: boolean; again: () => void }) => (
  <button type="button" className="text-link" aria-disabled={busy} onClick={again}>
    {busy ? "Reading…" : "Refresh"}
  </button>
);
const failedWords = "Hub couldn't look in Git just now.";

/**
 * On an issue in Review or Done that names a commit: whether that is in the main branch, on a
 * remote and all committed (B164). It is one line from the start, so nothing below it moves when
 * the answer comes, and the rest is behind a press. Without Git or a commit it isn't there.
 */
export function CommitLine(props: { project: Project; item: Item; now: number }) {
  const { project, item } = props;
  const [named] = useMemo(() => namedCommits(project, item.id), [project, item.id]);
  const unclear = useMemo(() => unclearCommit(project, item.id), [project, item.id]);
  if (!commitsReady() || !hasGit(project)) return null;
  if (unclear)
    return (
      <details className="commit-line">
        <summary data-keeps>Commit: the hand-in doesn't name one clearly</summary>
        <p>{unclearWords(unclear, item.stage === "Review")}</p>
      </details>
    );
  if (!named) return null;
  // Another issue, another commit or another folder starts over, so nothing of the last one stays,
  // nor does it once the owner has said yes to it.
  const key = JSON.stringify([project.id, item.id, named, project.locations]);
  return <Line key={key} {...props} commit={named.commit.slice(0, 7)} />;
}
function Line({
  project,
  item,
  now,
  commit,
}: {
  project: Project;
  item: Item;
  now: number;
  commit: string;
}) {
  const opened = useContext(OwnerOpened);
  const [result, setResult] = useState<CommitsResult>();
  const about = { projectId: project.id, item: item.id };
  const { busy, lost, again } = useCommits(about, opened, setResult);
  const row = result?.rows[0];
  const old = result?.at !== undefined && now - result.at >= oldMs;
  const { heard } = row ?? {};
  const missing = row?.main === "no" || row?.main === "part";
  const tell = { ago: since(now), day: dayOf, folder: folderNames(project) };
  const aged = missing && !row.files && heard !== undefined && now - heard >= dayMs;
  const short = row
    ? `${shortWords(row, dayOf)}${aged ? `, as of ${since(now)(heard)}` : ""}`
    : lost
      ? "Hub couldn't look"
      : "Looking in Git…";
  return (
    <details className="commit-line">
      <summary data-keeps>
        Commit <code>{commit}</code>
        <span role="status">{short}</span>
      </summary>
      <p>
        {row ? (
          <Words>{commitWords(row, tell)}</Words>
        ) : (
          !lost && "Hub is looking for this commit in the project's Git folder."
        )}
        {old && ` Last checked ${agoFrom(result?.at ?? now, now)}.`}
        <span role="status">{lost ? ` ${failedWords}` : ""}</span>{" "}
        <Refresh busy={busy} again={again} />
      </p>
    </details>
  );
}

/**
 * A project's finished issues whose commit isn't merged or sent, in its Details (B164). Hub reads
 * the folders when the owner opens it. It isn't there without Git or a commit.
 *
 * `result` is what the page shows of what was `found`. While the owner reads, something else than
 * they asked for waits with the rest of the page until they want it (W21).
 */
export function CommitList({
  project,
  result,
  found,
  now,
  openItem,
}: {
  project: Project;
  result: CommitsResult | undefined;
  found: (commits: CommitsResult | undefined, asked: boolean) => void;
  now: number;
  openItem: (item: string) => void;
}) {
  const named = useMemo(() => namedCommits(project), [project]);
  const [fold] = useFold(commitsFold);
  if (!commitsReady() || !named.length || !hasGit(project)) return null;
  const key = JSON.stringify([named, project.locations]);
  return (
    <details className="fold" data-fold={commitsFold} {...fold}>
      <summary data-keeps>{commitsFold}</summary>
      {/* It reads again each time it is opened, and nothing while it is closed. */}
      {fold.open && (
        <div className="fold-body">
          <List about={key} {...{ project, result, found, now, openItem }} />
        </div>
      )}
    </details>
  );
}
type ListProps = Parameters<typeof CommitList>[0];
function List({ about, project, result, found, now, openItem }: ListProps & { about: string }) {
  const { busy, lost, again } = useCommits({ projectId: project.id, key: about }, true, found);
  // Closed, it forgets what it read, so it never opens with something old.
  useEffect(() => () => found(undefined, false), [found]);
  const rows = result?.rows ?? [];
  const missing = rows.filter((row) => rowKind(row) === "missing");
  const unsure = rows.filter((row) => rowKind(row) === "unsure");
  const tell: Telling = { day: dayOf, folder: folderNames(project) };
  const part = { project, openItem, words: (row: CommitRow) => commitWords(row, tell) };
  const ago = since(now);
  return (
    <div className="commits">
      <p className="quiet">
        <span role="status">
          {result ? `${lookedWords(result, ago)} ` : ""}
          {lost ? `${failedWords} ` : ""}
          {!result && !lost ? "Reading…" : ""}
        </span>
        {(result || lost) && <Refresh busy={busy} again={again} />}
      </p>
      {result?.why && <p>{folderWords(result.why)}</p>}
      {result?.alone && <p>{noRemote(result)}</p>}
      {result && !result.why && !missing.length && (
        <p>
          {result.alone || unsure.length
            ? "Nothing else seems to be missing."
            : "Nothing seems to be missing from these."}
        </p>
      )}
      {missing.length > 0 && (
        <Rows {...part} title={`Something is missing (${missing.length})`} rows={missing} />
      )}
      {unsure.length > 0 && <Unsures {...part} ago={ago} rows={unsure} />}
    </div>
  );
}
type RowsProps = { project: Project; openItem: (item: string) => void; rows: CommitRow[] };
const otherRemote =
  "These are in one remote's main branch, but Hub can't tell whether they're in another's.";
/** What Hub can't tell, folded away, with each reason once above the issues it is about. */
function Unsures({
  rows,
  words,
  ago,
  ...part
}: RowsProps & { words: (row: CommitRow) => string; ago: (from: number) => string }) {
  const reasons = new Map<string, CommitRow[]>();
  for (const row of rows) {
    const about = row.why ?? (row.other ? "" : JSON.stringify([row.source, row.repo]));
    reasons.set(about, [...(reasons.get(about) ?? []), row]);
  }
  return (
    <Fold name="Hub can't tell" note={rows.length}>
      {[...reasons].map(([about, some]) => {
        const [first] = some;
        if (!first) return null;
        const { why, other } = first;
        return (
          <Rows
            key={about}
            {...part}
            rows={some}
            words={!why && other ? words : (row) => ownWords(row, dayOf)}
            title={
              <Words>
                {why ? groupWords(some, why) : other ? otherRemote : sourceWords(first, ago)}
              </Words>
            }
            quiet
          />
        );
      })}
    </Fold>
  );
}
function Rows({
  title,
  rows,
  words,
  quiet = false,
  project,
  openItem,
}: RowsProps & { title: ReactNode; words: (row: CommitRow) => string; quiet?: boolean }) {
  const id = useId();
  const statusOf = useStatusOf();
  const [shown, show] = useState(shownAtOnce);
  const { items } = workspace(project);
  const keys = itemKeys(project);
  return (
    <section aria-labelledby={id}>
      {quiet ? <p id={id}>{title}</p> : <h3 id={id}>{title}</h3>}
      <ul>
        {rows.slice(0, shown).map((row) => {
          const item = items.get(row.item);
          return (
            item && (
              <li key={item.id} data-keeps>
                <button
                  type="button"
                  className="text-link item-link"
                  data-nav={`item:${item.id}`}
                  onClick={() => openItem(item.id)}
                >
                  <span className="key">{keys.get(item.id)}</span> <bdi>{item.title}</bdi>
                </button>
                <small>
                  {statusOf(item)}. <Words>{words(row)}</Words>
                </small>
              </li>
            )
          );
        })}
      </ul>
      {rows.length > shown && (
        <button
          type="button"
          className="more"
          data-more=""
          onClick={() => show(shown + shownAtOnce)}
        >
          Show more ({rows.length - shown} left)
        </button>
      )}
    </section>
  );
}
