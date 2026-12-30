import { contextBridge, ipcRenderer } from "electron";
import type { Portfolio } from "../../packages/contracts";

const api: Portfolio = {
  preferences: (input) => ipcRenderer.invoke("portfolio:preferences", input),
  shortcut: (input) => ipcRenderer.invoke("portfolio:shortcut", input),
  discover: (input) => ipcRenderer.invoke("portfolio:discover", input),
  planning: () => ipcRenderer.invoke("portfolio:planning"),
  plan: (input) => ipcRenderer.invoke("portfolio:plan", input),
  access: (input) => ipcRenderer.invoke("portfolio:access", input),
  work: (input) => ipcRenderer.invoke("portfolio:work", input),
  manageLocation: (input) => ipcRenderer.invoke("portfolio:manageLocation", input),
  checkLocations: (id) => ipcRenderer.invoke("portfolio:checkLocations", id),
  list: (had) => ipcRenderer.invoke("portfolio:list", had),
  save: (input, jpeg) => ipcRenderer.invoke("portfolio:save", input, jpeg),
  cover: (id, key) => ipcRenderer.invoke("portfolio:cover", id, key),
  backups: (input) => ipcRenderer.invoke("portfolio:backups", input),
  find: (input) => ipcRenderer.invoke("portfolio:find", input),
  exportPlan: (input) => ipcRenderer.invoke("portfolio:exportPlan", input),
  states: (input) => ipcRenderer.invoke("portfolio:states", input),
  notes: (input) => ipcRenderer.invoke("portfolio:notes", input),
  harness: (input) => ipcRenderer.invoke("portfolio:harness", input),
  inbox: (input) => ipcRenderer.invoke("portfolio:inbox", input),
  docs: (input) => ipcRenderer.invoke("portfolio:docs", input),
  discuss: (input) => ipcRenderer.invoke("portfolio:discuss", input),
  discussionsWaiting: (sure) => ipcRenderer.invoke("portfolio:discussions-waiting", sure),
  images: (input) => ipcRenderer.invoke("portfolio:images", input),
  place: (input) => ipcRenderer.invoke("portfolio:place", input),
  pulls: (input) => ipcRenderer.invoke("portfolio:pulls", input),
  commits: (input) => ipcRenderer.invoke("portfolio:commits", input),
  githubKeys: (input) => ipcRenderer.invoke("portfolio:githubKeys", input),
  links: (input) => ipcRenderer.invoke("portfolio:links", input),
  server: (input) => ipcRenderer.invoke("portfolio:server", input),
  sync: (input) => ipcRenderer.invoke("portfolio:sync", input),
  publishing: (input) => ipcRenderer.invoke("portfolio:publishing", input),
  projects: (input) => ipcRenderer.invoke("portfolio:projects", input),
  rules: (input) => ipcRenderer.invoke("portfolio:rules", input),
  holding: (...said) => ipcRenderer.invoke("portfolio:holding", ...said),
};
// Main asks once when a closing window has something to save, and says whether Hub ends (B60, B91).
ipcRenderer.on("portfolio:closing", (_event, ends: unknown) =>
  window.dispatchEvent(new CustomEvent("portfolio:closing", { detail: ends === true })),
);
// Something was saved. The page reads what: nothing of it comes along (B141).
ipcRenderer.on("portfolio:changed", () => window.dispatchEvent(new Event("portfolio:changed")));
// A link in a chat names an issue, and main passes on its key and nothing else (B128).
ipcRenderer.on("portfolio:link", (_event, key: unknown) => {
  if (typeof key === "string")
    window.dispatchEvent(new CustomEvent("portfolio:link", { detail: key }));
});
contextBridge.exposeInMainWorld("portfolio", api);
