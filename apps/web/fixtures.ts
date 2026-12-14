import { type Project, project } from "../../packages/contracts";
export const samples: Project[] = [
  {
    id: "synth",
    title: "Pocket Synth",
    categories: ["Electronics"],
    status: "Active",
    brief: "Tune the oscillator and test the new filter circuit.",
  },
  {
    id: "bench",
    title: "Oak Workbench",
    categories: ["Woodworking"],
    status: "Active",
    brief: "Dry-fit the base before cutting the mortises.",
  },
  {
    id: "orbit",
    title: "Orbit Simulator",
    categories: ["Software"],
    status: "Planned",
    brief: "Compare numerical solvers for elliptical orbits.",
  },
  {
    id: "lamp",
    title: "Fold Desk Lamp",
    categories: ["3D printing"],
    status: "Paused",
    brief: "Waiting for the brass pivot hardware.",
  },
  {
    id: "keys",
    title: "Macro Pad",
    categories: ["Electronics"],
    status: "Active",
    brief: "Map the rotary encoder to timeline controls.",
  },
  {
    id: "shelf",
    title: "Modular Shelving",
    categories: ["Woodworking"],
    status: "Planned",
    brief: "Measure the studio wall and lay out the bays.",
  },
].map((p) => project.parse({ ...p, revision: 1, history: [] }));
