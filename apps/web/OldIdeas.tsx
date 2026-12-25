import { ideaFrom } from "../../packages/core/ideasColumn";
import { type OldIdea, oldTitle } from "../../packages/core/oldIdeas";
import { InBar } from "./AnswerForm";
import { Title } from "./InboxPanes";
import { Named } from "./Said";
import { agoFrom } from "./time";

/**
 * The owner's ideas that nobody has touched for a month, in the Inbox (B153). They open in the panel
 * at "Work on this?", one after the other.
 */
export function OldIdeas({
  ideas,
  now,
  look,
}: {
  ideas: readonly OldIdea[];
  now: number;
  /** Opens the first of these, and the next one after each answer. */
  look: (ideas: readonly OldIdea[]) => void;
}) {
  const from = (at: number) => look([...ideas.slice(at), ...ideas.slice(0, at)]);
  return (
    <>
      <Title>{oldTitle(ideas.length)}</Title>
      <p>
        {ideas.length === 1
          ? "Would you still like to do this?"
          : "Would you still like to do these?"}{" "}
        <b>Keep for later</b> puts one aside for another month.
      </p>
      <ul className="old-ideas">
        {ideas.map((idea, at) => {
          const { words, since, who } = ideaFrom(idea);
          return (
            <li key={idea.id}>
              <button
                type="button"
                className="item-row"
                data-nav={`item:${idea.of}`}
                onClick={() => from(at)}
              >
                <span>
                  <bdi>{idea.title}</bdi>
                  <small>
                    <Named text={`${words}, ${agoFrom(Date.parse(since), now)}`} name={who} />
                    {idea.project ? (
                      <>
                        , in <bdi>{idea.project.title}</bdi>
                      </>
                    ) : (
                      ", in no project"
                    )}
                  </small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <InBar>
        <div className="req-form">
          <div className="actions">
            <button type="button" className="primary" data-answer onClick={() => from(0)}>
              {ideas.length === 1 ? "Look at it" : "Look at them one by one"}
            </button>
          </div>
        </div>
      </InBar>
    </>
  );
}
