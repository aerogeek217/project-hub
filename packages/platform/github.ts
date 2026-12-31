import { remote, repoName } from "../contracts/discovery";

export async function metadata(response: Response, limit = 131072) {
  const reader = response.body?.getReader();
  if (!reader) throw Error("Empty response");
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw Error("Oversized response");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString());
  } finally {
    await reader.cancel();
  }
}
/** Whether fetch refused a redirect, which is how GitHub answers for a renamed repository. */
export const redirected = (error: unknown) =>
  error instanceof Error && error.cause instanceof Error && /redirect/i.test(error.cause.message);
export async function github(input: string, request: typeof fetch = fetch) {
  const repo = repoName.parse(input);
  try {
    const response = await request(`https://api.github.com/repos/${repo}`, {
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(10000),
      headers: { "User-Agent": "Project-Hub", Accept: "application/vnd.github+json" },
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (
        response.status === 429 ||
        response.headers.get("x-ratelimit-remaining") === "0" ||
        response.headers.has("retry-after")
      )
        return "limited";
      return [401, 403, 404].includes(response.status) ? "denied" : "offline";
    }
    const data = await metadata(response);
    if (data.full_name.toLowerCase() !== repo.toLowerCase() || data.private !== false)
      return "denied";
    return remote.parse({
      repo,
      branch: data.default_branch,
      issues: data.open_issues_count,
      stars: data.stargazers_count,
      at: new Date().toISOString(),
    });
  } catch (error) {
    return redirected(error) ? "denied" : "offline";
  }
}

export async function compareTip(
  repo: string,
  branch: string,
  tip: string,
  request: typeof fetch,
  token?: string,
) {
  if (!repoName.safeParse(repo).success || !validBranch(branch)) return "Unavailable";
  try {
    const response = await request(`https://api.github.com/repos/${repo}/git/ref/heads/${branch}`, {
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: {
        "User-Agent": "Project-Hub",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!response.ok) {
      await response.body?.cancel();
      return "Unavailable";
    }
    const data = await metadata(response);
    if (data.ref !== `refs/heads/${branch}` || !/^[a-f0-9]{40}$/.test(data.object.sha))
      return "Unavailable";
    return data.object.sha === tip ? "Up to date" : "Out of sync";
  } catch {
    return "Unavailable";
  }
}
export function validBranch(name: string) {
  return (
    name.length <= 255 &&
    /^[\w.-]+(?:\/[\w.-]+)*$/.test(name) &&
    !name.includes("..") &&
    !name.split("/").includes(".")
  );
}
