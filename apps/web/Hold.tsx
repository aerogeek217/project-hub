import type { holdText } from "../../packages/core/focus";

/**
 * How held work reads in a row, everywhere the same (B60, B70): "On hold", or in
 * amber "Waiting on you · decision" when an agent's question holds it. `dot`
 * puts it after other words.
 */
export function HoldMark({
  hold,
  title,
  dot = true,
}: {
  hold: ReturnType<typeof holdText>;
  /** The reason or the question, on hover. */
  title?: string;
  dot?: boolean;
}) {
  if (!hold) return null;
  return (
    <span className="hold-mark" data-tone={hold.wait ? "wait" : undefined} title={title}>
      {dot && " · "}
      {hold.text}
    </span>
  );
}
