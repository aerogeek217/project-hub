import { Check, ChevronLeft, ChevronRight, MoveHorizontal, X } from "lucide-react";
import {
  type ReactNode,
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
  type ImageGroup,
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
import { quoted, type Request } from "../../packages/core/requests";
import { useAnswerDesk } from "./Answers";
import { askPicture } from "./catalog";
import { Said } from "./Said";

/**
 * The pictures an agent sent with a request (ADR 0044, B61): each before beside
 * its after, and a dialog that shows one large and flips between the two in
 * place. A picture could be made to look like Hub, so it always stands in a box
 * of Hub's own that says whose it is, and is drawn on a canvas, never as an
 * element of the page. Only the owner's Keep, in the dialog, saves one.
 */

/** Reading waits this long after a request opens, so moving through a list reads nothing. */
const settleMs = 120;
/** After this long Hub says the disk may be slow. */
const slowMs = 3000;
/** Groups that show at once. The rest are read when the owner asks for them. */
const groupsShown = 2;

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
  | { state: "failed"; problem: PictureProblem | "broken" };
type Draw = (bitmap: ImageBitmap) => void;
type Place = { projectId: string; request: string; image: number };
type Size = Pick<Facts, "width" | "height">;

async function show(place: Place, draw: Draw, live: () => boolean): Promise<View> {
  let found: PictureResult;
  try {
    found = await askPicture({ type: "read", ...place });
  } catch {
    return { state: "failed", problem: "unreadable" };
  }
  if ("problem" in found && found.type === "read")
    return { state: "failed", problem: found.problem };
  // Nobody is waiting any more, so it is not worth decoding.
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
  { rank, wait = 0, round }: { rank: number; wait?: number; round: number },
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
        const next = await show({ projectId, request, image }, draw, () => live);
        if (live) setView(next);
      });
    };
    const start = wait ? setTimeout(join, wait) : undefined;
    if (!wait) join();
    const slow = setTimeout(
      () => setView((v) => (v.state === "reading" ? { ...v, slow: true } : v)),
      slowMs,
    );
    return () => {
      live = false;
      clearTimeout(start);
      clearTimeout(slow);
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
  who,
  answered,
  name,
  retry,
  live,
}: {
  view: View;
  who: string;
  answered: boolean;
  name: string;
  retry: () => void;
  /** Whether a screen reader hears it change. The dialog says it in a place of its own. */
  live?: boolean;
}) {
  const failed = view.state === "failed" ? pictureWords(view.problem, answered) : undefined;
  return (
    <div className="picture-words" hidden={view.state === "shown"}>
      <p role={live ? "status" : undefined}>
        {view.state === "reading" &&
          (view.slow ? "Still reading. The disk may be slow." : "Reading…")}
        {failed?.text}
        {failed?.ask && (
          <>
            {" "}
            Ask <bdi>{who}</bdi> to send it again.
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
const changedWords = "Changed after it was sent.";

/** A picture in the request: all of it, or the top of a tall one, in a frame that never changes its height. */
function Small({
  place,
  image,
  who,
  answered,
  kept,
  round,
  open,
}: {
  place: Place;
  image: Image;
  round: number;
  who: string;
  answered: boolean;
  /** Kept since it was read. */
  kept: boolean;
  open: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [cut, setCut] = useState(false);
  const [view, again] = usePicture(
    place,
    { rank: ranks.small, wait: settleMs, round },
    (bitmap) => {
      const { clientWidth = 0, clientHeight = 0 } = frame.current ?? {};
      const fit = pictureFit(bitmap, { width: clientWidth, height: clientHeight });
      paint(canvas.current, bitmap, fit);
      if (canvas.current) canvas.current.style.width = `${fit.width}px`;
      setCut(fit.cut);
    },
  );
  // Trying again, and showing more, leave the focus on the frame until there is something to press.
  useEffect(() => {
    if (document.activeElement === frame.current)
      frame.current?.querySelector<HTMLElement>("button:not([hidden])")?.focus();
  }, [view]);
  const facts = view.state === "shown" ? view.facts : undefined;
  const name = pictureName(image);
  return (
    <figure className="picture">
      <figcaption>
        {/* A pair's label stands above both. */}
        <b>
          <Said text={image.side ? pictureName({ name: image.name, side: image.side }) : name} />
        </b>
        {facts && cut && " · Top part"}
        {(kept || facts?.kept === "yes") && (
          <>
            {" · "}
            <Kept />
          </>
        )}
      </figcaption>
      <div className="picture-view" tabIndex={-1} ref={frame}>
        <button
          type="button"
          className="picture-open"
          hidden={!facts}
          aria-label={`Open ${lower(pictureText(image, facts))}`}
          onClick={open}
        >
          <canvas ref={canvas} />
        </button>
        <Words
          view={view}
          who={who}
          answered={answered}
          name={name}
          live
          retry={() => {
            frame.current?.focus();
            again();
          }}
        />
      </div>
      {facts?.changed && <p className="picture-note">{changedWords}</p>}
      {!kept && (facts?.kept === "damaged" || facts?.kept === "lost") && (
        <p className="picture-note">Hub's kept copy is damaged. Open it to see more.</p>
      )}
    </figure>
  );
}

/** A request's pictures, in a box that names the agent. Draws nothing when there are none. */
export function Pictures({ project, request: r }: { project: Project; request: Request }) {
  const id = useId();
  const answers = useAnswerDesk();
  const section = useRef<HTMLElement>(null);
  const [all, setAll] = useState(false);
  const [opened, setOpened] = useState<number>();
  /** Kept while this is open, so nothing has to be read again to say so. */
  const [kept, setKept] = useState<ReadonlySet<number>>(new Set());
  /** Goes up when a file turned out to have changed, so all of them are read again. */
  const [round, setRound] = useState(0);
  const images = r.raise.images ?? [];
  const groups = useMemo(() => imageGroups(r.raise.images ?? []), [r.raise.images]);
  const first = groups.slice(0, groupsShown);
  const hidden = all ? 0 : images.length - pictureOrder(first).length;
  // The button that showed the rest is gone, so the focus goes on to the first of them.
  useEffect(() => {
    if (!all) return;
    const frames = section.current?.querySelectorAll<HTMLElement>(".picture-view");
    frames?.[pictureOrder(first).length]?.focus();
  }, [all]);
  if (!images.length) return null;
  const who = (r.kind === "decide" ? r.by.agent : sentBy(project, r)) ?? "an agent";
  const answered = !!r.resolution;
  return (
    <section className="pictures" aria-labelledby={id} ref={section}>
      <h3 id={id}>
        Pictures from <bdi>{who}</bdi>
      </h3>
      {pictureRows(all ? groups : first).map(({ label, images: here }) => (
        <div className="picture-group" key={here[0]} data-one={here.length === 1 || undefined}>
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
                  <Small
                    key={image}
                    place={{ projectId: project.id, request: r.id, image }}
                    image={named}
                    round={round}
                    who={who}
                    answered={answered}
                    kept={kept.has(image)}
                    open={() => setOpened(image)}
                  />
                )
              );
            })}
          </div>
        </div>
      ))}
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
      {!images.every((image) => keptOf(project, r.id, image)) && (
        <p className="picture-note">{picturesGo(r)}</p>
      )}
      {opened !== undefined && (
        <Large
          projectId={project.id}
          request={r}
          images={images}
          groups={groups}
          who={who}
          start={opened}
          kept={kept}
          keep={(image, saved) => {
            setKept((now) => new Set(now).add(image));
            answers.show(saved);
          }}
          round={round}
          changed={() => setRound((n) => n + 1)}
          close={() => setOpened(undefined)}
        />
      )}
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
 * One half of a pair, large. Both stand in one place at one scale, so flipping
 * moves nothing: `span` is the size that holds both, and the CSS fits that in the
 * dialog, by its width alone when `full`.
 */
function Half({
  place,
  image,
  current,
  round,
  span,
  full,
  report,
  ...words
}: {
  place: Place;
  image: Image;
  current: boolean;
  round: number;
  span: Size | undefined;
  full: boolean;
  report: (image: number, view: View) => void;
  who: string;
  answered: boolean;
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
  const own = facts?.width ?? 1;
  const fits = [`${own}px`, `${(100 * own) / width}cqw`];
  if (!full) fits.push(`${(100 * own) / height}cqh`);
  return (
    <div className="picture-half" ref={box} data-away={!current || undefined}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={pictureText(image, facts)}
        hidden={!facts}
        style={{ width: `min(${fits.join()})` }}
      />
      {current && <Words view={view} name={pictureName(image)} retry={again} {...words} />}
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
function Large({
  projectId,
  request: r,
  images,
  groups,
  who,
  start,
  kept,
  keep,
  round,
  changed,
  close,
}: {
  projectId: string;
  request: Request;
  images: readonly Image[];
  groups: readonly ImageGroup[];
  who: string;
  start: number;
  kept: ReadonlySet<number>;
  keep: (image: number, saved: Project) => void;
  round: number;
  /** The file is no longer the one shown. */
  changed: () => void;
  close: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [at, go] = useState(start);
  const [views, setViews] = useState<ReadonlyMap<number, View>>(new Map());
  /** Full width or all of it, once the owner has chosen. Until then the pictures decide. */
  const [wide, setWide] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<{ image: number; text: string }>();
  /** One ID for each picture to keep, so trying again after a lost reply is the same write. */
  const ids = useRef(new Map<string, string>());
  const order = pictureOrder(groups);
  const place = order.indexOf(at);
  const here = pictureOrder(groups.filter((g) => pictureOrder([g]).includes(at)));
  useEffect(() => {
    dialog.current?.setAttribute("closedby", "any");
    dialog.current?.showModal();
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
  const image = images[at];
  if (!image) return null;
  const view = views.get(at) ?? { state: "reading" };
  const facts = view.state === "shown" ? view.facts : undefined;
  const failed = view.state === "failed" ? pictureWords(view.problem, !!r.resolution) : undefined;
  const span = pictureSpan(
    here.flatMap((one) => {
      const known = views.get(one);
      return known?.state === "shown" ? [known.facts] : [];
    }),
  );
  const full = wide ?? (!!span && pictureTall(span));
  const name = pictureName(image);
  const done = kept.has(at) || facts?.kept === "yes";
  const big = facts && tooBigToKeep(facts.size);
  const step = (by: number) => {
    setRefused(undefined);
    go(order[(place + by + order.length) % order.length] ?? at);
  };
  async function save({ digest }: Facts) {
    if (busy) return;
    setBusy(true);
    setRefused(undefined);
    const key = `${at}:${digest}`;
    const write = ids.current.get(key) ?? crypto.randomUUID();
    ids.current.set(key, write);
    let result: PictureResult;
    try {
      result = await askPicture({
        type: "keep",
        id: write,
        projectId,
        request: r.id,
        image: at,
        digest,
      });
    } catch {
      result = { type: "keep", problem: "storage" };
    }
    setBusy(false);
    if ("project" in result) keep(at, result.project);
    else if ("problem" in result) {
      setRefused({ image: at, text: keepRefused(result.problem) });
      if (result.problem === "changed") changed();
    }
  }
  let offer: ReactNode = null;
  if (facts && done)
    offer = <p className="picture-note">It's saved with the project and in every backup.</p>;
  else if (facts?.kept === "lost")
    offer = (
      <p className="picture-note">
        You kept an earlier one, and Hub's copy of it is missing or damaged. This is another
        picture, so it can't mend that copy.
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
          aria-disabled={busy}
          onClick={() => void save(facts)}
        >
          {facts.kept === "damaged" ? "Keep again" : "Keep"}
        </button>
        <p className="picture-note" id={`${id}-keep`}>
          {facts.kept === "damaged"
            ? "Hub's kept copy is missing or damaged, so backups fail. Keeping this again mends it."
            : "Keep saves this one with the project and in every backup. It can't be removed later."}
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
      {/* A click on the picture leaves the focus in here, so the arrows still work. */}
      <div className="picture-all" tabIndex={-1} data-full={full || undefined}>
        <div className="picture-bar">
          <div>
            <p className="picture-note">
              <span id={`${id}-who`}>
                Picture from <bdi>{who}</bdi>
              </span>
              {order.length > 1 && ` · ${place + 1} of ${order.length}`}
              {facts?.changed && (
                <>
                  {" · "}
                  <b>{changedWords}</b>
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
              {facts && done ? <Kept /> : refused?.image === at ? refused.text : ""}
            </p>
            {offer}
          </div>
        </div>
        <p role="status" className="sr-only">
          {facts
            ? `${pictureText(image, facts)}${facts.changed ? `. ${changedWords}` : ""}`
            : failed
              ? `${name}. ${failed.text}${failed.ask ? ` Ask ${who} to send it again.` : ""}`
              : ""}
        </p>
        <div className="picture-stage">
          {here.map((one) => {
            const half = images[one];
            return (
              half && (
                <Half
                  key={one}
                  round={round}
                  span={span}
                  full={full}
                  place={{ projectId, request: r.id, image: one }}
                  image={half}
                  current={one === at}
                  who={who}
                  answered={!!r.resolution}
                  report={(which, now) => setViews((all) => new Map(all).set(which, now))}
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
