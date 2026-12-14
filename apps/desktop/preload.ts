import { contextBridge, ipcRenderer } from "electron";
import type { Portfolio } from "../../packages/contracts";

const api: Portfolio = {
  list: () => ipcRenderer.invoke("portfolio:list"),
  save: (input, jpeg) => ipcRenderer.invoke("portfolio:save", input, jpeg),
  cover: (id, key) => ipcRenderer.invoke("portfolio:cover", id, key),
  backup: () => ipcRenderer.invoke("portfolio:backup"),
};
contextBridge.exposeInMainWorld("portfolio", api);
