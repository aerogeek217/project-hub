import {
  type AgentHere,
  type Asking,
  type CloudRule,
  type CloudRules,
  cloudRule,
  type News,
  rulesFrom,
  type SaysAnswer,
} from "../../packages/contracts/desk";
import type { RuleVersion } from "../../packages/contracts/rules";
import {
  type Home,
  home,
  type Listed,
  listed,
  type Mark,
  mark,
  type Saying,
  type Shared,
  saying,
  settled,
} from "../../packages/contracts/sync";
import type { Colleague } from "../../packages/core/elsewhere";
import { aboutKey, type RuleRecord, type RulesView } from "../../packages/core/rules";
import {
  atConnect,
  documentSaid,
  noneSaid,
  type RulesReader,
  rulesNow,
  wholeRules,
} from "../../packages/core/rulesText";
import { markText, sayingText, settingsText, sharedText } from "../../packages/core/synced";
import { follows, isAmong, type SettingsChain, type Settled } from "../../packages/core/trust";
import { chained, hashOf, signedIt } from "../../packages/platform/signing";
import { computerWords } from "./computers";
import { limits } from "./limits";
import type { Storage } from "./storage";

/*
 * What the owner's computers share that belongs to no single project (B106, ADR 0098), in the store
 * for access: which projects there are and how far each is, so that a computer sees all that is new
 * at one look, the owner's lists, their rules for agents, and what each computer says of the others.
 * What one computer signed the others check themselves. The server only keeps it.
 */
export const deskWords = {
  moved: "Another computer changed this first. Look at what it says now.",
  unsigned: "What came isn't signed by the computer that sent it.",
  noDocument: "There is no such document. rules without document lists them with their numbers.",
} as const;
export type Said = Omit<SaysAnswer, "ok">;
type No = { ok: false; reason: string; why: string };
const no = (reason: "moved" | "unsigned" | "removed"): No => ({
  ...{ ok: false, reason },
  why: reason === "removed" ? computerWords.removed : deskWords[reason],
});
/** What an agent hears of the rules with other replies: which versions count, in the projects it has. */
export type RulesHere = { shared: number; projects: Record<string, number>; documents: number };
type Ruled = RulesHere & { from: News["rules"] };
const everyone = () => false;
/** How often the list of projects is compared with their stores, and how many of them at once. */
export const compares = { every: 30 * 60_000, most: 50 };
export type Due = { id: string; n: number };
/** How the owner's settings hang together, each on top of the ones before. */
export const settingsChain: SettingsChain = { chained, digest: (one) => hashOf(settingsText(one)) };
/** The highest number that settings can have on a server that has none, as after it was lost. */
const mostSettings = 1_000_000;

export class Desk {
  readonly #at: Storage;
  readonly #isIn: (computer: string) => boolean;
  /** What every call needs, once somebody asked. Nobody else writes it. */
  #shared: { is: Settled | undefined } | undefined;
  #ruled: { is: Ruled | undefined } | undefined;
  #there: Map<string, AgentHere[]> | undefined;
  constructor(at: Storage, isIn: (computer: string) => boolean) {
    this.#at = at;
    this.#isIn = isIn;
    at.once(() => {
      for (const table of [
        // `what` is nothing for a project that is only on one computer now. Then `copy` says which copy
        // it was that left.
        "project(id TEXT PRIMARY KEY NOT NULL,n INTEGER NOT NULL,what TEXT,home TEXT,copy TEXT)",
        "shared(name TEXT PRIMARY KEY NOT NULL,what TEXT NOT NULL)",
        "rule(about TEXT PRIMARY KEY NOT NULL,place INTEGER NOT NULL,what TEXT NOT NULL)",
        // One row for each computer, so that none can take the room of another.
        "saying(key TEXT PRIMARY KEY NOT NULL,n INTEGER NOT NULL,what TEXT NOT NULL)",
        "mark(key TEXT PRIMARY KEY NOT NULL,what TEXT NOT NULL)",
        "there(computer TEXT PRIMARY KEY NOT NULL,what TEXT NOT NULL)",
      ])
        at.run(`CREATE TABLE IF NOT EXISTS ${table} WITHOUT ROWID`);
    });
  }
  #kept(name: string): unknown {
    const [row] = this.#at.run("SELECT what FROM shared WHERE name=?", name);
    return row ? JSON.parse(String(row.what)) : undefined;
  }
  #keep(name: string, what: unknown) {
    const sql = "INSERT INTO shared VALUES(?,?) ON CONFLICT(name) DO UPDATE SET what=excluded.what";
    this.#at.run(sql, name, JSON.stringify(what));
  }

  /**
   * How far a project is now. Two of these can come in another order than they happened, so only
   * the newer one counts, and the project itself says which that is (`due`). `anew` is for a first
   * copy, which begins its count again.
   */
  lists(one: Listed, anew = false) {
    const what = JSON.stringify(one);
    const [had] = this.#at.run("SELECT n,what,copy FROM project WHERE id=?", one.id);
    if (had && !anew) {
      // It left meanwhile. Another copy than that one came after it.
      if (!had.what && had.copy === one.copy) return;
      if (had.what && one.n <= Number(had.n)) {
        if (what !== had.what) this.#keep("compared", {});
        return;
      }
    }
    this.#at.run("INSERT OR REPLACE INTO project VALUES(?,?,?,NULL,NULL)", one.id, one.n, what);
  }
  /** Writes one row, to see whether the host still lets anything be written today. */
  tries(now: number) {
    this.#keep("tried", now);
  }
  /** Nothing of it is on the server any more. Where it is, the owner's other computers can still see. */
  left(id: string, where: Home) {
    const [row] = this.#at.run("SELECT what FROM project WHERE id=? AND what IS NOT NULL", id);
    if (!row) return;
    const { copy } = listed.parse(JSON.parse(String(row.what)));
    const sql = "UPDATE project SET n=0,what=NULL,home=?,copy=? WHERE id=?";
    this.#at.run(sql, JSON.stringify(where), copy, id);
    this.#unruled(id);
    this.#forgets(where.key);
  }
  /**
   * Every computer reads the list of those that left, so it has an end: the oldest go, first of the
   * computer that took the most. On that one they are all the same.
   */
  #forgets(by: string) {
    const all = this.#at
      .run("SELECT id,home FROM project WHERE what IS NULL")
      .map((row) => ({ id: String(row.id), ...home.parse(JSON.parse(String(row.home))) }))
      .sort((a, b) => b.at - a.at);
    const { each, all: most } = limits.left;
    const over = [...all.filter(({ key }) => key === by).slice(each), ...all.slice(most)];
    for (const { id } of over) this.#at.run("DELETE FROM project WHERE id=?", id);
  }
  /** The owner's rules for a project go with it. The computer that sends them sees that they changed. */
  #unruled(id: string) {
    const rules = this.#rules();
    if (!rules?.projects[id]) return;
    const { [id]: _, ...projects } = rules.projects;
    const { from } = rules;
    const digest = hashOf(`${from?.digest} without ${id}`);
    const is: Ruled = { ...rules, projects, from: from && { ...from, digest } };
    this.#at.run("DELETE FROM rule WHERE about=?", aboutKey({ kind: "project", project: id }));
    this.#keep("rules", is);
    this.#ruled = { is };
  }
  /**
   * The projects to compare with their stores now, with how far each is by this list. Some every half
   * hour, in turn. A store can be put back to an earlier point, or what it said can get lost, and
   * nobody would notice before enough is written there again. One that left is asked too, since it can
   * have come back.
   */
  due(now: number): Due[] {
    const had = (this.#kept("compared") ?? {}) as { at?: number; after?: string };
    if (now - (had.at ?? 0) < compares.every) return [];
    const sql = "SELECT id,n FROM project WHERE id>? ORDER BY id LIMIT ?";
    const due = this.#at
      .run(sql, had.after ?? "", compares.most)
      .map(({ id, n }) => ({ id: String(id), n: Number(n) }));
    const after = due.length < compares.most ? undefined : due.at(-1)?.id;
    this.#keep("compared", { at: now, ...(after === undefined ? {} : { after }) });
    return due;
  }
  /**
   * What the store of a project says of itself, asked after this list said `n`. When the list has
   * changed since, that is newer. A store that has nothing was put back to before the project's time,
   * or emptied by the computer that had it, which this gives then. Says whether the list was wrong.
   */
  compared({ id, n }: Due, is: Listed | undefined): boolean | Home {
    const [row] = this.#at.run("SELECT n,what FROM project WHERE id=?", id);
    if (!row || Number(row.n) !== n || (is && JSON.stringify(is) === row.what)) return false;
    if (is) {
      this.lists(is, true);
      return true;
    }
    if (!row.what) return false;
    const { home } = listed.parse(JSON.parse(String(row.what)));
    if (home) return home;
    this.#at.run("DELETE FROM project WHERE id=?", id);
    return true;
  }
  /** The projects that keys can be for. */
  projects(): string[] {
    return this.#at
      .run("SELECT id FROM project WHERE what IS NOT NULL ORDER BY id")
      .map(({ id }) => String(id));
  }

  /** Whether this one can come as well. Every computer reads the list of all of them at once. */
  hasRoom(id: string): boolean {
    const [row] = this.#at.run("SELECT id FROM project WHERE id=?", id);
    const [all] = this.#at.run("SELECT COUNT(*) AS n FROM project WHERE what IS NOT NULL");
    return !!row || Number(all?.n) < limits.projects;
  }

  /** The owner's lists and defaults, which every rule goes by. */
  settings(): Shared | undefined {
    return this.settled()?.settings.settings;
  }
  /** The same as they were signed, with the digest of each of those before. */
  settled(): Settled | undefined {
    if (!this.#shared) {
      const had = this.#kept("settings");
      this.#shared = { is: had === undefined ? undefined : settled.parse(had) };
    }
    return this.#shared.is;
  }
  /**
   * Takes newer ones, on top of those that are there. Some can lie between, as when the server was
   * taken back to an earlier point. Then any of the computers can bring back what another one signed.
   * A server that has none takes those that the owner has. Nobody can begin with a number so high that
   * none comes after it.
   */
  sets(one: Settled, by: string, address: string): { ok: true } | (No & Partial<Settled>) {
    if (!this.#isIn(by)) return no("removed");
    const { signature, ...said } = one.settings;
    const had = this.settled();
    // The same again, since the answer was lost.
    if (had?.settings.signature === signature) return { ok: true };
    if (!signedIt(said.key, sharedText(address, said), signature)) return no("unsigned");
    if (!follows(one, had, settingsChain) || (!had && said.settings.n > mostSettings))
      return { ...no("moved"), ...had };
    this.#keep("settings", one);
    this.#shared = { is: one };
    return { ok: true };
  }

  #rules(): Ruled | undefined {
    this.#ruled ??= { is: this.#kept("rules") as Ruled | undefined };
    return this.#ruled.is;
  }
  /** Which rules count, for an agent with these projects, or nothing before anybody sent them. */
  ruled(projects: readonly string[]): RulesHere | undefined {
    const all = this.#rules();
    if (!all) return undefined;
    const own = projects.flatMap((id) => (all.projects[id] ? [[id, all.projects[id]]] : []));
    return { shared: all.shared, projects: Object.fromEntries(own), documents: all.documents };
  }
  /** Takes the rules of one computer, in place of all that were there. */
  rules({ digest, texts }: CloudRules, by: string, now: number): { ok: true } | No {
    if (!this.#isIn(by)) return no("removed");
    const of = (kind: string) => texts.filter(({ about }) => about.kind === kind);
    const own = of("project").flatMap(({ about, n }) =>
      about.kind === "project" ? [[about.project, n]] : [],
    );
    const is: Ruled = {
      ...{ shared: of("shared")[0]?.n ?? 0, projects: Object.fromEntries(own) },
      ...{ documents: of("document").length, from: { key: by, at: now, digest } },
    };
    this.#at.once(() => {
      this.#at.run("DELETE FROM rule");
      for (const [i, one] of texts.entries())
        this.#at.run(
          "INSERT OR REPLACE INTO rule VALUES(?,?,?)",
          ...[aboutKey(one.about), i, JSON.stringify(one)],
        );
      this.#keep("rules", is);
    });
    this.#ruled = { is };
    return { ok: true };
  }
  #view(): RulesView {
    const record = ({ about, number, n, at, text }: CloudRule): RuleRecord => {
      const now: RuleVersion = {
        ...{ type: "version", id: "", at, by: "Owner", about, n, text },
      };
      return { about, ...(number ? { number } : {}), versions: [now], now };
    };
    const all = this.#at
      .run("SELECT what FROM rule ORDER BY place")
      .map(({ what }) => record(cloudRule.parse(JSON.parse(String(what)))));
    return {
      texts: new Map(all.map((one) => [aboutKey(one.about), one])),
      ...{ suggestions: new Map(), roles: new Map(), last: new Map() },
    };
  }
  #reader(project: string | undefined): RulesReader {
    if (project === undefined) return {};
    const [row] = this.#at.run("SELECT what FROM project WHERE id=?", project);
    const key = row?.what ? listed.parse(JSON.parse(String(row.what))).prefix : undefined;
    return { project: { id: project, ...(key ? { key } : {}) } };
  }
  /** What the tool `rules` gives. The project is one that the agent has. */
  reads(project: string | undefined, document?: number | string): Record<string, unknown> {
    if (!this.#rules()) return { ok: true, rules: null };
    const view = this.#view();
    if (document !== undefined) {
      const found = documentSaid(view, document);
      return found
        ? { ok: true, document: found }
        : { ok: false, reason: "invalid", why: deskWords.noDocument };
    }
    const reader = this.#reader(project);
    const now = rulesNow(view, reader, everyone);
    const none = { says: noneSaid(reader), versions: { shared: now.shared } };
    return { ok: true, rules: wholeRules(now) ?? none };
  }
  /** What stands before the guide as a program connects. */
  connects(projects: readonly string[]): string | undefined {
    if (!this.#rules()) return undefined;
    const only = projects.length === 1 ? projects[0] : undefined;
    return atConnect(rulesNow(this.#view(), this.#reader(only), everyone));
  }

  /** All that one computer says of the others, in place of what it said before. Every one reads it. */
  says(one: Saying, by: string, address: string): { ok: true } | No {
    if (!this.#isIn(by)) return no("removed");
    const { signature, ...said } = one;
    if (one.by !== by || !signedIt(by, sayingText(address, said), signature)) return no("unsigned");
    const [had] = this.#at.run("SELECT n,what FROM saying WHERE key=?", by);
    // The same again, since the answer was lost.
    if (had && saying.parse(JSON.parse(String(had.what))).signature === signature)
      return { ok: true };
    if (one.n <= Number(had?.n ?? 0)) return no("moved");
    const n = Number(this.#kept("sayings") ?? 0) + 1;
    this.#at.once(() => {
      this.#at.run("INSERT OR REPLACE INTO saying VALUES(?,?,?)", by, one.n, JSON.stringify(one));
      this.#keep("sayings", n);
    });
    return { ok: true };
  }
  /**
   * What the computers say of the others and how far they are, or what one of them does. All of them
   * together can be more than anybody reads at once, since what a computer said stays after it was
   * removed. So the shortest come first, and `rest` names those that no longer fit.
   */
  said(of?: string): Said {
    const sizes = this.#at
      .run(
        `SELECT key,SUM(size) AS size FROM (SELECT key,LENGTH(what) AS size FROM saying
         UNION ALL SELECT key,LENGTH(what) FROM mark) GROUP BY key ORDER BY size,key`,
      )
      .map(({ key, size }) => ({ key: String(key), size: Number(size) }));
    let sum = 0;
    const fits = (one: { key: string; size: number }) => {
      sum += one.size;
      return of === undefined ? sum <= limits.said : one.key === of;
    };
    const now = sizes.filter(fits);
    const read = (table: string) =>
      now.flatMap(({ key }) =>
        this.#at
          .run(`SELECT what FROM ${table} WHERE key=?`, key)
          .map(({ what }) => JSON.parse(String(what))),
      );
    return {
      lists: saying.array().parse(read("saying")),
      marks: mark.array().parse(read("mark")),
      ...(of === undefined && now.length < sizes.length ? { rest: sizes.slice(now.length) } : {}),
    };
  }
  /**
   * Keeps how far a computer says it is. Not where that names settings or a list that aren't here, as
   * after the server was put back: the others would take that for something the server keeps from
   * them, until that computer is on again. It gives them again first. Says whether it was kept.
   */
  #marks(one: Mark, by: string, address: string): boolean {
    const { signature, ...said } = one;
    if (one.key !== by || !signedIt(by, markText(address, said), signature)) return true;
    const all = this.settled();
    if (one.settings && !(all && isAmong(all, one.settings, settingsChain))) return false;
    const [list] = this.#at.run("SELECT n FROM saying WHERE key=?", by);
    if (one.says && Number(list?.n ?? 0) < one.says.n) return false;
    const [row] = this.#at.run("SELECT what FROM mark WHERE key=?", by);
    if (row && mark.parse(JSON.parse(String(row.what))).at >= one.at) return true;
    this.#at.run("INSERT OR REPLACE INTO mark VALUES(?,?)", by, JSON.stringify(one));
    return true;
  }

  /** Who has access on each computer that is joined, as it said last. */
  #here(): Map<string, AgentHere[]> {
    this.#there ??= new Map(
      this.#at
        .run("SELECT computer,what FROM there")
        .map(({ computer, what }) => [String(computer), JSON.parse(String(what))]),
    );
    return this.#there;
  }
  /** The agents on computers that have one of these projects, as an agent with a key knows them. */
  crew(projects: readonly string[]): Colleague[] {
    return [...this.#here()].flatMap(([computer, agents]) =>
      agents.flatMap(({ id, projects: has, ...one }) => {
        const both = has.filter((id) => projects.includes(id));
        return both.length && this.#isIn(computer)
          ? [{ ...one, key: id, projects: both, sessions: one.sessions ?? [] }]
          : [];
      }),
    );
  }
  /** What is new for a computer, and what it says of itself. */
  news(
    { agents, mark }: Asking,
    by: string,
    address: string,
    keys: News["agents"],
    now: number,
  ): News {
    const here = this.#here();
    if (agents && JSON.stringify(here.get(by) ?? []) !== JSON.stringify(agents)) {
      this.#at.run("INSERT OR REPLACE INTO there VALUES(?,?)", by, JSON.stringify(agents));
      here.set(by, agents);
    }
    const isKept = !mark || this.#marks(mark, by, address);
    const all = this.#at.run("SELECT id,what,home,copy FROM project ORDER BY id");
    const others = [...here].filter(([computer]) => computer !== by && this.#isIn(computer));
    const { from } = this.#rules() ?? {};
    return {
      ...{ ok: true, now },
      projects: all.flatMap(({ what }) => (what ? [listed.parse(JSON.parse(String(what)))] : [])),
      left: all.flatMap(({ id, what, home: at, copy }) =>
        what
          ? []
          : [{ id: String(id), home: home.parse(JSON.parse(String(at))), copy: String(copy) }],
      ),
      settings: this.settings()?.n ?? 0,
      ...(this.settled() ? { settled: this.settled()?.settings.signature } : {}),
      says: Number(this.#kept("sayings") ?? 0),
      ...(isKept ? {} : { unmarked: true as const }),
      ...(from ? { rules: rulesFrom.parse(from) } : {}),
      agents: [
        ...keys,
        ...others.flatMap(([computer, agents]) => agents.map((one) => ({ ...one, computer }))),
      ],
    };
  }
}
