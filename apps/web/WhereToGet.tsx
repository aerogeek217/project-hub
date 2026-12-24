import { useState } from "react";
import type { Project } from "../../packages/contracts";
import type { PlaceRequest, PlaceResult } from "../../packages/contracts/places";
import { type Place, placesIn } from "../../packages/core/places";
import type { Request } from "../../packages/core/requests";
import { canOpen, openPlace } from "./catalog";
import { copyText } from "./copy";
import { firstClick } from "./press";

const folder = /Mac/.test(navigator.platform) ? "Finder" : "folder";
const problems: Record<NonNullable<PlaceResult["problem"]>, string> = {
  gone: "There's nothing there any more. The agent may have moved it, or worked on another computer.",
  kind: "Hub opens only web pages, PDFs and pictures. You can open this one from its folder.",
  elsewhere: "That isn't a place on this computer.",
  failed: `Your computer couldn't open it. Try Show in ${folder}.`,
};
const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/**
 * Where to get an agent's work: its own words to read, select and copy, and for each file they
 * name, a way to open it, to see it in its folder and to copy only its path (B140, W24). A web
 * address stays text to copy.
 */
export function WhereToGet({
  project,
  request,
  text,
}: {
  project: Project;
  request: Request;
  text: string;
}) {
  const [said, say] = useState("");
  const places = placesIn(text);
  const ready = canOpen();
  const copy = (words: string) =>
    say(copyText(words) ? "Copied" : "Couldn't copy. Select the text instead.");
  const go = async (place: number, how: PlaceRequest["how"]) => {
    say("");
    const at = { projectId: project.id, request: request.id, place, how };
    const { problem } = await openPlace(at).catch((): PlaceResult => ({ problem: "failed" }));
    if (problem) say(problems[problem]);
  };
  const row = ({ path, kind }: Place, i: number) => (
    <div className="actions" key={path}>
      {ready && kind && (
        <button type="button" className="soft" onClick={firstClick(() => void go(i, "open"))}>
          <span>
            Open <bdi>{nameOf(path)}</bdi>
          </span>
        </button>
      )}
      {ready && (
        <button
          type="button"
          className="soft"
          aria-label={`Show ${nameOf(path)} in ${folder}`}
          onClick={firstClick(() => void go(i, "show"))}
        >
          Show in {folder}
        </button>
      )}
      <button
        type="button"
        className="soft"
        aria-label={`Copy the path of ${nameOf(path)}`}
        onClick={() => copy(path)}
      >
        Copy path
      </button>
      {!i && all}
    </div>
  );
  // When the text is only a path, copying that is copying all.
  const all = places[0]?.path !== text.trim() && (
    <button
      type="button"
      className="soft"
      aria-label="Copy where to get it"
      onClick={() => copy(text)}
    >
      {places.length ? "Copy all" : "Copy"}
    </button>
  );
  return (
    <div className="req-copy">
      <code>{text}</code>
      {places.length ? places.map(row) : all}
      <small role="status">{said}</small>
    </div>
  );
}
