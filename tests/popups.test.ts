import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

test("every dialog opens the way that a click outside closes (B168)", () => {
  const web = readdirSync("apps/web").filter((name) => /\.tsx?$/.test(name));
  const opens = web.filter((name) =>
    /\.showModal\(/.test(readFileSync(`apps/web/${name}`, "utf8")),
  );
  expect(opens).toEqual(["showDialog.ts"]);
});
