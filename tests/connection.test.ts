import { expect, test } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { release, toolsLevel } from "../packages/contracts/clients";
import { commandClient } from "../packages/contracts/news";
import {
  connectHosts,
  connectionOf,
  connectionWords,
  connectSteps,
  hostNamed,
} from "../packages/core/connect";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";

/* Whether the connection of an agent is up to date, and how to put it right (PH-124). */
test("Hub says which connections are older than it is, until they were restarted", async () => {
  const store = await openCatalog(":memory:");
  let now = Date.parse("2026-12-29T12:00:00Z");
  const sessions = new Sessions(
    store,
    async () => ({ ok: true }),
    () => now,
  );
  try {
    const { secret } = await sessions.open({ type: "session", name: "Builder" });
    const call = async (session: string | undefined, client?: object) => {
      now += 1000;
      return callOwner(secret, {
        ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation: "projects", payload: {} },
        ...(session ? { session } : {}),
        ...(client ? { client } : {}),
      });
    };
    const is = () => {
      const [grant] = sessions.status().grants;
      return grant && connectionOf(grant);
    };
    const old = { version: release, tools: toolsLevel - 1 };
    const fresh = { version: release, tools: toolsLevel };
    expect(is()).toBe("waiting");
    await call("one", fresh);
    expect(is()).toBe("current");
    await call("two", old);
    expect(is()).toBe("old");
    // A command that ends a wait is a program of its own, and not what the agent is connected with.
    await call("two", commandClient);
    expect(is()).toBe("old");
    // The chat goes on after a restart of its app, under the same name.
    await call("two", fresh);
    expect(is()).toBe("current");
    // Another chat begins after the restart, and the one from before is silent.
    await call("two", old);
    expect(is()).toBe("old");
    await call("three", fresh);
    expect(is()).toBe("current");
    // It wasn't restarted after all.
    await call("two", old);
    expect(is()).toBe("old");
    // One from before B71 says nothing of itself.
    await call(undefined, fresh);
    await call(undefined);
    expect(is()).toBe("old");
  } finally {
    sessions.close();
    store.close();
  }
});

test("a connection that hasn't been used since Hub opened is unknown, and each state has words", () => {
  expect(connectionOf({ last: 1 })).toBe("unknown");
  expect(connectionOf({})).toBe("waiting");
  expect(new Set(Object.values(connectionWords)).size).toBe(4);
});

test("the steps for an app say how to add Hub, and how to replace what is there", () => {
  const all = (...of: Parameters<typeof connectSteps>) => connectSteps(...of).join("\n");
  expect(all("codex", "app", { windows: true })).toContain("%USERPROFILE%\\.codex\\config.toml");
  expect(all("codex", "app", { update: true })).toContain("[mcp_servers.project-hub.env]");
  expect(all("claude-code", "app", { update: true })).toContain(
    "claude mcp remove project-hub --scope user",
  );
  expect(all("claude-code", "folder", { update: true })).toContain("--scope local");
  expect(all("claude", "app", { update: true })).toContain("only once");
  expect(all("claude", "app")).toContain("add only the project-hub part");
  expect(connectHosts.map(({ name }) => hostNamed(`My ${name.toLowerCase()} 2`))).toEqual(
    connectHosts.map(({ id }) => id),
  );
  expect(hostNamed("Builder")).toBeUndefined();
});
