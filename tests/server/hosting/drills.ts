import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { days, plan } from "../../../apps/server/limits";
import { event } from "../../../packages/contracts";
import { format } from "../../../packages/contracts/format";
import { codeFor, newComputerKey } from "../../../packages/platform/signing";
import { longLog } from "../../fixtures/long-log";
import { type Agent, good } from "../fixtures/cloud";
import type { Counted } from "../fixtures/counted";
import { original, packed } from "../fixtures/original";
import { again, allOf, type Ground, intact, none, pause, type Wrote, writes } from "./ground";
import type { Host } from "./host";

/*
 * The drills of B107 (PH-24, S09), with made-up data. Each does to a server what will happen to the
 * real one some day, and throws when something is lost. What each gives is what a person reads.
 */
type Said = Record<string, string | number>;
const startsWith = (who: string, text: string) => `${who} ${text} ${crypto.randomUUID()}`;

/** A made-up project with that many issues, on the server, as a computer sends it the first time. */
async function made(there: Ground, issues: number) {
  const from = await original();
  try {
    const ids = Array.from({ length: issues }, (_, i) =>
      from.issue(`Door ${i + 1}`, { stage: "To do" }),
    );
    await there.copies(from);
    return { id: from.id, ids, texts: from.texts() };
  } finally {
    from.close();
  }
}

/**
 * An agent's write is done, and its answer never arrives, because another version goes in place first.
 * The same call has to give the same revision then, and nothing may be written a second time.
 */
async function unheard(there: Ground, project: string, issue: string): Promise<Wrote[]> {
  const session = crypto.randomUUID();
  const agent = (await there.agent({ name: "Unheard", projects: [project] })).in(session);
  const first = { id: issue, note: startsWith("Unheard", "claim") };
  const claimed = await writes(there, agent, "claim", first, none());
  const expectedRevision = claimed.revision;
  const note = startsWith("Unheard", "progress");
  const sent = { id: issue, note, expectedRevision, requestId: crypto.randomUUID() };
  const given = { ...sent, session };
  const stop = new AbortController();
  const call = fetch(`${there.address}/mcp`, {
    ...{ method: "POST", signal: stop.signal },
    headers: { authorization: `Bearer ${agent.key}`, "user-agent": "Project-Hub" },
    body: JSON.stringify({
      ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
      params: { name: "progress", arguments: given },
    }),
  }).catch(() => undefined);
  let now = expectedRevision;
  for (let i = 0; now === expectedRevision && i < 200; i++)
    now = (await there.at(project)).revision;
  stop.abort();
  await call;
  await there.site.deploys();
  const later = good(await again(() => agent("progress", sent)));
  const { revision } = await there.at(project);
  if (later.revision !== now || revision !== now)
    throw Error(`It was written at ${now}, and sending it again gave ${later.revision}`);
  return [claimed, { revision: now, note }];
}

/**
 * Another version is put in place again and again while several agents claim, report and let go. One
 * agent has its work all the time. `every` is how long an agent rests between two writes.
 */
export async function claim(there: Ground, { deploys = 6, workers = 4, every = 60 } = {}) {
  const { id, ids, texts } = await made(there, workers + 2);
  const projects = [id];
  const counts = none();
  const wrote: Wrote[] = [];
  const write = async (
    agent: Agent,
    ...rest: ["claim" | "progress" | "release", string, string]
  ) => {
    const [name, issue, who] = rest;
    const note = startsWith(who, name);
    wrote.push(await writes(there, agent, name, { id: issue, note }, counts));
  };
  const [kept = "", last = "", ...others] = ids;
  const holder = await there.agent({ name: "Holder", projects });
  await write(holder, "claim", kept, "Holder");
  let goes = true;
  const all = others.map(async (issue, i) => {
    const who = `Worker-${i + 1}`;
    const agent = await there.agent({ name: who, projects });
    while (goes)
      for (const name of ["claim", "progress", "progress", "release"] as const) {
        await write(agent, name, issue, who);
        await pause(every);
      }
  });
  const work = Promise.all(all);
  // When one of them fails, that is what this fails with, and not an unhandled one.
  work.catch(() => {});
  try {
    for (let n = 0; n < deploys; n++) {
      await pause(300 + Math.random() * 400);
      await there.site.deploys();
      // Who had the work before still has it, and nobody else gets it.
      await write(holder, "progress", kept, "Holder");
      const { revision } = await there.at(id);
      const taken = await again(() =>
        holder.in("another session")("claim", {
          ...{ id: kept, expectedRevision: revision, requestId: crypto.randomUUID() },
        }),
      );
      if (taken.ok) throw Error("Another session got work that was taken");
    }
    await pause(300);
  } finally {
    goes = false;
  }
  await work;
  // Only this one writes now, so whoever is ahead can't be mistaken for it.
  wrote.push(...(await unheard(there, id, last)));
  const { at } = await intact(there, id, texts, wrote);
  return {
    Project: id,
    "Deploys in the middle": deploys + 1,
    "Accepted writes": wrote.length,
    "Calls without a clear answer, sent again": counts.unclear,
    "Written, but the answer was lost, and counted once": 1,
    "Calls turned away by the limit of a minute": counts.early,
    "Writes that somebody else was ahead of": counts.conflicts,
    "Entries before and after": `${texts.length} and ${at.revision}`,
    Lost: 0,
    Doubled: 0,
    Hash: at.chain,
  } satisfies Said;
}

/** What a computer has of a project, as a file on its disk. */
type Copy = Awaited<ReturnType<typeof intact>> & { id: string; picture: string };
/**
 * The server is lost, and an empty one gets everything from the copy on a computer. It has to have
 * the same counts and hashes, and a second computer has to read the same from it.
 */
export async function rebuild(there: Ground) {
  const { id, ids, texts } = await made(there, 3);
  const [first = "", second = ""] = ids;
  const agent = await there.agent({ name: "Before", projects: [id] });
  const counts = none();
  const wrote: Wrote[] = [];
  for (const [name, issue] of [
    ...(["claim", "progress", "release"] as const).map((one) => [one, first] as const),
    ["claim", second] as const,
  ])
    wrote.push(
      await writes(there, agent, name, { id: issue, note: startsWith("Before", name) }, counts),
    );
  for (const subject of ["Hinges — and locks", "Which oil? 🛢️"])
    good(
      await agent.writes("discuss", {
        action: {
          ...{ type: "start", kind: "update", subject, body: "It is written there." },
          ...{ to: null, audience: "project" },
        },
      }),
    );
  const image = new Uint8Array(Buffer.from("a made-up picture ".repeat(2_000)));
  const digest = createHash("sha256").update(image).digest("hex");
  const picture = `/v1/projects/${id}/pictures?digest=${digest}`;
  good(await there.signed("PUT", picture, image));

  const dir = mkdtempSync(join(tmpdir(), "hub-copy-"));
  const file = join(dir, "copy.json");
  try {
    const before = await intact(there, id, texts, wrote);
    writeFileSync(
      file,
      JSON.stringify({ ...before, id, picture: Buffer.from(image).toString("base64") }),
    );
    await there.site.loses();
    const gone = await again(() => there.signed("GET", `/v1/projects/${id}`));
    if (gone.ok || gone.reason !== "unauthorized")
      throw Error(`This isn't an empty server: ${JSON.stringify(gone)}`);
    // From here on only the file counts, and the code in the settings.
    const copy: Copy = JSON.parse(readFileSync(file, "utf8"));
    await there.enters();
    await there.shares();
    const path = `/v1/projects/${id}`;
    const { entries, messages } = copy;
    const half = Math.ceil(entries.length / 2);
    for (const from of [0, half]) {
      const part = new Uint8Array(packed(entries.slice(from, from + half)));
      good(await there.signed("PUT", `${path}/copy?from=${from + 1}&format=${format}`, part));
    }
    const said = `${path}/copy?from=1&format=${format}&what=messages`;
    good(await there.signed("PUT", said, new Uint8Array(packed(messages))));
    good(await there.signed("POST", `${path}/copied`, there.me.ends(id, entries, messages)));
    good(await there.signed("PUT", picture, new Uint8Array(Buffer.from(copy.picture, "base64"))));

    // A second computer, let in by the first, reads all of it and compares.
    const laptop = newComputerKey();
    await there.joins(laptop, "Second computer");
    const { computer } = good(
      await there.signed("GET", `/v1/computers/waiting?code=${codeFor(laptop.key)}`),
    );
    good(await there.signed("POST", "/v1/computers/approve", computer));
    const after = await intact({ reads: there.reads, desk: laptop }, id, texts, wrote);
    const same = {
      "The number of entries": after.at.revision === copy.at.revision,
      "The hash of the entries": after.at.chain === copy.at.chain,
      "The number of messages": after.at.said === copy.at.said,
      "The hash of the messages": after.at.saidChain === copy.at.saidChain,
      "The text of an entry": allOf(after.entries) === allOf(entries),
      "The text of a message": allOf(after.messages) === allOf(messages),
    };
    const other = Object.entries(same).filter(([, is]) => !is);
    if (other.length) throw Error(`Not the same: ${other.map(([what]) => what).join(", ")}`);
    const { misses } = good(await there.signed("POST", `${path}/pictures`, { digests: [digest] }));
    if (misses.length) throw Error("The picture is missing");

    // The old key is gone with the server. A new one goes on where the project was.
    const old = await agent("list").then(
      () => "still works",
      () => "refused",
    );
    if (old !== "refused") throw Error("A key from before the loss still works");
    const next = await there.agent({ name: "After", projects: [id] });
    const note = startsWith("After", "claim");
    const more = await writes(there, next, "claim", { id: first, note }, counts);
    const { revision } = await there.at(id);
    const held = await next("claim", {
      ...{ id: second, expectedRevision: revision, requestId: crypto.randomUUID() },
    });
    await intact(there, id, entries, [more]);
    return {
      "Entries before and after": `${copy.at.revision} and ${after.at.revision}`,
      "Their hash before": copy.at.chain,
      "Their hash after": after.at.chain,
      "Messages before and after": `${copy.at.said} and ${after.at.said}`,
      "Their hash before the loss": copy.at.saidChain,
      "Their hash after the loss": after.at.saidChain,
      Pictures: 1,
      "Keys from before": "refused, each agent needs a new one",
      "Work that an old key had": held.ok
        ? "free at once"
        : `not free yet: ${held.why ?? held.reason}`,
    } satisfies Said;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Used = { day: string; all: typeof days.all; keys: Record<string, { spent: typeof days.all }> };
/**
 * The day runs out. First the share of one key and of all keys, which the server counts itself, and
 * then the rows of Cloudflare's plan, after each number of rows that a write can take. For this the
 * server has rows-out.mjs in front, so it only runs here.
 */
export async function limit(there: Ground, host: Host) {
  const { id, ids, texts } = await made(there, 2);
  const [issue = ""] = ids;
  const counts = none();
  const wrote: Wrote[] = [];
  const one = await there.agent({ name: "One", projects: [id] });
  const other = await there.agent({ name: "Other", projects: [id] });
  const write = async (name: "claim" | "progress") =>
    wrote.push(
      await writes(there, one, name, { id: issue, note: startsWith("One", name) }, counts),
    );
  await write("claim");
  const spends = (change: (is: Used) => void) =>
    host.edits("HubAccess", (db) => {
      const row = db.prepare("SELECT what FROM used WHERE one=1").get();
      const is: Used = JSON.parse(String(row?.what));
      change(is);
      db.prepare("UPDATE used SET what=? WHERE one=1").run(JSON.stringify(is));
    });
  const looks = async (agent: Agent) =>
    agent("list").then((said) => (said.ok ? "" : String(said.why)));
  const owner = async () => good(await again(() => there.signed("GET", `/v1/projects/${id}`))).ok;

  await spends((is) => {
    const mine = is.keys[one.id];
    if (mine) mine.spent = { ...days.key };
  });
  const oneOver = await looks(one);
  if (!oneOver) throw Error("A key goes on after its share of the day");
  if (await looks(other)) throw Error("One key stopped another");
  await spends((is) => {
    is.all = { ...days.all };
  });
  const allOver = await looks(other);
  if (!allOver) throw Error("Keys go on after their share of the day");
  if (!(await owner())) throw Error("Keys stopped the owner's computer");
  await spends((is) => {
    is.day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  });
  if ((await looks(one)) || (await looks(other))) throw Error("A new day didn't begin");

  const rows = (left?: number, closed = false) =>
    fetch(`${there.address}/rows`, { method: "POST", body: JSON.stringify({ left, closed }) });
  let [halfway, counted, most] = [0, 0, 0];
  const heard = { agent: "", computer: "" };
  for (let left = 0; ; left++) {
    const { revision: expectedRevision } = await there.at(id);
    const note = startsWith("One", "progress");
    const sent = { id: issue, note, expectedRevision, requestId: crypto.randomUUID() };
    await rows(left);
    const said = await one("progress", sent).catch(({ message }) => JSON.parse(message));
    if (!left) {
      heard.agent = `${said.status ?? 200} ${said.reason}: ${said.why}`;
      const { status, reason, why } = await there.signed("GET", `/v1/projects/${id}`);
      heard.computer = `${status} ${reason}: ${why}`;
    }
    await rows();
    const { revision } = await there.at(id);
    // Midnight. The very same call counts now, and once, whether it had counted before or not.
    const later = good(await one("progress", sent));
    wrote.push({ revision: later.revision, note });
    if (said.ok) {
      if (said.revision !== later.revision) throw Error("The same call counted twice");
      most = left;
      break;
    }
    halfway++;
    if (later.revision === revision) counted++;
    if (left > 60) throw Error("A write never went through");
    // A key has 120 calls in a minute, and this takes about three for each number of rows.
    if (left % 25 === 24)
      await spends((is) => {
        is.keys = {};
      });
  }
  // Nothing starts any more once the day is over, says Cloudflare.
  await host.stop();
  await host.start();
  await rows(0, true);
  const closed = await there.signed("GET", `/v1/projects/${id}`);
  if (closed.ok) throw Error("An object started that can't");
  await host.stop();
  await host.start();
  await write("progress");
  const { at } = await intact(there, id, texts, wrote);
  return {
    "One key after its share": oneOver,
    "Every key after the share of all": allOver,
    "The owner's computer meanwhile": "goes on",
    "The next day": "all go on",
    "Writes that the plan's limit cut off": `${halfway}, each after another number of rows`,
    "Of these, written before it was cut off, and counted once": counted,
    "Rows that a report needs": most,
    "What an agent heard": heard.agent,
    "What a computer heard": heard.computer,
    "What it heard when nothing could start": `${closed.status} ${closed.reason}: ${closed.why}`,
    "Accepted writes": wrote.length,
    "Entries before and after": `${texts.length} and ${at.revision}`,
    Lost: 0,
    Doubled: 0,
    Hash: at.chain,
  } satisfies Said;
}

/**
 * A project goes back to an earlier point while everything else on the server stays as it is. Here a
 * copy of its file stands in for Cloudflare's own way back, which there is only on Cloudflare.
 */
export async function back(there: Ground, host: Host) {
  const { id, ids, texts } = await made(there, 1);
  const [issue = ""] = ids;
  const counts = none();
  const agent = await there.agent({ name: "One", projects: [id] });
  const write = async (name: "claim" | "progress") =>
    writes(there, agent, name, { id: issue, note: startsWith("One", name) }, counts);
  const kept = [await write("claim"), await write("progress")];
  const then = await intact(there, id, texts, kept);
  const goesBack = await host.marks("HubProject");
  const lost = [await write("progress"), await write("progress"), await write("progress")];
  const now = await intact(there, id, texts, [...kept, ...lost]);
  await goesBack();
  const after = await intact(there, id, texts, kept);
  if (after.at.chain !== then.at.chain || allOf(after.entries) !== allOf(then.entries))
    throw Error("It isn't as it was then");
  const { revision, said } = now.at;
  const query = `after=${revision}&said=${said}&format=${format}`;
  const ahead = await there.signed("GET", `/v1/projects/${id}/newer?${query}`);
  const listed = async () =>
    good(await there.signed("POST", "/v1/news", {})).projects.find(
      (one: { id: string }) => one.id === id,
    ).at.revision;
  const lists = [await listed()];
  const next: Wrote[] = [];
  while (lists.at(-1) !== after.at.revision + next.length && next.length < 10) {
    next.push(await write("progress"));
    lists.push(await listed());
  }
  await intact(there, id, texts, [...kept, ...next]);
  return {
    "Entries then, later and after going back": `${then.at.revision}, ${revision} and ${after.at.revision}`,
    "Their hash then": then.at.chain,
    "Their hash after going back": after.at.chain,
    "A computer that has more hears": `${ahead.status} ${ahead.reason}: ${ahead.why}`,
    "What the list of projects says right after": `${lists[0]} entries`,
    "Writes until the list is right again": next.length,
  } satisfies Said;
}

/**
 * The same work each time on a long made-up project, so that what Cloudflare's pages say afterwards
 * can be put beside what workerd counted here. `counted` asks the server for that, where it can say it.
 */
export async function numbers(
  there: Ground,
  {
    entries = 20_000,
    times = 40,
    counted,
  }: { entries?: number; times?: number; counted?: boolean },
) {
  const { p, items } = longLog({ issues: entries / 25, entries, topics: 0 });
  const texts = p.history.map((entry) => JSON.stringify(event.parse(entry)));
  const path = `/v1/projects/${p.id}`;
  const [said, many]: [Said, number] = [{ Project: p.id }, 2_000];
  const taken = async (): Promise<Counted> => (await fetch(`${there.address}/counted`)).json();
  async function step(name: string, run: () => Promise<number>) {
    if (counted) await taken();
    const from = performance.now();
    const calls = await run();
    const each = Math.round((performance.now() - from) / calls);
    const { requests, read, written } = counted ? await taken() : ({} as Counted);
    const took = `${requests} requests to stores, ${read} rows read, ${written} rows written`;
    said[name] = `${calls} calls, ${each} ms each${counted ? `, ${took}` : ""}`;
  }
  await there.shares();
  await step(`First copy of ${entries.toLocaleString("en-US")} entries`, async () => {
    let calls = 0;
    for (let i = 0; i < texts.length; i += many, calls++) {
      const part = new Uint8Array(packed(texts.slice(i, i + many)));
      good(await there.signed("PUT", `${path}/copy?from=${i + 1}&format=${format}`, part));
    }
    good(await there.signed("POST", `${path}/copied`, there.me.ends(p.id, texts)));
    return calls + 1;
  });
  const agent = await there.agent({ name: "Counter", projects: [p.id] });
  await step("An agent looks", async () => {
    for (let i = 0; i < times; i++) good(await agent("list", { short: true }));
    return times;
  });
  const free = (items as { id: string; stage?: string }[]).find(({ stage }) => stage === "To do");
  await step("An agent writes", async () => {
    good(await agent.writes("claim", { id: free?.id, note: "Hinges" }));
    for (let i = 1; i < times; i++)
      good(await agent.writes("progress", { id: free?.id, note: `Hinge ${i}` }));
    return times;
  });
  await step("A computer asks for news", async () => {
    for (let i = 0; i < times; i++) good(await there.signed("POST", "/v1/news", {}));
    return times;
  });
  const { at } = await there.reads(p.id, there.desk);
  if (at.revision !== entries + times) throw Error(`There are ${at.revision} entries`);
  said.Entries = at.revision;
  return said;
}

/** Requests without a key, and who turns them away: the server, or Cloudflare before it. */
export async function strangers(address: string, times = 20) {
  const tries: [name: string, path: string, more: RequestInit][] = [
    ["Nothing at all", "/", {}],
    ["No key, for agents", "/mcp", { method: "POST", body: "{}" }],
    ["No key, for computers", "/v1/news", { method: "POST", body: "{}" }],
    [
      "A key that nobody has",
      "/mcp",
      { method: "POST", body: "{}", headers: { authorization: `Bearer hub_${"A".repeat(43)}` } },
    ],
  ];
  const said: Said = {};
  for (const [name, path, more] of tries) {
    const by = new Map<string, number>();
    for (let i = 0; i < times; i++) {
      const headers = { ...more.headers, "user-agent": "Project-Hub" };
      const reply = await fetch(address + path, { ...more, headers });
      // The server's own refusals are JSON with a reason. Whatever else comes was said before it.
      const { reason } = await reply.json().catch(() => ({ reason: undefined }));
      const who = `${reply.status} from ${reason ? "the server, so it counts" : "somebody before it"}`;
      by.set(who, (by.get(who) ?? 0) + 1);
    }
    said[name] = [...by].map(([who, n]) => `${n} times ${who}`).join(", ");
  }
  said["Of the plan's requests in a day"] =
    `${4 * times} of ${plan.requests.toLocaleString("en-US")}`;
  return said;
}
