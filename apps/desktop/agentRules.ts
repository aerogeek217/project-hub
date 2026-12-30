import type { z } from "zod";
import type { Project } from "../../packages/contracts";
import {
  type agentEnvelope,
  isCommand,
  isRunner,
  type SessionInfo,
} from "../../packages/contracts/clients";
import {
  connecting,
  readRules,
  type SuggestRules,
  suggestRules,
} from "../../packages/contracts/rules";
import { Conflict, list } from "../../packages/core";
import { refusalWords } from "../../packages/core/clients";
import { byFolder } from "../../packages/core/harness";
import { prefixIn } from "../../packages/core/keys";
import { suggestedNews } from "../../packages/core/requirementTools";
import { answersOf, RulesRefused, type RulesView, suggestionsOf } from "../../packages/core/rules";
import {
  atConnect,
  documentSaid,
  type GivenRules,
  given,
  noneSaid,
  nothingGiven,
  type RulesReader,
  rulesNews,
  rulesNow,
  suggestedSaid,
  versionsAlone,
  waitsSaid,
  wholeRules,
  withAnswers,
} from "../../packages/core/rulesText";
import type { RulesShelf } from "../../packages/sqlite/rules";
import type { RulesHere } from "./rules";

/**
 * How the owner's rules reach agents (B156, PH-67, ADR 0080): as a program connects, with the first
 * reply of a session and again when they change, and when one asks with `rules`. Only text that the
 * owner approved comes this way, and it stands at `rules` alone. Access to one project hears of that
 * project's rules and of no other project.
 */

type Input = z.infer<typeof agentEnvelope>;
type Reply = Record<string, unknown>;
/** The calls that a session starts with. Without a session these bring the rules each time. */
const early = new Set(["standard", "queue", "next", "list", "inspect", "claim"]);
/** How many sessions of one access Hub remembers this for. One it forgot gets them once more. */
const sessionsMost = 200;

export class AgentRules {
  /** What each session of an access has, by the ID of the access and then the session. */
  private had = new Map<string, Map<string, GivenRules>>();
  constructor(
    private rules: Pick<RulesHere, "read">,
    private db: {
      get(id: string): Project | undefined;
      all(): unknown[];
      keyOwner?(prefix: string): string | undefined;
      isRemoved?(id: string): boolean;
      suggestRules?: RulesShelf["suggestRules"];
    },
    private platform: string = process.platform,
  ) {}
  /** An access has ended. */
  forget(id: string) {
    this.had.delete(id);
  }
  private of(info: SessionInfo, session: string | undefined) {
    if (!session) return undefined;
    const all = this.had.get(info.id) ?? new Map<string, GivenRules>();
    this.had.set(info.id, all);
    const had = all.get(session) ?? nothingGiven();
    // The one that was heard from last comes last, and the first ones are forgotten.
    all.delete(session);
    all.set(session, had);
    for (const old of [...all.keys()].slice(0, -sessionsMost)) all.delete(old);
    return had;
  }
  private reader(projectId: string | undefined): RulesReader {
    const project = projectId === undefined ? undefined : this.db.get(projectId);
    return project ? { project: { id: project.id, key: project.key } } : {};
  }

  /**
   * The start of what a program gets as it connects, or undefined for any other call. It is no word
   * from the agent, so nothing is noted: not that Hub heard from it, and not that it has the rules,
   * since many programs cut this text.
   */
  connect(info: SessionInfo, payload: unknown): { ok: true; before: string | null } | undefined {
    const parsed = connecting.safeParse(payload);
    if (!parsed.success) return undefined;
    const { folder } = parsed.data.connecting;
    const here = () =>
      folder ? byFolder(folder, list(this.db).projects, this.platform)?.projectId : undefined;
    const { view, unapproved } = this.rules.read();
    const reader = this.reader(info.scope ? info.scope.projectId : here());
    return { ok: true, before: atConnect(rulesNow(view, reader, unapproved)) ?? null };
  }

  /** The project a call is about, by what it names or by what came back, if Hub has it. */
  private about(info: SessionInfo, { operation, payload }: Input, reply: Reply) {
    if (info.scope) return info.scope.projectId;
    const text = (value: unknown, key?: string): string | undefined => {
      const found =
        key === undefined ? value : value && typeof value === "object" && Reflect.get(value, key);
      return typeof found === "string" ? found : undefined;
    };
    if (operation === "desktop") {
      const { method, input } = payload;
      if (method === "checkLocations") return text(input);
      const made = Reflect.get(Object(Reflect.get(Object(reply.result), "project")), "id");
      return text(input, method === "save" ? "id" : "projectId") ?? text(made);
    }
    const prefix = [payload.id, payload.of].flatMap((name) =>
      typeof name === "string" ? (prefixIn(name) ?? []) : [],
    )[0];
    return text(payload, "projectId") ?? (prefix && this.db.keyOwner?.(prefix));
  }
  /**
   * What a reply that went through brings besides: all of the rules the first time a session hears
   * from Hub, or from a project with rules of its own, and what changed since after that. `standard`
   * brings all of them each time, since several agents can work in one session. The runner's own
   * calls and the command that ends a wait bring none and use nothing up. What the owner answered to
   * a suggestion of this access comes the same way, for requirements under `suggested`.
   */
  with(info: SessionInfo, input: Input, reply: Reply): { rules?: unknown; suggested?: unknown } {
    // `rules` alone gives all of it anyway.
    if (!reply.ok || "rules" in reply || isRunner(input.client) || isCommand(input.client))
      return {};
    const { view, unapproved } = this.rules.read();
    const about = this.about(info, input, reply);
    const reader = this.reader(about);
    const now = rulesNow(view, reader, unapproved);
    const had = this.of(info, input.session);
    const project = about === undefined ? undefined : this.db.get(about);
    const suggested = project && had && suggestedNews(project, info.name, had.asked);
    const rules = had
      ? withAnswers(
          rulesNews(now, reader, had, input.operation === "standard"),
          this.suggested(info, view),
          had,
        )
      : early.has(input.operation)
        ? wholeRules(now)
        : versionsAlone(now);
    return { ...(rules ? { rules } : {}), ...(suggested ? { suggested } : {}) };
  }

  private suggested(info: SessionInfo, view: RulesView) {
    const hides = (id: string) => !this.db.get(id);
    return suggestionsOf(view, { name: info.name, only: info.scope?.projectId }, hides);
  }
  /**
   * The suggestions of an access that the owner answered after a time, for whoever waits for news
   * of one project (B231). What is about other projects is no news here.
   */
  answered(info: SessionInfo, projectId: string, after: number) {
    const who = { name: info.name, only: info.scope?.projectId };
    return answersOf(this.rules.read().view, who, (id) => id !== projectId).flatMap((one) =>
      one.at !== undefined && Date.parse(one.at) > after
        ? [{ about: one.about.kind, document: one.document, session: one.session }]
        : [],
    );
  }

  /** The tool `rules`. What it can't give it says in `why`. */
  read(info: SessionInfo, input: Input): Reply {
    const parsed = readRules.safeParse(input.payload);
    if (!parsed.success)
      return {
        ok: false,
        reason: "invalid",
        why: "rules takes document and projectId, or nothing.",
      };
    const { document, projectId } = parsed.data;
    if (info.scope && projectId !== undefined && projectId !== info.scope.projectId)
      return { ok: false, reason: "forbidden", why: refusalWords.otherProject };
    const reader = this.reader(info.scope?.projectId ?? projectId);
    if (projectId !== undefined && !reader.project)
      return { ok: false, reason: "unavailable", why: refusalWords.unavailable };
    const { view, unapproved } = this.rules.read();
    const now = rulesNow(view, reader, unapproved);
    const had = this.of(info, input.session);
    if (document !== undefined) {
      if (now.state === "waits") return { ok: false, reason: "unavailable", why: waitsSaid };
      const found = documentSaid(view, document);
      if (!found)
        return {
          ...{ ok: false, reason: "invalid" },
          why: "There is no such document. rules without document lists them with their numbers.",
        };
      had?.opened.set(found.document, found.version);
      return { ok: true, document: found };
    }
    const suggestions = this.suggested(info, view);
    if (had) {
      given(had, now, reader);
      withAnswers(undefined, suggestions, had);
    }
    return {
      ok: true,
      rules: wholeRules(now) ?? { says: noneSaid(reader), versions: { shared: now.shared } },
      suggestions,
    };
  }

  /** The tool `suggest`. It adds a suggestion for the owner, and has no way to do more. */
  suggest(info: SessionInfo, { payload, requestId, session }: Input): Reply {
    const parsed = suggestRules.safeParse(payload);
    if (!parsed.success)
      return {
        ...{ ok: false, reason: "invalid" },
        why: "Give suggest of, which is shared, project or document, the version you read, why, and each text that changes, whole.",
      };
    const { projectId, ...change } = parsed.data;
    const only = info.scope?.projectId;
    if (only !== undefined && projectId !== undefined && projectId !== only)
      return { ok: false, reason: "forbidden", why: refusalWords.otherProject };
    if (info.scope && !info.scope.write)
      return { ok: false, reason: "forbidden", why: refusalWords.readOnly };
    const target = change.of === "project" ? (only ?? projectId) : undefined;
    const { project } = this.reader(target);
    if (target !== undefined && !project)
      return { ok: false, reason: "unavailable", why: refusalWords.unavailable };
    const { view, unapproved } = this.rules.read();
    // What it would change isn't what the owner approved here, so no agent has read it.
    const { state, ownWaits } = rulesNow(view, { project }, unapproved);
    if (state === "waits" || ownWaits)
      return { ok: false, reason: "unavailable", why: ownWaits ?? waitsSaid };
    if (!this.db.suggestRules)
      return { ok: false, reason: "unavailable", why: refusalWords.failed };
    try {
      const { id } = this.db.suggestRules(
        { ...(change as Omit<SuggestRules, "projectId">), requestId },
        project?.id,
        { name: info.name, session, only },
      );
      return { ok: true, suggestion: { id, state: "waiting" }, says: suggestedSaid };
    } catch (error) {
      if (error instanceof RulesRefused) {
        const reason = error.reason === "changed" ? "conflict" : error.reason;
        return { ok: false, reason, ...(error.why ? { why: error.why } : {}) };
      }
      if (error instanceof Conflict) return { ok: false, reason: "conflict" };
      throw error;
    }
  }
}
