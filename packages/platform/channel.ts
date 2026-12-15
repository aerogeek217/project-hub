import { createHash, createHmac, randomBytes } from "node:crypto";
import { createConnection, createServer, type Socket } from "node:net";

function endpoint(secret: string) {
  const hash = createHash("sha256").update(secret).digest("hex").slice(0, 40);
  return process.platform === "win32"
    ? `\\\\.\\pipe\\project-hub-${hash}`
    : `/tmp/project-hub-${hash}.sock`;
}
function sign(secret: string, content: string) {
  return createHmac("sha256", secret).update(content).digest("hex");
}
function receive(socket: Socket, handle: (message: string) => void, response = false) {
  let input = "";
  socket.setEncoding("utf8");
  socket.setTimeout(response ? 900000 : 5000, () => socket.destroy());
  socket.on("data", (chunk) => {
    input += chunk;
    if (input.length > (response ? 32 * 1024 * 1024 : 2 * 1024 * 1024)) return socket.destroy();
    if (input.includes("\n")) {
      socket.pause();
      handle(input.split("\n", 1)[0] ?? "");
    }
  });
}
export async function listen(
  handle: (input: unknown, authorize: () => void) => Promise<unknown> | unknown,
  expires?: number,
  now = Date.now,
) {
  const secret = randomBytes(32).toString("hex");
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
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(endpoint(secret), resolve);
  });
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
export function callOwner(secret: string | undefined, input: unknown): Promise<unknown> {
  const denied = { ok: false, reason: "unavailable" };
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
    );
  });
}
