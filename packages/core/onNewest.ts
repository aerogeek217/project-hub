import type { Project, WorkResult } from "../contracts";
import { display, historical, type Preferences } from "../contracts/preferences";
import {
  folded,
  type Item,
  type Participant,
  resources,
  type WorkInput,
  workFields,
} from "../contracts/work";
import { type ItemEntry, whoDid } from "./activity";
import { workerName } from "./agentsPage";
import { fieldsOf } from "./control";
import { agentWrote, lastOn } from "./newer";
import { listed, quoted } from "./requests";
import type { Sends } from "./sends";
import { askingStep, asksFirst, type Held, stepWhy, type Unsettled } from "./settle";
import { nameOf, readOfEntry } from "./triagePage";
import { workspace } from "./work";

/*
 * What the owner does on a page goes to the newest state of the project, whatever else agents
 * wrote meanwhile (B141, W21). Of a form only what they changed is theirs to write. Hub asks when
 * the very same thing says something else by now. The store stays as strict as it is. Pure.
 */

export type IssueFields = ReturnType<typeof fieldsOf>;
/** What the owner sees as one field, with the stored fields it is made of. */
const parts = {
  title: ["title"],
  description: ["description"],
  kind: ["kind", "kindId"],
  stage: ["stage", "stageId"],
  priority: ["priority"],
  parent: ["parent"],
  milestone: ["milestone"],
  lane: ["lane"],
  start: ["start"],
  due: ["due"],
  dependencies: ["dependencies", "retests"],
  resources: ["resources"],
  computerOnly: ["computerOnly"],
  assignee: ["assignee"],
  worker: ["worker"],
  reviewer: ["reviewer"],
} as const satisfies Record<string, readonly (keyof IssueFields)[]>;
export type IssueField = keyof typeof parts;
const names = Object.keys(parts) as IssueField[];
export const issueFieldNames: Record<IssueField, string> = {
  title: "Title",
  description: "Description",
  kind: "Type",
  stage: "Status",
  priority: "Priority",
  parent: "Parent",
  milestone: "Milestone",
  lane: "Roadmap",
  start: "Start date",
  due: "Due date",
  dependencies: "Blocked by",
  resources: "Affected files",
  computerOnly: "Only for agents on my computer",
  assignee: "Assignee",
  worker: "Working on it",
  reviewer: "Reviewer",
};
/** A form has one kind of line ending, and drops what stands around a text. */
const plain = (value: unknown) =>
  typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : (value ?? null);
const reads = (f: IssueFields, name: IssueField) =>
  JSON.stringify(parts[name].map((key) => plain(f[key])));

/** What an issue says in one field, to keep as it was when the owner began to change it. */
export const partOf = (f: IssueFields, name: IssueField): Partial<IssueFields> =>
  Object.fromEntries(parts[name].map((key) => [key, f[key]]));
/** How a field reads. Nothing is an empty text. */
export function issueFieldText(p: Project, prefs: Preferences, f: IssueFields, name: IssueField) {
  const who = (one: Participant | null | undefined) => (one ? workerName(one) : "");
  const issue = (id: string | null | undefined) => (id ? nameOf(p, id) : "");
  switch (name) {
    case "kind":
      return display(prefs.kinds, f.kindId ?? f.kind);
    case "stage":
      return display(prefs.stages, f.stageId ?? f.stage ?? "");
    case "priority":
      return f.priority ? historical(prefs, "priorities", f.priority) : "";
    case "lane":
      return display(prefs.lanes, f.lane ?? "");
    case "parent":
    case "milestone":
      return issue(f[name]);
    case "dependencies":
      return (f.dependencies ?? []).map(issue).join(", ");
    case "resources":
      return !f.resources ? "" : f.resources.length ? f.resources.join(", ") : "no files";
    case "computerOnly":
      return f.computerOnly ? "yes" : "";
    case "assignee":
    case "worker":
    case "reviewer":
      return who(f[name]);
    default:
      return f[name] ?? "";
  }
}

/** What goes to the store, or why it needs the owner first. */
export type OnNewest =
  /** Undefined when all of it is there already. */
  | { action: WorkInput | undefined }
  /** These fields say something else by now, and not what the owner chose. */
  | { clash: (IssueField | DocField)[] }
  /** What the owner did was about something that has changed itself. */
  | { moved: true }
  /** A step in it waits for the owner or for a check, so it can't be done yet. */
  | { step: Unsettled };

const docParts = ["kind", "title", "body", "source"] as const;
export type DocField = (typeof docParts)[number];
export type DocFields = Extract<WorkInput, { type: "document" }>["fields"];
/** The newest text of a document with what the owner changed in it. */
function rewritten(opened: DocFields, typed: DocFields, now: DocFields): DocFields | DocField[] {
  const as = (f: DocFields, name: DocField) => plain(f[name]);
  const mine = docParts.filter((name) => as(opened, name) !== as(typed, name));
  const clash = mine.filter(
    (name) => as(now, name) !== as(opened, name) && as(now, name) !== as(typed, name),
  );
  if (clash.length) return clash;
  const theirs = docParts.filter((name) => !mine.includes(name));
  return { ...typed, ...Object.fromEntries(theirs.map((name) => [name, now[name]])) };
}

/** What the owner added is put on the list as it is now, and what they took out goes from it. */
function added(opened: readonly string[], typed: readonly string[], now: readonly string[]) {
  const [had, has, is] = [opened, typed, now].map((all) => new Set(all.map(folded)));
  return [
    ...now.filter((one) => has?.has(folded(one)) || !had?.has(folded(one))),
    ...typed.filter((one) => !had?.has(folded(one)) && !is?.has(folded(one))),
  ];
}
/** What the contract takes. */
const lists = { dependencies: workFields.shape.dependencies, resources };
/**
 * A list that agents changed while the owner did: what both of them put on it (B142). `seen` is
 * what the page had. Hub asks which list it is when one of them left it empty, which says there is
 * nothing, unless the owner saw what comes of it. It also asks when it would be empty and neither
 * wanted that, when it would be too long, and when a version the owner chose would be lost.
 */
function together(
  opened: IssueFields,
  typed: IssueFields,
  now: IssueFields,
  seen: IssueFields,
  name: IssueField,
) {
  if (name !== "dependencies" && name !== "resources") return undefined;
  const [had, mine, theirs] = [opened[name] ?? [], typed[name] ?? [], now[name] ?? []];
  const list = added(had, mine, theirs);
  if (!lists[name].safeParse(list).success) return undefined;
  if (!mine.length || !theirs.length) {
    // The boxes of a list keep up with what agents write, and a text the owner typed doesn't.
    const shown = name === "dependencies" && added(had, mine, seen.dependencies ?? []);
    if (!shown || shown.length !== list.length || shown.some((one) => !list.includes(one)))
      return undefined;
  } else if (!list.length) return undefined;
  if (name === "resources") return { resources: list };
  const version = (f: IssueFields, id: string) =>
    f.retests?.find(({ dependency }) => dependency === id)?.candidate;
  const lost = typed.retests?.some(
    ({ dependency: id, candidate }) => candidate !== version(opened, id) && !list.includes(id),
  );
  if (lost) return undefined;
  const retests: NonNullable<IssueFields["retests"]> = [];
  for (const id of list) {
    const [had, has, is] = [opened, typed, now].map((f) => version(f, id));
    // Which version is tested again is one thing, and not a list.
    if (has !== had && is !== had && has !== is) return undefined;
    const candidate = has === had ? is : has;
    if (candidate) retests.push({ dependency: id, candidate });
  }
  return { dependencies: list, retests };
}
/** What the owner pressed or typed in the boxes of a form, by issue. */
export type Pressed = {
  boxes: Record<string, boolean>;
  versions: Record<string, { was: string; is: string }>;
};
/**
 * What an issue waits for as it was before the owner pressed anything, and after it. Each box they
 * pressed showed the opposite at that moment, and the others say what the list says. `list` is as
 * the page had it when they last pressed one (B142).
 */
export function waitsPressed(list: IssueFields, { boxes, versions }: Pressed) {
  const had = list.dependencies ?? [];
  // Whoever types a version for one waits for it.
  const known = new Set([...had, ...Object.keys(versions), ...Object.keys(boxes)]);
  const on = (id: string) => had.includes(id) || id in versions;
  const has = (id: string, after: boolean) => (id in boxes ? boxes[id] === after : on(id));
  const as = (after: boolean) => {
    const dependencies = [...known].filter((id) => has(id, after));
    const tested = new Set([...(list.retests ?? []).map((one) => one.dependency), ...known]);
    const retests = [...tested].flatMap((dependency) => {
      const typed = versions[dependency]?.[after ? "is" : "was"];
      const is = list.retests?.find((one) => one.dependency === dependency)?.candidate;
      const candidate = (typed ?? is ?? "").trim();
      // Before it, one that isn't on the list says which version it is all the same.
      return candidate && (!after || dependencies.includes(dependency))
        ? [{ dependency, candidate }]
        : [];
    });
    return { dependencies, retests };
  };
  return { opened: as(false), typed: as(true) };
}

const edited = (
  opened: IssueFields,
  typed: IssueFields,
  now: IssueFields,
  seen: IssueFields,
): OnNewest | IssueFields => {
  const mine = names.filter((name) => reads(opened, name) !== reads(typed, name));
  const both = mine.filter(
    (name) => reads(now, name) !== reads(opened, name) && reads(now, name) !== reads(typed, name),
  );
  const lists = both.map((name) => together(opened, typed, now, seen, name));
  const clash = both.filter((_, i) => !lists[i]);
  if (clash.length) return { clash };
  const wanted: IssueFields = Object.assign({ ...typed }, ...lists);
  const write = mine.filter((name) => reads(now, name) !== reads(wanted, name));
  if (!write.length) return { action: undefined };
  const next: Record<string, unknown> = { ...now };
  for (const name of write)
    for (const key of parts[name]) {
      if (wanted[key] === undefined) delete next[key];
      else next[key] = wanted[key];
    }
  // An edit without a list of files keeps the one there is.
  if (!write.includes("resources")) delete next.resources;
  if (!write.includes("computerOnly")) delete next.computerOnly;
  else next.computerOnly = !!wanted.computerOnly;
  return next as IssueFields;
};

/** Who works on it, whether anyone does, and why it waits: what these actions change. */
const holding = (item: Item | undefined) =>
  JSON.stringify([
    item?.stage,
    item?.worker ?? null,
    item?.lease?.client ?? null,
    item?.hold ?? null,
    item?.heldFor ?? null,
  ]);

/**
 * An action that was meant for `read`, for the project as it is `now`. `opened` is what a form said
 * where the owner began. An answer to something, such as closing work, is only for what they read,
 * so it never goes on when that has changed.
 */
export function onNewest(
  read: Project,
  now: Project,
  action: WorkInput,
  opened?: IssueFields | DocFields,
): OnNewest {
  const as = (p: Project, id: string) => workspace(p).items.get(id);
  const same = (id: string, of: (item: Item | undefined, p: Project) => unknown): OnNewest =>
    of(as(read, id), read) === of(as(now, id), now) ? { action } : { moved: true };
  switch (action.type) {
    // These add something, and undo nothing that others wrote.
    case "create":
    case "comment":
    case "attach":
    case "cite":
    case "snooze":
    case "scope":
      return { action };
    case "edit": {
      const [had, is] = [as(read, action.id), as(now, action.id)];
      if (!had || !is) return { moved: true };
      const seen = fieldsOf(had);
      const next = edited((opened as IssueFields) ?? seen, action.fields, fieldsOf(is), seen);
      if ("clash" in next || "action" in next || "moved" in next) return next as OnNewest;
      // No status answers what waits for the owner or for a check, and none ends it (B133).
      const fields = next as IssueFields;
      const { stage } = fields;
      if (stage !== is.stage && asksFirst(now, is, stage) && !asksFirst(read, had, stage))
        return { moved: true };
      const step = stage === "Done" && is.stage !== "Done" ? askingStep(now, is) : undefined;
      if (step) return { step };
      return { action: { ...action, fields } };
    }
    case "document": {
      if (!action.id) return { action };
      const [had, is] = [read, now].map((p) => workspace(p).documents.get(action.id ?? ""));
      if (!had || !is) return { moved: true };
      const fields = rewritten((opened as DocFields) ?? had, action.fields, is);
      return Array.isArray(fields) ? { clash: fields } : { action: { ...action, fields } };
    }
    case "ownerCheck":
      return same(action.id, (item) => !!item?.ownerCheck);
    case "claim":
    case "release":
    case "handoff":
    case "progress":
    case "review":
    case "hold":
    case "unhold":
    case "unreserve":
      return same(action.id, holding);
    case "endWait":
      // Each is about the one wait they read, and not about the next one (B182).
      return same(action.id, (item) => JSON.stringify([holding(item), item?.wait ?? null]));
    case "triage":
      // Bringing something back is about the answer it takes back, and else about what it says.
      return same(
        action.id,
        (item, p) => `${item?.suggestion} ${item?.stage} ${readOfEntry(p, action.id, true)}`,
      );
    default:
      // An answer, or anything that isn't known to be safe: only for exactly what they read.
      return "id" in action && action.id
        ? same(action.id, (item, p) => `${item?.revision} ${agentWrote(p, action.id)}`)
        : read.revision === now.revision
          ? { action }
          : { moved: true };
  }
}

/** Those that say too much for a line of their own. */
const long = new Set<IssueField>(["description", "dependencies", "resources"]);
/** The fields that an entry changed on an issue, and what they say since. */
function changedIn(p: Project, entry: ItemEntry, words: Preferences) {
  const { item } = entry.work;
  const before = lastOn(p, item.id, ({ revision }) => revision < entry.revision);
  if (!before) return [];
  const [had, has] = [fieldsOf(before.work.item), fieldsOf(item)];
  return names
    .filter((name) => reads(had, name) !== reads(has, name))
    .map((name) => ({ name, set: setWords(name, issueFieldText(p, words, has, name)) }));
}
const setWords = (name: string, says: string | undefined) => {
  const called = name in issueFieldNames ? issueFieldNames[name as IssueField] : "the text";
  return `${called} to ${says ? quoted(says) : "nothing"}`;
};
/** What an agent changed in the fields of an issue, such as Scout set Priority to High. */
export function editSaid(p: Project, entry: ItemEntry, words: Preferences) {
  if (entry.work.type !== "edit") return undefined;
  const all = changedIn(p, entry, words);
  const set = all.filter(({ name }) => !long.has(name)).map(({ set }) => set);
  const rewrote = all.filter(({ name }) => long.has(name)).map(({ name }) => issueFieldNames[name]);
  const did = [
    ...(set.length ? [`set ${listed(set)}`] : []),
    ...(rewrote.length ? [`changed ${listed(rewrote)}`] : []),
  ];
  return did.length ? `${whoDid(entry)} ${did.join(" and ")}` : undefined;
}
/** Who gave a field what it says now. */
function whoSet(p: Project, id: string, name: IssueField, words: Preferences) {
  const last = lastOn(p, id, (e) => changedIn(p, e, words).some((one) => one.name === name));
  return last && whoDid(last);
}
/** Who wrote to an issue or a document last, in the owner's words. */
function lastWriter(p: Project, id: string | undefined) {
  const document = (e: Project["history"][number]) =>
    e.work?.type === "document" && e.work.document.id === id;
  const last = lastOn(p, id, () => true) ?? [...p.history].reverse().find(document);
  return last ? whoDid(last) : "Someone";
}
export type Wrote =
  | { ok: true; project: Project; requestId: string }
  | {
      ok: false;
      project: Project;
      text: string;
      reason?: Extract<WorkResult, { ok: false }>["reason"];
      why?: string | undefined;
      /** The fields the owner has to choose between, as they are now. */
      clash?: (IssueField | DocField)[];
      /** It would finish work past a question, or past not knowing of one (B150). */
      held?: Held;
    };
/**
 * Writes what the owner did on what they read, on the newest state of it. `latest` is what the
 * page has. `words` names a status, a priority and the like as the owner does.
 */
export async function writeOn(
  sends: Sends,
  {
    read,
    latest,
    action,
    opened,
    words,
    anyway,
  }: {
    read: Project;
    latest: Project;
    action: WorkInput;
    opened?: IssueFields | DocFields | undefined;
    words: Preferences;
    /** The owner goes on where the messages of the project can't be read. */
    anyway?: boolean | undefined;
  },
): Promise<Wrote> {
  let why: { is: Exclude<OnNewest, { action: unknown }>; now: Project } | undefined;
  const on = (p: Project) => {
    const is = onNewest(read, p, action, opened);
    why = "action" in is ? undefined : { is, now: p };
    return is;
  };
  const refused = () => {
    if (!why) return undefined;
    const { is, now } = why;
    const id = "id" in action ? action.id : undefined;
    const who = lastWriter(now, id);
    if ("moved" in is)
      return {
        ok: false as const,
        project: now,
        text: `${who} changed this just now, so nothing was saved. Look at what's there now, then do it again if you still want to.`,
      };
    if ("step" in is)
      return {
        ok: false as const,
        project: now,
        text: `${nameOf(now, id ?? "")} ${stepWhy(now, is.step)}, so nothing was saved.`,
      };
    const item = id ? workspace(now).items.get(id) : undefined;
    const by = new Map<string, string[]>();
    for (const one of is.clash) {
      const name = one as IssueField;
      const says = item && issueFieldText(now, words, fieldsOf(item), name);
      const whose = (item && whoSet(now, item.id, name, words)) ?? who;
      by.set(whose, [...(by.get(whose) ?? []), setWords(name, says)]);
    }
    const said = [...by].map(([whose, set]) => `${whose} just set ${listed(set)}`);
    return {
      ok: false as const,
      project: now,
      clash: is.clash,
      text: `${listed(said)}, so nothing was saved. Choose again if you want it different.`,
    };
  };
  on(latest);
  const early = refused();
  if (early) return early;
  const sent = await sends.send(
    (p) => {
      const is = on(p);
      return "action" in is ? is.action && { action: is.action } : { action };
    },
    (p) => "action" in on(p),
    anyway,
  );
  return sent.ok ? sent : (refused() ?? sent);
}
