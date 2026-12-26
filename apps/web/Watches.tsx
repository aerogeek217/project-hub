import { useEffect, useState } from "react";
import type { Discovery, WatchRoot } from "../../packages/contracts/discovery";
import { atTime } from "../../packages/core/dates";
import { discover } from "./catalog";
import { Help } from "./Help";

function summary(root: WatchRoot) {
  const last = root.last;
  if (!last) return "Hub hasn't looked through it yet.";
  const at = atTime(last.at);
  if (!last.available) return `Hub couldn't open it ${at}.`;
  const count = `${last.count} new ${last.count === 1 ? "folder" : "folders"} that may be a project`;
  return `${last.count ? count : "Nothing new"} ${at}.${last.limited ? " There's more in it than Hub can look through at once." : ""}`;
}
/** Polls watched folders while Hub is open, and lists them on Projects with their new matches. */
export function Watch({ open }: { open: (id: string) => void }) {
  const [roots, set] = useState<WatchRoot[]>([]);
  useEffect(() => {
    let active = true;
    let timer: number;
    async function poll() {
      const result = await discover({ action: "watches" });
      if (!active) return;
      if (result.kind === "watches") {
        const watched = result.roots.filter((r) => r.enabled);
        set(watched);
        for (const r of watched) {
          if (!active) return;
          if (r.last && Date.now() - Date.parse(r.last.at) < r.minutes * 60000) continue;
          await discover({ action: "poll", id: r.location.id });
        }
        if (active && watched.length) {
          const fresh = await discover({ action: "watches" });
          if (active && fresh.kind === "watches") set(fresh.roots.filter((r) => r.enabled));
        }
      }
      if (active) timer = window.setTimeout(poll, 30000);
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);
  return (
    <>
      {roots.map((r) => (
        <div className="actions watch-hint" key={r.location.id}>
          <small>
            Hub watches {r.location.path}. {summary(r)}
          </small>
          <button type="button" onClick={() => open(r.location.id)}>
            Look at them
          </button>
        </div>
      ))}
    </>
  );
}
export function WatchSettings({ review }: { review: (id: string) => void }) {
  const [roots, set] = useState<WatchRoot[]>([]);
  const [message, say] = useState("");
  const [busy, wait] = useState(false);
  async function run(cmd: Discovery) {
    wait(true);
    say("");
    const result = await discover(cmd);
    if (result.kind === "error")
      say(
        result.reason === "cancelled"
          ? "Nothing was changed."
          : "Hub couldn't change this. Check that it can open the folder, that you don't watch it already, and which names to skip.",
      );
    if (result.kind === "watches" && cmd.action === "configureWatch") say("Saved.");
    if (result.kind === "scan") await discover({ action: "discard" });
    const latest = result.kind === "watches" ? result : await discover({ action: "watches" });
    if (latest.kind === "watches") set(latest.roots);
    else say("Hub couldn't read which folders you watch. Close this, then open it again.");
    wait(false);
  }
  useEffect(() => {
    void run({ action: "watches" });
  }, []);
  return (
    <fieldset className="workspace-body reading" disabled={busy}>
      <div className="row">
        <h3>
          Watched folders{" "}
          <Help label="About watched folders">
            While Hub is open, it looks through these folders for new projects, and you choose which
            ones to add. When you tell Hub what a folder is, it can remember that for next time.
          </Help>
        </h3>
        <button className="soft" type="button" onClick={() => run({ action: "watch" })}>
          Add folder
        </button>
      </div>

      <small role="status">{busy ? "Checking…" : message}</small>
      {roots.map((r) => {
        const id = r.location.id;
        return (
          <article key={JSON.stringify(r)}>
            <form
              data-fields
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                void run({
                  action: "configureWatch",
                  id,
                  enabled: data.has("enabled"),
                  minutes: Number(data.get("minutes")),
                  exclusions: String(data.get("exclude"))
                    .split("\n")
                    .map((v) => v.trim())
                    .filter(Boolean),
                });
              }}
            >
              <b>{r.location.path}</b>
              <small>{summary(r)}</small>
              <div className="pair">
                <label className="gate">
                  <input type="checkbox" name="enabled" defaultChecked={r.enabled} />
                  Look through it by itself
                </label>
                <label>
                  Every how many minutes
                  <input
                    type="number"
                    name="minutes"
                    min={1}
                    max={1440}
                    required
                    defaultValue={r.minutes}
                  />
                </label>
              </div>
              <label>
                Folders to skip wherever they are, one name on each line
                <textarea
                  name="exclude"
                  placeholder={"Archive\nCache"}
                  defaultValue={r.exclusions.join("\n")}
                />
              </label>
              <div className="actions">
                <button type="submit">Save</button>
                <button type="button" onClick={() => review(id)}>
                  Look through it now
                </button>
                <button type="button" onClick={() => run({ action: "unwatch", id })}>
                  Stop watching
                </button>
              </div>
            </form>
          </article>
        );
      })}
    </fieldset>
  );
}
