import { type ReactNode, useId, useState } from "react";
import type { Project } from "../../packages/contracts";
import { adviceAsks, adviceReasons, advices, adviceTitle } from "../../packages/core/advice";
import { anywayWords } from "../../packages/core/answerNames";
import { workspace } from "../../packages/core/work";
import { PlainText } from "./Requests";
import { Named } from "./Said";
import { SureDialog } from "./SureDialog";

/**
 * What a reviewer who handed work to the owner says against approving it (PH-80). It stands above
 * what the worker wrote, and approving it all the same asks once more. It never stops them.
 */

const adviceOn = (project: Project, items: readonly string[]) =>
  [...new Set(items)].flatMap((id) => {
    const all = advices(project, id);
    return all.length ? [{ id, all }] : [];
  });

/** In a box above the text. `name` says which work it is about, where a page has several. */
export function Against({
  project,
  items,
  name,
}: {
  project: Project;
  items: readonly string[];
  name?: (id: string) => string;
}) {
  const id = useId();
  return adviceOn(project, items).map(({ id: item, all }) => {
    const closed = workspace(project).items.get(item)?.stage === "Done";
    const title = adviceTitle(all, closed, name?.(item));
    return (
      <section className="asks-first" key={item} aria-labelledby={`${id}-${item}`} data-against>
        <h3 id={`${id}-${item}`}>
          <Named text={title} name={all.map(({ by }) => by)} />
        </h3>
        {adviceReasons(all).map((reason) => (
          <PlainText key={reason} text={reason} />
        ))}
      </section>
    );
  });
}

/**
 * What asks once more before some work is approved. `first` goes on at once where nobody advised
 * against it, and `asking` is the question, to put anywhere on the page.
 */
export function useAgainst(
  project: Project,
  items: readonly string[],
  name?: (id: string) => string,
): { first: (go: () => void) => void; asking: ReactNode } {
  // It keeps asking about what they pressed it for, also when that is over in the meantime.
  const [then, ask] = useState<{ go: () => void; words: ReturnType<typeof adviceAsks> }>();
  return {
    first(go) {
      const all = adviceOn(project, items);
      if (!all.length) return go();
      ask({ go, words: adviceAsks(all.map((one) => ({ all: one.all, name: name?.(one.id) }))) });
    },
    asking: then && (
      <SureDialog
        {...then.words}
        yes={anywayWords.approve()}
        no="Don't approve"
        answer={(sure) => {
          ask(undefined);
          if (sure) then.go();
        }}
      />
    ),
  };
}
