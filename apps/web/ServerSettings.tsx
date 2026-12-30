import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { ServerRequest, ServerStanding, ServerState } from "../../packages/contracts/joined";
import { atTime, dayOf } from "../../packages/core/dates";
import { letInBy, removedOn, serverNews, serverWords } from "../../packages/core/joined";
import { askServer } from "./catalog";
import { useFocusKept } from "./focusKept";
import { CopyText } from "./Requests";
import { TrustedComputers, TrustFirst, WasMe } from "./TrustedComputers";
import { canConfirm, removalSays, rowsOf, trustNews } from "./trustShown";
import type { Server } from "./useServer";

/** While this computer waits to be let in, it asks this often whether it is. */
const askEveryMs = 3000;
type Send = (input: ServerRequest) => Promise<ServerState | undefined>;

/** Joins this computer to the owner's server, lets others in and removes them (B103, S07, ADR 0095). */
export function ServerSettings({
  server: { state, set },
  openAccess,
}: {
  server: Server;
  /** The page with the keys of agents in the cloud (B105). */
  openAccess: () => void;
}) {
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const here = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  /** Whether the owner's last step was to confirm a computer, so that its answer stands there. */
  const [confirms, confirm] = useState(false);
  const [said, say] = useState("");
  const was = useRef<ServerStanding>(undefined);
  useEffect(() => {
    if (!state) return;
    const news =
      was.current &&
      [serverNews(was.current, state.at), trustNews(was.current, state.at)]
        .filter(Boolean)
        .join(" ");
    was.current = state.at;
    if (news) say(news);
  }, [state]);
  const box = useFocusKept(heading, busy);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  async function send(input: ServerRequest) {
    wait(true);
    fail(false);
    confirm(input.type === "confirm");
    try {
      const next = await askServer(input);
      set(next);
      return next;
    } catch {
      fail(true);
      return undefined;
    } finally {
      if (here.current) wait(false);
    }
  }
  const waiting = state?.at.state === "waiting";
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let over = false;
    const ask = async () => {
      const next = await askServer({ type: "check" }).catch(() => undefined);
      if (over) return;
      if (next) set(next);
      if (waiting) timer = setTimeout(() => void ask(), askEveryMs);
    };
    void ask();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [waiting, set]);
  if (!state) return null;
  const { at, stop, minutes, secure } = state;
  // It goes while a step runs, so that the same words are read out once more after it.
  const trouble = failed
    ? "That didn't work. Try again."
    : !busy && stop && serverWords(stop, minutes);
  const rows = at.state === "joined" && at.trust ? rowsOf(at) : undefined;
  const there =
    confirms && at.state === "joined" && (at.trust?.alone || (rows && canConfirm(rows)));
  return (
    <section ref={box} className="reading server-settings" aria-label="Sync">
      <h3 ref={heading} tabIndex={-1}>
        Sync between computers
      </h3>
      <p role="status" className="sr-only">
        {said}
      </p>
      <div role="alert">{trouble && !there && <p>{trouble}</p>}</div>
      {at.state === "none" && <Join name={at.name} secure={secure} busy={busy} send={send} />}
      {at.state === "waiting" && <Waiting at={at} busy={busy} send={send} />}
      {at.state === "joined" && (
        <Joined
          {...{ at, busy, send, openAccess }}
          trouble={there && trouble ? <p>{trouble}</p> : undefined}
        />
      )}
      {at.state === "removed" && (
        <>
          {at.removal ? (
            removalSays(at.removal, at.address).map((text) => <p key={text}>{text}</p>)
          ) : (
            <p>
              This computer was removed from the server at {at.address}. Your projects are still
              here. If you join again, this computer gets a new code.
            </p>
          )}
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void send({ type: "join", address: at.address, name: at.name })}
            >
              Start again
            </button>
            <button
              type="button"
              className="soft"
              disabled={busy}
              onClick={() => void send({ type: "leave" })}
            >
              Forget this server
            </button>
          </div>
        </>
      )}
    </section>
  );
}

type Part<S extends ServerStanding["state"]> = {
  at: Extract<ServerStanding, { state: S }>;
  busy: boolean;
  send: Send;
};
function Join(o: { name: string; secure: boolean; busy: boolean; send: Send }) {
  const [address, type] = useState("");
  const [name, call] = useState(o.name);
  if (!o.secure) return <p>{serverWords("unsealed")}</p>;
  return (
    <form
      data-unsaved={address.trim() || name !== o.name ? true : undefined}
      onSubmit={(event) => {
        event.preventDefault();
        void o.send({ type: "join", address, name });
      }}
    >
      <p>
        If you run a server for Hub, the projects you choose stay the same on all your computers.
        Each computer only has to join once.
      </p>
      <label>
        The server's address
        <input
          value={address}
          onChange={(event) => type(event.target.value)}
          placeholder="https://hub.example.com"
          maxLength={300}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
      </label>
      <label>
        Name of this computer
        <input value={name} onChange={(event) => call(event.target.value)} maxLength={60} />
      </label>
      <button
        type="submit"
        className="primary"
        disabled={o.busy || !address.trim() || !name.trim()}
      >
        Join…
      </button>
    </form>
  );
}
function Waiting({ at, busy, send }: Part<"waiting">) {
  return (
    <>
      <p>
        <bdi>{at.name}</bdi> hasn't joined yet. This is its code for the server at {at.address}:
      </p>
      <div className="server-code">
        <CopyText text={at.code} label="the code" />
      </div>
      <p>
        On a computer that has already joined, open Settings, then Sync, and enter the code under
        Add a computer. Keep this page open while you do that.
      </p>
      <p>
        If this is your first computer, put the code into the server's settings as{" "}
        <code>HUB_SETUP_CODE</code>.
      </p>
      <button
        type="button"
        className="soft"
        disabled={busy}
        onClick={() => void send({ type: "cancel" })}
      >
        Stop waiting
      </button>
    </>
  );
}
function Joined({
  trouble,
  openAccess,
  ...o
}: Part<"joined"> & { trouble: ReactNode; openAccess: () => void }) {
  const { at, busy, send } = o;
  const [code, type] = useState("");
  async function add(event: FormEvent) {
    event.preventDefault();
    const next = await send({ type: "approve", code });
    // It stays when the owner said no after all, or when it didn't work.
    const now = next?.at.state === "joined" ? next.at.computers.length : 0;
    if (now > at.computers.length) type("");
  }
  return (
    <>
      {at.trust && <TrustFirst {...o} rows={rowsOf(at)} trouble={trouble} />}
      <p>
        This computer has joined the server at {at.address}.
        {at.asked !== undefined && ` The list was last checked ${atTime(at.asked)}.`}
      </p>
      {at.trust ? (
        <TrustedComputers {...o} rows={rowsOf(at)} trouble={trouble} />
      ) : (
        <Computers {...o} />
      )}
      <form data-unsaved={code.trim() ? true : undefined} onSubmit={(event) => void add(event)}>
        <h4>Add a computer</h4>
        <p>
          On the other computer, open Settings, then Sync, and enter the address above. You'll see a
          code there. Enter it here.
        </p>
        <div className="row">
          <label className="grow">
            The code it shows
            <input
              value={code}
              onChange={(event) => type(event.target.value)}
              placeholder="XXXX-XXXX-XXXX"
              maxLength={60}
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <button type="submit" className="primary" disabled={busy || !code.trim()}>
            Add…
          </button>
        </div>
      </form>
      <p>
        Each agent in the cloud needs a key.{" "}
        <button type="button" className="text-link" onClick={openAccess}>
          Open Agent access
        </button>
      </p>
      <button
        type="button"
        className="soft"
        disabled={busy}
        onClick={() => void send({ type: "leave" })}
      >
        Leave the server…
      </button>
    </>
  );
}
/** The computers as the server lists them, for as long as the desktop can't say who counts (B106). */
function Computers({ at, busy, send }: Part<"joined">) {
  const inside = at.computers.filter(({ removed }) => removed === undefined);
  const out = at.computers.filter(({ removed }) => removed !== undefined);
  return (
    <>
      <h4>Computers</h4>
      <ul className="server-computers">
        {inside.map((one) => (
          <li key={one.key}>
            <span className="grow">
              <b>
                <bdi>{one.name}</bdi>
              </b>
              {one.key === at.key && " (this computer)"}
              {at.fresh.includes(one.key) && <em>New</em>}
              <small>
                Joined on {dayOf(one.joined)}, {letInBy(one, at.computers)}
              </small>
            </span>
            {at.fresh.includes(one.key) && <WasMe {...{ one, busy, send }} />}
            {one.key !== at.key && (
              <button
                type="button"
                className="soft"
                disabled={busy}
                aria-label={`Remove ${one.name}…`}
                onClick={() => void send({ type: "remove", key: one.key })}
              >
                Remove…
              </button>
            )}
          </li>
        ))}
      </ul>
      {out.length > 0 && (
        <details open={out.some(({ key }) => at.fresh.includes(key)) || undefined}>
          <summary>Removed ({out.length})</summary>
          <ul className="server-computers">
            {out.map((one) => (
              <li key={one.key}>
                <span className="grow">
                  <bdi>{one.name}</bdi>
                  {at.fresh.includes(one.key) && <em>New</em>}
                  <small>
                    Joined on {dayOf(one.joined)}, {letInBy(one, at.computers)}.{" "}
                    {removedOn(one, at.computers, dayOf(one.removed ?? one.joined))}
                  </small>
                </span>
                {at.fresh.includes(one.key) && <WasMe {...{ one, busy, send }} />}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
