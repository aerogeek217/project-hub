import { ChevronDown, ChevronLeft, X } from "lucide-react";
import { type ReactNode, type Ref, useContext, useEffect, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import { type Change, fitsOf, leftWords } from "../../packages/core/issueChanges";
import { owner, people, personId } from "../../packages/core/issuePanel";
import { facts } from "../../packages/core/rollup";
import { moveSeveral } from "../../packages/core/statusMoves";
import { otherEpics } from "./EpicAsk";
import { Config } from "./Settings";
import { usePopup } from "./usePopup";
import { InMessages } from "./Waiting";

/** One thing to do with all that is ticked. */
type Choice = { id: string; name: ReactNode; change: Change; ask?: "hold" };
type Group = { id: string; name: string; choices: Choice[] };

/**
 * What the owner does with several issues at once (W21, B152), below them and over none. Each choice
 * says how many it fits. Nothing here approves anything, and nothing adds what isn't sorted yet.
 */
export function EpicBar({
  project: p,
  epic,
  ids,
  now,
  busy,
  change,
  hold,
  clear,
}: {
  project: Project;
  epic: string;
  ids: readonly string[];
  now: number;
  /** One change is still on its way. */
  busy: boolean;
  change: (change: Change) => void;
  /** Asks why first. */
  hold: () => void;
  clear: () => void;
}) {
  const { stages, lanes, priorities } = useContext(Config);
  const { items } = facts(p);
  const groups: Group[] = [
    {
      ...{ id: "status", name: "Status" },
      choices: stages.map((to) => ({
        ...{ id: to.id, name: moveSeveral(to) },
        change: { to: "status", id: to.id },
      })),
    },
    {
      ...{ id: "priority", name: "Priority" },
      choices: [
        ...priorities.map(({ id, name }): Choice => ({ id, name, change: { to: "priority", id } })),
        {
          ...{ id: "", name: `${display(priorities, p.priority)}, like the project` },
          change: { to: "priority", id: undefined },
        },
      ],
    },
    {
      ...{ id: "who", name: "Assignee" },
      choices: [
        { id: "you", name: "You", change: { to: "who", who: owner } },
        ...people(p).map(
          (who): Choice => ({
            id: personId(who),
            name: (
              <span>
                <bdi>{who.name}</bdi>
                {who.kind === "Agent" && " (agent)"}
              </span>
            ),
            change: { to: "who", who },
          }),
        ),
        { id: "nobody", name: "Unassigned", change: { to: "who", who: null } },
      ],
    },
    {
      ...{ id: "epic", name: "Move to epic" },
      choices: [
        ...otherEpics(p, epic, lanes).map(
          (one): Choice => ({
            id: one.id,
            name: <bdi>{one.title}</bdi>,
            change: { to: "epic", epic: one.id },
          }),
        ),
        { id: "none", name: "No epic", change: { to: "epic", epic: null } },
      ],
    },
  ];
  const more: Choice[] = [
    { id: "hold", name: "Put on hold…", change: { to: "hold", reason: "" }, ask: "hold" },
    ...(ids.some((id) => items.get(id)?.hold && !items.get(id)?.heldFor)
      ? [{ id: "unhold", name: "Take off hold", change: { to: "unhold" } } satisfies Choice]
      : []),
    { id: "park", name: "Keep for later", change: { to: "park" } },
    { id: "drop", name: "Won't do", change: { to: "drop" } },
  ];
  const draw = (choice: Choice, pick: (run: () => void) => void) => (
    <Fits
      key={choice.id}
      {...{ project: p, ids, now, busy }}
      name={choice.name}
      change={choice.change}
      press={() => pick(() => (choice.ask ? hold() : change(choice.change)))}
    />
  );
  return (
    <section className="epic-several" aria-label="Selected issues">
      <div>
        <b role="status">{ids.length} selected</b>
        {groups.map(({ id, name, choices }) => (
          <BarMenu key={id} name={name} wide={id !== "status"}>
            {(pick) => choices.map((choice) => draw(choice, pick))}
          </BarMenu>
        ))}
        <MoreOf groups={groups.slice(1)} more={more} draw={draw} />
        <button type="button" className="epic-x" aria-label="Clear selection" onClick={clear}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}

function BarMenu({
  name,
  wide,
  close,
  list,
  children,
}: {
  name: string;
  /** It is only there where the page is wide, and otherwise under More. */
  wide?: boolean;
  /** Its button was pressed. */
  close?: () => void;
  list?: Ref<HTMLUListElement>;
  children: (pick: (run: () => void) => void) => ReactNode;
}) {
  const { open, setOpen, box, toggle, pick } = usePopup();
  const id = useId();
  return (
    <div className="bar-menu" ref={box} data-wide={wide || undefined}>
      <button
        type="button"
        ref={toggle}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          close?.();
          setOpen(!open);
        }}
      >
        {name} <ChevronDown size={14} aria-hidden="true" />
      </button>
      <ul id={id} ref={list} className="popup" hidden={!open}>
        {open && children(pick)}
      </ul>
    </div>
  );
}
/** The rest, and in a narrow page also what has no button of its own there. */
function MoreOf({
  groups,
  more,
  draw,
}: {
  groups: Group[];
  more: Choice[];
  draw: (choice: Choice, pick: (run: () => void) => void) => ReactNode;
}) {
  const [inside, go] = useState<string>();
  const list = useRef<HTMLUListElement>(null);
  const was = useRef<string>(undefined);
  // What was pressed is gone with its list, so the focus goes to where that leads.
  useEffect(() => {
    if (inside === was.current) return;
    const to = inside ? ".bar-back" : `[data-group="${was.current}"]`;
    was.current = inside;
    list.current?.querySelector<HTMLElement>(to)?.focus();
  }, [inside]);
  const group = groups.find(({ id }) => id === inside);
  return (
    <BarMenu
      name="More"
      list={list}
      close={() => {
        was.current = undefined;
        go(undefined);
      }}
    >
      {(pick) =>
        group ? (
          <>
            <li>
              <button type="button" className="bar-back" onClick={() => go(undefined)}>
                <ChevronLeft size={16} aria-hidden="true" /> {group.name}
              </button>
            </li>
            {group.choices.map((choice) => draw(choice, pick))}
          </>
        ) : (
          <>
            {groups.map(({ id, name }) => (
              <li key={id} data-narrow>
                <button type="button" data-group={id} onClick={() => go(id)}>
                  {name}…
                </button>
              </li>
            ))}
            {more.map((choice) => draw(choice, pick))}
          </>
        )
      }
    </BarMenu>
  );
}

/** One choice, with how many of the ticked it fits where that isn't all of them. */
function Fits({
  project,
  ids,
  now,
  busy,
  name,
  change,
  press,
}: {
  project: Project;
  ids: readonly string[];
  now: number;
  busy: boolean;
  name: ReactNode;
  change: Change;
  press: () => void;
}) {
  const id = useId();
  const prefs = useContext(Config);
  const talk = useContext(InMessages);
  const { fits, left } = fitsOf(project, ids, change, { now, prefs, talk });
  const no = busy || !fits.length;
  return (
    <li>
      <button
        type="button"
        aria-disabled={no || undefined}
        aria-describedby={fits.length ? undefined : id}
        onClick={() => no || press()}
      >
        <span>{name}</span>
        {fits.length > 0 && left.length > 0 && (
          <small>
            {fits.length} of {ids.length}
          </small>
        )}
      </button>
      {!fits.length && (
        <small id={id}>
          {left.length > 3 ? "You can't do this for any of these." : leftWords(project, left)}
        </small>
      )}
    </li>
  );
}
