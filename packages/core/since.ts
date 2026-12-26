import { type CatalogNews, type Had, had as hadSchema, type Project } from "../contracts";
import { standing } from "../contracts/takenBack";

/**
 * What a window reads to keep up with the catalog (B141, W21). A long history makes a project big,
 * and most writes add one entry to one project, so the window says what it has and gets the rest.
 */
export interface Since {
  /** Each project as `read` gives it, which throws for one that can't be read. Those in `bad` are left out. */
  since(
    had: Had,
    bad: ReadonlyMap<string, number>,
    room?: number,
  ): {
    projects: { id: string; title: string; revision: number; read: () => Project }[];
    unread: { id: string; title: string }[];
    order: string[];
    more?: boolean;
  };
  /** Those whose saved state isn't what their history gives (B160). */
  differs(): { id: string; title: string }[];
}
/** The revisions that couldn't be read, so that a big project isn't worked through again for each write. */
const known = new WeakMap<Since, Map<string, number>>();
/**
 * What changed since the window read it. One project that can't be read, such as one that a newer
 * Hub wrote in, is named, and the others come all the same.
 */
export function listSince(catalog: Since, input: unknown, room?: number): CatalogNews {
  const bad = known.get(catalog) ?? new Map<string, number>();
  known.set(catalog, bad);
  const { projects, unread, order, more } = catalog.since(hadSchema.parse(input), bad, room);
  const all = [...unread];
  const rows = projects.flatMap(({ id, title, revision, read }) => {
    try {
      return [read()];
    } catch {
      bad.set(id, revision);
      all.push({ id, title });
      return [];
    }
  });
  // One can be found as it is read. Those that can't be read at all have their own word above.
  const differs = catalog.differs().filter(({ id }) => !all.some((one) => one.id === id));
  return {
    ...{ version: 2, projects: rows, order },
    ...(more ? { more } : {}),
    ...(all.length ? { unread: all } : {}),
    ...(differs.length ? { differs: differs.map(({ id, title }) => ({ id, title })) } : {}),
  };
}

/**
 * The answer to what a window wrote, with only the entries after the revision it wrote at, since it
 * has the others (B160). `joined` puts the two together. A long project doesn't cross as a whole for
 * each click.
 */
export function newOnly<T extends object>(reply: T, written: unknown): T {
  const { project: p } = reply as { project?: Project };
  const { expectedRevision: at } = (written ?? {}) as { expectedRevision?: unknown };
  if (!p || typeof at !== "number" || at < 1 || p.revision <= at) return reply;
  return { ...reply, project: { ...p, history: p.history.slice(at) } };
}
export const revisionsOf = (projects: readonly Project[]): Had =>
  Object.fromEntries(projects.map((p) => [p.id, p.revision]));

/**
 * The whole catalog again, from what came and what the window had when it asked. A project that
 * didn't change stays the same object. Undefined when the two don't fit together, and then it has
 * to be read whole. While there is `more`, some are missing or not up to date yet, and those that
 * are `unread` stay so.
 */
export function joined(
  { projects, order, more, unread = [] }: CatalogNews,
  had: readonly Project[],
): Project[] | undefined {
  if (!order) return projects;
  const mine = new Map(had.map((p) => [p.id, p]));
  const news = new Map(projects.map((p) => [p.id, p]));
  const rows: Project[] = [];
  for (const id of order) {
    const [before, now] = [mine.get(id), news.get(id)];
    if (!now) {
      if (before) rows.push(before);
      else if (!more && !unread.some((one) => one.id === id)) return undefined;
      continue;
    }
    const first = now.history[0]?.revision;
    const whole = first === 1 || !before;
    // What is new can take back what the window has had for long (B166).
    const history = whole ? now.history : standing([...before.history, ...now.history]);
    if (!whole && first !== before.revision + 1) return undefined;
    // Every write adds one entry, so a gap would show in the count.
    if (history.length !== now.revision) return undefined;
    rows.push(whole ? now : { ...now, history });
  }
  return rows;
}
