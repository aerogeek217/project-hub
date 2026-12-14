import { type Project, project } from "../../packages/contracts";
export const samples: Project[] = [
  {
    id: "synth",
    tags: ["Audio", "Prototype"],
    title: "Pocket Synth",
    categories: ["Electronics"],
    status: "Active",
    brief: "Tune the oscillator and test the new filter circuit.",
  },
  {
    id: "bench",
    tags: ["Studio"],
    title: "Oak Workbench",
    categories: ["Woodworking"],
    status: "Active",
    brief: "Dry-fit the base before cutting the mortises.",
  },
  {
    id: "orbit",
    tags: ["Simulation"],
    title: "Orbit Simulator",
    categories: ["Software"],
    status: "Planned",
    brief: "Compare numerical solvers for elliptical orbits.",
  },
  {
    id: "lamp",
    tags: ["Studio", "Prototype"],
    title: "Fold Desk Lamp",
    categories: ["3D printing"],
    status: "Paused",
    brief: "Waiting for the brass pivot hardware.",
  },
  {
    id: "keys",
    tags: ["Studio", "Input"],
    title: "Macro Pad",
    categories: ["Electronics"],
    status: "Active",
    brief: "Map the rotary encoder to timeline controls.",
  },
  {
    id: "shelf",
    tags: ["Storage"],
    title: "Modular Shelving",
    categories: ["Woodworking"],
    status: "Planned",
    brief: "Measure the studio wall and lay out the bays.",
  },
].map(({ id, ...p }) =>
  project.parse({
    ...p,
    id,
    revision: 1,
    history: [
      { revision: 1, at: "2026-01-01T12:00:00.000Z", actor: "Owner", before: null, after: p },
    ],
  }),
);
