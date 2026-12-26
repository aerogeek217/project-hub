import {
  createContext,
  type ReactNode,
  type Ref,
  type SyntheticEvent,
  useContext,
  useRef,
} from "react";
import { useKept } from "./DiscussionForm";

/** What the folds around are of, so that each is as the owner left it when they step back to it. */
export const FoldsOf = createContext("");

/** Where an issue has what is written about it, and the questions with choices (B150). */
export const talkFold = "Messages";
/** Where an issue has its plans, and the reviews it waits for. */
export const checksFold = "Questions and reviews";

/** Whether a fold is open, which stays as the owner left it, and the way to open it for them. */
export function useFold(name: string, start = false) {
  const [open, setOpen] = useKept(`fold:${useContext(FoldsOf)}:${name}`, start);
  const onToggle = (e: SyntheticEvent<HTMLDetailsElement>) => {
    if (e.target === e.currentTarget) setOpen(e.currentTarget.open);
  };
  return [{ open, onToggle }, setOpen] as const;
}

/** The same for what isn't a fold: undefined for as long as the owner has neither opened nor closed it. */
export const useOpens = (name: string) =>
  useKept<boolean | undefined>(`fold:${useContext(FoldsOf)}:${name}`, undefined);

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
  note?: ReactNode;
  start?: boolean;
  at?: Ref<HTMLDetailsElement>;
  children: ReactNode;
}) {
  const [fold] = useFold(name, start);
  const opened = useRef(fold.open);
  if (fold.open) opened.current = true;
  return (
    <details className="fold" data-fold={name} ref={at} {...fold}>
      <summary data-keeps>
        {name}
        {note && <span> ({note})</span>}
      </summary>
      {opened.current && <div className="fold-body">{children}</div>}
    </details>
  );
}
