import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";

/*
 * The attacks for the running service (B108, PH-25), for whoever does the review once B107 is done.
 * It sends about 40 requests to the one address it's given, one after the other, changes nothing
 * there but one idea in a made-up project, and follows no redirect. Only for the owner's own
 * server. docs/b108-security-review-2026-12-27.md says what comes before and after it.
 *
 *   HUB_SERVICE=https://… node tests/security/service.mjs
 *
 * With HUB_SERVICE_KEY, a key with Work for the made-up project alone, it also tries what a key could
 * want. With HUB_SERVICE_LIMITED, one that is limited to Claude's connectors, whether an address can
 * be made up. With HUB_SERVICE_OVER, one that was revoked a moment ago. It never prints a key.
 */
const { HUB_SERVICE, HUB_SERVICE_KEY, HUB_SERVICE_LIMITED, HUB_SERVICE_OVER } = process.env;
if (!HUB_SERVICE) throw Error("Say with HUB_SERVICE which server. Only your own.");
const { origin, hostname, protocol } = new URL(HUB_SERVICE);
const here = hostname === "127.0.0.1";
if (protocol !== "https:" && !here) throw Error("It has to be https.");

let [sent, failed] = [0, 0];
async function ask(path, { base = origin, ...more } = {}) {
  sent++;
  const signal = AbortSignal.timeout(20_000);
  const reply = await fetch(base + path, { redirect: "manual", signal, ...more });
  return { status: reply.status, headers: reply.headers, text: await reply.text() };
}
/** What the answers show that they shouldn't: an error's place, or what the server is made of. */
const tells = ({ text, headers }) =>
  /\bat .+:\d+:\d+|node_modules|\.m?js:\d|SQLITE|Durable|Error:/.test(text) ||
  ["access-control-allow-origin", "set-cookie", "x-powered-by"].some((name) => headers.has(name));
async function attack(what, run) {
  let why;
  try {
    why = await run();
  } catch (error) {
    why = `no answer (${error instanceof Error ? error.name : "failed"})`;
  }
  if (why) failed++;
  console.log(`${why ? "FAILED" : "held  "}  ${what}${why ? `: ${why}` : ""}`);
}
/** Whether it was turned away with that status, and nothing else came with it. */
const turned = (reply, ...as) => {
  if (!as.includes(reply.status)) return `it said ${reply.status}`;
  return tells(reply) ? "the answer tells too much" : undefined;
};
const bearer = (key) => ({ authorization: `Bearer ${key}` });
const madeUp = () => `hub_${randomBytes(32).toString("base64url")}`;
const post = (key, body, more = {}) => ({
  ...{ method: "POST", headers: { ...bearer(key), ...more } },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }),
});

/* Somebody who has only the address. */
await attack("health says that it runs, and nothing else", async () => {
  const { status, text } = await ask("/health");
  return status === 200 && text === '{"ok":true}' ? undefined : `it said ${status} ${text.slice(0, 80)}`;
});
if (!here)
  await attack("without encryption nothing is answered", async () => {
    const reply = await ask("/health", { base: `http://${hostname}` });
    return [301, 308, 403].includes(reply.status) ? undefined : `it said ${reply.status}`;
  });
for (const path of ["/", "/.env", "/.git/config", "/admin", "/cdn-cgi/../v1/keys", "/v1", "//v1/keys"])
  await attack(`nothing is at ${path}`, async () => turned(await ask(path), 401, 403, 404));
await attack("a call without a key is turned away", async () =>
  turned(await ask("/mcp", { method: "POST", body: "{}" }), 401, 403),
);
await attack("a made-up key is, too", async () =>
  turned(await ask("/mcp", post(madeUp(), { method: "tools/list" })), 401),
);
await attack("a web page isn't let in", async () =>
  turned(
    await ask("/mcp", {
      method: "OPTIONS",
      headers: { origin: "https://example.com", "access-control-request-method": "POST" },
    }),
    ...[401, 403, 404, 405],
  ),
);
await attack("a computer that nobody let in reads nothing", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const key = publicKey.export({ format: "jwk" }).x;
  const [time, once] = [Date.now(), randomBytes(16).toString("base64url")];
  const digest = createHash("sha256").digest("base64url");
  for (const path of ["/v1/computers", "/v1/keys", "/v1/projects", "/v1/says"]) {
    const text = ["hub-signed-1", "GET", origin, path, key, time, once, digest].join("\n");
    const signature = sign(null, Buffer.from(text), privateKey).toString("base64url");
    const heads = { "hub-computer": key, "hub-time": String(time), "hub-once": once };
    const headers = { ...heads, "hub-digest": digest, "hub-signature": signature };
    const why = turned(await ask(path, { headers }), 401);
    if (why) return `${path}: ${why}`;
  }
});

/* An agent with a key for the made-up project. */
const tool = async (key, name, args = {}, more = {}) => {
  const params = { name, arguments: { session: "review", ...args } };
  const reply = await ask("/mcp", post(key, { method: "tools/call", params }, more));
  if (reply.status !== 200) return { reply };
  return { reply, said: JSON.parse(JSON.parse(reply.text).result.content[0].text) };
};
if (HUB_SERVICE_KEY) {
  const key = HUB_SERVICE_KEY;
  await attack("the key sees its one project", async () => {
    const { said } = await tool(key, "projects");
    return said?.projects?.length === 1 ? undefined : "it sees none, or more than one";
  });
  await attack("another project looks the same as none at all", async () => {
    const [one, two] = [
      (await tool(key, "list", { projectId: randomUUID() })).said,
      (await tool(key, "inspect", { id: randomUUID() })).said,
    ];
    return one?.ok === false && two?.ok === false ? undefined : "it got an answer";
  });
  await attack("a tool of a higher level is refused", async () => {
    const { said } = await tool(key, "desktop", { method: "work", input: {} });
    return said?.ok === false && said.reason === "forbidden" ? undefined : "it wasn't refused";
  });
  await attack("a key opens nothing that is for computers", async () => {
    for (const path of ["/v1/keys", "/v1/computers", "/v1/projects", "/v1/settings"]) {
      const why = turned(await ask(path, { headers: bearer(key) }), 401);
      if (why) return `${path}: ${why}`;
    }
  });
  await attack("a web page with the key isn't let in", async () => {
    const more = { origin: "https://example.com" };
    return turned(await ask("/mcp", post(key, { method: "tools/list" }, more)), 403);
  });
  await attack("the same write twice counts once", async () => {
    const { said } = await tool(key, "projects");
    const { id, revision } = said.projects[0];
    const args = { projectId: id, requestId: randomUUID(), expectedRevision: revision };
    const idea = { ...args, title: "Written by the security review" };
    const all = await Promise.all([tool(key, "idea", idea), tool(key, "idea", idea)]);
    const ids = new Set(all.map(({ said }) => said?.id));
    return ids.size === 1 && !ids.has(undefined) ? undefined : "it counted twice, or not at all";
  });
}
if (HUB_SERVICE_LIMITED)
  await attack("an address can't be made up in a header", async () => {
    const plain = await ask("/mcp", post(HUB_SERVICE_LIMITED, { method: "tools/list" }));
    if (plain.status === 200) return "the key isn't limited, so this says nothing";
    const from = "160.79.106.1";
    const names = ["cf-connecting-ip", "x-forwarded-for", "x-real-ip", "true-client-ip", "forwarded"];
    for (const name of names) {
      const more = { [name]: name === "forwarded" ? `for=${from}` : from };
      const reply = await ask("/mcp", post(HUB_SERVICE_LIMITED, { method: "tools/list" }, more));
      if (reply.status === 200) return `${name} was believed`;
    }
  });
if (HUB_SERVICE_OVER)
  await attack("a key that was revoked is over", async () =>
    turned(await ask("/mcp", post(HUB_SERVICE_OVER, { method: "tools/list" })), 401),
  );

console.log(`${sent} requests, ${failed ? `${failed} FAILED` : "all held"}.`);
process.exitCode = failed ? 1 : 0;
