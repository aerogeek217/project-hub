/** The sync service a folder sits in, by the folder names those services use, for the warning. */
export function syncedService(path: string): string | null {
  const p = path.replace(/\\/g, "/");
  if (/\/Library\/Mobile Documents\//.test(p) || /\/iCloud ?Drive(\/|$)/i.test(p))
    return "iCloud Drive";
  if (/\/OneDrive( - [^/]+)?(\/|$)/i.test(p)) return "OneDrive";
  if (/\/Dropbox(\/|$)/i.test(p) || /\/Library\/CloudStorage\/Dropbox/i.test(p)) return "Dropbox";
  if (
    /\/Google ?Drive(\/|$)/i.test(p) ||
    /\/Library\/CloudStorage\/GoogleDrive/i.test(p) ||
    /\/My Drive(\/|$)/.test(p)
  )
    return "Google Drive";
  return null;
}
