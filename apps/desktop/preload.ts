import { contextBridge, ipcRenderer } from "electron";
import type { Portfolio } from "../../packages/contracts";

const api: Portfolio = {
  list: () => ipcRenderer.invoke("portfolio:list"),
  save: (input) => ipcRenderer.invoke("portfolio:save", input),
  backup: () => ipcRenderer.invoke("portfolio:backup"),
};
contextBridge.exposeInMainWorld("portfolio", api);
