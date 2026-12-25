import { ArrowLeft } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { PlanningEntry } from "../../packages/contracts/planning";
import type { RuleAbout, RuleRole, RulesState } from "../../packages/contracts/rules";
import { definitions } from "../../packages/core/planning";
import { startFor } from "../../packages/core/roleMessages";
import { aboutKey, isSet } from "../../packages/core/rules";
import {
  confirmWords,
  leftOutSaid,
  markedWords,
  shownAs,
  suggestionWords,
  titleOf,
  toConfirm,
  toConfirmList,
} from "../../packages/core/rulesPage";
import {
  savedWith,
  savedWorkflows,
  versionBy,
  versionLabel,
  workflowRow,
} from "../../packages/core/savedWorkflows";
import { Slots } from "./AnswerForm";
import { useAnswerDesk } from "./Answers";
import { Divider } from "./Divider";
import { ListRow, usePlace, useRows } from "./ListAndPane";
import { ConfirmOpen, confirmRow } from "./RuleConfirm";
import {
  type Draft,
  editSuggestion,
  emptyText,
  keepDraft,
  RuleEditor,
  suggestionRow,
  useDrafts,
} from "./RuleEditor";
import { RuleOpen } from "./RuleOpen";
import { SuggestionOpen } from "./RuleSuggestion";
import { type Running, RunningWork } from "./RunningWork";
import { hasRules, type Rules } from "./rulesData";
import { Named } from "./Said";
import { SavedWorkflowOpen, type SavePlan, useWorkflowDrafts } from "./SavedWorkflow";
import { ProjectDot } from "./TopBar";
import { AfterLine } from "./Triage";
import { useFoot } from "./useFoot";
import { useInSight } from "./useInSight";
import { WhatItIs, whatId } from "./WhatNext";
import "./rulesPage.css";

/**
 * How agents work (B156, PH-67), a view of Agents: the owner's rules and documents, how to run work
 * with agents, and the workflows that were saved. The list, and what is open beside it, are those of
 * the Inbox. An agent can only suggest a change to a rule or a document, and nothing an agent does
 * moves what the owner reads or types.
 */
export const pageName = "How agents work";
export const runningRow = "running";
/** What there is while Hub can't read the rules. The rest of the page works without them. */
const unread: RulesState = { texts: [], roles: [], suggestions: [], missing: [] };
const fieldsSelector = ".rule-fields :is(input,textarea)";
const [newRow, addRow] = ["new", "add"];
const rowOf = aboutKey;
const byTitle = (projects: readonly Project[]) =>
  [...projects].sort((a, b) => a.title.localeCompare(b.title));

/** A new document that begins as something else, such as a workflow, has a row of its own. */
const isNewRow = (row: string) => row === newRow || row.startsWith(`${newRow}:`);

type Props = {
  crumbs: ReactNode;
  projects: readonly Project[];
  rules: Rules;
  /** Undefined in the browser demo, which has no agents to run. */
  running: Running | undefined;
  /** The journal that workflows are saved in. */
  entries: readonly PlanningEntry[] | undefined;
  plan: SavePlan;
  /** The row that shows now, which Back opens again after the owner has been elsewhere. */
  keep: (id: string | undefined) => void;
  /** The row to open with. */
  id?: string | undefined;
};
export function RulesPage(props: Props) {
  const { state, failed } = props.rules;
  if (state || failed || !hasRules()) return <Page {...props} />;
  return (
    <section className="page" aria-label={pageName}>
      {props.crumbs}
      <p>Loading your rules…</p>
    </section>
  );
}
function Page({
  crumbs,
  projects,
  rules: { state: read, send },
  running,
  entries,
  plan,
  keep,
  id,
}: Props) {
  const state = read ?? unread;
  /** Said instead of an empty list, which would look as if there were none. */
  const without = read
    ? undefined
    : "Hub couldn't read your rules and documents. Quit Hub and start it again.";
  const all = useMemo(() => definitions([...(entries ?? [])]), [entries]);
  const saved = useMemo(() => savedWorkflows(entries ?? []), [entries]);
  /** Whichever version of a workflow is open, its row is one. */
  const known = (row: string) => {
    if (row === confirmRow && !toConfirm(state)) return "shared";
    const one = row.startsWith("workflow:") && savedWith(saved, row.slice("workflow:".length));
    return one ? workflowRow(one.series) : row;
  };
  const writing = useWorkflowDrafts();
  const drafts = useDrafts();
  /** Whether something came that the owner has yet to confirm. It is the first thing here then. */
  const waits = toConfirm(state);
  const place = usePlace(id, waits ? confirmRow : "shared");
  const { narrow, here: at = "shared", showsPane, showsList } = place;
  const here = at === confirmRow && !waits ? "shared" : at;
  const box = useRef<HTMLElement>(null);
  const [said, say] = useState("");
  /** New each time the owner saves, so that what is open is drawn from what counts then. */
  const [turn, setTurn] = useState(0);
  /** Its content is there a moment after the pane is, and only then can its title take the focus. */
  const [, drawn] = useReducer((n: number) => n + 1, 0);
  /** The document a new one becomes, one for each that is saved. */
  const [fresh, setFresh] = useState(() => crypto.randomUUID() as string);
  const byId = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const titleIn = (project: string) => byId.get(project)?.title;
  const nameOf = (about: RuleAbout) =>
    about.kind === "project" ? titleIn(about.project) : undefined;

  const documents = state.texts.filter((one) => one.about.kind === "document");
  const shelf = documents.filter((one) => one.away);
  const inUse = documents.filter((one) => !one.away);
  const projectRow = here.startsWith("project:") ? here.slice("project:".length) : undefined;
  const ofProjects = byTitle(projects).filter((p) => {
    const about = { kind: "project", project: p.id } as const;
    return shownAs(state, about) || drafts[rowOf(about)] || p.id === projectRow;
  });
  const { suggestions } = state;
  /** One that comes while the owner is here goes to the end of the list, so nothing moves for it. */
  const [waited] = useState(suggestions.length > 0);
  /** Suggested texts the owner writes on, whose suggestion was answered in another window meanwhile. */
  const left = Object.entries(drafts).filter(
    ([row, draft]) =>
      row.startsWith("suggestion:") &&
      !suggestions.some((one) => suggestionRow(one.id) === row) &&
      draft,
  );
  const begun = Object.entries(drafts).filter(([row]) => row.startsWith(`${newRow}:`));
  const ofRules = [
    "shared",
    ...ofProjects.map((p) => rowOf({ kind: "project", project: p.id })),
    ...(projects.length ? [addRow] : []),
    ...inUse.map(({ about }) => rowOf(about)),
    newRow,
    ...begun.map(([row]) => row),
  ];
  const line = [
    ...(waits ? [confirmRow] : []),
    ...(without ? [] : ofRules),
    ...(running ? [runningRow] : []),
    ...saved.map(({ latest }) => workflowRow(latest.id)),
    ...suggestions.map((one) => suggestionRow(one.id)),
    ...left.map(([row]) => row),
    ...shelf.map(({ about }) => rowOf(about)),
  ];
  const { openRow, back, ...rows } = useRows({
    ...{ place, box, line, known, keep },
    leave: () => say(""),
  });
  /**
   * The owner asked to write, so the first field takes the focus once it is there. Also when they
   * asked for it in the Inbox, with a suggestion.
   */
  const aim = useRef(!!id?.startsWith("suggestion:") && !!drafts[id]);
  useEffect(() => {
    const field = aim.current && box.current?.querySelector<HTMLElement>(fieldsSelector);
    if (!field) return;
    aim.current = false;
    field.focus();
  });
  /** The owner saved something: what they get to see, and what is said of it. */
  const wrote = (row: string, text: string) => {
    openRow(row, true);
    setTurn((n) => n + 1);
    say(text);
  };

  // An answer the owner took back waits for them again, so it opens (B166).
  const { back: tookBack } = useAnswerDesk();
  const cameBack = useRef(tookBack);
  useEffect(() => {
    if (!tookBack || cameBack.current === tookBack) return;
    const again = tookBack.rows.find((row) =>
      suggestions.some((one) => suggestionRow(one.id) === row),
    );
    if (!again) return;
    cameBack.current = tookBack;
    wrote(again, "");
  });

  const toConfirming = () => openRow(confirmRow, true);
  const sub = (row: string, text: ReactNode) => (drafts[row] ? "Not saved yet" : text);
  const versionOf = (about: RuleAbout) => {
    const one = shownAs(state, about);
    return one ? (one.waits ? "Not confirmed yet" : `Version ${one.n}`) : "Nothing yet";
  };
  const documentRow = ({ about, text, waits }: (typeof documents)[number]) => (
    <li key={rowOf(about)}>
      <ListRow row={rows.row(rowOf(about))}>
        <span className="ip-main">
          <b>
            <bdi>{titleOf(about, text)}</bdi>
          </b>{" "}
          <span className="ip-where">
            <bdi>
              {sub(rowOf(about), waits ? "Not confirmed yet" : isSet(text) ? "" : text.when)}
            </bdi>
          </span>
        </span>
      </ListRow>
    </li>
  );
  const plain = (row: string, name: ReactNode, under?: ReactNode) => (
    <li key={row}>
      <ListRow row={rows.row(row)}>
        <span className="ip-main">
          <b>{name}</b> {under && <span className="ip-where">{under}</span>}
        </span>
      </ListRow>
    </li>
  );
  const list = showsList && (
    <div className="ip-list">
      <div className="ip-list-head">
        <div className="ip-title">{crumbs}</div>
        {waited && suggestions.length > 0 && (
          <p>
            <button
              type="button"
              className="text-link"
              onClick={() => openRow(suggestionRow(suggestions[0]?.id ?? ""), true)}
            >
              {suggestions.length === 1
                ? "1 suggestion waits for you"
                : `${suggestions.length} suggestions wait for you`}
            </button>
          </p>
        )}
      </div>
      <div className="ip-rows">
        {without ? (
          <p className="rule-unread" role="alert">
            {without}
          </p>
        ) : (
          <>
            {waits && (
              <ul aria-label="To confirm">
                {plain(
                  confirmRow,
                  confirmWords(state, titleIn).title,
                  `${toConfirmList(state, titleIn).length} to look at`,
                )}
              </ul>
            )}
            <h2 id="rules-yours">Your rules</h2>
            <ul aria-labelledby="rules-yours">
              {plain("shared", "For every project", sub("shared", versionOf({ kind: "shared" })))}
              {ofProjects.map((p) => {
                const about = { kind: "project", project: p.id } as const;
                return plain(
                  rowOf(about),
                  <bdi>{p.title}</bdi>,
                  <>
                    <ProjectDot id={p.id} /> {sub(rowOf(about), versionOf(about))}
                  </>,
                );
              })}
              {projects.length > 0 && plain(addRow, "Add rules for a project…")}
            </ul>
            <h2 id="rules-documents">Documents</h2>
            <ul aria-labelledby="rules-documents">
              {inUse.map(documentRow)}
              {plain(newRow, "Add a document…", sub(newRow, undefined))}
              {begun.map(([row, { about, text }]) =>
                plain(row, <bdi>{titleOf(about, text)}</bdi>, "Not saved yet"),
              )}
            </ul>
          </>
        )}
        {running && (
          <ul className="rule-running" aria-label="Running work">
            {plain(
              runningRow,
              "Running work with agents",
              "The runner, and what to tell each agent",
            )}
          </ul>
        )}
        {saved.length > 0 && (
          <>
            <h2 id="rules-workflows">Saved workflows ({saved.length})</h2>
            <ul aria-labelledby="rules-workflows">
              {saved.map(({ series, latest }) =>
                plain(
                  workflowRow(latest.id),
                  <bdi>{latest.content.title}</bdi>,
                  writing[series] ? (
                    "Not saved yet"
                  ) : (
                    <span>
                      <Named
                        text={`${latest.kind}, version ${versionLabel(latest)}`}
                        name={versionBy(latest).name ?? ""}
                      />
                    </span>
                  ),
                ),
              )}
            </ul>
          </>
        )}
        {/* Last, so that nothing above moves when an agent suggests something. */}
        {suggestions.length + left.length > 0 && (
          <>
            <h2 id="rules-suggested">Suggested by agents ({suggestions.length})</h2>
            <ul aria-labelledby="rules-suggested">
              {suggestions.map((one) =>
                plain(
                  suggestionRow(one.id),
                  <Named text={suggestionWords(one, state).row} name={one.by} />,
                  drafts[suggestionRow(one.id)] ? (
                    "Not saved yet"
                  ) : one.about.kind === "project" ? (
                    <bdi>{nameOf(one.about)}</bdi>
                  ) : (
                    ""
                  ),
                ),
              )}
              {left.map(([row, draft]) =>
                plain(row, <bdi>{titleOf(draft.about, draft.text)}</bdi>, "Not saved yet"),
              )}
            </ul>
          </>
        )}
        {shelf.length > 0 && (
          <>
            <h2 id="rules-away">Put away</h2>
            <ul aria-labelledby="rules-away">{shelf.map(documentRow)}</ul>
          </>
        )}
      </div>
    </div>
  );

  const aboutOf = (row: string): RuleAbout | undefined =>
    row === "shared"
      ? { kind: "shared" }
      : row === newRow
        ? { kind: "document", document: fresh }
        : row.startsWith("project:")
          ? { kind: "project", project: row.slice("project:".length) }
          : row.startsWith("document:")
            ? { kind: "document", document: row.slice("document:".length) }
            : undefined;
  const suggested = suggestions.find((one) => suggestionRow(one.id) === here);
  const shared = shownAs(state, { kind: "shared" });

  function editor(draft: Draft) {
    const { about, from } = draft;
    const now = shownAs(state, about);
    const others = from && !suggestions.some((one) => one.id === from.id);
    return (
      <RuleEditor
        key={`${here}:${rowOf(about)}`}
        draft={others ? { ...draft, from: undefined } : draft}
        change={(next) => keepDraft(here, next)}
        now={now}
        shared={shared?.text}
        project={nameOf(about)}
        send={send}
        state={state}
        marks={!!running}
        more={here === newRow}
        confirm={toConfirming}
        close={() => {
          keepDraft(here, undefined);
          const { back = "" } = draft;
          // Also to an earlier version of a workflow, which has no row of its own.
          if (line.some((one) => known(one) === known(back))) openRow(back, true);
          else if (isNewRow(here)) openRow("shared", narrow);
          else openRow(here, true);
        }}
        saved={(reply, { about, role }, another) => {
          keepDraft(here, undefined);
          const mark =
            about.kind === "document" && role !== undefined
              ? ` ${markedWords(state, about.document, role)}`
              : "";
          const left = `${mark}${reply.hidden ? ` ${leftOutSaid(reply.hidden)}` : ""}`;
          const n = shownAs(reply.state, about)?.n;
          setFresh(crypto.randomUUID());
          const now = shownAs(reply.state, about);
          if (another) {
            const title = titleOf(about, now?.text);
            setTurn((n) => n + 1);
            aim.current = true;
            return say(`Saved: ${title}.${left} Here's room for the next one.`);
          }
          wrote(now ? rowOf(about) : "shared", `${n ? `Saved as version ${n}.` : "Saved."}${left}`);
        }}
      />
    );
  }
  function pane() {
    if (here === runningRow && running)
      return (
        <RunningWork
          {...running}
          projects={[...projects]}
          rules={read}
          openDocument={(document) => openRow(rowOf({ kind: "document", document }), true)}
          writeMessage={(role) =>
            begin(`${newRow}:${role}`, { text: startFor(role), role, back: runningRow })
          }
        />
      );
    const workflow = here.startsWith("workflow:") ? here.slice("workflow:".length) : undefined;
    const one = workflow && savedWith(saved, workflow);
    if (one)
      return (
        <SavedWorkflowOpen
          key={one.series}
          {...{ saved: one, all, plan, say }}
          id={workflow}
          show={(row) => {
            // Another version of the same one is no other row.
            if (known(row) === known(here)) place.show(row);
            else openRow(row, true);
          }}
          toDocument={(id, text, others) => begin(`${newRow}:${id}`, { text, back: here, others })}
        />
      );
    if (without) return <p>{without}</p>;
    if (here === confirmRow)
      return (
        <ConfirmOpen
          {...{ state, send }}
          nameOf={titleIn}
          open={(about) => openRow(rowOf(about), true)}
          done={(text) => wrote("shared", text)}
        />
      );
    const draft = drafts[here];
    if (draft) return editor(draft);
    if (here === newRow) {
      const about = { kind: "document", document: fresh } as const;
      const text = emptyText(about);
      return editor({ about, text, read: 0, base: text });
    }
    if (here === addRow)
      return <PickProject {...{ projects, state, drafts }} open={openRow} edit={start} />;
    if (suggested)
      return (
        <>
          <WhatItIs
            is={{ text: suggestionWords(suggested, state).says, names: [suggested.by] }}
            id={whatId}
          />
          <SuggestionOpen
            key={suggested.id}
            one={suggested}
            state={state}
            project={nameOf(suggested.about)}
            only={suggested.only === undefined ? undefined : titleIn(suggested.only)}
            confirm={toConfirming}
            send={send}
            edit={(one, read) => startSuggested(one, read)}
            done={(text) => {
              const row = rowOf(suggested.about);
              // What came of it stands in the bar, with Undo.
              wrote(line.includes(row) || text.startsWith("Added") ? row : "shared", "");
            }}
          />
        </>
      );
    const about = aboutOf(here);
    const shown = about && shownAs(state, about);
    if (
      !about ||
      (about.kind === "document" && !shown) ||
      (about.kind === "project" && !byId.has(about.project))
    )
      return (
        <>
          <h2 tabIndex={-1}>This isn't here any more</h2>
          <p>It was answered or put away in the meantime.</p>
        </>
      );
    return (
      <RuleOpen
        key={turn}
        {...{ about, shown, shared, state, send }}
        marks={!!running}
        project={about.kind === "project" ? byId.get(about.project) : undefined}
        confirm={toConfirming}
        edit={() => start(about)}
        wrote={(text) => wrote(here, text)}
      />
    );
  }
  function start(about: RuleAbout) {
    aim.current = true;
    const shown = shownAs(state, about);
    const row = rowOf(about);
    const text = shown?.text ?? emptyText(about);
    if (!drafts[row]) keepDraft(row, { about, text, read: shown?.n ?? 0, base: text });
    if (row !== here) openRow(row);
  }
  /** A new document that begins as something else. What the owner typed in one before is still there. */
  function begin(row: string, more: Pick<Draft, "text" | "back" | "others"> & { role?: RuleRole }) {
    aim.current = true;
    const about = { kind: "document", document: crypto.randomUUID() } as const;
    if (!drafts[row]) keepDraft(row, { about, read: 0, base: emptyText(about), ...more });
    openRow(row);
  }
  function startSuggested(one: (typeof suggestions)[number], read: number) {
    aim.current = true;
    editSuggestion(one, state, read);
  }

  return (
    <section
      className="page ip rules"
      aria-label={pageName}
      data-pane={showsPane ? "" : undefined}
      ref={box}
      {...rows.page}
    >
      {list || <h1 className="sr-only">{pageName}</h1>}
      {list && !narrow && <Divider side="list" label="Width of the list" />}
      {showsPane && (
        <div className="ip-right" tabIndex={-1}>
          <Pane
            key={`${here}:${here === newRow ? turn : ""}`}
            nav={here}
            back={narrow ? back : undefined}
            drawn={drawn}
          >
            {pane()}
          </Pane>
        </div>
      )}
      <div className="ip-after">
        <AfterLine after={said ? { text: said } : undefined} />
      </div>
    </section>
  );
}
function PickProject({
  projects,
  state,
  open,
  edit,
}: {
  projects: readonly Project[];
  state: NonNullable<Rules["state"]>;
  open: (row: string, read?: boolean) => void;
  edit: (about: RuleAbout) => void;
}) {
  return (
    <>
      <h2 tabIndex={-1}>Which project is it for?</h2>
      <p className="ip-dim">Its rules add to the ones for every project.</p>
      <ul className="rule-pick">
        {byTitle(projects).map((p) => {
          const about = { kind: "project", project: p.id } as const;
          const has = shownAs(state, about);
          return (
            <li key={p.id}>
              <button
                type="button"
                className="text-link"
                onClick={() => (has ? open(rowOf(about), true) : edit(about))}
              >
                <ProjectDot id={p.id} /> <bdi>{p.title}</bdi>
              </button>
              {has && <span className="ip-dim">has rules of its own</span>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** What is open: it scrolls by itself, over the bar with its buttons. */
function Pane({
  nav,
  back,
  drawn,
  children,
}: {
  nav: string;
  back: (() => void) | undefined;
  /** Told once what is open is there. */
  drawn: () => void;
  children: ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  useInSight(scroll);
  useFoot(scroll, "rules");
  // Nothing here goes into a fold of what isn't needed for the answer.
  const slots = useMemo(() => (bar ? { bar, more: bar } : undefined), [bar]);
  useEffect(() => {
    if (slots) drawn();
  }, [slots, drawn]);
  return (
    <aside className="inbox-detail" aria-label="Details" data-nav={nav} data-stops>
      <div className="ip-scroll" ref={scroll}>
        <div className="ip-body">
          {back && (
            <div className="ip-head">
              <button type="button" className="soft ip-back" onClick={back}>
                <ArrowLeft size={16} aria-hidden="true" /> Back to the list
              </button>
            </div>
          )}
          {slots && <Slots.Provider value={slots}>{children}</Slots.Provider>}
        </div>
      </div>
      <div className="ip-foot">
        <div>
          <div className="ip-bar" ref={setBar} />
        </div>
      </div>
    </aside>
  );
}
