import { createContext, useEffect, useMemo, useState } from "react";
import type { ServerState } from "../../packages/contracts/joined";
import { askServer } from "./catalog";
import { besideMs, CatchUp, onNews } from "./keepUp";

/** Whether this computer has joined a server, so that agents in the cloud can work on projects. */
export const InCloud = createContext(false);

/**
 * The server that this computer has joined, as the desktop last heard of it (B103). Reading it asks
 * the server for nothing. Undefined in the demo.
 */
export function useServer() {
  const [state, set] = useState<ServerState>();
  useEffect(() => {
    if (!window.portfolio?.server) return;
    let off = () => {};
    const one = new CatchUp({
      read: async () => {
        const next = await askServer({ type: "status" });
        return () => set(next);
      },
      tell: () => {},
      rest: besideMs,
    });
    const stop = () => {
      off();
      one.stop();
    };
    off = onNews(() => one.look());
    one.look();
    return stop;
  }, []);
  return useMemo(() => ({ state, set }), [state]);
}
export type Server = ReturnType<typeof useServer>;
/** The same for what is deep in a page. */
export const ServerNow = createContext<Server | undefined>(undefined);
