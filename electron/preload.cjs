const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("screenshotAPI", {
  start: () => ipcRenderer.send("screenshot:start"),
  stop: () => ipcRenderer.send("screenshot:stop"),
  setIntervalMinutes: (minutes) => ipcRenderer.send("screenshot:set-interval", minutes),
  setInterval: (ms) => ipcRenderer.send("screenshot:set-interval", Math.max(1, Math.round(Number(ms || 0) / 60000))),
  onCaptured: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on("screenshot:captured", handler);
    return () => ipcRenderer.removeListener("screenshot:captured", handler);
  },
});

contextBridge.exposeInMainWorld("desktopAPI", {
  getStatus: () => ipcRenderer.invoke("desktop:get-status"),
  syncAuthToken: (token, apiBaseUrl) =>
    ipcRenderer.send("auth:sync-token", {
      token: token || null,
      apiBaseUrl: apiBaseUrl || null,
    }),
});

contextBridge.exposeInMainWorld("idleAPI", {
  getIdleSeconds: () => ipcRenderer.invoke("idle:get-seconds"),
  onIdleTick: (callback) => {
    if (typeof callback !== "function") {
      throw new TypeError("onIdleTick: callback must be a function");
    }
    const handler = (_event, payload) => {
      try {
        callback(payload);
      } catch (err) {
        console.error("Error in onIdleTick callback:", err);
      }
    };
    ipcRenderer.on("idle:tick", handler);
    return () => {
      ipcRenderer.removeListener("idle:tick", handler);
    };
  },
  onWake: (callback) => {
    if (typeof callback !== "function") {
      throw new TypeError("onWake: callback must be a function");
    }
    const handler = (_event, payload) => {
      try {
        callback(payload);
      } catch (err) {
        console.error("Error in onWake callback:", err);
      }
    };
    ipcRenderer.on("idle:wake", handler);
    return () => {
      ipcRenderer.removeListener("idle:wake", handler);
    };
  },
});
