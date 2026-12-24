import { useEffect, useState } from "react";
import { onReturn } from "./keepUp";

const tickMs = 15_000;

/** The clock for ages and quiet agents, moved on every 15 seconds. */
export function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), tickMs);
    const off = onReturn(() => setNow(Date.now()));
    return () => {
      clearInterval(timer);
      off();
    };
  }, []);
  return now;
}
