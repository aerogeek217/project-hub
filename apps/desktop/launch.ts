import type { LaunchResult, Project } from "../../packages/contracts";
import { launchAction } from "../../packages/contracts/launches";
import { Conflict } from "../../packages/core";
import { InvalidLaunch, launches, prepare } from "../../packages/core/launches";
import { sameDirectory } from "../../packages/core/locations";
import { titled } from "../../packages/core/pulls";
import { execute, resolveLaunch } from "../../packages/platform/launch";
import type { openCatalog } from "../../packages/sqlite";

type Store = Pick<Awaited<ReturnType<typeof openCatalog>>, "get" | "recordLaunch">;
export async function manageLaunch(
  store: Store,
  input: unknown,
  confirm: (prompt: string) => Promise<boolean>,
  run = execute,
  clock = () => performance.now(),
  authorize?: () => void,
): Promise<LaunchResult> {
  const parsed = launchAction.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const action = parsed.data;
  const { projectId: id, expectedRevision: rev } = action;
  function current(): Project {
    const p = store.get(id);
    if (!p || p.revision !== rev) throw new Conflict();
    return p;
  }
  let started = false;
  try {
    const project = current();
    if (action.action !== "run") {
      const data =
        action.action === "add" ? await prepare(action) : { action: "remove", name: action.name };
      authorize?.();
      return { ok: true, project: store.recordLaunch(id, rev, data) };
    }
    const item = launches(project).get(action.name);
    const root = project.locations.find((l) => l.id === item?.locationId);
    if (!item || !root) return { ok: false, reason: "unavailable" };
    const directory = await resolveLaunch(root, item).catch(() => null);
    if (!directory || directory.path.length > 600) return { ok: false, reason: "unavailable" };
    const before = clock();
    const prompt = [
      `Project · ${titled(project.title)} · revision ${rev}`,
      `${item.name} · ${item.origin} · ${item.adapter} v1`,
      `Runtime · ${process.execPath}`,
      `Working directory · ${directory.path}`,
      `File arguments · ${JSON.stringify(item.argv)}`,
      "Checks regular file metadata only. No shell, file changes or charges. Mapped drives may use the network. Five second limit.",
      `Source SHA-256 · ${item.digest}`,
    ].join("\n\n");
    if (!(await confirm(prompt))) return { ok: false, reason: "cancelled" };
    const fresh = await resolveLaunch(root, item).catch(() => null);
    if (!fresh || !sameDirectory(directory, fresh) || fresh.rootDevice !== directory.rootDevice)
      return { ok: false, reason: "unavailable" };
    current();
    const elapsed = clock() - before;
    if (elapsed < 0 || elapsed >= 60000) return { ok: false, reason: "conflict" };
    authorize?.();
    started = true;
    const exit = await run(fresh, item.argv);
    return {
      ok: true,
      project: store.recordLaunch(id, rev, { action: "run", name: item.name, exit }),
    };
  } catch (error) {
    if (started) return { ok: false, reason: "unrecorded" };
    if (error instanceof Conflict) return { ok: false, reason: "conflict" };
    if (
      error instanceof InvalidLaunch ||
      error instanceof SyntaxError ||
      (error instanceof Error && error.name === "ZodError")
    )
      return { ok: false, reason: "invalid" };
    return { ok: false, reason: "storage" };
  }
}
