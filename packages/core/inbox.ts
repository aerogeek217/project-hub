import type { Decision, PendingRequest } from "../contracts/inbox";

/** How long an agent's gated request waits for the owner (ADR 0032). */
export const holdMs = 10 * 60_000;
const limit = 100;

export type Hold = {
  client: string;
  agent: string;
  action: string;
  message: string;
  detail: string;
  projectId?: string | null;
  project?: string | null;
  /** They choose a folder or a program in the window that opens. */
  choose?: true;
  /** The grant's own expiry, when it ends before the hold would. */
  until?: number;
};
type Entry = {
  request: PendingRequest;
  client: string;
  confirm: () => Promise<boolean>;
  settle: (decision: Decision, comment?: string) => void;
  timer?: ReturnType<typeof setTimeout>;
};

/**
 * Holds agent requests for gated actions until the owner decides. Nothing here
 * touches storage: a request lives in this map and ends on approval, denial,
 * expiry, revocation of its grant, or exit. Approval only opens the native
 * confirmation; a cancelled confirmation puts the request back.
 */
export class Gate {
  private held = new Map<string, Entry>();
  constructor(
    private now = Date.now,
    private announce?: (request: PendingRequest) => void,
  ) {}
  hold(input: Hold, confirm: () => Promise<boolean>) {
    this.sweep();
    return new Promise<{ decision: Decision; comment?: string }>((resolve) => {
      if (this.held.size >= limit) {
        resolve({ decision: "expired" });
        return;
      }
      const created = this.now();
      const request: PendingRequest = {
        id: crypto.randomUUID(),
        agent: input.agent.slice(0, 80),
        action: input.action.slice(0, 120),
        message: input.message.slice(0, 500),
        detail: input.detail.slice(0, 20_000),
        projectId: input.projectId?.slice(0, 80) ?? null,
        project: input.project?.slice(0, 160) ?? null,
        created,
        expires: Math.min(created + holdMs, input.until ?? Number.POSITIVE_INFINITY),
        confirming: false,
        ...(input.choose ? { choose: true as const } : {}),
      };
      const entry: Entry = {
        request,
        client: input.client,
        confirm,
        settle: (decision, comment) => {
          clearTimeout(entry.timer);
          this.held.delete(request.id);
          resolve({ decision, comment });
        },
      };
      // Expire on time even when nobody opens the inbox.
      entry.timer = setTimeout(() => this.sweep(), Math.max(0, request.expires - created) + 50);
      (entry.timer as { unref?: () => void }).unref?.();
      this.held.set(request.id, entry);
      this.announce?.(request);
    });
  }
  /** Requests still waiting, oldest first; expired ones end here. */
  list(): PendingRequest[] {
    this.sweep();
    return [...this.held.values()].map((e) => ({ ...e.request }));
  }
  /** Open the native confirmation for one request; act only if the owner confirms. */
  async approve(id: string): Promise<"approved" | "cancelled" | "gone"> {
    this.sweep();
    const entry = this.held.get(id);
    if (!entry || entry.request.confirming) return "gone";
    entry.request.confirming = true;
    let confirmed = false;
    try {
      confirmed = await entry.confirm();
    } finally {
      entry.request.confirming = false;
    }
    // The grant may have ended, or the request expired, while the prompt was open.
    if (this.held.get(id) !== entry) return "gone";
    if (!confirmed) {
      this.sweep();
      return "cancelled";
    }
    entry.settle("approved");
    return "approved";
  }
  deny(id: string, comment?: string): "denied" | "gone" {
    const entry = this.held.get(id);
    if (!entry || entry.request.confirming) return "gone";
    entry.settle("denied", comment?.trim().slice(0, 1000) || undefined);
    return "denied";
  }
  /**
   * End every request from one grant, or all of them on exit. Pausing agents
   * ends them all as `paused` (ADR 0033).
   */
  close(client?: string, decision: Extract<Decision, "expired" | "paused"> = "expired") {
    for (const entry of [...this.held.values()])
      if (client === undefined || entry.client === client) entry.settle(decision);
  }
  /**
   * A project is out of Hub (B145). What an agent asked about it ends here, as nothing can come of
   * it. A session of a program goes on waiting for its answer, without the project's name.
   */
  leave(projectId: string, agent: (client: string) => boolean) {
    for (const entry of [...this.held.values()]) {
      if (entry.request.projectId !== projectId) continue;
      if (agent(entry.client)) entry.settle("expired");
      else Object.assign(entry.request, { projectId: null, project: null });
    }
  }
  private sweep() {
    const now = this.now();
    for (const entry of [...this.held.values()])
      if (!entry.request.confirming && now >= entry.request.expires) entry.settle("expired");
  }
}
