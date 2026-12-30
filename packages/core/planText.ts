import type { Project } from "../contracts";
import type { DiscussionEntry, Voice } from "../contracts/discussions";
import type { Preferences } from "../contracts/preferences";
import type { Item } from "../contracts/work";
import { dayOf } from "./dates";
import { type Discussion, readDiscussion } from "./discussions";
import { itemKeys } from "./keys";
import { namesOf } from "./names";
import { type Author, entriesOf, requests, requestsOn } from "./requests";
import { hubKey, requirements } from "./requirements";
import { statusSaid } from "./shell";
import { takenIn } from "./tiers";
import { workspace } from "./work";

/**
 * A project's plan as one Markdown text for anybody to read, when the owner takes it out of Hub
 * (B228, PH-144, ADR 0206). It has no key, no folder, no session and no name of an access: who wrote
 * something is the owner, an agent or Hub, and that is said wherever it could be taken for the
 * owner's. What was written in Hub stays text in it, since
 * a page that shows Markdown would load a picture or run HTML that an agent put there. Pure.
 */

/** A picture the owner kept, or a file with text, that goes into the folder beside the plan. */
export type PlanFile = { name: string } & ({ artifact: string } | { text: string });
export type Plan = {
  text: string;
  files: PlanFile[];
  open: number;
  done: number;
  decisions: number;
};

/** What Markdown would take for more than text. Bold and inline code stay, as Hub shows them too. */
const special = /[\\[\]>&|~`$]|!(?=\[)|_/g;
/** A web address takes what stands right behind it with it, a backslash too, but never a `<`. */
const escaped = (text: string, signs: RegExp) =>
  text.replace(signs, "\\$&").replaceAll("<", "&lt;");
/** In an address a `_`, a `&` and one `~` do no harm, and a backslash before them would break it. */
const address = /((?:https?:\/\/|www\.)[^\s<]*)/i;
const inAddress = /[\\[\]>|`$]|~(?=~)|(?<=~)~/g;
const plain = (text: string) =>
  text
    .split(address)
    .map((part, i) => escaped(part, i % 2 ? inAddress : special))
    .join("");
/** Code ends only at as many backticks as it began with, and what is in it stays as it is. */
const code = /(?<!`)(`+)(?!`).*?[^`]\1(?!`)/g;
/** One line of somebody's text. */
function lineOf(line: string) {
  let done = 0;
  let said = "";
  for (const { 0: whole, index } of line.matchAll(code)) {
    // Only these two end an address everywhere. A space that doesn't break is a part of it.
    if (/(?::\/\/|www\.)[^ \t]*$/i.test(line.slice(done, index))) continue;
    said += plain(line.slice(done, index)) + whole;
    done = index + whole.length;
  }
  return said + plain(line.slice(done));
}
/** What begins a line of a list. More than one of them can come first, each in the one before. */
const marks = /^\s*(?:(?:[-*]|\d{1,9}[.)])\s+(?=\S))*/;
/**
 * A heading, a rule, a quote, a table or a code fence would change how all that follows reads. In a
 * table code ends at a `|`, so what was in it would count.
 */
const opens =
  /^(#{1,6}(?=\s|$)|>|=+|-{2,}|\*{3,}|[-*](?=[-*\s]*$)|[-:](?=[-:|\s]*$)|\+(?=\s|$)|~{3,}|`{3,})/;
/** Somebody's text, with its lists and paragraphs, that can't end the part it stands in. */
export function asText(text: string, indent = "") {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{Cc}\n\t]|\p{Cf}/gu, "")
    .trim()
    .split("\n")
    .map((line) => {
      if (!line.trim()) return "";
      const [list = ""] = marks.exec(line) ?? [];
      const rest = line.slice(list.length);
      const [mark = ""] = opens.exec(rest) ?? [];
      // Four spaces would make code of it, and a list in Hub has at most a few levels.
      const start = list.replace(/^( {4,}|\s*\t\s*)/, "  ");
      const said = `${start}${mark.replace(/./g, "\\$&")}${lineOf(rest.slice(mark.length))}`;
      return `${indent}${said}`.trimEnd();
    })
    .join("\n");
}
/** A title or a name, on one line. */
const title = (text: string) => asText(text.replace(/\s+/g, " ")).replaceAll("*", "\\*");

const whoWrote = ({ actor }: Pick<Author, "actor">) =>
  actor === "Owner" ? "The owner" : actor === "Agent" ? "An agent" : "Hub";
/** The same inside a sentence. */
const inside = (who: string) => (who === "Hub" ? who : who.toLowerCase());
const whoSaid = (v: Voice) => (v.kind === "Owner" ? "The owner" : "An agent");

const headEnd = "Hub doesn't keep this file up to date.";
type Given = {
  project: Project;
  lists: Preferences;
  /** Every topic of the project, as its entries. */
  discussions: DiscussionEntry[][];
  /** All of a note, where the project has only its start. */
  note: (entry: ReturnType<typeof entriesOf>[number]) => string | undefined;
  now: number;
};

export function planText({ project: p, lists, discussions, note, now }: Given): Plan {
  const { items, documents } = workspace(p);
  const keys = itemKeys(p);
  const names = namesOf(lists);
  const files: PlanFile[] = [];
  const talks = discussions.map((entries) => readDiscussion(entries));
  const day = (at: string) => dayOf(at, { now });
  const nameOf = (id: string) => keys.get(id) ?? "an issue that is gone";
  const planned = [...items.values()].filter(takenIn);
  const later = [...items.values()].filter((item) => item.suggestion === "parked");
  const inTriage = [...items.values()].filter((item) => item.suggestion === "open");
  const partsOf = (id: string) => planned.filter((item) => item.parent === id);
  const isDone = (item: Item) => item.stage === "Done";
  const stage = (item: Item) =>
    lists.stages?.find(({ id }) => id === item.stageId)?.name ?? names[item.stage];
  const priority = (item: Item) =>
    lists.priorities?.find(({ id }) => id === item.priority)?.name ?? item.priority;

  /** What of an issue lies beside the plan. Two with one name both stay. */
  function beside(item: Item) {
    const own: PlanFile[] = [];
    for (const { work } of entriesOf(p, item.id)) {
      if (work.attachment) own.push({ name: work.attachment.name, text: work.attachment.content });
      if (work.kept) own.push({ name: work.kept.name, artifact: work.kept.artifact });
    }
    return own.map((file) => {
      const name = fileName(`${nameOf(item.id)} ${file.name}`, files);
      files.push({ ...file, name });
      return name;
    });
  }
  /** What was said in the end: what the last hand-in delivered, or else the last note on it. */
  function result(item: Item) {
    const handed = requestsOn(p, item.id)
      .filter((r) => r.via === "review" && r.note)
      .at(-1)?.note;
    if (handed) return handed;
    return entriesOf(p, item.id)
      .map((entry) => note(entry))
      .filter((text) => text?.trim())
      .at(-1);
  }
  const talkOn = (id: string) => talks.filter((d) => d.about === id);
  /**
   * Who said something is a heading, since nobody's text can have one here. In bold, an agent could
   * write an answer of the owner's into its own message.
   */
  const heading = (depth: number, text: string) => [
    `${"#".repeat(Math.min(depth, 6))} ${text}`,
    "",
  ];
  function talk(d: Discussion, depth: number) {
    const lines = d.messages.flatMap((m) => [
      ...heading(depth, `${whoSaid(m.by)}, ${day(m.at)}`),
      asText(m.body),
      "",
    ]);
    if (d.resolution)
      lines.push(
        ...heading(
          depth,
          `Outcome from ${inside(whoSaid(d.resolution.by))}, ${day(d.resolution.at)}`,
        ),
        asText(d.resolution.text),
        "",
        asText(d.resolution.rationale),
        "",
      );
    return lines;
  }

  function openIssue(item: Item, depth: number): string[] {
    const waits = item.dependencies.filter((id) => {
      const other = items.get(id);
      return other && !isDone(other);
    });
    const facts = [
      stage(item),
      ...(priority(item) && item.priority !== "Normal" ? [`priority ${priority(item)}`] : []),
      ...(item.due ? [`due ${item.due}`] : []),
      ...(waits.length ? [`waits for ${waits.map(nameOf).join(", ")}`] : []),
      ...(item.hold ? [`on hold: ${title(item.hold)}`] : []),
    ];
    const lines = [
      `${"#".repeat(depth)} ${nameOf(item.id)} ${title(item.title)}`,
      "",
      `*${facts.map((fact) => title(fact)).join(" · ")}*`,
      "",
    ];
    if (item.description.trim()) lines.push(asText(item.description), "");
    const parts = partsOf(item.id).filter((one) => one.kind === "Subtask");
    if (parts.length) {
      for (const one of parts)
        lines.push(
          `- [${isDone(one) ? "x" : " "}] ${title(one.title)} (${nameOf(one.id)})`,
          ...(one.description.trim() && !isDone(one)
            ? ["", asText(one.description, "  "), ""]
            : []),
        );
      lines.push("");
    }
    const said = talkOn(item.id).flatMap((d) => talk(d, depth + 2));
    if (said.length) lines.push(...heading(depth + 1, "Messages"), ...said);
    const last = entriesOf(p, item.id)
      .map((entry) => ({ entry, text: note(entry) }))
      .filter(({ text }) => text?.trim())
      .at(-1);
    if (last?.text)
      lines.push(
        ...heading(
          depth + 1,
          `Last note from ${inside(whoWrote(last.entry))}, ${day(last.entry.at)}`,
        ),
        asText(last.text),
        "",
      );
    const own = [item, ...parts].flatMap(beside);
    if (own.length) lines.push(`**Files:** ${own.map((name) => title(name)).join(", ")}`, "");
    return lines;
  }
  function doneIssue(item: Item): string[] {
    const last = entriesOf(p, item.id).at(-1);
    const own = [item, ...partsOf(item.id)].flatMap(beside);
    const came = result(item);
    return [
      `- **${nameOf(item.id)} ${title(item.title)}**${last ? `, ${day(last.at)}` : ""}`,
      ...(came ? ["", asText(came, "  "), ""] : []),
      ...(own.length ? [`  Files: ${own.map((name) => title(name)).join(", ")}`] : []),
    ];
  }

  const epics = planned.filter((item) => item.kind === "Epic" || item.kind === "Milestone");
  const isEpic = new Set(epics.map(({ id }) => id));
  const issues = planned.filter((item) => item.kind === "Issue");
  const epicOf = (item: Item) => (item.parent && isEpic.has(item.parent) ? item.parent : null);
  const open = issues.filter((item) => !isDone(item));
  const done = issues.filter(isDone);

  const lines = [`# ${title(p.title)}`, ""];
  lines.push(
    `*The plan of this project as it was in Project Hub on ${dayOf(now, { now: 0 })}. ${headEnd}*`,
    "",
  );
  if (p.brief.trim()) lines.push(asText(p.brief), "");
  const about = [
    ["Status", lists.statuses?.find(({ id }) => id === p.status)?.name ?? p.status],
    ["Next", p.nextAction],
    ["To continue, you need", p.resumeConditions],
    ["Categories", p.categories.join(", ")],
    ["Tags", p.tags.join(", ")],
  ].filter(([, value]) => value?.trim());
  for (const [name, value = ""] of about) lines.push(`- ${name}: ${title(value)}`);
  lines.push("");

  const groups = [...epics.map((epic) => ({ epic, id: epic.id })), { epic: undefined, id: null }];
  if (open.length || epics.some((epic) => !isDone(epic))) lines.push("## Open", "");
  for (const { epic, id } of groups) {
    const own = open.filter((item) => epicOf(item) === id);
    if (epic && isDone(epic) && !own.length) continue;
    if (!epic && !own.length) continue;
    if (epic) {
      lines.push(`### ${nameOf(epic.id)} ${title(epic.title)}`, "", `*${title(stage(epic))}*`, "");
      if (epic.description.trim()) lines.push(asText(epic.description), "");
      const said = talkOn(epic.id).flatMap((d) => talk(d, 5));
      if (said.length) lines.push(...heading(4, "Messages"), ...said);
      const files = beside(epic);
      if (files.length) lines.push(`**Files:** ${files.map((name) => title(name)).join(", ")}`, "");
    } else if (epics.length) lines.push("### Without an epic", "");
    for (const item of own) lines.push(...openIssue(item, 4));
  }
  if (inTriage.length) {
    lines.push("## Not decided yet", "");
    for (const item of inTriage) lines.push(...openIssue(item, 3));
  }
  if (later.length) {
    lines.push("## Ideas for later", "");
    for (const item of later) lines.push(...openIssue(item, 3));
  }
  if (done.length) {
    lines.push("## Done", "");
    for (const { epic, id } of groups) {
      const own = done.filter((item) => epicOf(item) === id);
      if (!own.length) continue;
      if (epic) lines.push(`### ${nameOf(epic.id)} ${title(epic.title)}`, "");
      else if (epics.length) lines.push("### Without an epic", "");
      lines.push(...own.flatMap(doneIssue), "");
    }
  }

  let decisions = 0;
  const decided: string[] = [];
  /**
   * The answer to a question writes a document too, right before itself, which says the same. One
   * that was changed since, or that somebody wrote by hand, says more.
   */
  const same = new Set<string>();
  const documentAt = new Map(
    p.history.flatMap(({ revision, work }) =>
      work?.type === "document" ? [[revision, work.document] as const] : [],
    ),
  );
  for (const r of requests(p).values()) {
    const asked = r.raise.decide;
    const s = r.resolution;
    if (!asked || asked.plan || s?.outcome !== "answered") continue;
    const made = documentAt.get(s.revision - 1);
    if (made?.source === r.revision && documents.get(made.id)?.revision === made.revision)
      same.add(made.id);
    const chosen = s.choice === undefined ? undefined : asked.options[s.choice]?.title;
    decided.push(
      `- **${title(asked.question)}** (${nameOf(r.on)}, ${inside(whoWrote(s.by))}, ${day(s.at)})`,
      "",
      ...(chosen ? [`  ${title(chosen)}`, ""] : []),
      ...(s.note?.trim() ? [asText(s.note, "  "), ""] : []),
    );
    decisions++;
  }
  for (const d of talks) {
    // One about an issue is with that issue, as long as that is open.
    const on = d.about ? items.get(d.about) : undefined;
    if (!d.resolution || (on && !isDone(on))) continue;
    decided.push(
      `- **${title(d.subject)}** (${on ? `${nameOf(on.id)}, ` : ""}${inside(whoSaid(d.resolution.by))}, ${day(d.resolution.at)})`,
      "",
      asText(d.resolution.text, "  "),
      "",
      asText(d.resolution.rationale, "  "),
      "",
    );
    decisions++;
  }
  const written = [...documents.values()].filter(({ id }) => !same.has(id));
  const wroteAt = new Map(p.history.map((entry) => [entry.revision, entry] as const));
  /** Who wrote a document as it is now, and when. An agent can write one that reads like an answer. */
  const writer = ({ revision }: { revision: number }) => {
    const entry = wroteAt.get(revision);
    return entry && ([whoWrote(entry), day(entry.at)] as const);
  };
  for (const doc of written.filter(({ kind }) => kind === "Decision")) {
    const [who, when] = writer(doc) ?? [];
    const by = who && ` (written by ${inside(who)}, ${when})`;
    decided.push(`- **${title(doc.title)}**${by ?? ""}`, "", asText(doc.body, "  "), "");
    decisions++;
  }
  if (decided.length) lines.push("## Decisions", "", ...decided);

  const wanted = [...requirements(p).values()].filter(({ status }) => status !== "dropped");
  if (wanted.length) {
    lines.push("## Requirements", "");
    for (const view of wanted) {
      const { record, status } = view;
      const name = `${title(record.ref ?? hubKey(p, view))} ${title(record.title)}`;
      lines.push(`- **${name}** (${statusSaid[status].toLowerCase()})`, "");
      if (record.statement?.trim()) lines.push(asText(record.statement, "  "), "");
      for (const { text } of record.criteria) lines.push(`  - ${title(text)}`);
      lines.push("");
    }
  }
  const pages = written.filter(({ kind }) => kind !== "Decision");
  if (pages.length) {
    lines.push("## Documents", "");
    for (const doc of pages) {
      const [who, when] = writer(doc) ?? [];
      const by = who ? [`*Written by ${inside(who)}, ${when}*`, ""] : [];
      lines.push(...heading(3, `Document: ${title(doc.title)}`), ...by, asText(doc.body), "");
    }
  }
  const topics = talks.filter((d) => !d.about && !d.resolution);
  if (topics.length) {
    lines.push("## Messages about the project", "");
    for (const d of topics) lines.push(...heading(3, `Topic: ${title(d.subject)}`), ...talk(d, 4));
  }
  const text = `${lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()}\n`;
  return { text, files, open: open.length, done: done.length, decisions };
}

/** The text with the name of the folder beside it that has its files, once that is known. */
export const withFolder = ({ text }: Plan, folder: string | undefined) =>
  folder
    ? text.replace(
        headEnd,
        () => `${headEnd} Its pictures and files are in the folder ${title(folder)}.`,
      )
    : text;
const mostName = 120;
/** A name that every system takes, and that no other file here has. */
export function fileName(wanted: string, taken: readonly PlanFile[]) {
  const safe = wanted
    .normalize("NFC")
    .replace(/[\\/:*?"<>|]|\p{Cc}|\p{Cf}/gu, "-")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/, "");
  const at = safe.lastIndexOf(".");
  // What kind of file it is stays, also where the name is too long.
  const end = at > 0 && safe.length - at <= 20 ? safe.slice(at) : "";
  const name = safe
    .slice(0, Math.min(safe.length, mostName) - end.length)
    .replace(/[. \ud800-\udbff]+$/, "");
  const has = (one: string) => taken.some((t) => t.name.toLowerCase() === one.toLowerCase());
  let free = `${name}${end}`;
  for (let n = 2; has(free); n++) free = `${name} ${n}${end}`;
  return free;
}
