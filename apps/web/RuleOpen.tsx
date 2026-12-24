import { useId, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type RuleAbout,
  type RuleRole,
  type RuleShown,
  type RulesState,
  type RuleText,
  ruleParts,
} from "../../packages/contracts/rules";
import { dayOf, moment } from "../../packages/core/dates";
import { listed } from "../../packages/core/requests";
import { roleIn } from "../../packages/core/roleMessages";
import { ruleChanges } from "../../packages/core/ruleChanges";
import { isEmpty, isSet } from "../../packages/core/rules";
import { rulesFrom } from "../../packages/core/rulesDesk";
import {
  letters,
  markedWords,
  roleNames,
  titleOf,
  toConfirm,
  toConfirmRoles,
  unconfirmed,
  unconfirmedWords,
  wentWrong,
} from "../../packages/core/rulesPage";
import { atConnect, documentRow, partNames } from "../../packages/core/rulesText";
import { InBar } from "./AnswerForm";
import { StopLine, useAsRead } from "./asRead";
import { useIsHere } from "./InboxPanes";
import { Markdown } from "./Markdown";
import { firstClick } from "./press";
import { RoleChoice } from "./RoleMessage";
import { Fold, RuleBeside, RuleShownText } from "./RuleSaid";
import type { Rules } from "./rulesData";
import { whatId } from "./WhatNext";

/** One text of the owner's rules, open (B156): what it says, its earlier versions and what agents get of it. */

type Common = {
  state: RulesState;
  project: Pick<Project, "id" | "key" | "title"> | undefined;
  send: Rules["send"];
  /** A write went through. Says what came of it. */
  wrote: (text: string) => void;
};
const setIn = (one: RuleShown | undefined) =>
  one && isSet(one.text) && !isEmpty(one.text) ? one.text : undefined;

export function RuleOpen({
  about,
  shown: latest,
  shared: sharedNow,
  edit,
  marks,
  ...common
}: Common & {
  /** Whether a document can be marked as a message, which the browser demo has no use for. */
  marks: boolean;
  about: RuleAbout;
  shown: RuleShown | undefined;
  /** The rules for every project. */
  shared: RuleShown | undefined;
  edit: () => void;
}) {
  const { state, project, send, wrote } = common;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const here = useIsHere();
  // What another window saves doesn't change what is being read here.
  const asRead = useAsRead(
    { shown: latest, shared: sharedNow },
    JSON.stringify([latest?.n, latest?.away, about.kind === "project" && sharedNow?.n]),
  );
  const { shown, shared } = asRead.value;
  const document =
    about.kind === "document" && shown && !isSet(shown.text) ? shown.text : undefined;
  const own = setIn(shown);
  const above = about.kind === "project" ? setIn(shared) : undefined;
  async function write(input: Parameters<typeof send>[0], text: string) {
    if (busy) return;
    setBusy(true);
    const reply = await send(input);
    setBusy(false);
    if (reply.ok) return wrote(text);
    if (here.current) setError(wentWrong(reply));
  }
  const shelve = (away: boolean) =>
    about.kind === "document" &&
    void write(
      { type: "shelve", requestId: crypto.randomUUID(), document: about.document, away },
      away
        ? `Put away. Agents don't get it any more.${role ? ` What you tell ${roleNames[role]} is Hub's own text until you bring it back.` : ""}`
        : "It's back in the list agents get.",
    );
  const role = about.kind === "document" ? roleIn(state, about.document) : undefined;
  const mark = (to: RuleRole | null) =>
    about.kind === "document" &&
    void write(
      { type: "role", requestId: crypto.randomUUID(), document: about.document, role: to },
      markedWords(state, about.document, to),
    );
  return (
    <>
      <div className="rule-top">
        <h2 tabIndex={-1}>
          <bdi>{titleOf(about, shown?.text, project?.title)}</bdi>
        </h2>
        <div className="actions">
          {shown?.away ? (
            <button type="button" className="soft" onClick={firstClick(() => shelve(false))}>
              Bring it back
            </button>
          ) : (
            <>
              {(document || own) && (
                <button type="button" className="soft" onClick={firstClick(edit)}>
                  Edit
                </button>
              )}
              {document && (
                <button type="button" className="soft" onClick={firstClick(() => shelve(true))}>
                  Put away
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {shown && (
        <p className="ip-dim rule-under">
          Version {shown.n}, {moment(shown.at)}
          {shown.away && `. Put away on ${dayOf(shown.away)}, so agents don't get it.`}
        </p>
      )}
      <p className="rule-tells">
        {about.kind === "document"
          ? "Agents see this in their list and open it when they need it. Hub can't check whether they work as it says."
          : "Agents read this when they connect. Hub can't make them keep to it, for example when they merge or delete files."}
      </p>
      {document ? (
        <>
          <p>
            <b>When to read it:</b> {document.when}
          </p>
          {marks && about.kind === "document" && !shown?.away && (
            <RoleChoice
              state={state}
              document={about.document}
              value={role ?? null}
              choose={mark}
            />
          )}
          {marks && role && shown?.away && (
            <p>
              It's still marked as your message for {roleNames[role]}. Hub gives you its own text
              there until you bring it back.
            </p>
          )}
          <RuleShownText text={document} />
        </>
      ) : above || (about.kind === "project" && own) ? (
        <ForOneProject own={own} shared={above} edit={edit} />
      ) : own ? (
        <RuleShownText text={own} />
      ) : (
        <Nothing about={about} edit={edit} />
      )}
      {shown && shown.versions.length > 1 && (
        <Fold title={`Earlier versions (${shown.versions.length - 1})`}>
          <Earlier
            shown={shown}
            send={send}
            use={(text, again) =>
              void write(
                {
                  ...{ type: "save", requestId: crypto.randomUUID() },
                  ...{ about, text, read: shown.n, again },
                },
                `Version ${again} counts again. It's saved as version ${shown.n + 1}.`,
              )
            }
          />
        </Fold>
      )}
      {!shown?.away && <WhatAgentsGet about={about} state={state} project={project} />}
      <InBar>
        <StopLine
          stop={
            asRead.newer
              ? { text: "This was changed in another window.", show: asRead.show }
              : undefined
          }
        />
        {error && <p role="alert">{error}</p>}
        <Restored state={state} send={send} wrote={wrote} />
      </InBar>
    </>
  );
}
function Nothing({ about, edit }: { about: RuleAbout; edit: () => void }) {
  return (
    <div className="rule-none">
      <p>
        {about.kind === "project"
          ? "This project has no rules of its own, and there are none for every project yet."
          : "Write once what agents may do, what they ask you first and what they never do. Every agent gets it when it connects, in every project."}
      </p>
      <button type="button" className="primary" onClick={firstClick(edit)}>
        {about.kind === "project" ? "Add rules for this project" : "Write the rules"}
      </button>
    </div>
  );
}

/** What counts in one project: its own beside the ones for every project, part by part. */
function ForOneProject({
  own,
  shared,
  edit,
}: {
  own: RuleText | undefined;
  shared: RuleText | undefined;
  edit: () => void;
}) {
  const [mine, all] = [own, shared].map((text) => (text && isSet(text) ? text : undefined));
  return (
    <div className="rule-text">
      {!mine && (
        <div className="rule-none">
          <p>This project has no rules of its own. The ones for every project count here.</p>
          <button type="button" className="primary" onClick={firstClick(edit)}>
            Add rules for this project
          </button>
        </div>
      )}
      {ruleParts.map((part) => {
        const [every, here] = [all?.[part], mine?.[part]];
        if (!every && !here) return null;
        return (
          <section key={part} aria-label={partNames[part]}>
            <h3>{partNames[part]}</h3>
            {every && (
              <div className="rule-shared">
                <small>For every project</small>
                <Markdown text={every} />
              </div>
            )}
            {here && (
              <div className="rule-own">
                {every && <small>Only here</small>}
                <Markdown text={here} />
              </div>
            )}
          </section>
        );
      })}
      {mine && all && (
        <p className="hint">
          Where the two disagree, this project's own count. Only what is under Never for every
          project always counts.
        </p>
      )}
    </div>
  );
}

type Past = { n: number; at: string; text: RuleText };
function Earlier({
  shown,
  send,
  use,
}: {
  shown: RuleShown;
  send: Rules["send"];
  use: (text: RuleText, n: number) => void;
}) {
  const [open, setOpen] = useState<Past>();
  const [failed, setFailed] = useState(false);
  const changes = open && ruleChanges(open.text, shown.text);
  async function look(n: number) {
    if (open?.n === n) return setOpen(undefined);
    const reply = await send({ type: "version", about: shown.about, n });
    setFailed(!reply.ok);
    setOpen(reply.ok ? reply.version : undefined);
  }
  return (
    <>
      {failed && <p role="alert">Hub couldn't open this version. Please try again.</p>}
      <ul className="rule-versions">
        {shown.versions
          .filter(({ n }) => n !== shown.n)
          .map(({ n, at, from, again }) => (
            <li key={n}>
              <button
                type="button"
                className="text-link"
                aria-expanded={open?.n === n}
                onClick={() => void look(n)}
              >
                Version {n}, {moment(at)}
              </button>
              {(from || again) && (
                <span className="ip-dim">
                  {from ? "suggested by an agent" : `the same as version ${again}`}
                </span>
              )}
              {open?.n === n && changes && (
                <div className="rule-past">
                  {changes.fields.length ? (
                    <RuleBeside fields={changes.fields} sides={[`Version ${n}`, "Now"]} />
                  ) : (
                    <p>It says the same as now.</p>
                  )}
                  {!!changes.fields.length && !!changes.same.length && (
                    <p className="ip-dim">The same in both: {listed(changes.same)}.</p>
                  )}
                  {!!changes.fields.length && !shown.away && (
                    <div className="actions">
                      <button
                        type="button"
                        className="soft"
                        onClick={firstClick(() => use(open.text, n))}
                      >
                        Use this version again
                      </button>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
      </ul>
    </>
  );
}

/** The very text agents receive, worked out by what sends it. */
function WhatAgentsGet({
  about,
  state,
  project,
}: Pick<Common, "state" | "project"> & { about: RuleAbout }) {
  const now = rulesFrom(
    state,
    about.kind === "project" ? { project: { id: about.project, key: project?.key } } : {},
  );
  const start = atConnect(now);
  const one = state.texts.find(
    (text) =>
      about.kind === "document" &&
      text.about.kind === "document" &&
      text.about.document === about.document,
  );
  const row = now.documents.find(({ document }) => document === one?.number);
  if (about.kind === "document")
    return (
      <Fold title="What agents get">
        {row && one && !isSet(one.text) ? (
          <>
            <p>This line, in the list they get with the rules:</p>
            <pre className="rule-plain">{documentRow(row)}</pre>
            <p>And this, once they open it ({letters(one.text.body.length)}):</p>
            <pre className="rule-plain">{one.text.body}</pre>
          </>
        ) : (
          <p>Nothing. {unconfirmed(state) && "They get it once you've confirmed what is here."}</p>
        )}
      </Fold>
    );
  return (
    <Fold title="What agents get">
      {start ? (
        <>
          <p>
            {now.state === "waits"
              ? `Until you've confirmed what is here, agents get this when they connect (${letters(start.length)}). Hub's own guide comes after it.`
              : `Every agent ${about.kind === "project" ? "in this project " : ""}gets this text when it connects (${letters(start.length)}). Hub's own guide comes after it. Some programs cut off the end, so your rules come first.`}
          </p>
          <pre className="rule-plain">{start}</pre>
        </>
      ) : (
        <p>Only Hub's own guide, because there are no rules yet.</p>
      )}
    </Fold>
  );
}

/** What came with a restored backup counts once the owner has read it. */
export function Restored({ state, send, wrote }: Pick<Common, "state" | "send" | "wrote">) {
  const id = useId();
  const [error, setError] = useState("");
  if (!toConfirm(state)) return null;
  const { says, button } = unconfirmedWords(state);
  const waited = unconfirmed(state);
  const use = async () => {
    const seen = [...state.texts, ...state.roles].map(({ digest }) => digest);
    const reply = await send({ type: "use", seen });
    if (reply.ok)
      wrote(waited ? "Agents get these rules from now on." : "These are your messages.");
    else setError(wentWrong(reply));
  };
  return (
    <div className="req-form rule-restored">
      {error && <p role="alert">{error}</p>}
      <p id={id}>{says}</p>
      {toConfirmRoles(state).map((text) => (
        <p key={text}>{text}</p>
      ))}
      <div className="actions">
        <button
          type="button"
          className="primary"
          data-answer
          aria-describedby={id}
          onClick={firstClick(() => void use())}
        >
          {button}
        </button>
      </div>
    </div>
  );
}
/** The same in the Inbox, which leads to the page they are on (B156). */
export function RestoredOpen({ state, read }: { state: RulesState; read: () => void }) {
  return (
    <>
      <h2 tabIndex={-1} aria-describedby={whatId}>
        {unconfirmed(state) ? "Your rules for agents" : "Your messages for agents"}
      </h2>
      <p>{unconfirmedWords(state).says}</p>
      <InBar>
        <div className="actions">
          <button type="button" className="primary" data-answer onClick={firstClick(read)}>
            Open How agents work
          </button>
        </div>
      </InBar>
    </>
  );
}
