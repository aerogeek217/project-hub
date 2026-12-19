import { request } from "node:http";
import { harnessLimit, harnessTimeoutMs } from "../contracts/harness";

/** Why a read of the harness source failed, as the Agents view words it. */
export type HarnessFailure = "absent" | "slow" | "oversized" | "invalid";
export class HarnessUnavailable extends Error {
  constructor(readonly reason: HarnessFailure) {
    super(reason);
  }
}

/**
 * GET one JSON route from a fixed loopback address (ADR 0028). Sends no body,
 * cookies or catalog data, follows no redirect and reads at most `limit` bytes.
 */
export function getJson(
  port: number,
  path: "/api/health" | "/api/sessions",
  { timeoutMs = harnessTimeoutMs, limit = harnessLimit } = {},
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (reason: HarnessFailure) => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(new HarnessUnavailable(reason));
    };
    const timer = setTimeout(() => fail("slow"), timeoutMs);
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "GET",
        agent: false,
        headers: { Host: `127.0.0.1:${port}`, Accept: "application/json" },
      },
      (res) => {
        const type = String(res.headers["content-type"] ?? "");
        if (res.statusCode !== 200 || !type.startsWith("application/json")) {
          res.resume();
          return fail("invalid");
        }
        if (Number(res.headers["content-length"] ?? 0) > limit) return fail("oversized");
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > limit) return fail("oversized");
          chunks.push(chunk);
        });
        res.on("error", () => fail("absent"));
        res.on("end", () => {
          if (settled) return;
          clearTimeout(timer);
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            settled = true;
            resolve(body);
          } catch {
            fail("invalid");
          }
        });
      },
    );
    req.on("error", () => {
      clearTimeout(timer);
      fail("absent");
    });
    req.on("close", () => clearTimeout(timer));
    req.end();
  });
}
