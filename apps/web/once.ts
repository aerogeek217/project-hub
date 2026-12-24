/*
 * What Hub tells the owner once, after an update changed something they knew, and what they fold
 * away. Closed, it stays closed on this computer, for every project.
 */
export function wasTold(key: string) {
  try {
    return !!localStorage.getItem(key);
  } catch {
    return false;
  }
}
/** For what the owner folds shut and open again. */
export function untell(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage blocked: nothing was kept.
  }
}
export function tell(key: string) {
  try {
    localStorage.setItem(key, "told");
  } catch {
    // Storage blocked: it stays closed until the page is left.
  }
}
