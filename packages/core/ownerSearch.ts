import type { Project } from "../contracts";
import { type FindReply, type TextHit, textHitsMost } from "../contracts/find";
import { messageLinks } from "./discussions";
import { type Findable, lineOf, ranking, shortened } from "./searching";
import { agentTasks } from "./tiers";
import { workspace } from "./work";

/*
 * The owner's own search in what is written (B230, PH-107). What a word matches and what comes first
 * are the same as for agents (ADR 0084), but it goes through several projects at once and stops when
 * the owner types on.
 */

/** What a project has to find, each with the project it is of. */
export type Readable = { project: Project; things: readonly Findable[] };

/** The first ID that is meant for the window, and never leaves for an agent. */
function placed(thing: Findable, ref: object | undefined): TextHit["at"] | undefined {
  const { of } = thing;
  if (!of) return undefined;
  const link: unknown = ref && Reflect.get(ref, "link");
  const [to] = typeof link === "string" ? messageLinks(link) : [];
  if ("topic" in of) return { topic: of.topic, ...(to ? { message: to.message } : {}) };
  if ("item" in of) return { ...of, ...(to ? { topic: to.discussion, message: to.message } : {}) };
  return of;
}

/** Whether the window shows it: not the small steps of agents, nor what was turned down. */
function shows({ project }: Readable, thing: Findable, agentWork: boolean) {
  if (!thing.of || !("item" in thing.of)) return true;
  const item = workspace(project).items.get(thing.of.item);
  if (item?.suggestion === "dismissed") return false;
  return agentWork || !agentTasks(project).has(thing.of.item);
}

/**
 * What has the words, the best first. `pause` is waited for now and then, so that everything else in
 * Hub goes on, and says whether to stop.
 */
export async function ownerSearch(
  read: (project: string) => Readable | undefined,
  {
    words,
    projects,
    agentWork,
  }: { words: string; projects: readonly string[]; agentWork: boolean },
  pause: () => Promise<boolean>,
): Promise<FindReply> {
  const home = new Map<Findable, string>();
  /** A topic that is shared is in each of its projects, and one result is enough. */
  const topics = new Set<string>();
  for (const id of projects) {
    const all = read(id);
    for (const thing of all?.things ?? []) {
      if (!all || !shows(all, thing, agentWork)) continue;
      const topic = thing.of && "topic" in thing.of ? thing.of.topic : undefined;
      if (topic !== undefined && topics.has(topic)) continue;
      if (topic !== undefined) topics.add(topic);
      home.set(thing, id);
    }
    if (await pause()) return { hits: [], stopped: true };
  }
  const steps = ranking([...home.keys()], words);
  let step = steps.next();
  while (!step.done) {
    if (await pause()) return { hits: [], stopped: true };
    step = steps.next();
  }
  const { matches, m, weights } = step.value;
  // The window finds the titles and numbers of issues, requirements and notes by itself. Those of
  // questions and topics it doesn't know.
  const only = ({ asks, of }: Findable) => !!asks || (!!of && "topic" in of);
  const texts = matches.filter((one) => one.passage || one.partial || only(one.thing));
  const whole = texts.filter((one) => one.all);
  const best = whole.length ? whole : texts;
  // What the window finds by its title stands above these already, so it takes no place from the rest.
  const typed = words.toLowerCase().split(/\s+/).filter(Boolean);
  const above = ({ thing }: (typeof best)[number]) =>
    !only(thing) && typed.every((word) => thing.title.text.toLowerCase().includes(word));
  const rest = best.filter((one) => !above(one));
  const hits = [...rest, ...best.filter(above)]
    .slice(0, textHitsMost)
    .flatMap(({ thing, passage, at }): TextHit[] => {
      const place = placed(thing, passage?.ref);
      const project = home.get(thing);
      if (!place || project === undefined) return [];
      return [
        {
          ...{ project, at: place },
          ...(thing.asks || ("topic" in place && !("item" in place))
            ? { title: shortened(thing.title.text) }
            : {}),
          ...(passage ? { line: lineOf(passage.text, m, weights) } : {}),
          ...(at ? { date: at } : {}),
        },
      ];
    });
  return { hits, ...(whole.length || !hits.length ? {} : { some: true }) };
}
