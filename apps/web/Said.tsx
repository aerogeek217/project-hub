import { Fragment, type ReactNode } from "react";

/**
 * Text that may run right to left beside Hub's own, such as an agent's name or
 * a title. Each stands in its own direction, so it can't turn the words, the
 * numbers or the dots around it (B60).
 */

/** Facts in a row: a key, a title, a name, a time. */
export function Parts({ parts }: { parts: ReactNode[] }) {
  return parts
    .filter((part) => !!part)
    .map((part, i) => (
      <Fragment key={i}>
        {i > 0 && " · "}
        <bdi>{part}</bdi>
      </Fragment>
    ));
}

/** A sentence of Hub's with someone else's text in it, which stands in “ ” (`quoted`). */
export function Said({ text }: { text: string }) {
  return text.split(/(“[^”]*”)/).map((part, i) => (i % 2 ? <bdi key={i}>{part}</bdi> : part));
}
