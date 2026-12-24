import { type ReactNode, useId, useState } from "react";
import type { RuleText } from "../../packages/contracts/rules";
import type { TextPart } from "../../packages/core/hiddenText";
import { listed } from "../../packages/core/requests";
import { fieldsOf, type RuleField, type RuleLine } from "../../packages/core/ruleChanges";
import { isSet } from "../../packages/core/rules";
import { Markdown } from "./Markdown";
import { hidesIn } from "./ruleFormat";

/** How the texts of the owner's rules are shown (B156): formatted, as written, and beside another. */

/** Plain text, in which whatever draws nothing stands by its name. */
export function Marked({ parts }: { parts: readonly TextPart[] }) {
  return parts.map((part, i) =>
    "hidden" in part ? (
      <mark key={i} className="rule-hidden">
        {part.hidden}
      </mark>
    ) : (
      part.text
    ),
  );
}

/** One text of the owner's, formatted. Where that hides something, they can read it as written. */
export function RuleShownText({ text }: { text: RuleText }) {
  const [plain, setPlain] = useState(false);
  const fields = isSet(text)
    ? fieldsOf(text).filter((field) => field.text)
    : [{ name: "body", label: "", text: text.body }];
  const hides = [...new Set(fields.flatMap((field) => hidesIn(field.text)))];
  return (
    <div className="rule-text">
      {!!hides.length && (
        <p className="rule-hides">
          Formatting hides {listed(hides)}. Agents read that too.{" "}
          <button
            type="button"
            className="text-link"
            aria-pressed={plain}
            onClick={() => setPlain(!plain)}
          >
            Show as plain text
          </button>
        </p>
      )}
      {fields.map(({ name, label, text }) => (
        <section key={name} aria-label={label || undefined}>
          {label && <h3>{label}</h3>}
          {plain ? <pre className="rule-plain">{text}</pre> : <Markdown text={text} />}
        </section>
      ))}
    </div>
  );
}

function Side({ name, lines, mark }: { name: string; lines: readonly RuleLine[]; mark: string }) {
  return (
    <div>
      <h4>{name}</h4>
      {lines.length ? (
        <div className="ip-plan-text">
          {lines.map((line, i) => (
            <p key={i} data-mark={line.mark === "same" ? undefined : line.mark}>
              {line.mark !== "same" && <span className="sr-only">{mark}: </span>}
              {line.parts.length ? <Marked parts={line.parts} /> : " "}
            </p>
          ))}
        </div>
      ) : (
        <p className="ip-dim">Nothing</p>
      )}
    </div>
  );
}
/** Two texts beside each other, as plain text, with the lines marked that differ. */
export function RuleBeside({
  fields,
  sides: [before, after],
}: {
  fields: readonly RuleField[];
  sides: [string, string];
}) {
  const id = useId();
  return fields.map(({ name, label, was, is, blank }) => (
    <section key={name} className="rule-beside" aria-labelledby={`${id}-${name}`}>
      <h3 id={`${id}-${name}`}>{label}</h3>
      {blank && <p className="ip-dim">Only blank lines or spaces are different here.</p>}
      <div>
        <Side name={before} lines={was} mark="Not in the other" />
        <Side name={after} lines={is} mark="New" />
      </div>
    </section>
  ));
}
/** A heading that belongs to a fold. */
export function Fold({
  title,
  open,
  children,
}: {
  title: ReactNode;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="rule-fold" open={open}>
      <summary>{title}</summary>
      <div>{children}</div>
    </details>
  );
}
