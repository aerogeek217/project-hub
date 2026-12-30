import { type ReactNode, useContext, useId, useRef } from "react";
import { type FieldName, fieldNames, type Typed } from "../../packages/core/projectFields";
import { Artwork, type DraftCover, prepareCover } from "./Artwork";
import { Labels } from "./Labels";
import { Config, Options } from "./Settings";

/*
 * What the owner fills in about a project, in the window for a new one and on the Edit tab of one
 * that is there (B134, B235). Each form says where its fields stand.
 */
type Text = Exclude<FieldName, "cover">;
const most: Partial<Record<Text, number>> = {
  ...{ title: 160, key: 6, brief: 16_000, nextAction: 1_000, resumeConditions: 2_000 },
};

export function ProjectField({
  name,
  typed,
  type,
  hint,
  help,
}: {
  name: Text;
  typed: Typed;
  type: (patch: Partial<Typed>) => void;
  hint?: string | undefined;
  /** A line below the field. */
  help?: ReactNode;
}) {
  const prefs = useContext(Config);
  const id = useId();
  const value = typed[name];
  const write = (next: string) => type({ [name]: next });
  if (name === "categories" || name === "tags")
    return <Labels label={fieldNames[name]} rows={prefs[name]} value={value} change={write} />;
  const field = {
    name,
    value,
    ...{ id: `${id}-field`, ...(help ? { "aria-describedby": `${id}-help` } : {}) },
    onChange: (e: { target: { value: string } }) => write(e.target.value),
  };
  return (
    <div className="field">
      <label htmlFor={`${id}-field`}>{fieldNames[name]}</label>
      {name === "status" || name === "priority" ? (
        <select {...field}>
          <Options rows={prefs[name === "status" ? "statuses" : "priorities"]} />
        </select>
      ) : name === "brief" ? (
        <textarea {...field} maxLength={most.brief} />
      ) : (
        <input
          {...field}
          maxLength={most[name]}
          placeholder={hint}
          {...(name === "title" ? { required: true } : {})}
          {...(name === "revisitDate" ? { type: "date" } : {})}
          {...(name === "key"
            ? { autoComplete: "off", spellCheck: false, pattern: "[A-Za-z][A-Za-z0-9]{1,5}" }
            : {})}
        />
      )}
      {help && <small id={`${id}-help`}>{help}</small>}
    </div>
  );
}
/** What an issue is called with this prefix, below the field for it. */
export const keyHelp = (key = "PS") =>
  `Issues here are called ${key}-12, for example. If you change the prefix, the old one still works.`;

const badPicture =
  "Hub can't use this picture. Choose a PNG, JPEG or WebP file of up to 8 MB and 24 megapixels, with no side longer than 10,000 pixels.";
/** The cover with what changes it. A chosen picture is saved with the rest of the form. */
export function CoverField({
  id,
  title,
  cover,
  draft,
  busy,
  wait,
  choose,
  problem,
}: {
  id?: string | undefined;
  title: string;
  cover: string | undefined;
  /** The picture the owner chose and hasn't saved. */
  draft: DraftCover | undefined;
  busy: boolean;
  /** Tells that a picture is being read, and that it is done. */
  wait: (busy: boolean) => void;
  choose: (picture: DraftCover | undefined) => void;
  /** What is wrong with a picture, or that nothing is any more. */
  problem: (text: string) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  async function read(picture: File) {
    wait(true);
    problem("");
    try {
      choose(await prepareCover(picture));
    } catch {
      problem(badPicture);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="cover-editor">
      <Artwork id={id} title={title} cover={cover} draft={draft} />
      <div>
        <input
          type="file"
          ref={file}
          hidden
          aria-label="Project cover"
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => {
            const picture = e.target.files?.[0];
            e.target.value = "";
            if (picture) void read(picture);
          }}
        />
        <button type="button" ref={button} disabled={busy} onClick={() => file.current?.click()}>
          {cover ? "Replace cover" : "Choose cover"}
        </button>
        {cover && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              choose(undefined);
              problem("");
              // This one is gone then.
              button.current?.focus();
            }}
          >
            Remove cover
          </button>
        )}
        <small>PNG, JPEG or WebP, up to 8 MB</small>
      </div>
    </div>
  );
}
