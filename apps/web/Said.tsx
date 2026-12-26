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
        {i > 0 && ", "}
        <bdi>{part}</bdi>
      </Fragment>
    ));
}

/** A sentence of Hub's with someone else's text in it, which stands in “ ” (`quoted`). */
export function Said({ text }: { text: string }) {
  return text.split(/(“[^”]*”)/).map((part, i) => (i % 2 ? <bdi key={i}>{part}</bdi> : part));
}

/**
 * The same with an agent's name in it, which stands in its own direction as well (B64). A title
 * can come before that: then `name` has both, in their order. One in quotation marks is part of
 * what stands in them.
 */
export function Named({
  text,
  name,
}: {
  text: string;
  name?: string | readonly string[] | undefined;
}) {
  const [first, ...rest] = typeof name === "string" ? [name] : (name ?? []);
  const outside = text.replace(/“[^”]*”/g, (quote) => " ".repeat(quote.length));
  const at = first ? outside.indexOf(first) : -1;
  if (!first || at < 0) return <Said text={text} />;
  return (
    <>
      <Said text={text.slice(0, at)} />
      <bdi>{first}</bdi>
      <Named text={text.slice(at + first.length)} name={rest} />
    </>
  );
}
/** Above what an agent wrote, where the line that names it stands somewhere else (B181). */
export const Wrote = ({ by }: { by: string }) => (
  <p className="dim">
    <Named text={`${by} wrote:`} name={by} />
  </p>
);
