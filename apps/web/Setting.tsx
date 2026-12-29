import { type ReactNode, useId } from "react";
import { Help } from "./Help";

/** One line in a list of settings (PH-97): what it is, how it is now, and the button that goes there. */
export function Setting({
  name,
  says,
  children,
}: {
  name: string;
  says?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <fieldset className="setting" aria-labelledby={id}>
      <div className="setting-line">
        <div className="setting-name">
          <b id={id}>{name}</b>
          {says && <p>{says}</p>}
        </div>
        {children}
      </div>
    </fieldset>
  );
}

/** The same for what is on or off, which counts at once. What it needs to work stands under it. */
export function Switch({
  name,
  says,
  help,
  on,
  disabled,
  set,
  children,
}: {
  name: string;
  says?: ReactNode;
  help?: { label: string; text: string };
  on: boolean;
  disabled: boolean;
  set: (on: boolean) => void;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <fieldset className="setting" aria-labelledby={`${id}-name`}>
      <div className="setting-line">
        <div className="setting-name">
          <label htmlFor={id} id={`${id}-name`}>
            {name}
          </label>
          {help && <Help label={help.label}>{help.text}</Help>}
          {says && <p>{says}</p>}
        </div>
        <input
          id={id}
          type="checkbox"
          checked={on}
          disabled={disabled}
          onChange={(e) => set(e.target.checked)}
        />
      </div>
      {children}
    </fieldset>
  );
}

/**
 * One thing that several apps can do, with a switch for each of them (PH-97). It's named for what it
 * does. The apps are whatever Hub supports, so none of them is named in the setting itself.
 */
export function PerApp({
  name,
  help,
  children,
}: {
  name: string;
  help?: { label: string; text: string };
  children: ReactNode;
}) {
  const id = useId();
  return (
    <fieldset className="setting per-app" aria-labelledby={id}>
      <div className="setting-name">
        <b id={id}>{name}</b>
        {help && <Help label={help.label}>{help.text}</Help>}
      </div>
      {children}
    </fieldset>
  );
}
