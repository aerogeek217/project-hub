import { z } from "zod";
import { type Order, orders } from "../../packages/core/projectsPage";

/*
 * How the cards on Projects are sorted, and the order the owner gave them by hand (B235). It is only
 * about how the page looks, so this computer keeps it, and never the store.
 */
const key = "hub.projects.v1";
const stored = z.object({
  order: z.enum(Object.keys(orders) as [Order, ...Order[]]).catch("waits"),
  own: z.string().array().catch([]),
});
export type Sort = { order: Order; own: readonly string[] };

export function keptSort(): Sort {
  try {
    return stored.parse(JSON.parse(localStorage.getItem(key) ?? "{}"));
  } catch {
    return stored.parse({});
  }
}
export function keepSort(sort: Sort) {
  try {
    localStorage.setItem(key, JSON.stringify(sort));
  } catch {
    // Storage is full or blocked: it lasts until the window closes.
  }
}
