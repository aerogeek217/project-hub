import { ArrowLeft, ArrowRight } from "lucide-react";
import { type KeyboardEvent, useContext, useId } from "react";
import type { PublishStand } from "../../packages/contracts/publishing";
import type { CardThere } from "../../packages/core/projectsPage";
import { Artwork } from "./Artwork";
import { PublishMark } from "./PublishMark";
import { Config, Mark } from "./Settings";
import { SyncMark } from "./SyncSwitch";
import { ProjectDot } from "./TopBar";
import type { DragCard } from "./useCardDrag";

export type Counted = "inbox" | "agents" | "issues";
/** Says how many there are, as the page it leads to does. Of none it says nothing. */
const countWords: Record<Counted, { short: string; whole: string }> = {
  inbox: { short: "waiting", whole: "waiting for you" },
  agents: { short: "working", whole: "working" },
  issues: { short: "open", whole: "open" },
};

/** What one can do with a card in the owner's own order. Undefined where there is no place to go. */
export type CardMoves = {
  drag: DragCard;
  earlier: (() => void) | undefined;
  later: (() => void) | undefined;
};
/**
 * A project on Projects (B134, B235): its cover, its name, how it syncs, whether it's published, what
 * it is heading for and what waits. What it is for comes over the cover while the pointer or the focus is on it.
 */
export function ProjectCard({
  card,
  grouped,
  status,
  lost,
  published,
  publish,
  ticked,
  select,
  open,
  count,
  details,
  arrows,
  moves,
}: {
  card: CardThere;
  /** The cards stand under a heading each, so their names are one level below it. */
  grouped: boolean;
  /** Nothing above the card says its status, so it does. */
  status: boolean;
  /** That Hub can't find its folders. */
  lost: string | undefined;
  /** How it stands on the owner's website, where Hub knows that. */
  published: PublishStand | undefined;
  /** Opens the window about that. */
  publish: () => void;
  /** Whether it is selected, while several are changed. */
  ticked: boolean | undefined;
  select: () => void;
  /** The epics of the project. */
  open: () => void;
  count: (to: Counted) => void;
  details: () => void;
  arrows: (e: KeyboardEvent<HTMLElement>) => void;
  moves: CardMoves | undefined;
}) {
  const prefs = useContext(Config);
  const saysId = useId();
  const { project, goal, now, ahead } = card;
  const { id, title } = project;
  const Title = grouped ? "h3" : "h2";
  // Without an epic in Now, what comes after stands in its place.
  const after = now && ahead;
  const counts = [
    ["inbox", card.waits],
    ["agents", card.agents],
    ["issues", card.open],
  ] as const;
  return (
    <li
      className="project-card"
      data-row={id}
      data-ticked={ticked || undefined}
      data-keeps
      {...moves?.drag}
    >
      <div className="project-card-face">
        <Artwork id={id} title={title} {...(project.cover ? { cover: project.cover } : {})} />
        {!card.gone && (
          <div className="project-card-says" id={saysId}>
            <p>{goal ? <bdi>{goal}</bdi> : "No description yet."}</p>
            {after && <small>{after}</small>}
          </div>
        )}
        <Title>
          <ProjectDot id={id} />
          <button
            type="button"
            data-pick
            data-nav={`card:${id}`}
            aria-describedby={card.gone ? undefined : saysId}
            aria-disabled={card.gone ? true : undefined}
            onClick={details}
            onKeyDown={arrows}
          >
            <bdi>{title}</bdi>
          </button>
        </Title>
        {/* Over the cover, so that nothing moves when Hub finds out. */}
        {card.gone ? (
          <p className="project-card-note">This project is no longer in Hub.</p>
        ) : (
          lost && (
            <button type="button" className="project-card-note" onClick={details}>
              {lost}
            </button>
          )
        )}
        {ticked !== undefined && (
          <input
            type="checkbox"
            aria-label={`Select ${title}`}
            checked={ticked && !card.gone}
            disabled={card.gone}
            onChange={select}
          />
        )}
        {moves && !card.gone && (
          <span className="project-card-moves">
            <button
              type="button"
              data-way="earlier"
              aria-label={`Move ${title} earlier`}
              title="Move earlier"
              disabled={!moves.earlier}
              onClick={moves.earlier}
            >
              <ArrowLeft size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              data-way="later"
              aria-label={`Move ${title} later`}
              title="Move later"
              disabled={!moves.later}
              onClick={moves.later}
            >
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </span>
        )}
      </div>
      <div className="project-card-line">
        {!card.gone && (
          <span className="card-marks">
            <SyncMark project={project} />
            {published && <PublishMark stand={published} open={publish} />}
          </span>
        )}
        {status && (
          <small>
            <Mark rows={prefs.statuses} id={project.status} />
          </small>
        )}
      </div>
      {!card.gone && (now || ahead) && (
        <button type="button" className="project-now" data-nav={`now:${id}`} onClick={open}>
          {now ? (
            <>
              <span className="project-now-line">
                <span>Now: </span>
                <b>
                  <bdi>{now.title}</bdi>
                </b>
              </span>
              {now.total > 0 && (
                <span className="project-now-far">
                  <span className="epic-bar" aria-hidden="true">
                    <i style={{ width: `${(now.done / now.total) * 100}%` }} />
                  </span>
                  <small>
                    {now.done} of {now.total}
                    <span className="sr-only"> done</span>
                  </small>
                </span>
              )}
            </>
          ) : (
            <small>{ahead}</small>
          )}
        </button>
      )}
      {!card.gone && counts.some(([, n]) => n > 0) && (
        <div className="project-counts">
          {counts.map(
            ([to, n]) =>
              n > 0 && (
                <button
                  key={to}
                  type="button"
                  aria-label={`${n} ${countWords[to].whole}`}
                  data-nav={`${to}:${id}`}
                  data-tone={to === "inbox" ? "wait" : undefined}
                  onClick={() => count(to)}
                >
                  <b>{n}</b> {countWords[to].short}
                </button>
              ),
          )}
        </div>
      )}
    </li>
  );
}
