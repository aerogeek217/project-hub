import { useEffect, useState } from "react";
import type { Note } from "../../packages/contracts/work";
import { startOf } from "../../packages/core/notes";
import { readNotes } from "./catalog";

type Row = { revision: number; note?: Note | undefined };
const lost = "(Hub couldn't read the rest of this note.)";
/**
 * The notes of these entries of a project, whole. Of a long one the page has only the start, so it
 * asks for the rest once the note shows, and until then the start is there (B160).
 */
export function useNotes(projectId: string, rows: readonly Row[]) {
  const [read, setRead] = useState<ReadonlyMap<string, string>>(new Map());
  const [failed, setFailed] = useState("");
  const at = (revision: number) => `${projectId}:${revision}`;
  const cut = rows.filter(({ note }) => typeof note === "object");
  const asked = cut
    .map(({ revision }) => revision)
    .filter((revision) => !read.has(at(revision)))
    .join();
  useEffect(() => {
    if (!asked) return;
    let open = true;
    readNotes(projectId, asked.split(",").map(Number)).then(
      (notes) => {
        const came = [...notes].map(
          ([revision, note]) => [`${projectId}:${revision}`, note] as const,
        );
        if (!open) return;
        setRead((had) => new Map([...had, ...came]));
        // What isn't in the answer is as lost as with no answer, and is what is asked for then.
        const left = asked.split(",").filter((revision) => !notes.has(Number(revision)));
        if (left.length) setFailed(`${projectId}:${left.join()}`);
      },
      () => open && setFailed(`${projectId}:${asked}`),
    );
    return () => {
      open = false;
    };
  }, [projectId, asked]);
  const noRest = !!asked && failed === `${projectId}:${asked}`;
  return ({ revision, note }: Row): string | undefined =>
    typeof note === "object"
      ? (read.get(at(revision)) ?? `${startOf(note)}${noRest ? `\n\n${lost}` : ""}`)
      : note;
}
