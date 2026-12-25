import { Folder } from "lucide-react";
import { type RefObject, useEffect, useRef } from "react";
import type { ChosenFolder } from "../../packages/contracts/projects";
import { folderIs, heldWords } from "../../packages/core/projectFolder";
import { quoted } from "../../packages/core/requests";
import { Said } from "./Said";

/**
 * The folder a new project starts from (B145, W27): the way to choose one, which it is, or who has
 * it already. Hub only reads it, and the project gets it with everything else as it is created.
 */
export function FolderStart({
  folder,
  fresh,
  problem,
  busy,
  asks,
  choose,
  drop,
  open,
  putBack,
  startFresh,
}: {
  folder: ChosenFolder | undefined;
  /** The owner starts a new project with the folder of one they removed. */
  fresh: boolean;
  /** Why another folder couldn't be used, or this one's project not put back. */
  problem: string;
  busy: boolean;
  /** The first thing to press where Hub asks about the folder, for Create project to lead to. */
  asks: RefObject<HTMLButtonElement | null>;
  choose: () => void;
  drop: () => void;
  open: (projectId: string) => void;
  putBack: (projectId: string, title: string) => void;
  startFresh: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const had = useRef<string>(undefined);
  const is = folder && folderIs(folder);
  const state = !is ? "none" : is === "free" || (is === "removed" && fresh) ? "used" : is;
  const shown = `${state} ${folder?.id ?? ""}`;
  /** What the owner pressed here, until Hub is done with it. */
  const pressed = useRef<Element | null>(null);
  useEffect(() => {
    // Nothing can have the focus while Hub is at it.
    if (busy) return;
    const before = had.current;
    had.current = shown;
    const from = pressed.current;
    pressed.current = null;
    if (before === undefined) return;
    // What they pressed is gone, so they are taken to what came in its place, or to the title that
    // Hub filled in.
    if (before !== shown) {
      const title = box.current?.closest("form")?.querySelector<HTMLElement>("input[required]");
      if (state === "used") title?.focus();
      else (asks.current ?? box.current?.querySelector("button"))?.focus();
    } else if (from?.isConnected) (from as HTMLElement).focus();
  }, [shown, busy]);
  const find = () => {
    pressed.current = document.activeElement;
    choose();
  };
  const another = (
    <button type="button" className="text-link" disabled={busy} onClick={find}>
      Choose another folder
    </button>
  );
  // Right under the button they pressed, since the form is longer than the window (W27).
  const wrong = problem && (
    <p role="alert" className="folder-problem">
      <Said text={problem} />
    </p>
  );
  if (!folder || state === "none")
    return (
      <div className="folder-start" ref={box}>
        <button type="button" className="soft" disabled={busy} onClick={find}>
          <Folder size={16} aria-hidden="true" /> Start from a folder on this computer
        </button>
        {wrong}
      </div>
    );
  const path = (
    <p className="folder-path">
      <Folder size={16} aria-hidden="true" /> <bdi>{folder.path}</bdi>
    </p>
  );
  if (state === "used")
    return (
      <section className="folder-start" aria-label="The project's folder" ref={box}>
        {path}
        <small>Hub links this folder to the project, and changes nothing in it.</small>
        <div className="actions">
          <button type="button" className="text-link" disabled={busy} onClick={drop}>
            Don't use it
          </button>
          {another}
        </div>
        {wrong}
      </section>
    );
  return (
    <section className="folder-start" aria-label="The project's folder" ref={box} data-asks>
      {path}
      <p role="alert">
        <Said text={heldWords(folder)} />
      </p>
      <div className="actions">
        {folder.holders.map(({ id, title }, i) => {
          const name = quoted(title, 40);
          return (
            <button
              type="button"
              key={id}
              className="soft"
              ref={i ? undefined : asks}
              disabled={busy}
              onClick={() => (state === "held" ? open(id) : putBack(id, title))}
            >
              <span>
                <Said text={state === "held" ? `Open ${name}` : `Put ${name} back`} />
              </span>
            </button>
          );
        })}
        {state === "removed" && (
          <button type="button" className="soft" disabled={busy} onClick={startFresh}>
            Start a new project with it
          </button>
        )}
        {another}
        {state === "removed" && (
          <button type="button" className="text-link" disabled={busy} onClick={drop}>
            Don't use it
          </button>
        )}
      </div>
      {wrong}
    </section>
  );
}
