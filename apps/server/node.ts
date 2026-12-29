import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PassThrough, Readable } from "node:stream";
import { AccessStore } from "./access";
import { counter } from "./counter";
import { type Asks, doorOf } from "./door";
import { limits } from "./limits";
import { PictureStore } from "./pictures";
import { ProjectStore } from "./project";
import { type Host, serve } from "./serve";
import type { Row, Storage } from "./storage";

/*
 * The server on Node: its storage and its way in, and the only file that knows Node's SQLite and its
 * files. The tests run on it, and it is the way to a host that gives a disk, such as Render
 * (ADR 0090). Such a host puts HTTPS in front, so this listens on its own computer unless told
 * otherwise.
 */
const bytes =
  "SELECT (page_count-freelist_count)*page_size AS n FROM pragma_page_count,pragma_freelist_count,pragma_page_size";
/** `anew` gives an empty database in place of this one, of which it leaves nothing. */
export function storageOf(first: DatabaseSync, anew = emptied): Storage {
  const used = { read: 0, written: 0 };
  let db = first;
  let count = counter(db);
  return {
    used,
    get size() {
      return Number(db.prepare(bytes).get()?.n);
    },
    empties() {
      db = anew(db);
      count = counter(db);
    },
    run(sql, ...values) {
      const statement = db.prepare(sql);
      const gives = statement.columns().length > 0;
      const all = gives ? (statement.all(...values) as Row[]) : [];
      const changes = gives ? 0 : Number(statement.run(...values).changes);
      const { read, written } = count(sql, all.length, changes);
      used.read += read;
      used.written += written;
      return all;
    },
    once(write) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const done = write();
        db.exec("COMMIT");
        return done;
      } catch (error) {
        // SQLite has taken it back itself after some errors, such as a full disk.
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

/** For a database that isn't in a file: without its tables, and without the room that they had. */
function emptied(db: DatabaseSync) {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all();
  for (const { name } of tables) db.exec(`DROP TABLE "${name}"`);
  db.exec("VACUUM");
  return db;
}

/** The stores in a folder: one file for access, and two for each project. `setup` as in AccessStore. */
export function storesIn(folder: string, setup?: string) {
  for (const name of ["projects", "pictures"]) mkdirSync(join(folder, name), { recursive: true });
  const files = new Set<DatabaseSync>();
  const open = (path: string) => {
    const db = new DatabaseSync(path);
    files.add(db);
    // Only one server at a time has these files, since each keeps what it read in memory. What is
    // deleted in one is overwritten, so that nothing of it can be read there.
    db.exec(
      "PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000; PRAGMA secure_delete=ON",
    );
    return db;
  };
  /** The same file, begun anew after it was deleted. */
  const anew = (path: string) => (db: DatabaseSync) => {
    db.close();
    files.delete(db);
    for (const end of ["", "-wal", "-shm"]) rmSync(path + end, { force: true });
    return open(path);
  };
  const close = () => {
    for (const db of files) db.close();
  };
  const first = () => {
    try {
      return new AccessStore(storageOf(open(join(folder, "access.sqlite"))), setup);
    } catch (error) {
      // Another server has these files. Nothing stays open here, or Windows wouldn't let go of them.
      close();
      throw error;
    }
  };
  const access = first();
  /** Opens each file once. An ID can be any text, so its hash is the name of the file. */
  const kept = <T>(kind: string, make: (at: Storage, id: string) => T) => {
    const all = new Map<string, T>();
    return (id: string): T => {
      const had = all.get(id);
      if (had) return had;
      const name = `${createHash("sha256").update(id).digest("hex")}.sqlite`;
      const path = join(folder, kind, name);
      const store = make(storageOf(open(path), anew(path)), id);
      all.set(id, store);
      return store;
    };
  };
  return {
    access,
    project: kept("projects", (at, id) => new ProjectStore(at, id)),
    pictures: kept("pictures", (at) => new PictureStore(at)),
    close,
  };
}

/** What was sent. Whoever stops reading it doesn't end the connection with that. */
function bodyOf(from: IncomingMessage) {
  const body = from.pipe(new PassThrough());
  from.once("close", () => body.writableEnded || body.destroy(new Error("cut off")));
  return body;
}
/**
 * Throws away for a moment what still comes. If the connection ended at once instead, the other side
 * could lose the answer, as on Windows, where it then only hears that the connection was reset.
 */
function throwsAway(from: IncomingMessage): Promise<void> {
  return new Promise((done) => {
    let left = limits.unread.most;
    const ends = () => {
      clearTimeout(timer);
      done();
    };
    const timer = setTimeout(ends, limits.unread.arrives);
    from.unpipe();
    from.on("data", (part: Buffer) => {
      left -= part.length;
      if (left < 0) ends();
    });
    from.once("end", ends).once("close", ends).resume();
  });
}
/**
 * Answers on a port until it is closed. `address` is how computers reach it, when something with HTTPS
 * is in front. They sign it, so it's said here and never taken from what a request says. `behind` is
 * the header in which that something says where a request came from. Without it, it's whoever
 * connected here.
 */
export async function listen(
  stores: Pick<ReturnType<typeof storesIn>, "access" | "project" | "pictures">,
  {
    port,
    host = "127.0.0.1",
    address,
    behind,
  }: { port: number; host?: string; address?: string; behind?: string },
) {
  let reached = address ?? "";
  const { keys, computers } = stores.access;
  const asked: Asks = {
    isIn: (computer) => computers.isIn(computer),
    spend: (...said) => keys.spend(...said),
  };
  const to: Host = {
    access: stores.access,
    ...{ keys, computers, desk: stores.access.desk },
    news: (...said) => stores.access.news(...said),
    project: (id) => doorOf(stores.project(id), asked),
    pictures: (id) => stores.pictures(id),
    failed: (error) => console.error(error instanceof Error ? error.name : "failed"),
  };
  const server = createServer(async (from, answer) => {
    const { method = "GET", url = "/" } = from;
    const headers = new Headers();
    for (const [name, value] of Object.entries(from.headers))
      if (value !== undefined) headers.set(name, String(value));
    const has = method !== "GET" && method !== "HEAD";
    try {
      const request = new Request(new URL(reached + url), {
        ...{ method, headers },
        ...(has ? { body: Readable.toWeb(bodyOf(from)) as ReadableStream, duplex: "half" } : {}),
      } as RequestInit);
      // The last one in the header is from what is in front. Anybody can write those before it.
      const by = behind
        ? headers.get(behind)?.split(",").at(-1)?.trim()
        : from.socket.remoteAddress;
      const reply = await serve(request, to, Date.now(), by);
      const said = Buffer.from(await reply.arrayBuffer());
      const heads = Object.fromEntries(reply.headers);
      if (!has || from.complete) return void answer.writeHead(reply.status, heads).end(said);
      // What is still on its way was too much, and nobody reads it, so the connection ends after it.
      const length = { "content-length": said.length, connection: "close" };
      answer.writeHead(reply.status, { ...heads, ...length }).write(said);
      await throwsAway(from);
      answer.end(() => from.destroy());
    } catch {
      if (!answer.headersSent) answer.writeHead(400);
      answer.end();
    }
  });
  await new Promise<void>((done, failed) => {
    server.once("error", failed);
    server.listen(port, host, done);
  });
  const at = server.address();
  const url = `http://${host}:${typeof at === "object" && at ? at.port : port}`;
  reached ||= url;
  return {
    url,
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}
