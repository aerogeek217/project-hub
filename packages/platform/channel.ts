import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { createConnection, createServer, type Socket } from "node:net";
import type { Permission } from "../contracts/clients";
import { dispatch, type Owner } from "../core/clients";

function endpoint(secret: string) {
  const hash = createHash("sha256").update(secret).digest("hex").slice(0, 40);
  return process.platform === "win32"
    ? `\\\\.\\pipe\\project-hub-${hash}`
    : `/tmp/project-hub-${hash}.sock`;
}
function sign(secret: string, content: string) {
  return createHmac("sha256", secret).update(content).digest("hex");
}
function receive(socket: Socket, handle: (message: string) => void) {
  let input = "";
  socket.setEncoding("utf8");
  socket.setTimeout(5000, () => socket.destroy());
  socket.on("data", (chunk) => {
    input += chunk;
    if (input.length > 131072) return socket.destroy();
    if (input.includes("\n")) {
      socket.pause();
      handle(input.split("\n", 1)[0] ?? "");
    }
  });
}
export async function openChannel(owner: Owner, projectId: string, write: boolean, now = Date.now) {
  const secret = randomBytes(32).toString("hex");
  const client = randomUUID();
  const info: Permission = { projectId, write, expires: now() + 3600000 };
  let revoked = false;
  const server = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    receive(socket, (frame) => {
      const mac = frame.slice(0, 64),
        request = frame.slice(64);
      if (revoked || now() >= info.expires || mac !== sign(secret, request))
        return socket.destroy();
      try {
        const response = JSON.stringify(
          dispatch(owner, { projectId, client, write }, JSON.parse(request)),
        );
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
  }
  const timer = setTimeout(close, 3600000);
  timer.unref();
  return { secret, info, close };
}
export function callOwner(secret: string | undefined, input: unknown): Promise<unknown> {
  const denied = { ok: false, reason: "unavailable" };
  return new Promise((resolve) => {
    if (!secret || !/^[a-f0-9]{64}$/.test(secret)) return resolve(denied);
    const socket = createConnection(endpoint(secret));
    const request = JSON.stringify(input);
    const mac = sign(secret, request);
    const deadline = setTimeout(() => socket.destroy(), 5000);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      clearTimeout(deadline);
      resolve(denied);
    });
    socket.on("connect", () => socket.write(`${mac + request}\n`));
    receive(socket, (frame) => {
      const response = frame.slice(64);
      try {
        if (frame.slice(0, 64) === sign(secret, mac + response)) resolve(JSON.parse(response));
      } catch {
        resolve(denied);
      }
      socket.destroy();
    });
  });
}
