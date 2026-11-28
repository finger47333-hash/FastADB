const dns = require("node:dns").promises;
const net = require("node:net");
const fs = require("node:fs/promises");
const { createWriteStream } = require("node:fs");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { URL } = require("node:url");

const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024 * 1024;
const MAX_REDIRECTS = 5;

function parseIpv4(address) {
  if (!net.isIPv4(address)) return null;
  return address.split(".").map(Number);
}

function isPrivateAddress(address) {
  const ipv4 = parseIpv4(address);
  if (ipv4) {
    const [a, b] = ipv4;
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0);
  }

  const ipv6 = String(address).toLowerCase().replace(/^\[|\]$/g, "");
  if (!net.isIPv6(ipv6)) return true;
  if (ipv6 === "::" || ipv6 === "::1" || ipv6.startsWith("fc") || ipv6.startsWith("fd") ||
      ipv6.startsWith("fe8") || ipv6.startsWith("fe9") || ipv6.startsWith("fea") ||
      ipv6.startsWith("feb") || ipv6.startsWith("ff")) return true;
  const mapped = ipv6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return mapped ? isPrivateAddress(mapped[1]) : false;
}

function parseHttpsUrl(value) {
  if (typeof value !== "string" || value.length > 4096) throw new Error("Enter a valid direct HTTPS firmware link.");
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Enter a valid direct HTTPS firmware link.");
  }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
    throw new Error("Firmware downloads must use a public HTTPS link.");
  }
  return url;
}

async function assertPublicHttpsUrl(urlValue, lookup = dns.lookup) {
  const url = urlValue instanceof URL ? new URL(urlValue) : parseHttpsUrl(urlValue);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("Firmware downloads must use a public HTTPS link.");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".local") ||
      hostname.endsWith(".internal") || hostname.endsWith(".test") ||
      hostname.endsWith(".invalid") || hostname.endsWith(".example")) {
    throw new Error("Local and private download hosts are not allowed.");
  }
  const literalIp = hostname.includes(":") || net.isIPv4(hostname);
  const addresses = literalIp ? [{ address: hostname }] : await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new Error("The download host must resolve only to public IP addresses.");
  }
  return url;
}

async function requestFirmwareResponse(startUrl, signal, onProgress) {
  let currentUrl = startUrl;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const checkedUrl = await assertPublicHttpsUrl(currentUrl);
    const response = await fetch(checkedUrl, {
      method: "GET",
      redirect: "manual",
      signal,
      headers: { "User-Agent": "FastADB/1.0 firmware-downloader" }
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location || redirects === MAX_REDIRECTS) throw new Error("The firmware host redirected too many times.");
      currentUrl = new URL(location, checkedUrl).toString();
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(`Firmware server returned HTTP ${response.status}.`);
    }
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("text/html")) {
      await response.body.cancel();
      throw new Error("That link opened a web page, not a firmware file. Use a direct download link.");
    }
    const total = Number(response.headers.get("content-length")) || 0;
    if (total > MAX_DOWNLOAD_BYTES) {
      await response.body.cancel();
      throw new Error("This file exceeds the 15 GB download limit.");
    }
    onProgress?.({ received: 0, total });
    return { response, total };
  }
  throw new Error("Could not reach the firmware file.");
}

async function downloadFirmwareToFile({ url, destination, signal, onProgress }) {
  const responseInfo = await requestFirmwareResponse(parseHttpsUrl(url), signal, onProgress);
  const { response, total } = responseInfo;
  let received = 0;
  const meter = new Transform({
    transform(chunk, encoding, callback) {
      received += chunk.length;
      if (received > MAX_DOWNLOAD_BYTES) {
        callback(new Error("The download exceeded the 15 GB limit."));
        return;
      }
      onProgress?.({ received, total });
      callback(null, chunk);
    }
  });

  try {
    await pipeline(
      Readable.fromWeb(response.body),
      meter,
      createWriteStream(destination, { flags: "w" }),
      { signal }
    );
    return { destination, received };
  } catch (error) {
    await fs.rm(destination, { force: true }).catch(() => {});
    throw error;
  }
}

module.exports = {
  MAX_DOWNLOAD_BYTES,
  assertPublicHttpsUrl,
  downloadFirmwareToFile,
  isPrivateAddress,
  parseHttpsUrl
};
