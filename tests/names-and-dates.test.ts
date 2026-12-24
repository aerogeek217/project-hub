import { expect, test, vi } from "vitest";
import { defaults } from "../packages/contracts/preferences";
import { dayOf, lately, moment, timeOf, zoneOf } from "../packages/core/dates";
import { withLabels } from "../packages/core/preferences";
import { ownName } from "../packages/core/typeName";

/* What the types of an issue are called, and how dates read. */
test("a type reads as the owner says it, and what is stored stays (B133)", () => {
  const kinds = (p = defaults()) => withLabels(p, []).kinds.map(({ id, name }) => [id, name]);
  expect(kinds()).toContainEqual(["Issue", "Task"]);
  expect(kinds()).toContainEqual(["Epic", "Epic"]);
  // A name the owner gave stays, and no two types share one.
  const called = (id: string, name: string) => {
    const p = defaults();
    return kinds({ ...p, kinds: p.kinds.map((k) => (k.id === id ? { ...k, name } : k)) });
  };
  expect(called("Issue", "Job")).toContainEqual(["Issue", "Job"]);
  expect(called("Epic", "task")).toContainEqual(["Issue", "Issue"]);
  expect(ownName({ id: "Issue", name: "Task", color: "#218467" })).toBe(false);
  expect(ownName({ id: "Issue", name: "Job", color: "#218467" })).toBe(true);
});

test("dates read as they are said, with the year only when it is another one", () => {
  const now = "2026-12-24T10:00:00Z";
  const at = "2026-12-21T08:51:07Z";
  const utc = { now, timeZone: "UTC" };
  expect(moment(at, utc)).toBe("December 21 at 8:51 AM");
  expect(moment("2025-12-21T08:51:07Z", utc)).toBe("December 21, 2025 at 8:51 AM");
  expect(dayOf(at, utc)).toBe("December 21");
  expect(timeOf(at, { timeZone: "Europe/Berlin" })).toBe("9:51 AM");
  // Which day and which year it is goes by the same time zone.
  expect(lately("2026-12-24T08:51:00Z", utc)).toBe("8:51 AM");
  expect(lately(at, utc)).toBe("December 21 at 8:51 AM");
  expect(dayOf("2026-12-31T23:30:00Z", { now, timeZone: "Europe/Berlin" })).toBe("January 1, 2027");
  expect([zoneOf("Europe/Berlin"), zoneOf("Mars/Olympus")]).toEqual(["Europe/Berlin", "UTC"]);
});

test("a date is said in the time zone the computer is in now, also after it has changed", () => {
  const now = "2026-12-24T10:00:00Z";
  const at = "2026-12-21T23:30:00Z";
  try {
    for (const [zone, said] of [
      ["Europe/Berlin", "December 22 at 12:30 AM"],
      ["America/New_York", "December 21 at 6:30 PM"],
      ["Europe/Berlin", "December 22 at 12:30 AM"],
    ]) {
      vi.stubEnv("TZ", zone);
      expect(moment(at, { now })).toBe(said);
      // Summer time counts for the day that is said, not for today.
      expect(moment("2026-07-01T12:00:00Z", { now })).toBe(
        zone === "Europe/Berlin" ? "July 1 at 2:00 PM" : "July 1 at 8:00 AM",
      );
    }
  } finally {
    vi.unstubAllEnvs();
  }
  // What isn't a date is said to be none, and doesn't take the page with it.
  expect(moment("soon", { now })).toBe("Invalid Date");
});
