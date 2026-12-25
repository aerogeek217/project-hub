import { createHash, createHmac, randomBytes } from "node:crypto";
import { unlink } from "node:fs/promises";
import { createConnection, createServer, type Server, type Socket } from "node:net";

function endpoint(secret: string) {
  const hash = createHash("sha256").update(secret).digest("hex").slice(0, 40);
  return process.platform === "win32"
    ? `\\\\.\\pipe\\project-hub-${hash}`
    : `/tmp/project-hub-${hash}.sock`;
}
function sign(secret: string, content: string) {
  return createHmac("sha256", secret).update(content).digest("hex");
}
/** How long a client waits for an answer: Hub may be waiting for the owner. */
const answerMs = 900_000;
function receive(
  socket: Socket,
  handle: (message: string) => void,
  response = false,
  within = response ? answerMs : 5000,
) {
  let input = "";
  socket.setEncoding("utf8");
  socket.setTimeout(within, () => socket.destroy());
  socket.on("data", (chunk) => {
    input += chunk;
    if (input.length > (response ? 32 * 1024 * 1024 : 2 * 1024 * 1024)) return socket.destroy();
    if (input.includes("\n")) {
      socket.pause();
      handle(input.split("\n", 1)[0] ?? "");
    }
  });
}
/** True when something answers at a socket path; false when it is a leftover file. */
function answers(path: string) {
  return new Promise<boolean>((resolve) => {
    const probe = createConnection(path);
    probe.once("connect", () => {
      probe.destroy();
      resolve(true);
    });
    probe.once("error", () => resolve(false));
  });
}
/**
 * Listen at the secret's endpoint. A remembered secret (ADR 0038) reuses its
 * endpoint after a restart, so a socket file a crash left behind is removed
 * when nothing answers there.
 */
async function bind(server: Server, path: string, reuse: boolean) {
  const attempt = () =>
    new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(path, () => {
        server.off("error", reject);
        resolve();
      });
    });
  try {
    await attempt();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (!reuse || process.platform === "win32" || code !== "EADDRINUSE" || (await answers(path)))
      throw error;
    await unlink(path);
    await attempt();
  }
}
export async function listen(
  handle: (input: unknown, authorize: () => void) => Promise<unknown> | unknown,
  expires?: number,
  now = Date.now,
  remembered?: string,
) {
  if (remembered !== undefined && !/^[a-f0-9]{64}$/.test(remembered)) throw Error("Invalid secret");
  const secret = remembered ?? randomBytes(32).toString("hex");
  let revoked = false;
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    const authorize = () => {
      if (revoked || socket.destroyed || (expires !== undefined && now() >= expires))
        throw Error("Inactive grant");
    };
    receive(socket, async (frame) => {
      const mac = frame.slice(0, 64),
        request = frame.slice(64);
      if (mac !== sign(secret, request)) return socket.destroy();
      socket.setTimeout(0);
      try {
        authorize();
        const result = await handle(JSON.parse(request), authorize);
        authorize();
        const response = JSON.stringify(result);
        socket.end(`${sign(secret, mac + response) + response}\n`);
      } catch {
        socket.destroy();
      }
    });
  });
  server.maxConnections = 16;
  await bind(server, endpoint(secret), remembered !== undefined);
  function close() {
    if (revoked) return;
    revoked = true;
    clearTimeout(timer);
    server.close();
    for (const socket of sockets) socket.destroy();
  }
  const timer =
    expires === undefined ? undefined : setTimeout(close, Math.max(0, expires - now())).unref();
  return { secret, close };
}
/** The answer when Hub gives none: it's closed, the access has ended, or the connection broke. */
export const unreached = { ok: false, reason: "unavailable" } as const;
export function callOwner(
  secret: string | undefined,
  input: unknown,
  within = answerMs,
): Promise<unknown> {
  const denied = unreached;
  return new Promise((resolve) => {
    if (!secret || !/^[a-f0-9]{64}$/.test(secret)) return resolve(denied);
    const socket = createConnection(endpoint(secret));
    const request = JSON.stringify(input);
    const mac = sign(secret, request);

    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      resolve(denied);
    });
    socket.on("connect", () => socket.write(`${mac + request}\n`));
    receive(
      socket,
      (frame) => {
        const response = frame.slice(64);
        try {
          if (frame.slice(0, 64) === sign(secret, mac + response)) resolve(JSON.parse(response));
        } catch {
          resolve(denied);
        }
        socket.destroy();
      },
      true,
      within,
    );
  });
}
