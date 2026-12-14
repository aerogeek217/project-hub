import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("portfolio", { list: () => ipcRenderer.invoke("portfolio:list") });
