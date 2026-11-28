const $ = (selector) => document.querySelector(selector);
const deviceSelect = $("#deviceSelect");
const deviceCard = $("#deviceCard");
const connectionChip = $("#connectionChip");
const connectionChipText = $("#connectionChipText");
const deviceStatusPill = $("#deviceStatusPill");
const deviceStatusText = $("#deviceStatusText");
const deviceModel = $("#deviceModel");
const deviceDescription = $("#deviceDescription");
const deviceTransport = $("#deviceTransport");
const manufacturerText = $("#manufacturerText");
const adbConnectionState = $("#adbConnectionState");
const deviceNotice = $("#deviceNotice");
const scanButton = $("#scanButton");
const rebootButtons = [...document.querySelectorAll("[data-reboot]")];
const toolProgress = $("#toolProgress");
const downloadProgress = $("#downloadProgress");
const rebootDialog = $("#rebootDialog");

let devices = [];
let currentDownloadId = null;
let pendingRebootTarget = null;
let scanBusy = false;
let lastScanAt = null;
let toastTimer = null;

function showToast(message, kind = "info") {
  const toast = $("#toast");
  toast.textContent = message;
  toast.dataset.kind = kind;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 3800);
}

function selectedDevice() {
  return devices.find((device) => device.id === deviceSelect.value) || null;
}

function setChip(state, label) {
  connectionChip.dataset.state = state;
  connectionChipText.textContent = label;
}

function setNotice(message, kind = "info") {
  deviceNotice.textContent = message;
  deviceNotice.dataset.kind = kind;
}

function formatBytes(value) {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${(value / Math.pow(1024, index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function updateToolProgress(progress) {
  if (progress.phase === "ready") {
    toolProgress.hidden = true;
    setNotice(progress.source === "downloaded"
      ? "Official Android Platform Tools are ready. Connect a phone with USB debugging enabled."
      : "ADB is ready. Connect a phone with USB debugging enabled.");
    return;
  }
  if (progress.phase === "download" || progress.phase === "extract") {
    toolProgress.hidden = false;
    if (progress.phase === "extract") {
      $("#toolProgressText").textContent = "Installing Android Platform Tools…";
      $("#toolProgressPercent").textContent = "";
      $("#toolProgressBar").style.width = "100%";
      return;
    }
    const percent = progress.total ? Math.min(100, Math.floor(progress.received / progress.total * 100)) : 0;
    $("#toolProgressText").textContent = "Downloading official Android Platform Tools…";
    $("#toolProgressPercent").textContent = progress.total
      ? `${percent}% · ${formatBytes(progress.received)}`
      : formatBytes(progress.received);
    $("#toolProgressBar").style.width = `${percent}%`;
  }
}

function updateSelectedDevice() {
  const device = selectedDevice();
  const isAuthorized = Boolean(device && device.status === "device");

  rebootButtons.forEach((button) => { button.disabled = !isAuthorized; });
  $("#firmwareModel").value = device?.model || "";

  if (!device) {
    deviceCard.dataset.state = "disconnected";
    deviceStatusPill.dataset.state = "disconnected";
    deviceStatusText.textContent = "Not connected";
    deviceTransport.textContent = "Connect with USB";
    deviceModel.textContent = "Waiting for a phone";
    deviceDescription.textContent = "Connect your Android phone with a USB cable, enable USB debugging, then approve the computer on your phone.";
    manufacturerText.textContent = "ADB will detect the model automatically";
    adbConnectionState.textContent = "Waiting";
    deviceSelect.disabled = true;
    if (devices.length === 0) {
      setChip("disconnected", "No device detected");
      setNotice("Make sure the phone is unlocked and USB debugging is enabled.");
    }
    return;
  }

  const connected = device.status === "device";
  deviceCard.dataset.state = connected ? "connected" : device.status;
  deviceStatusPill.dataset.state = connected ? "connected" : device.status;
  deviceStatusText.textContent = connected ? "Phone connected" : device.status === "unauthorized" ? "Needs permission" : "Device offline";
  deviceTransport.textContent = `${device.transport} connection`;
  deviceModel.textContent = device.model || "Android device";
  deviceDescription.textContent = connected
    ? "ADB can communicate with this phone. Choose a reboot mode or prepare a firmware download."
    : device.status === "unauthorized"
      ? "Unlock your phone and accept the USB debugging permission prompt, then scan again."
      : "ADB can see the phone, but it is not responding. Reconnect the cable and scan again.";
  manufacturerText.textContent = device.manufacturer
    ? `Manufacturer · ${device.manufacturer}`
    : "Model reported by Android Debug Bridge";
  adbConnectionState.textContent = connected ? "ADB authorized" : device.status === "unauthorized" ? "Permission needed" : "Offline";
  deviceSelect.disabled = devices.length < 2;
  setChip(connected ? "connected" : "warning", connected ? "Phone connected" : deviceStatusText.textContent);
  setNotice(connected
    ? "Connected and ready. Reboot controls run only after you confirm."
    : deviceDescription.textContent, connected ? "success" : "warning");
}

function renderDevices(nextDevices) {
  const previousId = deviceSelect.value;
  devices = nextDevices;
  deviceSelect.replaceChildren();

  if (!devices.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "No device";
    deviceSelect.append(option);
  } else {
    for (const device of devices) {
      const option = document.createElement("option");
      option.value = device.id;
      option.textContent = `${device.model || "Android device"} · ${device.status}`;
      deviceSelect.append(option);
    }
    deviceSelect.value = devices.some((device) => device.id === previousId)
      ? previousId
      : (devices.find((device) => device.status === "device") || devices[0]).id;
  }

  updateSelectedDevice();
}

async function refreshDevices({ quiet = false } = {}) {
  if (scanBusy) return;
  scanBusy = true;
  scanButton.classList.add("spinning");
  if (!quiet) setChip("checking", "Scanning for devices");

  try {
    const result = await window.fastadb.listDevices();
    renderDevices(result.devices || []);
    if (result.error) {
      setChip("warning", "ADB setup needed");
      setNotice(result.error, "warning");
      $("#lastScanText").textContent = "Check the setup note below.";
      return;
    }
    lastScanAt = new Date();
    $("#lastScanText").textContent = `Last scan · ${lastScanAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    if (!result.devices?.length) {
      setChip("disconnected", "No device detected");
      setNotice("Connect the phone by USB, enable USB debugging, and approve the prompt on the phone.");
    }
  } catch (error) {
    setChip("warning", "Scan failed");
    setNotice(error.message || "Could not scan for devices.", "warning");
  } finally {
    scanBusy = false;
    scanButton.classList.remove("spinning");
  }
}

function openRebootConfirmation(target) {
  const device = selectedDevice();
  if (!device || device.status !== "device") return;
  pendingRebootTarget = target;
  const labels = {
    system: ["Reboot system?", "The connected phone will restart normally."],
    recovery: ["Reboot to recovery?", "The connected phone will restart into its recovery environment."],
    bootloader: ["Reboot to bootloader?", "The connected phone will restart into bootloader / fastboot mode."]
  };
  const [title, description] = labels[target];
  $("#confirmTitle").textContent = title;
  $("#confirmDescription").textContent = description;
  rebootDialog.showModal();
}

rebootButtons.forEach((button) => {
  button.addEventListener("click", () => openRebootConfirmation(button.dataset.reboot));
});

$("#confirmCancel").addEventListener("click", () => {
  pendingRebootTarget = null;
  rebootDialog.close();
});

$("#confirmReboot").addEventListener("click", async () => {
  const device = selectedDevice();
  const target = pendingRebootTarget;
  pendingRebootTarget = null;
  rebootDialog.close();
  if (!device || !target) return;
  const button = $("#confirmReboot");
  button.disabled = true;
  try {
    const result = await window.fastadb.reboot(device.id, target);
    if (result.ok) {
      const targetLabel = target === "system" ? "system" : target;
      showToast(`Reboot command sent to ${targetLabel}.`, "success");
      setNotice(`Reboot command sent to ${device.model}. The connection will briefly drop.`, "success");
    } else {
      showToast(result.error || "Could not reboot the device.", "error");
    }
  } catch (error) {
    showToast(error.message || "Could not reboot the device.", "error");
  } finally {
    button.disabled = false;
    setTimeout(() => refreshDevices({ quiet: true }), 3000);
  }
});

deviceSelect.addEventListener("change", updateSelectedDevice);
scanButton.addEventListener("click", () => refreshDevices());

document.querySelectorAll("[data-external]").forEach((link) => {
  link.addEventListener("click", async (event) => {
    event.preventDefault();
    const result = await window.fastadb.openExternal(link.dataset.external);
    if (!result.ok) showToast(result.error || "Could not open link.", "error");
  });
});

function updateDownloadProgress(progress) {
  if (progress.id) currentDownloadId = progress.id;
  downloadProgress.hidden = false;
  $("#downloadButton").disabled = true;
  $("#cancelDownloadButton").hidden = false;

  if (progress.phase === "started") {
    $("#downloadProgressText").textContent = `Choosing save location for ${progress.model}…`;
    $("#downloadProgressPercent").textContent = "";
    $("#downloadProgressBar").style.width = "0%";
    return;
  }
  if (progress.phase === "download") {
    const percent = progress.total ? Math.min(100, Math.floor(progress.received / progress.total * 100)) : 0;
    $("#downloadProgressText").textContent = progress.total
      ? `${formatBytes(progress.received)} of ${formatBytes(progress.total)}`
      : `${formatBytes(progress.received)} downloaded`;
    $("#downloadProgressPercent").textContent = progress.total ? `${percent}%` : "";
    $("#downloadProgressBar").style.width = `${percent}%`;
    return;
  }

  $("#downloadButton").disabled = false;
  $("#cancelDownloadButton").hidden = true;
  currentDownloadId = null;
  if (progress.phase === "complete") {
    $("#downloadProgressText").textContent = `Saved · ${formatBytes(progress.received)}`;
    $("#downloadProgressPercent").textContent = "100%";
    $("#downloadProgressBar").style.width = "100%";
    showToast("Firmware download finished. It was not installed or flashed.", "success");
  } else if (progress.phase === "cancelled") {
    $("#downloadProgressText").textContent = "Download cancelled";
    $("#downloadProgressPercent").textContent = "";
    $("#downloadProgressBar").style.width = "0%";
    showToast("Firmware download cancelled.", "info");
  } else {
    $("#downloadProgressText").textContent = progress.message || "Download failed.";
    $("#downloadProgressPercent").textContent = "";
    $("#downloadProgressBar").style.width = "0%";
    showToast(progress.message || "Firmware download failed.", "error");
  }
}

$("#downloadButton").addEventListener("click", async () => {
  const model = $("#firmwareModel").value.trim();
  const url = $("#firmwareUrl").value.trim();
  const csc = $("#firmwareCsc").value.trim();
  if (!model) {
    showToast("Connect an Android phone first so FastADB can detect its model.", "error");
    return;
  }
  if (!url) {
    $("#firmwareUrl").focus();
    showToast("Paste a direct HTTPS link to the firmware package.", "error");
    return;
  }
  $("#downloadButton").disabled = true;
  try {
    const result = await window.fastadb.startFirmwareDownload(model, url, csc);
    if (result.cancelled) {
      $("#downloadButton").disabled = false;
      return;
    }
    if (!result.ok) {
      $("#downloadButton").disabled = false;
      showToast(result.error || "Could not start firmware download.", "error");
      return;
    }
    currentDownloadId = result.downloadId;
  } catch (error) {
    $("#downloadButton").disabled = false;
    showToast(error.message || "Could not start firmware download.", "error");
  }
});

$("#cancelDownloadButton").addEventListener("click", async () => {
  if (!currentDownloadId) return;
  $("#cancelDownloadButton").disabled = true;
  await window.fastadb.cancelFirmwareDownload(currentDownloadId);
  $("#cancelDownloadButton").disabled = false;
});

window.fastadb.onToolProgress(updateToolProgress);
window.fastadb.onFirmwareProgress(updateDownloadProgress);
window.fastadb.getAppInfo().then((info) => {
  $("#appVersion").textContent = `WINDOWS DESKTOP · ${info.version}`;
});

refreshDevices();
setInterval(() => refreshDevices({ quiet: true }), 7000);
