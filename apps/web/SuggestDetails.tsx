import { Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { SuggestedDetails } from "../../packages/contracts/discovery";
import { clip } from "../../packages/core";
import { fieldNames } from "../../packages/core/projectFields";
import { labelsIn, swapLabels } from "../../packages/core/projectFolder";
import { failed, useAsked } from "./askedAI";
import { discover } from "./catalog";

/** The fields of the form that a suggestion can go into, as they show there. */
export type DetailName = "brief" | "nextAction" | "categories" | "tags";
const names: DetailName[] = ["brief", "nextAction", "categories", "tags"];
const texts = ["brief", "nextAction"] as const;
const lists = ["categories", "tags"] as const;
const isList = (name: DetailName) => name === "categories" || name === "tags";
/** What a suggestion did to a field, and the folder it came from, if it did. */
type Used = { name: DetailName; folder: string | undefined; was: string; now: string };
/** The labels it added. Those that were there before are none of its own. */
const added = ({ was, now }: Used) => {
  const had = new Set(labelsIn(was));
  return labelsIn(now).filter((one) => !had.has(one));
};

/**
 * "Suggest details" (B146), in a project's form. Main shows the owner everything before it goes out.
 * What comes back stands beside the form until they put it into a field, and nothing is saved then
 * either: that is what the form's own button is for.
 */
export function SuggestDetails({
  projectId,
  folder,
  chosen,
  title,
  read,
  write,
}: {
  projectId?: string | undefined;
  /** The folder a new project starts from. */
  folder?: string | undefined;
  /** The folder that is chosen in the form, whether or not the project can start from it. */
  chosen?: string | undefined;
  title: string;
  read: (name: DetailName) => string;
  write: (name: DetailName, value: string) => void;
}) {
  const id = useId();
  const { from, here, look } = useAsked("details");
  const [busy, wait] = useState(false);
  const [said, say] = useState("");
  const [found, show] = useState<{
    from: string;
    folder: string | undefined;
    details: SuggestedDetails;
  }>();
  /** The suggestions in use of those that show. */
  const [used, use] = useState<Partial<Record<DetailName, Used>>>({});
  /** All that are in use, also of earlier ones, in the order they were put in. */
  const all = useRef<Used[]>([]);
  const first = useRef<HTMLButtonElement>(null);
  /** Puts back what was there before these, where the owner hasn't changed it since. */
  function takeBack(some: readonly Used[]) {
    all.current = all.current.filter((one) => !some.includes(one));
    let back = false;
    for (const name of texts)
      for (const one of some.filter((one) => one.name === name).reverse())
        if (read(name) === one.now) {
          write(name, one.was);
          back = true;
        }
    for (const name of lists) {
      const there = read(name);
      const gone = some.filter((one) => one.name === name).flatMap(added);
      const now = swapLabels(there, gone);
      if (now === swapLabels(there, [])) continue;
      write(name, now);
      back = true;
    }
    return back;
  }
  /** Suggestions that are about a folder go with it, also those the owner put into the form (B145). */
  function letGo() {
    const gone = all.current.filter((one) => one.folder && one.folder !== chosen);
    const shows = found?.folder && found.folder !== chosen;
    if (!gone.length && !shows) return;
    takeBack(gone);
    if (shows) {
      show(undefined);
      use({});
    }
    say("Hub removed the suggestions, because they were for the previous folder.");
  }
  const at = useRef(chosen);
  useEffect(() => {
    if (at.current === chosen) return;
    at.current = chosen;
    letGo();
  });
  if (!from && !said && !found) return null;
  async function ask() {
    if (busy || !from || !title.trim()) return;
    wait(true);
    say("");
    const of = folder;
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
    if (of && at.current !== of)
      return say(
        "You changed the folder, so the suggestions no longer fit. Ask again if you like.",
      );
    if (result.kind === "details") {
      const { details } = result;
      const something = names.some((name) => details[name].length);
      if (something) {
        use({});
        show({ from, folder: of, details });
      } else say(`${from} needs more to go on. Write a line about the project and try again.`);
      return;
    }
    const reason = result.kind === "error" ? result.reason : "invalid";
    say(
      reason === "cancelled"
        ? "Nothing was sent."
        : failed(from, reason, "anything usable. Try again, or fill in the details yourself"),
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
      // Labels join those that are there already.
      const now = isList(name) ? swapLabels(was, [], labelsIn(text)) : text;
      write(name, now);
      const one = { name, folder: found?.folder, was, now };
      next[name] = one;
      all.current.push(one);
    }
    use(next);
  }
  function undo(name: DetailName) {
    const one = used[name];
    if (!one) return;
    // What they changed since is theirs, so it stays. It can also have changed nothing.
    if (takeBack([one]) || one.was === one.now) use({ ...used, [name]: undefined });
    else say(`You changed “${fieldNames[name]}” since then, so Hub didn't undo it.`);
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
                  ? `You'll see what goes to ${from} before Hub sends it.`
                  : "Give your project a title first.")}
        </span>
      </div>
      {found && (
        <section aria-label={`Suggested by ${found.from}`}>
          <dl>
            {rows.map(({ name, text }) => {
              const does = used[name]
                ? "Undo"
                : isList(name)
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
