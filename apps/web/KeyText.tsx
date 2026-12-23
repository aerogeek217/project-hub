import { createContext, Fragment, useContext, useMemo, useRef } from "react";
import type { Project } from "../../packages/contracts";
import { type KnownItem, type KnownKey, keyParts, knownKeys } from "../../packages/core/keyText";
import { workspace } from "../../packages/core/work";

export type KeyPlace = {
  known: KnownKey;
  title: (at: KnownItem) => string | undefined;
  open: (at: KnownItem) => void;
};
/** The keys the catalog has, filled once by the frame. Without it every key stays text. */
export const Keys = createContext<KeyPlace | undefined>(undefined);

/** What the frame fills `Keys` with. It changes only with the catalog, so other renders draw no text again. */
export function useKeys(
  projects: Project[] | undefined,
  open: (p: Project, item: string) => void,
): KeyPlace {
  const latest = useRef(open);
  latest.current = open;
  return useMemo(() => {
    const byId = new Map((projects ?? []).map((p) => [p.id, p]));
    return {
      known: knownKeys(projects ?? []),
      title: ({ project, item }) => {
        const p = byId.get(project);
        return p && workspace(p).items.get(item)?.title;
      },
      open: ({ project, item }) => {
        const p = byId.get(project);
        if (p) latest.current(p, item);
      },
    };
  }, [projects]);
}

/**
 * Plain text in which each issue key the catalog has opens that issue (B127). All else in it stays
 * text, whoever wrote it. Never inside a button, a link or a label.
 */
export function KeyText({ text }: { text: string }) {
  const keys = useContext(Keys);
  const parts = useMemo(() => (keys ? keyParts(text, keys.known) : []), [text, keys]);
  if (!keys || !parts.some((part) => part.to)) return text;
  return parts.map(({ text: words, to }, i) =>
    to ? (
      <button
        key={i}
        type="button"
        className="key-link"
        data-nav={`key:${to.item}`}
        title={keys.title(to)}
        onClick={() => keys.open(to)}
      >
        {words}
      </button>
    ) : (
      <Fragment key={i}>{words}</Fragment>
    ),
  );
}
