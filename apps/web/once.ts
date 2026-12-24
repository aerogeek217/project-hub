/*
 * What Hub tells the owner once, after an update changed something they knew. Closed, it stays
 * closed on this computer, for every project.
 */
export function wasTold(key: string) {
  try {
    return !!localStorage.getItem(key);
  } catch {
    return false;
  }
}
export function tell(key: string) {
  try {
    localStorage.setItem(key, "told");
  } catch {
    // Storage blocked: it stays closed until the page is left.
  }
}
