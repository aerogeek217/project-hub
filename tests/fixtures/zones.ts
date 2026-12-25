/** The computer's time zone, which the form that starts a work session passes. */
export const ownZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
/** Another one, whose clock shows another time than this computer's all year. */
export const awayZone =
  new Date(2026, 11, 22).getTimezoneOffset() === -330 ? "Asia/Tokyo" : "Asia/Kolkata";
