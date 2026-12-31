import type { DiscoveryResult } from "../../packages/contracts";
import { discovery } from "../../packages/contracts/discovery";
import { type ShortcutResult, shortcut } from "../../packages/contracts/shortcuts";
import { type Choice, programChoice, scanChoice } from "../../packages/core/choosing";
import type { Gate } from "../../packages/core/inbox";
import type { Question } from "../../packages/core/question";
import type { shortcutSession } from "../../packages/platform/shortcuts";
import { ask, type Caller } from "./agents";
import type { discoverySession } from "./discovery";

/*
 * What only the owner can give: a folder, a program or their yes (PH-183, ADR 0208). When they ask
 * for something themselves, the window opens at once. When an agent asks, it waits in the Inbox.
 */
export type Windows = {
  /** The system's window to choose in. The title is asked for as it opens. */
  pick(what: "folder" | "program", title: () => string): Promise<string | undefined>;
  /** Hub's own question. The number of the button they pressed, where the first is Cancel. */
  ask(question: () => Question): Promise<number>;
};

/** Opens one window at a time: the next waits until the one before is closed. */
export function inTurn() {
  let before: Promise<unknown> = Promise.resolve();
  return <T>(open: () => Promise<T>): Promise<T> => {
    const mine = before.then(open);
    before = mine.catch(() => {});
    return mine;
  };
}

/** Says who asks. It throws if their access has ended, so nothing opens for them. */
function from(caller: Caller, message: string) {
  caller.authorize();
  return caller.name ? `“${caller.name}” asks: ${message}` : message;
}

/** The two things to ask the owner for one call. */
export function askedBy(caller: Caller, gate: Gate, windows: Windows) {
  let chosen = false;
  return {
    async choose(what: "folder" | "program", { title, detail }: Choice) {
      let path: string | undefined;
      const open = async () => {
        path = await windows.pick(what, () => from(caller, title));
        return path !== undefined;
      };
      chosen = await ask(gate, caller, title, detail, open, true);
      caller.authorize();
      return chosen ? path : undefined;
    },
    async confirm(message: string, detail: string, yes = "Allow") {
      const open = async () => {
        const buttons = ["Cancel", yes] as const;
        return (
          (await windows.ask(() => ({ message: from(caller, message), detail, buttons }))) === 1
        );
      };
      // They have just chosen it and are still there, so this one doesn't go to the Inbox again.
      const there = chosen && !caller.paused?.();
      chosen = false;
      const said = there ? await open() : await ask(gate, caller, message, detail, open);
      caller.authorize();
      return said;
    },
  };
}

/** Scans, imports and what else `discover` does, for the owner and for each agent apart. */
export function discoverAsked(o: {
  gate: Gate;
  windows: Windows;
  scanner(client?: string): ReturnType<typeof discoverySession>;
}) {
  const scans = new Map<string, ReturnType<typeof o.scanner>>();
  let interacting = false;
  return {
    async run(caller: Caller, input: unknown): Promise<DiscoveryResult> {
      const key = caller.client ?? "desktop";
      const discover = scans.get(key) ?? o.scanner(caller.client);
      scans.set(key, discover);
      const { choose, confirm } = askedBy(caller, o.gate, o.windows);
      let folder: Promise<string | undefined> | undefined;
      const prompts = {
        authorize: caller.authorize,
        choose: () => (folder ??= choose("folder", scanChoice)),
        confirm,
      };
      // An agent's scan can wait in the Inbox for minutes, so nobody else waits for it. It changes
      // nothing that others use: each agent has a list of its own.
      if (caller.client && discovery.safeParse(input).data?.action === "scan") {
        if (!(await prompts.choose())) return { kind: "error", reason: "cancelled" };
        return discover(input, prompts);
      }
      if (interacting) return { kind: "error", reason: "changed" };
      interacting = true;
      try {
        return await discover(input, prompts);
      } finally {
        interacting = false;
      }
    },
    /** The access has ended. */
    ended: (client: string) => scans.delete(client),
  };
}

/** The shortcuts to programs. */
export function shortcutAsked(o: {
  gate: Gate;
  windows: Windows;
  shortcuts: ReturnType<typeof shortcutSession>;
}) {
  return async (caller: Caller, input: unknown): Promise<ShortcutResult> => {
    const { choose, confirm } = askedBy(caller, o.gate, o.windows);
    let program: Promise<string | undefined> | undefined;
    const pick = () => (program ??= choose("program", programChoice));
    // Hub does one thing at a time with the list, so an agent waits for the owner before that.
    if (caller.client && shortcut.safeParse(input).data?.type === "add" && !(await pick()))
      return { status: "cancelled", items: [] };
    return o.shortcuts(input, {
      authorize: caller.authorize,
      choose: pick,
      async confirm(text) {
        // The question is the first line.
        const [question = "", ...rest] = text.split("\n");
        return confirm(question, rest.join("\n"));
      },
    });
  };
}
