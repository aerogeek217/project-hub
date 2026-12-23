import { expect, test } from "vitest";
import {
  chosenOnly,
  leftOutWords,
  nothingLeft,
  projectColor,
  projectColors,
} from "../packages/core/choice";

type Row = { n: number; at?: string | null };
const rows: Row[] = [{ n: 1, at: "a" }, { n: 2, at: "b" }, { n: 3, at: "a" }, { n: 4 }];
const split = (...chosen: string[]) => {
  const { rows: kept, left } = chosenOnly(rows, new Set(chosen), (r) => r.at);
  return [kept.map((r) => r.n), left];
};

test("no project chosen is all of them, also rows without one (W21)", () => {
  expect(split()).toEqual([[1, 2, 3, 4], nothingLeft]);
});

test("the rows of one or several projects stay, and the rest is counted (W21)", () => {
  expect(split("a")).toEqual([[1, 3], { others: 1, none: 1 }]);
  expect(split("a", "b")).toEqual([[1, 2, 3], { others: 0, none: 1 }]);
  expect(split("c")).toEqual([[], { others: 3, none: 1 }]);
});

test("what is left out is said in words, and nothing when nothing is (W21)", () => {
  expect(leftOutWords({ others: 5, none: 0 })).toBe("5 more in other projects");
  expect(leftOutWords({ others: 1, none: 0 })).toBe("1 more in another project");
  expect(leftOutWords({ others: 0, none: 2 })).toBe("2 more without a project");
  expect(leftOutWords({ others: 3, none: 1 })).toBe(
    "3 more in other projects and 1 without a project",
  );
  expect(leftOutWords(nothingLeft)).toBe("");
});

test("a project keeps its color, many share out all six, and each is dark enough on white (W21)", () => {
  const id = crypto.randomUUID();
  expect(projectColor(id)).toBe(projectColor(id));
  const many = Array.from({ length: 600 }, () => projectColor(crypto.randomUUID()));
  for (const color of projectColors)
    expect(many.filter((c) => c === color).length).toBeGreaterThan(40);
  const light = (hex: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5]
      .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const color of projectColors) expect(1.05 / (light(color) + 0.05)).toBeGreaterThan(4.5);
});
