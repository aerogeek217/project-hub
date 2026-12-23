import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { askedFor, type LinkRefusal } from "../core/issueLink";

/**
 * Hub's own web address on this computer, for links from a chat (B128, ADR 0066). It answers
 * only on loopback, tells nothing about the catalog, and keeps and logs nothing. SECURITY.md,
 * Links from a chat, says who can reach it and what they can do.
 */

const style =
  ":root{color-scheme:light dark}body{margin:18vh auto;max-width:32em;padding:0 20px;font:17px/1.5 system-ui,sans-serif;text-align:center}";
const hash = createHash("sha256").update(style).digest("base64");
const page = (text: string) =>
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Project Hub</title><style>${style}</style></head><body><p>${text}</p></body></html>`;
/** The same for every key, whether or not anything has it. */
const opening = (key: string) => page(`Hub is opening ${key}. You can close this tab.`);
const refusals: Record<LinkRefusal, { status: number; text: string }> = {
  nothing: { status: 404, text: "There is nothing here." },
  web: {
    status: 403,
    text: "Hub opens links from other programs, not from web pages. Search for the issue in Hub instead.",
  },
  unsure: {
    status: 403,
    text: page(
      "Hub can't open this link, because this browser doesn't say where it was clicked. A newer version may. You can search for the issue in Hub instead.",
    ),
  },
};
const headers = {
  "Content-Security-Policy": `default-src 'none'; style-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  // A web page that asks anyway hears nothing back, not even that Hub is there.
  "Cross-Origin-Resource-Policy": "same-origin",
  Connection: "close",
};

/** As large as other servers take, since the cookies of every server on localhost come along. */
const headerBytes = 16 * 1024;
/** How long a connection may last in all, whatever it sends. */
const connectionMs = 5000;
const connectionsMost = 8;
/** The shortest time between two links that open. */
const pauseMs = 1000;

export type LinkServer = {
  port: number;
  /** Ends every connection too, and is done once the port is free. */
  close(): Promise<void>;
};

/**
 * Listens on 127.0.0.1, and on ::1 where there is one, since a browser may try that first for
 * localhost. Rejects when another program has the port on either. `open` gets a key that has been
 * checked, once its page is sent. What goes wrong here ends at the connection.
 */
export async function listenForLinks({
  port: wanted,
  open,
  now = Date.now,
  lasts = connectionMs,
}: {
  port: number;
  open: (key: string) => void;
  now?: () => number;
  lasts?: number;
}): Promise<LinkServer> {
  const servers: Server[] = [];
  const sockets = new Set<Socket>();
  let last = Number.NEGATIVE_INFINITY;
  let closed = false;

  async function listen(host: string, port: number) {
    const server = createServer({ maxHeaderSize: headerBytes }, (request, response) => {
      try {
        const { method, url: path, headersDistinct } = request;
        const asked = askedFor(
          { method, path, headers: headersDistinct },
          (server.address() as AddressInfo).port,
        );
        const answer = (status: number, text: string) => {
          const type = text.startsWith("<") ? "text/html" : "text/plain";
          response.writeHead(status, {
            ...headers,
            "Content-Type": `${type}; charset=utf-8`,
            "Content-Length": Buffer.byteLength(text),
          });
          response.end(text);
        };
        if ("refused" in asked) {
          const { status, text } = refusals[asked.refused];
          return answer(status, text);
        }
        // A clock that was set back doesn't hold links up either.
        if (Math.abs(now() - last) < pauseMs)
          return answer(
            429,
            "Hub has just opened a link. Wait a second, then open this one again.",
          );
        last = now();
        response.once("finish", () => {
          if (closed) return;
          try {
            open(asked.key);
          } catch {
            // The link doesn't open. Nothing else of Hub hears of it.
          }
        });
        answer(200, opening(asked.key));
      } catch {
        request.socket.destroy();
      }
    });
    server.maxConnections = connectionsMost;
    server.on("connection", (socket) => {
      sockets.add(socket);
      const over = setTimeout(() => socket.destroy(), lasts).unref();
      socket.on("error", () => socket.destroy());
      socket.on("close", () => {
        clearTimeout(over);
        sockets.delete(socket);
      });
    });
    // What isn't HTTP gets no answer, such as a browser that tries https first.
    server.on("clientError", (_error, socket) => socket.destroy());
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen({ host, port, ipv6Only: true }, () => {
        server.off("error", reject);
        resolve();
      });
    });
    server.on("error", () => {});
    servers.push(server);
    return (server.address() as AddressInfo).port;
  }
  async function close() {
    closed = true;
    const ended = servers.map((server) => new Promise((done) => server.close(done)));
    for (const socket of sockets) socket.destroy();
    await Promise.all(ended);
  }

  const port = await listen("127.0.0.1", wanted);
  try {
    await listen("::1", port);
  } catch (error) {
    // A computer without IPv6 has no such address. Another program there would get the links.
    if (["EADDRINUSE", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) {
      await close();
      throw error;
    }
  }
  return { port, close };
}
