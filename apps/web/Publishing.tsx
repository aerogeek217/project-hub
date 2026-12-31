import { X } from "lucide-react";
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
  downloadAt,
  goodName,
  homeOf,
  lastLine,
  nameFor,
  onlineLine,
  onSite,
  otherLink,
  overLine,
  publishStops,
  sendingLine,
  sharedLine,
  siteOf,
  stopLine,
} from "../../packages/core/publishing";
import { type AnswersApi, useAnswerDesk } from "./Answers";
import { Artwork, type CoverIs } from "./Artwork";
import { publishing, publishingReady } from "./catalog";
import { useKept } from "./DiscussionForm";
import { Help } from "./Help";
import { PublishMark, publishSeen, usePublished } from "./PublishMark";
import { firstClick } from "./press";
import { CopyText } from "./Requests";
import { showDialog } from "./showDialog";

/**
 * Publishing a project to the owner's own site (PH-113, ADR 0201): a window that opens from the top
 * of the project and from its tile (PH-201), and the key in Settings. The files and the key are picked
 * and confirmed in the system's own windows, and so is the address of a download on another website.
 */

/** How often a running upload is asked for. It asks this computer alone. */
const everyMs = 700;
/** How often in a row Hub may not answer that. */
const missesMost = 5;

/** What came of an upload in the end, or undefined where nobody can say. */
type Ended = PublishingState["ended"];
/** The uploads whose window the owner has closed. What becomes of one is said in the bar. */
const goesOn = new Map<string, object>();
/** `asked` is the answer to the press on Publish, where that is still to come. */
async function sayOnceOver(
  { id, title }: Pick<Project, "id" | "title">,
  { sayAfter, tell }: Pick<AnswersApi, "sayAfter" | "tell">,
  asked: Promise<PublishingState | undefined> | undefined,
) {
  const mine = {};
  goesOn.set(id, mine);
  const over = async (): Promise<Ended> => {
    const first = await asked;
    // It never began, and this says why.
    if (first?.stopped && !first.sending) return first;
    for (let misses = 0; misses < missesMost && goesOn.get(id) === mine; ) {
      let isGone = false;
      const now = await publishing({ type: "status", projectId: id }).catch((error: unknown) => {
        isGone = String(error).includes("Unknown project");
        return undefined;
      });
      if (isGone) return { stopped: "gone" };
      if (now && !now.sending) return now.ended;
      misses = now ? 0 : misses + 1;
      await new Promise((resolve) => setTimeout(resolve, everyMs));
    }
    return undefined;
  };
  const ended = await over();
  // The owner has the window open again, and reads it there.
  if (goesOn.get(id) !== mine) return;
  goesOn.delete(id);
  const text = overLine(title, ended);
  // What went wrong stays until they close it. They stopped it themself, or it is online.
  if (ended && (!ended.stopped || ended.stopped === "stopped"))
    sayAfter({ id: `publish:${id}`, projectId: id, text });
  else tell({ about: "", projectId: id, text });
}

function usePublishing(projectId?: string) {
  const [state, set] = useState<PublishingState>();
  const [busy, setBusy] = useState(false);
  const [failed, fail] = useState(false);
  const running = useRef(false);
  /**
   * Something was sent off, and nobody has seen yet what became of it. An upload that went on without
   * its window is that too, once the window is open again.
   */
  const sent = useRef(projectId !== undefined && goesOn.has(projectId));
  /** The answer to the last press on Publish, until it is there. */
  const asked = useRef<Promise<PublishingState | undefined>>(undefined);
  /** One at a time. What it came to, or undefined when Hub couldn't be asked. */
  const send = useCallback(async (input: PublishingRequest) => {
    if (running.current) return undefined;
    running.current = true;
    setBusy(true);
    fail(false);
    const answer = publishing(input);
    if (input.type === "publish") {
      sent.current = true;
      asked.current = answer.catch(() => undefined);
    }
    try {
      const now = await answer;
      sent.current = !!now.sending;
      set(now);
      return now;
    } catch {
      // Nobody knows then whether an upload has begun, unless there was one before.
      if (input.type === "publish") sent.current = false;
      fail(true);
      return undefined;
    } finally {
      if (input.type === "publish") asked.current = undefined;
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
        .then((now) => {
          sent.current = !!now.sending;
          set(now);
        })
        .catch(() => {});
    const timer = setInterval(again, everyMs);
    return () => clearInterval(timer);
  }, [sending, projectId]);
  return { state, busy, failed, send, on, sent, asked };
}
type Publish = ReturnType<typeof usePublishing>;

/** What the last step came to. A stop is said until the next one. */
function Said({ state, failed, done }: { state: PublishingState; failed: boolean; done?: string }) {
  const says = failed
    ? "That didn't work. Try again."
    : (stopLine(state) ?? done ?? lastLine(state));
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
            Hub can publish to <b>{state.domain}</b> from this computer. To publish a project,
            choose Publish… at the top of its page. {aboutKey}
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
  const { id: projectId } = project;
  const id = useId();
  const place = state?.place;
  const had = place?.kind === "link" ? place.url : "";
  const [name, setName] = useState(place?.name ?? nameFor(project.title));
  /** It is on another website, and this is where. Closing the window loses nothing of it (PH-200). */
  const [typed, type] = useKept<string | undefined>(`publish-link:${projectId}`, undefined);
  const [link, setLink] = useState(!!had || typed !== undefined);
  const url = typed ?? had;
  const [wrong, setWrong] = useState<{ on: "name" | "link"; says: string }>();
  const input = useRef<HTMLInputElement>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  /** Whether the address is one that a project can have. If not, it says so. */
  function named() {
    if (goodName(name.trim())) return true;
    setWrong({ on: "name", says: publishStops.name });
    input.current?.focus();
    return false;
  }
  async function pick(kind: "folder" | "file") {
    if (busy || !named()) return;
    const now = await send({ type: "choose", projectId, kind, name: name.trim() });
    if (now?.place && !now.stopped) close?.();
  }
  async function use() {
    if (busy || !named()) return;
    const at = downloadAt(url);
    const own = at && onSite(at.hostname, state?.domain ?? "");
    if (!at || own) {
      setWrong({ on: "link", says: publishStops[own ? "ownsite" : "link"] });
      return linkInput.current?.focus();
    }
    const now = await send({ type: "link", projectId, url: at.url, name: name.trim() });
    if (!now?.place || now.stopped) return;
    type(undefined);
    close?.();
  }
  /** Where the focus was is gone, so it goes on to what came in its place. */
  const turn = (to: boolean) => {
    setLink(to);
    setWrong(undefined);
    if (!to) type(undefined);
  };
  const turned = useRef(link);
  useEffect(() => {
    if (turned.current === link) return;
    turned.current = link;
    (link ? linkInput : input).current?.focus();
  }, [link]);
  const said = (on: "name" | "link") =>
    wrong?.on === on
      ? { "aria-invalid": true as const, "aria-describedby": `${id}-${on}-wrong` }
      : {};
  const alert = (on: "name" | "link") =>
    wrong?.on === on && (
      <p id={`${id}-${on}-wrong`} role="alert">
        {wrong.says}
      </p>
    );
  return (
    <form
      className="publish-choose"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void (link ? use() : pick("folder"));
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
          {...said("name")}
          onChange={(e) => {
            setName(e.target.value);
            setWrong(undefined);
          }}
        />
      </div>
      {alert("name")}
      {link && (
        <>
          <label htmlFor={`${id}-link`}>Download link</label>
          <input
            id={`${id}-link`}
            className="publish-link"
            ref={linkInput}
            value={url}
            type="url"
            inputMode="url"
            placeholder="https://"
            autoComplete="off"
            spellCheck={false}
            {...said("link")}
            onChange={(e) => {
              type(e.target.value);
              setWrong(undefined);
            }}
          />
          {alert("link")}
          <p>
            Friends see the project on your website, and its Download button opens this link in a
            new tab.
          </p>
        </>
      )}
      <div className="actions">
        {link ? (
          <>
            <button type="submit" className="primary" aria-disabled={busy || undefined}>
              Use link…
            </button>
            <button
              type="button"
              className="soft"
              aria-disabled={busy || undefined}
              onClick={() => busy || turn(false)}
            >
              Publish files instead
            </button>
          </>
        ) : (
          <>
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
            <button
              type="button"
              className="soft"
              aria-disabled={busy || undefined}
              onClick={() => busy || turn(true)}
            >
              Link to a download
            </button>
          </>
        )}
        {close && (
          <button
            type="button"
            className="text-link"
            onClick={() => {
              type(undefined);
              close();
            }}
          >
            Cancel
          </button>
        )}
        {!link && (
          <Help label="What to choose">
            Choose the folder with the finished pages, often called dist or build, or one HTML file
            that has everything in it. For an app that people install, choose a folder with nothing
            but its installers. If the project is on another website, link to its download. Hub
            doesn't build the project. Hidden files stay out.
          </Help>
        )}
      </div>
    </form>
  );
}

/** What goes out with the files: the cover and one line of the description, as friends see them (PH-191). */
function FriendsSee({
  project,
  card: { title, about },
  from,
  cover: is,
  told,
}: {
  project: Project;
  card: PublishCard;
  /** The website that the Download button leads to, if it does. */
  from: string | undefined;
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
          {from && <span>Download from {from}</span>}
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
  const there = state && otherLink(state);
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
            {place.kind === "link" ? (
              <>
                Download link: <bdi>{place.url}</bdi>
              </>
            ) : (
              <>
                From <bdi>{place.path}</bdi>
              </>
            )}
          </p>
          {there && (
            <p className="publish-from">
              On your website now: <bdi>{there}</bdi>
            </p>
          )}
          {card && (
            <FriendsSee
              project={project}
              card={{ ...card, title: card.title || place.name }}
              from={place.kind === "link" ? siteOf(place) : undefined}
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
        {...(sending ? { done: sendingLine(state) } : {})}
      />
    </div>
  );
}

/**
 * All about publishing one project, over the page the owner is on (PH-201). It asks the site only
 * while it is open. An upload goes on without it, and the bar then says what became of it.
 */
export function PublishDialog({ project, close }: { project: Project; close: () => void }) {
  const hub = usePublishing(project.id);
  const { sayAfter, tell } = useAnswerDesk();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const latest = useRef({ project, sayAfter, tell });
  latest.current = { project, sayAfter, tell };
  const { sent, asked } = hub;
  useEffect(() => {
    showDialog(dialog.current);
    goesOn.delete(latest.current.project.id);
    return () => {
      // The tiles and the top of the project go by what the site has said meanwhile.
      dispatchEvent(new Event(publishSeen));
      const { project, ...bar } = latest.current;
      if (sent.current) void sayOnceOver(project, bar, asked.current);
    };
  }, [sent, asked]);
  /** Closed by itself, so that focus goes back to what opened it. */
  const shut = () => {
    dialog.current?.close();
    close();
  };
  return (
    <dialog
      ref={dialog}
      className="levels-dialog publish-dialog"
      aria-labelledby={`${id}-title`}
      onClose={close}
      onCancel={(e) => {
        e.preventDefault();
        shut();
      }}
    >
      <div className="levels-head">
        <h2 id={`${id}-title`}>
          Publish <bdi>{project.title}</bdi>
        </h2>
        <button type="button" className="soft" aria-label="Close" onClick={shut}>
          <X size={18} />
        </button>
      </div>
      <div className="levels-body">
        <Published project={project} hub={hub} />
      </div>
    </dialog>
  );
}

/**
 * At the top of a project, on each of its pages: the way to publish it, and a word where the website
 * is out of date, as far as Hub knows. It asks the website nothing, since the owner only came to the
 * project.
 */
export function PublishTop({ project }: { project: Project }) {
  const stand = usePublished(false)?.[project.id];
  const [open, setOpen] = useState(false);
  if (!publishingReady()) return null;
  return (
    <div className="publish-top">
      <button type="button" aria-haspopup="dialog" onClick={firstClick(() => setOpen(true))}>
        Publish…
      </button>
      {stand === "behind" && <PublishMark stand={stand} />}
      {open && <PublishDialog project={project} close={() => setOpen(false)} />}
    </div>
  );
}
