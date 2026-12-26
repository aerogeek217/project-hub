import { type ComponentProps, type RefObject, useEffect, useId, useRef } from "react";
import { overWords } from "../../packages/core/report";

type Limited = {
  label: string;
  value: string;
  most: number;
  /** What the button of the form does with it. */
  to?: "save" | "send";
};
/**
 * What a field with a limit says once it has more than that, and by what ID. It can't be saved
 * then, and nothing of it is cut (B91).
 */
function useOver(
  field: RefObject<HTMLInputElement | HTMLTextAreaElement | null>,
  { value, most }: Pick<Limited, "value" | "most">,
  to: "save" | "send",
) {
  const id = useId();
  const said = overWords(value.trim().length - most, to);
  // The browser stops the form then, and leads to the field.
  useEffect(() => field.current?.setCustomValidity(said ?? ""), [field, said]);
  const over = said && (
    <p id={id} role="status">
      {said}
    </p>
  );
  return [said && id, over] as const;
}
/** A field for a longer text. */
export function LongText({
  label,
  value,
  most,
  to = "save",
  box,
  ...rest
}: Omit<ComponentProps<"textarea">, "ref" | "maxLength"> &
  Limited & { box?: RefObject<HTMLTextAreaElement | null> }) {
  const own = useRef<HTMLTextAreaElement>(null);
  const field = box ?? own;
  const [id, over] = useOver(field, { value, most }, to);
  return (
    <>
      <label>
        {label}
        <textarea ref={field} value={value} aria-describedby={id} {...rest} />
      </label>
      {over}
    </>
  );
}
/** A field for one line. */
export function LongLine({
  label,
  value,
  most,
  to = "save",
  ...rest
}: Omit<ComponentProps<"input">, "ref" | "maxLength"> & Limited) {
  const field = useRef<HTMLInputElement>(null);
  const [id, over] = useOver(field, { value, most }, to);
  return (
    <>
      <label>
        {label}
        <input ref={field} value={value} aria-describedby={id} {...rest} />
      </label>
      {over}
    </>
  );
}
