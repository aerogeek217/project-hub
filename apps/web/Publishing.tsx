import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type {
  PublishCard,
  PublishingRequest,
  PublishingState,
} from "../../packages/contracts/publishing";
import {
  addressOf,
  adminOf,
  cardLine,
  cardOf,
  foldNote,
  goodName,
  homeOf,
  nameFor,
  onlineLine,
  publishStops,
  sendingLine,
  sharedLine,
  stopLine,
} from "../../packages/core/publishing";
import { Artwork, type CoverIs } from "./Artwork";
import { publishing, publishingReady } from "./catalog";
import { Fold } from "./Fold";
import { Help } from "./Help";
import { firstClick } from "./press";
import { CopyText } from "./Requests";

/**
 * Publishing a project to the owner's own site (PH-113, ADR 0201): a fold in its Details, and the
 * key in Settings. The files and the key are picked and confirmed in the system's own windows.
 */

/** How often a running upload is asked for. It asks this computer alone. */
const everyMs = 700;

function usePublishing(projectId?: string) {
  const [state, set] = useState<PublishingState>();
  const [busy, setBusy] = useState(false);
  const [failed, fail] = useState(false);
  const running = useRef(false);
  /** One at a time. What it came to, or undefined when Hub couldn't be asked. */
  const send = useCallback(async (input: PublishingRequest) => {
    if (running.current) return undefined;
    running.current = true;
    setBusy(true);
    fail(false);
    try {
      const now = await publishing(input);
      set(now);
      return now;
    } catch {
      fail(true);
      return undefined;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  const on = projectId === undefined ? {} : { projectId };
  useEffect(() => {
    if (publishingReady()) void send({ type: "status", ...on });
  }, [projectId, send]);
  const sending = !!state?.sending;
  useEffect(() => {
    if (!sending || projectId === undefined) return;
    const again = () =>
      void publishing({ type: "status", projectId })
        .then(set)
        .catch(() => {});
    const timer = setInterval(again, everyMs);
    return () => clearInterval(timer);
  }, [sending, projectId]);
  return { state, busy, failed, send, on };
}
type Publish = ReturnType<typeof usePublishing>;

/** What the last step came to. A stop is said until the next one. */
function Said({ state, failed, done }: { state: PublishingState; failed: boolean; done?: string }) {
  const says = failed ? "That didn't work. Try again." : (stopLine(state) ?? done);
  return <p role="status">{says}</p>;
}

/** How to get a key, and the button that takes it from the clipboard. */
function SaveKey({ hub, first }: { hub: Publish; first: boolean }) {
  const { state, busy, send, on } = hub;
  if (!state) return null;
  if (!state.secure) return <p>{publishStops.unsealed}</p>;
  return (
    <>
      <ol>
        <li>On your website's admin page, press Create key.</li>
        <li>Copy the key.</li>
        <li>Press Paste key here.</li>
      </ol>
      <div className="actions">
        <button
          type="button"
          className={first ? "primary" : "soft"}
          aria-disabled={busy || undefined}
          onClick={() => void send({ type: "saveKey", ...on })}
        >
          Paste key
        </button>
      </div>
    </>
  );
}

const aboutKey = (
  <Help label="About the publishing key">
    The key can only put projects on your website. It can't open or change your links. Each computer
    has its own, and you can revoke one on the admin page.
  </Help>
);
/** The key on this computer, in Settings. */
export function PublishingSettings() {
  const hub = usePublishing();
  const { state, busy, failed, send } = hub;
  const [replaces, setReplaces] = useState(false);
  return (
    <section className="reading publishing" aria-label="Publishing">
      {state?.domain ? (
        <>
          <p>
            Hub can publish to <b>{state.domain}</b> from this computer. You publish in a project's
            Details. {aboutKey}
          </p>
          <CopyText text={adminOf(state.domain)} label="the address of the admin page" />
          <div className="actions">
            <button
              type="button"
              className="soft"
              aria-expanded={replaces}
              onClick={() => setReplaces(!replaces)}
            >
              Replace key
            </button>
            <button
              type="button"
              className="soft"
              aria-disabled={busy || undefined}
              onClick={() => void send({ type: "removeKey" })}
            >
              Remove key
            </button>
          </div>
          {replaces && <SaveKey hub={hub} first={false} />}
        </>
      ) : (
        state && (
          <>
            <p>
              With a key, Hub can put your projects on your own website for friends to see.{" "}
              {aboutKey}
            </p>
            <SaveKey hub={hub} first />
          </>
        )
      )}
      {state && <Said state={state} failed={failed} />}
      {!state && failed && (
        <p role="alert">Hub couldn't read this. Close Settings and try again.</p>
      )}
    </section>
  );
}

/** What to publish and under which address. Hub asks once more before it keeps that. */
function Choose({ project, hub, close }: { project: Project; hub: Publish; close?: () => void }) {
  const { state, busy, send } = hub;
  const id = useId();
  const [name, setName] = useState(state?.place?.name ?? nameFor(project.title));
  const [wrong, setWrong] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function pick(kind: "folder" | "file") {
    if (busy) return;
    const bad = !goodName(name.trim());
    setWrong(bad);
    if (bad) return input.current?.focus();
    const now = await send({ type: "choose", projectId: project.id, kind, name: name.trim() });
    if (now?.place && !now.stopped) close?.();
  }
  return (
    <form
      className="publish-choose"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void pick("folder");
      }}
    >
      <label htmlFor={id}>Address</label>
      <div className="publish-name">
        <span>{homeOf(state?.domain ?? "")}</span>
        <input
          id={id}
          ref={input}
          value={name}
          maxLength={42}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? `${id}-wrong` : undefined}
          onChange={(e) => {
            setName(e.target.value);
            setWrong(false);
          }}
        />
      </div>
      {wrong && (
        <p id={`${id}-wrong`} role="alert">
          {publishStops.name}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="primary" aria-disabled={busy || undefined}>
          Choose folder…
        </button>
        <button
          type="button"
          className="soft"
          aria-disabled={busy || undefined}
          onClick={() => void pick("file")}
        >
          Choose HTML file…
        </button>
        {close && (
          <button type="button" className="text-link" onClick={close}>
            Cancel
          </button>
        )}
        <Help label="What to choose">
          Choose the folder with the finished pages, often called dist or build, or one HTML file
          that has everything in it. For an app that people install, choose a folder with nothing
          but its installers. Hub doesn't build the project. Hidden files stay out.
        </Help>
      </div>
    </form>
  );
}

/** What goes out with the files: the cover and one line of the description, as friends see them (PH-191). */
function FriendsSee({
  project,
  card: { title, about },
  cover: is,
  told,
}: {
  project: Project;
  card: PublishCard;
  cover: CoverIs;
  told: (is: CoverIs) => void;
}) {
  const { id, cover } = project;
  const name = useId();
  return (
    <section className="publish-card" aria-labelledby={name}>
      <div className="publish-card-name">
        <h3 id={name}>What friends will see</h3>
        <Help label="About the cover and description">
          Hub sends the cover and the first line of the description, and nothing else from it. To
          change them, edit the project. A picture or text that you set on the admin page is shown
          instead.
        </Help>
      </div>
      <div className="publish-card-seen">
        {cover && (
          <div {...(is === "shown" ? { role: "img", "aria-label": "Cover" } : {})}>
            <Artwork id={id} title={project.title} cover={cover} told={told} />
          </div>
        )}
        <p>
          <b>
            <bdi>{title}</bdi>
          </b>
          {about ? <bdi>{about}</bdi> : <span>No description yet.</span>}
        </p>
      </div>
      {cover && is === "none" && <p>Hub can't show the cover, so it won't send it.</p>}
    </section>
  );
}

/** Nobody reads what changed faster than this, so a press that comes sooner isn't an answer to it. */
const readMs = 1000;
/**
 * Publish sends only what the owner had before them. An agent can change the title, the description
 * or the cover while the page is open and nobody looks. The next press then sends nothing and says so.
 */
function useAsRead(card: PublishCard | undefined, { send }: Publish, projectId: string) {
  const now = card && JSON.stringify(card);
  /**
   * What stood there as they opened the page, last pressed or were told to look again. Null once Hub
   * has something newer than the page, which then counts as soon as it stands there.
   */
  const read = useRef<string | null | undefined>(undefined);
  const drawn = useRef(now);
  const told = useRef(Number.NEGATIVE_INFINITY);
  const [late, setLate] = useState(false);
  useEffect(() => {
    const before = drawn.current;
    drawn.current = now;
    if (read.current === undefined || read.current === null) read.current = now;
    // The line above says whether the website has it, and this asks Hub for that alone.
    if (before !== undefined && now !== undefined && now !== before)
      void send({ type: "status", projectId });
  }, [now, projectId, send]);
  async function press(hidden: boolean) {
    if (performance.now() - told.current < readMs) return;
    const asRead = !card || read.current === null || read.current === now;
    read.current = now;
    setLate(!asRead);
    if (!asRead) {
      told.current = performance.now();
      return;
    }
    const shown = card && { card: { ...card, ...(hidden ? { hidden } : {}) } };
    const said = await send({ type: "publish", projectId, ...shown });
    if (said?.stopped !== "card") return;
    told.current = performance.now();
    read.current = drawn.current === now ? null : drawn.current;
  }
  return { late, press: (hidden: boolean) => void press(hidden) };
}

function Published({ project, hub }: { project: Project; hub: Publish }) {
  const { state, busy, failed, send } = hub;
  const { id: projectId } = project;
  const [choosing, setChoosing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const domain = state?.domain;
  const place = state?.place;
  const sending = state?.sending;
  /**
   * A website from before takes neither text nor picture, and what isn't shown here isn't sent. While
   * nobody knows which one it is, this shows what would go out.
   */
  const online = state?.online;
  const card = online && online.about === undefined ? undefined : cardOf(project);
  const [cover, setCover] = useState<CoverIs>("waits");
  const { late, press } = useAsRead(card, hub, projectId);
  // The site is asked when the owner opens this, and again when there is something new to ask about.
  const at = domain && place && addressOf(place);
  useEffect(() => {
    if (at) void send({ type: "look", projectId });
  }, [at, projectId, send]);
  // A button that was pressed and is gone leaves the focus on the next step.
  const step = !domain ? "key" : !place || choosing ? "choose" : sending ? "sending" : "ready";
  const before = useRef(step);
  useEffect(() => {
    if (before.current === step) return;
    before.current = step;
    if (document.activeElement === document.body)
      root.current?.querySelector<HTMLElement>("input,button.primary")?.focus();
  }, [step]);
  if (!state) return failed ? <p role="alert">Hub couldn't read this. Try again later.</p> : null;
  return (
    <div className="publishing" ref={root}>
      {!domain ? (
        <>
          <p>Put this project on your own website, to show it to friends with a secret link.</p>
          <SaveKey hub={hub} first />
        </>
      ) : !place || choosing ? (
        <Choose
          project={project}
          hub={hub}
          {...(place ? { close: () => setChoosing(false) } : {})}
        />
      ) : (
        <>
          <p className="publish-at">
            <b>{at}</b>
            <span>
              {[onlineLine(state), sharedLine(state), cardLine(state)].filter(Boolean).join(" ") ||
                (busy ? "Asking your website…" : "")}
            </span>
          </p>
          <p className="publish-from">
            From <bdi>{place.path}</bdi>
          </p>
          {card && (
            <FriendsSee
              project={project}
              card={{ ...card, title: card.title || place.name }}
              cover={cover}
              told={setCover}
            />
          )}
          <div className="actions">
            <button
              type="button"
              className="primary"
              aria-disabled={busy || !!sending || undefined}
              // Neither the second half of a double click nor a key that is held down counts.
              onKeyDown={(e) => {
                if (e.repeat && e.key === "Enter") e.preventDefault();
              }}
              onClick={firstClick(() => {
                if (!sending && !busy) press(!!card?.cover && cover !== "shown");
              })}
            >
              Publish
            </button>
            {sending ? (
              <button
                type="button"
                className="soft"
                onClick={() => void send({ type: "stop", projectId })}
              >
                Stop
              </button>
            ) : (
              <button type="button" className="text-link" onClick={() => setChoosing(true)}>
                Change what is published…
              </button>
            )}
          </div>
          {!sending && (
            <div className="publish-links">
              <span>
                Links are on the admin page
                <Help label="About links">
                  Friends need the project's link to open it. You make, copy and stop links on your
                  website's admin page. Publishing again keeps the link.
                </Help>
              </span>
              <CopyText text={adminOf(domain)} label="the address of the admin page" />
            </div>
          )}
        </>
      )}
      <Said
        state={late ? { ...state, stopped: "card" } : state}
        failed={failed}
        {...(sending ? { done: sendingLine(sending) } : {})}
      />
    </div>
  );
}

/** The part of a project's Details. It asks the site only once it is open. */
export function Publishing({ project }: { project: Project }) {
  const hub = usePublishing(project.id);
  if (!publishingReady()) return null;
  return (
    <Fold name="Publishing" note={hub.state && foldNote(hub.state)}>
      <Published project={project} hub={hub} />
    </Fold>
  );
}
