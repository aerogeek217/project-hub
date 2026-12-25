import { type ComponentProps, type RefObject, useEffect, useId, useRef } from "react";
import { overWords } from "../../packages/core/report";

/**
 * A field for a longer text with a limit. Text over that says by how much and can't be saved, and
 * nothing of it is cut (B91).
 */
export function LongText({
  label,
  value,
  most,
  to = "save",
  box,
  ...rest
}: Omit<ComponentProps<"textarea">, "ref" | "maxLength"> & {
  label: string;
  value: string;
  most: number;
  /** What the button of the form does with it. */
  to?: "save" | "send";
  box?: RefObject<HTMLTextAreaElement | null>;
}) {
  const own = useRef<HTMLTextAreaElement>(null);
  const field = box ?? own;
  const id = useId();
  const said = overWords(value.trim().length - most, to);
  // The browser stops the form then, and leads to the field.
  useEffect(() => field.current?.setCustomValidity(said ?? ""), [field, said]);
  return (
    <>
      <label>
        {label}
        <textarea ref={field} value={value} aria-describedby={said && id} {...rest} />
      </label>
      {said && (
        <p id={id} role="status">
          {said}
        </p>
      )}
    </>
  );
}
