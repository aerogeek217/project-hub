import type { Project } from "../../packages/contracts";
import { dispatch } from "../../packages/core/clients";
import { discussionDesk } from "../../packages/core/discussionDesk";
import { requirements } from "../../packages/core/requirements";
import { workspace } from "../../packages/core/work";
import { openCatalog } from "../../packages/sqlite";

/*
 * Two made-up projects with a text of every kind in them, private and shared (B162). Each text has a
 * word of its own, so whatever a reply gives away is known by that word.
 */

export const uuid = () => crypto.randomUUID();
// biome-ignore lint/suspicious/noExplicitAny: replies are read as an agent reads them
export type Reply = Record<string, any>;

export async function searchedHub() {
  const store = await openCatalog(":memory:");
  /** Each text's own word, by what the text is. */
  const words = new Map<string, string>();
  /** A text with a word of its own in it. The words are of one length, so none begins another. */
  const say = (what: string, before = "") => {
    if (words.has(what)) throw Error(`Twice: ${what}`);
    const own = `w${String(words.size + 1000)}q`;
    words.set(what, own);
    return `${before}The ${own} text`;
  };
  const get = (id: string) => store.get(id) as Project;
  const add = (title: string, key: string, more: object = {}) =>
    store.save({
      ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
      fields: { title, key, ...more },
    }).id;
  const synth = add(say("Synth's title"), "SY", {
    ...{ brief: say("Synth's brief"), nextAction: say("Synth's next action") },
  });
  const radio = add("Radio", "RA", { brief: say("Radio's brief") });
  /** The owner, or an agent with full access. */
  const work = (projectId: string, action: object, who = "") => {
    const requestId = uuid();
    store.work(
      { projectId, requestId, expectedRevision: get(projectId).revision, action } as never,
      who ? `g-${who}/s1` : "owner",
      who || undefined,
      undefined,
      undefined,
      !!who,
    );
    return requestId;
  };
  /** An agent with a grant for one project that may write. */
  const ask = (projectId: string, who: string, operation: string, payload: object) => {
    const plain = ["discuss", "inspect"].includes(operation);
    const requestId = uuid();
    const reply = dispatch(
      store,
      { client: `g-${who}/s1`, projectId, write: true, name: who },
      {
        ...{ schemaVersion: 1, requestId, operation },
        payload: {
          ...(plain ? {} : { expectedRevision: get(projectId).revision }),
          ...payload,
        },
      },
    ) as Reply;
    if (!reply.ok) throw Error(`${operation}: ${JSON.stringify(reply)}`);
    return { ...reply, requestId } as Reply & { requestId: string };
  };
  const issue = (projectId: string, name: string, more: object = {}) =>
    work(projectId, {
      type: "create",
      fields: {
        ...{ kind: "Issue", title: say(`${name}'s title`) },
        description: say(`${name}'s description`, "Scope\n- First\n"),
        ...more,
      },
    });
  const edit = (projectId: string, id: string, fields: object) => {
    const { revision: _r, id: _i, ...item } = workspace(get(projectId)).items.get(id) as Reply;
    const known = ["kind", "title", "description", "stage", "parent", "lane", "dependencies"];
    const had = Object.fromEntries(known.flatMap((k) => (k in item ? [[k, item[k]]] : [])));
    work(projectId, { type: "edit", id, fields: { ...had, ...fields } });
  };
  const desk = discussionDesk(store);
  const talk = (projectId: string, action: object, discussion: string | null = null) => {
    const requestId = uuid();
    const done = desk({
      type: "write",
      command: { projectId, requestId, discussion, action },
    } as never) as Reply;
    if (!done.ok) throw Error(JSON.stringify([action, done]));
    return requestId;
  };
  const start = (projectId: string, name: string, more: object = {}) =>
    talk(projectId, {
      ...{ type: "start", kind: "question", subject: say(`${name}'s subject`) },
      ...{ body: say(`${name}'s opening`), to: null, audience: "project" },
      ...more,
    });
  const reply = (projectId: string, topic: string, name: string, more: object = {}) =>
    talk(projectId, { type: "reply", to: null, body: say(name), ...more }, topic);
  const last = (projectId: string, topic: string) =>
    store.discussions(projectId, topic)[0]?.at(-1)?.revision;
  const share = (projectId: string, topic: string, from: string, project: string, name?: string) =>
    talk(
      projectId,
      {
        ...{ type: "share", guest: { project, name: name ?? null }, from },
        seen: last(projectId, topic),
      },
      topic,
    );
  const byBuilder = { kind: "Agent", name: "Builder" };

  for (const [p, of] of [
    [synth, ""],
    [radio, "Radio's "],
  ] as const) {
    // Work as it goes: claimed, reported on, handed in, sent back, checked and closed.
    const done = issue(p, `${of}Finished`);
    ask(p, "Builder", "claim", { id: done, note: say(`${of}kickoff`) });
    ask(p, "Builder", "progress", { id: done, note: say(`${of}progress`) });
    ask(p, "Builder", "progress", {
      id: done,
      note: say(`${of}end of a long note`, "Before that. ".repeat(140)),
    });
    const step = ask(p, "Builder", "task", {
      ...{ parent: done, title: say(`${of}step's title`), note: say(`${of}step's note`) },
    }).id;
    ask(p, "Builder", "claim", { id: step });
    ask(p, "Builder", "discuss", {
      action: { type: "start", item: step, body: say(`${of}talk on a step`) },
    });
    const hand = (time: string) =>
      ask(p, "Builder", "review", {
        ...{ id: done, note: say(`${of}${time} hand-in`) },
        ...{ evidence: say(`${of}${time} evidence`), remaining: "Nothing" },
        verification: say(`${of}${time} checks`),
        test: say(`${of}${time} how to test`),
        expected: say(`${of}${time} what to expect`),
        build: say(`${of}${time} where to get it`),
      });
    const open = () =>
      (ask(p, "Builder", "inspect", { id: done }).requests as Reply[]).find(
        (r) => r.status === "open" && r.kind === "verify",
      )?.id;
    hand("first");
    work(p, { type: "return", id: done, note: say(`${of}sent back`), request: open() });
    ask(p, "Builder", "claim", { id: done });
    hand("second");
    work(p, { type: "close", id: done, note: say(`${of}passed`), request: open() });
    work(p, { type: "comment", id: done, note: say(`${of}comment on finished work`) });

    // What triage can hold.
    const report = (name: string) =>
      ask(p, "Builder", "issue", {
        ...{ title: say(`${of}${name}'s title`), scope: say(`${of}${name}'s scope`) },
        ...{ acceptance: say(`${of}${name}'s acceptance`), dependencies: [] },
      }).id as string;
    const settle = (id: string, outcome: string, more: object = {}) =>
      work(p, { type: "triage", id, outcome, note: say(`${of}why ${outcome}`), ...more });
    report("waiting report");
    settle(report("parked report"), "park");
    settle(report("dropped report"), "drop");
    const target = issue(p, `${of}Target`);
    const merged = report("merged report");
    ask(p, "Builder", "discuss", {
      action: { type: "start", item: merged, body: say(`${of}talk on merged work`) },
    });
    settle(merged, "merge", { into: target });

    // Holds, an edit, an assignment, and the kinds that aren't issues.
    const held = issue(p, `${of}Held`);
    work(p, { type: "hold", id: held, reason: say(`${of}hold that stands`) });
    const freed = issue(p, `${of}Freed`);
    work(p, { type: "hold", id: freed, reason: say(`${of}hold that ended`) });
    work(p, { type: "unhold", id: freed, note: say(`${of}why it was freed`) });
    const changed = issue(p, `${of}Changed before`);
    edit(p, changed, {
      ...{ title: say(`${of}Changed's title now`), description: say(`${of}Changed's text now`) },
    });
    for (const kind of ["Epic", "Milestone"]) issue(p, `${of}${kind}`, { kind });

    // Questions to the owner, and one agent's to another.
    const asked = issue(p, `${of}Asked about`);
    const question = (name: string, more: object = {}) =>
      ask(p, "Builder", "decide", {
        ...{ id: asked, question: say(`${of}${name}'s question`), why: say(`${of}${name}'s why`) },
        options: [
          { title: say(`${of}${name}'s option`), for: say(`${of}${name}'s for`) },
          { title: say(`${of}${name}'s other`), against: say(`${of}${name}'s against`) },
        ],
        default: say(`${of}${name}'s default`),
        ...more,
      }).requestId;
    question("open");
    const answered = question("answered");
    const decision = uuid();
    work(p, {
      ...{ type: "answer", id: asked, request: answered, outcome: "answered", choice: 0 },
      ...{ note: say(`${of}the owner's answer`), decision: { id: decision } },
    });
    work(p, {
      ...{ type: "answer", id: asked, request: question("dismissed"), outcome: "dismissed" },
      note: say(`${of}why it was dismissed`),
    });
    const rewritten = question("rewritten");
    const own = uuid();
    work(p, {
      ...{ type: "answer", id: asked, request: rewritten, outcome: "answered", choice: 1 },
      decision: { id: own },
    });
    const doc = workspace(get(p)).documents.get(own) as Reply;
    work(p, {
      ...{ type: "document", id: own },
      fields: {
        ...{ kind: "Decision", title: say(`${of}rewritten decision's title`), source: doc.source },
        body: say(`${of}rewritten decision's body`),
      },
    });
    for (const kind of ["Decision", "Research", "Design", "Requirement"])
      work(p, {
        type: "document",
        fields: {
          ...{ kind, title: say(`${of}owner's ${kind} document title`) },
          ...{ body: say(`${of}owner's ${kind} document`), source: get(p).revision },
        },
      });

    // Requirements: as the owner has them, changed, proposed, dropped and checked.
    const need = (name: string, more: object = {}) =>
      work(p, {
        type: "requirement",
        fields: {
          ...{ title: say(`${of}${name}'s title`), statement: say(`${of}${name}'s statement`) },
          criteria: [{ text: say(`${of}${name}'s criterion`) }],
          ...more,
        },
      });
    const wanted = need("requirement");
    ask(p, "Builder", "propose", {
      ...{ of: wanted, why: say(`${of}why it should change`) },
      statement: say(`${of}proposed statement`),
      criteria: [{ n: 1 }, { text: say(`${of}proposed criterion`) }],
    });
    ask(p, "Builder", "propose", {
      ...{ title: say(`${of}proposed requirement's title`), why: say(`${of}why it is needed`) },
      statement: say(`${of}proposed requirement's statement`),
    });
    work(p, {
      ...{ type: "requirement", id: need("dropped requirement"), state: "dropped" },
      note: `${say(`${of}why it was dropped`)} ${"and more ".repeat(200)}${say(`${of}end of why it was dropped`)}`,
    });
    const checked = need("checked requirement");
    work(p, { type: "cite", id: done, add: [checked] });
    const { wording } = requirements(get(p)).get(checked) as Reply;
    work(p, {
      ...{ type: "verify", requests: [], note: say(`${of}what the check found`) },
      requirements: [{ id: checked, wording, met: false, unmet: [1] }],
    });
    work(p, {
      type: "session",
      action: {
        ...{ type: "start", objectives: [say(`${of}work session's goal`)], coordinator: null },
        ...{ timeZone: "UTC", length: { type: "minutes", minutes: 60 } },
      },
    });
    const session = [...get(p).history].reverse().find((e) => e.work?.type === "session")
      ?.work as Reply;
    const assigned = issue(p, `${of}Assigned`);
    work(p, {
      ...{ type: "assign", id: assigned, to: byBuilder, was: null },
      terms: {
        ...{ session: session.session?.id ?? session.id, minutes: 30 },
        ...{ objective: say(`${of}objective`), verification: say(`${of}how to verify`) },
      },
    });
    const kept = issue(p, `${of}Attached to`);
    const attachment = { name: "notes.txt", content: say(`${of}attached file`) };
    work(p, { type: "attach", id: kept, attachment });

    // Topics: about the project, on an issue, and moved from the one to the other and back.
    const about = start(p, `${of}project topic`);
    reply(p, about, `${of}project reply`);
    const outcome = talk(
      p,
      {
        ...{ type: "resolve", text: say(`${of}outcome`), rationale: say(`${of}rationale`) },
        seen: last(p, about),
      },
      about,
    );
    const reason = say(`${of}why reopened`);
    talk(p, { type: "reopen", resolution: outcome, reason }, about);
    ask(p, "Builder", "discuss", {
      action: { type: "start", item: target, body: say(`${of}remark on an issue`) },
    });
    const there = start(p, `${of}topic moved to an issue`);
    talk(p, { type: "move", item: target }, there);
    const back = talk(p, {
      ...{ type: "start", kind: "question", item: target },
      body: say(`${of}topic moved off an issue`),
    });
    talk(p, { type: "move", item: null }, back);
  }

  // What each gives the other. The first message of one, and what goes to one name, stay hidden.
  const all = start(radio, "Radio's topic for all of Synth");
  share(radio, all, all, synth);
  reply(radio, all, "Radio's later reply for Synth", {
    audience: "shared",
    seen: last(radio, all),
  });
  const part = start(radio, "Radio's topic shared from its reply");
  const from = reply(radio, part, "Radio's reply shared with Synth");
  share(radio, part, from, synth);
  const named = start(radio, "Radio's topic for one agent of Synth");
  share(radio, named, named, synth, "Other");
  const over = start(radio, "Radio's topic that was shared");
  const shared = share(radio, over, over, synth);
  talk(radio, { type: "unshare", share: shared }, over);
  const given = start(synth, "Synth's topic for all of Radio");
  share(synth, given, given, radio);
  return { store, get, synth, radio, words, work, ask, talk, issue, say };
}
export type SearchedHub = Awaited<ReturnType<typeof searchedHub>>;

/** All that a grant is told by Hub's other tools about a project, as one text. */
export function everythingRead(
  { store }: Pick<SearchedHub, "store">,
  grant: { projectId: string; write: boolean; name: string; full?: boolean },
) {
  const out: string[] = [];
  const ask = (operation: string, payload: object = {}) => {
    const reply = dispatch(
      store,
      { client: `g-${grant.name}/s9`, ...grant },
      { schemaVersion: 1, requestId: uuid(), operation, payload },
    ) as Reply;
    if (reply.ok) out.push(JSON.stringify(reply));
    return reply;
  };
  /** Every page of a reading that goes on where `next` says. */
  const pages = (operation: string, payload: object, rows: string) => {
    const found: Reply[] = [];
    for (let offset: number | null = 0; offset !== null; ) {
      const reply = ask(operation, { ...payload, offset });
      if (!reply.ok) return found;
      found.push(...(reply[rows] as Reply[]));
      offset = reply.next ?? null;
    }
    return found;
  };
  for (const stage of ["To do", "Doing", "Review", "Done", "Triage"])
    for (const { id } of pages("list", { stage }, "items")) {
      let before: number | undefined;
      do {
        const reply = ask("inspect", { id, ...(before ? { before } : {}) });
        for (const { revision } of (reply.activity ?? []) as Reply[])
          ask("inspect", { id, revision });
        before = reply.earlier ?? undefined;
      } while (before);
    }
  for (const { id } of pages("requests", {}, "requests")) ask("requests", { id });
  for (const { key } of pages("requirements", {}, "requirements")) ask("requirements", { id: key });
  for (const { id } of pages("discussions", {}, "discussions")) {
    ask("discussions", { id });
    for (let from: number | null = 1; from; )
      from = ask("discussions", { id, from }).discussion?.next ?? null;
  }
  for (let after = 0, more = true; more; ) {
    const reply = ask("feed", { after, progress: true });
    more = !!reply.more;
    after = reply.cursor;
  }
  for (const operation of ["queue", "next", "closing"]) ask(operation);
  // `project` gives this to full access alone.
  if (grant.full) out.push(JSON.stringify(store.get(grant.projectId)));
  return out.join("\n");
}
