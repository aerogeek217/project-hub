import { useId, useState } from "react";
import type { RuleRole, RulesState } from "../../packages/contracts/rules";
import { messageFor, roleChoices } from "../../packages/core/roleMessages";
import { roleNames, titleOf } from "../../packages/core/rulesPage";
import { copyText } from "./copy";

/** What the owner tells a coordinator, a worker or a checker (B156): the text to copy, and the choice of it. */

/** A text or a command to copy. Hub never runs it. */
export function Copy({ text, label }: { text: string; label: string }) {
  const [said, say] = useState({ of: "", words: "" });
  return (
    <div className="running-copy">
      <pre>{text}</pre>
      <button
        type="button"
        className="soft"
        aria-label={`Copy ${label}`}
        onClick={() =>
          say({
            of: text,
            words: copyText(text) ? "Copied" : "Couldn't copy. Select the text instead.",
          })
        }
      >
        Copy
      </button>
      {/* Not of a text that has changed since. */}
      <span role="status">{said.of === text && said.words}</span>
    </div>
  );
}

export function RoleMessage({
  role,
  state,
  open,
  write,
}: {
  role: RuleRole;
  /** Undefined while Hub can't read the owner's documents. */
  state: RulesState | undefined;
  /** Opens one of their documents. */
  open: (document: string) => void;
  /** The owner writes a text of their own, which begins with Hub's. */
  write: (role: RuleRole) => void;
}) {
  const { text, document, not } = messageFor(state, role);
  const link = document?.about.kind === "document" && (
    <button
      type="button"
      className="text-link"
      onClick={() => document.about.kind === "document" && open(document.about.document)}
    >
      <bdi>{titleOf(document.about, document.text)}</bdi>
    </button>
  );
  return (
    <>
      <Copy text={text} label={`what to tell ${roleNames[role]}`} />
      <p className="running-from">
        {!state ? (
          "This is Hub's default text. Hub couldn't read your documents."
        ) : !link ? (
          <>
            This is Hub's default text.{" "}
            <button
              type="button"
              className="text-link"
              aria-label={`Customize what you tell ${roleNames[role]}`}
              onClick={() => write(role)}
            >
              Customize
            </button>
          </>
        ) : not === "away" ? (
          <>You archived {link}, so this is Hub's default text.</>
        ) : not ? (
          <>
            This is Hub's default text, because {link} came with a restored backup and you haven't
            confirmed it yet.
          </>
        ) : (
          <>This is your document {link}. When you change it there, it changes here.</>
        )}
      </p>
    </>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** Whom a document is the message for, with what is the message for each of them now. */
export function RoleChoice({
  state,
  document,
  value,
  choose,
}: {
  state: RulesState;
  document: string;
  value: RuleRole | null;
  choose: (role: RuleRole | null) => void;
}) {
  const hint = useId();
  return (
    <div className="rule-role">
      <label>
        Use this as the message for
        <select
          value={value ?? ""}
          aria-describedby={hint}
          onChange={(e) =>
            choose(roleChoices(state).find(({ role }) => role === e.target.value)?.role ?? null)
          }
        >
          <option value="">Nobody</option>
          {roleChoices(state).map(({ role, name, now, document: has }) => (
            <option key={role} value={role}>
              {capital(name)}
              {has === document ? "" : now ? ` (now ${now})` : " (now Hub's default text)"}
            </option>
          ))}
        </select>
      </label>
      <p className="hint" id={hint}>
        You copy the message under Running work with agents. Each has one, so a new choice takes the
        place of the last.
      </p>
    </div>
  );
}
