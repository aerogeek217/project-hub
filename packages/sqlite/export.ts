import { closeSync, lstatSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Project } from "../contracts";
import type { DiscussionEntry, Voice } from "../contracts/discussions";
import type { Outcome } from "../contracts/requests";
import type { RuleEntry } from "../contracts/rules";
import { author, list } from "../core";
import { readDiscussion, whoFrom } from "../core/discussions";
import { itemKeys } from "../core/keys";
import { levelNames, levelsIn } from "../core/levels";
import { whatIsLeft, withNotes } from "../core/notes";
import { isPlan, planEndings } from "../core/plans";
import { isSpot, type Request, requests } from "../core/requests";
import { hubKey, type RequirementStatus, requirements } from "../core/requirements";
import { rulesIn } from "../core/rules";
import { ruleFile } from "../core/rulesText";
import { workspace } from "../core/work";
import { projectSessions } from "../core/workSession";
import { openCatalog } from "./index";
import { stage } from "./recovery";

/** How much text is put together before it goes to the disk. A string can't be much over 512 MB. */
const textMost = 4 * 1024 * 1024;
function writeParts(file: string, parts: Iterable<string>) {
  const to = openSync(file, "wx");
  try {
    let text = "";
    for (const part of parts) {
      text += part;
      if (text.length < textMost) continue;
      writeFileSync(to, text);
      text = "";
    }
    writeFileSync(to, text);
  } finally {
    closeSync(to);
  }
}
function* joined(lines: Iterable<string>) {
  let first = true;
  for (const line of lines) {
    yield first ? line : `\n${line}`;
    first = false;
  }
}
/**
 * The text that `JSON.stringify(value, null, 2)` gives, in parts (B185): one for each entry of a
 * project's history, which is the deepest that grows without end.
 */
export function* jsonParts(value: unknown, depth = 5, indent = ""): Generator<string> {
  const entries =
    depth > 0 && value !== null && typeof value === "object"
      ? Object.entries(value).filter(([, v]) => Array.isArray(value) || v !== undefined)
      : [];
  if (!entries.length) {
    yield (JSON.stringify(value, null, 2) ?? "null").replaceAll("\n", `\n${indent}`);
    return;
  }
  const [open, close] = Array.isArray(value) ? "[]" : "{}";
  const inner = `${indent}  `;
  for (const [i, [key, v]] of entries.entries()) {
    const name = Array.isArray(value) ? "" : `${JSON.stringify(key)}: `;
    yield `${i ? "," : open}\n${inner}${name}`;
    yield* jsonParts(v, depth - 1, inner);
  }
  yield `\n${indent}${close}`;
}
const writeJson = (file: string, value: unknown) => writeParts(file, jsonParts(value));

const kindWords = { decide: "Decide", verify: "Owner's review", review: "Review" } as const;
const outcomeWords: Record<Outcome, string> = {
  answered: "answered",
  dismissed: "dismissed",
  passed: "passed",
  failed: "failed",
  approved: "approved",
  changes: "sent back for changes",
  ended: "ended",
};
const endingWords = {
  superseded: "a later review replaced it",
  closed: "the work was closed",
  returned: "the work was sent back",
  moved: "the work left review",
} as const;
/**
 * One request in plain words: its kind, the item it is on, who raised it, the
 * images it names (B61), and whether it is open or how it was settled (B60).
 * Agent text stays quoted.
 */
function requestLine(r: Request, key: (id: string) => string) {
  const d = r.raise.decide;
  const parts = [
    `request · ${isSpot(r) ? "Worth a look" : isPlan(r) ? "Plan" : kindWords[r.kind]} on ${key(r.on)}${r.for ? ` for ${r.for.kind === "Agent" ? r.for.name : "a coordinator"}` : ""}`,
    `raised by ${author(r.by)} at v${r.revision}${r.from ? " on approving a Review" : ""}`,
  ];
  if (d) parts.push(`${isPlan(r) ? "says" : "asks"} ${JSON.stringify(d.question)}`);
  const images = r.raise.images?.map((i) => JSON.stringify(i.name));
  if (images?.length) parts.push(`images ${images.join(", ")}`);
  const s = r.resolution;
  if (!s) return [...parts, isSpot(r) ? "not answered, waits on nobody" : "open"].join(" · ");
  let settled = `${outcomeWords[s.outcome]} by ${author(s.by)} at v${s.revision}`;
  if (s.why) {
    const words = isPlan(r) ? planEndings : endingWords;
    settled += `: ${isSpot(r) ? "the work was reopened" : words[s.why]}`;
  }
  const chosen = d && s.choice !== undefined ? d.options[s.choice] : undefined;
  const more = [
    ...(s.unchecked ? ["not reviewed by the owner"] : []),
    ...(s.doneBy ? [`says ${JSON.stringify(s.doneBy)} did the work`] : []),
    ...(chosen ? [`chose ${JSON.stringify(chosen.title)}`] : []),
    ...(s.bug ? [`filed bug ${key(s.bug)}`] : []),
    ...(s.followUps?.length ? [`added follow-ups ${s.followUps.map(key).join(", ")}`] : []),
    ...(s.closes?.length ? [`closed bugs ${s.closes.map(key).join(", ")}`] : []),
    ...(s.next ? ["passed on to the owner's review"] : []),
  ];
  return [...parts, [settled, ...more].join(", ")].join(" · ");
}
function requestLines(p: Project) {
  const keys = itemKeys(p);
  const key = (id: string) => keys.get(id) ?? id.slice(0, 8);
  // A reviewer's name may hold a line break: indent every line as literal Markdown.
  const asked = [...requests(p).values()].flatMap((r) =>
    requestLine(r, key)
      .split(/\r\n?|\n/)
      .map((line) => `    ${line}`),
  );
  // What the owner kept (B61): named, not held, as with covers. A backup holds the file.
  const kept = p.history.flatMap((entry) => {
    const { work } = entry;
    if (!work || !("item" in work) || !work.kept) return [];
    const { name, type, artifact } = work.kept;
    return `    kept image · ${JSON.stringify(name)} on ${key(work.item.id)} · kept by ${author(entry)} at v${entry.revision} · ${type} · ${artifact}`;
  });
  return [...asked, ...kept];
}
/**
 * How much the owner checks here, where they set it: for the project and for its areas (B63), and
 * who alone may close work here (B138).
 */
function levelLines(p: Project) {
  const { own, areas, coordinator } = levelsIn(p);
  const { items } = workspace(p);
  const keys = itemKeys(p);
  const set = [
    ...(own ? [`${levelNames[own.level]} for the project`] : []),
    ...[...areas].map(
      ([id, { level }]) =>
        `${levelNames[level]} for ${keys.get(id) ?? id.slice(0, 8)} ${JSON.stringify(items.get(id)?.title ?? "")}`,
    ),
  ];
  return [
    ...(set.length ? [`    review level · ${set.join(" · ")}`] : []),
    ...(coordinator ? [`    coordinator · ${JSON.stringify(coordinator)}`] : []),
  ];
}
const statusWords: Record<RequirementStatus, string> = {
  proposed: "proposed",
  accepted: "accepted",
  inWork: "in work",
  delivered: "delivered",
  verified: "verified",
  deferred: "deferred",
  dropped: "dropped",
};
/**
 * Each requirement in plain words, then its record: its keys, its status, the
 * work linked to it that counts and what an agent proposes (B62). The links
 * themselves are on the items.
 */
function requirementLines(p: Project) {
  const keys = itemKeys(p);
  return [...requirements(p).values()].map((view) => {
    const { record, status, work, checked, proposal } = view;
    const parts = [
      record.ref ? `${record.ref} (${hubKey(p, view)})` : hubKey(p, view),
      status === "proposed" && proposal ? `proposed by ${proposal.by}` : statusWords[status],
      ...(status === "verified" && checked
        ? [`reviewed by the owner at v${checked.revision}`]
        : []),
      ...(record.for === "technical" ? ["technical"] : []),
      ...(work.length
        ? [`work ${work.map((id) => keys.get(id) ?? id.slice(0, 8)).join(", ")}`]
        : []),
      ...(record.pending ? [`a change proposed by ${record.pending.by} waits`] : []),
    ];
    return `    requirement · ${parts.join(" · ")} · ${JSON.stringify(record)}`;
  });
}

/** One discussion in plain words, every line indented as literal Markdown (PH-12). */
function discussionLines(
  entries: DiscussionEntry[],
  key: (id: string) => string,
  title: (project: string) => string | undefined,
) {
  const by = (v: Voice) => whoFrom(v, title);
  const d = readDiscussion(entries);
  const state = d.state === "none" ? "" : ` · ${d.state}`;
  const on = d.about ? ` · on ${key(d.about)}` : "";
  const lines = [`${d.kind} · ${d.subject}${state}${on}`];
  for (const m of d.messages) {
    const to = m.to === null ? "" : ` · to #${d.messages.find((x) => x.id === m.to)?.number}`;
    lines.push(`  #${m.number} · ${by(m.by)} · ${m.at}${to}${m.answer ? " · answer" : ""}`, m.body);
  }
  for (const r of d.resolutions) {
    const ended = r.ended ? ` · ${r.ended.how} by ${by(r.ended.by)}` : "";
    lines.push(`  outcome · ${by(r.by)} · ${r.at}${ended}`, r.text, `why · ${r.rationale}`);
    if (r.ended?.reason) lines.push(`${r.ended.how} · ${r.ended.reason}`);
  }
  for (const e of entries)
    if (e.type === "move") {
      const to = e.item ? `moved to ${key(e.item)}` : "moved back to the topics of the project";
      lines.push(`  ${to} · ${by(e.by)} · ${e.at}`);
    }
  for (const i of d.items) {
    if (i.id === d.about && !i.project) continue;
    const of = i.project ? ` · of ${title(i.project) ?? "another project"}` : "";
    lines.push(`  ${i.created ? "follow-up" : "linked"} · ${key(i.id)}${of}`);
  }
  for (const s of d.shares) {
    const first = d.messages.find((m) => m.revision >= s.since)?.number;
    const what = first ? `from #${first}` : "from then on";
    const until = s.ended ? ` · until ${s.ended.at}` : "";
    const who = `${title(s.project) ?? "another project"}${s.name ? `, ${s.name} only` : ""}`;
    lines.push(`  shared with ${who}, ${what} · ${by(s.by)} · ${s.at}${until}`);
  }
  return lines.flatMap((text) => text.split(/\r\n?|\n/)).map((text) => `    ${text}`);
}
/**
 * The owner's rules and documents for agents (B156): every version, what agents suggested and what
 * came of it, and each text that counts now as a page of its own. Nothing reads them back in.
 */
function writeRules(dir: string, entries: readonly RuleEntry[], projects: readonly Project[]) {
  writeJson(join(dir, "rules.json"), { version: 1, entries });
  const texts = [...rulesIn(entries).texts.values()].filter(({ away }) => !away);
  if (!texts.length) return;
  const folder = join(dir, "rules");
  mkdirSync(folder);
  for (const record of texts) {
    const { about } = record;
    const at =
      about.kind === "project" ? projects.findIndex(({ id }) => id === about.project) : undefined;
    const key = at === undefined ? undefined : projects[at]?.key;
    // Only made of what is safe in the name of a file, so never of a title.
    const [name, what] =
      about.kind === "shared"
        ? ["shared", "Rules for every project"]
        : about.kind === "project"
          ? [
              `project-${key && /^[A-Z0-9]+$/i.test(key) ? key : (at ?? 0) + 1}`,
              `Rules for ${projects[at ?? -1]?.title ?? "a project"}`,
            ]
          : [`document-${record.number}`, ""];
    writeFileSync(join(folder, `${name}.md`), ruleFile(record, what));
  }
}
export async function exportCatalog(profile: string, destination: string) {
  const file = join(profile, "catalog.sqlite");
  if (!lstatSync(file).isFile()) throw Error("Expected an existing local catalog");
  const store = await openCatalog(file);
  try {
    // Everything the owner has, also the projects they took out of Hub, marked as such (B145).
    const removed = store.showRemoved();
    const removedAt = new Map(removed.map(({ projectId, at }) => [projectId, at]));
    // With every note whole, as the history has them, or what is left of it (B160).
    const { projects, ...all } = list(store);
    const data = {
      ...all,
      projects: projects.map((p) => withNotes(p, whatIsLeft(p, store.notes))),
    };
    const planning = store.planning();
    stage(destination, (dir) => {
      writeJson(join(dir, "definitions.json"), store.preferences());
      writeJson(join(dir, "projects.json"), data);
      // Which of them are out of Hub, and since when.
      writeJson(join(dir, "removed.json"), { version: 1, removed });
      // Current and retired key prefixes, so earlier keys still resolve (ADR 0029).
      const prefixes = store.prefixes();
      writeJson(join(dir, "keys.json"), { version: 1, prefixes });
      // What Tools & runs and named launches left stays in the export (ADR 0067).
      const records = data.projects.flatMap((p) => {
        const left = store.readOperations(p.id);
        return left ? [{ projectId: p.id, ...left }] : [];
      });
      writeJson(join(dir, "operations.json"), { version: 1, records });
      const discussions = data.projects.flatMap((p) =>
        store.discussions(p.id).map((entries) => ({ projectId: p.id, entries })),
      );
      // With what was given to whom, and who follows or mutes what (PH-15).
      writeJson(join(dir, "discussions.json"), { version: 1, discussions, ...store.readers() });
      const acknowledgements = data.projects.flatMap((p) =>
        store.acknowledgements(p.id).map((a) => ({ projectId: p.id, ...a })),
      );
      const alerts = data.projects.flatMap((p) =>
        store.alertAcknowledgements(p.id).map((a) => ({ projectId: p.id, ...a })),
      );
      writeJson(join(dir, "acknowledgements.json"), { version: 1, acknowledgements, alerts });
      const titles = new Map(data.projects.map((p) => [p.id, p.title]));
      const titleOf = (id: string) => titles.get(id);
      writeRules(dir, store.ruleEntries(), data.projects);
      const lines = ["# Project Hub", ""];
      for (const [i, p] of data.projects.entries()) {
        // Indent every user line as literal Markdown, including embedded newlines.
        lines.push(`## Project ${i + 1}`, "");
        if (removedAt.has(p.id)) lines.push(`    removed from Hub · ${removedAt.get(p.id)}`);
        for (const [label, value] of Object.entries(p)) {
          if (label === "history") continue;
          const text =
            label === "locations"
              ? p.locations.map((r) => `${r.kind} · ${r.path}`).join("\n")
              : Array.isArray(value)
                ? value.join(", ")
                : String(value ?? "");
          lines.push(...`${label} · ${text}`.split(/\r\n?|\n/).map((line) => `    ${line}`));
        }
        const retired = prefixes.filter((k) => k.projectId === p.id && !k.current);
        if (retired.length)
          lines.push(`    retired prefixes · ${retired.map((k) => k.key).join(", ")}`);
        for (const { github, launch, computer, revision } of p.history) {
          if (github !== undefined)
            lines.push(`    v${revision} · GitHub · ${JSON.stringify(github)}`);
          if (launch) lines.push(`    v${revision} · launch · ${JSON.stringify(launch)}`);
          if (computer) lines.push(`    v${revision} · ${computer} · the details are missing`);
        }
        const { items, documents } = workspace(p);
        lines.push(...levelLines(p));
        for (const item of items.values()) lines.push(`    work · ${JSON.stringify(item)}`);
        for (const doc of documents.values()) lines.push(`    knowledge · ${JSON.stringify(doc)}`);
        lines.push(...requirementLines(p));
        lines.push(...requestLines(p));
        const keys = itemKeys(p);
        for (const d of discussions)
          if (d.projectId === p.id)
            lines.push(
              ...discussionLines(d.entries, (id) => keys.get(id) ?? id.slice(0, 8), titleOf),
            );
        for (const s of projectSessions(p).values())
          lines.push(`    work session · ${JSON.stringify(s)}`);
        for (const { revision, work } of p.history)
          if (work && "item" in work && (work.note || work.attachment))
            lines.push(
              `    v${revision} · ${JSON.stringify(work.item.title)} · ${JSON.stringify(work.note ?? work.attachment)}`,
            );
          else if (work?.type === "session" && work.note)
            lines.push(
              `    v${revision} · work session ${work.act} · ${JSON.stringify(work.note)}`,
            );
        lines.push("");
      }
      writeJson(join(dir, "planning.json"), { version: 1, entries: planning });
      for (const entry of planning) {
        lines.push(
          `## Planning record ${entry.expected + 1}`,
          "",
          `    ${JSON.stringify(entry)}`,
          "",
        );
      }
      for (const r of records) lines.push("## Operations", "", `    ${JSON.stringify(r)}`, "");
      writeParts(join(dir, "projects.md"), joined(lines));
    });
  } finally {
    store.close();
  }
}
