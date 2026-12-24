import { expect, test } from "vitest";
import { placeKind, placesIn } from "../packages/core/places";

/* B140, W24: which files an agent names in where to get its work. Made-up paths only. */
const paths = (text: string) => placesIn(text).map(({ path }) => path);

test.each([
  ["open /Users/ada/synth/mock.html", ["/Users/ada/synth/mock.html"]],
  ["/Users/ada/synth/mock.html", ["/Users/ada/synth/mock.html"]],
  ["Open: /Users/ada/synth/mock.html.", ["/Users/ada/synth/mock.html"]],
  ["Run `open /Users/ada/synth/mock.html` in a terminal", ["/Users/ada/synth/mock.html"]],
  ["open ~/synth/mock.html and look", ["~/synth/mock.html"]],
  // Names with spaces, as they stand, quoted, or as a terminal takes them.
  ["open /Users/ada/My Synth/New mock.html", ["/Users/ada/My Synth/New mock.html"]],
  ['open "/Users/ada/My Synth/dist"', ["/Users/ada/My Synth/dist"]],
  ["open /Users/ada/My\\ Synth/mock.html", ["/Users/ada/My Synth/mock.html"]],
  ["see /Users/ada/Cut and Paste/mock.html", ["/Users/ada/Cut and Paste/mock.html"]],
  ["file:///Users/ada/My%20Synth/mock.html", ["/Users/ada/My Synth/mock.html"]],
  ["file:///C:/synth/mock.html", ["C:\\synth\\mock.html"]],
  ["D:\\Projects\\Macro Pad\\labels-v2.pdf", ["D:\\Projects\\Macro Pad\\labels-v2.pdf"]],
  // Several, each once and in their order.
  [
    "before /tmp/a/before.png, after /tmp/a/after.png (again /tmp/a/before.png)",
    ["/tmp/a/before.png", "/tmp/a/after.png"],
  ],
  ["/tmp/a/build then open x.html", ["/tmp/a/build"]],
  ["Unzip /tmp/a/orbit-0.4.zip, then start it", ["/tmp/a/orbit-0.4.zip"]],
])("%s", (text, found) => {
  expect(paths(text)).toEqual(found);
});

test.each([
  "https://example.com/a/mock.html",
  "http://localhost:5173/index.html",
  "Run pnpm dev and go to /settings",
  "dist/orbit-0.4.zip",
  "docs/mock.html",
  "and/or before/after",
  "//server/share/mock.html",
  "\\\\server\\share\\mock.html",
  "file://server/share/mock.html",
  "",
])("names no file of this computer: %s", (text) => {
  expect(paths(text)).toEqual([]);
});

test("only what shows something has a kind, and five are enough", () => {
  expect(["a.html", "a.HTM", "a.pdf", "a.jpeg", "a.webp"].map(placeKind)).toEqual([
    "page",
    "page",
    "pdf",
    "picture",
    "picture",
  ]);
  for (const name of ["a.app", "a.command", "a.exe", "a.svg", "a.html.exe", "a.htmlx", "html", "a"])
    expect(placeKind(name), name).toBeUndefined();
  expect(placesIn(Array.from({ length: 9 }, (_, i) => `/tmp/a/${i}.png`).join(" "))).toHaveLength(
    5,
  );
});
