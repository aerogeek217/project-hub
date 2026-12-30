import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { ServerRequest, ServerState } from "../../packages/contracts/joined";
import { Help } from "./Help";
import { CopyText } from "./Requests";
import {
  canConfirm,
  canStillRemove,
  codeSays,
  goneSays,
  type JoinedState,
  leavesSays,
  leavesTitle,
  leftBy,
  outSays,
  type Row,
  type Rows,
  rowJoined,
  rowSays,
} from "./trustShown";

type Send = (input: ServerRequest) => Promise<ServerState | undefined>;
type Part = { at: JoinedState; rows: Rows; busy: boolean; send: Send };

/**
 * What the owner should see first (B106): that others were removed elsewhere, and that nothing from
 * another computer comes in yet.
 */
export function TrustFirst({ trouble, ...o }: Part & { trouble: ReactNode }) {
  const { at, rows, busy, send } = o;
  if (!at.trust) return null;
  const { alone, gone } = at.trust;
  const says = goneSays(gone, at.key, rows);
  return (
    <InSight>
      {says && (
        <div className="server-note" data-tone="warn">
          <p>{says}</p>
          <button
            type="button"
            className="soft"
            disabled={busy}
            onClick={() => void send({ type: "seen", keys: gone })}
          >
            Dismiss
          </button>
        </div>
      )}
      {alone && (
        <div className="server-note">
          <Confirm {...o} trouble={trouble} title="Which other computer is yours?">
            Nothing from your other computers comes in until you confirm one. Open Settings, then
            Sync on that computer, and enter the code here that you see on its screen.
          </Confirm>
        </div>
      )}
    </InSight>
  );
}
/** What is in here is in sight when the page opens, also where the owner had scrolled down to it. */
function InSight({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current?.childElementCount) box.current.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div ref={box} className="server-first">
      {children}
    </div>
  );
}

/** This computer's code, and whether what is done on each of the others counts here (B106, S08). */
export function TrustedComputers({ trouble, ...o }: Part & { trouble: ReactNode }) {
  const { at, rows, busy, send } = o;
  if (!at.trust) return null;
  const { inside, out } = rows;
  return (
    <>
      {inside.length > 1 && (
        <>
          <h4>This computer's code</h4>
          <div className="server-code">
            <CopyText text={at.trust.code} label="this computer's code" />
          </div>
          <p>{codeSays(rows)}</p>
        </>
      )}
      <h4>
        Computers{" "}
        <Help label="About confirmed computers">
          What you do on a confirmed computer counts here as done by you. That includes the
          computers you confirm on it. The server can't confirm one, only you can.
        </Help>
      </h4>
      <ul className="server-computers">
        {inside.map((row) => (
          <Inside key={row.key} row={row} {...o} />
        ))}
      </ul>
      {!at.trust.alone && canConfirm(rows) && (
        <Confirm {...o} trouble={trouble} title="Confirm a computer">
          Open Settings, then Sync on that computer, and enter the code here that you see on its
          screen.
        </Confirm>
      )}
      {out.length > 0 && (
        <details
          open={out.some((row) => at.fresh.includes(row.key) || canStillRemove(row)) || undefined}
        >
          <summary>Removed ({out.length})</summary>
          <ul className="server-computers">
            {out.map((row) => (
              <li key={row.key}>
                <span className="grow">
                  <bdi>{row.name}</bdi>
                  {at.fresh.includes(row.key) && <em>New</em>}
                  <small>
                    {[rowJoined(row, at.computers), outSays(row, at.computers, rows)]
                      .filter(Boolean)
                      .join(". ")}
                  </small>
                </span>
                {at.fresh.includes(row.key) && <WasMe one={row} busy={busy} send={send} />}
                {/* It left by itself, so nobody signed that it's out (B218). */}
                {canStillRemove(row) && (
                  <button
                    type="button"
                    className="soft"
                    disabled={busy}
                    aria-label={`Remove ${row.name}…`}
                    onClick={() => void send({ type: "remove", key: row.key })}
                  >
                    Remove…
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function Inside({ row, at, rows, busy, send }: Part & { row: Row }) {
  const [asks, ask] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  const { key, name, counts } = row;
  const mine = key === at.key;
  const isNew = at.fresh.includes(key);
  const asking = asks && row.leaves.length > 0;
  useEffect(() => {
    if (asked.current && !asking) button.current?.focus();
    asked.current = asking;
  }, [asking]);
  async function remove(stays?: string[]) {
    const next = await send({ type: "remove", key, ...(stays ? { stays } : {}) });
    const is = next?.at.state === "joined" && next.at.trust?.computers.find((c) => c.key === key);
    // After a no in the prompt the question stays, with what is ticked.
    if (is && is.counts === "removed") ask(false);
  }
  const says = rowSays(row, at.key, rows);
  return (
    <li>
      <span className="grow">
        <b>
          <bdi>{name}</bdi>
        </b>
        {mine && " (this computer)"}
        {isNew && <em>New</em>}
        {says && (
          <small className="server-counts" data-counts={counts}>
            {says}
          </small>
        )}
        <small>{rowJoined(row, at.computers)}</small>
      </span>
      {/* One that isn't confirmed yet is known by its code, and not by a button here. */}
      {isNew && counts !== "unknown" && <WasMe one={row} busy={busy} send={send} />}
      {!mine && !asking && (
        <button
          ref={button}
          type="button"
          className="soft"
          disabled={busy}
          aria-label={`Remove ${name}…`}
          onClick={() => (row.leaves.length ? ask(true) : void remove())}
        >
          Remove…
        </button>
      )}
      {asking && (
        <Leaves row={row} rows={rows} busy={busy} remove={remove} cancel={() => ask(false)} />
      )}
    </li>
  );
}

/** Before one goes: which of those that only it confirmed or removed are the owner's (B106). */
function Leaves({
  row,
  rows,
  busy,
  remove,
  cancel,
}: {
  row: Row;
  rows: Rows;
  busy: boolean;
  remove: (stays: string[]) => Promise<void>;
  cancel: () => void;
}) {
  const [ticked, tick] = useState<string[]>([]);
  const title = useRef<HTMLLegendElement>(null);
  useEffect(() => title.current?.focus(), []);
  const names = new Map([...rows.inside, ...rows.out].map((one) => [one.key, one.name]));
  const stays = row.leaves.map(({ key }) => key).filter((key) => ticked.includes(key));
  return (
    <form
      className="server-leaves"
      data-unsaved={stays.length ? "ticked" : undefined}
      onSubmit={(event) => {
        event.preventDefault();
        void remove(stays);
      }}
    >
      <fieldset>
        <legend ref={title} tabIndex={-1}>
          {leavesTitle(row)}
        </legend>
        <p>{leavesSays(row)}</p>
        {row.leaves.map(({ key, was }) => (
          <label key={key} className="check">
            <input
              type="checkbox"
              checked={ticked.includes(key)}
              disabled={busy}
              onChange={(event) =>
                tick(event.target.checked ? [...ticked, key] : ticked.filter((one) => one !== key))
              }
            />
            <span>
              <b>
                <bdi>{names.get(key) ?? "Another computer"}</bdi>
              </b>
              <small>{leftBy(row, was)}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="row">
        <button type="submit" className="primary" disabled={busy}>
          Remove {row.name}…
        </button>
        <button type="button" className="soft" disabled={busy} onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Where the owner enters the code of another computer, so that what is done on it counts here. */
function Confirm({
  at,
  busy,
  send,
  title,
  trouble,
  children,
}: Part & { title: string; trouble: ReactNode; children: ReactNode }) {
  const [code, type] = useState("");
  const counting = (state: ServerState["at"]) =>
    state.state === "joined" && state.trust
      ? state.trust.computers.filter(({ counts }) => counts === "counts").length
      : 0;
  async function confirm(event: FormEvent) {
    event.preventDefault();
    const next = await send({ type: "confirm", code });
    // It stays when the owner said no after all, or when it didn't work.
    if (next && counting(next.at) > counting(at)) type("");
  }
  return (
    <form data-unsaved={code.trim() ? true : undefined} onSubmit={(event) => void confirm(event)}>
      <h4>{title}</h4>
      <p>{children}</p>
      <div className="row">
        <label className="grow">
          The code of the other computer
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
          Confirm…
        </button>
      </div>
      <div role="alert">{trouble}</div>
    </form>
  );
}

export function WasMe({
  one,
  busy,
  send,
}: {
  one: { key: string; name: string };
  busy: boolean;
  send: Send;
}) {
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
