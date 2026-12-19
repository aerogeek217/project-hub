import { createHash, createHmac, randomBytes } from "node:crypto";
import { chmodSync, constants, lstatSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { createConnection, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { hookInputLimit } from "../contracts/approvals";

/**
 * The approval channel (ADR 0036): a Unix socket in Hub's data folder, or a
 * named pipe on Windows, signed both ways with ADR 0009's scheme. The secret
 * is a file only this user can read, written fresh each time the channel
 * opens and removed when it closes, so a stale hook finds nothing.
 */
const secretName = "secret";
const frameLimit = hookInputLimit + 128;

function sign(secret: string, content: string) {
  return createHmac("sha256", secret).update(content).digest("hex");
}
/** Where the channel listens, derived from the folder and secret so only a secret holder finds it. */
export function approvalEndpoint(dir: string, secret: string, platform = process.platform) {
  const hash = createHash("sha256").update(`${dir}\n${secret}`).digest("hex").slice(0, 32);
  if (platform === "win32") return `\\\\.\\pipe\\project-hub-approvals-${hash}`;
  const inside = join(dir, "hook.sock");
  // Socket paths are capped near 104 bytes; past that, the signed /tmp name of ADR 0009.
  return Buffer.byteLength(inside) <= 100 ? inside : `/tmp/project-hub-approvals-${hash}.sock`;
}

function frames(socket: Socket, limit: number, handle: (frame: string) => void) {
  let input = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    input += chunk;
    if (input.length > limit) return socket.destroy();
    const end = input.indexOf("\n");
    if (end >= 0) {
      socket.pause();
      handle(input.slice(0, end));
    }
  });
}

export type ApprovalHandler = (input: unknown, closed: AbortSignal) => Promise<unknown | null>;
/** Open the channel. `handle` answers a verified request, or null to answer nothing. */
export async function openApprovalChannel(dir: string, handle: ApprovalHandler) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(dir, 0o700);
  const secret = randomBytes(32).toString("hex");
  const secretFile = join(dir, secretName);
  rmSync(secretFile, { force: true });
  writeFileSync(secretFile, secret, { flag: "wx", mode: 0o600 });
  const path = approvalEndpoint(dir, secret);
  if (process.platform !== "win32") {
    try {
      if (lstatSync(path).isSocket()) rmSync(path);
    } catch {}
  }
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    const closed = new AbortController();
    socket.on("close", () => {
      sockets.delete(socket);
      closed.abort();
    });
    socket.on("error", () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
    frames(socket, frameLimit, async (frame) => {
      const mac = frame.slice(0, 64);
      const body = frame.slice(64);
      if (mac !== sign(secret, body)) return socket.destroy();
      // A held request waits as long as the hook does.
      socket.setTimeout(0);
      try {
        const answer = await handle(JSON.parse(body), closed.signal);
        if (answer === null || socket.destroyed) return socket.destroy();
        const response = JSON.stringify(answer);
        socket.end(`${sign(secret, mac + response)}${response}\n`);
      } catch {
        socket.destroy();
      }
    });
  });
  server.maxConnections = 32;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, resolve);
  });
  if (process.platform !== "win32") chmodSync(path, 0o600);
  let open_ = true;
  return {
    path,
    close() {
      if (!open_) return;
      open_ = false;
      server.close();
      for (const s of sockets) s.destroy();
      rmSync(secretFile, { force: true });
      if (process.platform !== "win32") rmSync(path, { force: true });
    },
  };
}

/** The secret, when the folder holds one as Hub writes it: a small regular file, never a link. */
async function readSecret(dir: string) {
  const file = join(dir, secretName);
  const info = await lstat(file);
  if (!info.isFile() || info.size !== 64) return null;
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const secret = (await handle.readFile("utf8")).trim();
    return /^[a-f0-9]{64}$/.test(secret) ? secret : null;
  } finally {
    await handle.close();
  }
}

/**
 * The hook's side: send one request and wait for a verified answer. Null when
 * Hub is closed, answers nothing, or anything fails.
 */
export async function askHub(dir: string, input: unknown, timeoutMs: number): Promise<unknown> {
  let secret: string | null;
  try {
    secret = await readSecret(dir);
  } catch {
    return null;
  }
  if (!secret) return null;
  const key = secret;
  return new Promise((resolve) => {
    const body = JSON.stringify(input);
    const mac = sign(key, body);
    const socket = createConnection(approvalEndpoint(dir, key));
    const timer = setTimeout(() => socket.destroy(), timeoutMs);
    let answer: unknown = null;
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      clearTimeout(timer);
      resolve(answer);
    });
    socket.on("connect", () => socket.write(`${mac}${body}\n`));
    frames(socket, 64 * 1024, (frame) => {
      const response = frame.slice(64);
      try {
        if (frame.slice(0, 64) === sign(key, mac + response)) answer = JSON.parse(response);
      } catch {
        answer = null;
      }
      socket.destroy();
    });
  });
}
