const REBOOT_TARGETS = new Set(["system", "recovery", "bootloader"]);
const SAFE_SERIAL = /^[A-Za-z0-9._:-]{1,128}$/;

function parseAdbDevices(output) {
  const lines = String(output || "").split(/\r?\n/);
  const devices = [];

  for (const line of lines.slice(1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^(\S+)\s+(device|unauthorized|offline)(?:\s+(.*))?$/);
    if (!match) continue;

    const [, serial, status, details = ""] = match;
    if (!SAFE_SERIAL.test(serial)) continue;
    const properties = {};
    for (const token of details.split(/\s+/)) {
      const separator = token.indexOf(":");
      if (separator <= 0) continue;
      properties[token.slice(0, separator)] = token.slice(separator + 1);
    }

    devices.push({
      serial,
      status,
      model: properties.model ? properties.model.replaceAll("_", " ") : "",
      manufacturer: properties.manufacturer ? properties.manufacturer.replaceAll("_", " ") : "",
      product: properties.product || "",
      transport: serial.includes(":") ? "Wireless" : "USB"
    });
  }

  return devices;
}

function buildAdbRebootArgs(serial, target) {
  if (!SAFE_SERIAL.test(String(serial || ""))) throw new Error("Invalid device identifier.");
  if (!REBOOT_TARGETS.has(target)) throw new Error("Unsupported reboot mode.");
  const args = ["-s", serial, "reboot"];
  if (target !== "system") args.push(target);
  return args;
}

function describeDeviceState(status) {
  if (status === "device") return "Connected and authorized";
  if (status === "unauthorized") return "Unlock the phone and allow USB debugging";
  if (status === "offline") return "Device detected but offline";
  return "Not connected";
}

module.exports = {
  buildAdbRebootArgs,
  describeDeviceState,
  parseAdbDevices
};
