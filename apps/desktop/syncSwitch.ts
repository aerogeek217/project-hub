import type { JoinedComputer } from "../../packages/contracts/computers";
import {
  type SyncOffer,
  type SyncReply,
  type SyncState,
  type SyncStatus,
  syncRequest,
  unsavedMost,
} from "../../packages/contracts/syncing";
import { withoutCode } from "../../packages/core/codeInName";
import { itemKeys } from "../../packages/core/keys";
import { placesIn } from "../../packages/core/outside";
import type { Closed } from "../../packages/core/syncing";
import {
  allowPrompt,
  cancelPrompt,
  failedWords,
  forgetPrompt,
  goOnPrompt,
  insteadPrompt,
  leftPrompt,
  listsPrompt,
  type Prompt,
  type SyncFailed,
  settleAnswers,
  settlePrompt,
  startPrompt,
  stopPrompt,
  stoppedWords,
  syncFailed,
  takeBackPrompt,
  therePrompt,
  waitsWords,
  withheldPrompt,
  withheldWords,
} from "../../packages/core/syncPrompts";
import { workspace } from "../../packages/core/work";
import type { openCatalog } from "../../packages/sqlite";
import type { Joined } from "./calls";
import type { Done } from "./copying";
import type { SyncDesk } from "./sync";

/*
 * What Hub's window asks about the projects that sync (B106, PH-23, S04 to S06): the switch at the
 * top of a project, and what the owner decides when something isn't as usual. It's the owner's
 * window alone that gets here, and nothing is sent, moved, replaced or allowed before they said yes
 * in the system's own window.
 */
/** Asks the owner, and gives which of the answers they pressed, or nothing for Cancel. */
export type Asks = (prompt: Prompt) => Promise<number | undefined>;

export type SwitchOptions = {
  store: Pick<Awaited<ReturnType<typeof openCatalog>>, "sync" | "get" | "all" | "isRemoved">;
  desk: SyncDesk;
  /** The server this computer is in, or nothing. */
  joined(): Promise<Joined | undefined>;
  computers(): readonly JoinedComputer[];
  /** After how many returns the owner wants to see the work of a project. */
  returns(): Record<string, number>;
  changed(projectId?: string): void;
  failed(error: unknown): void;
};

const no = (why: Closed | SyncFailed): { text: string } => ({ text: failedWords(why) });
export function syncSwitch(o: SwitchOptions) {
  const { store, desk } = o;
  const { sync } = store;

  const others = (me: string) =>
    o
      .computers()
      .filter(({ key, removed }) => key !== me && removed === undefined)
      .map(({ key, name }) => ({ key, name }));
  /** The computer that has a project to itself, by the name that the server gives for it. */
  const homeOf = ({ home }: { home?: { name: string } | undefined }) =>
    home ? withoutCode(home.name) : "another computer";
  const nameOf = (key: string | undefined) => o.computers().find((one) => one.key === key)?.name;
  const inTheWay = (prefix: string | undefined, id: string) =>
    prefix === undefined ? undefined : sync.inTheWay(prefix, id);

  /**
   * How it stands with a project. `address` is that of the server which this computer is in. It says
   * nothing of a project that syncs with another one, which this computer was in before.
   */
  function stateOf(id: string, address: string | undefined): SyncState {
    const one = sync.syncedAt(id);
    const why = desk.copying.failure(id);
    const failed = why ? { failed: failedWords(why) } : {};
    if (!one) return { is: "off", ...failed };
    const { mode, back, ending } = one;
    if (one.of.address !== address) {
      if (mode === "on") return { is: "closed", text: syncFailed.left };
      if (mode === "first" || back || ending) return { is: "closed", text: syncFailed.leftHalfway };
      if (mode === "here") return { is: "off", ...failed };
      if (mode === "away") {
        const isThere = address !== undefined && desk.others().some((other) => other.id === id);
        const computer = homeOf(one);
        return {
          is: "closed",
          text: isThere ? syncFailed.comesFrom : syncFailed.leftAway(computer),
        };
      }
    }
    const trouble = desk.trouble();
    const limit =
      trouble?.why === "today" && trouble.until !== undefined
        ? ({ is: "limit", until: new Date(trouble.until).toISOString() } as const)
        : undefined;
    /** Why something doesn't go on that is on its way. */
    const waits = trouble && waitsWords(trouble.why);
    const fails = desk.fails(id) ? syncFailed.fails : undefined;
    const no = waits ?? fails;
    const failing = trouble?.why === "server" ? { failing: true as const } : {};
    const percent = mode === "first" ? desk.copying.far(id) : undefined;
    const sending: SyncState =
      limit ??
      (no
        ? { is: "closed", text: no, ...failing }
        : { is: "sending", ...(percent === undefined ? {} : { percent }) });
    switch (mode) {
      case "here":
        if (back || ending) return sending;
        return one.emptying ? { is: "off", kept: true } : { is: "off", ...failed };
      case "first":
        return sending;
      case "away":
        return { is: "away", computer: homeOf(one) };
      case "stopped":
        return {
          is: "stopped",
          text: one.why
            ? stoppedWords(one.why, nameOf(one.why.key), inTheWay(one.why.prefix, id))
            : failedWords("stopped"),
        };
      case "on":
        if (limit) return limit;
        if (trouble?.why === "offline") return { is: "offline" };
        if (trouble?.why === "withheld") {
          const [one] = desk.trust.withheld();
          if (one)
            return { is: "closed", text: withheldWords(one.what, nameOf(one.by) ?? "Unknown") };
        }
        if (trouble) return { is: "closed", text: failedWords(trouble.why), ...failing };
        if (fails) return { is: "closed", text: fails };
        if (desk.isLate(id)) return { is: "closed", text: syncFailed.late };
        // Nobody knows before the first look at the server whether something is new there.
        return desk.last() ? { is: "current" } : { is: "sending" };
    }
  }
  async function status(): Promise<SyncStatus> {
    const at = await o.joined();
    const isIn = !!at;
    if (!isIn && !sync.synced().length)
      return { projects: [], others: [], differs: false, out: false };
    const projects = sync.standing().flatMap((one) => {
      if (!isIn && !sync.syncedAt(one.id)) return [];
      return [{ ...one, state: stateOf(one.id, at?.address) }];
    });
    const unsent = isIn ? desk.unsent() : undefined;
    const held = isIn ? desk.trust.heldBy() : undefined;
    const { unreached, unconfirmed } = isIn ? desk.apart() : { unreached: [], unconfirmed: [] };
    const unsaved = sync.unsaved(unsavedMost).flatMap((one) => {
      const title = store.get(one.projectId)?.title;
      return title === undefined ? [] : [{ ...one, title }];
    });
    return {
      projects,
      others: (isIn ? desk.others() : []).map(({ id, title, prefix, home }) => {
        const no = desk.unfit(id);
        const isHere = sync.syncedAt(id) && { text: syncFailed.alone };
        const text = (no && ended(no, id)) ?? isHere;
        const percent = desk.copying.far(id);
        return {
          // No title in Hub is longer, and the server could give many that are.
          ...{ id, title: withoutCode(title.slice(0, 160)), ...text },
          ...(prefix ? { key: prefix } : {}),
          ...(home ? { computer: withoutCode(home.name) } : {}),
          ...(percent === undefined ? {} : { percent }),
        };
      }),
      differs: isIn && !!desk.trust.difference(),
      out: !isIn && projects.some(({ state }) => state.is !== "off"),
      ...(unsent ? { unsent } : {}),
      ...(held === undefined ? {} : { held: withoutCode(held) }),
      ...(unreached.length ? { unreached: unreached.map(withoutCode) } : {}),
      ...(unconfirmed.length ? { unconfirmed: unconfirmed.map(withoutCode) } : {}),
      ...(unsaved.length ? { unsaved } : {}),
    };
  }

  /** What would go, or why nothing can now. It asks the server first what is new there. */
  async function offerOf(id: string): Promise<SyncOffer | { text: string }> {
    const project = store.get(id);
    if (!project) return no("gone");
    const at = await o.joined();
    if (!at) return no("out");
    const one = sync.syncedAt(id);
    if (one && (one.mode !== "here" || one.back))
      return no(one.of.address === at.address ? "busy" : "elsewhere");
    const trouble = await desk.look();
    if (trouble) return no(trouble.why);
    if (desk.trust.difference()) return no("lists");
    // It changes nothing on the other computers when a project here gives way.
    const taken = desk
      .others()
      .find(({ id: other, prefix }) => prefix && prefix === project.key && other !== id);
    if (taken?.prefix) return { text: syncFailed.prefix(taken.prefix, taken.title) };
    let sent: ReturnType<typeof sync.would>;
    try {
      sent = sync.would(id);
    } catch (error) {
      o.failed(error);
      return no("unfit");
    }
    if (!sent) return no("gone");
    const { entries, messages, pictures } = sent;
    const said = messages.filter((text) => "body" in JSON.parse(text)[1]);
    return {
      issues: workspace(project).items.size,
      messages: said.length,
      pictures: pictures.length,
      places: placesIn([...entries, ...messages]),
      computers: others(at.me.key),
    };
  }
  /**
   * Whether the server has a version of it that never had to do with the one here, as after a backup
   * from before it synced was put back, or where both synced with another server before.
   */
  const isThere = (id: string, address: string) =>
    desk.others().some((one) => one.id === id) && sync.syncedAt(id)?.of.address !== address;
  /** Lets agents here take what was handed out in the cloud, or asks first again. */
  function allows(id: string, what: { all: boolean } | { item: string; seen: number }) {
    sync.allowCloud(id, what);
    o.changed(id);
  }

  const ended = (done: Done, id: string): { text: string } | undefined => {
    if (done.ok) return undefined;
    if (done.about)
      return {
        text: `${stoppedWords(done.about, nameOf(done.about.key), undefined, !!sync.syncedAt(id))} Hub took nothing of it.`,
      };
    const other = done.why === "named" ? inTheWay(done.prefix, id) : undefined;
    return done.prefix && other
      ? { text: syncFailed.comes(done.prefix, other) }
      : no(done.why as Closed | SyncFailed);
  };
  /**
   * Gets a project from the server. Where what is here isn't the beginning of that, the owner says
   * whether it can be replaced.
   */
  async function brings(id: string, isFine: (title: string) => Promise<boolean>) {
    if (desk.trust.difference()) return no("lists");
    const why = desk.trouble()?.why;
    if (why === "withheld") return no(why);
    if (store.isRemoved(id)) return no("removed");
    let got = await desk.copying.brings(id);
    const here = got.ok || got.why !== "apart" ? undefined : store.get(id);
    if (here) {
      if (!(await isFine(here.title))) return undefined;
      got = await desk.copying.brings(id, true);
    }
    const done = ended(got, id);
    const at = await o.joined();
    const had = desk.trust.copiesOf(id) ?? [];
    if (!done && at && !had.includes(at.me.key))
      desk.wants({ copies: { [id]: [...had, at.me.key] } });
    o.changed(id);
    return done;
  }
  async function does(
    input: Exclude<ReturnType<typeof syncRequest.parse>, { type: "status" | "offer" }>,
    asks: Asks,
  ): Promise<{ text: string } | undefined> {
    if (input.type === "lists") {
      const difference = desk.trust.difference();
      if (!difference) return undefined;
      const answer = await asks(listsPrompt(difference.theirs, difference.ours));
      const at = answer === undefined ? undefined : await desk.server();
      if (answer === undefined) return undefined;
      if (!at) return no("out");
      await desk.trust.chooses(at, answer === 0 ? "theirs" : "ours");
      o.changed();
      const trouble = await desk.look();
      return trouble && no(trouble.why);
    }
    if (input.type === "forget") {
      const one = sync.unsaved(unsavedMost).find(({ id }) => id === input.unsaved);
      if (!one || (one.text && (await asks(forgetPrompt)) === undefined)) return undefined;
      sync.forgets(one.id);
      o.changed(one.projectId);
      return undefined;
    }
    const id = input.projectId;
    if (input.type === "bring")
      return brings(id, async (title) => (await asks(insteadPrompt(title))) !== undefined);
    const project = store.get(id);
    if (!project) return no("gone");
    const { title } = project;
    const one = sync.syncedAt(id);
    const address = (await o.joined())?.address;
    /** Nothing can be asked of the server that it syncs with, since this computer isn't in there. */
    const hasLeft = !!one && one.of.address !== address;
    const isWithheld = desk.trouble()?.why === "withheld";
    /** The project goes on here by itself, once the owner said so, and no server hears of it. */
    const goesAlone = async (prompt: Prompt) =>
      (await asks(prompt)) === undefined
        ? undefined
        : ended(await desk.copying.settles.alone(id), id);
    switch (input.type) {
      case "start": {
        const offer = await offerOf(id);
        const at = await o.joined();
        if ("text" in offer) return offer;
        if (!at) return no("out");
        const chosen = offer.computers.filter(({ key }) => input.computers.includes(key));
        // One that had it before has a copy that goes on with this.
        const have = desk.trust.haveIt(id);
        const names = offer.computers
          .filter(({ key }) => input.computers.includes(key) || have.includes(key))
          .map(({ name }) => name);
        const { address } = at;
        const { cloudWork } = input;
        const there = isThere(id, address);
        const prompt = there
          ? therePrompt(title, { address, offer, cloudWork })
          : startPrompt(title, { address, offer, others: names, cloudWork });
        const answer = await asks(prompt);
        if (answer === undefined) return undefined;
        if (there && answer === 0) {
          const no = await brings(id, async () => true);
          if (!no) allows(id, { all: cloudWork });
          return no;
        }
        // Who gets it goes to the server as well, so that each computer knows by itself.
        const returns = o.returns()[id] ?? null;
        // Those that have it already keep it.
        const had = there ? (desk.trust.copiesOf(id) ?? []) : [];
        const copies = [...new Set([at.me.key, ...chosen.map(({ key }) => key), ...had])];
        allows(id, { all: cloudWork });
        const server = await desk.server();
        if (server) await desk.trust.begins(server, id);
        const done = await desk.copying.start(id, { address }, there);
        if (done.ok) desk.wants({ returns: { [id]: returns }, copies: { [id]: copies } });
        return ended(done, id);
      }
      case "stop": {
        if (!one) return undefined;
        const isHalfway = one.mode === "first" || one.back || one.ending;
        if (hasLeft && one.mode === "away")
          return goesAlone(goOnPrompt(title, homeOf(one), "left"));
        if (hasLeft && (isHalfway || one.mode === "on")) return goesAlone(leftPrompt(title));
        if (isHalfway) {
          const what = one.back ? "back" : one.instead ? "instead" : "first";
          if ((await asks(cancelPrompt(title, what))) === undefined) return undefined;
          return ended(await desk.copying.stops(id), id);
        }
        if (one.mode !== "on") return undefined;
        if (isWithheld) return goesAlone(withheldPrompt(title));
        const answer = await asks(stopPrompt(title));
        if (answer === undefined) return undefined;
        return ended(await desk.copying.away(id, answer === 0), id);
      }
      case "takeBack": {
        if (one?.mode !== "away") return undefined;
        const computer = homeOf(one);
        if (hasLeft || isWithheld)
          return goesAlone(goOnPrompt(title, computer, hasLeft ? "left" : "withheld"));
        if ((await asks(takeBackPrompt(title, computer))) === undefined) return undefined;
        const done = await desk.copying.takeBack(id);
        // The computer that had it took its limit out of what they share. This one still knows it.
        if (done.ok) desk.wants({ returns: { [id]: o.returns()[id] ?? null } });
        return ended(done, id);
      }
      case "settle": {
        const state = stateOf(id, address);
        if (state.is !== "stopped") return undefined;
        // None of the other answers can be given without that server.
        if (hasLeft) return goesAlone(leftPrompt(title));
        const answer = await asks(settlePrompt(title, state.text));
        const how = answer === undefined ? undefined : settleAnswers[answer];
        const why = desk.trouble()?.why;
        if (why === "withheld" && how && how !== "alone") return no(why);
        // It can have gone on by itself while the question was open, and then nothing is to settle.
        if (sync.syncedAt(id)?.mode !== "stopped") return undefined;
        return how && ended(await desk.copying.settles[how](id), id);
      }
      case "allow": {
        const { item } = input;
        const key = item && itemKeys(project).get(item.id);
        if (item && !key) return no("gone");
        const answer = await asks(allowPrompt(title, key));
        if (answer === undefined) return undefined;
        allows(id, item && answer === 0 ? { item: item.id, seen: item.seen } : { all: true });
        return undefined;
      }
      case "askFirst":
        allows(id, { all: false });
        return undefined;
    }
  }

  return {
    status,
    async request(input: unknown, asks: Asks): Promise<SyncReply> {
      const asked = syncRequest.parse(input);
      if (asked.type === "status") return { ok: true, status: await status() };
      if (asked.type === "offer") {
        const offer = await offerOf(asked.projectId);
        const now = await status();
        return "text" in offer
          ? { ok: false, ...offer, status: now }
          : { ok: true, offer, status: now };
      }
      const failed = await does(asked, asks);
      const now = await status();
      return failed ? { ok: false, ...failed, status: now } : { ok: true, status: now };
    },
  };
}
export type SyncSwitch = ReturnType<typeof syncSwitch>;
