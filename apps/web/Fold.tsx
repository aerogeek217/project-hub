import { createContext, type ReactNode, type Ref, useContext, useRef } from "react";
import { useKept } from "./DiscussionForm";

/** What the folds around are of, so that each is as the owner left it when they step back to it. */
export const FoldsOf = createContext("");

/** Where an issue has what was asked about it, and the checks it waits for. */
export const checksFold = "Questions and checks";

/** A part of the issue panel that stays closed until it is wanted (B127). It loads on first opening. */
export function Fold({
  name,
  note,
  start = false,
  at,
  children,
}: {
  name: string;
  /** What it says while closed, such as "2 of 3 done". */
  note?: string | undefined;
  start?: boolean;
  at?: Ref<HTMLDetailsElement>;
  children: ReactNode;
}) {
  const [open, setOpen] = useKept(`fold:${useContext(FoldsOf)}:${name}`, start);
  const opened = useRef(open);
  if (open) opened.current = true;
  return (
    <details
      className="fold"
      data-fold={name}
      ref={at}
      open={open}
      onToggle={(e) => {
        if (e.target === e.currentTarget) setOpen(e.currentTarget.open);
      }}
    >
      <summary>
        {name}
        {note && <span> ({note})</span>}
      </summary>
      {opened.current && <div className="fold-body">{children}</div>}
    </details>
  );
}
