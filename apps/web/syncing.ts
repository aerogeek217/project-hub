import { useCallback, useSyncExternalStore } from "react";
import { changedEvent } from "../../packages/contracts";
import {
  type SyncReply,
  type SyncRequest,
  type SyncStatus,
  syncReply,
} from "../../packages/contracts/syncing";
import type { ProjectSync, SyncActions, SyncDone } from "../../packages/core/syncShown";
import { readsAnew } from "./catalog";
import { besideMs, CatchUp, onNews } from "./keepUp";
import { syncBy } from "./projectSync";

/*
 * How the projects sync, as the desktop says it (B106, PH-23), for the switch at the top of a project
 * and for what else the window shows of it. It's read again whenever something may have changed.
 */
const none: SyncStatus = { projects: [], others: [], differs: false, out: false };
let known = none;
let made = new Map<string, { was: string; sync: ProjectSync }>();
const listening = new Set<() => void>();
const watch = (heard: () => void) => {
  listening.add(heard);
  return () => void listening.delete(heard);
};

/** What shows of a project stays the same object until something about it changes. */
function shows(next: SyncStatus) {
  if (JSON.stringify(next) === JSON.stringify(known)) return;
  const before = made;
  const marks = new Map(known.projects.map(({ id, mark }) => [id, mark]));
  const anew = next.projects.filter(({ id, mark }) => mark !== (marks.get(id) ?? 0));
  known = next;
  made = new Map(
    next.projects.map(({ id, state }) => {
      const unsaved = next.unsaved?.filter(({ projectId }) => projectId === id) ?? [];
      const was = JSON.stringify([state, unsaved]);
      const had = before.get(id);
      const sync = { state, unsaved, actions: actionsOf(id) };
      return [id, had?.was === was ? had : { was, sync }];
    }),
  );
  for (const heard of [...listening]) heard();
  for (const { id } of anew) readsAnew(id);
  if (anew.length) window.dispatchEvent(new Event(changedEvent));
}
/** Asks the desktop. Whatever it was about, the answer says how all of it stands now. */
export async function askSync(input: SyncRequest): Promise<SyncReply> {
  const reply = syncReply.parse(await window.portfolio?.sync?.(input));
  shows(reply.status);
  return reply;
}
const doneOf = (reply: SyncReply): SyncDone => (reply.ok ? { ok: true } : reply);
/** The same, for whoever only wants to know whether it was done. */
export const doSync = async (input: SyncRequest) => doneOf(await askSync(input));

/**
 * The projects whose owner still hears, once they are on the server, that agents in the cloud can get
 * access (PH-181). It's only in memory, since they can give it at any time under Agent access.
 */
const offered = new Set<string>();
function offers(projectId: string, still: boolean) {
  if (offered.has(projectId) === still) return;
  if (still) offered.add(projectId);
  else offered.delete(projectId);
  for (const heard of [...listening]) heard();
}
/** Whether that is still to be said of a project, and how to end it. */
export function useOffered(projectId: string) {
  const is = useSyncExternalStore(watch, () => offered.has(projectId));
  return [is, useCallback(() => offers(projectId, false), [projectId])] as const;
}

function actionsOf(projectId: string): SyncActions {
  return {
    async offer() {
      const reply = await askSync({ type: "offer", projectId });
      if (!reply.ok) return reply;
      if (!reply.offer) throw Error("The desktop didn't say what would be sent");
      return { ok: true, offer: reply.offer };
    },
    async start({ computers, cloudWork }) {
      const type = "start" as const;
      const done = await doSync({ type, projectId, computers: [...computers], cloudWork });
      if (done.ok) offers(projectId, true);
      return done;
    },
    stop: () => doSync({ type: "stop", projectId }),
    takeBack: () => doSync({ type: "takeBack", projectId }),
    settle: () => doSync({ type: "settle", projectId }),
    forget: (unsaved) => doSync({ type: "forget", unsaved }),
  };
}

/** Begins to read it, once for as long as the window is there. The demo has nothing that syncs. */
export function keepsSync() {
  if (!window.portfolio?.sync) return;
  syncBy({ of: (id) => made.get(id)?.sync, watch });
  const reads = new CatchUp({
    async read() {
      await askSync({ type: "status" });
      return () => {};
    },
    tell: () => {},
    rest: besideMs,
  });
  reads.look();
  onNews(() => reads.look());
}
/** How all of it stands. */
export const useSync = () => useSyncExternalStore(watch, () => known);
/** How it stands with one project, or nothing where it can't sync. */
export const useSyncOf = (projectId: string) =>
  useSync().projects.find(({ id }) => id === projectId);
