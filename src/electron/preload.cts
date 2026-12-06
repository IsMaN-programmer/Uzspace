import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("landwatch", {
  selectDataFolder: (lang:string) => ipcRenderer.invoke("landwatch:select-data",lang),
  exportFiles: (lang:string) => ipcRenderer.invoke("landwatch:export",lang),
  openDataFolder: () => ipcRenderer.invoke("landwatch:open-data"),
  openMapSource: (source:string) => ipcRenderer.invoke("landwatch:map-source",source),
  openExportFolder: () => ipcRenderer.invoke("landwatch:open-export"),
});
