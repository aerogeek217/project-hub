/**
 * Path comparison rules per platform (ADR 0034). Pure: the platform is passed
 * in, so every rule is tested on every runner. Paths are already validated:
 * absolute, with the platform's separator and no `.` or `..` parts.
 */

/** Windows and macOS volumes are case-insensitive by default; macOS also normalizes Unicode. */
export function foldPath(path: string, platform: string) {
  if (platform === "darwin") return path.normalize("NFC").toLowerCase();
  return platform === "win32" ? path.toLowerCase() : path;
}

export function separator(platform: string) {
  return platform === "win32" ? "\\" : "/";
}

/** Folded, with no trailing separator except at a root. */
export function normalizeFolder(path: string, platform: string) {
  const win = platform === "win32";
  let p = win ? path.replaceAll("/", "\\") : path;
  const root = win ? /^[a-z]:\\$/i : /^\/$/;
  while (p.length > 1 && !root.test(p) && p.endsWith(separator(platform))) p = p.slice(0, -1);
  return foldPath(p, platform);
}

/** True when `child` is `parent` or lies inside it. */
export function within(child: string, parent: string, platform: string) {
  const c = normalizeFolder(child, platform);
  const p = normalizeFolder(parent, platform);
  const sep = separator(platform);
  return c === p || c.startsWith(p.endsWith(sep) ? p : p + sep);
}

export function overlaps(a: string, b: string, platform: string) {
  return within(a, b, platform) || within(b, a, platform);
}

/** True when two paths name the same folder under the platform's rules for case and Unicode. */
export function samePath(a: string, b: string, platform: string) {
  return normalizeFolder(a, platform) === normalizeFolder(b, platform);
}

/** A whole volume: `C:\`, `/`, or a mounted macOS volume such as `/Volumes/Archive`. */
export function isVolumeRoot(path: string, platform: string) {
  const p = normalizeFolder(path, platform);
  if (platform === "win32") return /^[a-z]:\\$/.test(p);
  return p === "/" || (platform === "darwin" && /^\/volumes\/[^/]+$/.test(p));
}

const macSystem = [
  "/System",
  "/Library",
  "/Applications",
  "/usr",
  "/bin",
  "/sbin",
  "/private",
  "/etc",
  "/var",
  "/opt",
  "/cores",
];
/** Locations a folder move must never touch. */
export function systemRoots(platform: string, env: Record<string, string | undefined>) {
  if (platform === "win32")
    return [env.SystemRoot, env.ProgramFiles, env["ProgramFiles(x86)"]].filter(
      (path): path is string => !!path,
    );
  return platform === "darwin" ? macSystem : [];
}
