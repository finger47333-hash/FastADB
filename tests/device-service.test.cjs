const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildAdbRebootArgs,
  describeDeviceState,
  parseAdbDevices
} = require("../src/device-service.cjs");
const {
  assertPublicHttpsUrl,
  isPrivateAddress,
  parseHttpsUrl
} = require("../src/download-service.cjs");

test("parses connected Android devices and extracts model metadata", () => {
  const devices = parseAdbDevices([
    "List of devices attached",
    "R58M123456A device product:dm3qxxx model:Galaxy_S24 device:dm3q transport_id:1",
    "192.168.1.20:5555 device model:Pixel_8 product:shiba",
    ""
  ].join("\n"));

  assert.equal(devices.length, 2);
  assert.equal(devices[0].serial, "R58M123456A");
  assert.equal(devices[0].model, "Galaxy S24");
  assert.equal(devices[0].transport, "USB");
  assert.equal(devices[1].model, "Pixel 8");
  assert.equal(devices[1].transport, "Wireless");
});

test("parses unauthorized and offline states without treating them as ready", () => {
  const devices = parseAdbDevices([
    "List of devices attached",
    "phone-1 unauthorized usb:1-2",
    "phone-2 offline usb:1-3",
    "broken row"
  ].join("\n"));

  assert.deepEqual(devices.map((device) => device.status), ["unauthorized", "offline"]);
  assert.equal(describeDeviceState("unauthorized"), "Unlock the phone and allow USB debugging");
});

test("builds only the supported reboot commands", () => {
  assert.deepEqual(buildAdbRebootArgs("SERIAL_123", "system"), ["-s", "SERIAL_123", "reboot"]);
  assert.deepEqual(buildAdbRebootArgs("SERIAL_123", "recovery"), ["-s", "SERIAL_123", "reboot", "recovery"]);
  assert.deepEqual(buildAdbRebootArgs("SERIAL_123", "bootloader"), ["-s", "SERIAL_123", "reboot", "bootloader"]);
  assert.throws(() => buildAdbRebootArgs("SERIAL;shutdown", "system"), /Invalid device identifier/);
  assert.throws(() => buildAdbRebootArgs("SERIAL_123", "erase"), /Unsupported reboot mode/);
});

test("accepts HTTPS firmware links and rejects unsafe protocols", () => {
  assert.equal(parseHttpsUrl("https://downloads.example.org/firmware.zip").hostname, "downloads.example.org");
  assert.throws(() => parseHttpsUrl("http://downloads.example.org/firmware.zip"), /HTTPS/);
  assert.throws(() => parseHttpsUrl("https://user:password@example.org/file.zip"), /HTTPS/);
});

test("blocks private and local firmware hosts", async () => {
  assert.equal(isPrivateAddress("127.0.0.1"), true);
  assert.equal(isPrivateAddress("192.168.1.10"), true);
  assert.equal(isPrivateAddress("::1"), true);
  assert.equal(isPrivateAddress("8.8.8.8"), false);
  await assert.rejects(() => assertPublicHttpsUrl("https://localhost/file.zip"), /Local and private/);
  await assert.rejects(() => assertPublicHttpsUrl("https://192.168.1.10/file.zip"), /public IP/);
});

test("requires all DNS results to be public", async () => {
  const lookup = async () => [
    { address: "93.184.216.34" },
    { address: "10.0.0.4" }
  ];
  await assert.rejects(
    () => assertPublicHttpsUrl("https://firmware.example.org/file.zip", lookup),
    /public IP/
  );
});
