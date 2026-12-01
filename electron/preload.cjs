const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("screenshotAPI", {
  start: () => ipcRenderer.send("screenshot:start"),
  stop: () => ipcRenderer.send("screenshot:stop"),
  onCaptured: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on("screenshot:captured", handler);
    return () => ipcRenderer.removeListener("screenshot:captured", handler);
  },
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
