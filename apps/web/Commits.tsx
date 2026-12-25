import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { CommitRow, CommitsResult } from "../../packages/contracts/commits";
import type { Item } from "../../packages/contracts/work";
import { itemKeys } from "../../packages/core/keys";
import {
  aloneWords,
  commitWords,
  folderWords,
  leftOut,
  lookedWords,
  namedCommits,
  surelyMissing,
} from "../../packages/core/merged";
import { workspace } from "../../packages/core/work";
import { commitsReady, readCommits } from "./catalog";
import { useFold } from "./Fold";
import { OwnerOpened } from "./Pulls";
import { useNames } from "./Settings";
import { agoFrom, lasted } from "./time";

/** Reading waits this long after opening, so moving through a list reads nothing. */
const settleMs = 400;
/** What was read this long ago says so. */
const oldMs = 5 * 60_000;
/** Rows of each part of the list at first, and more with each press. */
const shownAtOnce = 20;

const hasGit = (p: Project) => p.locations.some(({ kind }) => kind === "git");
/** How long ago, as a sentence has it: "3 days ago". */
const since = (now: number) => (from: number) => `${lasted(from, now)} ago`;

/**
 * What Hub last read of a project's commits, for one issue or all of them (B164). It reads when the
 * owner opens it, and again when `key` changes. There is no timer.
 */
function useCommits(projectId: string, item: string | undefined, key: string, wanted: boolean) {
  const [result, setResult] = useState<CommitsResult>();
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState(false);
  const turn = useRef(0);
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
    setLost(!got);
    if (got) setResult(got);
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
  return { result, busy, lost, again: () => void (busy || look(true)) };
}

function Refresh({ busy, again }: { busy: boolean; again: () => void }) {
  return (
    <button type="button" className="text-link" aria-disabled={busy} onClick={again}>
      {busy ? "Reading…" : "Refresh"}
    </button>
  );
}

/**
 * On an issue in Review or Done: that its commit isn't in the main branch, that no remote has it, or
 * that files aren't committed (B164). It draws nothing while all is well, and nothing without Git or
 * a commit.
 */
export function CommitLine(props: { project: Project; item: Item; now: number }) {
  const { project, item } = props;
  const [named] = useMemo(() => namedCommits(project, item.id), [project, item.id]);
  if (!commitsReady() || !named || !hasGit(project)) return null;
  // Another issue, another commit or another folder starts over, so nothing of the last one stays.
  const key = JSON.stringify([project.id, item.id, named.commit, project.locations]);
  return <Line key={key} {...props} />;
}
function Line({ project, item, now }: { project: Project; item: Item; now: number }) {
  const opened = useContext(OwnerOpened);
  const { result, busy, again } = useCommits(project.id, item.id, "", opened);
  const row = result?.rows[0];
  if (!row) return null;
  const old = result.at !== undefined && now - result.at >= oldMs;
  return (
    <p className="commit-line">
      {commitWords(row, since(now))}
      {old && ` Hub looked ${agoFrom(result.at ?? now, now)}.`}{" "}
      <Refresh busy={busy} again={again} />
    </p>
  );
}

/**
 * A project's finished issues whose commit isn't merged, sent or all committed, in its Details
 * (B164). Hub reads the folders when the owner opens it. It isn't there without Git or a commit.
 */
export function CommitList({
  project,
  now,
  openItem,
}: {
  project: Project;
  now: number;
  openItem: (item: string) => void;
}) {
  const named = useMemo(() => namedCommits(project), [project]);
  const [fold] = useFold("Finished work in Git");
  if (!commitsReady() || !named.length || !hasGit(project)) return null;
  const key = JSON.stringify([named, project.locations]);
  return (
    <details className="fold" data-fold="Finished work in Git" {...fold}>
      <summary data-keeps>Finished work in Git</summary>
      {/* It reads again each time it is opened, and nothing while it is closed. */}
      {fold.open && (
        <div className="fold-body">
          <List about={key} project={project} now={now} openItem={openItem} />
        </div>
      )}
    </details>
  );
}
function List({
  about,
  project,
  now,
  openItem,
}: {
  about: string;
  project: Project;
  now: number;
  openItem: (item: string) => void;
}) {
  const { result, busy, lost, again } = useCommits(project.id, undefined, about, true);
  const rows = result?.rows ?? [];
  const part = { project, openItem };
  return (
    <div className="commits">
      <p className="quiet" role="status">
        {result?.looked ? `${lookedWords(result, since(now))} ` : ""}
        {lost && "Hub couldn't read this project's commits just now. "}
        {result || lost ? <Refresh busy={busy} again={again} /> : "Reading…"}
      </p>
      {result?.why && <p>{folderWords(result.why)}</p>}
      {result?.alone && <p>{aloneWords}</p>}
      {result && !result.why && !rows.length && (
        <p>{result.alone ? "Hub found nothing else missing." : "Hub found nothing missing."}</p>
      )}
      <Part {...part} title="Something is missing" rows={rows.filter(surelyMissing)} />
      <Part {...part} title="Hub can't tell" rows={rows.filter((row) => !surelyMissing(row))} />
      {!!result?.more && <p className="quiet">{leftOut(result.more)}</p>}
    </div>
  );
}
function Part({
  title,
  rows,
  project,
  openItem,
}: {
  title: string;
  rows: CommitRow[];
  project: Project;
  openItem: (item: string) => void;
}) {
  const id = useId();
  const names = useNames();
  const [shown, show] = useState(shownAtOnce);
  const { items } = workspace(project);
  const keys = itemKeys(project);
  if (!rows.length) return null;
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>
        {title} ({rows.length})
      </h3>
      <ul>
        {rows.slice(0, shown).map((row) => {
          const item = items.get(row.item);
          return (
            item && (
              <li key={item.id}>
                <button
                  type="button"
                  className="text-link item-link"
                  data-nav={`item:${item.id}`}
                  onClick={() => openItem(item.id)}
                >
                  <span className="key">{keys.get(item.id)}</span> <bdi>{item.title}</bdi>
                </button>
                <small>
                  {names[item.stage]}. {commitWords(row)}
                </small>
              </li>
            )
          );
        })}
      </ul>
      {rows.length > shown && (
        <button type="button" className="more" onClick={() => show(shown + shownAtOnce)}>
          Show more ({rows.length - shown} left)
        </button>
      )}
    </section>
  );
}
