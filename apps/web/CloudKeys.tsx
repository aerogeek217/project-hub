import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { ServerRequest, ServerState } from "../../packages/contracts/joined";
import { type AgentKey, plainName } from "../../packages/contracts/keys";
import type { Level } from "../../packages/contracts/server";
import {
  aboutKey,
  changedKeys,
  cloudHosts,
  connectorHost,
  dayIn,
  isGood,
  keyLevelSays,
  keyLevels,
  mostDays,
  oneOfTwo,
  onlyConnector,
  seenKeys,
  usualDays,
} from "../../packages/core/cloudKeys";
import { withoutCode } from "../../packages/core/codeInName";
import { atTime } from "../../packages/core/dates";
import { serverWords } from "../../packages/core/joined";
import { askServer } from "./catalog";
import { useFocusKept } from "./focusKept";
import { Help } from "./Help";
import { CopyText } from "./Requests";
import type { Server } from "./useServer";

type Joined = Extract<ServerState["at"], { state: "joined" }>;
/** A key that was just made. The window has it until the owner is done with it, and nothing else does. */
type Made = NonNullable<ServerState["made"]>;
type MakeKey = Extract<ServerRequest, { type: "makeKey" }>;

/**
 * The keys of agents in the cloud (B105, A05, A06, ADR 0096): make one, see it once, put it where the
 * agent's app has it, change its projects (PH-181), and replace or revoke it. It is beside the access
 * of agents on this computer.
 */
export function CloudKeys({
  server,
  projects,
  names,
  runtime,
  openSync,
}: {
  server: Server;
  projects: readonly Project[];
  /** The agents with access on this computer, whose names a key can't have. */
  names: readonly string[];
  runtime: string | undefined;
  openSync: () => void;
}) {
  const { state, set } = server;
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const [said, say] = useState("");
  const [made, show] = useState<Made>();
  /** The key whose projects the owner is changing. */
  const [opened, open] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  /** What opened that and gets the focus back, once it can be pressed again. */
  const back = useRef<HTMLButtonElement>(null);
  const here = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const box = useFocusKept(heading, busy);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  /**
   * Shows what a step came to. The key itself stays in here. Once it's shown the owner knows of it.
   * When this page is gone by then nobody has the key, and it comes up as a new one.
   */
  function take({ made, ...next }: ServerState) {
    const { at } = next;
    if (!made || !here.current || at.state !== "joined") set(next);
    else {
      show(made);
      const freshAgents = at.freshAgents.filter((id) => id !== made.id);
      set({ ...next, at: { ...at, freshAgents } });
      void askServer({ type: "seen", keys: [], agents: [made.id] })
        .then(set)
        .catch(() => {});
    }
    return { ...next, made };
  }
  async function send(input: ServerRequest) {
    wait(true);
    fail(false);
    say("");
    try {
      return take(await askServer(input));
    } catch {
      fail(true);
      return undefined;
    } finally {
      if (here.current) wait(false);
    }
  }
  useEffect(() => {
    if (busy || !back.current) return;
    back.current.focus();
    back.current = null;
  });
  const joined = state?.at.state === "joined";
  useEffect(() => {
    if (!joined) return;
    let over = false;
    void askServer({ type: "check" })
      .then((next) => !over && set(next))
      .catch(() => {});
    return () => {
      over = true;
    };
  }, [joined, set]);
  if (!state) return null;
  const { at, stop, minutes } = state;
  const head = (
    <h3 ref={heading} tabIndex={-1}>
      Agents in the cloud{" "}
      <Help label="About agents in the cloud">
        An agent in the cloud works through your server, even while your computers are off. It needs
        a key for the projects you choose. No key can change your settings, your rules or who
        approves finished work, and no key can make another key or read any other project.
      </Help>
    </h3>
  );
  if (at.state !== "joined")
    return (
      <section ref={box} className="cloud-keys" aria-label="Agents in the cloud">
        {head}
        <p>
          Join your server first.{" "}
          <button type="button" className="text-link" onClick={openSync}>
            Open Sync settings
          </button>
        </p>
      </section>
    );
  const now = Date.now();
  const titles = new Map(projects.map((p) => [p.id, p.title]));
  const good = at.agents.filter((one) => isGood(one, now));
  const over = at.agents.filter((one) => !isGood(one, now));
  const changed = new Set(changedKeys(state).map(({ agent }) => agent.id));
  const isNew = (id: string) => at.freshAgents.includes(id) || changed.has(id);
  const about = { mine: at.key, computers: at.computers, changes: at.changes };
  const onServer = projects.filter(({ id }) => at.projects.includes(id));
  const row = (one: AgentKey) => {
    const fresh = isNew(one.id);
    const works = isGood(one, now);
    return (
      <li key={one.id}>
        <span className="grow">
          <b>
            <bdi>{withoutCode(one.name)}</bdi>
          </b>
          {fresh && <em>{changed.has(one.id) ? "Changed" : "New"}</em>}
          <small>{aboutKey(one, titles, about, now)}</small>
        </span>
        {(fresh || works) && (
          <span className="key-steps">
            {fresh && (
              <button
                type="button"
                className="soft"
                disabled={busy}
                aria-label={`It was me: ${withoutCode(one.name)}`}
                onClick={() => void send({ type: "seen", keys: [], ...seenKeys(state, [one.id]) })}
              >
                It was me
              </button>
            )}
            {works && (
              <>
                <button
                  ref={opened === one.id ? opener : undefined}
                  type="button"
                  className="soft"
                  disabled={busy}
                  aria-expanded={opened === one.id}
                  aria-label={`Change the projects of ${withoutCode(one.name)}…`}
                  onClick={() => open(opened === one.id ? undefined : one.id)}
                >
                  Change projects…
                </button>
                <button
                  type="button"
                  className="soft"
                  disabled={busy}
                  aria-label={`Replace the key of ${withoutCode(one.name)}…`}
                  onClick={() => void replace(one)}
                >
                  Replace…
                </button>
                <button
                  type="button"
                  className="soft"
                  disabled={busy}
                  aria-label={`Revoke the key of ${withoutCode(one.name)}…`}
                  onClick={() => void revoke(one)}
                >
                  Revoke…
                </button>
              </>
            )}
          </span>
        )}
        {works && opened === one.id && (
          <KeyProjects
            projects={onServer}
            agent={one}
            older={at.changes === undefined}
            busy={busy}
            save={(add, remove) => void change(one, add, remove)}
            close={close}
          />
        )}
        {works && made?.id !== one.id && (
          <details className="key-setup">
            <summary>Set up {withoutCode(one.name)}</summary>
            <Setup
              {...{ name: one.name, address: at.address, runtime, limited: !!one.addresses }}
            />
          </details>
        )}
      </li>
    );
  };
  function close() {
    back.current = opener.current;
    open(undefined);
  }
  async function change(one: AgentKey, add: string[], remove: string[]) {
    const next = await send({ type: "changeKeys", keys: [one.id], add, remove });
    if (next?.at.state !== "joined" || next.stop) return;
    const now = next.at.agents.find(({ id }) => id === one.id)?.projects ?? [];
    // The owner said no in Hub's own question, so what they chose stays.
    if (!add.every((id) => now.includes(id)) || remove.some((id) => now.includes(id))) return;
    close();
    say(`The projects of ${withoutCode(one.name)} are changed.`);
  }
  async function revoke(one: AgentKey) {
    const next = await send({ type: "revokeKey", id: one.id });
    if (next?.at.state !== "joined" || next.stop || isIn(next.at, one.id)) return;
    say(`The key of ${withoutCode(one.name)} is revoked.`);
    if (made?.id === one.id) show(undefined);
  }
  async function replace(one: AgentKey) {
    const { name, level, projects, addresses, id } = one;
    const next = await send({
      ...{ type: "makeKey", name, level, projects, connector: !!addresses, replaces: id },
      until: dayIn(usualDays, Date.now()),
    });
    if (next?.made) say(`${name} has a new key.`);
  }
  const shown = made && at.agents.find(({ id }) => id === made.id);
  return (
    <section ref={box} className="cloud-keys" aria-label="Agents in the cloud">
      {head}
      <p role="status" className="sr-only">
        {said}
      </p>
      <div role="alert">
        {failed && <p>That didn't work. Try again.</p>}
        {!failed && !busy && stop && <p>{serverWords(stop, minutes)}</p>}
      </div>
      {made && (
        <MadeKey
          key={made.id}
          {...{ made, runtime, address: at.address, name: shown?.name ?? "the agent" }}
          limited={!!shown?.addresses}
          done={() => {
            show(undefined);
            heading.current?.focus();
          }}
        />
      )}
      {good.length ? (
        <ul className="server-computers">{good.map(row)}</ul>
      ) : (
        <p>No agent in the cloud has a key.</p>
      )}
      {over.length > 0 && (
        <details open={over.some(({ id }) => isNew(id)) || undefined}>
          <summary>Revoked or expired ({over.length})</summary>
          <ul className="server-computers">{over.map(row)}</ul>
        </details>
      )}
      {at.asked !== undefined && <small>Last checked {atTime(at.asked)}.</small>}
      <NewKey
        projects={onServer}
        taken={[...names, ...good.map(({ name }) => name)]}
        busy={busy}
        make={async (input) => {
          const next = await send(input);
          if (next?.made) say(`${input.name} has a key now.`);
          return !!next?.made;
        }}
      />
    </section>
  );
}
const isIn = (at: Joined, id: string) =>
  at.agents.some((one) => one.id === id && isGood(one, Date.now()));

/** The projects of a key that is there (PH-181). Hub asks before it changes any. */
function KeyProjects(o: {
  /** Those that are on the server and here. */
  projects: readonly Project[];
  agent: AgentKey;
  /** The server is from before this. */
  older: boolean;
  busy: boolean;
  save: (add: string[], remove: string[]) => void;
  close: () => void;
}) {
  /** Only what the owner changed, so what another computer changes meanwhile isn't undone by this. */
  const [picked, pick] = useState<Readonly<Record<string, boolean>>>({});
  if (o.older) return <p role="alert">{serverWords("keyOlder")}</p>;
  const { projects: has } = o.agent;
  const isPicked = (id: string) => picked[id] ?? has.includes(id);
  const here = o.projects.map(({ id }) => id);
  const elsewhere = has.filter((id) => !here.includes(id)).length;
  const add = here.filter((id) => isPicked(id) && !has.includes(id));
  const remove = here.filter((id) => !isPicked(id) && has.includes(id));
  const none = has.length + add.length === remove.length;
  return (
    <form
      className="key-projects"
      onSubmit={(event) => {
        event.preventDefault();
        if (!none && add.length + remove.length) o.save(add, remove);
      }}
    >
      <fieldset>
        <legend>Projects that {withoutCode(o.agent.name)} has access to</legend>
        {o.projects.map(({ id, title }) => (
          <label key={id} className="check">
            <input
              type="checkbox"
              checked={isPicked(id)}
              onChange={(event) => pick({ ...picked, [id]: event.target.checked })}
            />
            <bdi>{title}</bdi>
          </label>
        ))}
      </fieldset>
      {elsewhere > 0 && (
        <p>
          {elsewhere === 1
            ? "It also has access to a project that isn't on this computer."
            : `It also has access to ${elsewhere} projects that aren't on this computer.`}
        </p>
      )}
      {none && <p role="alert">{serverWords("keyNone")}</p>}
      <span className="key-steps">
        <button
          type="submit"
          className="primary"
          disabled={o.busy || none || !(add.length + remove.length)}
        >
          Save…
        </button>
        <button type="button" className="soft" disabled={o.busy} onClick={o.close}>
          Cancel
        </button>
      </span>
    </form>
  );
}

/** The only time that Hub shows a key. */
function MadeKey(o: {
  made: Made;
  name: string;
  address: string;
  runtime: string | undefined;
  limited: boolean;
  done: () => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <section className="made-key" aria-label={`The key for ${o.name}`}>
      <h4 ref={title} tabIndex={-1}>
        The key for <bdi>{o.name}</bdi>
      </h4>
      <p>
        Copy the key now. Hub doesn't keep it, so it can't show it to you again. Anyone who has the
        key can use it, so don't put it in a chat or in a file that others can see. If your computer
        keeps a clipboard history, as Windows can, delete the key from there too.
      </p>
      <CopyText text={o.made.key} label="the key" />
      <Setup
        {...{ name: o.name, address: o.address, runtime: o.runtime, limited: o.limited }}
        secret={o.made.key}
      />
      <button type="button" className="primary" onClick={o.done}>
        I have the key
      </button>
    </section>
  );
}

/** For each app: where the key goes, how to see that it works and how to put in another one. */
function Setup(o: {
  name: string;
  address: string;
  runtime: string | undefined;
  /** Whether the key works only from certain addresses. Hub makes those only for connectors. */
  limited: boolean;
  secret?: string;
}) {
  const group = useId();
  const hosts = cloudHosts(o.address, o.secret, o.runtime).filter(
    ({ id }) => !o.limited || id === connectorHost,
  );
  const [picked, choose] = useState(hosts[0]?.id);
  // A key that was just made can turn out to be a limited one only once the list has it.
  const host = hosts.find(({ id }) => id === picked) ?? hosts[0];
  return (
    <div className="cloud-setup">
      <p>{o.limited ? onlyConnector : oneOfTwo}</p>
      {!o.limited && (
        <fieldset>
          <legend>Which app does it run in?</legend>
          {hosts.map(({ id, label }) => (
            <label key={id} className="check">
              <input
                type="radio"
                name={`cloud-${group}`}
                checked={id === picked}
                onChange={() => choose(id)}
              />
              {label}
            </label>
          ))}
        </fieldset>
      )}
      {host && (
        <dl>
          <dt>Where the key goes</dt>
          <dd>
            <p>{host.tried}</p>
            <ol>
              {host.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            {host.setup && (
              <figure aria-label={`${host.setup.label}, for ${o.name}`}>
                <CopyText text={host.setup.text} label={host.setup.label.toLowerCase()} />
              </figure>
            )}
            {host.note && <p>{host.note}</p>}
          </dd>
          {host.away && (
            <>
              <dt>How to keep it out of sessions on your computer</dt>
              <dd>
                {host.away.steps.map((step) => (
                  <p key={step}>{step}</p>
                ))}
                {host.away.setup && (
                  <figure aria-label={`${host.away.setup.label}, for ${o.name}`}>
                    <CopyText
                      text={host.away.setup.text}
                      label={host.away.setup.label.toLowerCase()}
                    />
                  </figure>
                )}
              </dd>
            </>
          )}
          <dt>How to check that it works</dt>
          <dd>{host.check} After that, the list here shows when the key was last used.</dd>
          <dt>How to replace it</dt>
          <dd>
            Choose Replace… beside the key. The old one stops working right away, and you get a new
            one. {host.replace}
          </dd>
        </dl>
      )}
    </div>
  );
}

const levels = Object.keys(keyLevels) as Level[];
function NewKey(o: {
  /** Those that are on the server. A key for another one would find nothing. */
  projects: readonly Project[];
  taken: readonly string[];
  busy: boolean;
  make: (input: MakeKey) => Promise<boolean>;
}) {
  const group = useId();
  const now = Date.now();
  const [name, call] = useState("");
  const [level, choose] = useState<Level>("work");
  const [picked, pick] = useState<readonly string[]>([]);
  const [until, setUntil] = useState(dayIn(usualDays, now));
  const [connector, only] = useState(false);
  if (!o.projects.length)
    return (
      <p>None of your projects are on the server yet, so there's nothing to make a key for.</p>
    );
  // One project needs no choice.
  const [first, ...others] = o.projects;
  const chosen = others.length ? picked.filter((id) => o.projects.some((p) => p.id === id)) : [];
  const ids = first && !others.length ? [first.id] : chosen;
  const duplicate = o.taken.some((one) => plainName(one) === plainName(name));
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (duplicate || !name.trim() || !ids.length) return;
    const input = { type: "makeKey", name: name.trim(), level, projects: ids, until, connector };
    if (await o.make(input as MakeKey)) {
      call("");
      pick([]);
    }
  }
  return (
    <form onSubmit={(event) => void submit(event)}>
      <h4>Make a key</h4>
      <label>
        Agent name
        <input
          placeholder="For example Night shift"
          maxLength={50}
          value={name}
          onChange={(event) => call(event.target.value)}
        />
      </label>
      {duplicate && (
        <p role="alert">Another agent has that name already. Choose a different one.</p>
      )}
      <fieldset>
        <legend>What it can do</legend>
        {levels.map((one) => (
          <label key={one} className="check">
            <input
              type="radio"
              name={`level-${group}`}
              checked={level === one}
              onChange={() => choose(one)}
            />
            <span>
              <b>{keyLevels[one]}</b> {keyLevelSays[one]}
            </span>
          </label>
        ))}
      </fieldset>
      {others.length ? (
        <fieldset>
          <legend>In which projects</legend>
          {o.projects.map((p) => (
            <label key={p.id} className="check">
              <input
                type="checkbox"
                checked={picked.includes(p.id)}
                onChange={(event) =>
                  pick(
                    event.target.checked
                      ? [...picked, p.id]
                      : picked.filter((other) => other !== p.id),
                  )
                }
              />
              <bdi>{p.title}</bdi>
            </label>
          ))}
        </fieldset>
      ) : (
        <p>
          The key works in <bdi>{first?.title}</bdi>, the only project on the server.
        </p>
      )}
      <label>
        Last day it works
        <input
          type="date"
          required
          min={dayIn(0, now)}
          max={dayIn(mostDays, now)}
          value={until}
          onChange={(event) => setUntil(event.target.value)}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={connector}
          onChange={(event) => only(event.target.checked)}
        />
        <span>
          <b>Only from Claude's connectors</b> The key then only works from the addresses that
          Anthropic publishes for connectors on claude.ai. Leave this off for any other app, such as
          Codex.
        </span>
      </label>
      <button
        type="submit"
        className="primary"
        disabled={o.busy || duplicate || !name.trim() || !ids.length || !until}
      >
        Make key…
      </button>
    </form>
  );
}
