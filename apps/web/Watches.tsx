import { useEffect, useState } from "react";
import type { Discovery, WatchRoot } from "../../packages/contracts/discovery";
import { discover } from "./catalog";
import { Help } from "./Help";

function summary(root: WatchRoot) {
  const last = root.last;
  if (!last) return "Not scanned yet";
  return [
    new Date(last.at).toLocaleString(),
    last.available ? `${last.count} new matches` : "Unavailable",
    last.limited ? "Scan limited" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
/**
 * Polls watched folders while Hub is open. Portfolio lists every watch; Now
 * shows only the ones with new matches (B58).
 */
export function Watch({ open, fresh }: { open: (id: string) => void; fresh?: boolean }) {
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
  const shown = fresh ? roots.filter((r) => r.last?.available && r.last.count > 0) : roots;
  return (
    <>
      {shown.map((r) => (
        <div className="actions watch-hint" key={r.location.id}>
          <small>
            Watching {r.location.path} · {summary(r)}
          </small>
          <button type="button" onClick={() => open(r.location.id)}>
            Review matches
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
          ? "Cancelled."
          : "Could not update watch. Check duplicate roots, folder access and exclusions.",
      );
    if (result.kind === "watches" && cmd.action === "configureWatch") say("Watch saved.");
    if (result.kind === "scan") await discover({ action: "discard" });
    const latest = result.kind === "watches" ? result : await discover({ action: "watches" });
    if (latest.kind === "watches") set(latest.roots);
    else say("Watch settings unavailable.");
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
            Hub scans while the portfolio is open. Review matches before importing. Use the folder
            menu during review to save or reset rules for each location.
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
                  Automatic scans
                </label>
                <label>
                  Interval in minutes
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
                Skip these folder names at any depth, one per line
                <textarea
                  name="exclude"
                  placeholder={"Archive\nCache"}
                  defaultValue={r.exclusions.join("\n")}
                />
              </label>
              <div className="actions">
                <button type="submit">Save watch</button>
                <button type="button" onClick={() => review(id)}>
                  Rescan and review
                </button>
                <button type="button" onClick={() => run({ action: "unwatch", id })}>
                  Remove watch
                </button>
              </div>
            </form>
          </article>
        );
      })}
    </fieldset>
  );
}
