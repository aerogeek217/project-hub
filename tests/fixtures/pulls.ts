import { githubKeys } from "../../apps/desktop/githubKeys";
import { project } from "../../packages/contracts";
import { type WorkInput, workCommand } from "../../packages/contracts/work";
import { recordRemote } from "../../packages/core/discovery";
import { requests } from "../../packages/core/requests";
import { applyWork, workspace } from "../../packages/core/work";
import { noDefault } from "./levels";

/* What the pull request tests share (B67): a synthetic project linked to a synthetic repository. */
export const noon = Date.parse("2026-12-21T12:00:00Z");
export const minute = 60_000;
export const hour = 60 * minute;
export const repo = "demo/sample";
type As = { client: string; agent?: string };
const owner: As = { client: "owner" };
export const asBuilder: As = { client: "g/one", agent: "Builder" };
export const asCoordinator: As = { client: "c/c-one", agent: "Coordinator" };
const issue = (title: string, more: object = {}) =>
  ({ type: "create", fields: { kind: "Issue", title, ...more } }) as WorkInput;

/** A project with key PS, linked to demo/sample, on a clock the test moves. */
export function bench(link: string | null = repo, id: string = crypto.randomUUID()) {
  const fields = { title: "Presets", key: "PS" };
  const start = project.parse({
    ...fields,
    id,
    revision: 1,
    history: [
      {
        before: null,
        after: fields,
        revision: 1,
        actor: "Owner",
        at: new Date(noon).toISOString(),
      },
    ],
  });
  const state = { p: start, now: noon };
  const relink = (name: string | null) => {
    const at = new Date(state.now).toISOString();
    const remote = name ? { repo: name, branch: "main", stars: 0, issues: 0, at } : null;
    state.p = recordRemote(state.p, state.p.revision, remote, at);
  };
  if (link) relink(link);
  const act = (action: WorkInput, as: As = owner) => {
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: state.p.revision,
      action,
    });
    state.p = applyWork(state.p, cmd, as.client, new Date(state.now), as.agent, noDefault);
    return cmd.requestId;
  };
  /** Files an issue and gives its ID. Its key is PS and its place in line. */
  const file = (title = "Find items", more: object = {}, as: As = owner) => {
    const before = new Set(workspace(state.p).items.keys());
    act(issue(title, more), as);
    return [...workspace(state.p).items.keys()].find((id) => !before.has(id)) as string;
  };
  const claim = (id: string, as: As = asBuilder) =>
    act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
  /** An agent claims the item and sends it to review with this evidence: the check's ID. */
  const deliver = (id: string, evidence: string, more: object = {}, as: As = asBuilder) => {
    claim(id, as);
    return act(
      { type: "review", id, note: "Done", release: true, verify: { evidence }, ...more } as never,
      as,
    );
  };
  /** The owner passes the check that waits on the item. */
  const pass = (id: string) => {
    const open = [...requests(state.p).values()].find(
      (r) => r.on === id && r.kind === "verify" && !r.resolution,
    );
    return act({ type: "close", id, request: open?.id });
  };
  return { state, act, file, claim, deliver, pass, relink };
}
/** The address an agent would write. */
export const link = (number: number, name = repo) => `https://github.com/${name}/pull/${number}`;

/**
 * Keys as the desktop keeps them, with a clipboard and a sealing vault of the
 * test's own. The vault only turns text around, which is enough to tell sealed
 * from plain, and never seals the same way twice.
 */
export function pocket(profile: string, now: () => number = () => noon) {
  const turn = (text: string) => [...text].reverse().join("");
  const held = { text: "", cleared: 0, clears: true, sealing: true, opening: true, sealed: 0 };
  const keys = githubKeys({
    profile,
    now,
    vault: () =>
      held.sealing
        ? {
            encrypt: async (plain) => Buffer.from(`${++held.sealed}:${turn(plain)}`),
            decrypt: async (bytes) => {
              const plain = turn(bytes.toString().replace(/^[0-9]+:/, ""));
              if (!held.opening) throw Error(`Keychain says no to ${plain}`);
              return plain;
            },
          }
        : undefined,
    clipboard: {
      read: async () => held.text,
      clear: async () => {
        if (!held.clears) throw Error(`Can't clear ${held.text}`);
        held.text = "";
        held.cleared++;
      },
    },
  });
  return { held, keys };
}
