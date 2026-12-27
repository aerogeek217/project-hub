import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import type { JoinedComputer } from "../../packages/contracts/computers";
import type { ServerRequest, ServerStanding, ServerState } from "../../packages/contracts/joined";
import { atTime, dayOf } from "../../packages/core/dates";
import { letInBy, removedOn, serverNews, serverWords } from "../../packages/core/joined";
import { askServer } from "./catalog";
import { CopyText } from "./Requests";
import type { Server } from "./useServer";

/** While this computer waits to be let in, it asks this often whether it is. */
const askEveryMs = 3000;
type Send = (input: ServerRequest) => Promise<ServerState | undefined>;

/** Joins this computer to the owner's server, lets others in and removes them (B103, S07, ADR 0095). */
export function ServerSettings({ server: { state, set } }: { server: Server }) {
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const here = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const [said, say] = useState("");
  const was = useRef<ServerStanding>(undefined);
  useEffect(() => {
    if (!state) return;
    const news = was.current && serverNews(was.current, state.at);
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
  return (
    <section ref={box} className="reading server-settings" aria-label="Sync">
      <h3 ref={heading} tabIndex={-1}>
        Sync between computers
      </h3>
      <p role="status" className="sr-only">
        {said}
      </p>
      <div role="alert">
        {/* It goes while a step runs, so that the same words are read out once more after it. */}
        {failed && <p>That didn't work. Try again.</p>}
        {!failed && !busy && stop && <p>{serverWords(stop, minutes)}</p>}
      </div>
      {at.state === "none" && <Join name={at.name} secure={secure} busy={busy} send={send} />}
      {at.state === "waiting" && <Waiting at={at} busy={busy} send={send} />}
      {at.state === "joined" && <Joined at={at} busy={busy} send={send} />}
      {at.state === "removed" && (
        <>
          <p>
            This computer was removed from the server at {at.address}. Your projects are still here.
            If you want to join again, it gets a new code.
          </p>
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
        With a server that you run, the projects you choose are the same on all your computers. Each
        computer joins it once.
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
        What to call this computer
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
        On a computer that has joined, open Settings, then Sync, and enter the code under Add a
        computer. Leave this open while you do it.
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
function Joined({ at, busy, send }: Part<"joined">) {
  const [code, type] = useState("");
  const inside = at.computers.filter(({ removed }) => removed === undefined);
  const out = at.computers.filter(({ removed }) => removed !== undefined);
  async function add(event: FormEvent) {
    event.preventDefault();
    const next = await send({ type: "approve", code });
    // It stays when the owner said no after all, or when it didn't work.
    const now = next?.at.state === "joined" ? next.at.computers.length : 0;
    if (now > at.computers.length) type("");
  }
  return (
    <>
      <p>
        This computer has joined the server at {at.address}.
        {at.asked !== undefined && ` Hub read this list ${atTime(at.asked)}.`}
      </p>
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
      <form data-unsaved={code.trim() ? true : undefined} onSubmit={(event) => void add(event)}>
        <h4>Add a computer</h4>
        <p>
          On the other computer, open Settings, then Sync, and enter the address above. It then
          shows a code.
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
function WasMe({ one, busy, send }: { one: JoinedComputer; busy: boolean; send: Send }) {
  return (
    <button
      type="button"
      className="soft"
      disabled={busy}
      aria-label={`It was me: ${one.name}`}
      onClick={() => void send({ type: "seen", keys: [one.key] })}
    >
      It was me
    </button>
  );
}
/**
 * Keeps the focus in here when the button that had it goes, or can't be pressed for a while: after a
 * step, and also when an answer changes what is shown while the owner does nothing.
 */
function useFocusKept(heading: RefObject<HTMLElement | null>, busy: boolean) {
  const box = useRef<HTMLElement>(null);
  /** What had the focus in here last, until the owner went somewhere else. */
  const last = useRef<Element | null>(null);
  useEffect(() => {
    const heard = () => {
      const on = document.activeElement;
      last.current = on && box.current?.contains(on) ? on : null;
    };
    const pressed = ({ target }: Event) => {
      if (!last.current?.contains(target as Node)) last.current = null;
    };
    document.addEventListener("focusin", heard);
    document.addEventListener("pointerdown", pressed);
    return () => {
      document.removeEventListener("focusin", heard);
      document.removeEventListener("pointerdown", pressed);
    };
  }, []);
  useEffect(() => {
    const to = last.current;
    const lost = !document.activeElement || document.activeElement === document.body;
    if (busy || !to || !lost) return;
    const stays = to instanceof HTMLElement && to.isConnected && !to.matches(":disabled");
    (stays ? to : heading.current)?.focus();
  });
  return box;
}
