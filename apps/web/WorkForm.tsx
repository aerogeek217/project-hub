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
import { epicsFor } from "../../packages/core/issuePanel";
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
import { useRefreshHold } from "./refreshHold";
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
      <legend>Requirements this is for</legend>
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
      {!rows.some(({ found }) => found) && <small>No requirement matches.</small>}
    </fieldset>
  );
}
/**
 * Send one work action, and say whether it was saved. A form that sends back
 * every field names the project revision it opened on: the project can change
 * under it, by one of the owner's own answers too, and fields read earlier must
 * not undo that (B60).
 */
export type Send = (action: WorkInput, opened?: number) => Promise<boolean>;
/**
 * What the owner changed in the form, by field, kept until it is saved or cancelled (B127). All
 * else is read anew, so that the form never undoes what others wrote since. `from` is the
 * revision it was begun on.
 */
type Draft = { from: number; fields: Record<string, string | boolean> };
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
type Refused = Extract<WorkResult, { ok: false }>["reason"];
export function WorkForm({
  project,
  item: current,
  revision,
  items,
  send,
  refused,
  cancel,
}: {
  /** Whose requirements a new item can be for (B62). */
  project: Project;
  item?: Item;
  /** The project's revision as the form opens. */
  revision: number;
  items: Item[];
  send: Send;
  /** Why the last save was refused, anew for each. */
  refused: { reason: Refused } | undefined;
  cancel: () => void;
}) {
  const prefs = useContext(Config);
  useRefreshHold(true);
  // The item as it was when the form opened, which is what an edit is checked against.
  const [{ item, opened }] = useState({ item: current, opened: revision });
  const name = item ? `${item.id}:form` : `${project.id}:new-item`;
  const [draft, setDraft] = useKept<Draft | undefined>(name, undefined);
  const form = useRef<HTMLFormElement>(null);
  const kindOf = (id: string) => prefs.kinds.find((row) => row.id === id)?.semantic;
  const [kind, setKind] = useState<string>(
    String(draft?.fields.kind ?? item?.kindId ?? item?.kind ?? "Issue"),
  );
  // One stored field, which two lists choose for a new issue: its epic, or other work it is part of.
  const [chosen, setParent] = useState(String(draft?.fields.parent ?? item?.parent ?? ""));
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
    const value = isBox(field) ? field.checked : field.value;
    setDraft({
      from: draft?.from ?? opened,
      fields: { ...draft?.fields, [fieldId(field)]: value },
    });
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
  useEffect(() => {
    if (!refused || !form.current) return;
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
    const name = fields[refused.reason];
    if (name) goTo(name);
  }, [refused]);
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
        whole && !partFirst && `part of ${nameOf(project, whole)}`,
        has("milestone") && "milestone",
        lane && lane !== prefs.lanes[0]?.id && `comes ${display(prefs.lanes, String(lane))}`,
        has("start") && "start date",
        has("due") && "due date",
        cited > 0 && `for ${cited} ${cited === 1 ? "requirement" : "requirements"}`,
        needed > 0 && `waits for ${needed} ${needed === 1 ? "issue" : "issues"}`,
        data.get("readOnly")
          ? "changes no files"
          : writes > 0 && `changes ${writes} ${writes === 1 ? "file" : "files"}`,
        has("Assignee") && "given to somebody",
        has("Worker") && "somebody works on it",
        has("Reviewer") && "somebody checks it",
      ]
        .filter(Boolean)
        .join(", "),
    );
  });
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
      Part of
      <select
        name="parent"
        required={isPart}
        value={whole}
        onChange={(e) => setParent(e.target.value)}
      >
        <option value="">{isPart ? "Choose an issue" : "Nothing else"}</option>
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
        const input = {
          title: data.get("title"),
          description: data.get("description"),
          kind: semantic,
          kindId: kind === semantic ? undefined : kind,
          // The panel changes the priority and the status of what is there.
          priority: item ? item.priority : data.get("priority") || undefined,
          parent: parent || null,
          milestone: data.get("milestone") || null,
          dependencies: data.getAll("dependencies"),
          // Retests of prerequisites that remain, each on the candidate entered.
          // Clearing one makes it an ordinary prerequisite. New ones come from
          // agents, which name the candidate when they record the issue (B70, B74).
          retests: (item?.retests ?? [])
            .filter((r) => data.getAll("dependencies").includes(r.dependency))
            .map((r) => ({
              dependency: r.dependency,
              candidate: String(data.get(`retest:${r.dependency}`) ?? r.candidate).trim(),
            }))
            .filter((r) => r.candidate),
          // Read-only work is an empty list. Nothing entered means the scope is not
          // known, which an edit has to say outright to clear a list (B72).
          ...(data.get("readOnly")
            ? { resources: [] }
            : writes.length
              ? { resources: writes }
              : item?.resources
                ? { resources: null }
                : {}),
          assignee: roleValue(data, "Assignee"),
          worker: roleValue(data, "Worker"),
          reviewer: roleValue(data, "Reviewer"),
          ...stageFields(prefs, item ? (item.stageId ?? item.stage) : String(data.get("stage"))),
          lane: data.get("lane"),
          start: data.get("start") || null,
          due: data.get("due") || null,
        };
        const parsed = workFields.safeParse(input);
        if (!parsed.success) {
          const wrong = parsed.error.issues.map((issue) => String(issue.path[0]));
          const first = wrong.includes("resources") ? "resources" : (wrong[0] ?? "title");
          setError(
            first === "resources"
              ? "Something in “Files it changes” isn't right. Write one path on each line, each only once, without *, ? or .. in it."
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
          setError(`An issue can be for up to ${requirementLimits.cites} requirements.`);
          return goTo("cites");
        }
        setError("");
        const sent = item
          ? send({ type: "edit", id: item.id, fields: parsed.data }, opened)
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
      {draft && item && item.revision > draft.from && (
        <p role="status">
          Somebody changed this issue after you started. What you typed is still here, and
          everything else is up to date.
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
              <input type="checkbox" name="ownerCheck" aria-describedby="new-owner-check" />I check
              this myself
            </label>
            <small id="new-owner-check">Then no agent can close it.</small>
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
            <label>
              When
              <select name="lane" defaultValue={item?.lane}>
                <Options rows={prefs.lanes} />
              </select>
            </label>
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
              <legend>Waits for</legend>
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
          {item?.retests.map((r) => (
            <label key={r.dependency}>
              Version to check of {items.find((i) => i.id === r.dependency)?.title}
              <input name={`retest:${r.dependency}`} maxLength={200} defaultValue={r.candidate} />
            </label>
          ))}
          <label>
            Files it changes
            <textarea
              name="resources"
              rows={3}
              defaultValue={item?.resources?.join("\n")}
              placeholder="One per line, such as src/core. Leave this empty if you don't know."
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
          <Role name="Assignee" says="Given to" value={item?.assignee} />
          <Role name="Worker" says="Worked on by" value={item?.worker} />
          <Role name="Reviewer" says="Checked by" value={item?.reviewer} />
        </div>
      </details>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" onClick={drop}>
          Cancel
        </button>
        <button type="submit" className="primary">
          Save
        </button>
      </footer>
    </form>
  );
}
