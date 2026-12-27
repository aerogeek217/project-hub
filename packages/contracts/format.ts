/**
 * The number of the newest kind of entry that this build knows, which is that of its catalog's
 * format (packages/sqlite). A computer and the server tell each other theirs, so that the older one
 * refuses what it doesn't know and says so, as an older build refuses a newer catalog (B102).
 */
export const format = 48;
