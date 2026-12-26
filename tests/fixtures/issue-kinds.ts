import type { WorkInput } from "../../packages/contracts/work";
import { itemKeys } from "../../packages/core/keys";
import type { TriageDesk } from "./triage-desk";

type Say = (d: TriageDesk, item: string, body: string, name: string, more?: object) => void;
/**
 * Makes an empty project a weather station with one issue of each kind, and says which is which
 * (B181, W30). "check", "bug" and "idea" wait for the owner, and nothing else does.
 */
export function fillKinds(w: TriageDesk, say: Say) {
  w.p = { ...w.p, title: "Weather Station", key: "WS" };
  const by = (name: string) => ({ kind: "Agent" as const, name });
  const tell = (id: string, note: string, minutes: number) =>
    w.act({ type: "progress", id, note } as WorkInput, minutes, "Builder");
  const back = (id: string, note: string, minutes: number) =>
    w.act({ type: "return", id, note } as WorkInput, minutes);
  /** The owner keeps the check of it for themselves. */
  const mine = (id: string) => w.act({ type: "ownerCheck", id, on: true } as WorkInput, -210);
  w.delegate();
  w.connect();
  const epic = w.issue("Readings people can trust", { kind: "Epic", lane: "Now" });
  const need = w.need("Warn people before the weather does harm", {
    statement: "Whoever has plants outside hears of frost the evening before.",
    criteria: [{ text: "The warning comes by 6 PM" }, { text: "It names the lowest temperature" }],
  });
  const now = { parent: epic, lane: "Now" };
  const checker = { reviewer: by("Checker") };

  const base = w.issue("Read the wind sensor twice a second", now);
  const todo = w.issue("Show wind gusts on the display", {
    ...{ ...now, ...checker, priority: "High", dependencies: [base] },
    description:
      "The display shows the average wind only. Show the strongest gust of the last ten minutes beside it.\n\n- One line under the average\n- In the same unit\n- Gone after an hour without wind",
  });

  const work = w.issue("Rain gauge in millimetres", {
    ...{ ...now, ...checker, resources: ["gauge/rain.ts", "display/rain.ts"] },
    description:
      "The gauge counts tips of its bucket. Turn them into millimetres, so that a day can be compared with the forecast.",
  });
  w.claim(work, -26);
  tell(work, "The bucket holds 0.2794 mm. The sums are right for a made-up shower.", -17);
  tell(work, "The display shows it. What is left is the total of the day.", -4);

  const check = w.piece("Warn the evening before frost", [need], {
    ...{ ...now, ...checker, priority: "High" },
    resources: ["alerts/frost.ts", "display/banner.tsx"],
    description:
      "When the forecast goes below 2 °C for the coming night, the station says so by 6 PM: on the display and as a notification.\n\n- It names the lowest temperature and the hour\n- One warning for each night\n- Nothing between November and March, when the plants are inside",
  });
  mine(check);
  const first = {
    changed: "The station warns before frost.",
    test: "Open the simulator and choose Cold night.",
    expected: "A banner says that frost is coming.",
  };
  w.deliver(check, -200, { verify: first });
  back(check, "The banner covers the clock. Put it under the clock instead.", -170);
  w.deliver(check, -55, {
    candidate: "weather-0.7.2",
    verify: {
      changed:
        "The station now warns by 6 PM when the night goes below 2 °C. The banner is under the clock and names the lowest temperature and the hour.",
      build: "dist/weather-0.7.2.dmg",
      test: "1. Open the simulator and choose “Cold night”.\n2. Set the clock to 5:59 PM and wait a minute.\n3. Choose “Mild night” and do the same.",
      expected:
        "At 6:00 PM a blue banner under the clock says “Frost tonight, down to −1 °C around 4 AM”. On the mild night nothing comes.",
      checks: "All 212 tests passed. Checker tried 30 nights from last winter.",
      evidence: "Two nights of 30 were warned of that stayed at 2.1 °C.",
    },
  });

  const other = w.issue("Keep readings for a year", {
    ...{ ...now, ...checker },
    description:
      "Readings are thrown away after 30 days. Keep a year of them, one an hour after the first week.",
  });
  const year = {
    changed: "Readings stay for a year.",
    test: "Load the made-up year.",
    expected: "The chart goes back to January.",
    checks: "All 212 tests passed.",
  };
  w.deliver(other, -35, { verify: year });

  const sent = w.issue("Thermometer reads too high in the sun", {
    ...now,
    description: "In the sun the thermometer shows up to 6 °C too much.",
  });
  mine(sent);
  const lamp = {
    changed: "The sun is taken out of the reading.",
    test: "Hold a lamp to the sensor.",
    expected: "The reading moves by less than 1 °C.",
  };
  w.deliver(sent, -150, { verify: lamp });
  back(sent, "With the lamp it still goes up by 3 °C. Try it with the lamp from 30 cm.", -40);

  const done = w.issue("Label the sensors", {
    ...now,
    description: "Print a label for each sensor, so that a new one goes to the right place.",
  });
  const labels = {
    changed: "Each sensor has a label.",
    test: "Look at the back of the station.",
    expected: "Six labels.",
  };
  w.deliver(done, -240, { verify: labels });
  w.act({ type: "close", id: done, note: "I read all six." } as WorkInput, -230);

  const twice =
    "After a power cut the rain of the day is added to itself.\n\n1. Let it rain in the simulator.\n2. Pull the plug and put it back.\n3. The total is twice as high.";
  const bug = w.bug("Rain counts twice after a restart", twice, { minutes: -90 });
  const seen = "Seen on two stations. Old totals would change, so it needs your word.";
  w.decide(bug, { leave: true, note: seen }, -80);
  const moon = "People who fish asked for it. It needs no sensor, only the date.";
  const idea = w.idea("Show the phase of the moon", moon, { minutes: -75 });
  w.decide(idea, { leave: true, note: "Small, and it fits on the display." }, -70);

  const tree =
    "The two nights at 2.1 °C stay in: better one warning too many than a dead lemon tree.";
  say(w, check, tree, "Checker", { subject: undefined });
  const day = "Does the day start at midnight or at 7 AM, as the weather service has it?";
  const asks = { subject: undefined, kind: "question", to: by("Coordinator") };
  say(w, work, day, "Builder", asks);

  const keys = itemKeys(w.p);
  const at = (id: string) => ({ id, key: keys.get(id) ?? "", title: w.item(id).title });
  return {
    ...{ todo: at(todo), work: at(work), check: at(check), other: at(other) },
    ...{ back: at(sent), done: at(done), bug: at(bug), idea: at(idea), base: at(base) },
  };
}
