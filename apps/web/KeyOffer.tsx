import { KeyRound } from "lucide-react";
import { useContext, useEffect, useId, useState } from "react";
import type { Project } from "../../packages/contracts";
import { isGood } from "../../packages/core/cloudKeys";
import { withoutCode } from "../../packages/core/codeInName";
import { named, serverWords } from "../../packages/core/joined";
import { nameList } from "../../packages/core/runningWork";
import { focusPlace } from "./answerFocus";
import { askServer } from "./catalog";
import { firstClick } from "./press";
import { useOffered, useSyncOf } from "./syncing";
import { ServerNow } from "./useServer";
import "./projectTop.css";

/**
 * Once a project that the owner just began to sync is on the server: which of the agents in the cloud
 * that have a key get it too (PH-181). It's one step, and "Not now" is as good an answer.
 */
export function KeyOffer({ project }: { project: Project }) {
  const id = useId();
  const server = useContext(ServerNow);
  const [offered, over] = useOffered(project.id);
  const isThere = useSyncOf(project.id)?.state.is === "current";
  const [picked, pick] = useState<readonly string[]>([]);
  const [busy, set] = useState(false);
  const [error, fail] = useState<string>();
  const [said, say] = useState("");
  const at = server?.state?.at;
  // An older server can't do it, and the owner has nothing to decide.
  const can = at?.state === "joined" && at.changes !== undefined;
  const keys =
    offered && isThere && can
      ? at.agents.filter((one) => isGood(one, Date.now()) && !one.projects.includes(project.id))
      : [];
  const [only, ...others] = keys;
  const none = offered && isThere && at?.state === "joined" && !only;
  useEffect(() => {
    if (none) over();
  }, [none, over]);
  if (!offered && !said) return null;
  const chosen = others.length ? keys.filter((one) => picked.includes(one.id)) : keys;
  const text = !only
    ? ""
    : others.length
      ? "Which agents in the cloud should get access to it?"
      : `Should ${named(only.name)} get access to it?`;
  async function give() {
    if (busy || !chosen.length) return;
    set(true);
    fail(undefined);
    try {
      const ids = chosen.map((one) => one.id);
      const next = await askServer({
        ...{ type: "changeKeys", keys: ids, add: [project.id], remove: [] },
      });
      server?.set(next);
      const { at, stop, minutes } = next;
      const has =
        at.state === "joined" &&
        ids.every((id) =>
          at.agents.some((one) => one.id === id && one.projects.includes(project.id)),
        );
      if (stop) fail(serverWords(stop, minutes));
      else if (has) {
        say(`${nameList(chosen.map((one) => named(one.name)))} can get into this project now.`);
        over();
        focusPlace();
      }
    } catch {
      fail("That didn't work. Try again.");
    }
    set(false);
  }
  return (
    <>
      <p role="status" className="sr-only">
        {offered ? text && `This project is on your server now. ${text}` : said}
      </p>
      {only && (
        <fieldset className="sync-line key-offer" aria-labelledby={`${id}-text`}>
          <KeyRound size={17} aria-hidden="true" />
          <div>
            <p id={`${id}-text`}>
              <b>This project is on your server now.</b> {text}
            </p>
            {others.length > 0 &&
              keys.map((one) => (
                <label key={one.id}>
                  <input
                    type="checkbox"
                    checked={picked.includes(one.id)}
                    onChange={(event) =>
                      pick(
                        event.target.checked
                          ? [...picked, one.id]
                          : picked.filter((other) => other !== one.id),
                      )
                    }
                  />
                  <bdi>{withoutCode(one.name)}</bdi>
                </label>
              ))}
            {error && <p role="alert">{error}</p>}
          </div>
          <button
            type="button"
            className="soft"
            onClick={firstClick(() => {
              over();
              focusPlace();
            })}
          >
            Not now
          </button>
          <button
            type="button"
            className="primary"
            aria-disabled={busy || !chosen.length || undefined}
            onClick={firstClick(() => void give())}
          >
            Allow access…
          </button>
        </fieldset>
      )}
    </>
  );
}
