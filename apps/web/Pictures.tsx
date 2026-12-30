import { Check, ChevronLeft, ChevronRight, MoveHorizontal, X } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { Project } from "../../packages/contracts";
import type {
  PictureProblem,
  PictureResult,
  ShownPicture,
} from "../../packages/contracts/pictures";
import type { Image } from "../../packages/contracts/requests";
import { sentBy } from "../../packages/core/checks";
import {
  firstGroups,
  imageGroups,
  inLine,
  keepRefused,
  keptOf,
  pictureFit,
  pictureName,
  pictureOrder,
  pictureRows,
  pictureSpan,
  picturesGo,
  pictureTall,
  pictureText,
  pictureWords,
  tooBigToKeep,
} from "../../packages/core/images";
import { itemKeys } from "../../packages/core/keys";
import { isSpot, quoted, type Request } from "../../packages/core/requests";
import { bugPictures } from "../../packages/core/triagePage";
import { AnswerLine } from "./AnswerBar";
import { More, useSlots } from "./AnswerForm";
import { useAnswerDesk } from "./Answers";
import { focusPlace } from "./answerFocus";
import { askPicture } from "./catalog";
import { Section } from "./Requests";
import { Said } from "./Said";
import { showDialog } from "./showDialog";

/**
 * The pictures an agent sent with a request (ADR 0044, B61), or the owner added to
 * a bug (B64): each before beside its after, and a dialog that shows one large and
 * flips between the two in place. A picture could be made to look like Hub, so it
 * always stands in a box of Hub's own that says whose it is, and is drawn on a
 * canvas, never as an element of the page. Only the owner's Keep, in the dialog,
 * saves one.
 */

/** Reading waits this long after a request opens, so moving through a list reads nothing. */
const settleMs = 120;
/** Once a read has taken this long, Hub says the disk may be slow. */
const slowMs = 3000;

/** One picture is read and decoded at a time, in the whole window: what was opened, its other half, then the small ones. */
const line = inLine();
const ranks = { opened: 0, half: 1, small: 2 } as const;

/** What Hub knows of a picture it drew. The bytes and the decoded picture are gone by then. */
type Facts = Pick<ShownPicture, "width" | "height" | "digest" | "changed" | "kept"> & {
  size: number;
};
type View =
  | { state: "reading"; slow?: true }
  | { state: "shown"; facts: Facts }
  | { state: "failed"; problem: PictureProblem | "broken"; computer?: string | undefined };
type Draw = (bitmap: ImageBitmap) => void;
type Place = { projectId: string; request: string; image: number };
type Size = Pick<Facts, "width" | "height">;

/** What the window knows of one picture, wherever it shows and whatever has closed since. */
type Known = {
  /** Of the read that came last. A small picture with another one is read again. */
  digest?: string;
  size?: Size;
  /** The digest the owner kept here. */
  kept?: string;
  /** A Keep is on its way. */
  saving?: boolean;
  /** Why the last Keep kept nothing. */
  refused?: string | undefined;
  /** Goes up when the file turned out to have changed, so it is read again. */
  round?: number;
};
/** What pictures came with: a request, or a bug the owner reported (B64). */
type Source = {
  /** What they go by: the request's ID, or the bug's own. */
  id: string;
  /** The item they are about. */
  on: string;
  images: readonly Image[];
  /** The agent they came from. None for the owner's own. */
  who?: string;
  name: (image: number) => string;
  /** Why one can't show. */
  words: (problem: PictureProblem | "broken", computer?: string) => ReturnType<typeof pictureWords>;
  /** When Hub deletes them, while it hasn't. */
  goes: string | undefined;
  changed: string;
};
type Ask = { project: Project; source: Source; image: number };
type PictureDesk = {
  known: ReadonlyMap<string, Known>;
  learn: (request: string, image: number, more: Known) => void;
  open: (one: Ask) => void;
  keep: (one: Ask, digest: string) => Promise<void>;
  /** A pane has this request's pictures on the page, until it says otherwise. */
  watch: (request: string) => () => void;
};
const Pictured = createContext<PictureDesk | undefined>(undefined);
function usePictureDesk() {
  const desk = useContext(Pictured);
  if (!desk) throw Error("Pictures are not provided");
  return desk;
}
const keyOf = (request: string, image: number) => `${request}/${image}`;
const nothingKnown: Known = {};

/** Puts the focus on what can be pressed in a picture's frame, or on the frame until there is something. */
function land(frame: HTMLElement | null | undefined) {
  const button = frame?.querySelector<HTMLElement>("button:not([hidden])");
  (button ?? frame)?.focus({ preventScroll: true });
}

/**
 * Holds the picture that is open large and what the owner keeps, for the whole
 * window (B61). The pane a picture was opened from can change or go meanwhile:
 * an answer is saved, or an agent writes. The picture then stays until the owner
 * closes it, and a Keep that fails is said where they are by then: in the
 * dialog, under the small picture, or in the bar of their answers.
 */
export function PictureHost({ children }: { children: ReactNode }) {
  const answers = useAnswerDesk();
  const [known, setKnown] = useState<ReadonlyMap<string, Known>>(new Map());
  const [opened, setOpened] = useState<Ask>();
  const large = useRef<string>(undefined);
  large.current = opened?.source.id;
  const panes = useRef(new Map<string, number>());
  const saving = useRef(new Set<string>());
  /** One ID for each picture to keep, so trying again after a lost reply is the same write. */
  const writes = useRef(new Map<string, string>());
  const [{ learn, watch }] = useState(() => {
    const learn: PictureDesk["learn"] = (request, image, more) =>
      setKnown((all) => {
        const key = keyOf(request, image);
        return new Map(all).set(key, { ...all.get(key), ...more });
      });
    const watch: PictureDesk["watch"] = (request) => {
      const { current } = panes;
      const count = current.get(request) ?? 0;
      current.set(request, count + 1);
      // Opened afresh, it starts without what an earlier Keep came to.
      if (!count)
        setKnown((all) =>
          [...all].some(([key, one]) => key.startsWith(`${request}/`) && one.refused)
            ? new Map(
                [...all].map(([key, one]) =>
                  key.startsWith(`${request}/`)
                    ? [key, { ...one, refused: undefined }]
                    : [key, one],
                ),
              )
            : all,
        );
      return () => void current.set(request, (current.get(request) ?? 1) - 1);
    };
    return { learn, watch };
  });
  async function keep({ project, source, image }: Ask, digest: string) {
    const key = keyOf(source.id, image);
    if (saving.current.has(key)) return;
    saving.current.add(key);
    learn(source.id, image, { saving: true, refused: undefined });
    const id = writes.current.get(`${key}/${digest}`) ?? crypto.randomUUID();
    writes.current.set(`${key}/${digest}`, id);
    let result: PictureResult;
    try {
      const place = { projectId: project.id, request: source.id, image };
      result = await askPicture({ type: "keep", id, ...place, digest });
    } catch {
      result = { type: "keep", problem: "storage" };
    }
    saving.current.delete(key);
    if ("project" in result) {
      learn(source.id, image, { saving: false, kept: digest, digest });
      answers.show(result.project);
      return;
    }
    if (result.type !== "keep" || !("problem" in result))
      return learn(source.id, image, { saving: false });
    const refused = keepRefused(result.problem);
    if (panes.current.get(source.id) || large.current === source.id)
      learn(source.id, image, { saving: false, refused });
    else {
      learn(source.id, image, { saving: false });
      const { on, name } = source;
      const about = [itemKeys(project).get(on), name(image)].filter(Boolean).join(", ");
      answers.tell({ about, text: refused, projectId: project.id, item: on });
    }
    if (result.problem === "changed")
      setKnown((all) => {
        const had = all.get(key);
        return new Map(all).set(key, { ...had, round: (had?.round ?? 0) + 1 });
      });
  }
  function close() {
    const from = opened && keyOf(opened.source.id, opened.image);
    setOpened(undefined);
    // The browser gives the focus back only to a button that is there and shows. The small
    // picture may be read again just now, have failed, or have gone with its request.
    const frame = document.querySelector<HTMLElement>(`[data-picture="${from}"]`);
    if (frame) land(frame);
    else focusPlace();
  }
  return (
    <Pictured.Provider value={{ known, learn, watch, keep, open: setOpened }}>
      {children}
      {opened && <Large {...opened} close={close} />}
    </Pictured.Provider>
  );
}

async function show(place: Place, draw: Draw, live: () => boolean): Promise<View> {
  let found: PictureResult;
  try {
    found = await askPicture({ type: "read", ...place });
  } catch {
    return { state: "failed", problem: "unreadable" };
  }
  if ("problem" in found && found.type === "read")
    return { state: "failed", problem: found.problem, computer: found.computer };
  // Nobody is waiting now, so it is not worth decoding.
  if (!("picture" in found) || !live()) return { state: "failed", problem: "unreadable" };
  const { bytes, type, digest, changed, kept } = found.picture;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: `image/${type}` }));
    // Its size as it shows: a photo can say it is to be turned.
    const { width, height } = bitmap;
    if (live()) draw(bitmap);
    return { state: "shown", facts: { width, height, digest, changed, kept, size: bytes.length } };
  } catch {
    return { state: "failed", problem: "broken" };
  } finally {
    bitmap?.close();
  }
}

/**
 * Reads a picture in its turn and draws it, and again when `round` goes up.
 * Leaving before its turn comes reads nothing.
 */
function usePicture(
  { projectId, request, image }: Place,
  { rank, wait = 0, round = 0 }: { rank: number; wait?: number; round?: number | undefined },
  draw: Draw,
) {
  const [view, setView] = useState<View>({ state: "reading" });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    let leave: (() => void) | undefined;
    setView({ state: "reading" });
    const join = () => {
      leave = line(rank, async () => {
        // From here on it is the disk that takes time, not the pictures before it.
        const slow = setTimeout(() => live && setView({ state: "reading", slow: true }), slowMs);
        const next = await show({ projectId, request, image }, draw, () => live);
        clearTimeout(slow);
        if (live) setView(next);
      });
    };
    const start = wait ? setTimeout(join, wait) : undefined;
    if (!wait) join();
    return () => {
      live = false;
      clearTimeout(start);
      leave?.();
    };
  }, [projectId, request, image, round, tries]);
  return [view, () => setTries((n) => n + 1)] as const;
}

/** Draws a picture, or its top `source` rows, for up to `width` on the page: sharp on any screen, never blown up. */
function paint(
  canvas: HTMLCanvasElement | null,
  bitmap: ImageBitmap,
  { width, source }: { width: number; source: number },
) {
  const context = canvas?.getContext("2d");
  if (!canvas || !context) throw Error("No canvas");
  const scale = Math.min(1, (width * window.devicePixelRatio) / bitmap.width);
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(source * scale));
  context.imageSmoothingQuality = "high";
  context.drawImage(
    bitmap,
    ...([0, 0, bitmap.width, source] as const),
    ...([0, 0, canvas.width, canvas.height] as const),
  );
}

/** A name inside a sentence or a button: "Open before, …". */
const lower = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);

/** What stands in a picture's place while it is read, and when it can't show. */
function Words({
  view,
  source,
  name,
  retry,
  live,
}: {
  view: View;
  source: Source;
  name: string;
  retry: () => void;
  /** Whether a screen reader hears it change. The dialog says it in a place of its own. */
  live?: boolean;
}) {
  const failed = view.state === "failed" ? source.words(view.problem, view.computer) : undefined;
  return (
    <div className="picture-words" hidden={view.state === "shown"}>
      <p role={live ? "status" : undefined}>
        {view.state === "reading" &&
          (view.slow ? "Still reading. The disk may be slow." : "Reading…")}
        {failed?.text}
        {failed?.ask && (
          <>
            {" "}
            Ask <bdi>{source.who}</bdi> to send it again.
          </>
        )}
      </p>
      {failed?.retry && (
        <button
          type="button"
          className="soft"
          aria-label={`Try again: ${lower(name)}`}
          onClick={retry}
        >
          Try again
        </button>
      )}
    </div>
  );
}
const Kept = () => (
  <span className="picture-kept">
    <Check size={14} aria-hidden="true" /> Kept
  </span>
);

/** A picture on the page: all of it, or the top of a tall one, in a frame that never changes its height. */
function Small({ project, source, image, named }: Ask & { named: Image }) {
  const { known: all, learn, open } = usePictureDesk();
  const known = all.get(keyOf(source.id, image)) ?? nothingKnown;
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [cut, setCut] = useState(false);
  const [view, again] = usePicture(
    { projectId: project.id, request: source.id, image },
    { rank: ranks.small, wait: settleMs, round: known.round },
    (bitmap) => {
      const { clientWidth = 0, clientHeight = 0 } = frame.current ?? {};
      const fit = pictureFit(bitmap, { width: clientWidth, height: clientHeight });
      paint(canvas.current, bitmap, fit);
      if (canvas.current) canvas.current.style.width = `${fit.width}px`;
      setCut(fit.cut);
    },
  );
  const facts = view.state === "shown" ? view.facts : undefined;
  useEffect(() => {
    if (!facts) return;
    const { digest, width, height } = facts;
    learn(source.id, image, { digest, size: { width, height } });
  }, [view]);
  // Kept or seen large since, and another picture by then: this one is the old one.
  useEffect(() => {
    if (facts && known.digest && known.digest !== facts.digest) again();
  }, [known.digest]);
  /** The focus is in this frame. What had it can go as the picture is read, and says nothing then. */
  const held = useRef(false);
  useLayoutEffect(() => {
    if (held.current) land(frame.current);
  }, [view]);
  const kept = facts?.kept === "yes" || (!!facts && facts.digest === known.kept);
  const name = source.name(image);
  return (
    <figure
      className="picture"
      onFocus={() => {
        held.current = true;
      }}
      onBlur={() => {
        held.current = false;
      }}
    >
      <figcaption>
        {/* A pair's label stands above both. */}
        <b>
          <Said text={named.side ? pictureName({ name: named.name, side: named.side }) : name} />
        </b>
        {facts && cut && ", top part only"}
        {kept && (
          <>
            {", "}
            <Kept />
          </>
        )}
      </figcaption>
      <div
        className="picture-view"
        tabIndex={-1}
        ref={frame}
        data-picture={keyOf(source.id, image)}
      >
        <button
          type="button"
          className="picture-open"
          hidden={!facts}
          aria-label={`Open ${lower(pictureText(name, facts))}`}
          onClick={() => open({ project, source, image })}
        >
          <canvas ref={canvas} />
        </button>
        <Words view={view} source={source} name={name} live retry={again} />
      </div>
      <div>
        {facts?.changed && <p className="picture-note">{source.changed}</p>}
        {!kept && (facts?.kept === "damaged" || facts?.kept === "lost") && (
          <p className="picture-note">
            The copy you kept is missing or damaged. Open the picture for details.
          </p>
        )}
        <p className="picture-note" role="status">
          {known.saving ? "Saving…" : known.refused}
        </p>
      </div>
    </figure>
  );
}

/** A request's pictures. */
export function Pictures({ project, request: r }: { project: Project; request: Request }) {
  const images = r.raise.images ?? [];
  const source: Source = {
    id: r.id,
    on: r.on,
    images,
    who: (r.kind === "decide" ? r.by.agent : sentBy(project, r)) ?? "an agent",
    name: (image) => pictureName(images[image] ?? { name: "" }),
    words: (problem, computer) =>
      pictureWords(problem, !!r.resolution, isSpot(r) ? r : undefined, Date.now(), computer),
    goes: picturesGo(r, Date.now()),
    changed: "Changed after it was sent.",
  };
  return <PictureBox key={r.id} project={project} source={source} />;
}
/** The pictures the owner added to a bug, if this is one (B64). Hub named the files, so they are numbered. */
export function BugPictures({ project, item }: { project: Project; item: string }) {
  const own = bugPictures(project, item);
  if (!own) return null;
  const source: Source = {
    ...own,
    id: item,
    on: item,
    name: (image) => `Picture ${image + 1}`,
    changed: "Changed after you added it.",
  };
  return <PictureBox key={item} project={project} source={source} />;
}
/** What of each pair shows on the Inbox (B126). */
const sides = [
  { id: "both", label: "Side by side" },
  { id: "before", label: "Only before" },
  { id: "after", label: "Only after" },
] as const;
/** Pictures in a box that says whose they are. Draws nothing when there are none. */
function PictureBox({ project, source }: { project: Project; source: Source }) {
  const id = useId();
  const { watch } = usePictureDesk();
  const section = useRef<HTMLElement>(null);
  const [all, setAll] = useState(false);
  const { images, who, goes } = source;
  const groups = useMemo(() => imageGroups(images), [images]);
  const first = firstGroups(groups);
  const some = pictureOrder(first).length;
  const hidden = all ? 0 : images.length - some;
  const [side, setSide] = useState<(typeof sides)[number]["id"]>("both");
  const inbox = !!useSlots();
  const paired = inbox && groups.some((g) => g.before !== undefined && g.after !== undefined);
  const going = goes && !images.every((image) => keptOf(project, source.id, image)) && (
    <p className="picture-note">{goes}</p>
  );
  useEffect(() => (images.length ? watch(source.id) : undefined), [source.id]);
  // The button that showed the rest is gone, so the focus goes on to the first of them.
  useEffect(() => {
    if (all) land(section.current?.querySelectorAll<HTMLElement>(".picture-view")[some]);
  }, [all]);
  if (!images.length) return null;
  return (
    <section className="pictures" aria-labelledby={id} ref={section}>
      <h3 id={id}>
        {who === undefined ? (
          "Your pictures"
        ) : (
          <>
            Pictures from <bdi>{who}</bdi>
          </>
        )}
      </h3>
      {paired && (
        <fieldset className="picture-sides">
          <legend className="sr-only">What to show</legend>
          {sides.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={side === id} onClick={() => setSide(id)}>
              {label}
            </button>
          ))}
        </fieldset>
      )}
      {pictureRows(all ? groups : first).map(({ label, images: row }) => {
        // One without its other half always shows, and so does one that is no half.
        const half = row.filter((image) => images[image]?.side === side);
        const here = half.length ? half : row;
        return (
          <div className="picture-group" key={row[0]} data-one={here.length === 1 || undefined}>
            {label && (
              <p className="picture-label">
                <Said text={quoted(label)} />
              </p>
            )}
            <div className="picture-row">
              {here.map((image) => {
                const named = images[image];
                return (
                  named && (
                    // Read again when it has more room, or it would show no larger.
                    <Small
                      key={`${image}/${here.length}`}
                      project={project}
                      source={source}
                      image={image}
                      named={named}
                    />
                  )
                );
              })}
            </div>
          </div>
        );
      })}
      {hidden > 0 && (
        <button
          type="button"
          className="text-link"
          aria-label={`Show ${hidden} more ${hidden === 1 ? "picture" : "pictures"}`}
          onClick={() => setAll(true)}
        >
          Show {hidden} more
        </button>
      )}
      {going &&
        (inbox ? (
          <More>
            <Section title="Pictures">{going}</Section>
          </More>
        ) : (
          going
        ))}
    </section>
  );
}

/** The same behind a line to open, where there is little room: nothing is read before that. */
export function FoldedPictures(props: { project: Project; request: Request }) {
  const [open, setOpen] = useState(false);
  const n = props.request.raise.images?.length;
  if (!n) return null;
  return (
    <details className="pictures-fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Pictures ({n})</summary>
      {open && <Pictures {...props} />}
    </details>
  );
}

/**
 * One half of a pair, large. Both stand in one place at one scale and share
 * their left edge, so flipping moves nothing: `span` is the size that holds both,
 * and that is what is fitted in the dialog, by its width alone when `full`.
 */
function Half({
  place,
  current,
  round,
  span,
  full,
  report,
  ...words
}: {
  place: Place;
  current: boolean;
  round: number | undefined;
  span: Size | undefined;
  full: boolean;
  report: (image: number, view: View) => void;
  source: Source;
  name: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const rank = current ? ranks.opened : ranks.half;
  const [view, again] = usePicture(place, { rank, round }, (bitmap) =>
    // Drawn once for either size: with pixels to spare, but not with all of a photo's.
    paint(canvas.current, bitmap, {
      width: 2 * (box.current?.clientWidth || bitmap.width),
      source: bitmap.height,
    }),
  );
  useLayoutEffect(() => report(place.image, view), [view]);
  const facts = view.state === "shown" ? view.facts : undefined;
  const { width, height } = span ?? facts ?? { width: 1, height: 1 };
  const fits = [`${width}px`, "100cqw", ...(full ? [] : [`${(100 * width) / height}cqh`])];
  return (
    <div
      className="picture-half"
      ref={box}
      data-away={!current || undefined}
      style={facts && { width: `min(${fits.join()})` }}
    >
      <canvas
        ref={canvas}
        role="img"
        aria-label={pictureText(words.name, facts)}
        hidden={!facts}
        style={facts && { width: `${(100 * facts.width) / width}%` }}
      />
      {current && <Words view={view} retry={again} {...words} />}
    </div>
  );
}

/**
 * One picture, all of it in the window, under a bar that stays and says whose it
 * is. A long page takes the window's width instead and scrolls, and Full width
 * does the same for any. Previous and Next, or the left and right arrows, go
 * through them all and round again. Between a before and its after nothing
 * moves, the scroll included.
 */
function Large({ project, source, image: start, close }: Ask & { close: () => void }) {
  const id = useId();
  const desk = usePictureDesk();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [at, go] = useState(start);
  const [views, setViews] = useState<ReadonlyMap<number, View>>(new Map());
  /** Full width or all of it, once the owner has chosen. Until then the pictures decide. */
  const [wide, setWide] = useState<boolean>();
  /** What each pair decided, by its first picture: its view doesn't change as the other half arrives. */
  const decided = useRef(new Map<number, boolean>());
  const { images, who } = source;
  const groups = useMemo(() => imageGroups(images), [images]);
  const knownOf = (one: number) => desk.known.get(keyOf(source.id, one)) ?? nothingKnown;
  const order = pictureOrder(groups);
  const place = order.indexOf(at);
  const here = pictureOrder(groups.filter((g) => pictureOrder([g]).includes(at)));
  useEffect(() => {
    showDialog(dialog.current);
    heading.current?.focus();
  }, []);
  // A button can go as it is used, such as Keep. The arrows need the focus to stay in here.
  useEffect(() => {
    if (dialog.current?.open && !dialog.current.contains(document.activeElement))
      heading.current?.focus();
  });
  // Another pair starts at its top. The other half of this one stays where the owner was looking.
  useEffect(() => {
    if (dialog.current) dialog.current.scrollTop = 0;
  }, [here[0]]);
  if (!images[at]) return null;
  const view = views.get(at) ?? { state: "reading" };
  const facts = view.state === "shown" ? view.facts : undefined;
  const failed = view.state === "failed" ? source.words(view.problem, view.computer) : undefined;
  // The small pictures have told both sizes already, unless this pair has never shown.
  const span = pictureSpan(
    here.flatMap((one) => {
      const seen = views.get(one);
      const size = seen?.state === "shown" ? seen.facts : knownOf(one).size;
      return size && seen?.state !== "failed" ? [size] : [];
    }),
  );
  const pair = here[0] ?? at;
  if (span && !decided.current.has(pair)) decided.current.set(pair, pictureTall(span));
  const full = wide ?? decided.current.get(pair) ?? false;
  const name = source.name(at);
  const known = knownOf(at);
  const done = facts?.kept === "yes" || (!!facts && facts.digest === known.kept);
  const big = facts && tooBigToKeep(facts.size);
  const step = (by: number) => go(order[(place + by + order.length) % order.length] ?? at);
  let offer: ReactNode = null;
  if (facts && done)
    offer = (
      <p className="picture-note">This picture is saved with the project and in every backup.</p>
    );
  else if (facts?.kept === "lost")
    offer = (
      <p className="picture-note">
        You kept an earlier picture, but Hub's copy of it is missing or damaged. This is a different
        picture, so it can't repair that copy.
      </p>
    );
  else if (big) offer = <p className="picture-note">{big}</p>;
  else if (facts)
    offer = (
      <>
        <button
          type="button"
          className="soft"
          aria-describedby={`${id}-keep`}
          aria-disabled={!!known.saving}
          onClick={() => void desk.keep({ project, source, image: at }, facts.digest)}
        >
          {facts.kept === "damaged" ? "Keep again" : "Keep"}
        </button>
        <p className="picture-note" id={`${id}-keep`}>
          {facts.kept === "damaged"
            ? "The copy you kept is missing or damaged, so backups fail. Keep this picture again to fix that."
            : "Keep saves this picture with the project and in every backup. You can't remove it later."}
        </p>
      </>
    );
  return createPortal(
    <dialog
      ref={dialog}
      className="picture-dialog"
      aria-labelledby={`${id}-who ${id}-name`}
      onClose={close}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || order.length < 2) return;
        if (e.key === "ArrowLeft") step(-1);
        else if (e.key === "ArrowRight") step(1);
        else return;
        e.preventDefault();
      }}
    >
      <div className="picture-all" data-full={full || undefined}>
        <div className="picture-bar">
          <AnswerLine />
          <div>
            <p className="picture-note">
              <span id={`${id}-who`}>
                {who === undefined ? (
                  "Your picture"
                ) : (
                  <>
                    Picture from <bdi>{who}</bdi>
                  </>
                )}
              </span>
              {order.length > 1 && `, ${place + 1} of ${order.length}`}
              {facts?.changed && (
                <>
                  {". "}
                  <b>{source.changed}</b>
                </>
              )}
            </p>
            <h2 id={`${id}-name`} tabIndex={-1} ref={heading}>
              <Said text={name} />
            </h2>
          </div>
          <div className="picture-steps">
            <button
              type="button"
              className="picture-wide"
              aria-pressed={full}
              onClick={() => setWide(!full)}
            >
              <MoveHorizontal size={16} aria-hidden="true" /> Full width
            </button>
            {order.length > 1 && (
              <>
                <button type="button" className="soft" onClick={() => step(-1)}>
                  <ChevronLeft size={16} aria-hidden="true" /> <span>Previous</span>
                </button>
                <button type="button" className="soft" onClick={() => step(1)}>
                  <span>Next</span> <ChevronRight size={16} aria-hidden="true" />
                </button>
              </>
            )}
            <button type="button" className="soft" onClick={() => dialog.current?.close()}>
              <X size={16} aria-hidden="true" /> Close
            </button>
          </div>
          <div className="picture-keep">
            <p role="status">
              {known.saving ? "Saving…" : facts && done ? <Kept /> : known.refused}
            </p>
            {offer}
          </div>
        </div>
        <p role="status" className="sr-only">
          {facts
            ? `${pictureText(name, facts)}${facts.changed ? `. ${source.changed}` : ""}`
            : failed
              ? `${name}. ${failed.text}${failed.ask ? ` Ask ${who} to send it again.` : ""}`
              : ""}
        </p>
        <div className="picture-stage">
          {here.map((one) => {
            return (
              images[one] && (
                <Half
                  key={one}
                  round={knownOf(one).round}
                  span={span}
                  full={full}
                  place={{ projectId: project.id, request: source.id, image: one }}
                  current={one === at}
                  source={source}
                  name={source.name(one)}
                  report={(which, now) => {
                    setViews((all) => new Map(all).set(which, now));
                    if (now.state !== "shown") return;
                    const { digest, width, height } = now.facts;
                    desk.learn(source.id, which, { digest, size: { width, height } });
                  }}
                />
              )
            );
          })}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
