/** What an agent suggests to publish, and the question the owner reads about it (PH-189). */
export const suggested = {
  title: "Synth",
  place: {
    ...{ domain: "made-up.example", name: "synth", kind: "folder" as const },
    path: "C:\\Users\\Sample\\Projects\\Pocket synthesizer\\packages\\web\\dist",
  },
  files: ["index.html", "icon.png", "assets/app.js", "sounds/kick.wav", "sounds/hat.wav"],
  bytes: 2_600_000,
  message: "Publish “Synth” at made-up.example/projects/synth?",
  detail: [
    "C:\\Users\\Sample\\Projects\\Pocket synthesizer\\packages\\web\\dist",
    "It has 5 files now, 2.5 MB in all. Folders in it: “assets”, “sounds”. Files directly in it: “icon.png”, “index.html”.",
    "From now on, Publish uploads everything in this folder to that address, except hidden files. Nothing is uploaded yet.",
    "Nobody can open it until you create a link for it on the site's admin page.",
    "If you let one agent approve all finished work in this project, that agent can publish this too.",
  ].join("\n\n"),
};
