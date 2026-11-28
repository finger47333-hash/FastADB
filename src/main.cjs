const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const { buildAdbRebootArgs, parseAdbDevices } = require("./device-service.cjs");
const { ensurePlatformTools } = require("./platform-tools.cjs");
const { downloadFirmwareToFile, parseHttpsUrl } = require("./download-service.cjs");

let mainWindow;
let cachedToolsPromise;
let adbPath;
let deviceById = new Map();
const activeDownloads = new Map();

const EXTERNAL_LINKS = {
  driver: "https://developer.samsung.com/android-usb-driver",
  smartswitch: "https://www.samsung.com/us/support/owners/app/smart-switch"
};

function sendToWindow(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function makeDeviceId(serial) {
  return `device-${createHash("sha256").update(serial).digest("hex").slice(0, 12)}`;
}

function runProcess(executable, args, timeoutMs = 12_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error("ADB timed out. Check the USB cable and try again."));
      } else if (code !== 0) {
        reject(new Error(stderr.trim() || stdout.trim() || `ADB exited with code ${code}.`));
      } else {
        resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
      }
    });
  });
}

async function getTools() {
  if (!cachedToolsPromise) {
    cachedToolsPromise = ensurePlatformTools(app.getPath("userData"), (progress) => {
      sendToWindow("tools:progress", progress);
    }).then((tools) => {
      adbPath = tools.adbPath;
      sendToWindow("tools:progress", { phase: "ready", source: tools.source });
      return tools;
    }).catch((error) => {
      cachedToolsPromise = null;
      throw error;
    });
  }
  return cachedToolsPromise;
}

async function readDeviceProperty(serial, property) {
  try {
    const result = await runProcess(adbPath, ["-s", serial, "shell", "getprop", property], 6_000);
    return result.stdout.trim();
  } catch {
    return "";
  }
}

async function listDevices() {
  const tools = await getTools();
  adbPath = tools.adbPath;
  await runProcess(adbPath, ["start-server"], 8_000);
  const result = await runProcess(adbPath, ["devices", "-l"], 10_000);
  const parsed = parseAdbDevices(result.stdout);
  const records = await Promise.all(parsed.map(async (device) => {
    let model = device.model;
    let manufacturer = device.manufacturer;
    if (device.status === "device") {
      if (!model) model = await readDeviceProperty(device.serial, "ro.product.model");
      if (!manufacturer) manufacturer = await readDeviceProperty(device.serial, "ro.product.manufacturer");
    }
    const id = makeDeviceId(device.serial);
    return {
      id,
      model: model || device.product || "Android device",
      manufacturer: manufacturer || "",
      status: device.status,
      transport: device.transport,
      stateText: device.status === "device"
        ? "Connected and authorized"
        : device.status === "unauthorized"
          ? "Unlock the phone and allow USB debugging"
          : "Device detected but offline"
    };
  }));
  deviceById = new Map(parsed.map((device) => [makeDeviceId(device.serial), device]));
  return { devices: records, toolsSource: tools.source };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 890,
    minWidth: 980,
    minHeight: 720,
    backgroundColor: "#0b1020",
    title: "FastADB",
    icon: path.join(__dirname, "..", "assets", "fastadb.ico"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.loadFile(path.join(__dirname, "..", "index.html"));
  mainWindow.on("closed", () => { mainWindow = null; });
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("app:info", () => ({ version: app.getVersion(), platform: process.platform }));

ipcMain.handle("devices:list", async () => {
  try {
    return await listDevices();
  } catch (error) {
    return { devices: [], error: error.message || "Could not scan for Android devices." };
  }
});

ipcMain.handle("devices:reboot", async (_event, { deviceId, target }) => {
  const device = deviceById.get(deviceId);
  if (!device || device.status !== "device") {
    return { ok: false, error: "Connect and authorize a device before using reboot controls." };
  }
  try {
    await runProcess(adbPath, buildAdbRebootArgs(device.serial, target), 15_000);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message || "ADB could not reboot the device." };
  }
});

ipcMain.handle("app:open-external", async (_event, key) => {
  const target = EXTERNAL_LINKS[key];
  if (!target) return { ok: false, error: "That link is not available." };
  try {
    await shell.openExternal(target);
    return { ok: true };
  } catch {
    return { ok: false, error: "Could not open the Samsung support page." };
  }
});

ipcMain.handle("firmware:start", async (_event, { model, url, csc }) => {
  let parsedUrl;
  try {
    parsedUrl = parseHttpsUrl(url);
  } catch (error) {
    return { ok: false, error: error.message };
  }
  if (typeof model !== "string" || model.trim().length > 80) {
    return { ok: false, error: "Connect a device or enter a valid model before downloading." };
  }
  if (typeof csc !== "string" || csc.length > 8 || (csc && !/^[A-Za-z0-9-]+$/.test(csc))) {
    return { ok: false, error: "Use letters and numbers for the region / CSC field." };
  }

  const safeModel = model.trim().replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 48) || "Android";
  const savePath = path.join(app.getPath("downloads"), `${safeModel}-firmware.zip`);
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: "Save firmware package",
    defaultPath: savePath,
    buttonLabel: "Save download",
    filters: [{ name: "Firmware packages", extensions: ["zip", "bin", "tar", "md5", "img"] }]
  });
  if (selection.canceled || !selection.filePath) return { ok: false, cancelled: true };

  const downloadId = randomUUID();
  const controller = new AbortController();
  activeDownloads.set(downloadId, controller);
  const displayName = `${safeModel}${csc.trim() ? ` · ${csc.trim().toUpperCase()}` : ""}`;
  sendToWindow("firmware:progress", { id: downloadId, phase: "started", model: displayName });

  downloadFirmwareToFile({
    url: parsedUrl.toString(),
    destination: selection.filePath,
    signal: controller.signal,
    onProgress: (progress) => sendToWindow("firmware:progress", {
      id: downloadId,
      phase: "download",
      ...progress
    })
  }).then((result) => {
    sendToWindow("firmware:progress", {
      id: downloadId,
      phase: "complete",
      received: result.received,
      destination: result.destination
    });
  }).catch((error) => {
    const cancelled = error.name === "AbortError";
    sendToWindow("firmware:progress", {
      id: downloadId,
      phase: cancelled ? "cancelled" : "error",
      message: cancelled ? "Download cancelled." : error.message || "Firmware download failed."
    });
  }).finally(() => {
    activeDownloads.delete(downloadId);
  });

  return { ok: true, downloadId };
});

ipcMain.handle("firmware:cancel", (_event, downloadId) => {
  activeDownloads.get(downloadId)?.abort();
  return { ok: true };
});
