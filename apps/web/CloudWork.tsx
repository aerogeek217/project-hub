import { Cloud } from "lucide-react";
import { useEffect, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { SyncRequest, SyncStatus } from "../../packages/contracts/syncing";
import type { Item } from "../../packages/contracts/work";
import {
  cloudBox,
  cloudSays,
  cloudWaits,
  type Elsewhere,
  elsewhereWords,
  isUnanswered,
  syncNote,
  unansweredNote,
  unconfirmedNote,
  unreachedNote,
  unsavedNote,
  unsentNote,
} from "../../packages/core/cloudSays";
import { HowFar } from "./HowFar";
import { firstClick } from "./press";
import { Named } from "./Said";
import { doSync, useSync, useSyncOf } from "./syncing";
import { useNow } from "./useNow";
import "./projectTop.css";

/** One thing at a time, with what went wrong. The desktop asks the owner before it does any of it. */
function useAsk() {
  const [busy, set] = useState(false);
  const [error, fail] = useState<string>();
  async function ask(input: SyncRequest) {
    if (busy) return;
    set(true);
    fail(undefined);
    const failed = { ok: false as const, text: "Hub couldn't do that. Try again." };
    const went = await doSync(input).catch(() => failed);
    set(false);
    if (!went.ok) fail(went.text);
  }
  return { busy, error, ask };
}

/** Until Hub has asked the server a second time, so that a moment without a network says nothing. */
const goneMs = 50_000;
/**
 * That the server doesn't answer or only with errors, once that has lasted, or that the limit of the
 * day is used up.
 */
function useUnanswered(status: SyncStatus) {
  const now = useNow();
  const isGone = isUnanswered(status);
  const [lasts, set] = useState(false);
  useEffect(() => {
    if (!isGone) return;
    const timer = setTimeout(() => set(true), goneMs);
    return () => {
      clearTimeout(timer);
      set(false);
    };
  }, [isGone]);
  return isGone && !lasts ? undefined : unansweredNote(status, now);
}

/**
 * In the frame of every page: that the projects that sync can't be changed now, and what the owner
 * has to do before they are the same everywhere.
 */
export function SyncNote({ openSync }: { openSync: () => void }) {
  const status = useSync();
  const { busy, error, ask } = useAsk();
  const text = syncNote(status);
  const unsent = unsentNote(status);
  const unsaved = unsavedNote(status);
  const unreached = unreachedNote(status);
  const unconfirmed = unconfirmedNote(status);
  const unanswered = useUnanswered(status);
  return (
    <>
      {unanswered && <p className="alone">{unanswered}</p>}
      {text && (
        <>
          <p>
            {text}
            {error && ` ${error}`}
          </p>
          <div className="actions">
            <button
              type="button"
              className="primary"
              aria-disabled={busy || undefined}
              onClick={firstClick(() => (status.out ? openSync() : void ask({ type: "lists" })))}
            >
              {status.out ? "Open Settings" : "Choose the lists…"}
            </button>
          </div>
        </>
      )}
      {unsent && <p className="alone">{unsent}</p>}
      {unreached && <p className={unconfirmed && "alone"}>{unreached}</p>}
      {unconfirmed && <p>{unconfirmed}</p>}
      {(unreached || unconfirmed) && (
        <div className="actions">
          <button type="button" className="primary" onClick={openSync}>
            Open Settings
          </button>
        </div>
      )}
      {unsaved && <p className="alone">{unsaved}</p>}
    </>
  );
}

/** The projects that only the owner's other computers have, below the ones that are here. */
export function OnOtherComputers() {
  const { others } = useSync();
  if (!others.length) return null;
  return (
    <section className="sync-others" aria-labelledby="sync-others">
      <h2 id="sync-others">On your other computers</h2>
      <ul>
        {others.map((one) => (
          <Other key={one.id} one={one} />
        ))}
      </ul>
    </section>
  );
}
function Other({ one }: { one: Elsewhere }) {
  const { busy, error, ask } = useAsk();
  const words = elsewhereWords(one);
  const goes = busy || one.percent !== undefined;
  return (
    <li>
      <span>
        {one.key && <span className="key">{one.key}</span>} <bdi>{one.title}</bdi>
        {words && (
          <small>
            <Named text={words} name={one.computer} />
          </small>
        )}
      </span>
      <HowFar percent={one.percent} label={`Getting ${one.title}`} />
      <button
        type="button"
        className="soft"
        aria-disabled={goes || undefined}
        aria-label={`${goes ? "Getting" : "Get"} a copy of ${one.title}`}
        onClick={firstClick(() => {
          if (!goes) void ask({ type: "bring", projectId: one.id });
        })}
      >
        {goes ? "Getting it…" : "Get a copy"}
      </button>
      {error && <p role="alert">{error}</p>}
    </li>
  );
}

/** Under the menu of a project: what agents here leave alone since it comes from the cloud. */
export function CloudLine({ project }: { project: Project }) {
  const { busy, error, ask } = useAsk();
  const text = useSyncOf(project.id) && cloudWaits(project);
  if (!text) return null;
  return (
    <div className="sync-line" data-is="calm">
      <Cloud size={17} aria-hidden="true" />
      <p>
        {text}
        {error && <span role="alert"> {error}</span>}
      </p>
      <button
        type="button"
        className="soft"
        aria-disabled={busy || undefined}
        onClick={firstClick(() => void ask({ type: "allow", projectId: project.id }))}
      >
        Allow all…
      </button>
    </div>
  );
}

/**
 * On an issue that comes from the cloud: whether agents here may do it. The page of an issue says
 * that they may in its Details `only`, and what waits for the owner above its description.
 */
export function FromCloud({
  project,
  item,
  only,
}: {
  project: Project;
  item: Item;
  only?: "shut" | "open";
}) {
  const { busy, error, ask } = useAsk();
  const said = useSyncOf(project.id) && cloudSays(project, item);
  if (!said || (only && said.shut !== (only === "shut"))) return null;
  const seen = { id: item.id, seen: project.revision };
  return (
    <div className="from-cloud panel-card">
      <b>{cloudBox.title}</b>
      <small>{said.line}</small>
      {said.shut && (
        <button
          type="button"
          className="soft"
          aria-disabled={busy || undefined}
          onClick={firstClick(() => void ask({ type: "allow", projectId: project.id, item: seen }))}
        >
          {cloudBox.allow}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

/** For a whole project: whether agents here do what comes from the cloud, or the owner is asked. */
export function CloudChoice({ project }: { project: Project }) {
  const sync = useSyncOf(project.id);
  const { busy, error, ask } = useAsk();
  if (!sync) return null;
  const about = { projectId: project.id };
  return (
    <>
      <select
        className="cloud-choice"
        aria-label={cloudBox.choice}
        value={sync.cloudWork ? "yes" : "ask"}
        disabled={busy}
        onChange={(e) =>
          void ask({ type: e.target.value === "yes" ? "allow" : "askFirst", ...about })
        }
      >
        <option value="ask">{cloudBox.ask}</option>
        <option value="yes">{cloudBox.yes}</option>
      </select>
      {error && <small role="alert">{error}</small>}
    </>
  );
}
/** Whether the page of a project says that at all: once it syncs. */
export const useCloudChoice = (projectId: string) => {
  const sync = useSyncOf(projectId);
  return !!sync && sync.state.is !== "off";
};
