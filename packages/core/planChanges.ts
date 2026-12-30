import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { wholeText } from "./checks";
import { plainWords } from "./plainWords";
import { fullName, nameOf, planCovers, reworded, writesTo } from "./planPage";
import { aside, isPlan } from "./plans";
import { listed, type Request, requests } from "./requests";
import { workspace } from "./work";

/**
 * What is different in a plan that comes again after the owner answered an earlier one (B126,
 * W22). Pure, and only for reading: a go-ahead is for the whole plan, whatever is marked.
 */

export type LineMark = "same" | "added" | "taken";
export type MarkedLine = { mark: LineMark; text: string };
export type LineChanges = {
  /** The new text line by line, with what was taken away where it stood. */
  lines: MarkedLine[];
  /** How many places are different. Lines next to each other are one change. */
  changes: number;
};
export type PlanChanges = LineChanges & {
  /** The plan the owner last answered, which this one is held against. */
  earlier: Request;
  /** The one-line brief as it was, when it reads otherwise now. That is a change too. */
  brief?: string;
  /**
   * What else is different in what a go-ahead is for, in Hub's words: the work itself and the
   * pictures. The same plan for other work is another plan.
   */
  around: string[];
};

/**
 * How many pairs of lines are compared at most. A plan has 4,000 characters, so 2,000 lines, and
 * every one fits. In anything longer the part that differs counts as one change.
 */
const pairsMost = 4_200_000;

/**
 * Two texts line by line, by the longest run of lines they share. Blank lines and space at the end
 * of a line are nothing an owner can see, so alone they are no change.
 */
export function lineChanges(before: string, after: string): LineChanges {
  const rowsOf = (text: string) => {
    const whole = wholeText(text);
    return whole ? whole.split("\n") : [];
  };
  const [was, is] = [rowsOf(before), rowsOf(after)];
  const numbers = new Map<string, number>();
  const numbered = (rows: string[]) =>
    rows.map((row) => {
      const text = row.trimEnd();
      const number = numbers.get(text) ?? numbers.size;
      numbers.set(text, number);
      return number;
    });
  const [a, b] = [numbered(was), numbered(is)];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let [m, n] = [a.length, b.length];
  while (m > start && n > start && a[m - 1] === b[n - 1]) {
    m--;
    n--;
  }

  const lines: MarkedLine[] = [];
  let changes = 0;
  let taken: string[] = [];
  let added: string[] = [];
  const same = (text: string) => lines.push({ mark: "same", text });
  const close = () => {
    const seen = [...taken, ...added].some((text) => text.trim());
    if (seen) changes++;
    if (seen) for (const text of taken) lines.push({ mark: "taken", text });
    for (const text of added) lines.push({ mark: seen ? "added" : "same", text });
    taken = [];
    added = [];
  };

  for (const text of is.slice(0, start)) same(text);
  const [rows, columns] = [m - start, n - start];
  if (rows * columns <= pairsMost) {
    // How many lines the rest of each side shares, from every pair of places on.
    const wide = columns + 1;
    const shared = new Uint16Array((rows + 1) * wide);
    const at = (i: number, j: number) => shared[i * wide + j] ?? 0;
    for (let i = rows - 1; i >= 0; i--)
      for (let j = columns - 1; j >= 0; j--)
        shared[i * wide + j] =
          a[start + i] === b[start + j]
            ? at(i + 1, j + 1) + 1
            : Math.max(at(i + 1, j), at(i, j + 1));
    let [i, j] = [0, 0];
    while (i < rows && j < columns) {
      if (a[start + i] === b[start + j]) {
        close();
        same(is[start + j] ?? "");
        i++;
        j++;
      } else if (at(i + 1, j) >= at(i, j + 1)) taken.push(was[start + i++] ?? "");
      else added.push(is[start + j++] ?? "");
    }
    taken = taken.concat(was.slice(start + i, m));
    added = added.concat(is.slice(start + j, n));
  } else {
    taken = was.slice(start, m);
    added = is.slice(start, n);
  }
  close();
  for (const text of is.slice(n)) same(text);
  return { lines, changes };
}

/** The plan for the same work that the owner answered last before this one was sent. */
function answeredBefore(p: Project, r: Request) {
  let last: Request | undefined;
  for (const one of requests(p).values()) {
    if (one.on !== r.on || one.revision >= r.revision || !isPlan(one)) continue;
    const { resolution } = one;
    // One that ended by itself they may never have read.
    if (resolution?.outcome !== "answered") continue;
    if (!last || resolution.revision > (last.resolution?.revision ?? 0)) last = one;
  }
  return last;
}
/** What was done to the work of a plan, and to the pictures that come with it, since that answer. */
function changedAround(p: Project, earlier: Request, r: Request): string[] {
  const { items } = workspace(p);
  const item = items.get(r.on);
  const at = earlier.resolution?.revision;
  if (!item || at === undefined) return [];
  const then = new Map<string, Item>();
  for (const { revision, is } of writesTo(p)) if (revision <= at) then.set(is.id, is);
  const covers = planCovers(p, r);
  const isNew = (one: Item) => {
    const was = then.get(one.id);
    return !was || aside(was) || was.parent !== one.parent;
  };
  const fresh = covers.filter(isNew);
  const worded = [item, ...covers.filter((one) => !isNew(one))].filter((one) =>
    reworded(then.get(one.id), one),
  );
  const drawn = ({ raise }: Request) => JSON.stringify(raise.images ?? []);
  return [
    ...(worded.length
      ? [
          `The text of ${listed(worded.map(({ id }) => nameOf(p, id)))} has changed since your last answer.`,
        ]
      : []),
    ...(fresh.length
      ? [`New under it since your last answer: ${listed(fresh.map((one) => fullName(p, one)))}.`]
      : []),
    ...(drawn(earlier) !== drawn(r) ? ["The pictures have changed since your last answer."] : []),
  ];
}
/** What a plan changes since the owner last answered one for this work, or undefined when they never did. */
export function planChanges(p: Project, r: Request): PlanChanges | undefined {
  const earlier = isPlan(r) ? answeredBefore(p, r) : undefined;
  if (!earlier) return undefined;
  const [was, is] = [earlier.raise.decide, r.raise.decide];
  const { lines, changes } = lineChanges(plainWords(was?.why ?? ""), plainWords(is?.why ?? ""));
  const brief = was && was.question !== is?.question ? was.question : undefined;
  return {
    earlier,
    lines,
    changes: changes + Number(brief !== undefined),
    ...(brief !== undefined ? { brief } : {}),
    around: changedAround(p, earlier, r),
  };
}
