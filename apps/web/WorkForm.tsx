import { useContext, useState } from "react";
import type { Project } from "../../packages/contracts";
import { requirementLimits } from "../../packages/contracts/requirements";
import type { Item, Participant, WorkInput } from "../../packages/contracts/work";
import { workFields } from "../../packages/contracts/work";
import { stageFields } from "../../packages/core/preferences";
import {
  hubKey,
  type RequirementView,
  requirementKey,
  requirements,
} from "../../packages/core/requirements";
import { useRefreshHold } from "./refreshHold";
import { Config, Options } from "./Settings";

export function roleValue(data: FormData, name: string): Participant | null {
  const value = String(data.get(name) ?? "").trim();
  return value
    ? { kind: data.get(`${name}Kind`) === "Agent" ? "Agent" : "Human", name: value }
    : null;
}
export function Role({ name, value }: { name: string; value?: Participant | null }) {
  return (
    <div className="role-input">
      <label>
        {name} kind
        <select name={`${name}Kind`} defaultValue={value?.kind}>
          <option>Human</option>
          <option>Agent</option>
        </select>
      </label>
      <label>
        {name} name
        <input maxLength={80} name={name} defaultValue={value?.name} placeholder="Unassigned" />
      </label>
    </div>
  );
}
/** Requirements a list shows before it gets a box to find one. */
const needsListed = 10;
/** The requirements a new item can be for (B62). One that is ticked stays in sight, whatever is typed. */
function Needs({ project, needs }: { project: Project; needs: RequirementView[] }) {
  const [find, setFind] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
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
      <legend>Requirements it is for</legend>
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
      {!rows.some(({ found }) => found) && <small>No requirement says that.</small>}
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
export function WorkForm({
  project,
  item: current,
  revision,
  items,
  send,
  cancel,
}: {
  /** Whose requirements a new item can be for (B62). */
  project: Project;
  item?: Item;
  /** The project's revision as the form opens. */
  revision: number;
  items: Item[];
  send: Send;
  cancel: () => void;
}) {
  const prefs = useContext(Config);
  useRefreshHold(true);
  // The item as it was when the form opened, which is what an edit is checked against.
  const [{ item, opened }] = useState({ item: current, opened: revision });
  const [kind, setKind] = useState<string>(item?.kindId ?? item?.kind ?? "Issue");
  const [error, setError] = useState("");
  const others = items.filter((x) => x.id !== item?.id);
  // Only work counts for a requirement, and only one that is wanted. A link to other work is made
  // from the requirement, or from the item once it is there.
  const { semantic } = prefs.kinds.find((r) => r.id === kind) ?? {};
  const needs =
    !item && (semantic === "Issue" || semantic === "Subtask")
      ? [...requirements(project).values()].filter((view) => view.record.state === "accepted")
      : [];
  const options = others.map((x) => (
    <option key={x.id} value={x.id}>
      {x.title}
    </option>
  ));
  return (
    <form
      className="work-form"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const writes = String(data.get("resources") ?? "")
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        const input = {
          title: data.get("title"),
          description: data.get("description"),
          kind: prefs.kinds.find((r) => r.id === kind)?.semantic,
          kindId: kind === prefs.kinds.find((r) => r.id === kind)?.semantic ? undefined : kind,
          priority: data.get("priority") || undefined,
          parent: data.get("parent") || null,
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
          ...stageFields(prefs, String(data.get("stage"))),
          lane: data.get("lane"),
          start: data.get("start") || null,
          due: data.get("due") || null,
        };
        const parsed = workFields.safeParse(input);
        if (!parsed.success) {
          setError(
            parsed.error.issues.some((issue) => issue.path[0] === "resources")
              ? "Check Writes: one path or name per line, each once, without * or ? or a .. step."
              : "Check the title, dates and assignments.",
          );
          return;
        }
        const cites = data.getAll("cites").map(String);
        if (cites.length > requirementLimits.cites) {
          setError(`An item can be for up to ${requirementLimits.cites} requirements.`);
          return;
        }
        setError("");
        void (item
          ? send({ type: "edit", id: item.id, fields: parsed.data }, opened)
          : // A new item undoes nothing, so it needs no revision of its own.
            send({
              type: "create",
              fields: parsed.data,
              // In the same write, so no item is left unmarked by a second one (B60).
              ...(data.get("ownerCheck") ? { ownerCheck: true as const } : {}),
              ...(cites.length ? { cites } : {}),
            }));
      }}
    >
      <div className="row">
        <h2>{item ? "Edit item" : "New item"}</h2>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
      <div className="pair">
        <label>
          Item title
          <input name="title" required maxLength={160} defaultValue={item?.title} />
        </label>
        <label>
          Item kind
          <select
            disabled={!!item && item.kind !== "Issue"}
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            <Options rows={prefs.kinds.filter((r) => !item || r.semantic === item.kind)} />
          </select>
        </label>
        <label>
          Parent item
          <select name="parent" required={kind === "Subtask"} defaultValue={item?.parent ?? ""}>
            <option value="">No parent</option>
            {options}
          </select>
        </label>
        {kind !== "Milestone" && (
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
          Stage
          <select name="stage" defaultValue={item?.stageId ?? item?.stage ?? prefs.defaultStage}>
            <Options rows={prefs.stages} />
          </select>
        </label>
        <label>
          Roadmap lane
          <select name="lane" defaultValue={item?.lane}>
            <Options rows={prefs.lanes} />
          </select>
        </label>
        <label>
          Issue priority
          <select name="priority" defaultValue={item?.priority ?? ""}>
            <option value="">Use project priority</option>
            <Options rows={prefs.priorities} />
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
      <label>
        Description
        <textarea name="description" maxLength={8000} defaultValue={item?.description} />
      </label>
      {!item && (
        <div className="owner-check">
          <label>
            <input type="checkbox" name="ownerCheck" aria-describedby="new-owner-check" />
            I'll check this myself
          </label>
          <small id="new-owner-check">Agents can't close it.</small>
        </div>
      )}
      {needs.length > 0 && <Needs project={project} needs={needs} />}
      {!!others.length && (
        <fieldset className="checks">
          <legend>Depends on</legend>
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
          Retest candidate · {items.find((i) => i.id === r.dependency)?.title}
          <input name={`retest:${r.dependency}`} maxLength={200} defaultValue={r.candidate} />
        </label>
      ))}
      <label>
        Writes
        <textarea
          name="resources"
          rows={3}
          defaultValue={item?.resources?.join("\n")}
          placeholder="One path or name per line, such as src/core or branch:ps-12. Leave empty when not known."
        />
      </label>
      <fieldset className="checks">
        <label>
          <input type="checkbox" name="readOnly" defaultChecked={item?.resources?.length === 0} />
          Writes nothing
        </label>
      </fieldset>
      <Role name="Assignee" value={item?.assignee} />
      <Role name="Worker" value={item?.worker} />
      <Role name="Reviewer" value={item?.reviewer} />
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="primary">
          Save item
        </button>
      </footer>
    </form>
  );
}
