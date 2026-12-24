import { Sparkles } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { SuggestedDetails } from "../../packages/contracts/discovery";
import { clip } from "../../packages/core";
import { fieldNames } from "../../packages/core/projectFields";
import { failed, useAsked } from "./askedAI";
import { discover } from "./catalog";

/** The fields of the form that a suggestion can go into, as they show there. */
export type DetailName = "brief" | "nextAction" | "categories" | "tags";
const names: DetailName[] = ["brief", "nextAction", "categories", "tags"];
const labels = (text: string) => text.split(",").flatMap((one) => one.trim() || []);
/** What is in the field once a suggestion is used. Labels join those that are there already. */
function joined(name: DetailName, now: string, suggested: string) {
  if (name !== "categories" && name !== "tags") return suggested;
  const there = labels(now);
  const has = new Set(there.map((one) => one.toLowerCase()));
  return [...there, ...labels(suggested).filter((one) => !has.has(one.toLowerCase()))].join(", ");
}

/**
 * "Suggest details" (B146), in a project's form. Main shows the owner everything before it goes out.
 * What comes back stands beside the form until they put it into a field, and nothing is saved then
 * either: that is what the form's own button is for.
 */
export function SuggestDetails({
  projectId,
  folder,
  title,
  read,
  write,
}: {
  projectId?: string | undefined;
  /** The folder a new project starts from. */
  folder?: string | undefined;
  title: string;
  read: (name: DetailName) => string;
  write: (name: DetailName, value: string) => void;
}) {
  const id = useId();
  const { from, here, look } = useAsked("details");
  const [busy, wait] = useState(false);
  const [said, say] = useState("");
  const [found, show] = useState<{ from: string; details: SuggestedDetails }>();
  /** What was in the field before, for each suggestion in use, and what is in it since. */
  const [used, use] = useState<Partial<Record<DetailName, { was: string; now: string }>>>({});
  const first = useRef<HTMLButtonElement>(null);
  if (!from && !said && !found) return null;
  async function ask() {
    if (busy || !from || !title.trim()) return;
    wait(true);
    say("");
    const result = await discover({
      action: "details",
      ...(projectId ? { projectId } : {}),
      ...(folder ? { folder } : {}),
      title: clip(title.trim(), 160).trim(),
      brief: clip(read("brief").trim(), 1000),
      nextAction: clip(read("nextAction").trim(), 1000),
    });
    if (!here.current) return;
    wait(false);
    if (result.kind === "details") {
      const { details } = result;
      const something = names.some((name) => details[name].length);
      if (something) {
        use({});
        show({ from, details });
      } else say(`${from} couldn't tell anything from that. Write a line about it and try again.`);
      return;
    }
    const reason = result.kind === "error" ? result.reason : "invalid";
    say(
      reason === "cancelled"
        ? "Nothing was sent."
        : failed(from, reason, "nothing that Hub can use. Try again, or fill it in yourself"),
    );
    look(reason);
  }
  const rows = names.flatMap((name) => {
    const value = found?.details[name];
    const text = typeof value === "string" ? value : value?.join(", ");
    return text ? [{ name, text }] : [];
  });
  function put(some: typeof rows) {
    const next = { ...used };
    for (const { name, text } of some) {
      if (next[name]) continue;
      const was = read(name);
      const now = joined(name, was, text);
      write(name, now);
      next[name] = { was, now };
    }
    use(next);
  }
  function undo(name: DetailName) {
    const one = used[name];
    if (!one) return;
    // What they changed since is theirs, so it stays.
    if (read(name) === one.now) {
      write(name, one.was);
      use({ ...used, [name]: undefined });
    } else say(`You changed “${fieldNames[name]}” since then, so it stays as it is.`);
  }
  const waiting = rows.filter(({ name }) => !used[name]);
  return (
    <div className="suggest-details">
      <div className="suggest">
        {from && (
          <button
            type="button"
            className="soft"
            ref={first}
            aria-disabled={busy || !title.trim() || undefined}
            aria-describedby={`${id}-says`}
            onClick={() => void ask()}
          >
            <Sparkles size={15} aria-hidden="true" />
            {found ? "Suggest again" : "Suggest details"}
          </button>
        )}
        <span id={`${id}-says`} role="status">
          {busy
            ? `Asking ${from}…`
            : said ||
              (found
                ? `${found.from} made suggestions. Nothing is saved until you save the project.`
                : title.trim()
                  ? `Hub shows you what it sends to ${from} first.`
                  : "Give your project a title first.")}
        </span>
      </div>
      {found && (
        <section aria-label={`Suggested by ${found.from}`}>
          <dl>
            {rows.map(({ name, text }) => {
              const does = used[name]
                ? "Undo"
                : name === "categories" || name === "tags"
                  ? "Add"
                  : read(name).trim()
                    ? "Replace mine"
                    : "Use this";
              return (
                <div key={name}>
                  <dt>{fieldNames[name]}</dt>
                  <dd>
                    <bdi>{text}</bdi>
                    <button
                      type="button"
                      className="text-link"
                      aria-label={`${does}: ${fieldNames[name]}`}
                      onClick={() => (used[name] ? undo(name) : put([{ name, text }]))}
                    >
                      {does}
                    </button>
                  </dd>
                </div>
              );
            })}
          </dl>
          <div className="actions">
            {waiting.length > 1 && (
              <button type="button" className="soft" onClick={() => put(waiting)}>
                Use {waiting.length === rows.length ? "all of it" : "the rest"}
              </button>
            )}
            <button
              type="button"
              className="text-link"
              onClick={() => {
                show(undefined);
                say("");
                first.current?.focus();
              }}
            >
              Close the suggestions
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
