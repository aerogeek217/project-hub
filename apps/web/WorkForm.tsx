import {
  type FormEvent,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Project, WorkResult } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import { requirementLimits } from "../../packages/contracts/requirements";
import type { Item, Participant, WorkInput } from "../../packages/contracts/work";
import { workFields } from "../../packages/contracts/work";
import { fieldsOf } from "../../packages/core/control";
import { epicsFor } from "../../packages/core/issuePanel";
import {
  type DocFields,
  type IssueField,
  type IssueFields,
  issueFieldNames,
  issueFieldText,
  type Pressed,
  partOf as partOfIssue,
  waitsPressed,
} from "../../packages/core/onNewest";
import { stageFields } from "../../packages/core/preferences";
import {
  hubKey,
  type RequirementView,
  requirementKey,
  requirements,
} from "../../packages/core/requirements";
import { nameOf } from "../../packages/core/triagePage";
import { ownName } from "../../packages/core/typeName";
import { forget, useKept } from "./DiscussionForm";
import { Config, Options } from "./Settings";

export function roleValue(data: FormData, name: string): Participant | null {
  const value = String(data.get(name) ?? "").trim();
  return value
    ? { kind: data.get(`${name}Kind`) === "Agent" ? "Agent" : "Human", name: value }
    : null;
}
/** A person or an agent by name. `says` is what they are to the issue, where a form asks for several. */
export function Role({
  name,
  says,
  value,
}: {
  name: string;
  says?: string;
  value?: Participant | null;
}) {
  return (
    <div className="role-input">
      <label>
        {says ? `${says} (person or agent)` : "Person or agent"}
        <select name={`${name}Kind`} defaultValue={value?.kind}>
          <option value="Human">Person</option>
          <option value="Agent">Agent</option>
        </select>
      </label>
      <label>
        {says ? `${says} (name)` : "Name"}
        <input maxLength={80} name={name} defaultValue={value?.name} placeholder="Nobody" />
      </label>
    </div>
  );
}
/** Requirements a list shows before it gets a box to find one. */
const needsListed = 10;
/** The requirements a new item can be for (B62). One that is ticked stays in sight, whatever is typed. */
function Needs({
  project,
  needs,
  had,
}: {
  project: Project;
  needs: RequirementView[];
  /** Those ticked when the form was left. */
  had: string[];
}) {
  const [find, setFind] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set(had));
  const rows = needs.map((view) => {
    const { id, title } = view.record;
    const name = `${requirementKey(project, view)} ${title}`;
    // Hub's key finds one that goes by the owner's own ID as well.
    const said = `${hubKey(project, view)} ${name}`.toLowerCase();
    const found = find
      .toLowerCase()
      .split(/\s+/)
      .every((word) => said.includes(word));
    return { id, name, found };
  });
  return (
    <fieldset className="checks">
      <legend>Requirements</legend>
      {needs.length > needsListed && (
        <input
          type="search"
          aria-label="Find a requirement"
          placeholder="Find a requirement"
          value={find}
          onChange={(event) => setFind(event.target.value)}
          onKeyDown={(event) => {
            // Here it would save the item.
            if (event.key === "Enter") event.preventDefault();
          }}
        />
      )}
      {rows.map(({ id, name, found }) => (
        <label key={id} hidden={!found && !ticked.has(id)}>
          <input
            type="checkbox"
            name="cites"
            value={id}
            onChange={({ target }) =>
              setTicked(
                (all) => new Set([...all, id].filter((one) => one !== id || target.checked)),
              )
            }
          />
          {name}
        </label>
      ))}
      {!rows.some(({ found }) => found) && <small>No matching requirements.</small>}
    </fieldset>
  );
}
/**
 * Send one work action, and say whether it was saved. A form that sends back every field also says
 * what each said when the owner began to change it. Hub writes only what they changed, on the
 * newest state, and asks when the same field says something else by now (B60, B141).
 */
export type Send = (action: WorkInput, opened?: IssueFields | DocFields) => Promise<boolean>;
/**
 * What the owner changed in the form, by field, kept until it is saved or cancelled (B127). All
 * else stays as it is now, so that the form never undoes what others wrote since. `from` is the
 * revision it was begun on, and `was` what the issue said as they began to change a field, or as
 * they last pressed a box of a list. `versions` has what each version to check said before (B142).
 */
type Draft = {
  from: number;
  fields: Record<string, string | boolean>;
  was?: Partial<Record<IssueField, Partial<IssueFields>>>;
  versions?: Record<string, string>;
};
/** What the owner has to choose between: these fields say something else by now. */
export type Clash = { names: IssueField[]; now: IssueFields };
/**
 * The question in the form. `list` is there when it is about "Blocked by": what the owner's list
 * says otherwise than the one there now. They pressed none of it, so it goes with the question.
 */
type Asked = Clash & { list?: Draft["fields"] };
/** The field of the issue that a field of the form is about. */
function aboutField(name: string): IssueField | undefined {
  if (name.startsWith("retest:")) return "dependencies";
  if (name === "readOnly") return "resources";
  const role = /^(Assignee|Worker|Reviewer)/.exec(name)?.[0].toLowerCase();
  return (role ?? (name in issueFieldNames ? name : undefined)) as IssueField | undefined;
}
/** What a field of the form says while the owner hasn't changed it. */
function saidIn(item: Item, { name, value }: Field): string | boolean | undefined {
  const role = { Assignee: item.assignee, Worker: item.worker, Reviewer: item.reviewer };
  for (const [of, who] of Object.entries(role))
    if (name === of) return who?.name ?? "";
    else if (name === `${of}Kind`) return who?.kind ?? "Human";
  if (name.startsWith("retest:"))
    return item.retests.find((r) => name === `retest:${r.dependency}`)?.candidate ?? "";
  switch (name) {
    case "title":
    case "description":
    case "lane":
      return item[name];
    case "milestone":
    case "start":
    case "due":
      return item[name] ?? "";
    case "dependencies":
      return item.dependencies.includes(value);
    case "resources":
      return item.resources?.join("\n") ?? "";
    case "readOnly":
      return item.resources?.length === 0;
    default:
      return undefined;
  }
}
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const isBox = (field: Element): field is HTMLInputElement =>
  field instanceof HTMLInputElement && field.type === "checkbox";
/** Each box of a list is a field of its own. */
const fieldId = (field: Field) => (isBox(field) ? `${field.name}=${field.value}` : field.name);
/** The paths and names a text says, one on a line. */
const linesOf = (text: FormDataEntryValue | null) =>
  String(text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
const waitsBox = "dependencies=";
const version = "retest:";
const noFiles = "readOnly=on";
/** What a draft has under names that begin with this, by the rest of the name. */
const under = (draft: Draft | undefined, start: string) =>
  Object.entries(draft?.fields ?? {}).flatMap(([id, is]) =>
    id.startsWith(start) ? [[id.slice(start.length), is] as const] : [],
  );
/**
 * The two lists of the form as they were before the owner pressed or typed anything in them, and
 * as they left them. Boxes they didn't touch keep up with what others write, so the form alone
 * can't say which of it is theirs (B142).
 */
function listsOf(item: Item, draft: Draft | undefined) {
  const boxes = Object.fromEntries(under(draft, waitsBox).map(([id, is]) => [id, !!is]));
  const versions: Pressed["versions"] = Object.fromEntries(
    under(draft, version).map(([id, is]) => [
      id,
      { was: draft?.versions?.[id] ?? "", is: String(is) },
    ]),
  );
  const waits = waitsPressed(
    { ...fieldsOf(item), ...draft?.was?.dependencies },
    { boxes, versions },
  );
  const { resources: typed, [noFiles]: none } = draft?.fields ?? {};
  const now = item.resources;
  const untouched = typed === undefined && (none === undefined || none === (now?.length === 0));
  const was = untouched ? now : draft?.was?.resources?.resources;
  const lines = linesOf(typed === undefined ? (was ?? []).join("\n") : String(typed));
  // Read-only work is an empty list. Nothing entered means the scope is not known, which an edit
  // has to say outright to clear a list (B72).
  const files = none ? [] : lines.length ? lines : null;
  return {
    opened: { ...waits.opened, resources: was ?? null },
    typed: { ...waits.typed, resources: untouched ? (now ?? null) : files },
  };
}
type Waits = Pick<IssueFields, "dependencies" | "retests">;
/** The boxes and versions of the owner's list that say something else than the one there now. */
function otherwise(mine: Waits, now: Waits): Draft["fields"] {
  const on = (list: Waits, id: string) => !!list.dependencies?.includes(id);
  const tested = (list: Waits, id: string) =>
    list.retests?.find(({ dependency }) => dependency === id)?.candidate;
  const boxes = [...(mine.dependencies ?? []), ...(now.dependencies ?? [])]
    .filter((id) => on(mine, id) !== on(now, id))
    .map((id) => [`${waitsBox}${id}`, on(mine, id)]);
  const versions = (mine.retests ?? [])
    .filter(({ dependency: id }) => tested(mine, id) !== tested(now, id))
    .map(({ dependency: id, candidate }) => [`${version}${id}`, candidate]);
  return Object.fromEntries([...boxes, ...versions]);
}
/** Where what the owner changes in the text and fields of an issue is kept until it is saved. */
export const editIn = (item: string) => `${item}:form`;
type Refused = Extract<WorkResult, { ok: false }>["reason"];
export function WorkForm({
  project,
  item,
  revision,
  items,
  send,
  refused,
  cancel,
}: {
  /** Whose requirements a new item can be for (B62). */
  project: Project;
  item?: Item;
  /** The project's revision now. */
  revision: number;
  items: Item[];
  send: Send;
  /** Why the last save was refused, anew for each. */
  refused: { reason?: Refused | undefined; clash?: Clash } | undefined;
  cancel: () => void;
}) {
  const prefs = useContext(Config);
  const name = item ? editIn(item.id) : `${project.id}:new-item`;
  const [draft, setDraft] = useKept<Draft | undefined>(name, undefined);
  const form = useRef<HTMLFormElement>(null);
  const kindOf = (id: string) => prefs.kinds.find((row) => row.id === id)?.semantic;
  const typedKind = draft?.fields.kind;
  const [own, setKind] = useState(typedKind === undefined ? undefined : String(typedKind));
  const kind = own ?? item?.kindId ?? item?.kind ?? "Issue";
  /** One the owner began before someone else changed the issue. What comes from now on is said elsewhere. */
  const [resumed] = useState(!!draft && !!item && item.revision > draft.from);
  const [clash, setClash] = useState<Asked>();
  const waits = item && partOfIssue(fieldsOf(item), "dependencies");
  /** The draft, and while Hub asks about "Blocked by" all that the form says of it. */
  const shown =
    draft && waits && clash?.list
      ? {
          ...draft,
          fields: { ...clash.list, ...draft.fields },
          was: { ...draft.was, dependencies: waits },
        }
      : draft;
  /** What the fields that Hub asks about say now. The boxes keep up, so the list is the newest. */
  const says = clash && { ...clash.now, ...waits };
  const question = useRef<HTMLDivElement>(null);
  // One stored field, which two lists choose for a new issue: its epic, or other work it is part of.
  const typedParent = draft?.fields.parent;
  const [put, setParent] = useState(typedParent === undefined ? undefined : String(typedParent));
  const chosen = put ?? item?.parent ?? "";
  // What the owner hasn't changed keeps up with what others write.
  useLayoutEffect(() => {
    if (!item) return;
    for (const one of form.current?.elements ?? []) {
      const field = one as Field;
      if (!field.name || draft?.fields[fieldId(field)] !== undefined) continue;
      const is = shown?.fields[fieldId(field)] ?? saidIn(item, field);
      if (is === undefined) continue;
      if (isBox(field)) {
        if (field.checked !== is) field.checked = !!is;
      } else if (
        field.value !== is &&
        (!(field instanceof HTMLSelectElement) || [...field.options].some((o) => o.value === is))
      )
        field.value = String(is);
    }
  }, [item, draft, clash]);
  useLayoutEffect(() => {
    for (const field of form.current?.elements ?? []) {
      const kept = draft?.fields[fieldId(field as Field)];
      if (kept === undefined) continue;
      if (isBox(field)) field.checked = !!kept;
      else if (
        !(field instanceof HTMLSelectElement) ||
        [...field.options].some((option) => option.value === kept)
      )
        (field as Field).value = String(kept);
    }
  }, []);
  function typed({ target }: FormEvent<HTMLFormElement>) {
    const field = target as Field;
    if (!field.name) return;
    const id = fieldId(field);
    const had = draft?.fields ?? {};
    const fields = { ...had, [id]: isBox(field) ? field.checked : field.value };
    if (id === "resources") {
      const none = form.current?.elements.namedItem("readOnly") as HTMLInputElement;
      // A file they name says that there are some. What says whether there are any goes with it.
      if (linesOf(field.value).length) none.checked = false;
      fields[noFiles] = none.checked;
    }
    const from = draft?.from ?? revision;
    const about = item && aboutField(field.name);
    if (!about) return setDraft({ ...draft, from, fields });
    const was = { ...draft?.was };
    const versions = { ...draft?.versions };
    // A text is the owner's from their first letter. A box says something else each time, but
    // what Hub asks about stays as it was until they have answered.
    const again =
      (about === "dependencies" && !clash?.list) ||
      (about === "resources" && had.resources === undefined);
    if (again || !was[about]) was[about] = partOfIssue(fieldsOf(item), about);
    if (id.startsWith(version)) versions[id.slice(version.length)] ??= String(saidIn(item, field));
    // What says the same as the issue is no longer a change, and keeps up again.
    const together = about === "resources" ? ["resources", noFiles] : [id];
    const same = [...(form.current?.elements ?? [])].every((one) => {
      const other = one as Field;
      const is = fields[fieldId(other)];
      return !together.includes(fieldId(other)) || is === undefined || is === saidIn(item, other);
    });
    // In what Hub asks about, it is their answer.
    const asked = clash?.list && about === "dependencies" ? id in clash.list : !!clash;
    if (same && !asked) {
      for (const one of together) delete fields[one];
      if (id.startsWith(version)) delete versions[id.slice(version.length)];
      if (!Object.keys(fields).some((one) => aboutField(one.split("=")[0] ?? "") === about))
        delete was[about];
    }
    setDraft(Object.keys(fields).length ? { from, fields, was, versions } : undefined);
  }
  /** Takes over what is there now where they were asked, and keeps the rest of what they typed. */
  function takeTheirs() {
    if (!clash || !draft) return;
    const theirs = (id: string) => {
      const about = aboutField(id.split("=")[0] ?? "");
      return !!about && clash.names.includes(about);
    };
    const fields = Object.entries(draft.fields).filter(([id]) => !theirs(id));
    const was = { ...draft.was };
    for (const one of clash.names) delete was[one];
    const versions = clash.names.includes("dependencies") ? {} : { ...draft.versions };
    setDraft({ ...draft, fields: Object.fromEntries(fields), was, versions });
    if (clash.names.includes("kind")) setKind(undefined);
    if (clash.names.includes("parent")) setParent(undefined);
    setClash(undefined);
    form.current?.querySelector<HTMLElement>("button[type=submit]")?.focus();
  }
  function drop() {
    forget(name);
    cancel();
  }
  const [error, setError] = useState("");
  const others = items.filter((x) => x.id !== item?.id);
  const semantic = kindOf(kind);
  const inEpics = epicsFor(project, item);
  // An edit leaves the epic to the panel, which has a list of them unless it is part of other work.
  const epics =
    semantic === "Issue" && (!item?.parent || inEpics.some((epic) => epic.id === item.parent))
      ? inEpics
      : [];
  // Its epic isn't in an edit, so choosing no other work there must not take it out of it.
  const parent = chosen || (epics.find((epic) => epic.id === item?.parent)?.id ?? "");
  const wholes = others.filter((one) => !epics.includes(one));
  const whole = wholes.some((one) => one.id === parent) ? parent : "";
  const isPart = semantic === "Subtask";
  const partFirst = !item && isPart;
  /** What is set in the fields that are folded away, in words. */
  const [set, setSet] = useState("");
  const errorId = useId();
  /** Goes to a field by its name, and opens the fold it is in. */
  function goTo(name: string) {
    const found = form.current?.elements.namedItem(name);
    const field = found instanceof RadioNodeList ? found[0] : found;
    if (!(field instanceof HTMLElement)) return;
    const fold = field.closest("details");
    if (fold) fold.open = true;
    field.focus();
  }
  /** Why a save was refused before this form was opened, which says nothing about this one. */
  const [before] = useState(refused);
  useEffect(() => {
    if (!refused || refused === before || !form.current) return;
    if (refused.clash) {
      const { now } = refused.clash;
      // What Hub asked before is still open, since nothing was saved.
      const names = [...new Set([...(clash?.names ?? []), ...refused.clash.names])];
      const list =
        item && names.includes("dependencies") && otherwise(listsOf(item, shown).typed, now);
      return setClash({ names, now, ...(list ? { list } : {}) });
    }
    const data = new FormData(form.current);
    const [start, due] = [data.get("start"), data.get("due")];
    const fields: { [reason in Refused]?: string | undefined } = {
      cycle: data.has("dependencies") ? "dependencies" : "parent",
      invalid: start && due && start > due ? "due" : isPart ? "parent" : undefined,
      blocked: "dependencies",
      reserved: "resources",
      unscoped: "resources",
      started: `retest:${item?.retests[0]?.dependency}`,
    };
    const name = refused.reason && fields[refused.reason];
    if (name) goTo(name);
  }, [refused]);
  useEffect(() => {
    if (clash) question.current?.focus();
  }, [clash]);
  // After each change, since every change is drawn: the draft holds it.
  useLayoutEffect(() => {
    if (!form.current) return;
    const data = new FormData(form.current);
    const has = (name: string) => !!String(data.get(name) ?? "").trim();
    const stage = String(data.get("stage") ?? prefs.defaultStage);
    // There is none while the form saves, since its fields are off then.
    const lane = data.get("lane");
    const writes = linesOf(data.get("resources")).length;
    const [needed, cited] = [data.getAll("dependencies").length, data.getAll("cites").length];
    setSet(
      [
        stage !== prefs.defaultStage && `status ${display(prefs.stages, stage)}`,
        whole && !partFirst && `parent ${nameOf(project, whole)}`,
        has("milestone") && "milestone",
        lane && lane !== prefs.lanes[0]?.id && `roadmap ${display(prefs.lanes, String(lane))}`,
        has("start") && "start date",
        has("due") && "due date",
        cited > 0 && `for ${cited} ${cited === 1 ? "requirement" : "requirements"}`,
        needed > 0 && `blocked by ${needed} ${needed === 1 ? "issue" : "issues"}`,
        data.get("readOnly")
          ? "changes no files"
          : writes > 0 && `${writes} affected ${writes === 1 ? "file" : "files"}`,
        has("Assignee") && "assigned",
        has("Worker") && "someone works on it",
        has("Reviewer") && "someone reviews it",
      ]
        .filter(Boolean)
        .join(", "),
    );
  });
  // One the owner typed a version for stays, whatever others take out.
  const tested = [
    ...new Set([
      ...(item?.retests ?? []).map((r) => r.dependency),
      ...under(shown, version).map(([id]) => id),
    ]),
  ];
  // Only work counts for a requirement, and only one that is wanted. A link to other work is made
  // from the requirement, or from the item once it is there.
  const needs =
    !item && (semantic === "Issue" || semantic === "Subtask")
      ? [...requirements(project).values()].filter((view) => view.record.state === "accepted")
      : [];
  const types = prefs.kinds.filter((row) => !item || row.semantic === item.kind);
  const type = prefs.kinds.find((row) => row.id === kind);
  const called = !type ? "issue" : ownName(type) ? type.name : type.name.toLowerCase();
  const partOf = (
    <label>
      Parent
      <select
        name="parent"
        required={isPart}
        value={whole}
        onChange={(e) => setParent(e.target.value)}
      >
        <option value="">{isPart ? "Choose an issue" : "None"}</option>
        {wholes.map((one) => (
          <option key={one.id} value={one.id}>
            {one.title}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <form
      className="work-form"
      ref={form}
      aria-labelledby={`${errorId}-name`}
      onChange={typed}
      onInvalidCapture={({ target }) => {
        // The browser can't show what is wrong in a fold that is closed.
        const fold = (target as Element).closest("details");
        if (fold) fold.open = true;
      }}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const writes = linesOf(data.get("resources"));
        const lists = item && listsOf(item, shown);
        const input = {
          title: data.get("title"),
          description: data.get("description"),
          kind: semantic,
          kindId: kind === semantic ? undefined : kind,
          // The panel changes the priority and the status of what is there.
          priority: item ? item.priority : data.get("priority") || undefined,
          parent: parent || null,
          milestone: data.get("milestone") || null,
          // Retests are for prerequisites that remain, each on the candidate entered. Clearing one
          // makes it an ordinary prerequisite. New ones come from agents, which name the candidate
          // when they record the issue (B70, B74).
          ...(lists?.typed ?? {
            dependencies: data.getAll("dependencies"),
            ...(data.get("readOnly")
              ? { resources: [] }
              : writes.length
                ? { resources: writes }
                : {}),
          }),
          assignee: roleValue(data, "Assignee"),
          worker: roleValue(data, "Worker"),
          reviewer: roleValue(data, "Reviewer"),
          ...stageFields(prefs, item ? (item.stageId ?? item.stage) : String(data.get("stage"))),
          // The page changes it with a checkbox, so here it stays as it is (B191).
          computerOnly: item?.computerOnly,
          // Only an epic has one that counts (B153). What an issue had before stays as it was.
          lane: data.get("lane") ?? item?.lane,
          start: data.get("start") || null,
          due: data.get("due") || null,
        };
        const parsed = workFields.safeParse(input);
        if (!parsed.success) {
          const wrong = parsed.error.issues.map((issue) => String(issue.path[0]));
          const first = wrong.includes("resources") ? "resources" : (wrong[0] ?? "title");
          setError(
            first === "resources"
              ? "Check “Affected files”. Enter one path per line, with no duplicates and no *, ? or .. in them."
              : "Something isn't filled in right. Check the title, the dates and the names.",
          );
          return goTo(
            {
              assignee: "Assignee",
              worker: "Worker",
              reviewer: "Reviewer",
              retests: `retest:${item?.retests[0]?.dependency}`,
            }[first] ?? first,
          );
        }
        const cites = data.getAll("cites").map(String);
        if (cites.length > requirementLimits.cites) {
          setError(`An issue can have up to ${requirementLimits.cites} requirements.`);
          return goTo("cites");
        }
        setError("");
        const sent = item
          ? send(
              { type: "edit", id: item.id, fields: parsed.data },
              Object.assign(
                fieldsOf(item),
                ...Object.values(draft?.was ?? {}),
                lists?.opened,
                // They have seen what these say now, and want theirs.
                ...(clash?.names ?? []).map((one) => says && partOfIssue(says, one)),
              ),
            )
          : // A new item undoes nothing, so it needs no revision of its own.
            send({
              type: "create",
              fields: parsed.data,
              // In the same write, so no item is left unmarked by a second one (B60).
              ...(data.get("ownerCheck") ? { ownerCheck: true as const } : {}),
              ...(cites.length ? { cites } : {}),
            });
        void sent.then((saved) => saved && forget(name));
      }}
    >
      <h2 tabIndex={-1} id={`${errorId}-name`}>
        {item ? "Edit" : `New ${called}`}
      </h2>
      {resumed && (
        <p role="status">
          Someone changed this issue after you started. What you typed is still here, and everything
          else is up to date.
        </p>
      )}
      <label>
        Title
        <input name="title" required maxLength={160} defaultValue={item?.title} />
      </label>
      {types.length > 1 && (
        <label>
          Type
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <Options rows={types} />
          </select>
        </label>
      )}
      {partFirst && partOf}
      <label>
        Description
        <textarea name="description" maxLength={8000} defaultValue={item?.description} />
      </label>
      {!item && (
        <>
          <label>
            Priority
            <select name="priority">
              <option value="">{`${display(prefs.priorities, project.priority)}, like the project`}</option>
              <Options rows={prefs.priorities} />
            </select>
          </label>
          {epics.length > 0 && (
            <label>
              Epic
              <select
                name="parent"
                value={epics.some((epic) => epic.id === parent) ? parent : ""}
                onChange={(e) => setParent(e.target.value)}
              >
                <option value="">None</option>
                {epics.map((epic) => (
                  <option key={epic.id} value={epic.id}>
                    {epic.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="owner-check panel-card">
            <label>
              <input type="checkbox" name="ownerCheck" aria-describedby="new-owner-check" />
              Require my review
            </label>
            <small id="new-owner-check">Agents won't be able to close it without you.</small>
          </div>
        </>
      )}
      <details className="fold">
        <summary>
          More
          {set && <span> ({set})</span>}
        </summary>
        <div className="fold-body">
          <div className="pair">
            {!item && (
              <label>
                Status
                <select name="stage" defaultValue={prefs.defaultStage}>
                  <Options rows={prefs.stages} />
                </select>
              </label>
            )}
            {!partFirst && partOf}
            {semantic !== "Milestone" && (
              <label>
                Milestone
                <select name="milestone" defaultValue={item?.milestone ?? ""}>
                  <option value="">No milestone</option>
                  {others
                    .filter((i) => i.kind === "Milestone")
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.title}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {semantic === "Epic" && (
              <label>
                Roadmap
                <select name="lane" defaultValue={item?.lane}>
                  <Options rows={prefs.lanes} />
                </select>
              </label>
            )}
            <label>
              Start date
              <input name="start" type="date" defaultValue={item?.start ?? ""} />
            </label>
            <label>
              Due date
              <input name="due" type="date" defaultValue={item?.due ?? ""} />
            </label>
          </div>
          {needs.length > 0 && (
            <Needs
              project={project}
              needs={needs}
              had={needs
                .map((view) => view.record.id)
                .filter((id) => draft?.fields[`cites=${id}`] === true)}
            />
          )}
          {!!others.length && (
            <fieldset className="checks">
              <legend>Blocked by</legend>
              {others.map((i) => (
                <label key={i.id}>
                  <input
                    type="checkbox"
                    name="dependencies"
                    value={i.id}
                    defaultChecked={item?.dependencies.includes(i.id)}
                  />
                  {i.title}
                </label>
              ))}
            </fieldset>
          )}
          {tested.map((id) => (
            <label key={id}>
              Version to review of {items.find((i) => i.id === id)?.title}
              <input
                name={`${version}${id}`}
                maxLength={200}
                defaultValue={item?.retests.find((r) => r.dependency === id)?.candidate}
              />
            </label>
          ))}
          <label>
            Affected files
            <textarea
              name="resources"
              rows={3}
              defaultValue={item?.resources?.join("\n")}
              placeholder="One per line, such as src/core. Leave blank if you're not sure."
            />
          </label>
          <fieldset className="checks">
            <label>
              <input
                type="checkbox"
                name="readOnly"
                defaultChecked={item?.resources?.length === 0}
              />
              Changes no files
            </label>
          </fieldset>
          <Role name="Assignee" says="Assignee" value={item?.assignee} />
          <Role name="Worker" says="Working on it" value={item?.worker} />
          <Role name="Reviewer" says="Reviewer" value={item?.reviewer} />
        </div>
      </details>
      {error && <p role="alert">{error}</p>}
      {clash && says && (
        <div role="alert" className="editor-clash" tabIndex={-1} ref={question}>
          <p>
            {clash.names.length === 1 ? "This has" : "These have"} changed while you were editing,
            so nothing is saved yet. What you typed is still here.
          </p>
          <dl>
            {clash.names.map((one) => (
              <div key={one}>
                <dt>{issueFieldNames[one]}</dt>
                <dd>
                  Now: <bdi>{issueFieldText(project, prefs, says, one) || "nothing"}</bdi>
                </dd>
              </div>
            ))}
          </dl>
          <button type="button" className="soft" onClick={takeTheirs}>
            Use latest version
          </button>
        </div>
      )}
      <footer>
        <button type="button" onClick={drop}>
          Cancel
        </button>
        <button type="submit" className="primary">
          {clash ? "Keep my version" : "Save"}
        </button>
      </footer>
    </form>
  );
}
