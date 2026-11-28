const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("fastadb", {
  getAppInfo: () => ipcRenderer.invoke("app:info"),
  listDevices: () => ipcRenderer.invoke("devices:list"),
  reboot: (deviceId, target) => ipcRenderer.invoke("devices:reboot", { deviceId, target }),
  openExternal: (key) => ipcRenderer.invoke("app:open-external", key),
  startFirmwareDownload: (model, url, csc) =>
    ipcRenderer.invoke("firmware:start", { model, url, csc }),
  cancelFirmwareDownload: (downloadId) => ipcRenderer.invoke("firmware:cancel", downloadId),
  onToolProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("tools:progress", listener);
    return () => ipcRenderer.removeListener("tools:progress", listener);
  },
  onFirmwareProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("firmware:progress", listener);
    return () => ipcRenderer.removeListener("firmware:progress", listener);
  }
});
