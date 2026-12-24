import { ArrowLeft, BookOpen } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { RuleAbout } from "../../packages/contracts/rules";
import { aboutKey, cleaned, isSet } from "../../packages/core/rules";
import {
  leftOutSaid,
  nothingYet,
  shownAs,
  suggestionWords,
  titleOf,
} from "../../packages/core/rulesPage";
import { Slots } from "./AnswerForm";
import { ListRow, usePlace, useRows } from "./ListAndPane";
import { type Draft, emptyText, keepDraft, RuleEditor, useDrafts } from "./RuleEditor";
import { RuleOpen } from "./RuleOpen";
import { SuggestionOpen } from "./RuleSuggestion";
import type { Rules } from "./rulesData";
import { Named } from "./Said";
import { ProjectDot } from "./TopBar";
import { AfterLine } from "./Triage";
import { useInSight } from "./useInSight";
import { WhatItIs, whatId } from "./WhatNext";
import "./rulesPage.css";

/**
 * The owner's rules and documents for agents (B156, PH-67), a view of Agents: the list, and what is
 * open beside it. An agent can only suggest a change here. The list and the pane are those of the
 * Inbox, and nothing an agent does moves what the owner reads or types.
 */
const fieldsSelector = ".rule-fields :is(input,textarea)";
const [newRow, addRow] = ["new", "add"];
const rowOf = aboutKey;
const byTitle = (projects: readonly Project[]) =>
  [...projects].sort((a, b) => a.title.localeCompare(b.title));
export const suggestionRow = (id: string) => `suggestion:${id}`;

export function RulesPage({
  crumbs,
  projects,
  rules: { state, failed, send },
  keep,
  id,
}: {
  crumbs: ReactNode;
  projects: readonly Project[];
  rules: Rules;
  /** The row that shows now, which Back opens again after the owner has been elsewhere. */
  keep: (id: string | undefined) => void;
  /** The row to open with. */
  id?: string | undefined;
}) {
  if (!state)
    return (
      <section className="page" aria-label="Rules for agents">
        {crumbs}
        {failed ? (
          <p role="alert">Hub couldn't read your rules. Quit Hub and start it again.</p>
        ) : (
          <p>Loading your rules…</p>
        )}
      </section>
    );
  return <Page {...{ crumbs, projects, state, send, keep, id }} />;
}
function Page({
  crumbs,
  projects,
  state,
  send,
  keep,
  id,
}: Omit<Parameters<typeof RulesPage>[0], "rules"> & {
  state: NonNullable<Rules["state"]>;
  send: Rules["send"];
}) {
  const drafts = useDrafts();
  const place = usePlace(id, "shared");
  const { narrow, here = "shared", showsPane, showsList } = place;
  const box = useRef<HTMLElement>(null);
  const [said, say] = useState("");
  /** New each time the owner saves, so that what is open is drawn from what counts then. */
  const [turn, setTurn] = useState(0);
  /** The document a new one becomes, one for each that is saved. */
  const [fresh, setFresh] = useState(() => crypto.randomUUID() as string);
  const byId = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const nameOf = (about: RuleAbout) =>
    about.kind === "project" ? byId.get(about.project)?.title : undefined;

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
  const line = [
    "shared",
    ...inUse.map(({ about }) => rowOf(about)),
    newRow,
    ...ofProjects.map((p) => rowOf({ kind: "project", project: p.id })),
    ...(projects.length ? [addRow] : []),
    ...suggestions.map((one) => suggestionRow(one.id)),
    ...left.map(([row]) => row),
    ...shelf.map(({ about }) => rowOf(about)),
  ];
  const { openRow, back, ...rows } = useRows({
    ...{ place, box, line, keep },
    leave: () => say(""),
  });
  /** The owner asked to write, so the first field takes the focus once it is there. */
  const aim = useRef(false);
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
        <h2 id="rules-all">For every project</h2>
        <ul aria-labelledby="rules-all">
          {plain("shared", "The rules", sub("shared", versionOf({ kind: "shared" })))}
          {inUse.map(documentRow)}
          {plain(newRow, "Add a document…", sub(newRow, undefined))}
        </ul>
        {projects.length > 0 && (
          <>
            <h2 id="rules-one">For one project</h2>
            <ul aria-labelledby="rules-one">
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
              {plain(addRow, "Add rules for a project…")}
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
        close={() => {
          keepDraft(here, undefined);
          if (here === newRow) openRow("shared", narrow);
          else openRow(here, true);
        }}
        saved={(reply, { about }, another) => {
          keepDraft(here, undefined);
          const left = reply.hidden ? ` ${leftOutSaid(reply.hidden)}` : "";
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
            send={send}
            edit={(one, read) => startSuggested(one, read)}
            done={(text) => {
              const row = rowOf(suggested.about);
              wrote(line.includes(row) || text.startsWith("Added") ? row : "shared", text);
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
        project={about.kind === "project" ? byId.get(about.project) : undefined}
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
  function startSuggested(one: (typeof suggestions)[number], read: number) {
    aim.current = true;
    keepDraft(suggestionRow(one.id), draftOf(one, read, shownAs(state, one.about)?.text));
  }

  if (nothingYet(state) && !Object.keys(drafts).length && here === "shared")
    return (
      <section className="page ip rules" aria-label="Rules for agents" data-pane="">
        <div className="rule-empty-head">{crumbs}</div>
        <div className="ip-empty">
          <BookOpen size={36} aria-hidden="true" />
          <h2>Tell your agents how you want them to work</h2>
          <p>
            Write once what they may do, what to ask first and what never to do. Every agent gets it
            when it connects, in every project.
          </p>
          <div className="actions">
            <button type="button" className="primary" onClick={() => start({ kind: "shared" })}>
              Write the rules
            </button>
          </div>
        </div>
      </section>
    );
  return (
    <section
      className="page ip rules"
      aria-label="Rules for agents"
      data-pane={showsPane ? "" : undefined}
      ref={box}
      {...rows.page}
    >
      {list || <h1 className="sr-only">Rules for agents</h1>}
      {showsPane && (
        <div className="ip-right" tabIndex={-1}>
          <Pane
            key={`${here}:${here === newRow ? turn : ""}`}
            nav={here}
            back={narrow ? back : undefined}
          >
            {pane()}
          </Pane>
        </div>
      )}
      <div className="ip-after">
        <AfterLine after={said ? { text: said } : undefined} undo={undefined} link={() => {}} />
      </div>
    </section>
  );
}
/** What the owner gets to write on when they edit what an agent suggests. */
export const draftOf = (
  { id, by, about, text }: { id: string; by: string; about: RuleAbout; text: Draft["text"] },
  read: number,
  now: Draft["text"] | undefined,
): Draft => ({
  ...{ about, text: cleaned(text).text, read, base: now ?? emptyText(about) },
  from: { id, by },
});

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
  children,
}: {
  nav: string;
  back: (() => void) | undefined;
  children: ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  useInSight(scroll);
  // Nothing here goes into a fold of what isn't needed for the answer.
  const slots = useMemo(() => (bar ? { bar, more: bar } : undefined), [bar]);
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
