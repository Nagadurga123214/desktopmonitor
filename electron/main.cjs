const { app, BrowserWindow, desktopCapturer, screen, ipcMain, powerMonitor } = require("electron");
const path = require("path");

const INTERVAL_MS = 5 * 60 * 1000; // TESTING: 10 sec. Final ki 5 * 60 * 1000
let timer = null;
let win;

// OS-level idle monitoring state
let isLocked = false;
let isSuspended = false;
let lastActivityTimestamp = Date.now();
let lastWakeDispatchedAt = 0;
let idlePollTimer = null;

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;

  win = new BrowserWindow({
    width: Math.min(width, 1920),
    height: Math.min(height, 1080),
    minWidth: 1100,
    minHeight: 700,
    show: false, // ready ayyaka chupistundi (white flash raadu)
    backgroundColor: "#0b1120",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.once("ready-to-show", () => {
    win.maximize();
    win.show();
    startIdleMonitoring();
  });

  if (process.env.ELECTRON_DEV) {
    win.loadURL("http://localhost:5173");
  } else {
    win.loadFile(path.join(__dirname, "../dist/index.html"));
  }
}

async function captureScreen() {
  const { width, height } = screen.getPrimaryDisplay().size;
  const w = Math.min(width, 1280);
  const h = Math.round((w * height) / width);

  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: w, height: h },
  });
  return sources[0].thumbnail.toJPEG(60);
}

function startScreenshots() {
  if (timer) return;

  const run = async () => {
    try {
      const buf = await captureScreen();
      if (win && !win.isDestroyed()) {
        win.webContents.send("screenshot:captured", {
          data: buf.toString("base64"),
          capturedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      console.error("Screenshot failed:", err);
    }
  };

  run();
  timer = setInterval(run, INTERVAL_MS);
}

function stopScreenshots() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

/**
 * Calculates the system-wide idle time in seconds using powerMonitor.
 * Accounts for lock-screen, suspend, and resume events.
 */
function getEffectiveIdleSeconds() {
  const now = Date.now();
  let rawIdle = 0;
  try {
    rawIdle = powerMonitor.getSystemIdleTime();
  } catch (err) {
    console.warn("powerMonitor.getSystemIdleTime error:", err);
    rawIdle = Math.max(0, Math.floor((now - lastActivityTimestamp) / 1000));
  }

  // 1. While locked or suspended, idle keeps counting based on elapsed wall-clock time
  if (isLocked || isSuspended) {
    const elapsed = Math.max(0, Math.floor((now - lastActivityTimestamp) / 1000));
    return Math.max(rawIdle, elapsed);
  }

  // 2. Normal active or idle operation:
  // rawIdle is system-wide seconds since keyboard/mouse activity across any application.
  lastActivityTimestamp = now - (rawIdle * 1000);
  return rawIdle;
}

/**
 * Dispatches wake event to the renderer BEFORE resetting the idle counter.
 * Calculates true idle duration across lock-screen / suspend intervals.
 */
function triggerWakeEvent(reason) {
  const now = Date.now();
  // Debounce rapid successive wake triggers (e.g. resume followed closely by unlock-screen)
  if (now - lastWakeDispatchedAt < 2500) {
    return;
  }
  lastWakeDispatchedAt = now;

  let rawIdle = 0;
  try {
    rawIdle = powerMonitor.getSystemIdleTime();
  } catch (err) {
    console.warn("powerMonitor.getSystemIdleTime error in wake:", err);
  }

  const elapsed = Math.max(0, Math.floor((now - lastActivityTimestamp) / 1000));
  const idleDurationSeconds = Math.max(rawIdle, elapsed);

  if (win && !win.isDestroyed()) {
    win.webContents.send("idle:wake", {
      idleDurationSeconds,
      lastActivityTimestamp,
      wakeTimestamp: now,
      reason,
    });
  }

  // After wake event is delivered to renderer, reset activity tracking to now
  lastActivityTimestamp = now;
}

function startIdleMonitoring() {
  if (idlePollTimer) return;

  idlePollTimer = setInterval(() => {
    if (!win || win.isDestroyed()) return;
    const idleSeconds = getEffectiveIdleSeconds();
    win.webContents.send("idle:tick", {
      idleSeconds,
      lastActivityTimestamp,
      isLocked: isLocked || isSuspended,
    });
  }, 1000);
}

function stopIdleMonitoring() {
  if (idlePollTimer) {
    clearInterval(idlePollTimer);
    idlePollTimer = null;
  }
}

ipcMain.on("screenshot:start", startScreenshots);
ipcMain.on("screenshot:stop", stopScreenshots);

ipcMain.handle("idle:get-seconds", () => {
  return getEffectiveIdleSeconds();
});

app.whenReady().then(() => {
  createWindow();

  // Listen to powerMonitor events for OS-level lock and power transitions
  powerMonitor.on("lock-screen", () => {
    isLocked = true;
  });

  powerMonitor.on("unlock-screen", () => {
    isLocked = false;
    triggerWakeEvent("unlock-screen");
  });

  powerMonitor.on("suspend", () => {
    isSuspended = true;
  });

  powerMonitor.on("resume", () => {
    isSuspended = false;
    // If not locked, trigger wake directly from resume (e.g. display wake without lock)
    if (!isLocked) {
      triggerWakeEvent("resume");
    }
  });
});

app.on("before-quit", () => {
  stopScreenshots();
  stopIdleMonitoring();
});

app.on("window-all-closed", () => {
  stopScreenshots();
  stopIdleMonitoring();
  app.quit();
});
