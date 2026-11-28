const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { pipeline } = require("node:stream/promises");
const { Readable, Transform } = require("node:stream");

const WINDOWS_TOOLS_URL = "https://dl.google.com/android/repository/platform-tools-latest-windows.zip";
const MAX_ARCHIVE_BYTES = 120 * 1024 * 1024;

function findOnPath(executable, envPath = process.env.PATH || "") {
  const name = process.platform === "win32" && !executable.toLowerCase().endsWith(".exe")
    ? `${executable}.exe`
    : executable;
  const separator = process.platform === "win32" ? ";" : path.delimiter;
  for (const entry of envPath.split(separator).filter(Boolean)) {
    const candidate = path.join(entry.replace(/^"|"$/g, ""), name);
    try {
      require("node:fs").accessSync(candidate);
      return candidate;
    } catch {
      // Keep looking through PATH.
    }
  }
  return null;
}

async function downloadToolsArchive(onProgress) {
  const response = await fetch(WINDOWS_TOOLS_URL, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`Google Platform Tools download failed (HTTP ${response.status}).`);
  }
  const finalUrl = new URL(response.url);
  if (finalUrl.protocol !== "https:" || finalUrl.hostname !== "dl.google.com") {
    throw new Error("The Platform Tools download redirected to an unexpected host.");
  }
  const expected = Number(response.headers.get("content-length")) || 0;
  if (expected > MAX_ARCHIVE_BYTES) throw new Error("Platform Tools archive is larger than expected.");

  const chunks = [];
  let received = 0;
  const meter = new Transform({
    transform(chunk, encoding, callback) {
      received += chunk.length;
      if (received > MAX_ARCHIVE_BYTES) {
        callback(new Error("Platform Tools archive exceeded the size limit."));
        return;
      }
      onProgress?.({ received, total: expected });
      callback(null, chunk);
    }
  });
  const collector = new Transform({
    transform(chunk, encoding, callback) {
      chunks.push(Buffer.from(chunk));
      callback();
    }
  });
  await pipeline(Readable.fromWeb(response.body), meter, collector);
  return Buffer.concat(chunks);
}

function extractArchive(archivePath, destination) {
  return new Promise((resolve, reject) => {
    const child = spawn("tar.exe", ["-xf", archivePath, "-C", destination], {
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"]
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", () => reject(new Error("Windows tar.exe is required to unpack Android Platform Tools.")));
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || "Could not unpack Android Platform Tools."));
    });
  });
}

async function ensurePlatformTools(userDataPath, onProgress) {
  const platformToolsDirectory = path.join(userDataPath, "platform-tools");
  const localAdb = path.join(platformToolsDirectory, "adb.exe");
  const localFastboot = path.join(platformToolsDirectory, "fastboot.exe");

  try {
    await fs.access(localAdb);
    return {
      adbPath: localAdb,
      fastbootPath: localFastboot,
      source: "downloaded"
    };
  } catch {
    // Fall back to PATH or download the official Windows tools.
  }

  const systemAdb = findOnPath("adb");
  const systemFastboot = findOnPath("fastboot");
  if (systemAdb) {
    return { adbPath: systemAdb, fastbootPath: systemFastboot, source: "system" };
  }

  if (process.platform !== "win32") {
    throw new Error("Automatic Platform Tools setup is available in the Windows app. Install adb and add it to PATH to scan here.");
  }

  onProgress?.({ phase: "download", received: 0, total: 0 });
  const archive = await downloadToolsArchive((progress) => {
    onProgress?.({ phase: "download", ...progress });
  });
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), "fastadb-tools-"));
  const archivePath = path.join(temporaryRoot, "platform-tools.zip");
  const extractedPath = path.join(temporaryRoot, "unpacked");
  await fs.mkdir(extractedPath, { recursive: true });

  try {
    await fs.writeFile(archivePath, archive);
    onProgress?.({ phase: "extract" });
    await extractArchive(archivePath, extractedPath);
    const extractedTools = path.join(extractedPath, "platform-tools");
    await fs.access(path.join(extractedTools, "adb.exe"));
    await fs.rm(platformToolsDirectory, { recursive: true, force: true });
    await fs.rename(extractedTools, platformToolsDirectory);
  } finally {
    await fs.rm(temporaryRoot, { recursive: true, force: true });
  }

  return { adbPath: localAdb, fastbootPath: localFastboot, source: "downloaded" };
}

module.exports = {
  WINDOWS_TOOLS_URL,
  ensurePlatformTools,
  findOnPath
};
