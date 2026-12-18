import { lstatSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { list } from "../core";
import { launches } from "../core/launches";
import { workspace } from "../core/work";
import { openCatalog } from "./index";
import { stage } from "./recovery";

export async function exportCatalog(profile: string, destination: string) {
  const file = join(profile, "catalog.sqlite");
  if (!lstatSync(file).isFile()) throw Error("Expected an existing local catalog");
  const store = await openCatalog(file);
  try {
    const data = list(store);
    const planning = store.planning();
    stage(destination, (dir) => {
      writeFileSync(join(dir, "definitions.json"), JSON.stringify(store.preferences(), null, 2));
      writeFileSync(join(dir, "projects.json"), JSON.stringify(data, null, 2));
      // Current and retired key prefixes, so earlier keys still resolve (ADR 0029).
      const prefixes = store.prefixes();
      writeFileSync(join(dir, "keys.json"), JSON.stringify({ version: 1, prefixes }, null, 2));
      const records = data.projects
        .map((p) => ({ projectId: p.id, ...store.readOperations(p.id) }))
        .filter((r) => r.revision > 0);
      writeFileSync(join(dir, "operations.json"), JSON.stringify({ version: 1, records }, null, 2));
      const lines = ["# Project Hub", ""];
      for (const [i, p] of data.projects.entries()) {
        // Indent every user line as literal Markdown, including embedded newlines.
        lines.push(`## Project ${i + 1}`, "");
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
        for (const { github, revision } of p.history)
          if (github !== undefined)
            lines.push(`    v${revision} · GitHub · ${JSON.stringify(github)}`);
        for (const launch of launches(p).values()) {
          lines.push(`    launch · ${JSON.stringify(launch)}`);
        }
        const { items, documents } = workspace(p);
        for (const item of items.values()) lines.push(`    work · ${JSON.stringify(item)}`);
        for (const doc of documents.values()) lines.push(`    knowledge · ${JSON.stringify(doc)}`);
        for (const { revision, work } of p.history)
          if (work && "item" in work && (work.note || work.attachment))
            lines.push(
              `    v${revision} · ${JSON.stringify(work.item.title)} · ${JSON.stringify(work.note ?? work.attachment)}`,
            );
        lines.push("");
      }
      writeFileSync(
        join(dir, "planning.json"),
        JSON.stringify({ version: 1, entries: planning }, null, 2),
      );
      for (const entry of planning) {
        lines.push(
          `## Planning record ${entry.expected + 1}`,
          "",
          `    ${JSON.stringify(entry)}`,
          "",
        );
      }
      for (const r of records) lines.push("## Operations", "", `    ${JSON.stringify(r)}`, "");
      writeFileSync(join(dir, "projects.md"), lines.join("\n"));
    });
  } finally {
    store.close();
  }
}
