import { expect, test } from "vitest";
import { cloud, good } from "./fixtures/cloud";
import { original } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/*
 * One session with a key and an access on its computer (B105, PH-22): what it filed there came with
 * the project's first copy, and with its key it sorts that as little as it can there.
 */
type Row = { id: string; triage?: { own?: true } };
const calls: [string, object, boolean][] = [
  ["idea", { leave: true }, true],
  ["idea", { outcome: "park" }, true],
  ["idea", { outcome: "merge" }, true],
  ["report", { outcome: "park" }, true],
  ["report", { outcome: "merge" }, true],
  ["idea", { outcome: "drop" }, false],
];

for (const [name, make] of parts)
  test(`a session doesn't sort with a key what it filed with its access, over ${name}`, async () => {
    const from = await original();
    const server = await cloud(make);
    from.work({ type: "level", level: "delegated" });
    const into = from.issue("Roof");
    const here = [`${crypto.randomUUID()}/same`, "Desk", true] as const;
    const filed = calls.map(([origin, call], i) => {
      const fields = { kind: "Issue", title: `Filed ${i}` };
      const { history } = from.work({ type: "create", fields, suggest: true, origin }, ...here);
      const made = history.at(-1)?.work;
      const id = made && "item" in made ? made.item.id : "";
      const merges = "outcome" in call && call.outcome === "merge";
      return { id, note: "Seen", ...call, ...(merges ? { into } : {}) };
    });
    await server.copies(from);
    const lead = await server.agent({ name: "Lead", level: "coordinate", projects: [from.id] });
    const mine = (await lead.in("same")("queue")).items as Row[];
    const theirs = (await lead.in("another")("queue")).items as Row[];
    for (const [i, input] of filed.entries()) {
      const refused = calls[i]?.[2];
      const said = await lead.in("same").writes("triage", input);
      if (refused) {
        expect(said).toMatchObject({ ok: false, reason: "forbidden" });
        // In another session of that key it's somebody else's.
        good(await lead.in("another").writes("triage", input));
      } else good(said);
    }
    // Its queue says so beforehand, and the other session's offers it.
    const all = filed.map(({ id }) => id);
    const own = (rows: Row[]) => rows.filter(({ triage }) => triage?.own).map(({ id }) => id);
    expect(own(mine)).toEqual(all);
    expect(own(theirs)).toEqual([]);
    expect(theirs.map(({ id }) => id)).toEqual(expect.arrayContaining(all));
    expect(server.failures).toEqual([]);
    from.close();
  });
