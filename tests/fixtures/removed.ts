import type { Project } from "../../packages/contracts";
import type { Location } from "../../packages/contracts/locations";
import type { WorkInput } from "../../packages/contracts/work";
import { discussionDesk } from "../../packages/core/discussionDesk";
import { openCatalog } from "../../packages/sqlite";

/*
 * Two made-up projects that know of each other, one of which the owner takes out of Hub (B145).
 * Every text of Synth has "Moogle" in it, so that whatever gets out of it is found by that word.
 */

export const uuid = () => crypto.randomUUID();
export const word = "Moogle";
export const place = (path: string, fileId: string): Location => ({
  ...{ id: uuid(), kind: "folder", path, platform: process.platform },
  ...{ rootDevice: "1", device: "1", fileId },
});
export const synthFolder = `/projects/${word}-folder`;

export async function removedHub(path = ":memory:") {
  const store = await openCatalog(path);
  const get = (id: string) => store.get(id) as Project;
  const add = (title: string, key: string, more: object = {}) =>
    store.save({
      version: 2,
      requestId: uuid(),
      expectedRevision: 0,
      fields: { title, key, ...more },
    }).id;
  const synth = add(`${word} synth`, "SYN", {
    ...{ brief: `${word} brief`, nextAction: `${word} next` },
    ...{ categories: ["Electronics"], tags: [`${word} tag`] },
  });
  const radio = add("Radio", "RAD");
  const write = (projectId: string, action: WorkInput, who?: string, requestId = uuid()) => {
    store.work(
      { projectId, requestId, expectedRevision: get(projectId).revision, action },
      who ? `g-${who}` : "desktop-owner",
      who,
      undefined,
      undefined,
      !!who,
    );
    return requestId;
  };
  const issue = (title: string, more: object = {}) =>
    ({
      type: "create",
      fields: { kind: "Issue", title, description: `${title}, in full`, ...more },
    }) as WorkInput;
  const oscillator = write(synth, issue(`${word} oscillator`));
  const filter = write(synth, issue(`${word} filter`));
  write(synth, {
    type: "session",
    action: {
      type: "start",
      objectives: [`${word} goal`],
      coordinator: null,
      timeZone: "UTC",
      length: { type: "minutes", minutes: 60 },
    },
  } as WorkInput);
  write(
    synth,
    { type: "claim", id: oscillator, worker: { kind: "Agent", name: "Builder" } },
    "Builder",
  );
  const asked = write(
    synth,
    {
      ...{ type: "ask", id: oscillator, kind: "decide" },
      decide: {
        ...{ question: `${word} question?`, fallback: `${word} fallback` },
        options: [{ title: `${word} yes` }, { title: `${word} no` }],
      },
    } as WorkInput,
    "Builder",
  );
  const antenna = write(radio, issue("Antenna"));
  store.setLocation(
    {
      action: "attach",
      kind: "folder",
      projectId: synth,
      expectedRevision: get(synth).revision,
    },
    place(synthFolder, "77"),
  );
  const desk = discussionDesk(store);
  const start = (projectId: string, subject: string) => {
    const requestId = uuid();
    const done = desk({
      type: "write",
      command: {
        ...{ projectId, requestId, discussion: null },
        action: {
          ...{ type: "start", kind: "question", subject, body: `${subject}, in full` },
          ...{ to: { kind: "Agent", name: "Builder" }, audience: "project" },
        },
      },
    } as never);
    if (!done.ok) throw Error(JSON.stringify(done));
    return requestId;
  };
  const share = (projectId: string, discussion: string, guest: string) => {
    const requestId = uuid();
    const done = desk({
      type: "write",
      command: {
        ...{ projectId, requestId, discussion },
        action: {
          ...{ type: "share", guest: { project: guest, name: null }, from: discussion },
          seen: store.discussions(projectId, discussion)[0]?.at(-1)?.revision,
        },
      },
    } as never);
    if (!done.ok) throw Error(JSON.stringify(done));
    return requestId;
  };
  /** Synth's own, which Radio reads too, and one of Radio's that Synth reads too. */
  const ofSynth = start(synth, `${word} topic`);
  share(synth, ofSynth, radio);
  const ofRadio = start(radio, "Radio topic");
  share(radio, ofRadio, synth);
  return {
    ...{ store, get, write, issue, desk, start, share },
    ...{ synth, radio, oscillator, filter, asked, antenna, ofSynth, ofRadio },
  };
}
export type RemovedHub = Awaited<ReturnType<typeof removedHub>>;
