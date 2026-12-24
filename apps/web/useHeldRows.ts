import { useMemo, useRef } from "react";

/**
 * A list that somebody is choosing from: its rows stay in their places while `turn` is the same,
 * so that a press or Enter is for the one it was meant for (B141, W21). Each says what is so now,
 * what comes is added at the end, and one that is no longer found stays as it was.
 */
export function useHeldRows<T extends { id: string }>(now: readonly T[], turn: string) {
  const held = useRef<{ turn: string; rows: readonly T[] }>({ turn, rows: [] });
  return useMemo(() => {
    const had = held.current.turn === turn ? held.current.rows : [];
    // Two of the same name are told apart by which comes first.
    const is = new Map<string, T>();
    for (const row of now) {
      let id = row.id;
      while (is.has(id)) id += "+";
      is.set(id, id === row.id ? row : { ...row, id });
    }
    const ids = new Set(had.map((row) => row.id));
    const rows = [
      ...had.map((row) => is.get(row.id) ?? row),
      ...[...is.values()].filter((row) => !ids.has(row.id)),
    ];
    held.current = { turn, rows };
    return rows;
  }, [now, turn]);
}
