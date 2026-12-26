import { createContext, type FormEvent, type ReactNode, type RefObject, useContext } from "react";
import { createPortal } from "react-dom";

/**
 * Where the parts of a pane go on the Inbox (B126, W22): the answer in a bar that stays, and what
 * the owner doesn't need for it in one fold. A pane that is also part of another page, such as an
 * item's panel, has neither, and draws the same parts one below the other.
 */
export type Slots = { bar: HTMLElement; more: HTMLElement };
export const Slots = createContext<Slots | undefined>(undefined);
/** The places of the Inbox, or nothing on any other page. */
export const useSlots = () => useContext(Slots);

/**
 * Whether what is drawn is part of the sheet of an issue (B181), which has said its title and where
 * it stands already.
 */
export const InSheet = createContext(false);
export const useInSheet = () => useContext(InSheet);

/** What belongs to the answer. */
export function InBar({ children }: { children: ReactNode }) {
  const slots = useSlots();
  return slots ? createPortal(children, slots.bar) : children;
}
/** What goes into the fold "More about this". */
export function More({ children }: { children: ReactNode }) {
  const slots = useSlots();
  return slots ? createPortal(children, slots.more) : children;
}

/**
 * The form of an answer. On the Inbox only the buttons and what they need are in the bar, and
 * what is read or ticked first, `above`, stays in the pane. Elsewhere all of it is one form.
 */
export function AnswerForm({
  id,
  box,
  className = "req-form",
  page,
  above,
  below,
  submit,
  children,
}: {
  id?: string;
  /** What is around all of it, or around `above` on the Inbox. */
  box?: RefObject<HTMLElement | null>;
  className?: string;
  /** Whether it is a page of its own, for its style. */
  page?: boolean | undefined;
  above?: ReactNode;
  below?: ReactNode;
  submit: () => void;
  children: ReactNode;
}) {
  const slots = useSlots();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit();
  };
  if (!slots)
    return (
      <form
        id={id}
        className={className}
        data-page={page || undefined}
        ref={box as RefObject<HTMLFormElement | null> | undefined}
        onSubmit={onSubmit}
      >
        {above}
        {children}
        {below}
      </form>
    );
  return (
    <>
      {box ? (
        <div
          className={className}
          data-page={page || undefined}
          ref={box as RefObject<HTMLDivElement | null>}
        >
          {above}
        </div>
      ) : (
        above
      )}
      <InBar>
        <form id={id} className="req-form" onSubmit={onSubmit}>
          {children}
        </form>
      </InBar>
      {below}
    </>
  );
}
